/* ==========================================================================
   3Dシーン（three.js）。複数スライドにまたがって1つの空間を共有し、
   ステップごとにカメラが「ショット」へ飛ぶ・部品が組み上がる・注目部品だけ残して他を薄くする。

   deck.js 側の設定（DECK.scene）:
     models:   [{ url, position:[x,y,z], rotation:[度,度,度], scale }]  … GLB（tools/step2glb.py で作る）
     groups:   { 名前: [部品名の正規表現, ...] }                       … ノード名（部品名|NAUO番号）で照合
     assembly: [グループ名, ...]                                      … 組み立ての順番
     shots:    { 名前: { pos:[x,y,z], target:[x,y,z], fov } }          … カメラ位置（編集モードで作る）
     mechanisms: { 名前: { type:'double-speed-crank' | 'gear-train', ... } } … 動かす機構（下の DoubleSpeedCrank・GearTrain）
   スライドのステップ側:
     shot: 'ショット名'   focus: 'グループ名' | ['a','b'] | null   build: 何番目まで組むか（assembly の個数）
     （shots に無いショット名なら、注目部品が収まる仮の構図に自動で飛ぶ）
     keep: 'グループ名'（それ以外をサブアセンブリごとに飛ばして消す。null で戻す）
     mech: '機構名'（そのステップの間だけ動かす）   ghost: 注目以外の濃さ（0 で消す、そのステップだけ）

   編集モード：スライド画面で E。マウスで視点を動かし、C で今のショットをコピー、
   部品をクリックすると部品名をコピー。もう一度 E で戻る。
   ========================================================================== */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const Deck = window.ArteDeck;
const cfg = (window.DECK && window.DECK.scene) || null;
const PREVIEW = Deck.IS_PREVIEW;
const ORTHO_FOV = 0.5; // 平行投影の代わりの画角（度）。奥行きによる大きさの差は 1% 未満
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

