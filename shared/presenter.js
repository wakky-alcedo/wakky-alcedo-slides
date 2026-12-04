/* ==========================================================================
   発表者画面。スライド画面（index.html）と BroadcastChannel で同期する。
   スライド画面が閉じていても、ここから「スライド画面を開く」で開ける。
   ========================================================================== */
(function () {
  'use strict';
  const D = window.ArteDeck, S = window.ArteSettings, def = window.DECK;
  const $ = (s, r = document) => r.querySelector(s);
  const fmt = D.fmt;
  const store = D.makeStore('arte-settings:' + def.id, Object.assign({ demo: true, talk: 180, qa: 180, baud: 115200, timerView: 'both' }, def.defaults || {}));
  const slides = def.slides.map((s, idx) => Object.assign({ steps: [{ label: '' }], hidden: false, idx }, s));
  const order = slides.filter((s) => !s.hidden).map((s) => s.idx);
  const ch = new BroadcastChannel('arte-deck:' + def.id);
  const state = { slide: 0, step: 0, seen: 0, serial: false };

  // ---- 画面 ----
  document.body.innerHTML = `
  <header class="p-top">
    <div class="timers">
      <div class="tm" data-t="remain"><small>残り</small><b class="t-remain">3:00</b><em class="t-phase">発表</em></div>
      <div class="tm" data-t="elapsed"><small>経過</small><b class="t-elapsed">0:00</b><em class="t-pace"></em></div>
    </div>
    <div class="tgroup">
      <div class="seg" role="group" aria-label="時間の表示">
        <button class="btn" data-view="remain">残り</button><button class="btn" data-view="elapsed">経過</button><button class="btn" data-view="both">両方</button>
      </div>
      <div class="seg">
        <button class="btn" data-a="t-toggle">開始</button><button class="btn" data-a="t-reset">リセット</button><button class="btn" data-a="t-qa">質疑開始</button>
      </div>
    </div>
    <div class="status">
      <span class="dot d-aud">スライド画面</span><span class="dot d-ser">ロボット</span>
      <button class="btn" data-a="open">スライド画面を開く</button>
      <button class="btn" data-a="overview">全体表示</button>
      <button class="btn" data-a="black">黒画面</button>
      <button class="btn" data-a="settings">⚙ 設定</button>
    </div>
  </header>
  <main class="p-main">
    <section class="p-now">
      <div class="p-label"><span class="latin">NOW</span> <span class="now-sid sid"></span><span class="now-title"></span><span class="plan"></span>
        <label class="now-size" title="NOW の大きさ（左いっぱいで消す）">⇔ <input type="range" min="0" max="100" step="1"></label></div>
      <div class="frame"><iframe class="pv-now" src="index.html?mode=preview" title="現在"></iframe></div>
    </section>
    <section class="p-next">
      <div class="p-label"><span class="latin">NEXT</span> 次に押すと…</div>
      <div class="next-text"></div>
      <div class="frame small"><iframe class="pv-next" src="index.html?mode=preview" title="次"></iframe></div>
      <ol class="steps"></ol>
    </section>
    <section class="p-notes">
      <div class="p-label"><span class="latin">SCRIPT</span> 原稿</div>
      <div class="notes"></div>
    </section>
  </main>
  <footer class="p-bottom">
    <button class="btn big" data-a="prev">◀ 戻る</button>
    <button class="btn big" data-a="replay">↻ もう一度</button>
    <button class="btn big primary" data-a="next">進む ▶</button>
  </footer>`;

  // ---- タイマー（sessionStorage に保存。再読み込みしても続く） ----
  const TK = 'arte-timer:' + def.id;
  const T = Object.assign({ running: false, start: 0, acc: 0, qaStart: 0, phase: 'talk' }, JSON.parse(sessionStorage.getItem(TK) || '{}'));
  const saveT = () => sessionStorage.setItem(TK, JSON.stringify(T));
  const elapsed = () => (T.acc + (T.running ? Date.now() - T.start : 0)) / 1000;
  const tStart = () => { if (!T.running) { T.running = true; T.start = Date.now(); saveT(); } };
  const tPause = () => { if (T.running) { T.acc += Date.now() - T.start; T.running = false; saveT(); } };
  const tReset = () => { Object.assign(T, { running: false, start: 0, acc: 0, qaStart: 0, phase: 'talk' }); saveT(); };
  const tQa = () => { tStart(); if (T.phase !== 'qa') { T.phase = 'qa'; T.qaStart = elapsed(); saveT(); } };

  function tick() {
    const st = store.get(), e = elapsed();
    let remain, phase;
    if (T.phase === 'qa') { remain = st.qa - (e - T.qaStart); phase = '質疑'; }
    else { remain = st.talk - e; phase = '発表'; }
    $('.t-remain').textContent = fmt(remain);
    $('.t-phase').textContent = phase + (T.running ? '' : '（停止中）');
    $('.t-elapsed').textContent = fmt(e);
    const tmR = $('[data-t=remain]');
    tmR.classList.toggle('warn', remain <= 30 && remain > 0);
    tmR.classList.toggle('over', remain <= 0);
    // 予定とのずれ（発表中のみ）
    const s = slides[state.slide];
    const pace = $('.t-pace');
    if (T.phase === 'talk' && s.at != null && (T.running || e > 0)) {
      const end = s.at + (s.dur || 0);
      const d = e - end;
      pace.textContent = e < s.at ? `予定より ${Math.round(s.at - e)}秒 早い` : d > 0 ? `予定より ${Math.round(d)}秒 遅れ` : `予定どおり（残り${Math.round(-d)}秒）`;
      pace.className = 't-pace ' + (d > 3 ? 'late' : '');
    } else pace.textContent = '';
    $('.p-top [data-a=t-toggle]').textContent = T.running ? '一時停止' : (e > 0 ? '再開' : '開始');
  }
  setInterval(tick, 200);

  const applyView = () => {
    const v = store.get().timerView;
    document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    $('[data-t=remain]').hidden = v === 'elapsed';
    $('[data-t=elapsed]').hidden = v === 'remain';
  };
  store.on(applyView); applyView();

  // ---- 状態の表示 ----
  const peekNext = (i, k) => {
    const s = slides[i];
    if (k < s.steps.length - 1) return { i, k: k + 1 };
    const pos = order.indexOf(i);
    const nx = pos >= 0 ? order[pos + 1] : order.find((x) => x > i);
    return nx == null ? null : { i: nx, k: 0 };
  };
  const pvNow = $('.pv-now'), pvNext = $('.pv-next');
  // NOW の大きさ（0〜100%、0 で消す）。会場でカンペとして使うときは小さく・消して原稿を広く。この PC に覚えておく
  const NK = 'arte-now-size:' + def.id;
  const nowSize = $('.now-size input');
  const setNow = (v) => { v = Math.max(0, Math.min(100, +v)); document.body.style.setProperty('--now', v); document.body.classList.toggle('now-hidden', v < 3); nowSize.value = v; };
  setNow(localStorage.getItem(NK) ?? 100);
  nowSize.oninput = () => { setNow(nowSize.value); localStorage.setItem(NK, nowSize.value); };
  // PageUp / PageDown（クリッカー）はスライダーに取られず、戻る・進むに使う。動かし終えたらフォーカスを外す
  nowSize.onkeydown = (e) => { if (e.key === 'PageUp' || e.key === 'PageDown') e.preventDefault(); else e.stopPropagation(); };
  nowSize.onchange = () => nowSize.blur();
  const post = (fr, i, k) => fr.contentWindow && fr.contentWindow.postMessage({ type: 'goto', slide: i, step: k }, '*');
  function render() {
    const s = slides[state.slide];
    const nx = peekNext(state.slide, state.step);
    $('.now-sid').textContent = `${s.id}.${(s.steps[state.step] || {}).id || state.step}`;
    $('.now-title').textContent = `${s.no != null ? s.no + '. ' : ''}${s.title || s.id}（${state.step + 1}/${s.steps.length}）`;
    $('.plan').textContent = s.at != null ? `予定 ${fmt(s.at)}–${fmt(s.at + (s.dur || 0))}（${s.dur}秒）` : (s.hidden ? '質疑用' : '');
    $('.notes').innerHTML = s.notes || '<span class="muted">（原稿なし）</span>';
    $('.steps').innerHTML = s.steps.map((st, j) => `<li class="${j === state.step ? 'cur' : j < state.step ? 'done' : ''}">${st.id ? `<span class="sid">${s.id}.${st.id}</span> ` : ''}${st.label || '（表示）'}${st.serial ? ` <code>${st.serial}</code>` : ''}${st.detour ? ' <span class="tag">寄り道</span>' : ''}</li>`).join('');
    if (nx) {
      const ns = slides[nx.i], st = ns.steps[nx.k];
      const sid = st.id ? `<span class="sid">${ns.id}.${st.id}</span> ` : '';
      $('.next-text').innerHTML = nx.i === state.slide
        ? `${sid}<b>${st.label || '次の表示'}</b>${st.serial ? `<code>${st.serial}</code>` : ''}`
        : `<span class="muted">次のスライドへ →</span> <b>${ns.no != null ? ns.no + '. ' : ''}${ns.title}</b>${st.label ? `<br>${sid}${st.label}` : ''}`;
      post(pvNext, nx.i, nx.k);
    } else {
      $('.next-text').innerHTML = '<span class="muted">最後のスライドです</span>';
      post(pvNext, state.slide, state.step);
    }
    post(pvNow, state.slide, state.step);
  }
  addEventListener('message', (e) => { if (e.data && e.data.type === 'preview-ready') render(); });

  // ---- 通信 ----
  const send = (cmd, extra) => ch.postMessage(Object.assign({ type: 'cmd', cmd }, extra || {}));
  ch.onmessage = (e) => {
    const d = e.data || {};
    if (d.type === 'state') {
      const prevSlide = state.slide, first = !state.seen;
      Object.assign(state, { slide: d.slide, step: d.step, seen: Date.now(), serial: d.serial });
      // 自動：タイトルにいるあいだはタイマーを 0 に戻しておく（リハーサルのあともタイトルに戻すだけでよい）
      if (d.slide === 0 && (T.running || elapsed() > 0)) tReset();
      // 自動：タイトルから進んだら発表タイマー開始（発表者画面を開いた時点ですでに進んでいて 0 のときも開始）、質疑画面で質疑タイマー開始
      if ((prevSlide === 0 || first) && d.slide > 0 && !T.running && elapsed() === 0) tStart();
      if (slides[d.slide] && slides[d.slide].id === 'qa') tQa();
      render();
    } else if (d.type === 'serial-log') {
      S.remoteSerial = { connected: d.connected, log: d.log };
      state.serial = d.connected; state.seen = Date.now();
      S.refreshSerial && S.refreshSerial();
    }
  };
  setInterval(() => {
    const alive = Date.now() - state.seen < 4000;
    $('.d-aud').classList.toggle('ok', alive);
    $('.d-ser').classList.toggle('ok', alive && state.serial || D.Serial.connected);
    ch.postMessage({ type: 'hello' });
  }, 1500);
  ch.postMessage({ type: 'hello' });

  // ---- 操作 ----
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a],[data-view]');
    if (!b || e.target.closest('dialog')) return;
    if (b.dataset.view) return store.set({ timerView: b.dataset.view });
    const a = b.dataset.a;
    if (a === 'next' || a === 'prev' || a === 'replay' || a === 'overview' || a === 'black') send(a);
    else if (a === 't-toggle') T.running ? tPause() : tStart();
    else if (a === 't-reset') tReset();
    else if (a === 't-qa') { tQa(); send('gotoId', { id: 'qa' }); }
    else if (a === 'open') window.open('index.html#s=' + state.slide + '&k=' + state.step, 'arte-audience');
    else if (a === 'settings') S.open();
    b.blur();
  });
  addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea, dialog')) return;
    const k = e.key;
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); send('next'); }
    else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(k)) { e.preventDefault(); send('prev'); }
    else if (k === 'r' || k === 'R') send('replay');
    else if (k === 'o' || k === 'O') send('overview');
    else if (k === 'b' || k === 'B' || k === '.') send('black');
    else if (k === 'q' || k === 'Q') { tQa(); send('gotoId', { id: 'qa' }); }
    else if (k === 's' || k === 'S') S.open();
  });

  S.mount({ store, ch }, { remote: true });
  render(); tick();
})();
