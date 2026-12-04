/* ==========================================================================
   第2回メーカーズコロシアム（2026-12-04）スライド定義
   - slides[].steps：進むボタンを押すごとの段階。label は発表者画面の「次に押すと…」に出る
       id：ステップの名前。「スライドid.ステップid」（例 moves.fire）で呼ぶ。発表者画面の一覧と URL（#s=moves&k=fire）に出る
           index.html の data-in / data-out / data-only / data-segs は番号の代わりにこの名前で書く
       serial：そのステップに入ったときと R（もう一度）で ESP32 へ送るコマンド（デモありのときだけ）。{k} は照準点の番号（R ごとに +1）
       detour：寄り道パネルの名前（index.html の .detour[data-for]）
       fresh：true なら、戻ったとき・飛んだとき・読み込み直したときも、最後の状態ではなく最初から流す
   - at / dur：発表開始からの予定時刻と長さ（秒）。発表者画面のペース表示に使う
   - notes：原稿（README の原稿欄）。HTML 可
   ========================================================================== */
// 3D の部品指定：Inventor のインスタンス名（例 'ball:3'）を、1_loading-and-muzzle の中のものに限って照合する正規表現にする
// （部品は「部品名|インスタンス名」、かさ歯車のようなサブアセンブリは「インスタンス名」だけで入っている）
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function inSub(sub, names) { return names.map((n) => '(\\||/ )' + escRe(n) + ' / (.* / )?' + escRe(sub) + '\\|'); }
// 0_gun-turret.iam の Z+ の向き（モデル座標。砲塔は全体の座標から 4.6° 回っている）。弾倉・歯車の回転軸もこの向き
const TURRET_Z = [0.0795, 0, 0.9968];
// 装填のアニメーションの弾倉の回転（回転/秒。負で Z+ 面から見て右回り）。モータはこの 15 倍
// ロボットの後ろ側（砲塔の Z+）から、横へ約 30°・上へ約 20° 振った向き
const REAR_VIEW = [TURRET_Z[0] + 0.55 * 0.9968, 0.4, TURRET_Z[2] - 0.55 * 0.0795];
const MAG = -0.1;
// GT-65（とかさ歯車・倍速クランク）の回転：弾倉 84 → GT-38 12/30 → GT-65 12
const CRANK_RATE = -MAG * 84 / 12 * 30 / 12;
const inLoader =(...names) => inSub('1_loading-and-muzzle', names);
const inMagazine = (...names) => inSub('1_magazine', names);
// サブアセンブリ（例 '1_magazine:1'）の中の部品すべて
const wholeSub = (sub, inst) => ['(^|/ )' + escRe(sub) + '\\|' + escRe(inst) + '( / |$)'];
window.DECK = {
  id: '20261204-makers-colosseum',
  title: '対戦型ロボットシューティングゲーム',
  defaults: { talk: 180, qa: 180 },

  slides: [
    { id: 'title', no: 0, title: 'タイトル', noRail: true,
      steps: [{ id: 'title',   label: 'タイトルを表示（発表前）' }],
      notes: '<p class="aside">発表前に表示しておく。進むと発表タイマーが自動で始まる。</p>' },

    { id: 'hook', no: 1, title: '概要・つかみ', at: 0, dur: 15,
      steps: [{ id: 'pv',      label: '子どもたちが対戦している映像（17秒）を再生' }],
      notes: '私が発表するのは、学園祭などで子どもたちに遊んでもらった、対戦ロボットシューティングゲームです。<br>このように、こどもたちがロボットを実際に操作し、相手ロボットの的を狙います。子供の頃に遊んで楽しかった輪ゴム銃やロボットからこれを発想しました。' },

    { id: 'moves', no: 2, title: 'ルールと機体の動き', at: 15, dur: 15,
      steps: [
        // 動画（1.00 秒から）と同じ順にロボットも動かす：レール右左 → 旋回右左 → ローラ速度を上げる → 今の位置で 1 発
        { id: 'move', label: '① 動画（上 ロボット・下 コントローラ）。字幕 移動 → 旋回 → 射出速度 → 発射。ロボットも DEMO SHOW で同じ動き（戻ったとき・飛んだときも最初から流す）', serial: 'DEMO SHOW', fresh: true },
        // 発射のシリアルはフック（下の H.moves）で送る：幕が上がって 1 秒後に DEMO FIRE 6。6 発でロボットが自分で止まる。途中で次へ進んでも止めない
        { id: 'fire', label: '② 発射：幕が上がってカメラに → 1 秒後に DEMO FIRE 6（6 発で終わり。繰り返さない。途中で次へ進んでも撃ち切るまで止めない）。デモなしは幕を上げず、動画の最後の画面のまま' },
      ],
      notes: 'ロボットは、レールの移動、砲塔の旋回、射出速度の調整をして発射します。<br>今回は、自動制御モードで、次々と的を狙って発射します。<p class="aside">① は DEMO SHOW（動画と同じ動き）。② は幕が上がって 1 秒後に DEMO FIRE 6（設定の「発射の場面で撃つ数」）。撃ち切ったら終わり（繰り返さない）。途中で次のスライドへ進んでも、撃ち切るまで止めない。R でやり直し（STOP してから）。</p>' },

    { id: 'results', no: 3, title: '実績', at: 30, dur: 8,
      steps: [{ id: 'photos',  label: '3イベントの写真と体験人数' }],
      notes: '3つのイベントで、およそ400人が来場し、200人以上の方に体験いただきました。' },

    { id: 'concept', no: 4, title: '設計の軸', at: 38, dur: 15,
      steps: [
        { id: 'rhythm',  label: '前回のリズムゲームの映像' },
        { id: 'touch',   label: 'コンセプト① 現物に触れる体験' },
        { id: 'family',  label: 'コンセプト② 親子など複数人で遊べる' },
      ],
      notes: '私たちは、前回この場で発表させていただいた、空間リズムゲームのときから、「テレビゲームと違って、現物に触れる体験を提供すること」、「親子など複数人で遊べること」をコンセプトにしてきました。' },

    // ---- 5〜8 は 1 つの 3D 空間（DECK.scene）をカメラが移動する ----
    { id: 'mech', no: 5, title: 'ロボット：機械', at: 53, dur: 40, scene: true,
      steps: [
        // ① 実写：小さいスペースに収まった機構が動く（05-intro）。後ろの 3D は同じ構図で待っておく（構図は動画が届いたら合わせる）
        { id: 'intro',   label: '実写：弾倉の内側の小さいスペースで機構が動く（05-intro を繰り返し）', shot: 'intro', focus: null, keep: null, build: 99 },
        // ② 実写が消えて、同じ構図の CAD に
        { id: 'cad',     label: '実写から同じ構図の CAD にふっと切り替わる' },
        // ③ 分解 → 倍速クランクに寄って動かす（寄り道の吹き出しは出さない）
        { id: 'crank',   label: '分解（発射機構だけ残す）→ 倍速クランクに寄って動かす', shot: 'firing', keep: ['firing', 'twin', 'feed', 'crank'], flyMs: 2000, explodeMs: 1000,
          // クランクに寄りはじめて 0.4 秒で回り出す
          then: [{ after: 2000, shot: 'crank', focus: ['crank', 'feed'], mech: 'crank', mechMs: 400, ortho: true, flyMs: 1200 }] },
        // ④ 送りの部品が組み付く → 1 秒あけて弾倉 → 組み上がったらすぐ装填が動き出す
        { id: 'assemble', label: '送りの部品が組み付く → 1秒後に弾倉 → 組み上がったら装填が動き出す（自動で続く）', shot: 'robot2', focus: null,
          keep: ['firing', 'twin', 'feed', 'crank', 'gt32', 'bevel', 'gt65', 'gt63', 'rs385', 'loader'], pale: ['loader'], view: TURRET_Z, ortho: true, flyMs: 2000,
          then: [
            { after: 3000, shot: 'feeder', keep: ['firing', 'twin', 'feed', 'crank', 'gt32', 'bevel', 'gt65', 'gt63', 'rs385', 'loader', 'magkey', 'magballs', 'magazine'], pale: ['loader', 'magazine', 'magballs'], flyMs: 1600 },
            { after: 1600, shot: 'loading', pale: ['firing', 'twin', 'loader', 'magazine'], frame: ['magkey', 'magballs'], mech: 'loading', flyMs: 1400 },
          ] },
        // ⑤ 装填は動かしたまま、最適化プログラム（送り＋装填を同期する歯車列）を上に重ねる
        // 弾倉（内歯車・いちばん外側の部品など）は assemble の最後と同じく出しておく（then の分は引き継がれないので書く）
        { id: 'ratio',   label: '最適化プログラムを重ねる（送り＋装填を同期）。装填のアニメーションは続ける', detour: 'gear', shot: 'loading', focus: null,
          keep: ['firing', 'twin', 'feed', 'crank', 'gt32', 'bevel', 'gt65', 'gt63', 'rs385', 'loader', 'magkey', 'magballs', 'magazine'],
          pale: ['firing', 'twin', 'loader', 'magazine'],
          view: TURRET_Z, ortho: true, frame: ['magkey', 'magballs'], mech: 'loading' },
        // ⑥ 重ねた画面を閉じる → 残りの部品が組み付きながら、ロボットの後ろ側すこし斜めから
        { id: 'rebuild', label: '最適化の画面を閉じる → 完成まで組み立てる（後ろ側すこし斜めから）', shot: 'robot3', focus: null,
          keep: null, pale: null, view: REAR_VIEW, frame: ['ShootingRobot|', '!rail'], flyMs: 2600 },
        // ⑦ 写真と同じ画角（前のやや右上）まで寄って、実物の写真に切り替わる（05-real）
        { id: 'real',    label: '前のやや右上から寄って、実物の写真に切り替わる（05-real）', shot: 'photo', build: 99, focus: null },
        // ⑧〜⑩ ツインモータ：CAD に戻って発射機構だけに → シングルホイール（旧版）からツインに → 実写で発射
        { id: 'twin-cad', label: 'CAD に戻って発射機構までばらす。射出部分は旧版（シングルホイール）', shot: 'firing', keep: ['old', 'firing', 'feed', 'crank'], flyMs: 2400 },
        // 共通の部品はそのまま。シングルだけの部品が飛んでいき、飛び終わってからツインだけの部品が 1 つずつ組み付く
        { id: 'twin',    label: 'ツインモータに切り替わる（シングルだけの部品が飛んでいき、ツインだけの部品が組み付く。共通の部品は動かない）',
          keep: ['firing', 'feed', 'crank'], explodeMs: 300,
          then: [{ after: 900, keep: ['firing', 'twin', 'feed', 'crank'] }] },
        { id: 'twin-real', label: '全体を組み戻し、前のやや右上から寄って、ツインの実物の写真に切り替わる（05-twin）', shot: 'photo', keep: null, focus: null },
      ],
      notes: '機械面のこだわりは、なんといっても、弾倉の内側の小さいスペースにぎっちり詰まった機構です。<br>このスペースに収めるために、弾倉からの弾供給から、送り出しまでを1つのモータで行っています。<br>その機構を紹介します。<ul><li>倍速クランク</li><li>ここにギヤを組付け、弾倉をはめます。</li><li>1モータで送りと装填までやる機構</li></ul>' },

    { id: 'circuit', no: 6, title: 'ロボット：回路・制御', at: 93, dur: 15, scene: true,
      steps: [
        { id: 'zoom',    label: '動画：ロボットから回路へ寄っていく（3倍速・約3秒、基板のアップで止まる）', shot: 'circuit', focus: 'circuit', build: 99 },
        { id: 'ai',      label: '吹き出し：左に AIで作った回路図、右に人力で配線した基板', detour: 'ai' },
        { id: 'debug',   label: '吹き出しの上に重ねる：AIでデバッグしている様子（06-debug）', detour: 'ai' },
      ],
      notes: '回路は回路図のみ生成AIで設計しました。<br>設計した9月当時は「既存のやり方にとらわれないアプローチ」だったはずなんですが、今は皆何なら配線までAIでやってますよね。<br>また、AIに書き込みとロジックアナライザを操作させ、デバッグまで自動化しました。' },

    { id: 'controller', no: 7, title: 'コントローラ', at: 108, dur: 10, scene: true,
      steps: [
        { id: 'move',    label: '動画：回路からコントローラへ（約2秒、コントローラの構図で止まる）', shot: 'controller', focus: 'controller', build: 99 },
        { id: 'grip',    label: '左上に操縦桿のアップの写真' },
      ],
      notes: '子どもでも扱えるよう操作の自由度を2自由度に絞った<br>発射ボタンは、青のボタンと、操縦桿のトリガーを選べる<br>（戦闘機風の操縦桿かっこいいでしょ）' },

    { id: 'display', no: 8, title: '体験設計：LEDディスプレイ', at: 118, dur: 20, scene: true,
      steps: [
        { id: 'move',    label: '動画：コントローラ → LEDディスプレイ（2秒）→ 残り時間が減るところを最後まで（約8秒、次へでも止めない）', shot: 'display', focus: 'display', build: 99 },
        { id: 'hud',     label: '残り時間・残弾' },
        { id: 'lowammo', label: '残弾が少ないと低音で知らせる' },
      ],
      notes: '残弾が少ないと低音で知らせる機能は、現場で気づかないうちに打ち切ってしまう子がいたために追加した機能です。' },

    { id: 'field', no: 9, title: '現場・感想', at: 138, dur: 20,
      steps: [
        { id: 'stall',   label: '① 工大祭1日目は動かず' },
        { id: 'stick',   label: '② 操縦桿を縦に動かす人' },
      ],
      notes: '<ul><li>工大祭1日目は動かず</li><li>実は仰角を付ける予定で今回ついていなかったので、操縦桿を縦に動かしてしまう人がいた</li></ul>' },

    { id: 'next', no: 10, title: 'これから', at: 158, dur: 10,
      steps: [
        { id: 'event',   label: '1月 青少年のための科学の祭典 東三河大会' },
        { id: 'improve', label: '次の改良' },
      ],
      notes: '今後、1月のイベント出展に向けて<ul><li>仰角を操作可能にする</li><li>命中精度を向上させる</li></ul>ことを目指して改良しています。' },

    // ---- 質疑用（通常の送りでは飛ばす） ----
    { id: 'a1-pv', no: 'A1', title: '30秒PV', hidden: true, steps: [{ id: 'pv',      label: 'PVを再生' }],
      notes: '<p class="aside">質疑の時間には流さない。手元用。</p>' },
    { id: 'a2-system', no: 'A2', title: 'システム構成', hidden: true, steps: [{ id: 'overview', label: '全体のシステム構成図' }, { id: 'robot', label: 'ロボットの中のシステム構成図' }] },
    { id: 'a3-cost', no: 'A3', title: '制作費', hidden: true, steps: [{ id: 'cost',    label: '制作費の内訳' }] },
    { id: 'a4-target', no: 'A4', title: '的が反応しない問題', hidden: true,
      steps: [{ id: 'cause',   label: '原因' }, { id: 'fix',     label: '対策' }] },

    { id: 'qa', no: 'Q', title: '質疑応答', noRail: true,
      steps: [{ id: 'tiles',   label: '質疑応答（クリックで各スライドへ）' }],
      notes: '<p class="aside">タイルをクリックするとそのスライドへ。Q キーでこの画面に戻る。</p>' },
  ],

  // ---- 3D シーン（shared/scene3d.js）----
  // robot.glb は Overall_MockRail.stp を tools/step2glb.py で変換したもの。
  // groups（どの部品をどのまとまりとして扱うか）と shots（カメラ位置）は、確認してから入れる。
  scene: {
    models: [
      { url: 'media/robot.glb' },
      // シングルホイール（ツインモータにする前）の射出部分だけ。tools/glb_extract.py で抜き出し、robot.glb の位置に合わせたもの
      { url: 'media/robot-single.glb', name: 'single' },
    ],
    onlyKept: ['old', 'oldsame'],   // keep に書いたときだけ出すグループ
    groups: {
      // robot-single.glb のうち出さない部品：ツインと同じ部品が同じ位置にあるもの（ツイン版を使う）と、下のモータ（シングルにはない）。old より先に書く
      oldsame: inSub('single', ['Ar27_GT-13_AR:1', 'Ar27_GT-13_AR:2', 'Ar27_GT-15_PP:1', 'Ar27_GT-15_PP:2', 'Ar27_GT-16_PP:1', 'Ar27_GT-16_PP:2',
        'Ar27_GT-17_AP:1', 'Ar27_GT-17_AP:2', 'Ar27_GT-19_3D:1', 'Ar27_GT-19_3D:2', 'Ar27_GT-20_3D:1', 'Ar27_GT-20_3D:2',
        'SFL686ZZ:1', 'SFL686ZZ:2', 'Spacer_M3-D6-L15:1', 'Spacer_M3-D6-L15:2', '1000KV Brushless Motor:2']),
      old: ['(^|/ )single\|single:1( |$)'],   // 旧版（シングルホイール）だけの射出部分。ほかのグループより先に書く（取られないように）
      screw: ['CapScrew'],   // ねじ（M3・M2 のキャップスクリュー）は解体中は出さない（keep に入れない）
      crank:['(^|/ )Ar27_GT-(8|9|10|11|12)_PP\\|'],   // 倍速クランク
      rail: ['(^|/ )角材2×2:'],   // レール（0_carriage の中の角材）。構図から外すときに '!rail'
      feed: inLoader('ball:3', 'Ar27_GT-22_3D-2:1'),   // ラックで押し出す球と押し出す部品（firing より先に書く）
      // 枠5 mech.feed で組み付ける部品（keep に書いた順に組み付く）
      gt32:  inLoader('Ar27_GT-32_AR:1'),
      bevel: inLoader('かさ歯車:3'),
      gt65:  inLoader('Ar27_GT-65_3D:1'),
      gt63:  inLoader('Ar27_GT-63_3D:1'),
      rs385: inLoader('MABUCHI_OneSideShaft_RS-385PH:2'),
      // ツインだけの部品（シングルにはない。枠5 twin で組み付く）。firing より先に書く
      twin: inLoader('Ar27_GT-3_3D:2', 'Ar27_GT-3_3D:3', 'Ar27_GT-77_3D:1', 'Ar27_GT-77_3D:2', 'SFL686ZZ:3', 'SFL686ZZ:4',
        '1000KV Brushless Motor:3', '1000KV Brushless Motor:4'),
      // 発射機構のうちシングルとツインで共通の部品（枠5 の解体で twin と一緒に残す）。Inventor で選んだもの（1_loading-and-muzzle の中）
      firing: inLoader(
        'ball:3',
        'SFL686ZZ:1', 'SFL686ZZ:2',
        'Ar27_GT-13_AR:1', 'Ar27_GT-13_AR:2',
        'Ar27_GT-15_PP:1', 'Ar27_GT-15_PP:2', 'Ar27_GT-16_PP:1', 'Ar27_GT-16_PP:2',
        'Ar27_GT-17_AP:1', 'Ar27_GT-17_AP:2', 'Spacer_M3-D6-L15:1', 'Spacer_M3-D6-L15:2',
        'Ar27_GT-19_3D:1', 'Ar27_GT-19_3D:2', 'Ar27_GT-20_3D:1', 'Ar27_GT-20_3D:2',
        'Ar27_GT-22_3D-2:1',
        // 'Ar27_GT-25_3D:1' は STEP に入っていない。ねじ（M3-CapScrew）は表示しない
      ),
      loader: wholeSub('1_loading-and-muzzle', '1_loading-and-muzzle:1'),   // 上のどれにも入らない残り
      // 弾倉（枠5 mech.gear で丸ごと持ってくる）。GT-38・GT-37・GT-1 だけ普通の色
      magkey: inMagazine('Ar27_GT-38_PP:1', 'Ar27_GT-37_PP:1', 'Ar27_GT-1_3D:2'),
      magballs: inMagazine('ball:2', 'ball:5'),   // 弾倉の中の玉（装填のアニメーションで動かす）
      magazine: wholeSub('1_magazine', '1_magazine:1'),
    },
    assembly: [],
    edges: true,
    shots: {
      // 05-intro の動画と同じ画角（弾倉を後ろのやや左上から）。動画の 1 コマ目と CAD を重ねて合わせた
      intro: { pos: [-0.1308, 0.8802, 0.5005], target: [-0.01, 0.7297, 0.1051], fov: 20 },
      // 05-real・05-twin の写真と同じ画角（発射口を前のやや右上から）。写真と CAD を重ねて合わせた
      photo: { pos: [-0.1052, 0.7921, -0.2117], target: [-0.0184, 0.73, 0.0033], fov: 38 },
    },
    mechanisms: {
      // 倍速クランク：クランク GT-12 → 連結棒 GT-11 → ピニオン GT-10 が固定ラック GT-9 の上を転がり、ラック GT-8 が 2 倍動く
      // 点はモデル座標 [mm]（Overall_MockRail.stp の CAD 上の位置。GT-11・GT-12 の穴とピニオンの軸穴の中心）
      // ピニオンは GT-11 の先端に付く。CAD ではクランクの角度が合っていないので、
      // クランクを回して GT-11 の先端をピニオンの中心に合わせた姿勢を基準にする（止まっているときもこの姿勢）。
      crank: {
        type: 'double-speed-crank', rpm: 30,
        parts: { crank: 'Ar27_GT-12_PP', rod: 'Ar27_GT-11_PP', pinion: 'Ar27_GT-10_PP', rack: 'Ar27_GT-8_PP', fixedRack: 'Ar27_GT-9_PP' },
        axis: [-0.9968, 0, 0.0795], slide: [0.0795, 0.0059, 0.9968],
        center: [1.44, 700.663, 154.53],      // クランクの回転中心（GT-12 の穴）
        pin: [-12.597, 723.413, 145.253],     // GT-12 と GT-11 をつなぐ穴
        rodEnd: [-12.612, 700.622, 89.575],   // GT-11 の先端の穴（CAD 上の位置）
        pinionCenter: [-6.02, 700.662, 120.515], pinionRadius: 5.3,
        withRack: ['Ar27_GT-22_3D-2:1'],   // ラックと一緒に動く
        pushed: ['ball:3'],                // ラックに押され、いちばん先まで行ったところに置いていかれる
      },
      // 装填：モータ（GT-63）→ GT-38（大）→ GT-65・かさ歯車／GT-38（小）→ 弾倉の内歯車 GT-37（GT-1 と一緒に回る）。
      // 弾倉は Z+ 面から見て右回り。
      // 歯数（CAD から数えた）：GT-63 14、GT-38 30/12、GT-37 内歯車 84、GT-65 12 → モータ : 弾倉 = 30/14 × 84/12 = 15 : 1（15:1 は固定。干渉しない範囲でモジュール最大に調整した結果）
      // 回転の速さは弾倉（MAG 回転/秒）を基準に、歯数の比で決める
      // 玉は弾倉と一緒に上がり、いちばん上で弾倉の中心（ball:3 の位置）へ落ちる
      loading: {
        type: 'gear-train', axis: TURRET_Z,
        rotors: [
          { parts: ['Ar27_GT-37_PP:1', 'Ar27_GT-1_3D:2'], center: [-13.7, 722.5, 78.5], rate: MAG },
          { parts: ['Ar27_GT-38_PP:1'], center: [53.04, 700.7, 125.83], rate: MAG * 84 / 12 },              // 内歯車とかみ合う：同じ向き
          { parts: ['Ar27_GT-63_3D:1'], center: [29.37, 726.66, 128.02], rate: -MAG * 84 / 12 * 30 / 14 },  // モータ
          { parts: ['Ar27_GT-65_3D:1', 'かさ歯車1:1'], center: [20.28, 700.66, 137.7], rate: CRANK_RATE },
          // かさ歯車 12 : 12 → 倍速クランクの軸（GT-32・かさ歯車2 も同じ軸）は GT-65 と同じ速さ
          { parts: ['かさ歯車2:1', 'Ar27_GT-32_AR:1'], axis: [-0.9968, 0, 0.0795], center: [1.44, 700.663, 154.53], rate: CRANK_RATE },
        ],
        drive: { mech: 'crank', rate: CRANK_RATE },   // 倍速クランクも同時に回す
        // 玉は羽根（15 枚、24° おき）の間に 1 個ずつ。後ろの羽根に押される（羽根から 11.2° ＝ 玉の半径ぶん前）
        balls: { parts: ['ball:2', 'ball:5'], center: [-13.7, 722.5, 78.5], rate: MAG, fins: 15, fin0: 18.1, gap: 11.2, land: 'ball:3', hide: ['ball:3'] },
      },
    },
  },

  hooks: {},
};