class Scene3D {
  constructor(layer) {
    this.layer = layer;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: PREVIEW });
    this.renderer.setPixelRatio(PREVIEW ? 0.6 : Math.min(2, devicePixelRatio));
    this.renderer.setSize(1920, 1080, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    layer.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1920 / 1080, 0.005, 50);
    this.camera.position.set(0.9, 0.6, 0.9);
    this.target = new THREE.Vector3(0, 0.1, 0);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c7e0, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(2, 4, 3);
    this.scene.add(sun);

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.parts = [];          // { obj, group, home:Vector3, from:Vector3, mats:[...] }
    this.groupOf = new Map(); // mesh → group name
    this.ink = new THREE.Color(css('--ink') || '#0A0742');
    this.accent = new THREE.Color(css('--orange') || '#F05F24');
    this.paper = new THREE.Color(0xffffff); // pale（薄い色）の部品はこの色に寄せる

    this.shift = [0, 0];
    this.fly = null; this.build = { cur: 0, anim: null }; this.focus = null; this.focusT = 1;
    this.clock = new THREE.Clock();
    this.dirty = true;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---- 読み込み ----
  async load() {
    const loader = new GLTFLoader();
    const models = (cfg.models || []).filter((m) => m.url);
    let ok = 0;
    for (const m of models) {
      try {
        const g = await loader.loadAsync(m.url);
        const obj = g.scene;
        // three.js は名前の「:」などを消すので、CAD の元の名前（部品名|インスタンス名）を残しておく
        obj.traverse((o) => {
          const a = g.parser.associations.get(o);
          const nm = a && a.nodes != null && g.parser.json.nodes[a.nodes].name;
          if (nm) o.userData.cadName = nm;
        });
        if (m.position) obj.position.fromArray(m.position);
        if (m.rotation) obj.rotation.set(...m.rotation.map((d) => (d * Math.PI) / 180));
        if (m.scale) obj.scale.setScalar(m.scale);
        obj.name = m.name || m.url;
        this.root.add(obj);
        ok++;
      } catch (e) { console.warn('[scene3d] モデルを読めません:', m.url, e.message); }
    }
    this.prepare();
  }

  // 部品ごとの材質（線画風）・グループ分け・組み立て前の位置
  prepare() {
    const groups = Object.entries(cfg.groups || {}).map(([k, pats]) => [k, pats.map((p) => new RegExp(p, 'i'))]);
    const nameChain = (o) => { const a = []; for (let p = o; p && p !== this.root; p = p.parent) { const n = p.userData.cadName || p.name; if (n) a.push(n); } return a.join(' / '); };
    // CAD の作図用の点・線（スケッチなど）は出さない
    const junk = [];
    this.root.traverse((o) => { if (o.isLine || o.isPoints) junk.push(o); });
    for (const o of junk) o.removeFromParent();
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.root);
    this.center = box.getCenter(new THREE.Vector3());
    this.size = box.getSize(new THREE.Vector3()).length();
    const edgeMat = new THREE.LineBasicMaterial({ color: this.ink, transparent: true, opacity: 0.9 });
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const chain = nameChain(o);
      let grp = null;
      for (const [k, res] of groups) if (res.some((r) => r.test(chain))) { grp = k; break; }
      // 材質：CAD の色を少し明るくしたトゥーン調
      const src = Array.isArray(o.material) ? o.material[0] : o.material;
      const col = (src && src.color ? src.color.clone() : new THREE.Color(0xdddddd));
      const mat = new THREE.MeshLambertMaterial({ color: col, transparent: true, opacity: 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      o.material = mat;
      if (cfg.edges !== false && o.geometry.attributes.position.count < 60000) {
        const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, cfg.edgeAngle || 35), edgeMat.clone());
        e.raycast = () => {};
        o.add(e);
        o.userData.edges = e;
      }
      o.userData.baseColor = col.clone();
      o.userData.group = grp;
      o.userData.chain = chain;
      this.groupOf.set(o, grp);
    });
    // 組み立て：assembly に載っている各グループを、外側（中心から離れる向き＋上）から飛んでこさせる
    const order = cfg.assembly || [];
    const seen = new Set();
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const grp = o.userData.group;
      const stage = order.indexOf(grp);
      // 移動はメッシュ単位（親が共有されていても個別に動かす）
      const home = o.position.clone();
      const wc = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      const dir = wc.sub(this.center); dir.y = Math.abs(dir.y) + this.size * 0.15;
      if (dir.lengthSq() < 1e-9) dir.set(0, 1, 0);
      dir.normalize().multiplyScalar(this.size * 0.7);
      // ワールドの方向を親の座標系へ
      const inv = new THREE.Matrix4().copy(o.parent.matrixWorld).invert();
      const p0 = new THREE.Vector3().setFromMatrixPosition(o.parent.matrixWorld);
      const local = dir.clone().add(p0).applyMatrix4(inv);
      const from = home.clone().add(local);
      // 解体の単位：CAD の階層で上から 4 段目まで（例 Overall / ShootingRobot / 0_carriage / 1_caster）
      const names = []; for (let q = o; q && q !== this.root; q = q.parent) if (q.name.includes('|')) names.unshift(q.name);
      const unit = names.slice(0, cfg.explodeDepth || 4).join(' / ') || o.uuid;
      this.parts.push({ obj: o, stage, home, from, unit, delay: seen.size % 7 * 0.05, ghost: 1, ghostTo: 1, x: 0 });
      seen.add(o);
    });
    this.units = new Map();
    for (const p of this.parts) {
      p.box = new THREE.Box3().setFromObject(p.obj); // 組み上がった位置での範囲（構図の計算に使う）
      if (!this.units.has(p.unit)) this.units.set(p.unit, new THREE.Box3());
      this.units.get(p.unit).union(p.box);
    }
    this.keep = null;
    this.applyBuild(Infinity, true);
    if (cfg.onlyKept) this.setKeep(null, true);   // onlyKept のグループは最初は隠しておく
    // 機構アニメーション
    this.mechs = {};
    for (const [k, m] of Object.entries(cfg.mechanisms || {})) {
      const Mech = { 'double-speed-crank': DoubleSpeedCrank, 'gear-train': GearTrain }[m.type];
      if (!Mech) continue;
      try { this.mechs[k] = new Mech(this, m); } catch (e) { console.warn('[scene3d] 機構を作れません:', k, e.message); }
    }
    this.mech = null;
    // ショットがまだ無いときはモデル全体が入る位置から
    const d = this.size * 1.4 || 1;
    this.target.copy(this.center);
    this.camera.position.copy(this.center).add(new THREE.Vector3(d * 0.6, d * 0.45, d * 0.65));
    this.camera.near = d / 500; this.camera.far = d * 20; this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  // ---- ステップの反映 ----
  apply(step, instant) {
    if ('focus' in step) this.setFocus(step.focus, instant, step.ghost);
    if ('keep' in step) this.setKeep(step.keep, instant, step.explodeMs);
    // pale：薄い色にするグループ（書いていなければ全部ふつうの色）
    const pale = new Set([].concat(step.pale || []));
    for (const p of this.parts) p.pale = pale.has(p.obj.userData.group);
    const ms = instant ? 0 : step.flyMs ?? 1600;
    if (step.shot && cfg.shots && cfg.shots[step.shot]) this.flyTo(cfg.shots[step.shot], ms);
    else if (step.shot) this.flyTo(this.autoShot(step), ms); // ショット未作成：注目部品（なければ全体）が入る位置へ
    if (step.build != null) this.applyBuild(step.build, instant);
    this.setMech(step.mech, step.mechMs ?? ms); // ふつうはカメラが寄り終わってから回し始める（mechMs で早められる）
    this.dirty = true;
  }

  // ショットが未作成のときの仮の構図。注目部品の範囲（機構なら動く範囲）が画面に収まる距離に置く
  autoShot(step) {
    const box = new THREE.Box3();
    // frame：画面に収めるグループ（薄くしない）。なければ注目グループ
    const focus = step.frame ? [].concat(step.frame) : step.focus == null ? null : [].concat(step.focus);
    if (focus) {
      // 'アセンブリ名|'（| を含む名前）は CAD の階層名で選ぶ（例 'ShootingRobot|' = レールを除いたロボット本体）
      //  '!グループ名' はそのグループを除く（例 '!rail'）
      const byName = focus.filter((f) => f.includes('|')), not = focus.filter((f) => f[0] === '!').map((f) => f.slice(1));
      for (const p of this.parts) {
        const g = p.obj.userData.group;
        if (not.includes(g)) continue;
        if (focus.includes(g) || byName.some((f) => p.obj.userData.chain.includes(f))) box.union(p.box);
      }
      for (const f of focus) if (this.mechs[f]) box.union(this.mechs[f].envelope);
    }
    if (box.isEmpty() && this.keep) for (const p of this.parts) if (this.keep.has(p.obj.userData.group)) box.union(p.box);
    if (box.isEmpty()) box.setFromObject(this.root);
    const c = box.getCenter(new THREE.Vector3());
    const rad0 = box.getSize(new THREE.Vector3()).length() / 2;
    // ortho：画角を極小にして遠くから撮る＝実質の平行投影（透視からなめらかに移れる）
    const fov = step.ortho ? ORTHO_FOV : 30;
    // 向き：機構があればその回転軸の方向（真横）から、なければ今の向きのまま
    let dir = this.camera.position.clone().sub(this.target).normalize();
    const mech = focus && focus.map((f) => this.mechs[f]).find(Boolean);
    if (mech) {
      dir = mech.n.clone();
      if (dir.dot(this.camera.position.clone().sub(c)) < 0) dir.negate();
    }
    if (step.view) dir = new THREE.Vector3().fromArray(step.view).normalize(); // view：注視点から見たカメラの向き（モデル座標）
    // 画面に収める大きさは、見る向きに垂直な広がりで測る（奥行きは数えない）。手前に出る分だけ少し余裕を見る
    let rad = 0;
    for (let i = 0; i < 8; i++) {
      const q = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
      rad = Math.max(rad, q.clone().addScaledVector(dir, -q.dot(dir)).length());
    }
    rad = Math.min(rad * 1.1, rad0);
    const dist = (rad / Math.sin(((fov / 2) * Math.PI) / 180)) * 1.05;
    return { pos: c.clone().addScaledVector(dir, dist).toArray(), target: c.toArray(), fov, shift: step.detour ? [0.22, 0] : [0, 0] };
  }

  // 解体：keep のグループだけ残し、他はサブアセンブリごとに外へ飛んで消える。
  // 残す部品から遠いサブアセンブリから順に飛ばす。null で全部戻す
  // explodeMs：部品が飛んでいくのを広げる時間（書かなければ cfg.explodeMs）。短くすると 1 個ずつの動きも速くなる
  setKeep(k, instant, explodeMs) {
    const set = k == null ? null : new Set([].concat(k));
    const keepParts = set ? this.parts.filter((p) => set.has(p.obj.userData.group)) : [];
    if (set && !keepParts.length) { console.warn('[scene3d] keep のグループに部品がありません:', k); return; }
    this.keep = set;
    const kc = new THREE.Box3();
    for (const p of keepParts) kc.union(p.box);
    const center = set ? kc.getCenter(new THREE.Vector3()) : this.center;
    const units = [...this.units.entries()].map(([u, b]) => [u, b.getCenter(new THREE.Vector3())]);
    units.sort((a, b) => b[1].distanceTo(center) - a[1].distanceTo(center));
    const rank = new Map(units.map(([u], i) => [u, i / Math.max(1, units.length - 1)]));
    const t0 = performance.now(), spread = explodeMs ?? cfg.explodeMs ?? 2400, outMs = Math.min(1100, 300 + spread / 3);
    // 飛んでいた部品が戻る（組み付く）ときは、keep に書いたグループの順に 1 つずつ
    const back = set ? [...set].filter((g) => this.parts.some((p) => p.obj.userData.group === g && p.xTo === 1)) : [];
    for (const p of this.parts) {
      // onlyKept のグループ（別の版の部品など）は、keep に名前があるときだけ出す
      const g = p.obj.userData.group;
      const out = (set ? !set.has(g) : (cfg.onlyKept || []).includes(g)) ? 1 : 0;
      if (out && !p.away) {
        const uc = this.units.get(p.unit).getCenter(new THREE.Vector3());
        const dir = uc.sub(center); dir.y = Math.max(dir.y, 0) + dir.length() * 0.5;
        if (dir.lengthSq() < 1e-9) dir.set(0, 1, 0);
        dir.normalize().multiplyScalar(this.size * 0.9);
        const inv = new THREE.Matrix4().copy(p.obj.parent.matrixWorld).invert();
        const p0 = new THREE.Vector3().setFromMatrixPosition(p.obj.parent.matrixWorld);
        p.away = dir.add(p0).applyMatrix4(inv);
      }
      if (out === p.xTo && !instant) continue;
      p.xTo = out;
      if (instant) { p.x = out; p.xAnim = null; }
      else {
        const bi = back.indexOf(p.obj.userData.group);
        // keep: null で全部戻すときは、サブアセンブリごとに近いものから順に組み付く
        const inDelay = set ? Math.max(0, bi) * 160 : (1 - rank.get(p.unit)) * (cfg.assembleMs ?? 1800);
        p.xAnim = { t0: t0 + (out ? rank.get(p.unit) * spread : inDelay), ms: out ? outMs : 520, from: p.x };
      }
    }
  }

  setMech(name, delay = 0) {
    const m = (name && this.mechs[name]) || null;
    if (m === this.mech) { if (m && Deck._replaying) { m.t0 = performance.now() + delay; m.reset(); } return; }
    this.mech = m;
    if (m) { m.t0 = performance.now() + delay; m.reset(); }
  }

  flyTo(shot, ms) {
    const p1 = new THREE.Vector3().fromArray(shot.pos), t1 = new THREE.Vector3().fromArray(shot.target);
    const sh1 = shot.shift || [0, 0];
    if (!ms) { this.camera.position.copy(p1); this.target.copy(t1); this.camera.fov = shot.fov || 35; this.shift = sh1.slice(); this.applyShift(); this.fly = null; return; }
    // 注視点を中心にした球面上で補間して、弧を描いて回り込む
    const s0 = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.target));
    const s1 = new THREE.Spherical().setFromVector3(p1.clone().sub(t1));
    let dth = s1.theta - s0.theta;
    if (dth > Math.PI) dth -= 2 * Math.PI; if (dth < -Math.PI) dth += 2 * Math.PI;
    this.fly = { t0: performance.now(), ms, s0, s1, dth, a: this.target.clone(), b: t1, f0: this.camera.fov, f1: shot.fov || 35, h0: this.shift.slice(), h1: sh1 };
  }
  // 画面上で被写体をずらす（寄り道パネルが右に出るときは被写体を左へ）。shift: [横, 縦]（画面幅に対する割合、正で被写体が左/上へ）
  applyShift() {
    const [x, y] = this.shift;
    if (Math.abs(x) < 1e-4 && Math.abs(y) < 1e-4) this.camera.clearViewOffset();
    else this.camera.setViewOffset(1920, 1080, x * 1920, y * 1080, 1920, 1080);
    // カメラが遠ざかっても（平行投影の代わり）奥行きの精度が落ちないよう、手前と奥の切り口をモデルの前後に合わせる
    const d = this.camera.position.distanceTo(this.target), sz = this.size || 1;
    this.camera.near = Math.max(sz / 500, d - sz * 2);
    this.camera.far = d + sz * 4;
    this.camera.updateProjectionMatrix();
  }

  applyBuild(n, instant) {
    const prev = this.build.cur;
    this.build.cur = n;
    const t0 = performance.now();
    for (const p of this.parts) {
      const placed = p.stage < 0 || p.stage < n;
      const was = p.stage < 0 || p.stage < prev;
      p.target = placed ? 1 : 0;
      if (instant || placed === was) { p.k = p.target; p.anim = null; this.placePart(p); }
      else p.anim = { t0: t0 + (p.stage - Math.min(prev, n)) * 350 + p.delay * 1000, ms: 900, from: p.k ?? (was ? 1 : 0) };
    }
  }

  placePart(p) {
    const k = p.k ?? 1;
    p.obj.position.lerpVectors(p.from, p.home, k);
    const x = p.x || 0;                                   // 解体で飛んでいく量（0〜1）
    if (x > 0 && p.away) p.obj.position.addScaledVector(p.away, x * x);
    const fade = (p.ghost ?? 1) * (1 - Math.min(1, Math.max(0, (x - 0.35) / 0.65)));
    p.obj.visible = k > 0.001 && fade > 0.004;
    p.obj.material.opacity = Math.min(1, k * 1.5) * fade;
    if (p.obj.userData.edges) p.obj.userData.edges.material.opacity = Math.min(0.9, k * 1.5) * fade * (p.pale ? 0.3 : 1);
  }

  // ghost: 注目以外の部品の濃さ（既定 0.12、0 で消す）
  setFocus(f, instant, ghost) {
    const set = f == null ? null : new Set(Array.isArray(f) ? f : [f]);
    this.focus = set;
    for (const p of this.parts) {
      const on = !set || set.has(p.obj.userData.group);
      p.ghostTo = on ? 1 : ghost ?? 0.12;
      p.hl = set && on;
      if (instant) p.ghost = p.ghostTo;
    }
  }

  // ---- 描画 ----
  loop() {
    requestAnimationFrame(this.loop);
    const now = performance.now();
    let moving = false;
    if (this.fly) {
      const f = this.fly, t = Math.min(1, (now - f.t0) / f.ms), e = ease(t);
      this.target.lerpVectors(f.a, f.b, e);
      // 写る大きさ（注視点での画面の高さ）と画角を別々に補間し、距離はそこから決める。
      // 透視⇔平行投影（極小の画角）の切り替えでも、被写体の大きさが急に変わらない
      const th = (fov) => Math.tan(((fov / 2) * Math.PI) / 180);
      const h0 = f.s0.radius * th(f.f0), h1 = f.s1.radius * th(f.f1);
      const h = h0 * Math.pow(h1 / h0, e);
      const fov = (2 * Math.atan(th(f.f0) * Math.pow(th(f.f1) / th(f.f0), e)) * 180) / Math.PI;
      const s = new THREE.Spherical(h / th(fov), f.s0.phi + (f.s1.phi - f.s0.phi) * e, f.s0.theta + f.dth * e);
      this.camera.position.copy(this.target).add(new THREE.Vector3().setFromSpherical(s));
      this.camera.fov = fov;
      this.shift = [f.h0[0] + (f.h1[0] - f.h0[0]) * e, f.h0[1] + (f.h1[1] - f.h0[1]) * e];
      this.applyShift();
      if (t >= 1) this.fly = null;
      moving = true;
    }
    for (const p of this.parts) {
      if (p.anim) {
        const t = Math.min(1, Math.max(0, (now - p.anim.t0) / p.anim.ms));
        p.k = p.anim.from + (p.target - p.anim.from) * easeBack(t);
        if (t >= 1) { p.k = p.target; p.anim = null; }
        moving = true;
      }
      if (p.xAnim) {
        const t = Math.min(1, Math.max(0, (now - p.xAnim.t0) / p.xAnim.ms));
        p.x = p.xAnim.from + (p.xTo - p.xAnim.from) * t;
        if (t >= 1) p.xAnim = null;
        moving = true;
      }
      const g0 = p.ghost ?? 1;
      if (Math.abs(g0 - p.ghostTo) > 0.002) { p.ghost = g0 + (p.ghostTo - g0) * 0.12; moving = true; }
      else p.ghost = p.ghostTo;
      // 注目部品はオレンジに脈打つ
      const m = p.obj.material;
      if (p.hl) { const w = 0.25 + 0.2 * Math.sin(now / 260); m.color.copy(p.obj.userData.baseColor).lerp(this.accent, w); moving = true; }
      else m.color.copy(p.obj.userData.baseColor);
      if (p.pale) m.color.lerp(this.paper, 0.62);
      this.placePart(p);
    }
    for (const m of Object.values(this.mechs || {})) {
      if (m === this.mech) { m.update(PREVIEW ? 0 : (now - m.t0) / 1000); moving = true; }
      else m.reset();
    }
    if (this.controls && this.editing) { this.controls.update(); this.applyShift(); }
    else this.camera.lookAt(this.target);
    if (moving || this.dirty) { this.renderer.render(this.scene, this.camera); this.dirty = false; }
  }

  // ---- 編集モード（ショットづくり） ----
  toggleEdit() {
    this.editing = !this.editing;
    document.body.classList.toggle('scene-edit', this.editing);
    if (this.editing) {
      this.fly = null;
      if (!this.controls) {
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.renderer.domElement.addEventListener('pointerdown', (e) => (this.downAt = [e.clientX, e.clientY]));
        this.renderer.domElement.addEventListener('click', (e) => this.pick(e));
      }
      this.controls.target.copy(this.target);
      this.controls.enabled = true;
      this.hud(`<b>3D 編集モード</b>　ドラッグ：回転　右ドラッグ：移動　ホイール：ズーム<br>C：今のショットをコピー　部品をクリック：部品名をコピー　E：終了`);
    } else {
      this.controls.enabled = false;
      this.target.copy(this.controls.target);
      this.hud('');
    }
    this.dirty = true;
  }
  shotJSON() {
    const r = (v) => v.toArray().map((x) => +x.toFixed(4));
    const t = this.editing ? this.controls.target : this.target;
    const sh = this.shift.some((v) => Math.abs(v) > 1e-4) ? `, shift: [${this.shift.map((v) => +v.toFixed(3))}]` : '';
    return `{ pos: [${r(this.camera.position)}], target: [${r(t)}], fov: ${Math.round(this.camera.fov)}${sh} }`;
  }
  pick(e) {
    if (!this.editing || !this.downAt || Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 4) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(v, this.camera);
    const hit = rc.intersectObjects(this.parts.filter((p) => p.obj.visible).map((p) => p.obj), false)[0];
    if (!hit) return;
    const o = hit.object, name = o.userData.chain || o.name;
    navigator.clipboard?.writeText(name).catch(() => {});
    console.log('[scene3d] 部品:', name, 'グループ:', o.userData.group);
    this.hud(`<b>${escapeHtml(name)}</b><br>グループ：${o.userData.group || '（なし）'}　→ コピーしました`, 4000);
  }
  hud(html, ms) {
    let el = document.querySelector('.scene-hud');
    if (!el) { el = document.createElement('div'); el.className = 'scene-hud'; document.body.appendChild(el); }
    el.innerHTML = html; el.hidden = !html;
    clearTimeout(this._hudT);
    if (ms) this._hudT = setTimeout(() => { if (this.editing) this.toggleEditHud(); else el.hidden = true; }, ms);
  }
  toggleEditHud() { this.hud(`<b>3D 編集モード</b>　C：ショットをコピー　部品をクリック：部品名をコピー　E：終了`); }
}

