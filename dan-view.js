/* 太鼓スコア記録：段位道場モード（プレイヤー画面）
   index.html の本体スクリプトより前に読み込む（関数の中から本体の db・state・save などを使う） */
'use strict';
/** 段位タブの表示状態 */
const danSt = {
  ver: null,            // 表示中のバージョン
  open: new Set(),      // 一覧で開いている段位（お題のID）
  mode: {},             // 開いた欄の表示（'red' 赤合格 ／ 'gold' 金合格）
  stack: [],            // 一覧の先の画面 [{ t:'page'|'form'|'rec', id, danId }]
  incDan: true,         // 譜面別統計に段位内プレイを含める
  form: null,           // 入力中の挑戦（写真の一時保管など）
  delOpen: false,
  thSrc: 'all',         // 理論値チェック・曲別理論値の対象：'all' 全て ／ 'dan' 段位のみ ／ 'normal' 通常演奏のみ
  tgEdit: null,         // 曲別の目標を編集中の段位ID
  gType: 'all',         // 外伝の種類の絞り込み：'all' ／ 'revival' 復活 ／ 'special' 特別
  gLive: true,          // 外伝：開催中（と開始前）だけを表示
  gSort: 'date'         // 外伝の並び：'date' 新しい順 ／ 'gdesc' 目安の高い順 ／ 'gasc' 目安の低い順
};
let danStLoaded = false;
function danPrefs() {
  if (danStLoaded) return; danStLoaded = true;
  try { const v = localStorage.getItem('taikoScore.incDan'); if (v != null) danSt.incDan = v === '1'; } catch (e) {}
  try { const v = localStorage.getItem('taikoScore.thSrc'); if (['all', 'dan', 'normal'].includes(v)) danSt.thSrc = v; } catch (e) {}
  try { const v = localStorage.getItem('taikoScore.danView'); if (v === 'ver' || v === 'rank' || v === 'gaiden') danSt.view = v; } catch (e) {}
  try { const v = JSON.parse(localStorage.getItem('taikoScore.gaidenFilter') || 'null'); if (v) { danSt.gType = v.type || 'all'; danSt.gLive = v.live !== false; danSt.gSort = ['date', 'gdesc', 'gasc'].includes(v.sort) ? v.sort : 'date'; } } catch (e) {}
}
function setThSrc(v) { danSt.thSrc = v; try { localStorage.setItem('taikoScore.thSrc', v); } catch (e) {} render(); }

/* ----- 曲別理論値・目標 ----- */
const TH_SRC = { all: '全て', dan: '段位のみ', normal: '通常演奏のみ' };
/** 理論値の対象になる、その譜面のプレイ（通常演奏・段位内プレイ） */
function thPlays(chartId) {
  const src = danSt.thSrc;
  const normal = src === 'dan' ? [] : db.records.filter(r => !r.deleted && r.songId === chartId);
  return src === 'normal' ? normal : normal.concat(danVirtualFor(chartId));
}
/** 自分で決めた曲別の目標（端末ごと）{ [段位ID]: { [条件の種類]: [1曲目, 2曲目, 3曲目] } } */
function tgLoad() { try { return JSON.parse(localStorage.getItem('taikoScore.danTargets') || '{}') || {}; } catch (e) { return {}; } }
function tgSave(all) { try { localStorage.setItem('taikoScore.danTargets', JSON.stringify(all)); } catch (e) {} }
/** 曲別理論値で見る2項目（3曲通しの条件から優先順に。最大コンボ・魂ゲージは除く） */
function thItems(d) {
  const tot = (d.conds || []).filter(c => c.scope !== 'per');
  const of = t => tot.find(c => c.type === t);
  const order = [of('ok') ? 'ok' : of('good') ? 'good' : null, 'bad', 'score', 'roll', 'hit'].filter(Boolean);
  const items = order.filter(t => of(t)).slice(0, 2).map(t => ({ type: t, c: of(t) }));
  if (!items.length) items.push({ type: 'ok', c: null });
  if (items.length < 2) items.push(items[0].type === 'bad' ? { type: 'ok', c: null } : { type: 'bad', c: null });
  // pri：プレイを選ぶときの優先順（条件のある項目が先）。表示は、不可だけの条件で可を補ったときだけ「可→不可」の順にする
  const out = items.map((x, k) => ({ ...x, pri: k, op: x.type === 'ok' || x.type === 'bad' ? 'lt' : 'ge' }));
  return out[0].type === 'bad' && out[1].type === 'ok' && !out[1].c ? [out[1], out[0]] : out;
}
/** 許される数を3曲目から1つずつ割り振る（例：14 → 4／5／5） */
function thDist(n) { const sh = [0, 0, 0]; for (let k = 0; k < Math.max(0, n); k++) sh[2 - (k % 3)]++; return sh; }
/** 赤合格を基準にした自動の目標（スコア・連打数・たたけた数は自動なし） */
function thAutoTarget(item, charts) {
  const c = item.c;
  if (!c || c.red == null) return [null, null, null];
  if (item.op === 'lt') return thDist(c.red - 1);       // 可・不可：1曲ごとに許される数
  if (item.type === 'good') {                            // 良：「ノーツ数の合計−合格の値」を良以外に許される数として割り振る
    if (!charts.every(s => s && s.maxCombo)) return [null, null, null];
    const sh = thDist(charts.reduce((a, s) => a + s.maxCombo, 0) - c.red);
    return charts.map((s, i) => s.maxCombo - sh[i]);
  }
  return [null, null, null];
}
/**
 * 演奏スキップなどで不可が極端に多いリザルトか（v2.8.3）
 *  不可 ≥ 不可の条件×2（3曲合計の条件はその値、曲別はその曲の値）、または 不可 ＞ ノーツ数の10%
 */
function thSkip(r, d, i, chart) {
  if (r.bad == null) return false;
  const c = (d.conds || []).find(x => x.type === 'bad');
  const red = c ? (Array.isArray(c.red) ? c.red[i] : c.red) : null;
  // 譜面分岐のある曲は、そのプレイの判定の合計を総ノーツ数とする
  const notes = chart && brOf(chart) && !chart._br && r.good != null ? r.good + r.ok + r.bad : chart && chart.maxCombo;
  return (red != null && r.bad >= red * 2) || (!!notes && r.bad > notes * 0.1);
}
/**
 * 曲ごとに、目標に対して一番よいプレイを選ぶ
 *  スキップ扱いでない → (スキップ扱いどうしは不可が少ない) → 目標までの不足の合計（ノーツ数換算）が小さい → 満たした項目が多い → …
 */
function thPick(plays, items0, tg0, chart, skip) {
  const ord = items0.map((_, k) => k).sort((a, b) => (items0[a].pri ?? a) - (items0[b].pri ?? b));
  const items = ord.map(k => items0[k]), tg = ord.map(k => tg0[k]);
  const val = (r, t) => danTrackVal(r, t, chart);
  const ok = r => r.good != null && r.ok != null && r.bad != null && items.every(it => val(r, it.type) != null);
  const better = (op, a, b) => op === 'lt' ? a - b : b - a;   // 負なら a の方がよい
  // スコアの不足は1ノーツ分の点数で割ってノーツ数に換算する
  const unit = t => t === 'score' && chart && chart.maxCombo ? 1e6 / chart.maxCombo : 1;
  const info = r => items.map((it, k) => {
    const v = val(r, it.type), t = tg[k];
    if (t == null) return { v, met: null, short: 0 };
    const met = it.op === 'lt' ? v <= t : v >= t;
    return { v, met, short: met ? 0 : Math.abs(v - t) / unit(it.type) };
  });
  const sk = r => (skip && skip(r) ? 1 : 0);
  const cmp = (a, b) => {
    const A = info(a), B = info(b);
    const cnt = X => X.filter(x => x.met).length, sum = X => X.reduce((s, x) => s + x.short, 0);
    return (sk(a) - sk(b))                                                     // スキップ扱いは後回し
      || (sk(a) && sk(b) ? a.bad - b.bad : 0)                                  // スキップ扱いどうしは不可が少ない方
      || (sum(A) - sum(B))                                                     // 目標までの不足の合計が小さい
      || (cnt(B) - cnt(A))                                                     // 目標を満たした項目が多い
      || ((B[0].met ? 1 : 0) - (A[0].met ? 1 : 0))                             // 片方だけなら項目1を満たす方
      || (A[0].short - B[0].short) || (A[1].short - B[1].short)                // 満たしていない項目は目標に近い方
      || better(items[1].op, A[1].v, B[1].v) || better(items[0].op, A[0].v, B[0].v)   // 項目2、項目1がよい方
      || (b.good - a.good) || (a.ok - b.ok) || (a.bad - b.bad) || ((b.roll || 0) - (a.roll || 0))
      || (ts(a.playedAt) - ts(b.playedAt));                                    // 最後はプレイ日が古い方
  };
  const list = plays.filter(ok);
  return list.length ? list.sort(cmp)[0] : null;
}
function setIncDan(on) { danSt.incDan = !!on; try { localStorage.setItem('taikoScore.incDan', on ? '1' : '0'); } catch (e) {} touch(); render(); }

