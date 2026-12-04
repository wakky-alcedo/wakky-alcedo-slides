/* ==========================================================================
   ArTe slide engine（依存なし・ビルド不要）
   - 1920×1080 の舞台を画面に合わせて拡大縮小
   - スライド内の段階表示（data-in / data-out）、寄り道（detour）
   - 動画の区間再生（data-segs）、Webカメラ、ESP32 へのシリアル送信
   - 発表者画面（presenter.html）と BroadcastChannel で同期
   使い方は README.md の「スライドの仕組み」を参照。
   ========================================================================== */
(function () {
  'use strict';

  const W = 1920, H = 1080;
  const qs = new URLSearchParams(location.search);
  const MODE = qs.get('mode') || 'audience';          // audience | preview
  const IS_PREVIEW = MODE === 'preview';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const fmt = (sec) => {
    const s = Math.max(0, Math.round(Math.abs(sec)));
    return (sec < 0 ? '−' : '') + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };

  // ------------------------------------------------------------------------
  // 設定（localStorage。発表者画面と共有）
  // ------------------------------------------------------------------------
  // media.csv → { 場所: ファイル }。1行目は見出し。# で始まる行と空行は無視。"..." の囲みに対応
  function parseMediaCsv(text) {
    const map = {};
    const rows = text.replace(/^﻿/, '').split(/\r?\n/);
    rows.slice(1).forEach((line) => {
      if (!line.trim() || line.trim().startsWith('#')) return;
      const cells = []; let cur = '', q = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
        else if (c === '"') q = true; else if (c === ',') { cells.push(cur); cur = ''; } else cur += c;
      }
      cells.push(cur);
      const key = (cells[0] || '').trim(), file = (cells[1] || '').trim();
      if (key && file) map[key] = file;
    });
    return map;
  }

  function makeStore(key, defaults) {
    const read = () => { try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(key) || '{}')); } catch { return Object.assign({}, defaults); } };
    const subs = [];
    const store = {
      get: read,
      set(patch) { const v = Object.assign(read(), patch); localStorage.setItem(key, JSON.stringify(v)); subs.forEach((f) => f(v)); },
      on(f) { subs.push(f); },
    };
    addEventListener('storage', (e) => { if (e.key === key) { const v = read(); subs.forEach((f) => f(v)); } });
    return store;
  }

  // ------------------------------------------------------------------------
  // シリアル（Web Serial → ESP32）。プロトコルは firmware/serial-protocol.md
  // ------------------------------------------------------------------------
  const Serial = {
    port: null, writer: null, reader: null, log: [], subs: [], keepTimer: null,
    get supported() { return 'serial' in navigator; },
    get connected() { return !!this.writer; },
    emit(line, dir) {
      this.log.push({ t: Date.now(), dir, line });
      if (this.log.length > 200) this.log.shift();
      this.subs.forEach((f) => f());
    },
    on(f) { this.subs.push(f); },
    lineSubs: [],
    onLine(f) { this.lineSubs.push(f); },   // ESP32 から届いた 1 行ごとに呼ぶ
    async connect(pick, baud) {
      if (!this.supported) throw new Error('このブラウザは Web Serial に対応していません（Chrome / Edge を使ってください）');
      let port = null;
      if (!pick) port = (await navigator.serial.getPorts())[0] || null;
      if (!port) port = await navigator.serial.requestPort();
      await port.open({ baudRate: baud || 115200 });
      this.port = port;
      this.writer = port.writable.getWriter();
      this.emit('接続しました', 'sys');
      this.readLoop();
      clearInterval(this.keepTimer);
      this.keepTimer = setInterval(() => this.send('PING', true), 1000);
      port.addEventListener('disconnect', () => this.cleanup('切断されました'));
      this.subs.forEach((f) => f());
    },
    async readLoop() {
      const dec = new TextDecoder();
      let buf = '';
      try {
        this.reader = this.port.readable.getReader();
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).replace(/\r$/, '');
            buf = buf.slice(i + 1);
            if (line && line !== 'PONG') { this.emit(line, 'rx'); this.lineSubs.forEach((f) => f(line)); }
          }
        }
      } catch (e) { /* 切断時 */ }
    },
    async send(line, quiet) {
      if (!this.writer) { if (!quiet) this.emit(line + '（未接続のため送信せず）', 'skip'); return false; }
      try {
        await this.writer.write(new TextEncoder().encode(line + '\n'));
        if (!quiet) this.emit(line, 'tx');
        return true;
      } catch (e) { this.cleanup('送信エラー: ' + e.message); return false; }
    },
    async disconnect() {
      await this.send('STOP');
      try { this.reader && await this.reader.cancel(); } catch {}
      try { this.writer && this.writer.releaseLock(); } catch {}
      try { this.port && await this.port.close(); } catch {}
      this.cleanup('切断しました');
    },
    cleanup(msg) {
      clearInterval(this.keepTimer);
      this.port = this.writer = this.reader = null;
      this.emit(msg, 'sys');
    },
  };

  // ------------------------------------------------------------------------
  // カメラ
  // ------------------------------------------------------------------------
  const camStore = makeStore('arte-cam', { deviceId: '', zoom: 1, x: 0, y: 0, rotate: 0, mirror: false, width: 1920, height: 1080 });
  const Camera = {
    stream: null, starting: null,
    async devices() {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        return list.filter((d) => d.kind === 'videoinput');
      } catch { return []; }
    },
    async start(force) {
      if (this.stream && !force) return this.stream;
      if (this.starting && !force) return this.starting;
      this.stop();
      const c = camStore.get();
      const video = { width: { ideal: c.width }, height: { ideal: c.height } };
      if (c.deviceId) video.deviceId = { exact: c.deviceId };
      this.starting = navigator.mediaDevices.getUserMedia({ video, audio: false })
        .then((s) => { this.stream = s; this.starting = null; this.attachAll(); return s; })
        .catch((e) => { this.starting = null; console.warn('camera', e); $$('.cam').forEach((el) => el.dataset.camError = e.name); throw e; });
      return this.starting;
    },
    stop() {
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    },
    style(c) {
      return `translate(${c.x}%, ${c.y}%) scale(${c.zoom}) rotate(${c.rotate}deg)` + (c.mirror ? ' scaleX(-1)' : '');
    },
    attach(container) {
      let v = container.querySelector('video.cam-video');
      if (!v) {
        v = document.createElement('video');
        v.className = 'cam-video'; v.muted = true; v.playsInline = true; v.autoplay = true;
        container.prepend(v);
      }
      if (this.stream && v.srcObject !== this.stream) v.srcObject = this.stream;
      v.style.transform = this.style(camStore.get());
      delete container.dataset.camError;
    },
    attachAll() { $$('.cam').forEach((el) => this.attach(el)); },
  };
  camStore.on(() => Camera.attachAll());

  // ------------------------------------------------------------------------
  // 動画の区間再生
  //   data-segs="0:0-8.5, 2:8.5-15.2, 4:15.2-end"  → ステップ番号:開始-終了（秒）
  //   data-play="enter"  → スライドに入ったら頭から再生（loop 属性があればループ）
  // ------------------------------------------------------------------------
  //   ステップ番号の代わりにステップの名前（deck.js の steps[].id）も書ける：data-segs="rail:0-6, yaw:6-12"
  function parseSegs(v, slide) {
    if (v._segs) return v._segs;
    const m = {};
    (v.dataset.segs || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => {
      const [k, r] = s.split(':');
      const [a, b] = r.split('-');
      m[stepIndex(slide, k)] = [parseFloat(a) || 0, b === 'end' ? Infinity : parseFloat(b)];
    });
    return (v._segs = m);
  }
  // ステップの指定（番号 or 名前）→ 番号。名前が見つからなければコンソールに出して「出さない」扱い
  function stepIndex(slide, v) {
    v = String(v).trim();
    if (/^-?\d+$/.test(v)) return +v;
    const j = slide ? slide.steps.findIndex((st) => st.id === v) : -1;
    if (j < 0) { console.warn('ステップ名が見つからない:', (slide && slide.id) + '.' + v); return Infinity; }
    return j;
  }
  function playSeg(v, seg) {
    clearTimeout(v._stopT);
    v.pause();
    const go = () => {
      v.currentTime = seg[0];
      const p = v.play();
      if (p) p.catch(() => {});
      if (isFinite(seg[1])) {
        const watch = () => {
          if (v.currentTime >= seg[1] - 0.04) { v.pause(); v.currentTime = seg[1]; return; }
          v._stopT = setTimeout(watch, 30);
        };
        watch();
      }
    };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
  }
  function holdSeg(v, seg) {
    clearTimeout(v._stopT);
    v.pause();
    const go = () => { v.currentTime = isFinite(seg[1]) ? seg[1] : Math.max(0, (v.duration || 0) - 0.05); };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
  }

  // ------------------------------------------------------------------------
  // 本体
  // ------------------------------------------------------------------------
  const Deck = {
    MODE, IS_PREVIEW, Serial, Camera, camStore, fmt, makeStore,
    slides: [], order: [], i: 0, k: 0, dir: 1, hooks: {}, listeners: [],

    init(def) {
      this.def = def;
      this.store = makeStore('arte-settings:' + def.id, Object.assign({ demo: true, talk: 180, qa: 180, baud: 115200, shots: 6, timerView: 'both' }, def.defaults || {}));
      this.hooks = def.hooks || {};
      const sections = $$('.slide');
      this.slides = def.slides.map((s, idx) => {
        const el = sections.find((e) => e.dataset.id === s.id);
        if (!el) console.error('slide not found in HTML:', s.id);
        return Object.assign({ steps: [{ label: '' }], hidden: false, idx }, s, { el });
      });
      this.order = this.slides.filter((s) => !s.hidden).map((s) => s.idx);

      document.body.classList.add('mode-' + MODE);
      this.buildViewport();
      this.mediaReady = this.loadMedia().then(() => {
        this.markMissingMedia();
        if (this._started && this.slide.el.querySelector('[data-media]')) this.goto(this.i, this.k, { dir: 0, replay: true });  // 表示中のスライドの動画を読み込み後に再生し直す
      });
      this.applyDemo();
      this.store.on(() => this.applyDemo());

      if (IS_PREVIEW) {
        document.body.classList.add('instant');
        addEventListener('message', (e) => {
          const d = e.data || {};
          if (d.type === 'goto') this.goto(d.slide, d.step, { dir: 0, silent: true });
        });
        this.goto(0, 0, { dir: 0, silent: true });
        parent.postMessage({ type: 'preview-ready' }, '*');
        return this;
      }

      // ハッシュから復帰
      // #s=moves&k=rail（名前）でも #s=2&k=1（番号）でもよい
      const h = new URLSearchParams(location.hash.slice(1));
      const hs = h.get('s') || '0', hk = h.get('k') || '0';
      const si = /^\d+$/.test(hs) ? +hs : Math.max(0, this.slides.findIndex((x) => x.id === hs));
      const ki = stepIndex(this.slides[si], hk);
      this.goto(si, ki === Infinity ? 0 : ki, { dir: 0 });

      this.bindKeys();
      this.buildControls();
      this.buildOverview();
      this.bindChannel();
      Settings.mount(this);
      // 撃っている最中に送った SHOOT は BUSY で捨てられる → 番号を戻して、次の R で同じ照準点をもう一度送る
      Serial.onLine((line) => {
        const m = /^BUSY SHOOT (\d+)/.exec(line);
        if (!m || this.aimK !== +m[1]) return;
        const n = Math.min(8, Math.max(1, this.store.get().shots | 0));
        this.aimK = ((this.aimK - 2 + n) % n) + 1;
      });
      if (this.store.get().demo) Camera.start().catch(() => {});
      if (Serial.supported) Serial.connect(false, this.store.get().baud).catch(() => {}); // 許可済みのポートがあれば自動接続
      return this;
    },

    // ---- 表示 ----
    buildViewport() {
      const vp = $('.deck');
      const fit = () => {
        const s = Math.min(innerWidth / W, innerHeight / H);
        vp.style.transform = `translate(${(innerWidth - W * s) / 2}px, ${(innerHeight - H * s) / 2}px) scale(${s})`;
      };
      addEventListener('resize', fit); fit();
    },
    // 素材は元のファイル名のまま media/ に置き、どこに使うかは media/media.csv（場所,ファイル,…）で決める。
    // HTML 側は data-media="場所" と書く。
    async loadMedia() {
      const els = $$('[data-media]');
      if (!els.length) return;
      let map = {};
      try {
        const res = await fetch('media/media.csv', { cache: 'no-cache' });
        if (res.ok) map = parseMediaCsv(await res.text());
      } catch (e) { console.warn('media.csv を読めませんでした', e); }
      this.mediaMap = map;
      els.forEach((el) => {
        const f = map[el.dataset.media];
        if (f) el.src = 'media/' + f.split('/').map(encodeURIComponent).join('/');
      });
    },
    markMissingMedia(root = document) {
      const mark = (el) => {
        const box = el.closest('.media') || el.parentElement;
        box.classList.add('missing');
        box.dataset.missing = el.getAttribute('src') ? decodeURIComponent(el.getAttribute('src').split('/').pop()) : el.dataset.media + '（media.csv に未登録）';
      };
      $$('.slide [data-media]:not([src])', root).forEach(mark);
      $$('.slide img[src]', root).forEach((img) => {
        if (img.complete && img.naturalWidth === 0) mark(img);
        img.addEventListener('error', () => mark(img));
      });
      $$('.slide video[src]', root).forEach((v) => {
        if (v.error) mark(v);
        v.addEventListener('error', () => mark(v));
        // 音は data-sound をつけた動画だけ（発表者画面のミニ表示は下で別に消音）
        v.muted = !v.hasAttribute('data-sound'); v.playsInline = true; v.preload = 'auto';
      });
    },
    applyDemo() {
      const demo = !!this.store.get().demo;
      document.body.classList.toggle('demo-on', demo);
      document.body.classList.toggle('demo-off', !demo);
    },

    get slide() { return this.slides[this.i]; },
    get step() { return this.slide.steps[this.k]; },

    goto(i, k = 0, opt = {}) {
      i = Math.max(0, Math.min(this.slides.length - 1, i | 0));
      const prev = this.slides[this.i];
      const changed = i !== this.i || !this._started;
      if (changed && prev && this._started) this.leave(prev);
      this.i = i;
      this.k = Math.max(0, Math.min(this.slide.steps.length - 1, k === -1 ? this.slide.steps.length - 1 : k | 0));
      this.dir = opt.dir == null ? 1 : opt.dir;
      this._started = true;
      this.render(changed, !!opt.replay);
      if (!IS_PREVIEW) {
        history.replaceState(null, '', '#s=' + this.slide.id + '&k=' + (this.step.id || this.k));
        this.broadcast();
      }
      this.listeners.forEach((f) => f(this));
    },
    next() {
      if (this.k < this.slide.steps.length - 1) return this.goto(this.i, this.k + 1, { dir: 1 });
      const pos = this.order.indexOf(this.i);
      const nx = pos >= 0 ? this.order[pos + 1] : this.order.find((x) => x > this.i);
      if (nx != null) this.goto(nx, 0, { dir: 1 });
    },
    prev() {
      if (this.k > 0) return this.goto(this.i, this.k - 1, { dir: -1 });
      const pos = this.order.indexOf(this.i);
      const pv = pos > 0 ? this.order[pos - 1] : (pos < 0 ? this.order.filter((x) => x < this.i).pop() : null);
      if (pv != null) this.goto(pv, -1, { dir: -1 });
    },
    replay() { this._replaying = true; this.goto(this.i, this.k, { dir: 1, replay: true }); this._replaying = false; },
    /** 次に進むと何が起こるか（発表者画面用） */
    peekNext() {
      if (this.k < this.slide.steps.length - 1) return { i: this.i, k: this.k + 1 };
      const pos = this.order.indexOf(this.i);
      const nx = pos >= 0 ? this.order[pos + 1] : this.order.find((x) => x > this.i);
      return nx == null ? null : { i: nx, k: 0 };
    },

    render(slideChanged, replay) {
      const s = this.slide, el = s.el, k = this.k, step = this.step;
      // 戻ったとき・飛んだときは最後の状態をすぐ出す（fresh: true のステップは、どう入っても最初から流す）
      const instant = this.dir <= 0 && !replay && !step.fresh;
      this.slides.forEach((o) => o.el && o.el.classList.toggle('active', o === s));
      el.classList.toggle('instant', instant || IS_PREVIEW);
      el.dataset.step = k;
      el.dataset.stepName = step.id || '';
      el.dataset.detour = step.detour || '';
      // 段階表示
      $$('[data-in],[data-out],[data-only]', el).forEach((n) => {
        const a = n.dataset.only != null ? stepIndex(s, n.dataset.only) : (n.dataset.in != null ? stepIndex(s, n.dataset.in) : 0);
        const b = n.dataset.only != null ? a + 1 : (n.dataset.out != null ? stepIndex(s, n.dataset.out) : Infinity);
        const on = k >= a && k < b;
        if (replay && a === k) { n.classList.remove('shown'); void n.offsetWidth; }
        n.classList.toggle('shown', on);
        n.classList.toggle('now', on && a === k && !instant);
      });
      // アニメーションのやり直し
      if (replay || slideChanged) { el.classList.remove('play'); void el.offsetWidth; }
      el.classList.add('play');
      // 動画
      this.media(el, k, slideChanged, replay, instant);
      // カメラ
      if (!IS_PREVIEW && $('.cam', el) && this.store.get().demo) Camera.start().then(() => Camera.attachAll()).catch(() => {});
      // シリアル：ステップに入ったときと R（もう一度）で送る。
      // serial に {k} があれば照準点の番号に置き換える（入ったとき 1、R を押すたびに +1、照準点の数を超えたら 1 に戻る）
      if (!IS_PREVIEW && this.store.get().demo && step.serial) {
        let line = step.serial;
        if (line.includes('{k}')) {
          const n = Math.min(8, Math.max(1, this.store.get().shots | 0));
          this.aimK = replay && this.aimStep === step ? (this.aimK % n) + 1 : 1;
          this.aimStep = step;
          line = line.replace('{k}', this.aimK);
        }
        this.sendSerial(line);
      }
      // フック
      const hook = this.hooks[s.id];
      if (hook) {
        const ctx = { deck: this, el, k, step, dir: this.dir, replay, preview: IS_PREVIEW, instant };
        if (slideChanged && hook.enter) hook.enter(ctx);
        if (hook.step) hook.step(ctx);
      }
    },
    media(el, k, slideChanged, replay, instant) {
      $$('video', el).forEach((v) => {
        if (v.classList.contains('cam-video')) return;
        const segs = parseSegs(v, this.slide);
        if (v.dataset.play === 'enter') {
          if (IS_PREVIEW) { v.pause(); return; }
          if (slideChanged || replay) {
            v.currentTime = 0; const p = v.play();
            // 音つきで自動再生できないとき（まだ一度も操作していない等）は、消音にして映像だけ流す
            if (p) p.catch(() => { if (!v.muted) { v.muted = true; v.play().catch(() => {}); } });
          }
          return;
        }
        if (!Object.keys(segs).length) return;
        // 現在のステップ以下で最も新しい区間
        let at = -1;
        Object.keys(segs).map(Number).forEach((s) => { if (s <= k && s > at) at = s; });
        if (at < 0) { v.pause(); if (v.readyState >= 1) v.currentTime = 0; return; }
        if (IS_PREVIEW || instant) holdSeg(v, segs[at]);          // 戻ったとき・プレビュー：区間の終わりで止める
        else if (at === k) playSeg(v, segs[at]);                    // このステップの区間を再生
        else if (slideChanged || replay) holdSeg(v, segs[at]);      // 区間のないステップ：直前の区間の終わり
        // それ以外（区間のないステップへ進んだ）：再生中ならそのまま流す
      });
      // スライドを離れた動画は止める
      this.slides.forEach((o) => { if (o.el && o.el !== el) $$('video', o.el).forEach((v) => { if (!v.classList.contains('cam-video')) v.pause(); }); });
    },
    leave(s) {
      const hook = this.hooks[s.id];
      // フックが 'keep' を返したら（デモの途中など）STOP を送らない。終わったらフックが自分で止める
      const keep = hook && hook.leave ? hook.leave({ deck: this, el: s.el }) === 'keep' : false;
      if (!keep && !IS_PREVIEW && this.store.get().demo && s.steps.some((x) => x.serial)) {
        Serial.send('STOP');
        this.broadcast({ type: 'serial', line: 'STOP' });
      }
    },

    // ---- 操作 ----
    bindKeys() {
      addEventListener('keydown', (e) => {
        if (e.target.closest('input, select, textarea, dialog')) return;
        const k = e.key;
        if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); this.overviewOpen ? this.toggleOverview(false) : this.next(); }
        else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(k)) { e.preventDefault(); this.prev(); }
        else if (k === 'r' || k === 'R') this.replay();
        else if (k === 'o' || k === 'O' || k === 'Tab') { e.preventDefault(); this.toggleOverview(); }
        else if (k === 'Escape') this.toggleOverview(false);
        else if (k === 'q' || k === 'Q') this.gotoId('qa');
        else if (k === 'b' || k === 'B' || k === '.') document.body.classList.toggle('blackout');
        else if (k === 's' || k === 'S') Settings.open();
        else if (k === 'p' || k === 'P') this.openPresenter();
        else if (k === 'f' || k === 'F') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        else if (k === 'Home') this.goto(this.order[0], 0, { dir: 0 });
      });
      // スライド内のジャンプボタン
      document.addEventListener('click', (e) => {
        const a = e.target.closest('[data-goto]');
        if (a) { e.preventDefault(); this.gotoId(a.dataset.goto); }
      });
    },
    gotoId(id, k = 0) {
      const s = this.slides.find((x) => x.id === id);
      if (s) this.goto(s.idx, k, { dir: 1 });
    },
    openPresenter() {
      window.open('presenter.html' + location.hash, 'arte-presenter', 'width=1400,height=900');
    },
    buildControls() {
      const bar = document.createElement('div');
      bar.className = 'ctrl';
      bar.innerHTML = `
        <button class="btn" data-a="prev" title="戻る（←）">◀</button>
        <button class="btn" data-a="replay" title="もう一度再生（R）">↻</button>
        <button class="btn primary" data-a="next" title="進む（→ / Space）">▶</button>
        <button class="btn" data-a="overview" title="全体を表示（O）">▦</button>
        <button class="btn" data-a="settings" title="設定（S）">⚙</button>
        <button class="btn" data-a="presenter" title="発表者画面（P）">発表者</button>`;
      bar.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]');
        if (!a) return;
        ({ prev: () => this.prev(), next: () => this.next(), replay: () => this.replay(), overview: () => this.toggleOverview(),
           settings: () => Settings.open(), presenter: () => this.openPresenter() })[a.dataset.a]();
        a.blur();
      });
      document.body.appendChild(bar);
      let t;
      const wake = () => { document.body.classList.add('pointer'); clearTimeout(t); t = setTimeout(() => document.body.classList.remove('pointer'), 2200); };
      addEventListener('mousemove', wake);
      // レール型の進行バー
      const rail = document.createElement('div');
      rail.className = 'rail-progress';
      rail.innerHTML = '<i></i><b></b>';
      $('.deck').appendChild(rail);
      this.listeners.push(() => {
        const pos = this.order.indexOf(this.i);
        const p = pos < 0 ? 1 : pos / Math.max(1, this.order.length - 1);
        rail.style.setProperty('--p', p);
        rail.hidden = !!this.slide.noRail;
      });
      this.listeners.forEach((f) => f(this));
    },
    buildOverview() {
      const ov = document.createElement('div');
      ov.className = 'overview';
      ov.innerHTML = '<div class="ov-head"><span class="latin">OVERVIEW</span> クリックでそのスライドへ（Esc で閉じる）</div><div class="ov-grid"></div>';
      document.body.appendChild(ov);
      this.ov = ov;
      ov.addEventListener('click', (e) => {
        const c = e.target.closest('[data-idx]');
        if (c) { this.goto(+c.dataset.idx, 0, { dir: 1 }); this.toggleOverview(false); }
        else if (e.target === ov) this.toggleOverview(false);
      });
    },
    toggleOverview(force) {
      const open = force == null ? !this.overviewOpen : force;
      this.overviewOpen = open;
      if (open) {
        const grid = $('.ov-grid', this.ov);
        grid.innerHTML = '';
        this.slides.forEach((s) => {
          const card = document.createElement('button');
          card.className = 'ov-card' + (s.idx === this.i ? ' current' : '') + (s.hidden ? ' appendix' : '');
          card.dataset.idx = s.idx;
          card.innerHTML = `<div class="ov-thumb"><div class="ov-inner"></div></div><div class="ov-label"><b>${s.no ?? ''}</b> ${s.title || s.id}</div>`;
          const clone = s.el.cloneNode(true);
          clone.classList.add('active', 'instant');
          clone.dataset.step = s.steps.length - 1;
          $$('[data-in],[data-only]', clone).forEach((n) => n.classList.add('shown'));
          $$('[data-only]', clone).forEach((n, j, arr) => { if (j < arr.length - 1) n.classList.remove('shown'); });
          $$('video', clone).forEach((v) => { v.removeAttribute('autoplay'); v.preload = 'metadata'; v.muted = true; });
          $$('.cam-video', clone).forEach((v) => v.remove());
          $('.ov-inner', card).appendChild(clone);
          grid.appendChild(card);
        });
      }
      this.ov.classList.toggle('open', open);
      if (open) {
        const fitThumbs = () => $$('.ov-thumb', this.ov).forEach((t) => t.style.setProperty('--s', t.clientWidth / W));
        fitThumbs();
        if (!this._ovFit) { this._ovFit = true; addEventListener('resize', () => this.overviewOpen && fitThumbs()); }
      }
      this.broadcast();
    },

    // ---- 発表者画面との同期 ----
    bindChannel() {
      if (!('BroadcastChannel' in window)) return;
      this.ch = new BroadcastChannel('arte-deck:' + this.def.id);
      this.ch.onmessage = (e) => {
        const d = e.data || {};
        if (d.type === 'hello') this.broadcast();
        else if (d.type === 'cmd') {
          const f = { next: () => this.next(), prev: () => this.prev(), replay: () => this.replay(),
            overview: () => this.toggleOverview(), black: () => document.body.classList.toggle('blackout'),
            goto: () => this.goto(d.slide, d.step || 0, { dir: 1 }), gotoId: () => this.gotoId(d.id),
            camera: () => Camera.start(true).catch(() => {}) }[d.cmd];
          if (f) f();
        } else if (d.type === 'serial-send') {
          Serial.send(d.line);
        }
      };
      Serial.on(() => this.broadcast({ type: 'serial-log', connected: Serial.connected, log: Serial.log.slice(-30) }));
    },
    /** ESP32 へ 1 行送り、発表者画面にも知らせる（スライドのフックからも使う） */
    sendSerial(line) { Serial.send(line); this.broadcast({ type: 'serial', line }); },
    broadcast(msg) {
      if (!this.ch) return;
      this.ch.postMessage(msg || { type: 'state', slide: this.i, step: this.k, overview: !!this.overviewOpen, serial: Serial.connected, t: Date.now() });
    },
  };

  // ------------------------------------------------------------------------
  // 設定ダイアログ（スライド画面・発表者画面の両方で使う）
  // ------------------------------------------------------------------------
  const Settings = {
    mount(deck, opts = {}) {
      this.deck = deck;
      this.remote = !!opts.remote;   // 発表者画面から開いた場合 true
      const dlg = document.createElement('dialog');
      dlg.className = 'settings';
      dlg.innerHTML = `
        <form method="dialog" class="set-head"><h2>設定</h2><button class="btn">閉じる</button></form>
        <section>
          <h3>デモ</h3>
          <label class="row"><input type="checkbox" name="demo"> デモあり（Webカメラ映像・ロボットへのシリアル送信）</label>
          <p class="hint">オフにすると、枠2はカメラの代わりに録画した動画を流し、シリアルは送らない。</p>
        </section>
        <section>
          <h3>ロボット（ESP32 シリアル）</h3>
          <div class="row">
            <span class="ser-state">未接続</span>
            <label>速度 <select name="baud"><option>115200</option><option>230400</option><option>460800</option><option>921600</option><option>9600</option></select></label>
            <button type="button" class="btn primary" data-a="ser-connect">接続</button>
            <button type="button" class="btn" data-a="ser-close">切断</button>
          </div>
          <div class="ser-ops">
            <p class="hint ser-off-note">ロボットにつなぐと使えます（上の「接続」）。</p>
          <div class="row ser-test">
            ${['STOP', 'ROLLER STOP', 'DEMO RAIL', 'DEMO YAW', 'DEMO SPEED', 'DEMO FIRE', 'DEMO AIM', 'AIM 1', 'SHOOT 1', 'FIRE 1', 'POINT LIST', 'HELLO'].map((c) => `<button type="button" class="btn" data-send="${c}">${c}</button>`).join('')}
          </div>
          <div class="row">
            <label>今の姿勢を照準点 <input type="number" name="ptK" min="1" max="8" value="1" style="width:4em"> に</label>
            <button type="button" class="btn" data-a="pt-save">保存</button>
            <span class="hint">（POINT SAVE n。コントローラで狙いを合わせ、ポテンショを 0.67 以上にしてから押す）</span>
          </div>
          <div class="row">
            <input type="text" name="serLine" placeholder="コマンドを入力（例 POINT SAVE 1）" style="flex:1;min-width:16em" autocomplete="off">
            <button type="button" class="btn" data-a="ser-send">送信</button>
          </div>
          </div>
          <div class="row" style="margin-top:10px">
            <label>発射の場面で撃つ数 <input type="number" name="shots" min="1" max="8" style="width:4em"></label>
            <span class="hint">枠2 ② で DEMO FIRE n（n＝この数）を送る。ロボットは n 発で自分で止まる（ロボットに照準点をこの数だけ覚えさせておく）</span>
          </div>
          <pre class="ser-log"></pre>
          <p class="hint">はじめて使う PC では、ポートの選択はスライド画面側（この画面で接続を押す）で行う。一度許可すれば次回から自動で接続する。</p>
        </section>
        <section>
          <h3>Webカメラ</h3>
          <div class="row"><select name="cam"></select><button type="button" class="btn" data-a="cam-refresh">再読込</button></div>
          <div class="cam-preview cam"><div class="cam-frame"></div></div>
          <div class="grid2">
            <label>拡大 <input type="range" name="zoom" min="1" max="4" step="0.01"></label>
            <label>回転 <select name="rotate"><option value="0">0°</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></label>
            <label>左右 <input type="range" name="x" min="-50" max="50" step="0.5"></label>
            <label>上下 <input type="range" name="y" min="-50" max="50" step="0.5"></label>
            <label class="row"><input type="checkbox" name="mirror"> 左右反転</label>
            <button type="button" class="btn" data-a="cam-reset">トリミングを戻す</button>
          </div>
          <p class="hint">枠の中が本番スライドの左側にそのまま映る（縦横比 16:9 の窓）。</p>
        </section>
        <section>
          <h3>時間</h3>
          <div class="row">
            <label>発表 <input type="number" name="talk" min="10" step="5" style="width:6em"> 秒</label>
            <label>質疑 <input type="number" name="qa" min="0" step="5" style="width:6em"> 秒</label>
          </div>
        </section>
        <section>
          <h3>オフライン</h3>
          <div class="row"><span class="off-state" data-offline-state>…</span><button type="button" class="btn" data-offline-save>今すぐ全部保存</button></div>
          <p class="hint">公開版（https）を一度開くと全部ブラウザに保存され、ネットが切れても動く。ネットが無い PC では、フォルダの start.bat（Mac は start.command）で起動する。</p>
        </section>
        <section class="keys">
          <h3>キー操作</h3>
          <p>→ / Space：進む　← ：戻る　R：もう一度再生　O：全体表示　Q：質疑画面　B：黒画面　F：全画面　P：発表者画面　S：設定</p>
        </section>`;
      document.body.appendChild(dlg);
      this.dlg = dlg;
      const f = (n) => dlg.querySelector(`[name="${n}"]`);
      const st = deck.store;

      // 値の反映
      const load = () => {
        const s = st.get(), c = camStore.get();
        f('demo').checked = !!s.demo; f('talk').value = s.talk; f('qa').value = s.qa; f('baud').value = String(s.baud); f('shots').value = s.shots;
        f('zoom').value = c.zoom; f('x').value = c.x; f('y').value = c.y; f('rotate').value = String(c.rotate); f('mirror').checked = !!c.mirror;
      };
      load();
      st.on(load); camStore.on(load);
      f('demo').onchange = () => st.set({ demo: f('demo').checked });
      f('talk').onchange = () => st.set({ talk: +f('talk').value });
      f('qa').onchange = () => st.set({ qa: +f('qa').value });
      f('baud').onchange = () => st.set({ baud: +f('baud').value });
      f('ptK').onkeydown = (e) => e.stopPropagation();
      f('serLine').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); dlg.querySelector('[data-a="ser-send"]').click(); } };
      f('shots').onchange = () => st.set({ shots: Math.min(8, Math.max(1, +f('shots').value | 0)) });
      ['zoom', 'x', 'y'].forEach((n) => (f(n).oninput = () => camStore.set({ [n]: +f(n).value })));
      f('rotate').onchange = () => camStore.set({ rotate: +f('rotate').value });
      f('mirror').onchange = () => camStore.set({ mirror: f('mirror').checked });
      f('cam').onchange = () => { camStore.set({ deviceId: f('cam').value }); Camera.start(true).catch(() => {}); if (deck.ch) deck.ch.postMessage({ type: 'cmd', cmd: 'camera' }); };

      const fillCams = async () => {
        const list = await Camera.devices();
        const cur = camStore.get().deviceId;
        f('cam').innerHTML = '<option value="">（既定のカメラ）</option>' + list.map((d, i) => `<option value="${d.deviceId}">${d.label || 'カメラ ' + (i + 1)}</option>`).join('');
        f('cam').value = cur;
      };
      dlg.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-a]'), snd = e.target.closest('[data-send]');
        if (snd) return this.send(snd.dataset.send);
        if (!a) return;
        try {
          if (a.dataset.a === 'cam-refresh') { await Camera.start(true); await fillCams(); }
          if (a.dataset.a === 'cam-reset') camStore.set({ zoom: 1, x: 0, y: 0, rotate: 0, mirror: false });
          if (a.dataset.a === 'ser-connect') await Serial.connect(true, st.get().baud);
          if (a.dataset.a === 'ser-close') await Serial.disconnect();
          if (a.dataset.a === 'pt-save') { const k = Math.min(8, Math.max(1, +f('ptK').value | 0)); this.send('POINT SAVE ' + k); }
          if (a.dataset.a === 'ser-send') { const v = f('serLine').value.trim(); if (v) { this.send(v); f('serLine').value = ''; } }
        } catch (err) { this.logLine('エラー: ' + err.message); }
      });
      this.fillCams = fillCams;

      // シリアルの状態表示（発表者画面ではスライド画面側の状態も表示）
      const renderLog = (connected, log) => {
        dlg.querySelector('.ser-state').textContent = connected ? '接続中' : '未接続';
        dlg.querySelector('.ser-state').classList.toggle('ok', connected);
        const ops = dlg.querySelector('.ser-ops');                  // つながっていないときはグレーアウト
        ops.classList.toggle('off', !connected);
        ops.querySelectorAll('button, input').forEach((n) => { n.disabled = !connected; });
        dlg.querySelector('.ser-log').textContent = log.map((l) => `${new Date(l.t).toLocaleTimeString()} ${({ tx: '→', rx: '←', sys: '・', skip: '×' })[l.dir] || ''} ${l.line}`).join('\n');
        const pre = dlg.querySelector('.ser-log'); pre.scrollTop = pre.scrollHeight;
      };
      this.remoteSerial = { connected: false, log: [] };
      const refresh = () => {
        const local = { connected: Serial.connected, log: Serial.log.slice(-30) };
        const r = this.remoteSerial;
        renderLog(local.connected || r.connected, local.connected || !r.log.length ? local.log : r.log);
      };
      Serial.on(refresh);
      this.refreshSerial = refresh;
      refresh();
    },
    send(line) {
      if (Serial.connected) Serial.send(line);
      else if (this.deck.ch) this.deck.ch.postMessage({ type: 'serial-send', line });
      else Serial.send(line);
    },
    logLine(msg) { Serial.emit(msg, 'sys'); },
    async open() {
      if (!this.dlg) return;
      this.dlg.showModal();
      if (window.ArteOffline) window.ArteOffline.refresh();
      try { await Camera.start(); } catch {}
      await this.fillCams();
      Camera.attach(this.dlg.querySelector('.cam-preview'));
    },
  };

  window.ArteDeck = Deck;
  window.ArteSettings = Settings;
})();