// ---------------------------------------------------------------------------
// 倍速クランク：クランク → 連結棒 → スライダ（ピニオンの軸）。
// ピニオンが固定ラックの上を転がるので、反対側のラックはスライダの 2 倍動く。
// 点・方向は deck.js にモデル座標（mm）で書く（CAD から測った値）。
// ---------------------------------------------------------------------------
class DoubleSpeedCrank {
  constructor(S, m) {
    this.rpm = m.rpm || 30;
    const model = S.root.children[m.model || 0];
    model.updateMatrixWorld(true);
    const P = (a) => new THREE.Vector3().fromArray(a).multiplyScalar(0.001).applyMatrix4(model.matrixWorld);
    const D = (a) => new THREE.Vector3().fromArray(a).transformDirection(model.matrixWorld);
    this.n = D(m.axis);                                              // 回転軸（機構の面の法線）
    this.e1 = D(m.slide); this.e1.addScaledVector(this.n, -this.e1.dot(this.n)).normalize(); // スライダの向き
    this.e2 = new THREE.Vector3().crossVectors(this.n, this.e1);
    this.C = P(m.center); this.P0 = P(m.pin); this.S0 = P(m.rodEnd); this.G = P(m.pinionCenter);
    this.rp = m.pinionRadius * 0.001;
    const pl = (v) => [v.clone().sub(this.C).dot(this.e1), v.clone().sub(this.C).dot(this.e2)];
    const [px, py] = pl(this.P0), [sx, sy] = pl(this.S0);
    this.r = Math.hypot(px, py); this.th0 = Math.atan2(py, px);       // CAD 上のクランク角
    this.L = Math.hypot(sx - px, sy - py);                           // 連結棒の長さ（穴の中心間）
    this.sigma = Math.sign(sx - px) || 1;
    this.rod0 = Math.atan2(sy - py, sx - px);
    // 連結棒の先端はピニオンの中心に付き、ピニオンの中心を通るスライド方向の線上を動く
    [this.gx, this.gy] = pl(this.G);
    // 基準の姿勢：先端がピニオンの中心（CAD の位置）にいちばん近くなるクランク角
    let best = Infinity;
    for (let i = 0; i < 3600; i++) {
      const th = (i / 3600) * Math.PI * 2, d = Math.abs(this.tip(th)[0] - this.gx);
      if (d < best) { best = d; this.thRest = th; }
    }
    // 部品（ノード）
    const find = (nm) => { let o = null; S.root.traverse((x) => { if (!o && x.name.split('|')[0] === nm) o = x; }); if (!o) throw new Error('部品が見つかりません: ' + nm); return o; };
    this.nodes = {};
    for (const k of ['crank', 'rod', 'pinion', 'rack']) {
      const o = find(m.parts[k]);
      this.nodes[k] = { o, pos: o.position.clone(), quat: o.quaternion.clone(), scl: o.scale.clone(), world: o.matrixWorld.clone() };
    }
    // ラックと一緒に動く部品（withRack）と、ラックに押されて先端で置いていかれる部品（pushed）。インスタンス名で指定
    const findInst = (nm) => { let o = null; S.root.traverse((x) => { if (!o && (x.userData.cadName || '').split('|')[1] === nm) o = x; }); if (!o) throw new Error('部品が見つかりません: ' + nm); return o; };
    this.withRack = []; this.pushed = [];
    for (const [list, names] of [[this.withRack, m.withRack || []], [this.pushed, m.pushed || []]]) for (const nm of names) {
      const o = findInst(nm); o.updateMatrixWorld(true);
      this.nodes[nm] = { o, world: o.matrixWorld.clone() };
      list.push(nm);
    }
    this.push = null; // 押された部品の移動量（いちばん先まで行ったところに残る）
    // ピニオンの回る向き：固定ラックに接する点が止まるように（ω = -v·(e1·(n×c))/|c|²）
    const fixed = new THREE.Box3().setFromObject(find(m.parts.fixedRack)).getCenter(new THREE.Vector3());
    const c = this.e2.clone().multiplyScalar(Math.sign(fixed.clone().sub(this.G).dot(this.e2)) * this.rp);
    this.spin = -this.e1.dot(new THREE.Vector3().crossVectors(this.n, c)) / c.lengthSq();
    // 押す向き：ラックが CAD の位置から離れていく向き
    let smin = Infinity, smax = -Infinity;
    for (let i = 0; i < 360; i++) { const v = this.tip((i / 360) * Math.PI * 2)[0] - this.gx; smin = Math.min(smin, v); smax = Math.max(smax, v); }
    this.pushSign = Math.abs(smin) > Math.abs(smax) ? -1 : 1;
    // 動く範囲（自動の構図に使う）
    this.envelope = new THREE.Box3();
    for (let i = 0; i < 16; i++) {
      this.pose(this.thRest + (i / 16) * Math.PI * 2);
      for (const k in this.nodes) { this.nodes[k].o.updateMatrixWorld(true); this.envelope.expandByObject(this.nodes[k].o); }
    }
    this.reset();
  }
  // クランク角 th のときの連結棒の先端（面内の座標、クランク中心が原点）
  tip(th) {
    const px = this.r * Math.cos(th), py = this.r * Math.sin(th), dy = this.gy - py;
    return [px + this.sigma * Math.sqrt(Math.max(0, this.L * this.L - dy * dy)), this.gy, px, py];
  }
  // クランク角 th のときの位置。戻り値はピニオンの移動量 s（CAD の位置から）
  pose(th) {
    const [tx, ty, px, py] = this.tip(th);
    const s = tx - this.gx;
    const rodA = Math.atan2(ty - py, tx - px) - this.rod0;
    const pin = this.C.clone().addScaledVector(this.e1, px).addScaledVector(this.e2, py);
    const rot = (o, a) => new THREE.Matrix4().makeTranslation(o.x, o.y, o.z).multiply(new THREE.Matrix4().makeRotationAxis(this.n, a)).multiply(new THREE.Matrix4().makeTranslation(-o.x, -o.y, -o.z));
    const mv = (v, d) => new THREE.Matrix4().makeTranslation(v.x * d, v.y * d, v.z * d);
    this.set('crank', rot(this.C, th - this.th0));
    this.set('rod', mv(pin.clone().sub(this.P0), 1).multiply(rot(this.P0, rodA)));
    this.set('pinion', mv(this.e1, s).multiply(rot(this.G, this.spin * s)));
    this.set('rack', mv(this.e1, 2 * s));
    for (const k of this.withRack) this.set(k, mv(this.e1, 2 * s));
    // 押す向き（ラックがピニオンの CAD 位置から動く向き）に、これまででいちばん先まで行った位置
    if (this.push == null) this.push = 2 * s;
    this.push = this.pushSign * Math.max(this.pushSign * this.push, this.pushSign * 2 * s);
    for (const k of this.pushed) this.set(k, mv(this.e1, this.push));
    return s;
  }
  set(k, D) {
    const n = this.nodes[k], o = n.o;
    const m = new THREE.Matrix4().copy(o.parent.matrixWorld).invert().multiply(D).multiply(n.world);
    m.decompose(o.position, o.quaternion, o.scale);
  }
  update(sec) { if (sec <= 0) { this.push = null; sec = 0; } this.pose(this.thRest + sec * (this.rpm / 60) * Math.PI * 2); }
  reset() { this.push = null; this.pose(this.thRest); } // 止まっているときも、先端をピニオンに合わせた姿勢
}