/* ===================== データ ===================== */
function normDan(d) {
  if (!d || !d.id || d.rank == null) return null;
  const rank = Number(d.rank);
  if (!danValidRank(rank)) return null;   // 知らない段位番号（新しいサーバーのデータなど）は読み飛ばす
  const o = { id: String(d.id), version: String(d.version || ''), rank, name: danName(rank),
    chartIds: Array.isArray(d.chartIds) ? d.chartIds.slice(0, 3) : [], soulRed: nn(d.soulRed), soulGold: nn(d.soulGold),
    conds: Array.isArray(d.conds) ? d.conds.slice(0, 3) : [], videoUrl: isHttps(d.videoUrl) ? d.videoUrl : '', note: String(d.note || ''),
    updatedAt: d.updatedAt || '', deleted: !!d.deleted,
    brs: [0, 1, 2].map(i => (Array.isArray(d.brs) && BR_KEYS.includes(d.brs[i])) ? d.brs[i] : null) };
  if (d.kind === 'gaiden') Object.assign(o, { kind: 'gaiden', version: '', gtype: d.gtype === 'revival' ? 'revival' : 'special', title: String(d.title || ''),
    start: d.start || null, end: d.end || null, qrId: d.qrId || null, linkId: d.linkId || null,
    pend: [0, 1, 2].map(i => (Array.isArray(d.pend) && d.pend[i]) || null),
    guide: (Array.isArray(d.guide) ? d.guide : []).map(Number).filter(r => Number.isInteger(r) && r >= 0 && r <= 18).slice(0, 2) });
  return o;
}
function normTrack(t) {
  if (!t || typeof t !== 'object') return null;
  return { good: n0(t.good), ok: n0(t.ok), bad: n0(t.bad), roll: n0(t.roll), score: nn(t.score),
    scoreSource: ['auto', 'manual', 'none'].includes(t.scoreSource) ? t.scoreSource : (nn(t.score) != null ? 'manual' : 'none'), combo: nn(t.combo) };
}
function normDanRec(r) {
  if (!r || typeof r !== 'object' || !r.id || !r.danId) return null;
  const tracks = [0, 1, 2].map(i => normTrack(Array.isArray(r.tracks) ? r.tracks[i] : null));
  if (!tracks[0]) return null;
  return { id: String(r.id), danId: String(r.danId), tracks, soul: nn(r.soul), combo: nn(r.combo),
    result: ['red', 'gold', 'fail'].includes(r.result) ? r.result : 'fail', frame: ['silver', 'gold', 'rainbow'].includes(r.frame) ? r.frame : null,
    playedAt: r.playedAt || r.createdAt || isoLocal(), createdAt: r.createdAt || isoLocal(), updatedAt: r.updatedAt || isoLocal(),
    deleted: !!r.deleted, deletedAt: r.deletedAt || null,
    photoIds: Array.isArray(r.photoIds) ? r.photoIds.slice(0, DAN_PHOTOS) : [],
    localPhotos: Array.isArray(r.localPhotos) ? r.localPhotos.filter(n => n >= 0 && n < DAN_PHOTOS) : [],
    delPhotos: Array.isArray(r.delPhotos) ? r.delPhotos.filter(n => n >= 0 && n < DAN_PHOTOS) : [],
    status: r.status === 'rejected' ? 'rejected' : 'ok', rejectReason: r.rejectReason || '', _seen: r._seen || null, _sv: r._sv || null };
}
const danById = id => cached('danIdx', () => new Map((db.dans || []).map(d => [d.id, d]))).get(id) || null;
/** 本編のお題（外伝を除く） */
const liveDans = () => cached('liveDans', () => (db.dans || []).filter(d => !d.deleted && !isGaiden(d)));
/** 外伝のお題 */
const gaidenDans = () => cached('gaidenDans', () => (db.dans || []).filter(d => !d.deleted && isGaiden(d)));
/** バージョン名の一覧（数字を含めて新しい順） */
const danVersions = () => cached('danVers', () => danSortVersions(new Set(liveDans().map(d => d.version))));
const danOf = (ver, rank) => liveDans().find(d => d.version === ver && d.rank === rank) || null;
/** お題の課題曲。譜面分岐を固定した枠は、その譜面のノーツ数を最大コンボ数にした写しを返す（_br＝固定した譜面）。
 *  固定していない分岐曲は、いちばん多い譜面の数（目安） */
const danCharts = dan => [0, 1, 2].map(i => { const s = getSong(dan.chartIds[i]), br = dan.brs && dan.brs[i];
  if (!s || !brOf(s)) return s;
  return Object.assign({}, s, { maxCombo: br && s.branch[br] ? s.branch[br] : brNotes(s), _br: br && s.branch[br] ? br : null }); });
const myDanRecs = danId => cached('myDanRecs', () => {
  const m = new Map();
  (db.danRecords || []).forEach(r => { if (r.deleted) return; if (!m.has(r.danId)) m.set(r.danId, []); m.get(r.danId).push(r); });
  m.forEach(l => l.sort((a, b) => ts(b.playedAt) - ts(a.playedAt)));
  return m;
}).get(danId) || [];
const pendingDanRecs = () => (db.danRecords || []).filter(r => r._sv !== r.updatedAt);
const pendingDanPhotos = () => (db.danRecords || []).filter(r => r.localPhotos.length || r.delPhotos.length);
function newDanRecId() { const st = stamp(new Date()); let id; do { id = `DN-${me() || 'local'}-${st}-${rand(4)}`; } while ((db.danRecords || []).some(r => r.id === id)); return id; }
/** 譜面別統計に混ぜる「段位内プレイ」（1曲＝1件の記録として扱う。編集は挑戦記録の画面から） */
function danVirtualRecs() {
  return cached('danVirtual', () => {
    const out = [];
    (db.danRecords || []).forEach(r => {
      if (r.deleted) return;
      const dan = danById(r.danId); if (!dan) return;
      r.tracks.forEach((t, i) => {
        if (!t || !dan.chartIds[i]) return;
        out.push({ id: `${r.id}#${i}`, songId: dan.chartIds[i], good: t.good, ok: t.ok, bad: t.bad, roll: t.roll, score: t.score, scoreSource: t.scoreSource,
          mismatch: false, playedAt: r.playedAt, createdAt: r.createdAt, updatedAt: r.updatedAt, deleted: false, photoId: null, status: 'ok',
          rejectReason: '', localPhoto: false, _sv: r._sv, _dan: { recId: r.id, rank: dan.rank, track: i } });
      });
    });
    return out;
  });
}
const danVirtualFor = chartId => danVirtualRecs().filter(v => v.songId === chartId);
/** 判定（お題が変わっても常にその場で計算し直す） */
function evalDanRec(r) { const dan = danById(r.danId); return dan ? danEval(dan, r, danCharts(dan)) : null; }

/* ===================== 同期（本体の syncAllOnce から呼ばれる） ===================== */
const danRecPayload = r => ({ id: r.id, danId: r.danId, tracks: r.tracks, soul: r.soul, combo: r.combo, result: r.result, frame: r.frame,
  playedAt: r.playedAt, createdAt: r.createdAt, updatedAt: r.updatedAt, deleted: r.deleted });
function mergeServerDans(list, full) {
  const inc = (list || []).map(normDan).filter(Boolean);
  if (full) db.dans = inc;
  else { const idx = new Map((db.dans || []).map((d, i) => [d.id, i])); inc.forEach(d => { const i = idx.get(d.id); if (i == null) db.dans.push(d); else db.dans[i] = d; }); }
  applyGaidenProps();
  touch();
}
/* ----- 外伝の課題曲の仮登録（送信待ちのものは、サーバーから届いたお題にも重ねて表示する） ----- */
function applyGaidenProps() {
  (db.gaidenProps || []).forEach(p => {
    const d = (db.dans || []).find(x => x.id === p.danId);
    if (!d || !isGaiden(d) || d.chartIds[p.slot]) return;
    while (d.chartIds.length < 3) d.chartIds.push(null);
    d.chartIds[p.slot] = p.chartId; d.pend[p.slot] = { by: me(), at: p.at };
  });
}
function addGaidenProp(d, slot, chartId) {
  db.gaidenProps = (db.gaidenProps || []).filter(p => !(p.danId === d.id && p.slot === slot));
  db.gaidenProps.push({ danId: d.id, slot, chartId, at: isoLocal() });
  applyGaidenProps(); touch();
}
/** 送信が終わった仮登録を外す（サーバーは空欄の枠にだけ入れる。先に別の人の登録が届いていればそちらが残る） */
function doneGaidenProps(sent) { const s = new Set(sent); db.gaidenProps = (db.gaidenProps || []).filter(p => !s.has(p)); }
function mergeMyDanRecs(list) {
  db.danRecords = db.danRecords || [];
  const idx = new Map(db.danRecords.map(r => [r.id, r]));
  (list || []).forEach(s0 => {
    const s = normDanRec(s0); if (!s) return;
    const l = idx.get(s.id);
    if (!l) { s._sv = s.updatedAt; s._seen = s.status; db.danRecords.push(s); idx.set(s.id, s); return; }
    l.photoIds = s.photoIds; l.status = s.status; l.rejectReason = s.rejectReason;
    if (l._sv === l.updatedAt && ts(s.updatedAt) > ts(l.updatedAt))
      Object.assign(l, s, { _sv: s.updatedAt, localPhotos: l.localPhotos, delPhotos: l.delPhotos, _seen: l._seen });
  });
  touch();
}
function markDanSent(snap, accepted) {
  const idx = new Map((db.danRecords || []).map(r => [r.id, r]));
  (accepted || []).forEach(id => { const r = idx.get(id); if (r && r.updatedAt === snap.get(id)) r._sv = r.updatedAt; });
  touch();
}
/** 写真の送信・削除（記録がサーバーに届いた後に行う） */
async function uploadDanPhotos(auth) {
  for (const r of (db.danRecords || []).filter(x => x._sv && (x.localPhotos.length || x.delPhotos.length))) {
    for (const slot of [...r.delPhotos]) {
      const res = await api('uploadDanPhoto', Object.assign({ recordId: r.id, slot, data: '' }, auth), 60000);
      r.photoIds = res.photoIds; r.delPhotos = r.delPhotos.filter(x => x !== slot); save();
    }
    for (const slot of [...r.localPhotos]) {
      const b64 = await photoStore.get(`${r.id}#${slot}`);
      if (b64) {
        const res = await api('uploadDanPhoto', Object.assign({ recordId: r.id, slot, data: b64 }, auth), 90000);
        r.photoIds = res.photoIds;
        await photoStore.del(`${r.id}#${slot}`);
      }
      r.localPhotos = r.localPhotos.filter(x => x !== slot); save();
    }
  }
}
/** 却下・却下取消のお知らせ（段位の挑戦） */
function danStatusChanges() {
  return (db.danRecords || []).filter(r => !r.deleted && (r._seen || 'ok') !== r.status);
}

/* ===================== 画面 ===================== */
function danGo(v) { danSt.stack.push(v); render(); window.scrollTo(0, 0); }
function danBack() { if (danEditing()) danSt.form = null; danSt.stack.pop(); render(); window.scrollTo(0, 0); }
/** 段位の挑戦を入力・編集している最中か */
const danEditing = () => { const top = danSt.stack[danSt.stack.length - 1]; return !!(top && top.t === 'form'); };
function openDanRec(recId) { state.view = 'dan'; danSt.stack = [{ t: 'rec', id: recId }]; render(); window.scrollTo(0, 0); }
function viewDan() {
  danPrefs();
  cached('oniBoth', () => refreshOniBoth(db.songs));
  const top = danSt.stack[danSt.stack.length - 1];
  document.querySelector('main').classList.toggle('wide', !!top && (top.t === 'page' || top.t === 'rec'));
  if (top && top.t === 'page') return viewDanPage(top.id);
  if (top && top.t === 'form') return viewDanForm(top.danId, top.id);
  if (top && top.t === 'rec') return viewDanRec(top.id);
  if (top && top.t === 'cal') return viewCal({ kind: 'dan', id: top.id }, danBack);
  viewDanList();
}
/** 最高結果（合否・枠の優先度順） */
const danBestOf = danId => danBest(myDanRecs(danId));