/* ==========================================================================
   スライドごとの動き
   ========================================================================== */
(function () {
  const H = window.DECK.hooks;
  const NS = 'http://www.w3.org/2000/svg';

  // ---- 2. 機体の動き：② 発射。幕（.8 秒）が上がって 1 秒後に DEMO FIRE n（n＝撃つ数）。ロボットは n 発で自分で止まる（繰り返さない） ----
  // 撃っている最中に次のスライドへ進んでも止めない（STOP を送らない）。裏で数え続け、n 発目か DONE DEMO FIRE で予備の STOP を送る
  const fire = { timer: 0, on: false, done: 0, hooked: false };
  const fireCancel = () => clearTimeout(fire.timer);   // まだ送っていない DEMO FIRE だけ取り消す
  H.moves = {
    step({ deck, el, step, preview, replay }) {
      fireCancel();
      tagsWatch(el, preview);
      if (preview || step.id !== 'fire' || !deck.store.get().demo) return;
      if (!fire.hooked) {
        fire.hooked = true;
        deck.Serial.onLine((line) => {
          if (!fire.on) return;
          if (/^(STOPPED CONTROLLER|STOP timeout|ACK STOP)/.test(line)) { fire.on = false; return; }
          const end = /^DONE DEMO FIRE\b/.test(line) || (/^DONE SHOOT\b/.test(line) && ++fire.done >= (deck.store.get().shots | 0 || 6));
          if (end) { fire.on = false; deck.sendSerial('STOP'); }
        });
      }
      if (fire.on && !replay) return;                  // 撃っている最中に ② に戻ってきた：撃ち直さずそのまま続ける
      if (replay) { fire.on = false; deck.sendSerial('STOP'); }   // R：いったん止めてからやり直す
      const n = deck.store.get().shots | 0 || 6;
      fire.timer = setTimeout(() => { fire.done = 0; fire.on = true; deck.sendSerial('DEMO FIRE ' + n); }, 800 + 1000);
    },
    // 撃っている最中なら 'keep' を返す（エンジンはスライドを離れても STOP を送らない）
    leave() { fireCancel(); cancelAnimationFrame(tagsRaf); return fire.on ? 'keep' : undefined; },
  };
  // ① の字幕：02-move の再生位置が各ラベルの data-t（秒）を過ぎたら出す（動画とずれない。プレビューは全部出す）
  let tagsRaf = 0;
  function tagsWatch(el, preview) {
    cancelAnimationFrame(tagsRaf);
    const v = el.querySelector('video[data-media="02-move"]'), tags = [...el.querySelectorAll('.ctl-tag[data-t]')];
    const tick = () => {
      for (const t of tags) t.classList.toggle('on', preview || !v || v.currentTime >= +t.dataset.t - 0.02);
      if (!preview && el.classList.contains('active')) tagsRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  // ---- 3. 実績：数字のカウントアップ ----
  H.results = {
    enter({ el, instant, preview }) {
      el.querySelectorAll('[data-count]').forEach((n, j) => {
        const to = +n.dataset.count;
        if (instant || preview) { n.textContent = to; return; }
        const t0 = performance.now() + (n.closest('.tot') ? 250 : 0), dur = 350;
        const f = (t) => {
          const p = Math.min(1, Math.max(0, (t - t0) / dur));
          n.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
          if (p < 1) n._raf = requestAnimationFrame(f);
        };
        cancelAnimationFrame(n._raf);
        n._raf = requestAnimationFrame(f);
      });
    },
    step(ctx) { if (ctx.replay) this.enter(ctx); },
  };

  // ---- 5. 歯車列の最適化（gearcore.js を実際に回す） ----
  // 採用した解。null のときは成立解のうちモジュールが最大のもの（同じなら余裕 score が大きいもの）を表示する。
  //   例: { m1: 1.5, m2: 1.5, zr: 14, zb: 16, zg1: 40, zg2: 40, zy: 105 }
  const GEAR_PICK = null;

  const gear = {
    search: null, results: [], started: false, done: false, raf: 0, timer: 0,
    G: () => window.GearCore,
    cfg() { return Object.assign({}, this.G().DEFAULTS, { ratioTolPct: 0 }); },
    // ページを開いたら裏で探索しておく（数秒〜）
    precompute() {
      if (this.started || !this.G()) return;
      this.started = true;
      const s = this.G().createSearch({ ratioTolPct: 0 });
      this.search = s;
      const loop = () => {
        s.step(12);
        if (!s.done) this.timer = setTimeout(loop, 4);
        else this.done = true;
      };
      setTimeout(loop, 1500);
    },
    pick() {
      const R = this.search ? this.search.results : [];
      if (!R.length) return null;
      if (GEAR_PICK) {
        const hit = R.find((r) => ['m1', 'm2', 'zr', 'zb', 'zg1', 'zg2', 'zy'].every((k) => r[k] === GEAR_PICK[k] || (k === 'zr' && r.zrList.includes(GEAR_PICK.zr))));
        if (hit) return Object.assign({}, hit, { zr: GEAR_PICK.zr });
      }
      const mod = (r) => Math.min(r.m1, r.m2);
      return R.reduce((a, b) => (mod(b) > mod(a) || (mod(b) === mod(a) && b.score > a.score) ? b : a));
    },
    // 1 つの解を SVG に描く
    layout(r, svg) {
      const G = this.G(), cfg = this.cfg();
      const s = { m1: r.m1, m2: r.m2, zr: r.zr, zb: r.zb, zg1: r.zg1, zg2: r.zg2, zy: r.zy };
      const D = G.derive(cfg, s);
      let P = r.pl ? G.positions(cfg, s, D, r.pl) : null;
      if (!P && r.centers) P = r.centers;
      if (!P) return null;
      const ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
      const wrap = (t, p) => t - p * Math.round(t / p);
      const beta = ang([0, 0], P.G);
      const ph = { Y: beta, G2: beta, G1: D.layered ? ang(P.G, P.B) : beta };
      for (const [id, c] of [['B', P.B], ['R', P.R]]) {
        const g = D[id], gam = ang(P.G, c), p1 = (2 * Math.PI) / D.G1.z;
        const eps = wrap(ph.G1 - gam, p1);
        ph[id] = gam + Math.PI - (eps * D.G1.z) / g.z + Math.PI / g.z;
      }
      const list = [['Y', [0, 0], 'var(--mustard)'], ['G1', P.G, '#3BAA5C']];
      if (D.layered) list.push(['G2', P.G, '#7FD08F']);
      list.push(['R', P.R, 'var(--orange)'], ['B', P.B, '#2F6FD6']);
      const deg = (x) => (x * 180) / Math.PI;
      const parts = G.PARTS.filter((p) => !p.purpleOnly).map((p) => `<path class="part" d="M${p.poly.map((q) => q.join(' ')).join('L')}Z"/>`).join('');
      const gears = list.map(([id, c, col]) => {
        const pts = G.toothOutline(D[id], cfg, 0, 4);
        const d = 'M' + pts.map((q) => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z';
        return `<g transform="translate(${c[0]} ${c[1]})"><g class="rot" data-id="${id}" data-ph="${deg(ph[id])}" transform="rotate(${deg(ph[id])})">
          <path class="gear" d="${d}" fill="${D[id].internal ? 'none' : col}" fill-opacity="${D[id].internal ? 0 : 0.85}" stroke="${D[id].internal ? col : 'var(--ink)'}" stroke-width="${D[id].internal ? 3 : 0.7}"/>
          ${D[id].internal ? '' : '<circle r="1.6" fill="var(--ink)"/><path d="M0 0H' + (D[id].d / 2 - 2).toFixed(1) + '" stroke="var(--ink)" stroke-width=".8"/>'}</g></g>`;
      }).join('');
      svg.innerHTML = `<g transform="scale(1 -1)">${parts}${gears}</g>`;
      // 角速度（赤 = 1）: 外歯車どうしは逆回転、内歯車は同方向
      const wR = 1, wG = (-wR * D.R.z) / D.G1.z, wB = (-wG * D.G1.z) / D.B.z, wY = (wG * D.G2.z) / D.Y.z;
      svg._w = { R: wR, G1: wG, G2: wG, B: wB, Y: wY };
      return D;
    },
    spin(svg, speed) {
      cancelAnimationFrame(this.raf);
      const rots = Array.from(svg.querySelectorAll('.rot'));
      const t0 = performance.now();
      const f = (t) => {
        const a = ((t - t0) / 1000) * speed;
        rots.forEach((g) => g.setAttribute('transform', `rotate(${+g.dataset.ph + a * svg._w[g.dataset.id]})`));
        this.raf = requestAnimationFrame(f);
      };
      this.raf = requestAnimationFrame(f);
    },
    // 寄り道に入ったときの演出：15:1 は固定 → 干渉しない組み合わせを探索 → モジュール最大の解
    play(el, instant) {
      const svg = el.querySelector('.gears');
      const $ = (s) => el.querySelector(s);
      const ratio = $('.g-ratio-v'), verdict = $('.g-verdict'), bar = $('.g-meter .bar i');
      const tried = $('.g-tried'), found = $('.g-found'), ticker = $('.g-ticker');
      clearTimeout(this.seq); cancelAnimationFrame(this.raf); cancelAnimationFrame(this.cnt);
      const G = this.G();
      if (!G) return;
      this.precompute();
      const S = this.search;
      const showFinal = () => {
        const p = this.pick();
        if (!p) { verdict.textContent = '探索中…'; this.seq = setTimeout(showFinal, 400); return; }
        this.layout(p, svg);
        this.spin(svg, 260);
        const rv = p.ratio;
        ratio.textContent = (Math.round(rv * 10) / 10) + ' : 1';
        verdict.textContent = `モジュール最大 m${p.m1 === p.m2 ? p.m1 : p.m1 + ' / ' + p.m2}`; verdict.classList.add('ok');
        bar.style.width = '100%';
        tried.textContent = (S ? S.total : 0).toLocaleString();
        found.textContent = (S ? S.results.length : 0).toLocaleString();
        const li = document.createElement('li');
        li.className = 'pick';
        li.textContent = `採用  m${p.m1}${p.m1 === p.m2 ? '' : '/' + p.m2}  赤${p.zr} 青${p.zb} 緑${p.zg1}${p.layered ? '/' + p.zg2 : ''} 黄${p.zy}`;
        ticker.prepend(li);
      };
      ticker.innerHTML = '';
      verdict.classList.remove('ok');
      if (instant) { showFinal(); return; }
      // ① 15:1 は固定。ここから干渉しない組み合わせを探す
      svg.innerHTML = '';
      ratio.textContent = '15 : 1'; verdict.textContent = '固定';
      bar.style.width = '0%'; tried.textContent = '0'; found.textContent = '0';
      // ② 探索の早送り（成立解を次々に描く）
      this.seq = setTimeout(() => {
        cancelAnimationFrame(this.raf);
        verdict.textContent = '探索中…';
        const total = S ? S.total : 0;
        const t0 = performance.now(), dur = 2600;
        let lastDraw = 0;
        const f = (t) => {
          const p = Math.min(1, (t - t0) / dur);
          const e = 1 - Math.pow(1 - p, 2);
          const R = S ? S.results : [];
          const nf = Math.round(R.length * e);
          tried.textContent = Math.round(total * e).toLocaleString();
          found.textContent = nf.toLocaleString();
          bar.style.width = (e * 100).toFixed(1) + '%';
          if (t - lastDraw > 140 && R.length) {
            lastDraw = t;
            const r = R[Math.floor(Math.random() * R.length)];
            this.layout(r, svg);
            const li = document.createElement('li');
            li.className = 'ok';
            li.textContent = `✓ m${r.m1}${r.m1 === r.m2 ? '' : '/' + r.m2}  赤${r.zr} 青${r.zb} 緑${r.zg1}${r.layered ? '/' + r.zg2 : ''} 黄${r.zy}`;
            ticker.prepend(li);
            while (ticker.children.length > 14) ticker.lastChild.remove();
          }
          if (p < 1) this.cnt = requestAnimationFrame(f);
          else showFinal();
        };
        this.cnt = requestAnimationFrame(f);
      }, 1600);
    },
    stop() { clearTimeout(this.seq); cancelAnimationFrame(this.raf); cancelAnimationFrame(this.cnt); },
  };
  if (!(window.ArteDeck && window.ArteDeck.IS_PREVIEW)) gear.precompute();

  H.mech = {
    step({ el, step, instant }) {
      if (step.detour === 'gear') gear.play(el, instant); else gear.stop();
    },
    leave() { gear.stop(); },
  };
})();