// ---------------------------------------------------------------------------
// 歯車列と弾倉：rotors の部品をそれぞれの軸のまわりに回す（rate は回転/秒、軸の向きに右ねじで正）。
// balls の玉は弾倉（carrier）と一緒に回って上がり、真上まで来たら着地点（land の部品の位置）へ落ちる。
// 落ちた玉は消えて、弾倉の下から出てくる（繰り返し）。点はモデル座標（mm）
// ---------------------------------------------------------------------------
class GearTrain {
  constructor(S, m) {
    const model = S.root.children[m.model || 0];
    model.updateMatrixWorld(true);
    const P = (a) => new THREE.Vector3().fromArray(a).multiplyScalar(0.001).applyMatrix4(model.matrixWorld);
    this.n = new THREE.Vector3().fromArray(m.axis || [0, 0, 1]).transformDirection(model.matrixWorld);
    // 弾倉の面の座標：e1 は水平、e2 は面の中で上向き（真上 = e2 の向き）
    const up = new THREE.Vector3(0, 1, 0);
    this.e2 = up.clone().addScaledVector(this.n, -up.dot(this.n)).normalize();
    this.e1 = new THREE.Vector3().crossVectors(this.e2, this.n);
    const findInst = (nm) => {
      let o = null;
      S.root.traverse((x) => { const c = x.userData.cadName || ''; if (!o && (c.split('|')[1] === nm || c === nm)) o = x; });
      if (!o) throw new Error('部品が見つかりません: ' + nm);
      return o;
    };
    this.nodes = {};
    const add = (nm) => {
      if (!this.nodes[nm]) { const o = findInst(nm); o.updateMatrixWorld(true); this.nodes[nm] = { o, world: o.matrixWorld.clone(), q0: o.quaternion.clone(), c: new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()) }; }
      return nm;
    };
    const centerOf = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()); };
    // rotors：軸（axis、なければ全体の axis）のまわりに rate 回転/秒
    this.rotors = (m.rotors || []).map((r) => ({
      parts: r.parts.map(add), c: P(r.center), w: r.rate * Math.PI * 2,
      n: r.axis ? new THREE.Vector3().fromArray(r.axis).transformDirection(model.matrixWorld) : this.n,
    }));
    // drive：ほかの機構を同じ時間で回す（例 倍速クランクを rate 回転/秒で）
    this.S = S; this.drive = m.drive || null;
    const b = m.balls || { parts: [] };
    this.bc = b.center ? P(b.center) : null;
    this.bw = (b.rate || 0) * Math.PI * 2;
    // 着地点・隠す部品は動かさない（ball:3 は倍速クランクが動かす）
    this.land = b.land ? centerOf(findInst(b.land)) : this.bc;
    this.hide = (b.hide || []).map(findInst);
    this.fall = b.fallSec ?? 0.45; this.hold = b.holdSec ?? 0.5; this.fade = b.fadeSec ?? 0.35; this.rest = b.restSec ?? 0.5;
    // 羽根：fins 枚が fin0（度）から等間隔。玉は自分を押す羽根（回る向きの後ろ側）から gap（度）前に接している
    const deg = Math.PI / 180, dir = Math.sign(this.bw) || -1;
    const pitch = (Math.PI * 2) / (b.fins || 1), fin0 = (b.fin0 || 0) * deg, gap = (b.gap || 0) * deg;
    this.balls = (b.parts || []).map((nm) => {
      add(nm);
      const rel = this.nodes[nm].c.clone().sub(this.bc);
      const x = rel.dot(this.e1), y = rel.dot(this.e2), th = Math.atan2(y, x);
      let th0 = th;
      if (b.fins) {
        // 玉の後ろ側（回る向きと反対側）でいちばん近い羽根
        const k = dir < 0 ? Math.ceil((th - fin0) / pitch) : Math.floor((th - fin0) / pitch);
        th0 = fin0 + k * pitch + dir * gap;
      }
      return { nm, r: Math.hypot(x, y), th0, ax: rel.dot(this.n) };
    });
    this.envelope = new THREE.Box3();
    for (const k in this.nodes) this.envelope.expandByObject(this.nodes[k].o);
    this.reset();
  }
  set(k, D) {
    const n = this.nodes[k], o = n.o;
    new THREE.Matrix4().copy(o.parent.matrixWorld).invert().multiply(D).multiply(n.world).decompose(o.position, o.quaternion, o.scale);
  }
  rot(c, a, n = this.n) {
    return new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(new THREE.Matrix4().makeRotationAxis(n, a)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  }
  // 玉の位置（ワールド）と濃さ。sec は動き始めてからの秒数。
  // 玉は羽根と一緒に回る位置（th0 + 回転角）を基準に、弾倉の 1 周ごとに
  //   いちばん下で待つ（現れる）→ 後ろの羽根に押されて上がる → いちばん上で中心へ落ちる → 消える
  ball(bl, sec) {
    const TAU = Math.PI * 2, top = Math.PI / 2, dir = Math.sign(this.bw) || -1, aw = Math.abs(this.bw);
    const th = bl.th0 + this.bw * sec;
    // p：いちばん上を過ぎてから回った角度（0〜2π）。π でいちばん下、2π でいちばん上
    const p = ((((top - th) * -dir) % TAU) + TAU) % TAU;
    const at = (a) => this.bc.clone().addScaledVector(this.e1, bl.r * Math.cos(a)).addScaledVector(this.e2, bl.r * Math.sin(a)).addScaledVector(this.n, bl.ax);
    const bottom = top + Math.PI;
    if (p >= Math.PI) return { p: at(th), k: 1 };                              // 羽根に押されて上がる
    const restA = this.rest * aw;
    if (p >= Math.PI - restA) return { p: at(bottom), k: Math.min(1, (p - (Math.PI - restA)) / (this.fade * aw)) }; // 下で待つ
    const t = p / aw;                                                          // いちばん上を過ぎてからの秒数
    if (sec < t) return { p: at(th), k: 0 };                                   // 動き始める前にはまだ上がっていない
    if (t < this.fall) { const u = t / this.fall; return { p: at(top).lerp(this.land, u * u), k: 1 }; }
    if (t < this.fall + this.hold) return { p: this.land.clone(), k: 1 };
    return { p: this.land.clone(), k: Math.max(0, 1 - (t - this.fall - this.hold) / this.fade) };
  }
  update(sec) {
    sec = Math.max(0, sec);
    if (this.drive) { const d = this.S.mechs[this.drive.mech]; if (d) d.update(sec * this.drive.rate * 60 / (d.rpm || 60)); }
    for (const r of this.rotors) for (const k of r.parts) this.set(k, this.rot(r.c, r.w * sec, r.n));
    for (const bl of this.balls) {
      const { p, k } = this.ball(bl, sec), n = this.nodes[bl.nm], o = n.o;
      this.set(bl.nm, new THREE.Matrix4().makeTranslation(p.x - n.c.x, p.y - n.c.y, p.z - n.c.z));
      o.material.opacity *= k; o.visible = o.visible && k > 0.01;
      if (o.userData.edges) o.userData.edges.material.opacity *= k;
    }
    for (const o of this.hide) o.visible = false; // 着地点にもともとある玉は隠す
  }
  // 止まっているとき：向きだけ戻す（位置と濃さは解体・組み立ての処理が毎フレーム決める）
  reset() { for (const k in this.nodes) this.nodes[k].o.quaternion.copy(this.nodes[k].q0); }
}