/* ----- 段位一覧 ----- */
/** 段位一覧の1枚（バージョン別・段位別で共通）。バージョン名は色付きの札 */
function danCardHtml(d, sub) {
  const b = danBestOf(d.id), open = danSt.open.has(d.id), mode = danSt.mode[d.id] || 'red', g = isGaiden(d);
  // 復活した外伝での合格（翠色のエンブレム）。良い方を大きく表示する
  const rp = g ? null : danRevivalPass(d);
  const tag = g ? `<span class="gdtitle">${esc(d.title)}</span>` : `<span class="vtag" style="${danVerStyle(d.version)}">${esc(d.version)}</span>`;
  const gsub = g ? `<span class="vtag gtype" style="${danTypeStyle(d.gtype)}">${GAIDEN_TYPES[d.gtype]}</span>${gaidenState(d) === 'ended' ? '<span class="vtag gend">終了</span>' : gaidenState(d) === 'soon' ? '<span class="vtag gend">開始前</span>' : ''}${danGuideHtml(d)}` : '';
  return `<div class="dcard ${danClass(d.rank, d.version)}" data-dcard="${esc(d.id)}"><div class="dtop${g ? ' gtop' : ''}" data-dtoggle="${esc(d.id)}">${danPlate(d.rank, false, d.version)}
    ${g ? `<span class="gdhead">${tag}<span class="gdsub">${gsub}</span>${danPeriodText(d) ? `<span class="gdsub muted">${esc(danPeriodText(d))}</span>` : ''}</span>` : tag}${sub ? `<span class="vsub muted">${esc(sub)}</span>` : ''}<span class="sp"></span>
    ${danEmblemPair(b, rp)}
    ${d.videoUrl ? `<a class="ibtn yt" href="${esc(d.videoUrl)}" target="_blank" rel="noopener" title="お手本動画" aria-label="お手本動画">▶</a>` : '<span class="ibtn yt off" aria-hidden="true">▶</span>'}
    <button type="button" class="ibtn" aria-label="${open ? '閉じる' : '開く'}" aria-expanded="${open}">${open ? '︿' : '﹀'}</button></div>
    ${open ? danBodyHtml(d, danCharts(d), mode, { chartLink: true, after: (g && d.qrId ? `<button class="btn sub dbtn" data-dqr="${esc(d.id)}">QRコードを表示</button>` : '')
      + `<button class="btn dbtn" data-dpage="${esc(d.id)}">詳細（段位内ベスト・理論値チェック） ›</button>` }) : ''}</div>`;
}
const danPassed = d => { const b = danBestOf(d.id); return b && b.result !== 'fail' ? b : null; };
/** 復活合格：その段位を復活させた外伝のうち、いちばん良い合格 { d:外伝, b:記録 } */
function danRevivalPass(d) {
  let best = null;
  gaidenDans().forEach(g => { if (g.linkId !== d.id) return; const b = danPassed(g);
    if (b && (!best || danPrio(b.result, b.frame) > danPrio(best.b.result, best.b.frame))) best = { d: g, b }; });
  return best;
}
/** 外伝の並び：開催中（開始前を含む）→ 終了。それぞれ開始日が新しい順 */
function gaidenSorted(list, order) {
  const k = d => gaidenState(d) === 'ended' ? 1 : 0;
  const base = (a, b) => k(a) - k(b) || (b.start || '').localeCompare(a.start || '') || (b.end || '').localeCompare(a.end || '') || a.title.localeCompare(b.title, 'ja');
  if (order !== 'gdesc' && order !== 'gasc') return list.slice().sort(base);
  // 目安順：下限が高い順 → 下限が同じなら上限が高い順（昇順はその逆）。目安のない外伝はどちらでも最後
  const dir = order === 'gdesc' ? -1 : 1;
  return list.slice().sort((a, b) => { const x = danGuideKey(a), y = danGuideKey(b);
    if (!x || !y) return (!x) - (!y) || base(a, b);
    return dir * (x[0] - y[0]) || dir * (x[1] - y[1]) || base(a, b); });
}
/** そのバージョンで合格したいちばん上の段位 */
function danTopPass(ver) {
  const ranks = danTheme(ver).ranks;
  for (let i = ranks.length - 1; i >= 0; i--) { const d = danOf(ver, ranks[i]); const b = d && danPassed(d); if (b) return { d, b }; }
  return null;
}
/** 段位別の選択肢：カツドン以外のバージョンに登録されている段位（低い順） */
const danRankChoices = () => [...new Set(liveDans().filter(d => danThemeKey(d.version) !== 'katsudon' && d.rank < 100).map(d => d.rank))].sort((a, b) => a - b);
function viewDanList() {
  danPrefs();
  const vers = danVersions(), gds = gaidenDans();
  if (!danSt.ver || !vers.includes(danSt.ver)) danSt.ver = danDefaultVersion(vers);
  const ver = danSt.ver;
  if (!ver && !gds.length) {
    $('#view').innerHTML = `<div class="card"><h2>段位道場</h2><div class="muted">まだ段位のお題が登録されていません。管理者がお題を登録すると、ここに表示されます。</div></div>`;
    return;
  }
  if (!ver) danSt.view = 'gaiden';     // 外伝だけが登録されているとき
  const byRank = danSt.view === 'rank', byGaiden = danSt.view === 'gaiden';
  const yr = v => { const m = danVerMeta(v); if (!m || !m.start) return ''; const a = m.start.slice(0, 4), b = m.end ? m.end.slice(0, 4) : ''; return m.end ? (a === b ? a : `${a}〜${b}`) : `${a}〜`; };
  // 制覇状況：合格（赤・金どちらでも）の数と、金合格の数
  const conquest = (ds, unit) => { const p = ds.filter(danPassed), g = p.filter(d => danPassed(d).result === 'gold');
    return `<div class="dprow"><span class="dlab">制覇状況${unit ? `<small>${unit}</small>` : ''}</span>
      <span class="dcq">${danEmblemSvg('red', 'silver', 30)}<b>${p.length}</b><span class="muted">／${ds.length}</span></span>
      <span class="dcq">${danEmblemSvg('gold', 'silver', 30)}<b>${g.length}</b><span class="muted">／${ds.length}</span></span></div>`; };
  let pick, stats, cards;
  if (byGaiden) {
    // 外伝：種類（すべて・復活・特別）と、開催中だけかどうかで絞り込む
    const ds = gaidenSorted(gds.filter(d => (danSt.gType === 'all' || d.gtype === danSt.gType) && (!danSt.gLive || gaidenState(d) !== 'ended')), danSt.gSort);
    const nLive = gds.filter(d => gaidenState(d) === 'live').length;
    pick = `<div class="dprow"><span class="dlab">種類</span><div class="seg gfil">${[['all', 'すべて'], ['revival', '復活'], ['special', '特別']].map(([k, l]) =>
        `<button data-gtype="${k}" class="${danSt.gType === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="dprow"><span class="dlab">期間</span><div class="seg gfil"><button data-glive="1" class="${danSt.gLive ? 'on' : ''}">開催中</button><button data-glive="0" class="${danSt.gLive ? '' : 'on'}">すべて</button></div></div>
      <div class="dprow"><span class="dlab">並び</span><div class="seg gfil"><button data-gsort="date" class="${danSt.gSort === 'date' ? 'on' : ''}">新しい順</button>${(() => {
        const on = danSt.gSort === 'gdesc' || danSt.gSort === 'gasc';
        return `<button data-gsort="${danSt.gSort === 'gdesc' ? 'gasc' : 'gdesc'}" class="${on ? 'on' : ''}" title="もう一度押すと高い順／低い順を切り替えます">目安 ${danSt.gSort === 'gasc' ? '低い順 ▲' : '高い順 ▼'}</button>`; })()}</div></div>`;
    stats = `<div class="dprow"><span class="dlab">開催中の外伝</span><b>${nLive}</b><span class="muted">件</span></div>${conquest(ds)}`;
    cards = ds.length ? ds.map(d => danCardHtml(d)).join('')
      : `<div class="card muted">${gds.length ? '条件に合う外伝はありません。' : 'まだ外伝のお題が登録されていません。'}${danSt.gLive && gds.length ? '「すべて」にすると終了した外伝も表示します。' : ''}</div>`;
  } else if (!byRank) {
    const ended = danVerEnded(ver), top = danTopPass(ver);
    const ds = danTheme(ver).ranks.map(r => danOf(ver, r)).filter(Boolean);
    pick = `<div class="dsel"><span class="vdot" style="${danVerStyle(ver)}"></span>
      <select id="danVer" aria-label="バージョン">${vers.map(v => `<option value="${esc(v)}"${v === ver ? ' selected' : ''}>${esc(v)}${yr(v) ? `（${yr(v)}）` : ''}</option>`).join('')}</select></div>
      ${danPeriodText(danVerMeta(ver)) ? `<div class="muted dper">開催期間 ${danPeriodText(danVerMeta(ver))}${ended ? '（終了）' : '（開催中）'}</div>` : ''}`;
    // 開催中は「現在の段位」、終了したバージョンは「到達した段位」
    stats = `<div class="dprow"><span class="dlab">${ended ? '到達した段位' : '現在の段位'}</span>${top ? danPlate(top.d.rank, false, ver) + danEmblem(top.b.result, top.b.frame) : '<span class="muted">まだありません</span>'}</div>${conquest(ds)}`;
    cards = ds.map(d => danCardHtml(d)).join('');
  } else {
    // 段位別：同じ名前の段位をバージョンを跨いで並べる（カツドンは除く）
    const choices = danRankChoices();
    if (danSt.rk == null || !choices.includes(danSt.rk)) { const t = danTopPass(danDefaultVersion(vers)); danSt.rk = t && choices.includes(t.d.rank) ? t.d.rank : choices[0]; }
    const rk = danSt.rk;
    const grp = (nm, f) => { const rs = choices.filter(f); return rs.length ? `<optgroup label="${nm}">${rs.map(r => `<option value="${r}"${r === rk ? ' selected' : ''}>${danName(r)}</option>`).join('')}</optgroup>` : ''; };
    const ds = vers.filter(v => danThemeKey(v) !== 'katsudon').map(v => danOf(v, rk)).filter(Boolean);
    pick = `<div class="dsel"><select id="danRk" aria-label="段位">${grp('級', r => r < 5)}${grp('段', r => r >= 5 && r < 15)}${grp('玄人〜達人', r => r >= 15)}</select></div>`;
    stats = conquest(ds, 'バージョン数');
    cards = ds.map(d => danCardHtml(d, danPeriodText(danVerMeta(d.version)))).join('');
  }
  $('#view').innerHTML = `<h2 class="dtitle">段位道場</h2>
  <div class="card dpanel"><div class="dprow"><span class="dlab">表示形式</span>
    <div class="seg danview">${ver ? `<button data-dview="ver" class="${byRank || byGaiden ? '' : 'on'}">バージョン別</button><button data-dview="rank" class="${byRank ? 'on' : ''}">段位別</button>` : ''}<button data-dview="gaiden" class="${byGaiden ? 'on' : ''}">外伝</button></div></div>${pick}</div>
  <div class="card dpanel">${stats}</div>${cards}`;
  if ($('#danVer')) $('#danVer').onchange = e => { danSt.ver = e.target.value; render(); };
  if ($('#danRk')) $('#danRk').onchange = e => { danSt.rk = Number(e.target.value); render(); };
  const gSave = () => { try { localStorage.setItem('taikoScore.gaidenFilter', JSON.stringify({ type: danSt.gType, live: danSt.gLive, sort: danSt.gSort })); } catch (e) {} render(); };
  document.querySelectorAll('[data-gtype]').forEach(b => b.onclick = () => { danSt.gType = b.dataset.gtype; gSave(); });
  document.querySelectorAll('[data-glive]').forEach(b => b.onclick = () => { danSt.gLive = b.dataset.glive === '1'; gSave(); });
  document.querySelectorAll('[data-gsort]').forEach(b => b.onclick = () => { danSt.gSort = b.dataset.gsort; gSave(); });
  if (byGaiden) gaidenPrefetchQr(gds.filter(d => gaidenState(d) !== 'ended'));
  document.querySelectorAll('[data-dview]').forEach(b => b.onclick = () => { danSt.view = b.dataset.dview; try { localStorage.setItem('taikoScore.danView', danSt.view); } catch (e) {} render(); });
  document.querySelectorAll('[data-dtoggle]').forEach(el => el.onclick = e => {
    if (e.target.closest('a')) return; // 動画リンクはそのまま開く
    const id = el.dataset.dtoggle;
    if (danSt.open.has(id)) danSt.open.delete(id); else danSt.open.add(id);
    render();
  });
  bindDanBody();
}
/** 開いた欄の中の操作（赤合格／金合格の切り替え・課題曲・詳細） */
function bindDanBody() {
  document.querySelectorAll('[data-dcard]').forEach(card => {
    const id = card.dataset.dcard;
    card.querySelectorAll('[data-dmode]').forEach(b => b.onclick = () => { danSt.mode[id] = b.dataset.dmode; render(); });
  });
  document.querySelectorAll('[data-chart]').forEach(el => el.onclick = () => openChartStats(el.dataset.chart));
  document.querySelectorAll('[data-dpage]').forEach(b => b.onclick = () => danGo({ t: 'page', id: b.dataset.dpage }));
  document.querySelectorAll('[data-dqr]').forEach(b => b.onclick = () => showGaidenQr(danById(b.dataset.dqr)));
}

/* ----- 外伝のQRコード（筐体に読み込ませる。電波が弱い場所でも出せるよう、端末に保存しておく） ----- */
const QR_KEY = id => 'taikoScore.qr.' + id;
function qrCached(d) { try { return d && d.qrId ? localStorage.getItem(QR_KEY(d.qrId)) : null; } catch (e) { return null; } }
async function qrFetch(d) {
  const c = qrCached(d); if (c) return c;
  const res = await api('getGaidenQr', { danId: d.id }, 30000);
  const src = `data:${res.mime};base64,${res.data}`;
  try {   // 古いQRコードは消してから保存する
    Object.keys(localStorage).filter(k => k.startsWith('taikoScore.qr.') && !(db.dans || []).some(x => x.qrId && QR_KEY(x.qrId) === k)).forEach(k => localStorage.removeItem(k));
    localStorage.setItem(QR_KEY(res.qrId || d.qrId), src);
  } catch (e) { /* 保存できなくても表示はする */ }
  return src;
}
let qrPrefetched = false;
function gaidenPrefetchQr(list) {
  if (qrPrefetched || !navigator.onLine) return; qrPrefetched = true;
  (async () => { for (const d of list) if (d.qrId && !qrCached(d)) { try { await qrFetch(d); } catch (e) { /* 表示するときにもう一度試す */ } } })();
}
async function showGaidenQr(d) {
  if (!d) return;
  const ov = document.createElement('div');
  ov.className = 'qr-ov';
  const st = gaidenState(d);
  ov.innerHTML = `<div class="qr-box"><div class="qr-t">${danPlate(d.rank, false)}<span>${esc(d.title)}</span></div>
    <div class="qr-img" id="qrImg">読み込んでいます…</div>
    <div class="qr-n">${st === 'ended' ? '<b class="ng-t">開催期間が終了しています</b><br>' : st === 'soon' ? '<b>まだ開催前です</b><br>' : ''}${danPeriodText(d) ? '開催期間 ' + esc(danPeriodText(d)) + '<br>' : ''}
      筐体のモード選択画面か段位選択画面で読み取ってください（1プレイごとに必要です）。画面の明るさを上げると読み取りやすくなります。</div>
    <button class="btn" id="qrX">閉じる</button></div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.querySelector('#qrX').onclick = close;
  ov.onclick = e => { if (e.target === ov) close(); };
  try { const src = await qrFetch(d); ov.querySelector('#qrImg').innerHTML = `<img src="${src}" alt="QRコード">`; }
  catch (e) { ov.querySelector('#qrImg').textContent = 'QRコードを読み込めませんでした（通信できる場所でもう一度開いてください）：' + e.message; }
}

/* ----- 段位ページ（段位内ベスト・理論値チェック・挑戦履歴） ----- */
/** 条件の値の「良い方」（以上なら大きい方、未満なら小さい方） */
const betterOf = (c, a, b) => a == null ? b : b == null ? a : (c.op === 'lt' ? Math.min(a, b) : Math.max(a, b));
/** 余裕・不足の文 */
function marginText(m, label) {
  if (m == null) return '';
  return m >= 0 ? `<span class="ok-t">${label}まで余裕 ${m}</span>` : `<span class="ng-t">${label}まであと ${-m}</span>`;
}
function viewDanPage(id) {
  const d = danById(id);
  if (!d || d.deleted) { danBack(); return; }
  const charts = danCharts(d), recs = myDanRecs(id), best = danBest(recs);
  const evs = recs.map(r => ({ r, e: danEval(d, r, charts) }));
  const maxPlayed = Math.max(0, ...evs.map(x => x.e.played));
  // 段位内ベスト：3曲合計スコア・曲ごとのスコア・条件ごとの最良値
  const bestTotal = recs.filter(r => danPlayed(r) === 3).sort((a, b) => danTotalScore(b) - danTotalScore(a))[0] || null;
  const perSong = [0, 1, 2].map(i => {
    let b = null; recs.forEach(r => { const t = r.tracks[i]; if (t && t.score != null && (!b || t.score > b.t.score)) b = { t, r }; });
    return b;
  });
  const condBest = (d.conds || []).map((c, ci) => {
    if (c.scope === 'per') {
      const vals = [0, 1, 2].map(i => evs.reduce((acc, x) => betterOf(c, acc, x.e.conds[ci].vals[i]), null));
      return { c, vals };
    }
    let bt = null, when = null;
    evs.forEach(x => { if (x.e.played === 3 && x.e.conds[ci].total != null) { const nv = betterOf(c, bt, x.e.conds[ci].total); if (nv !== bt) { bt = nv; when = x.r.playedAt; } } });
    return { c, total: bt, when };
  });
  // 到達ファネル：挑戦 → 2曲目到達 → 3曲目到達（→ 0-0通過）→ 合格
  const fGold = (danSt.mode[d.id] || 'red') === 'gold';
  const zz = d.rank >= 15 && d.rank <= 18 ? evs.filter(x => [0, 1].every(i => { const t = x.r.tracks && x.r.tracks[i]; return t && t.ok === 0 && t.bad === 0; })).length : 0;
  const fRows = [
    ['挑戦', evs.length, 'f1'],
    ['2曲目到達', evs.filter(x => x.e.played >= 2).length, 'f2'],
    ['3曲目到達', evs.filter(x => x.e.played >= 3).length, 'f3'],
    ...(zz ? [['0-0通過', zz, 'fz']] : []),     // 玄人以上で、前2曲を全良した挑戦が1回以上あるとき
    fGold ? ['金合格', evs.filter(x => x.e.result === 'gold').length, 'fg'] : ['合格', evs.filter(x => x.e.result === 'red' || x.e.result === 'gold').length, 'fp'],
  ];
  // 曲ごとの目標スコア（曲別理論値・目標で自分で設定したとき）を達成した回数
  const scT = (tgLoad()[d.id] || {}).score || [];
  const scRow = scT.some(v => v != null) ? `<div class="fscore"><span>目標スコア達成</span>${[0, 1, 2].map(i => scT[i] == null ? `<i class="t${i + 1}">${i + 1}曲目 —</i>`
    : `<i class="t${i + 1}">${i + 1}曲目 <b class="num">${evs.filter(x => { const t = x.r.tracks && x.r.tracks[i]; return t && t.score != null && t.score >= scT[i]; }).length}</b>回</i>`).join('')}</div>` : '';
  const funnel = `<h3>到達</h3><div class="funnel">${fRows.map(([nm, n, cls]) => `<div class="frow ${cls}"><span class="fl">${nm}</span>
    <span class="ft"><i style="width:${evs.length ? n / evs.length * 100 : 0}%"></i></span><b class="num">${n}回</b></div>`).join('')}</div>${scRow}`;
  // 理論値チェック：通常プレイと段位内プレイを合わせた、各曲の条件ごとの最高値
  const theory = (d.conds || []).map(c => {
    const vals = charts.map((s, i) => {
      if (!s) return null;
      let v = null;
      let ps = thPlays(s.id);
      if (c.type === 'ok') {        // 可：演奏スキップなどで不可が多いリザルトは後回し（全部そうなら不可が一番少ないリザルトの値）
        ps = ps.filter(r => r.ok != null && r.bad != null);
        const ns = ps.filter(r => !thSkip(r, d, i, s));
        if (!ns.length) { const r = ps.sort((a, b) => a.bad - b.bad || a.ok - b.ok)[0]; return r ? r.ok : null; }
        ps = ns;
      }
      ps.forEach(r => { v = betterOf(c, v, danTrackVal(r, c.type, s)); });
      return v;
    });
    return { c, vals };
  });
  const condLine = (c, lv) => { const v = c[lv] != null ? c[lv] : c.red; return Array.isArray(v) ? v.map(dn).join(' / ') + DAN_OP[c.op] : dn(v) + DAN_OP[c.op]; };
  const scopeTag = c => `<span class="scope">${c.scope === 'per' ? '曲別' : '3曲合計'}</span>`;
  const perCells = (c, vals, cls) => `<div class="mini3">${vals.map((v, i) => {
    const n = (c.red || [])[i], ok = v != null && n != null && (c.op === 'lt' ? v < n : v >= n);
    return `<div class="${v == null ? '' : ok ? 'ok-t' : 'ng-t'}">${i + 1}曲目 <b>${dn(v)}</b>${v == null ? '' : ok ? ' ✓' : ' ✗'}</div>`;
  }).join('')}</div>`;
  const sumNeed = (c, vals) => vals.every(v => v != null) ? vals.reduce((a, v) => a + v, 0) : null;
  const mgOf = (c, v, n) => v == null || n == null ? null : c.op === 'lt' ? n - 1 - v : v - n;
  // 曲別理論値・目標：曲ごとに1プレイを選び、2項目を目標と比べる
  const items = thItems(d), tgAll = tgLoad(), tgMine = tgAll[d.id] || {};
  const tgs = items.map(it => { const auto = thAutoTarget(it, charts), mine = tgMine[it.type] || []; return [0, 1, 2].map(i => mine[i] != null ? mine[i] : auto[i]); });
  const tgAuto = items.map(it => thAutoTarget(it, charts));
  const picks = charts.map((s, i) => s ? thPick(thPlays(s.id), items, items.map((_, k) => tgs[k][i]), s, r => thSkip(r, d, i, s)) : null);
  const itName = it => DAN_COND[it.type] + (it.c ? '' : '（条件なし）');
  const diffTxt = (it, v, t) => {
    if (v == null) return '';
    if (t == null) return '<span class="muted">目標未設定</span>';
    const m = it.op === 'lt' ? t - v : v - t;
    return m >= 0 ? `<span class="ok-t">余裕 ${dn(m)}</span>` : `<span class="ng-t">あと ${dn(-m)}</span>`;
  };
  const editing = danSt.tgEdit === d.id;
  // 目標の合計を条件に見立てたゲージ（可・不可は「合計＋1 未満」、良などは「合計 以上」）
  const tgGauges = items.map((it, k) => {
    if (tgs[k].some(t => t == null)) return null;
    const sumT = tgs[k].reduce((a, t) => a + t, 0), red = it.op === 'lt' ? sumT + 1 : sumT;
    const value = picks.every(r => r) ? picks.reduce((a, r, i) => a + danTrackVal(r, it.type, charts[i]), 0) : null;
    return { it, sumT, cfg: { type: it.type, op: it.op, scope: 'total', red, gold: red, value, finished: true, result: true, allowNeg: true } };
  }).filter(Boolean);
  // 目標達成回数：曲ごとに、各項目・両方の目標に届いたプレイの数（段位のみのときは3曲連続の行も）
  const tgMet = (it, v, t) => v != null && t != null && (it.op === 'lt' ? v <= t : v >= t);
  const thUsable = (r, s) => r.good != null && r.ok != null && r.bad != null && items.every(it => danTrackVal(r, it.type, s) != null);
  const cntCell = n => n == null ? '<td class="muted">—</td>' : `<td class="num${n ? '' : ' z'}">${n}回</td>`;
  const cntRows = charts.map((s, i) => {
    const pl = s ? thPlays(s.id).filter(r => thUsable(r, s)) : [], t = items.map((_, k) => tgs[k][i]);
    const per = items.map((it, k) => t[k] == null ? null : pl.filter(r => tgMet(it, danTrackVal(r, it.type, s), t[k])).length);
    const both = t.some(x => x == null) ? null : pl.filter(r => items.every((it, k) => tgMet(it, danTrackVal(r, it.type, s), t[k]))).length;
    return `<tr><th class="t${i + 1}">${i + 1}曲目<small>(${pl.length}回)</small></th>${per.map(cntCell).join('')}${cntCell(both)}</tr>`;
  });
  if (danSt.thSrc === 'dan' && charts.every(Boolean)) {
    const full = recs.filter(r => !r.deleted && danPlayed(r) === 3 && r.tracks.every((tr, i) => thUsable(tr, charts[i])));
    const all = ks => ks.some(k => tgs[k].some(x => x == null)) ? null
      : full.filter(r => r.tracks.every((tr, i) => ks.every(k => tgMet(items[k], danTrackVal(tr, items[k].type, charts[i]), tgs[k][i])))).length;
    cntRows.push(`<tr class="seq"><th>連続<small>(${full.length}回)</small></th>${items.map((_, k) => cntCell(all([k]))).join('')}${cntCell(all(items.map((_, k) => k)))}</tr>`);
  }
  const tgCount = !editing && tgs.some(t => t.some(x => x != null)) ? `<h3 style="margin-top:12px">目標達成回数</h3>
    <table class="tgcnt"><tr><th></th>${items.map(it => `<th>${esc(DAN_COND[it.type])}</th>`).join('')}<th>両方</th></tr>${cntRows.join('')}</table>
    ${danSt.thSrc === 'dan' ? '<div class="muted" style="font-size:11px;margin-top:4px">連続：1回の挑戦で3曲とも目標に届いた回数（3曲目まで演奏した挑戦が対象）</div>' : ''}` : '';
  const songTh = `<div class="card"><h2>曲別理論値・目標</h2>
    <div class="muted" style="font-size:12px">曲ごとに、目標に一番近い1プレイを選んでいます（${esc(TH_SRC[danSt.thSrc])}）。目標は${editing ? '空欄にすると自動の値に戻ります' : '赤合格の値を3曲目から1ずつ割り振った自動の値です（✎は自分で設定した値）'}。</div>
    ${charts.map((s, i) => {
      const r = picks[i];
      return `<div class="thsong t${i + 1}">
        <div class="thhd"><div class="thnm">${s ? cicon(s.course) : ''}<span>${esc(s ? s.title : '—')}</span></div>
          ${r ? `<div class="thup">最終更新：${r._dan ? '段位' : '通常'}<br>${fmtDate(r.playedAt)}</div>` : ''}</div>
        ${r || editing ? items.map((it, k) => {
          const v = r ? danTrackVal(r, it.type, s) : null, t = tgs[k][i], mine = tgMine[it.type] && tgMine[it.type][i] != null;
          let right = '';
          if (editing) right = `<div class="thb tht"><span>目標</span><input type="number" min="0" inputmode="numeric" class="tgin" data-tg="${it.type}|${i}" value="${mine ? tgMine[it.type][i] : ''}" placeholder="${tgAuto[k][i] != null ? tgAuto[k][i] : '未設定'}"></div>`;
          else if (t != null) {
            const m = v == null ? null : it.op === 'lt' ? t - v : v - t;
            right = `<div class="thb tht"><span>目標${mine ? '<span class="tgmk">✎</span>' : ''}</span><b class="num">${dn(t)}</b>`
              + (m == null ? '<small></small>' : m >= 0 ? `<small class="thd ok-t">（＋${dn(m)}）</small>` : `<small class="thd ng-t">（あと${dn(-m)}）</small>`) + '</div>';
          }
          return `<div class="thr${it.type === 'score' ? ' wide' : ''}"><div class="thb thv"><span>${esc(DAN_COND[it.type])}${it.c ? '' : '<small>（条件なし）</small>'}</span><b class="num">${r ? dn(v) : '—'}</b></div>${right}</div>`;
        }).join('') : '<div class="muted" style="padding:4px 2px">対象のプレイがありません（良・可・不可の入力がある記録が必要です）</div>'}
      </div>`;
    }).join('')}
    ${tgGauges.length && !editing ? '<div class="dgs" id="dgTarget" style="margin-top:10px"></div>' : ''}
    ${tgCount}
    <div class="btnrow" style="margin-top:8px">${editing ? '<button class="btn small" id="tgSave">目標を保存</button><button class="btn sub small" id="tgReset">すべて自動に戻す</button><button class="btn sub small" id="tgCancel">やめる</button>'
      : '<button class="btn sub small" id="tgEdit">目標を編集</button>'}</div>
  </div>`;
  $('#view').innerHTML = `<button class="btn sub small back" id="back">‹ 段位一覧</button>
  <div class="card" style="margin-top:10px">
    <div class="danhead">${danPlate(d.rank, true, d.version)}<div style="min-width:0"><div class="ver">${esc(danVerLabel(d))}</div>
      ${isGaiden(d) ? `<div class="gdsub" style="margin-top:2px"><span class="vtag gtype" style="${danTypeStyle(d.gtype)}">${GAIDEN_TYPES[d.gtype]}</span>${danGuideHtml(d)}</div><div class="gdsub" style="margin-top:2px">
        ${danPeriodText(d) ? `<span class="muted">${esc(danPeriodText(d))}${{ ended: '（終了）', soon: '（開始前）', live: '（開催中）' }[gaidenState(d)]}</span>` : ''}</div>` : ''}
      <div style="margin-top:4px">${(() => {   // 復活合格があれば「当時」と「復活」を並べる
        const rp = isGaiden(d) ? null : danRevivalPass(d);
        if (!rp) return danEmblem(best && best.result, best && best.frame, true);
        const cell = (h, l) => `<span class="embcell">${h}<small>${l}</small></span>`;
        return `<span class="embcells">${best && best.result ? cell(danEmblem(best.result, best.frame, true), '当時') : ''}${cell(danEmblem(rp.b.result, rp.b.frame, true, true), '復活')}</span>`;
      })()}</div>
      <div class="meta" style="margin-top:4px">挑戦 ${recs.length}回${recs.length ? `・最高 ${maxPlayed}曲目まで` : ''}</div></div>
      ${d.videoUrl ? `<a class="ibtn yt" style="margin-left:auto;background:var(--soft)" href="${esc(d.videoUrl)}" target="_blank" rel="noopener" aria-label="お手本動画">▶</a>` : ''}</div>
    ${(() => {   // 復活：復活元の段位／本編：この段位を復活させた外伝での合格
      if (isGaiden(d)) { const l = d.linkId && danById(d.linkId);
        return l && !l.deleted ? `<div class="grev">復活元 ${danPlate(l.rank, false, l.version)}<span class="vtag" style="${danVerStyle(l.version)}">${esc(l.version)}</span>
          <span class="muted">合格すると、復活元の段位に「復活合格」の印が付きます</span></div>` : ''; }
      const rp = danRevivalPass(d);
      return rp ? `<div class="grev"><span>復活合格：外伝「${esc(rp.d.title)}」で${esc(danLabel(rp.b.result, rp.b.frame))}（${fmtDay(rp.b.playedAt)}）</span></div>` : '';
    })()}
    ${d.note ? `<div class="muted" style="margin-top:8px">${esc(d.note)}</div>` : ''}
    ${isGaiden(d) && d.qrId ? '<button class="btn sub" id="danQr">QRコードを表示</button>' : ''}
    <button class="btn" id="danRecord">この段位の挑戦を記録する</button>
    <div class="btnrow" style="margin-top:8px"><button class="btn sub" id="danImg">進捗画像を作る</button><button class="btn sub" id="danCal">📅 カレンダー・グラフ</button></div>
  </div>
  <div class="dcard ${danClass(d.rank, d.version)}" data-dcard="${esc(d.id)}">${danBodyHtml(d, charts, danSt.mode[d.id] || 'red', { chartLink: true })}</div>
  <div class="card"><h2>段位内ベスト</h2>
    ${recs.length ? `
    <div class="kv2"><span>最高結果</span><b>${danEmblem(best.result, best.frame)} <span class="muted">${fmtDate(best.playedAt)}</span></b></div>
    <div class="kv2"><span>3曲合計スコア</span><b class="num">${bestTotal ? dn(danTotalScore(bestTotal)) + ` <span class="muted">（${fmtDay(bestTotal.playedAt)}）</span>` : '—'}</b></div>
    ${funnel}
    <h3>曲ごとの段位内ベスト</h3>
    ${charts.map((s, i) => { const b = perSong[i]; return `<div class="tpan t${i + 1}"><div class="tl">${s ? cicon(s.course) : ''}<span class="nm">${esc(s ? s.title : '—')}</span>
      <b class="num">${b ? crownHtml(crownOf(b.t, s)) + ' ' + dn(b.t.score) : '—'}</b></div>
      ${b ? `<div class="muted num" style="margin-top:2px"><span class="j-good">良${b.t.good}</span> <span class="j-ok">可${b.t.ok}</span> <span class="j-bad">不可${b.t.bad}</span> <span class="j-roll">連打${b.t.roll}</span></div>` : '<div class="muted">まだ演奏していません</div>'}</div>`; }).join('')}
    ${condBest.length ? `<h3>条件ごとの段位内ベスト</h3><div class="muted" style="font-size:12px">条件ごとに、これまでの挑戦で一番よい値です（別々の挑戦の値を含みます）</div><div class="dgs" id="dgBest"></div>` : ''}
    ` : '<div class="muted">まだ挑戦の記録がありません。</div>'}
  </div>
  <div class="card"><div class="thhead"><h2>理論値チェック</h2>
    <select id="thSrc" aria-label="理論値の対象">${Object.entries(TH_SRC).map(([k, v]) => `<option value="${k}"${danSt.thSrc === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="muted" style="font-size:12px">条件ごとに各曲の最高値を組み合わせています（別々のプレイの値を含みます）</div>
    ${theory.length ? `<div class="dgs" id="dgTheory"></div>
      <div class="muted" style="margin-top:8px">※ 各曲の最高値の組み合わせです。3曲合計の条件と魂ゲージは目安です。</div>` : '<div class="muted">魂ゲージ以外の条件がない段位です。</div>'}
  </div>
  ${songTh}
  <div class="card"><h2>挑戦履歴（${recs.length}回）</h2>
    ${recs.length ? `<div class="list">${evs.map(({ r, e }) => danHistItem(r, e, d)).join('')}</div>` : '<div class="muted">まだ挑戦の記録がありません。</div>'}
  </div>
  ${danDeletedCard(id)}`;
  $('#thSrc').onchange = e => setThSrc(e.target.value);
  if ($('#dgTarget')) dgRender($('#dgTarget'), tgGauges.map(g => g.cfg));
  if ($('#tgEdit')) $('#tgEdit').onclick = () => { danSt.tgEdit = d.id; render(); };
  if ($('#tgCancel')) $('#tgCancel').onclick = () => { danSt.tgEdit = null; render(); };
  if ($('#tgReset')) $('#tgReset').onclick = () => { const all = tgLoad(); delete all[d.id]; tgSave(all); danSt.tgEdit = null; render(); };
  if ($('#tgSave')) $('#tgSave').onclick = () => {
    const all = tgLoad(), mine = {};
    document.querySelectorAll('[data-tg]').forEach(el => {
      const [t, i] = el.dataset.tg.split('|'), v = el.value.trim();
      if (v === '') return;
      (mine[t] = mine[t] || [null, null, null])[+i] = Math.max(0, Math.round(+v) || 0);
    });
    if (Object.keys(mine).length) all[d.id] = mine; else delete all[d.id];
    tgSave(all); danSt.tgEdit = null; render();
  };
  const IMG = { d, charts, recs, evs, picks, items, tgs, fRows, best, th: [], be: [] };   // 進捗画像に使う値
  if ($('#dgTheory')) {  // 理論値チェック：赤・金の線と▼つきのゲージ（数字は理論値そのもの）
    dgRender($('#dgTheory'), IMG.th = theory.map(x => x.c.scope === 'per'
      ? { type: x.c.type, op: x.c.op, scope: 'per', theory: true,
          reds: [0, 1, 2].map(i => (x.c.red || [])[i] ?? null), golds: [0, 1, 2].map(i => (x.c.gold || [])[i] ?? (x.c.red || [])[i] ?? null),
          values: x.vals.slice(), states: x.vals.map(v => v != null ? 'done' : 'none') }
      : { type: x.c.type, op: x.c.op, scope: 'total', theory: true, red: x.c.red, gold: x.c.gold != null ? x.c.gold : x.c.red, value: sumNeed(x.c, x.vals) })
      .map((cf, ci) => {   // ゲージの右：赤合格（金合格を選んでいれば金合格）まで「あと○」／「＋○」
        const g = (danSt.mode[d.id] || 'red') === 'gold', c = theory[ci].c;
        const need = i => { const n = g ? (c.gold != null ? c.gold : c.red) : c.red; return i == null ? n : (n || [])[i]; };
        const side = (v, n) => { const m = mgOf(c, v, n); return m == null ? null : { kind: 'need', value: m, gold: g }; };
        if (cf.scope === 'per') cf.sides = [0, 1, 2].map(i => side(cf.values[i], need(i)));
        else cf.side = side(cf.value, need());
        return cf;
      }));
  }
  if ($('#dgBest')) {
    const cfgs = dgConfigs(d, { conds: condBest.map(x => ({ vals: x.vals || [], total: x.total })) }, ['done', 'done', 'done'], true);
    // 通しの条件：ゲージの右に、達成したことがあれば達成回数、なければ自己ベスト（実際の値）
    const lv = (danSt.mode[d.id] || 'red') === 'gold' ? 'gold' : 'red';   // 上で金合格を選んでいれば金合格の基準で数える
    cfgs.forEach((cf, ci) => {
      if (cf.scope === 'per') {   // 曲別：曲ごとに、その曲で条件を満たした回数（なければ自己ベスト）。1＋小2のときだけ表示
        cf.sides = [0, 1, 2].map(i => {
          const n = evs.filter(x => { const m = x.e.conds[ci].margin[lv]; return m && m[i] != null && m[i] >= 0; }).length;
          return n ? { kind: 'cnt', value: n, gold: lv === 'gold' } : condBest[ci].vals[i] != null ? { kind: 'best', value: condBest[ci].vals[i], gold: lv === 'gold' } : null;
        });
        return;
      }
      const n = evs.filter(x => x.e.played === 3 && x.e.conds[ci].pass[lv]).length;
      if (n) cf.side = { kind: 'cnt', value: n, gold: lv === 'gold' };
      else if (condBest[ci].total != null) cf.side = { kind: 'best', value: condBest[ci].total, gold: lv === 'gold' };
    });
    cfgs.forEach(c => { if (c.scope === 'per') c.states = c.values.map(v => v != null ? 'done' : 'none'); });
    IMG.be = cfgs;
    dgRender($('#dgBest'), cfgs);
  }
  $('#danImg').onclick = () => openDanImg(IMG);
  $('#danCal').onclick = () => danGo({ t: 'cal', id: d.id });
  if ($('#danQr')) $('#danQr').onclick = () => showGaidenQr(d);
  $('#back').onclick = danBack;
  $('#danRecord').onclick = () => { danSt.form = null; danGo({ t: 'form', danId: id, id: null }); };
  bindDanBody();
  document.querySelectorAll('[data-drec]').forEach(el => el.onclick = () => danGo({ t: 'rec', id: el.dataset.drec }));
}
/** 挑戦履歴の1行 */
function danHistItem(r, e, d) {
  const why = [];
  if (e.played < 3) why.push(`${e.played}曲目で終了`);
  else why.push('3曲目まで');
  if (r.soul != null) why.push(`魂 ${r.soul}%`);
  e.conds.forEach(x => { if (!x.pass.red && (x.failAt != null || e.played === 3)) why.push(`${DAN_COND[x.c.type]}${x.per ? '' : ' ' + dn(x.total)}${x.failAt != null && x.failAt < 2 && !x.per ? '（達成失敗）' : '（不足）'}`); });
  const badges = (r.status === 'rejected' ? '<span class="badge b-ng">却下</span>' : '') + (r._sv !== r.updatedAt ? '<span class="badge b-warn">未送信</span>' : '') +
    ((r.photoIds.filter(Boolean).length + r.localPhotos.length) ? `<span class="badge b-ok">📷 ${r.photoIds.filter(Boolean).length + r.localPhotos.length}枚</span>` : '');
  return `<div class="item tap" data-drec="${esc(r.id)}"><div class="row between" style="flex-wrap:nowrap"><b class="num">${fmtDate(r.playedAt)}</b>${danEmblem(e.result, e.frame)}</div>
    <div class="muted">${esc(why.join('・'))}</div>${badges ? `<div style="margin-top:2px">${badges}</div>` : ''}</div>`;
}
function danDeletedCard(danId) {
  const del = (db.danRecords || []).filter(r => r.deleted && r.danId === danId && restoreLeft(r) > 0).sort((a, b) => ts(b.deletedAt) - ts(a.deletedAt));
  if (!del.length) return '';
  return `<details class="card"${danSt.delOpen ? ' open' : ''} ontoggle="danSt.delOpen=this.open"><summary style="cursor:pointer;font-weight:700">🗑 削除した挑戦（${del.length}件・削除から${RESTORE_DAYS}日以内は復元できます）</summary>
    <div class="list" style="margin-top:10px">${del.map(r => `<div class="item"><div class="row between"><span class="num">${fmtDate(r.playedAt)}</span>${danEmblem(r.result, r.frame)}</div>
      <div class="muted">あと${Math.ceil(restoreLeft(r) / DAY_MS)}日で復元できなくなります</div>
      <button class="btn sub small" style="margin-top:6px" onclick="restoreDanRec('${esc(r.id)}')">復元する</button></div>`).join('')}</div></details>`;
}
function restoreDanRec(id) {
  const r = (db.danRecords || []).find(x => x.id === id); if (!r) return;
  r.deleted = false; r.deletedAt = null; r.updatedAt = isoLocal(); save(); toast('復元しました'); render(); scheduleSync();
}

/* ----- 挑戦の入力 ----- */
function viewDanForm(danId, editId) {
  const d = danById(danId);
  const rec = editId ? (db.danRecords || []).find(r => r.id === editId) : null;
  if (!d || (editId && !rec)) { danBack(); return; }
  // 外伝で「？？？」の曲：その曲に到達した人が、ここで曲を選ぶ（保存すると課題曲として仮登録）
  const unk = isGaiden(d) ? [0, 1, 2].filter(i => !d.chartIds[i]) : [];
  if (danSt.form && (danSt.form.recId !== (rec && rec.id) || danSt.form.danId !== danId)) danSt.form = null;
  const picks = (danSt.form && danSt.form.pick) || [null, null, null];
  const charts = danCharts(d).map((s, i) => s || getSong(picks[i]));
  const perCombo = (d.conds || []).some(c => c.type === 'combo' && c.scope === 'per');
  const totCombo = (d.conds || []).some(c => c.type === 'combo' && c.scope !== 'per');
  if (!danSt.form || danSt.form.recId !== (rec && rec.id) || danSt.form.danId !== danId) {
    // 写真の欄：[{ kind:'server', id } | { kind:'local', b64 } | null] × 4
    const ph = [0, 1, 2, 3].map(i => rec && rec.localPhotos.includes(i) ? { kind: 'pending' } : rec && rec.photoIds[i] ? { kind: 'server', id: rec.photoIds[i] } : null);
    danSt.form = { recId: rec && rec.id, danId, photos: ph, changed: new Set(), vals: {}, pick: picks };
  }
  const v = (i, k) => rec && rec.tracks[i] ? (rec.tracks[i][k] ?? '') : '';
  const pa = toLocalInput(rec ? new Date(rec.playedAt) : new Date());
  const tin = i => {
    const s = charts[i], manual = !(s && s.shoko) || (rec && rec.tracks[i] && rec.tracks[i].scoreSource === 'manual');
    return `<div class="trackin t${i + 1}" id="tin${i}">
    <div class="th"><span class="no">${i + 1}曲目</span>${unk.includes(i)
      ? `<button type="button" class="pickbtn gpick" data-gpick="${i}">${s ? `${cicon(s.course)}<span class="nm">${esc(s.title)}</span><span class="muted">変更</span>` : '<span class="unk">？？？</span><span class="muted">到達したら曲を選ぶ</span>'}</button>`
      : `${s ? cicon(s.course) : ''}<span class="nm">${esc(s ? s.title : '（楽曲が見つかりません）')}</span>`}</div>
    <div class="judge4">
      <div><label class="j-good">良</label><input id="t${i}g" type="number" inputmode="numeric" min="0" value="${v(i, 'good')}"></div>
      <div><label class="j-ok">可</label><input id="t${i}o" type="number" inputmode="numeric" min="0" value="${v(i, 'ok')}"></div>
      <div><label class="j-bad">不可</label><input id="t${i}b" type="number" inputmode="numeric" min="0" value="${v(i, 'bad')}"></div>
      <div><label class="j-roll">連打</label><input id="t${i}r" type="number" inputmode="numeric" min="0" value="${v(i, 'roll')}"></div></div>
    ${perCombo ? `<div class="tsc"><span class="muted">最大コンボ数（不可0なら空欄で自動）</span><input id="t${i}c" type="number" inputmode="numeric" min="0" value="${v(i, 'combo')}"></div>` : ''}
    <div class="tsc"><span class="muted" id="t${i}info"></span>${manual
      ? `<input id="t${i}s" type="number" inputmode="numeric" min="0" placeholder="スコア" value="${v(i, 'score')}">` : `<b id="t${i}auto">—</b>`}</div></div>`;
  };
  $('#view').innerHTML = `<button class="btn sub small back" id="back">‹ ${rec ? '戻る' : '段位ページ'}</button>
  <div class="card" style="margin-top:10px">
    <h2>${rec ? '挑戦の記録を編集' : '段位道場の挑戦を記録'}</h2>
    <div class="row" style="gap:8px">${danPlate(d.rank, false, d.version)}<span class="ver">${esc(danVerLabel(d))}</span></div>
    <div class="muted" style="margin-top:6px">途中で終わった（打ち切りになった）曲は空欄のままにしてください。</div>
    ${unk.length ? `<div class="hint" style="margin-top:6px">${unk.map(i => i + 1 + '曲目').join('・')}の課題曲はまだ「？？？」です。その曲まで到達したら、曲を選んでから判定数を入力してください（選んだ曲はこの外伝の課題曲として仮登録され、管理者が確認します）。</div>` : ''}
    ${[0, 1, 2].map(tin).join('')}
    ${totCombo ? `<label>最大コンボ数（3曲通し）</label><input id="dcombo" type="number" inputmode="numeric" min="0" value="${rec && rec.combo != null ? rec.combo : ''}" placeholder="全曲不可0なら空欄で自動">` : ''}
    ${d.soulRed != null ? `<label>魂ゲージ（3曲終了時・％）</label>
    <div class="soulin"><input id="dsoul" type="number" inputmode="numeric" min="0" max="100" placeholder="0〜100" value="${rec && rec.soul != null ? rec.soul : ''}"><span class="pct">%</span><button type="button" class="btn sub small" id="soulMax">100%（MAX）</button></div>` : ''}
    <label>リザルト写真（${DAN_PHOTOS}枚まで・任意）</label>
    <div class="photos4" id="dphotos"></div>
    <label>挑戦日時</label><input id="dplayed" type="datetime-local" value="${pa}">
    <div class="livebox" id="dlive"><div id="dliveHead"></div><div class="dgs" id="dliveG"></div><div id="dliveNote"></div></div>
    <button class="btn" id="dsave">${rec ? '変更を保存' : '記録する'}</button>
    ${rec ? '<button class="btn sub" id="dcancel">キャンセル</button>' : ''}
  </div>`;
  $('#back').onclick = danBack;
  if ($('#dcancel')) $('#dcancel').onclick = danBack;
  // 入力中の値を控えておき、画面が描き直されても戻す
  const vals = danSt.form.vals;
  Object.entries(vals).forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.value = v; });
  const keep = el => { vals[el.id] = el.value; };
  if ($('#soulMax')) $('#soulMax').onclick = () => { $('#dsoul').value = 100; keep($('#dsoul')); danFormUpdate(d, charts); };
  document.querySelectorAll('#view input[type=number]').forEach(el => { el.oninput = () => { keep(el); danFormUpdate(d, charts); }; el.onfocus = () => el.select(); });
  $('#dplayed').onchange = e => keep(e.target);
  $('#dsave').onclick = () => saveDanRec(d, charts, rec, unk);
  document.querySelectorAll('[data-gpick]').forEach(b => b.onclick = () => {
    const i = +b.dataset.gpick;
    pickChart(danSt.form.pick[i], id => { danSt.form.pick[i] = id; render(); }, db.songs,
      { title: `${i + 1}曲目の課題曲を選ぶ`, empty: '「楽曲」タブで譜面を登録してから選んでください。' });
  });
  renderDanPhotos();
  danFormUpdate(d, charts);
}
/** 入力中の値から挑戦記録の形を作る（空欄の曲は null） */
function danFormRec(d, charts) {
  const num = id => { const el = $('#' + id); return el ? nn(el.value) : null; };
  const tracks = [0, 1, 2].map(i => {
    const g = num(`t${i}g`), o = num(`t${i}o`), b = num(`t${i}b`), r = num(`t${i}r`);
    if (g == null && o == null && b == null && r == null) return null;
    const s = charts[i], manualEl = $(`#t${i}s`);
    if (!s && !manualEl) return { good: g || 0, ok: o || 0, bad: b || 0, roll: r || 0, combo: num(`t${i}c`), score: null, scoreSource: 'none' };
    const t = { good: g || 0, ok: o || 0, bad: b || 0, roll: r || 0, combo: num(`t${i}c`) };
    if (manualEl) { t.score = nn(manualEl.value); t.scoreSource = t.score == null ? 'none' : 'manual'; }
    else { t.score = calcScore(s.shoko, t.good, t.ok, t.roll); t.scoreSource = 'auto'; }
    return t;
  });
  // 途中の曲が空欄なら、それ以降は演奏していない扱い
  const first = tracks.findIndex(t => !t);
  if (first >= 0) for (let i = first; i < 3; i++) tracks[i] = null;
  return { tracks, soul: $('#dsoul') ? Math.min(100, nn($('#dsoul').value) ?? NaN) : null, combo: $('#dcombo') ? nn($('#dcombo').value) : null };
}
function danFormUpdate(d, charts) {
  const fr = danFormRec(d, charts);
  if (Number.isNaN(fr.soul)) fr.soul = null;
  fr.tracks.forEach((t, i) => {
    const s = charts[i], el = $(`#tin${i}`); if (!el) return;
    el.classList.toggle('skip', !t);
    const sum = t ? t.good + t.ok + t.bad : null;
    const info = $(`#t${i}info`), auto = $(`#t${i}auto`);
    if (info) info.innerHTML = !t ? '演奏していない曲は空欄のまま' : s && brOf(s) ? `合計 ${sum}${notesCheck(s, sum, s._br).html}`
      : s && s.maxCombo ? `合計 ${sum} / ${s.maxCombo}${sum !== s.maxCombo ? ' <span class="ng-t">（ノーツ数と違います）</span>' : ''}` : `合計 ${sum}`;
    if (auto) auto.textContent = t ? dn(t.score) : '—';
  });
  const e = danEval(d, fr, charts);
  // 条件ゲージ：入力し終えた曲＝演奏終了後、次の曲＝演奏中、それより後（または達成失敗の後）＝未演奏
  const ended = e.played === 3 || e.failAt != null;
  const states = [0, 1, 2].map(i => i < e.played ? 'done' : i === e.played && !ended ? 'play' : 'none');
  $('#dliveHead').innerHTML = `<div class="lt"><span>判定</span>${danEmblem(e.played ? e.result : null, e.frame)}</div>`
    + (e.soul ? `<div class="cond"><span>魂ゲージ ${e.soul.need.red}%以上</span><span class="val ${e.soul.v == null ? '' : e.soul.pass.red ? 'ok-t' : 'ng-t'}">${e.soul.v == null ? '—' : e.soul.v + '%'}</span></div>` : '');
  dgRender($('#dliveG'), dgConfigs(d, e, states, ended));
  const fails = e.conds.filter(x => x.failAt != null).map(x => `${DAN_COND[x.c.type]}：${x.failAt + 1}曲目で達成失敗${x.failAt < 2 ? `（${x.failAt + 2}曲目以降は打ち切り）` : ''}`);
  $('#dliveNote').innerHTML = (fails.length ? `<div class="mg ng-t" style="font-size:12px;margin-top:4px">${fails.map(esc).join('<br>')}</div>` : '')
    + (e.played && e.played < 3 && e.failAt == null ? '<div class="muted" style="font-size:12px">3曲目まで入力すると合否が決まります</div>' : '')
    + (e.missing ? '<div class="muted" style="font-size:12px">判定に必要な値（魂ゲージ・最大コンボ・スコアなど）が空欄です</div>' : '');
}
function renderDanPhotos() {
  const f = danSt.form, box = $('#dphotos'); if (!box) return;
  box.innerHTML = f.photos.map((p, i) => p
    ? `<div class="ph">${p.kind === 'local' ? `<img src="data:image/jpeg;base64,${p.b64}" alt="写真${i + 1}">` : p.kind === 'pending' ? `写真${i + 1}<br>（送信待ち）` : `写真${i + 1}<br>（送信済み）`}
       <button type="button" class="x" data-phx="${i}" aria-label="写真${i + 1}を外す">×</button></div>`
    : `<label class="ph add" aria-label="写真${i + 1}を追加">＋<input type="file" accept="image/*" data-phin="${i}"></label>`).join('');
  box.querySelectorAll('[data-phx]').forEach(b => b.onclick = () => { f.photos[+b.dataset.phx] = null; f.changed.add(+b.dataset.phx); renderDanPhotos(); });
  box.querySelectorAll('[data-phin]').forEach(inp => inp.onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try { const p = await compressImage(file); f.photos[+inp.dataset.phin] = { kind: 'local', b64: p.b64 }; f.changed.add(+inp.dataset.phin); renderDanPhotos(); }
    catch (err) { toast(err.message); }
  });
}
async function saveDanRec(d, charts, rec, unk) {
  const fr = danFormRec(d, charts);
  if (Number.isNaN(fr.soul)) fr.soul = null;
  if (!fr.tracks[0]) { alert('1曲目の判定数を入力してください。'); return; }
  const noChart = fr.tracks.findIndex((t, i) => t && !charts[i]);
  if (noChart >= 0) { alert(`${noChart + 1}曲目の課題曲（？？？）を選んでください。`); return; }
  // 到達した「？？？」の曲は、選んだ曲を課題曲として仮登録する
  const props = (unk || []).filter(i => fr.tracks[i] && !d.chartIds[i] && charts[i]);
  if (props.length && !confirm(`${props.map(i => `${i + 1}曲目「${charts[i].title}」`).join('、')}を、この外伝の課題曲として登録します。\nほかのプレイヤーにも表示されます（管理者があとで確認します）。よろしいですか？`)) return;
  props.forEach(i => addGaidenProp(d, i, charts[i].id));
  const missScore = fr.tracks.findIndex(t => t && t.score == null);
  if (missScore >= 0 && !confirm(`${missScore + 1}曲目のスコアが空欄です。このまま保存しますか？（スコアの条件は判定できません）`)) return;
  if (d.soulRed != null && danPlayed(fr) === 3 && fr.soul == null && !confirm('魂ゲージが空欄です。このまま保存しますか？（合格の判定ができません）')) return;
  const btn = $('#dsave'); btn.disabled = true;
  const e = danEval(d, fr, charts), now = isoLocal(), pa = rec || danSt.form.vals.dplayed ? $('#dplayed').value : ''; // 未操作の新規は保存時刻
  const target = rec || { id: newDanRecId(), danId: d.id, createdAt: now, deleted: false, deletedAt: null, photoIds: [], localPhotos: [], delPhotos: [],
    status: 'ok', rejectReason: '', _seen: null, _sv: null };
  Object.assign(target, { tracks: fr.tracks, soul: fr.soul, combo: fr.combo, result: e.result, frame: e.frame,
    playedAt: pa ? isoLocal(new Date(pa)) : now, updatedAt: now });
  db.danRecords = db.danRecords || [];
  if (!rec) db.danRecords.push(target);
  // 写真：変えた枠だけ、送信待ち（追加）か削除待ちにする
  for (const i of danSt.form.changed) {
    const p = danSt.form.photos[i];
    target.localPhotos = target.localPhotos.filter(x => x !== i);
    if (p && p.kind === 'local') { await photoStore.set(`${target.id}#${i}`, p.b64); target.localPhotos.push(i); }
    else { await photoStore.del(`${target.id}#${i}`); if (target.photoIds[i]) target.delPhotos = [...new Set([...target.delPhotos, i])]; }
  }
  danSt.form = null;
  save(); askPersist(); scheduleSync();
  toast(rec ? '変更を保存しました' : `記録しました（${danLabel(e.result, e.frame)}）`);
  danSt.stack.pop();
  if (!rec) danSt.stack.push({ t: 'rec', id: target.id });
  render(); window.scrollTo(0, 0);
}

