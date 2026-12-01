/* オフライン保存（sw.js）の登録と状態表示。
   公開版（https）でだけ動く。localhost（start.bat など）では何もしない。
   状態は [data-offline-state] の要素に表示し、[data-offline-save] のボタンで全部保存し直す。 */
(function () {
  'use strict';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const els = () => document.querySelectorAll('[data-offline-state]');
  const show = (text, ok) => els().forEach((el) => { el.textContent = text; el.classList.toggle('ok', !!ok); });
  if (new URLSearchParams(location.search).get('mode') === 'preview') return;
  const force = new URLSearchParams(location.search).has('sw');   // 動作確認用：?sw を付けると localhost でも有効
  if (!('serviceWorker' in navigator) || ((location.protocol !== 'https:' || local) && !force)) {
    const t = local ? 'このPCのサーバーで表示中（ネット不要）' : 'オフライン保存はこの環境では使えません';
    document.addEventListener('DOMContentLoaded', () => show(t, local));
    window.ArteOffline = { refresh() { show(t, local); } };
    return;
  }
  // sw.js はサイトの一番上に置く（どのページから開いても同じ）
  const root = document.currentScript.src.replace(/shared\/offline\.js.*$/, '');
  navigator.serviceWorker.register(root + 'sw.js', { scope: root }).catch((e) => show('オフライン保存に失敗: ' + e.message));

  const ask = (type) => navigator.serviceWorker.ready.then((r) => r.active && r.active.postMessage({ type }));
  navigator.serviceWorker.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.type === 'offline-status') {
      if (!d.total) show('オフライン保存：開発版のため保存しません');
      else if (d.saved >= d.total) show(`オフライン保存：済（${d.total} ファイル）ネットが切れても動きます`, true);
      else show(`オフライン保存：${d.saved}/${d.total} ファイル（保存中、またはネット待ち）`);
    } else if (d.type === 'offline-progress') show(`オフライン保存中… ${d.done}/${d.total}`);
  });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-offline-save]')) ask('precache'); });
  window.ArteOffline = { refresh: () => ask('status') };
  // 開いたら状態を確認し、足りなければ保存を進める
  navigator.serviceWorker.ready.then(() => { ask('status'); setTimeout(() => ask('precache'), 1500); });
})();