function easeBack(t) { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
function escapeHtml(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

// ---------------------------------------------------------------------------
// エンジンとのつなぎ
// ---------------------------------------------------------------------------
if (cfg) {
  const layer = document.createElement('div');
  layer.className = 'scene3d';
  document.querySelector('.deck').prepend(layer);
  const S = new Scene3D(layer);
  window.ArteScene = S;
  S.load().then(() => sync(true));

  function sync(instant) {
    const s = Deck.slide;
    const on = !!(s && s.scene);
    S.active = on;
    layer.classList.toggle('on', on);
    document.body.classList.toggle('scene-on', on);
    if (!on) { S.setMech(null); S._last = null; return; }
    if (!S.mechs) return; // モデルの読み込み前（読み込み後に sync(true) でやり直す）
    // そのステップまでの指定を積み重ねる（書いていない項目は前のステップを引き継ぐ）
    const st = {};
    for (let i = 0; i <= Deck.k; i++) for (const key of ['shot', 'focus', 'build', 'flyMs', 'keep', 'pale']) if (key in s.steps[i]) st[key] = s.steps[i][key];
    const cur = s.steps[Deck.k];
    // そのステップだけの指定（引き継がない）：mech（動かす機構）、ghost（注目以外の濃さ）、detour（寄り道中は被写体を左へ）、ortho（平行投影）、view（カメラの向き）、frame（画面に収めるグループ）
    for (const key of ['mech', 'mechMs', 'explodeMs', 'ghost', 'detour', 'ortho', 'view', 'frame']) if (key in cur) st[key] = cur[key];
    const changed = JSON.stringify(st) !== S._last;
    S._last = JSON.stringify(st);
    const jump = instant || Deck.dir <= 0 || PREVIEW;
    // そのステップに入った瞬間だけの演出：組み立てを最初から／カメラを遠くから
    if (!jump && (changed || Deck._replaying)) {
      if (cur.buildFrom != null) S.applyBuild(cur.buildFrom, true);
      if (cur.shotFrom && cfg.shots[cur.shotFrom]) S.flyTo(cfg.shots[cur.shotFrom], 0);
    }
    // then：1 回押すと時間差で続く小さな段階 [{ after: ミリ秒（前の段階から）, ...指定 }, ...]。
    // 指定は前の段階に積み重ねる。戻る・ジャンプのときは最後の段階まで一気に反映する
    clearTimeout(S._thenTimer);
    if (cur.then && (changed || instant || Deck._replaying)) {
      const stages = [];
      let acc = st;
      for (const t of cur.then) { const { after, ...rest } = t; acc = Object.assign({}, acc, rest); stages.push([after || 0, acc]); }
      if (jump) { S.apply(stages[stages.length - 1][1], true); return; }
      S.apply(st, false);
      let i = 0;
      const next = () => { if (i >= stages.length) return; const [ms, s2] = stages[i++]; S._thenTimer = setTimeout(() => { S.apply(s2, false); next(); }, ms); };
      next();
      return;
    }
    if (changed || instant || Deck._replaying) S.apply(st, jump);
    // 画角合わせ用：URL に ?cam=x,y,z,tx,ty,tz,fov をつけると、そのカメラで固定する（ショットづくりの確認用）
    const cam = new URLSearchParams(location.search).get('cam');
    if (cam) { const a = cam.split(',').map(Number); S.flyTo({ pos: a.slice(0, 3), target: a.slice(3, 6), fov: a[6] || 35 }, 0); S.dirty = true; }
  }
  Deck.listeners.push(() => sync(false));
  if (Deck._started) sync(true);

  if (!PREVIEW) addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea, dialog')) return;
    if (e.key === 'e' || e.key === 'E') { if (S.active || S.editing) S.toggleEdit(); e.stopImmediatePropagation(); }
    else if ((e.key === 'c' || e.key === 'C') && S.editing) {
      const j = S.shotJSON();
      navigator.clipboard?.writeText(j).catch(() => {});
      console.log('[scene3d] shot:', j);
      S.hud(`<b>ショットをコピーしました</b><br><code>${j}</code>`, 5000);
    } else if (S.editing && ['ArrowRight', 'ArrowLeft', ' ', 'PageDown', 'PageUp'].includes(e.key)) {
      e.stopImmediatePropagation(); // 編集中はページ送りしない
    }
  }, true);
}