/* ----- 挑戦結果の詳細 ----- */
function viewDanRec(id) {
  const r = (db.danRecords || []).find(x => x.id === id);
  const d = r && danById(r.danId);
  if (!r || r.deleted || !d) { danBack(); return; }
  const charts = danCharts(d), e = danEval(d, r, charts);
  const nPhoto = r.photoIds.filter(Boolean).length + r.localPhotos.filter(i => !r.photoIds[i]).length;
  const badges = (r.status === 'rejected' ? '<span class="badge b-ng">却下</span>' : '') + (nPhoto ? `<span class="badge b-ok">📷 写真${nPhoto}枚</span>` : '<span class="badge b-mute">写真なし</span>') +
    (r._sv !== r.updatedAt ? '<span class="badge b-warn">未送信</span>' : '') + (e.played < 3 ? `<span class="badge b-mute">${e.played}曲目で終了</span>` : '');
  const goldGap = e.result === 'red' ? e.conds.filter(x => !x.pass.gold).map(x => DAN_COND[x.c.type]).concat(e.soul && !e.soul.pass.gold ? ['魂ゲージ'] : []) : [];
  $('#view').innerHTML = `<button class="btn sub small back" id="back">‹ 戻る</button>
  <div class="card" style="margin-top:10px;text-align:center">
    <div>${danPlate(d.rank, true, d.version)}</div><div class="ver" style="margin-top:4px">${esc(danVerLabel(d))}</div>
    <div style="margin-top:10px">${danEmblem(e.played ? e.result : 'fail', e.frame, true)}</div>
    <div class="muted num" style="margin-top:8px">${fmtDate(r.playedAt)}${r.soul != null ? `・魂ゲージ ${r.soul}%` : ''}</div>
    <div style="margin-top:6px">${badges}${goldGap.length ? `<span class="badge b-mute">金合格まで：${esc(goldGap.join('・'))}</span>` : ''}</div>
    ${r.status === 'rejected' ? `<div class="muted" style="color:var(--danger);margin-top:6px">却下理由：${esc(r.rejectReason || '（未記入）')}</div>` : ''}
    ${e.unknown ? '<div class="muted" style="margin-top:6px">※ 課題曲が「？？？」の曲があるため、曲が判明するまで合否は決まりません</div>'
      : r.result !== e.result || r.frame !== e.frame ? '<div class="muted" style="margin-top:6px">※ お題が変更されたため、記録時とは判定が変わっています</div>' : ''}
  </div>
  ${nPhoto ? `<div class="card"><h2>リザルト写真</h2><div class="row">${[0, 1, 2, 3].filter(i => r.photoIds[i] || r.localPhotos.includes(i)).map(i =>
    `<button class="btn sub small" data-dphoto="${i}">📷 写真${i + 1}${r.localPhotos.includes(i) ? '（送信待ち）' : ''}</button>`).join('')}</div></div>` : ''}
  <div class="card"><h2>条件の達成状況</h2>
    ${e.soul ? `<div class="cond"><span>魂ゲージ<div class="need">${e.soul.need.red}%以上 ／ <span class="gold-t">金 ${e.soul.need.gold}%以上</span></div></span>
      <span class="val ${e.soul.pass.gold ? 'gold-t' : e.soul.pass.red ? 'ok-t' : 'ng-t'}">${e.soul.v == null ? '—' : e.soul.v + '%'}</span></div>` : ''}
    ${e.conds.length ? '<div class="dgs" id="dgRec"></div>' : ''}
  </div>
  <div class="card"><h2>曲ごとの結果</h2>
    ${charts.map((s, i) => { const t = r.tracks[i]; return `<div class="tpan t${i + 1}"><div class="tno">${i + 1}曲目</div>
      <div class="tl">${s ? cicon(s.course) : ''}<span class="nm">${esc(s ? s.title : isGaiden(d) ? '？？？' : '—')}</span><b class="num">${t ? (s ? crownHtml(crownOf(t, s)) + ' ' : '') + dn(t.score) : '—'}</b></div>
      ${t ? `<div class="muted num" style="margin-top:2px"><span class="j-good">良${t.good}</span> <span class="j-ok">可${t.ok}</span> <span class="j-bad">不可${t.bad}</span> <span class="j-roll">連打${t.roll}</span>${t.scoreSource === 'manual' ? ' <span class="badge b-ka">手入力</span>' : ''}</div>` : '<div class="muted">演奏していません（打ち切り）</div>'}
      ${s ? `<button class="btn sub small" style="margin-top:6px" data-chart="${esc(s.id)}">譜面別統計 ›</button>` : ''}</div>`; }).join('')}
  </div>
  <div class="row" style="justify-content:flex-end"><button class="btn sub small" id="dEdit">編集</button><button class="btn sub small danger" id="dDel">削除</button></div>`;
  dgRender($('#dgRec'), dgConfigs(d, e, dgDoneStates(e.played), true));
  $('#back').onclick = danBack;
  document.querySelectorAll('[data-chart]').forEach(el => el.onclick = () => openChartStats(el.dataset.chart));
  $('#dEdit').onclick = () => { danSt.form = null; danGo({ t: 'form', danId: r.danId, id: r.id }); };
  $('#dDel').onclick = () => {
    if (!confirm(`この挑戦の記録を削除しますか？\n削除から${RESTORE_DAYS}日以内なら、段位ページの下から復元できます。`)) return;
    r.deleted = true; r.deletedAt = isoLocal(); r.updatedAt = isoLocal(); save(); scheduleSync(); toast('削除しました'); danBack();
  };
  document.querySelectorAll('[data-dphoto]').forEach(b => b.onclick = () => showDanPhoto(r, +b.dataset.dphoto));
}
const danPhotoCache = new Map();
async function showDanPhoto(r, slot) {
  const m = showModal(`<h2>リザルト写真 ${slot + 1}</h2><div id="ph" class="muted">読み込んでいます…</div>`, true);
  try {
    const key = `${r.id}#${slot}`;
    let src = r.localPhotos.includes(slot) ? null : danPhotoCache.get(key + (r.photoIds[slot] || ''));
    if (!src && r.localPhotos.includes(slot)) { const b64 = await photoStore.get(key); if (b64) src = 'data:image/jpeg;base64,' + b64; }
    if (!src) {
      const res = await api('getMyDanPhoto', { playerId: db.player.id, token: db.player.token, recordId: r.id, slot }, 60000);
      src = `data:${res.mime};base64,${res.data}`;
      danPhotoCache.set(key + (r.photoIds[slot] || ''), src);
    }
    m.querySelector('#ph').innerHTML = `<img src="${src}" alt="リザルト写真" style="width:100%;border-radius:8px">`;
  } catch (e) { m.querySelector('#ph').textContent = '写真を読み込めませんでした：' + e.message; }
}
/** 譜面別統計の「段位内プレイを含む」切り替え */
function incDanToggle(chartId) {
  danPrefs();
  const n = danVirtualFor(chartId).length;
  if (!n) return '';
  return `<label class="chkline"><input type="checkbox" id="incDan"${danSt.incDan ? ' checked' : ''}> 段位内プレイを含む（${n}件）</label>`;
}
function bindIncDan() { const el = $('#incDan'); if (el) el.onchange = () => setIncDan(el.checked); }
/** 段位内プレイの印（例：🏯 超人 1曲目） */
const danBadge = v => `<span class="badge b-dan">🏯 ${danName(v._dan.rank)} ${v._dan.track + 1}曲目</span>`;
