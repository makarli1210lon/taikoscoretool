/* 太鼓スコア記録：電波がなくても画面を開けるようにするためのファイル
   ・通信できるときは常に最新のファイルを取得し、端末に保存し直す（更新はすぐ反映される）
   ・通信できない／4秒以内に応答がないときは、保存しておいたファイルで表示する
   ・サーバー（Google Apps Script）への送信はここでは扱わない（同じサイト内のファイルだけが対象） */
const CACHE = 'taiko-score-v2.90';
const FILES = ['./', './index.html', './common.js', './dan.js', './dan-gauge.js', './dan-view.js', './cal.js', './graph.js', './dan-snap.js', './dan-img.js', './style.css', './config.js', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  './fonts/dan-brush.woff2', './fonts/dimg-latin.woff2',
  ...['gold', 'silver', 'normal', 'gaiden'].map(k => `./img/bg/dan_${k}.webp`),
  ...['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9', 'i_rb', 'i_gd', 'i_sv', 'i_bz', 'i_wt', 'n1_rb', 'n1_gd', 'n2_sv', 'n3_bz', 'pt'].map(k => `./img/rnum/${k}.webp`),
  ...['iw', 'id', 'is', 'mg', 'mg1', 'mk', 'mk1', 'mp', 'mp1', 'mp2', 'kw'].map(k => `./img/rank/${k}.png`),
  // 段位の条件ゲージの画像
  ...['c-0', 'c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6', 'c-7', 'c-8', 'c-9', 'c-dot', 'c-ge', 'c-lt', 'c-minus', 'c-pct', 'c-plus', 'fail', 'k-0', 'k-1', 'k-2', 'k-3', 'k-4', 'k-5', 'k-6', 'k-7', 'k-8', 'k-9', 'k-ato', 'k-best', 'k-cnt', 'k-dot', 'k-kai', 'k-minus', 'k-pct', 'k-plus', 'k-red', 'kg-0', 'kg-1', 'kg-2', 'kg-3', 'kg-4', 'kg-5', 'kg-6', 'kg-7', 'kg-8', 'kg-9', 'kg-ato', 'kg-best', 'kg-cnt', 'kg-dot', 'kg-gold', 'kg-kai', 'kg-minus', 'kg-pct', 'kg-plus', 'l-bad', 'l-combo', 'l-good', 'l-hit', 'l-ok', 'l-roll', 'l-score', 'l-soul', 's-1', 's-2', 's-3', 'vc-0', 'vc-1', 'vc-2', 'vc-3', 'vc-4', 'vc-5', 'vc-6', 'vc-7', 'vc-8', 'vc-9', 'vc-dot', 'vc-minus', 'vc-plus', 'vd-0', 'vd-1', 'vd-2', 'vd-3', 'vd-4', 'vd-5', 'vd-6', 'vd-7', 'vd-8', 'vd-9', 'vd-dot', 'vd-minus', 'vd-plus', 'vg-0', 'vg-1', 'vg-2', 'vg-3', 'vg-4', 'vg-5', 'vg-6', 'vg-7', 'vg-8', 'vg-9', 'vg-dot', 'vg-minus', 'vg-plus', 'vw-0', 'vw-1', 'vw-2', 'vw-3', 'vw-4', 'vw-5', 'vw-6', 'vw-7', 'vw-8', 'vw-9', 'vw-dot', 'vw-minus', 'vw-plus'].map(n => `./img/gauge/${n}.webp`),
  ...['easy', 'normal', 'hard', 'oni', 'ura'].flatMap(c => [`./img/course-${c}.svg`, `./img/course-${c}-gray.svg`]),
  ...['none', 'clear', 'fc', 'ap'].map(k => `./img/crown-${k}.svg`)];

self.addEventListener('install', e => {
  // ブラウザに残った古いファイルを使わないよう、必ずサーバーから取り直す
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('taiko-score-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // 画面のファイル（index.html）と部品（common.js など）の版がずれないよう、ブラウザの一時保存を使わずに確認する
    const net = (req.mode === 'navigate' ? fetch(req) : fetch(req, { cache: 'no-cache' })).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; });
    const timeout = new Promise(r => setTimeout(r, 4000));
    try {
      const res = await Promise.race([net, timeout]);
      if (res) return res;
    } catch (err) { /* オフライン */ }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    return net; // 保存されていないファイルは通信の結果を待つ
  })());
});
