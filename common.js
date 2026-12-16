'use strict';
/* プレイヤー画面・管理者画面で共通の定数と関数 */

const APP = 'taiko-score', SCHEMA = 2;
const API_URL = (window.TAIKO_API_URL || '').trim();
/** 必要なサーバー（GAS）のバージョン。Code.gs の SERVER_VERSION と合わせる */
const REQUIRED_SERVER = '2.15';
/** 端末が読めるデータの段階。新しい種類のデータ（例：外伝）を読めるようになったら1つ増やす。
 *  増えたら次の同期で全件を受け取り直す（古い版のときに読み飛ばしたデータは差分同期では二度と届かないため） */
const DATA_LEVEL = 4;
/** Code.gs と同じ値：大会終了から結果確定までの時間／プレイヤーが削除記録を復元できる日数／日時ずれの警告基準 */
const CLOSE_HOURS = 18, RESTORE_DAYS = 14, GAP_HOURS = 72;
const HOUR_MS = 3600000, DAY_MS = 86400000;
const REJECT_REASONS = ['写真とスコアが一致しない', '写真が不鮮明', '別の譜面のリザルト', 'プレイ日時が期間外'];
const serverOutdated = v => !v || v.localeCompare(REQUIRED_SERVER, undefined, { numeric: true }) < 0;
const OUTDATED_MSG = `サーバー（Google Apps Script）が旧バージョンのまま動いています。Apps Scriptで Code.gs を貼り替えて保存したあと、「デプロイ → デプロイを管理 → ✏編集 → バージョン：新バージョン → デプロイ」を行ってください。このままでは、リンク・作曲者・追加日・曲単位大会の設定が保存されません。`;
const COURSES = { easy: 'かんたん', normal: 'ふつう', hard: 'むずかしい', oni: 'おに', ura: 'おに(裏)' };
const COURSE_SHORT = { easy: 'かんたん', normal: 'ふつう', hard: 'むずかしい', oni: 'おに', ura: 'おに裏' };
const COURSE_DOT = { easy: '簡', normal: '普', hard: '難', oni: '鬼', ura: '裏' };
const COURSE_COLOR = { easy: '#DE2300', normal: '#6D9904', hard: '#1E739B', oni: '#d6338a', ura: '#7d3fc8' };
const COURSE_ORDER = ['easy', 'normal', 'hard', 'oni', 'ura'];
const TIERS = ['SS', 'S+', 'S', 'A+', 'A', 'B', 'C', 'D', 'E', 'F'];
const TAGGED = new Set(['S+', 'S', 'A+', 'A', 'B', 'C', 'D', 'E']);
const GENRES = ['ポップス', 'キッズ', 'アニメ', 'ボーカロイド™曲', 'ゲームミュージック', 'バラエティ', 'クラシック', 'ナムコオリジナル'];
const GENRE_COLORS = {
  'ポップス': '#49d5eb', 'キッズ': '#fcd000', 'アニメ': '#fe90d2', 'ボーカロイド曲': '#cbcfde',
  'ゲームミュージック': '#cc8aeb', 'バラエティ': '#0acc2a', 'クラシック': '#ded523', 'ナムコオリジナル': '#ff7028'
};
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32文字（紛らわしいI,O,0,1を除外）
const EDIT_DENIED = '登録したプレイヤーか管理者のみ変更可能です';

/* ----- 文字・日付 ----- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p2 = n => String(n).padStart(2, '0');
function isoLocal(d) {
  d = d || new Date();
  const off = -d.getTimezoneOffset(), sg = off >= 0 ? '+' : '-', a = Math.abs(off);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}${sg}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}
const stamp = d => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}`;
const ymd = d => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
const toLocalInput = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
function fmtDate(iso) { const d = iso instanceof Date ? iso : new Date(iso); return isNaN(d) ? '-' : `${d.getFullYear()}/${p2(d.getMonth() + 1)}/${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; }
function fmtDay(iso) { const d = new Date(iso); return isNaN(d) ? '-' : `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`; }
const fmtYmd = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s.replace(/-/g, '/') : '';
function ts(iso) { const t = Date.parse(iso || ''); return isNaN(t) ? 0 : t; }
const fmtN = n => n == null ? '-' : Number(n).toLocaleString('ja-JP');
function rand(n) {
  const out = [];
  try { const a = new Uint8Array(n); crypto.getRandomValues(a); for (const x of a) out.push(ALPH[x & 31]); }
  catch (e) { for (let i = 0; i < n; i++) out.push(ALPH[Math.floor(Math.random() * 32)]); }
  return out.join('');
}
const nn = v => { if (v === '' || v == null) return null; const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? n : null; };
const n0 = v => nn(v) ?? 0;
const isHttps = u => /^https:\/\/[^\s"'<>]{3,490}$/i.test(String(u || '').trim());
const isYmd = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

/* ----- スコア計算（AC16ニジイロ以降） -----
   スコア = 初項×良 + floor(初項÷2÷10)×10×可 + 100×連打 */
function calcScore(shoko, good, ok, roll) { return shoko * good + Math.floor(shoko / 20) * 10 * ok + 100 * roll; }

/* ===== スコアランク（v2.15） =====
 *  極スコアを100%として、雅・粋は極スコアに対する割合。ちょうどの点数はその段階に入る。
 *  雅紫・雅桃・雅金には、上位を細かく分けた「+」「++」を付ける（このアプリ独自）。
 *  極スコア：登録した値 → なければ 初項×最大コンボ数＋（風船・くすだまの理論打数＋黄色連打の必要打数）×100 で計算（推定）
 *  → どちらも分からなければ算出不可（ランクを表示しない） */
const SCORE_RANKS = [
  { k: 'kw', name: '極', p: 1 },
  { k: 'mp', name: '雅', col: '紫', plus: '++', p: 0.99 }, { k: 'mp', name: '雅', col: '紫', plus: '+', p: 0.975 }, { k: 'mp', name: '雅', col: '紫', p: 0.95 },
  { k: 'mk', name: '雅', col: '桃', plus: '+', p: 0.925 }, { k: 'mk', name: '雅', col: '桃', p: 0.90 },
  { k: 'mg', name: '雅', col: '金', plus: '+', p: 0.875 }, { k: 'mg', name: '雅', col: '金', p: 0.80 },
  { k: 'is', name: '粋', col: '銀', p: 0.70 }, { k: 'id', name: '粋', col: '銅', p: 0.60 }, { k: 'iw', name: '粋', col: '白', p: 0.50 }
];
/** 極スコア { score, est }（est＝計算で求めた推定値）。算出できなければ null */
function kiwamiOf(s) {
  if (!s) return null;
  if (s.kiwami > 0) return { score: s.kiwami, est: false };
  // 推定：初項×最大コンボ数＋（風船・くすだまの理論打数＋黄色連打の秒数×17打）×100
  if (s.balloon != null && s.rollSec != null && s.shoko && s.maxCombo) return { score: s.shoko * s.maxCombo + (s.balloon + Math.round(s.rollSec * 17)) * 100, est: true };
  return null;
}
/** スコアランク：段階（SCORE_RANKS の要素。50%未満は { none:true }）。極スコアが分からなければ null */
/** 細分（＋・＋＋）を表示するか（マイデータで切り替え。端末ごとに保存。既定は表示する） */
let rankPlusPref = null;
function rankPlusOn() {
  if (rankPlusPref == null) { rankPlusPref = true; try { rankPlusPref = localStorage.getItem('taikoScore.rankPlus') !== '0'; } catch (e) {} }
  return rankPlusPref;
}
function setRankPlus(on) { rankPlusPref = !!on; try { localStorage.setItem('taikoScore.rankPlus', on ? '1' : '0'); } catch (e) {} }
/** 使う段階の一覧（細分を表示しないときは本家の8段階） */
const activeRanks = () => rankPlusOn() ? SCORE_RANKS : SCORE_RANKS.filter(x => !x.plus);
function scoreRank(s, score) {
  const kw = kiwamiOf(s); if (!kw || score == null) return null;
  // 割合の比較は整数で行う（0.975 などの小数の誤差を避ける）
  const r = activeRanks().find(x => score * 1000 >= kw.score * Math.round(x.p * 1000));
  return r ? Object.assign({ kw: kw.score, est: kw.est }, r) : { none: true, kw: kw.score, est: kw.est };
}
/** ランク名（文字だけの場所用）：雅(紫)⁺⁺ ／ なしは - */
const rankLabel = r => !r ? '' : r.none ? '-' : r.name + (r.col ? `(${r.col})` : '') + (r.plus || '').replace(/\+/g, '⁺');
/** ランク名（画面用）：色名は小さく、＋は上付き */
const rankLabelHtml = r => !r ? '' : r.none ? '-' : `${r.name}${r.col ? `<small class="rkcol">(${r.col})</small>` : ''}${r.plus ? `<sup class="rkplus">${r.plus}</sup>` : ''}`;
/** ランクのバッジ（算出不可なら空） */
function rankBadge(s, score, big) {
  const r = scoreRank(s, score); if (!r) return '';
  const t = `スコアランク：${rankLabel(r)}（極スコア ${fmtN(r.kw)}${r.est ? '・推定' : ''}）`;
  if (r.none) return `<span class="srank none${big ? ' lg' : ''}" title="${t}">-</span>`;
  return `<span class="srank sr-${r.k}${r.est ? ' est' : ''}${big ? ' lg' : ''}" title="${t}"><img src="${rankIcon(r)}" alt="${rankLabel(r)}"></span>`;
}
/** アイコンのファイル名（＋の段階は専用） */
function rankIcon(r) { return `img/rank/${r.k}${r.plus === '++' ? 2 : r.plus === '+' ? 1 : ''}.png`; }
/** スコアランクのパネル：今のランク、次のランクまでの進み具合（今のランクの色のゲージ）と残りの点数 */
function rankPanelHtml(s, score) {
  const r = scoreRank(s, score); if (!r) return '';
  const kw = r.kw, pct = score / kw * 100;
  const th = x => Math.ceil(kw * Math.round(x.p * 1000) / 1000);
  const nx = rankNext(s, score);
  const lo = r.none ? 0 : th(r), hi = nx ? th(nx.rank) : kw;
  const fill = nx ? Math.max(0, Math.min(100, (score - lo) / (hi - lo) * 100)) : 100;
  const ic = (x, sm) => x.none ? `<span class="rkp-ic none${sm ? ' sm' : ''}">-</span>` : `<img class="rkp-ic${sm ? ' sm' : ''}" src="${rankIcon(x)}" alt="${esc(rankLabel(x))}">`;
  return `<div class="card rkpanel">
    <div class="rkp-top">${ic(r)}<div class="rkp-tx"><div class="rkp-lb">スコアランク</div><div class="rkp-nm">${rankLabelHtml(r)}</div>
      <div class="muted rkp-sub"><b class="num">${pct.toFixed(2)}%</b>（極スコア <span class="num">${fmtN(kw)}</span>${r.est ? '・推定' : ''}）</div></div></div>
    <div class="rkp-bar"><div class="rkbar"><i class="rkf-${r.none ? 'none' : r.k}" style="width:${fill.toFixed(1)}%"></i></div>${nx ? ic(nx.rank, true) : ''}</div>
    ${nx ? `<div class="rkp-ft"><span class="rkp-to"><b>${rankLabelHtml(nx.rank)}</b> まであと <b class="num rkp-need">${fmtN(nx.need)}</b></span><span class="num">${fmtN(hi)}</span></div>`
    : `<div class="rkp-ft"><span class="rkp-to"><b>極</b>に到達しています</span><span></span></div>`}
  </div>`;
}
/** 一覧で王冠とスコアの間に置く欄：ランクがない譜面でも同じ幅をとって、スコアの位置をそろえる */
function rankSlot(s, score) { return (score != null && rankBadge(s, score)) || '<span class="srank blank"></span>'; }
/** 次の段階までの点数（極なら null） */
function rankNext(s, score) {
  const r = scoreRank(s, score); if (!r || r.k === 'kw') return null;
  const L = activeRanks();
  const i = r.none ? L.length : L.indexOf(L.find(x => x.p === r.p && x.k === r.k && x.plus === r.plus));
  const nx = L[i - 1]; if (!nx) return null;
  return { rank: nx, need: Math.ceil(r.kw * Math.round(nx.p * 1000) / 1000) - score };
}

/* ----- コース・難易度の表記 ----- */
const courseIdx = c => COURSE_ORDER.indexOf(c);
const songSort = (a, b) => a.title.localeCompare(b.title, 'ja') || courseIdx(a.course) - courseIdx(b.course);
/** おに・おに(裏)の両方がある曲の集合（表記の切り替えに使う。楽曲データが変わるたびに更新） */
let ONI_BOTH = new Set();
function refreshOniBoth(songs) {
  const oni = new Set(), ura = new Set();
  (songs || []).forEach(s => { if (s.deleted) return; if (s.course === 'oni') oni.add(s.title); else if (s.course === 'ura') ura.add(s.title); });
  ONI_BOTH = new Set([...oni].filter(t => ura.has(t)));
}
/** コース名：おに・裏が両方ある曲だけ「おに(表)」 */
const cname = s => s.course === 'oni' && ONI_BOTH.has(s.title) ? 'おに(表)' : COURSES[s.course];
/** 短いコース名（ボタン・画像用） */
const cshort = s => s.course === 'oni' && ONI_BOTH.has(s.title) ? 'おに表' : COURSE_SHORT[s.course];
/** ★10細分：正式表記「地力S+」「個人差C」「SS」 */
function subLabel(s) { if (!s.subLevel) return ''; const { tier, tag } = s.subLevel; return tag === 'jiriki' ? '地力' + tier : tag === 'kojinsa' ? '個人差' + tier : tier; }
/** ★10細分：短縮表記「地S+」「個C」「SS」 */
function subShort(s) { if (!s.subLevel) return ''; const { tier, tag } = s.subLevel; return (tag === 'jiriki' ? '地' : tag === 'kojinsa' ? '個' : '') + tier; }
const lvLabel = s => `★${s.level}` + (s.subLevel ? ' ' + subLabel(s) : '');

/* ===== 譜面分岐（v2.14） =====
 *  s.branch = { type:'a'（分岐が少ない）|'b'（分岐し続ける）, n・e・m：普通・玄人・達人を最後まで通したときのコンボ数（ない譜面は null）,
 *               sub：{ n・e・m：★10細分 }（a のみ） }
 *  初項は分岐に関係なく同じなので、スコアの計算はそのまま。変わるのはノーツ数だけ。
 *  最後まで演奏すれば 良＋可＋不可 は通った譜面のノーツ数と一致するので、合計から通った譜面を見分ける */
const BR_KEYS = ['n', 'e', 'm'];
const BR_NAMES = { n: '普通', e: '玄人', m: '達人', mix: '混在', amb: '判別できない' };
const BR_SHORT = { n: '普', e: '玄', m: '達', mix: '分岐' };
// 強制分岐（type 'f'）は通る道が1つなので、ノーツ数・記録の扱いは分岐のない譜面と同じ（brOf は null）
const brOf = s => s && s.branch && s.branch.type !== 'f' && BR_KEYS.filter(k => s.branch[k]).length >= 2 ? s.branch : null;
/** 強制分岐：{ type:'f', path:['n','m','m'] }（プレイに関係なく、この順に譜面が変わる） */
const brForced = s => s && s.branch && s.branch.type === 'f' && Array.isArray(s.branch.path) && s.branch.path.length >= 2 ? s.branch : null;
/** 強制分岐で通る、いちばん上位の譜面 */
const brForcedTop = s => { const f = brForced(s); return f ? ['m', 'e', 'n'].find(k => f.path.includes(k)) : null; };
const brPathText = s => { const f = brForced(s); return f ? f.path.map(k => BR_NAMES[k]).join('→') : ''; };
const brList = s => { const b = brOf(s); return b ? BR_KEYS.filter(k => b[k]) : []; };
/** 受け取った分岐データを整える（存在する譜面が2つ未満なら分岐なし） */
function normBranch(b, level) {
  if (!b || typeof b !== 'object') return null;
  if (b.type === 'f') { const path = (Array.isArray(b.path) ? b.path : []).filter(k => BR_KEYS.includes(k)).slice(0, 8); return path.length >= 2 ? { type: 'f', path } : null; }
  const o = { type: b.type === 'b' ? 'b' : 'a' };
  if (o.type === 'a' && b.split) o.split = true;
  BR_KEYS.forEach(k => { const v = Math.round(Number(b[k])); o[k] = isFinite(v) && v > 0 ? v : null; });
  if (BR_KEYS.filter(k => o[k]).length < 2) return null;
  if (o.split && level === 10 && b.sub && typeof b.sub === 'object') {
    const sub = {}; BR_KEYS.forEach(k => { const x = b.sub[k]; if (o[k] && x && TIERS.includes(x.tier)) sub[k] = { tier: x.tier, tag: x.tag || null }; });
    if (Object.keys(sub).length) o.sub = sub;
  }
  return o;
}
/** ノーツ数の範囲 [最少, 最多]（分岐なしは [最大コンボ, 最大コンボ]、不明は null） */
function notesRange(s) {
  const b = brOf(s);
  if (b) { const v = brList(s).map(k => b[k]); return [Math.min(...v), Math.max(...v)]; }
  return s && s.maxCombo ? [s.maxCombo, s.maxCombo] : null;
}
/** 判定の合計から通った譜面：'n'|'e'|'m'（その譜面を最後まで通した）、'mix'（途中で変わった）、
 *  'amb'（コンボ数が同じ譜面が2つ以上あり、どれか判別できない）、'out'（範囲外）。分岐なしは null */
function brDetect(s, total) {
  const b = brOf(s); if (!b || !total) return null;
  const ks = BR_KEYS.filter(x => b[x] === total);
  if (ks.length > 1) return 'amb';
  if (ks.length) return ks[0];
  const [lo, hi] = notesRange(s);
  return total > lo && total < hi ? 'mix' : 'out';
}
/** 指定した譜面（なければいちばん多い譜面）のノーツ数 */
const brNotes = (s, br) => { const b = brOf(s); return b ? (br && b[br]) || Math.max(...brList(s).map(k => b[k])) : s && s.maxCombo; };
/** 分岐ごとの★10細分の表示 */
const brSubLabel = (s, k) => { const x = s && s.branch && s.branch.split && s.branch.sub && s.branch.sub[k]; return x ? subLabel({ subLevel: x }) : ''; };
/** ノーツ数の表示（分岐あり：「781〜1074」） */
const notesText = s => { const r = notesRange(s); return !r ? '' : r[0] === r[1] ? String(r[0]) : `${r[0]}〜${r[1]}`; };
/** 譜面分岐のマーク（二股の矢印） */
const BR_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><g transform="rotate(90 8 8)"><path d="M8 15V9.2M8 9.2L4 5.2M8 9.2l4-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M1.8 2h5.1L1.8 7.1zM14.2 2H9.1l5.1 5.1z" fill="currentColor"/></g></svg>';
/** 開催中の大会の対象のマーク（トロフィー） */
const EV_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 1.6h7.6v3.8a3.8 3.8 0 0 1-7.6 0z" fill="currentColor"/><path d="M4.2 3H2.2v1.1a2.6 2.6 0 0 0 2.4 2.6M11.8 3h2v1.1a2.6 2.6 0 0 1-2.4 2.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M7 9h2v2.6H7zM4.6 12.2h6.8v2.2H4.6z" fill="currentColor"/></svg>';
const evBadge = (cls, title) => `<i class="evmk${cls ? ' ' + cls : ''}" title="${title || '開催中の大会の対象'}">${EV_ICON}</i>`;
/** 譜面分岐のある難易度に付けるバッジ */
const brMark = s => brOf(s) ? `<i class="brmk" title="譜面分岐あり（${brList(s).map(k => BR_NAMES[k]).join('・')}）">${BR_ICON}</i>`
  : brForced(s) ? `<i class="brmk forced br-${brForcedTop(s)}" title="強制分岐（${brPathText(s)}）">${BR_ICON}</i>` : '';
/** 通った譜面の小さな印（途中で譜面が変わった・判別できないプレイは分岐マーク） */
const brTag = (s, total) => { const k = brDetect(s, total); if (!k || k === 'out') return '';
  const t = k === 'mix' ? '途中で譜面が変わった' : k === 'amb' ? 'コンボ数が同じ譜面があるため、通った譜面は判別できません' : BR_NAMES[k] + '譜面';
  return `<span class="brtag br-${k === 'amb' ? 'mix' : k}" title="${t}">${k === 'mix' || k === 'amb' ? BR_ICON : BR_SHORT[k]}</span>`; };
/** ほかの譜面とコンボ数が違う（判定の合計から見分けられる）譜面 */
const brUnique = s => { const b = brOf(s); return b ? brList(s).filter(k => brList(s).filter(x => b[x] === b[k]).length === 1) : []; };
/** 譜面ごとに記録を分ける設定の譜面で、記録を分ける譜面（達人→玄人→普通の順。見分けられる譜面だけ） */
const brSplit = s => { const b = brOf(s); return b && b.type === 'a' && b.split ? BR_KEYS.filter(k => brUnique(s).includes(k)) : []; };
/** 譜面ごとの表示用：★10細分をその譜面のものにした写し */
const brView = (s, k) => Object.assign({}, s, { subLevel: (s.branch.sub && s.branch.sub[k]) || s.subLevel, _br: k });
/** 判定の合計がノーツ数と合うか：{ ok, html }（入力画面の表示用） */
function notesCheck(s, sum, br) {
  const r = notesRange(s); if (!r) return { ok: true, html: '' };
  const b = brOf(s);
  if (!b) return { ok: sum === r[0], html: ` / ${r[0]}` + (sum === r[0] ? '<span class="badge b-ok">一致</span>' : sum > 0 ? '<span class="badge b-warn">不一致</span>' : '') };
  if (br) { const n = b[br]; return { ok: sum === n, html: ` / ${n}（${BR_NAMES[br]}譜面）` + (sum === n ? '<span class="badge b-ok">一致</span>' : sum > 0 ? '<span class="badge b-warn">不一致</span>' : '') }; }
  const k = brDetect(s, sum);
  return { ok: !!k && k !== 'out', html: `（${notesText(s)}）` + (!sum ? '' : k === 'out' ? '<span class="badge b-warn">範囲外</span>'
    : `<span class="badge b-ok">${k === 'mix' ? '途中で譜面が変わった' : k === 'amb' ? 'ノーツ数は一致（譜面は判別できません）' : BR_NAMES[k] + '譜面'}</span>`) };
}
/** 大会の分岐の指定（譜面ID、または同じ曲名・コースの譜面に付いた指定） */
function eventBrFor(e, s) {
  const m = e && e.chartBr; if (!m || !s) return null;
  if (m[s.id]) return m[s.id];
  const k = Object.keys(m).find(id => { const x = getSong(id); return x && x.title === s.title && x.course === s.course; });
  return k ? m[k] : null;
}
/** 大会の対象になる判定数か（分岐の指定があればその譜面と一致、なければノーツ数の範囲内）。理由の文字列（問題なければ ''） */
function eventBrWhy(e, s, r) {
  const b = brOf(s); if (!b || !r) return '';
  const sum = r.good + r.ok + r.bad, br0 = eventBrFor(e, s);
  const br = br0 && brUnique(s).includes(br0) ? br0 : null;   // ほかの譜面とコンボ数が同じ譜面の指定は確認できないので、不問と同じ
  if (br) return sum === b[br] ? '' : `${BR_NAMES[br]}譜面の指定です（判定の合計${sum}が${BR_NAMES[br]}譜面の${b[br]}と一致しません）`;
  const k = brDetect(s, sum);
  return k === 'out' ? `判定の合計${sum}がノーツ数の範囲（${notesText(s)}）外です` : '';
}
/** 削除曲（曲単位。g は groupSongs の曲） */
const rmCls = g => g && g.removed ? ' rmsong' : '';
const rmTag = g => g && g.removed ? `<span class="rmtag" title="アーケードから削除された曲">削除曲${g.removedDate ? ' ' + fmtYmd(g.removedDate) : ''}</span>` : '';
const lvShort = s => `★${s.level}` + (s.subLevel ? ' ' + subShort(s) : '');
const songName = s => s ? `${s.title}［${cname(s)}］` : '楽曲未選択';
const genreColor = g => GENRE_COLORS[String(g || '').replace(/[™\s]/g, '')] || null;
const gcStyle = g => { const c = genreColor(g); return c ? ` style="--gc:${c}"` : ''; };
const genreTag = g => genreColor(g) ? `<span class="gtag"${gcStyle(g)}>${esc(g)}</span>` : `<span class="gtag none">${esc(g || 'ジャンル未設定')}</span>`;
const genreList = () => `<datalist id="genres">${GENRES.map(g => `<option value="${esc(g)}">`).join('')}</datalist>`;
const songMeta = g => (g.composer ? `<span class="meta">${esc(g.composer)}</span>` : '') + (g.addedDate ? `<span class="meta">${fmtYmd(g.addedDate)} 追加</span>` : '');
/**
 * 曲名の表示ブロック
 *   曲名（大）
 *   作曲者（小）
 *   ジャンル（小）　追加日（小）
 */
/** 段位名で検索したときの「どの段位の何曲目か」 */
const danHitHtml = g => g._dan && g._dan.length ? `<div class="sdan">${g._dan.map(x => `<span>🏯 ${esc(x)}</span>`).join('')}</div>` : '';
/** showRd：読みを常に表示する（楽曲の詳細）。一覧では、検索語が読みと一致したときだけ表示する */
function songHead(g, extra, showRd) {
  return `<div class="shead${rmCls(g)}">${g.reading && (showRd || g._rd) ? `<div class="srd">${esc(g.reading)}</div>` : ''}<div class="st">${esc(g.title)}</div>${danHitHtml(g)}
    ${g.composer ? `<div class="ss">${esc(g.composer)}</div>` : ''}
    <div class="ss">${genreTag(g.genre)}${rmTag(g)}${g.addedDate ? `<span class="meta">${fmtYmd(g.addedDate)} 追加</span>` : ''}${extra || ''}</div></div>`;
}
/** コースの記号（今後、難易度モチーフの画像に差し替える場所。.cicon.cc-○○ に背景画像を指定すれば置き換わる） */
const cicon = c => `<i class="cicon cc-${c}" aria-hidden="true">${COURSE_DOT[c]}</i>`;

/* ----- 王冠（クリア判定） -----
   不可が10%未満：クリア（目安・薄い銀）／不可0：フルコンボ（金）／可も0：全良（虹）
   分母は最大コンボ数（未登録なら良＋可＋不可） */
const CROWN_RANK = { none: 0, clear: 1, fc: 2, ap: 3 };
const CROWN_LABEL = { none: '未クリア', clear: 'クリア（目安）', fc: 'フルコンボ', ap: '全良' };
function crownOf(r, chart) {
  // 譜面分岐のある譜面は、通った譜面でノーツ数が変わるので、そのプレイの判定の合計を使う
  const total = (!brOf(chart) && chart && chart.maxCombo) || (r.good + r.ok + r.bad);
  if (!total || r.good + r.ok + r.bad === 0) return 'none';
  if (r.bad === 0 && r.ok === 0) return 'ap';
  if (r.bad === 0) return 'fc';
  return r.bad / total < 0.1 ? 'clear' : 'none';
}
/** 王冠の表示。中の文字（◇／◆）は画像を読み込めなかったときだけ表示される */
const CROWN_TEXT = { none: '◇', clear: '◆', fc: '◆', ap: '◆' };
const crownHtml = c => `<i class="crown cr-${c}" title="${CROWN_LABEL[c]}" aria-label="${CROWN_LABEL[c]}"><span class="crt">${CROWN_TEXT[c]}</span></i>`;

/* ----- 画像を読み込めないときの代わりの表示 -----
   難易度：コース色の四角＋「鬼」などの文字／王冠：◇・◆（銀・金・虹）の文字
   画像ごとに読み込みを確かめ、失敗したものだけ <html> に印（noimg-cc-oni／noimg-cr-fc など）を付けて切り替える */
(function checkIconImages() {
  const root = document.documentElement;
  const test = (src, cls) => { const im = new Image(); im.onerror = () => root.classList.add(cls); im.src = src; };
  COURSE_ORDER.forEach(c => test(`img/course-${c}.svg`, `noimg-cc-${c}`));
  ['none', 'clear', 'fc', 'ap'].forEach(k => test(`img/crown-${k}.svg`, `noimg-cr-${k}`));
})();

/** 曲名でまとめた一覧（曲名順、各曲の譜面はコース順）。曲単位の情報（ジャンル・作曲者・追加日）は最初に見つかった値 */
function groupSongs(songs) {
  const m = new Map();
  for (const s of songs.filter(s => !s.deleted).sort(songSort)) {
    if (!m.has(s.title)) m.set(s.title, { title: s.title, genre: '', composer: '', addedDate: '', removed: false, removedDate: '', reading: '', charts: [] });
    const g = m.get(s.title); g.charts.push(s);
    if (!g.reading && s.reading) g.reading = s.reading;
    if (s.removed) { g.removed = true; if (!g.removedDate && s.removedDate) g.removedDate = s.removedDate; }
    if (!g.genre && s.genre) g.genre = s.genre;
    if (!g.composer && s.composer) g.composer = s.composer;
    if (!g.addedDate && s.addedDate) g.addedDate = s.addedDate;
  }
  return m;
}
/* ----- 並べ替え・絞り込み ----- */
const SORTS = { title: '曲名順', added: '追加日が新しい順', addedOld: '追加日が古い順', composer: '作曲者順', genre: 'ジャンル順' };
/** 検索語に一致するか：曲名・ジャンル・作曲者は部分一致、読みは先頭からの一致（tk は searchKey 済み） */
function songMatch(g, tk, extra) {
  if (!tk) return true;
  return searchKey(g.title + ' ' + (g.genre || '') + ' ' + (g.composer || '') + (extra ? ' ' + extra : '')).includes(tk) || readingMatch(g.reading, tk);
}
/** 読みの一致：先頭から。空白（半角・全角）・_・,（、）で区切った読みは、区切りのあとの部分の先頭からでもよい
 *  例：「いんふぃにっと　りべりおん」は「いんふぃ」でも「りべ」でも一致、「べりおん」では一致しない */
function readingMatch(reading, tk) {
  if (!reading || !tk) return false;
  const r = String(reading);
  return searchKey(r).startsWith(tk) || r.split(/[\s\u3000_,，、]+/).some(p => p && searchKey(p).startsWith(tk));
}
/**
 * 段位名での検索（「超人」などと完全に一致したとき）：その段位に登録されたことのある課題曲 [{ id, d, slot }]
 *  段位の古い順（バージョンの開始日順。外伝は開始日順）→ 1・2・3曲目の順。段位名でなければ null
 */
function danNameHits(q) {
  const name = String(q || '').trim();
  if (!name || typeof DAN_RANK_NAME === 'undefined') return null;
  const rk = Object.keys(DAN_RANK_NAME).find(r => DAN_RANK_NAME[r] === name);
  if (rk == null) return null;
  const all = (typeof db !== 'undefined' && db && db.dans) || (typeof D !== 'undefined' && D && D.dans) || [];
  const ds = all.filter(d => !d.deleted && Number(d.rank) === Number(rk));
  const vers = danSortVersions([...new Set(ds.filter(d => !isGaiden(d)).map(d => d.version))]).reverse();   // 古い順
  ds.sort((a, b) => isGaiden(a) || isGaiden(b) ? (a.start || '').localeCompare(b.start || '') || a.title.localeCompare(b.title, 'ja')
    : vers.indexOf(a.version) - vers.indexOf(b.version));
  const out = [];
  ds.forEach(d => (d.chartIds || []).forEach((id, i) => { if (id) out.push({ id, d, slot: i }); }));
  return out;
}
function filterSortGroups(gm, q, genre, sort) {
  const t = String(q || '').trim().toLowerCase();
  const gkey = g => String(g || '').replace(/[™\s]/g, '');
  const genreOk = g => !genre ? true : genre === '__other' ? !genreColor(g.genre) : gkey(g.genre) === gkey(genre);
  // 段位名と完全に一致：その段位の課題曲を、段位の古い順・1→2→3曲目の順に（並べ替えの指定より優先）
  const dh = danNameHits(q);
  if (dh) {
    const byChart = new Map(); gm.forEach(g => g.charts.forEach(c => byChart.set(c.id, g)));
    const out = new Map();
    dh.forEach(h => { const g = byChart.get(h.id), c = getSong(h.id); if (!g || !genreOk(g)) return;
      if (!out.has(g.title)) out.set(g.title, Object.assign({}, g, { _dan: [] }));
      out.get(g.title)._dan.push(`${danFullName(h.d)} ${h.slot + 1}曲目${c ? '（' + cshort(c) + '）' : ''}`); });
    return [...out.values()];
  }
  const tk = searchKey(t);
  // 読みで一致した曲だけ、一覧に読みを表示する（_rd）
  let gs = [...gm.values()].filter(g => songMatch(g, tk)).map(g => tk && readingMatch(g.reading, tk) ? Object.assign({}, g, { _rd: true }) : g);
  if (genre === '__other') gs = gs.filter(g => !genreColor(g.genre));
  else if (genre) gs = gs.filter(g => gkey(g.genre) === gkey(genre));
  // 曲名順：読みがあれば読みで並べる（漢字の曲名も五十音順に近くなる）
  const byTitle = (a, b) => (a.reading || a.title).localeCompare(b.reading || b.title, 'ja') || a.title.localeCompare(b.title, 'ja');
  // 空欄は常に末尾
  const blankLast = (va, vb, cmp) => !va && !vb ? 0 : !va ? 1 : !vb ? -1 : cmp(va, vb);
  const gIdx = g => { const i = GENRES.findIndex(x => gkey(x) === gkey(g)); return i < 0 ? 99 : i; };
  if (sort === 'added') gs.sort((a, b) => blankLast(a.addedDate, b.addedDate, (x, y) => y.localeCompare(x)) || byTitle(a, b));
  else if (sort === 'addedOld') gs.sort((a, b) => blankLast(a.addedDate, b.addedDate, (x, y) => x.localeCompare(y)) || byTitle(a, b));
  else if (sort === 'composer') gs.sort((a, b) => blankLast(a.composer, b.composer, (x, y) => x.localeCompare(y, 'ja')) || byTitle(a, b));
  else if (sort === 'genre') gs.sort((a, b) => gIdx(a.genre) - gIdx(b.genre) || byTitle(a, b));
  else gs.sort(byTitle);
  return gs;
}
/** 検索欄＋ジャンル絞り込み＋並べ替え。o は { songQ, songGenre, songSort } を持つ状態オブジェクト */
function sortBar(o, extra) {
  return `<input id="sq" type="search" placeholder="曲名・読み・ジャンル・作曲者・段位名（例：超人）で検索" value="${esc(o.songQ)}" autocomplete="off">
  <div class="grid2" style="margin-top:8px">
    <select id="sGenreF"><option value="">すべてのジャンル</option>${GENRES.map(g => `<option value="${esc(g)}"${o.songGenre === g ? ' selected' : ''}>${esc(g)}</option>`).join('')}<option value="__other"${o.songGenre === '__other' ? ' selected' : ''}>その他・未設定</option></select>
    <select id="sSort">${Object.entries({ ...SORTS, ...(extra || {}) }).map(([k, v]) => `<option value="${k}"${o.songSort === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
  </div>`;
}
function bindSortBar(o, cb) {
  $('#sq').oninput = e => { o.songQ = e.target.value; cb(); };
  $('#sGenreF').onchange = e => { o.songGenre = e.target.value; cb(); };
  $('#sSort').onchange = e => { o.songSort = e.target.value; cb(); };
}

/**
 * 難易度ボタン列
 *  pick：入力用。裏が無い曲は4個、未登録は押せない（sel は選択中ID か Set）
 *  list：一覧用の簡略表示。常に5枠、★のみ（★10は2行目に細分）、未登録は「＋」
 */
function courseButtons(g, sel, mode, opts) {
  opts = opts || {};
  // 同じコースの譜面が重複しているときは、選択中→大会対象→先に登録された方を表示する
  const has = new Map();
  g.charts.forEach(c => {
    const o = has.get(c.course);
    const pri = x => (sel instanceof Set ? sel.has(x.id) : x.id === sel) ? 2 : opts.eventIds && opts.eventIds.has(x.id) ? 1 : 0;
    if (!o || pri(c) > pri(o)) has.set(c.course, c);
  });
  const courses = (mode === 'list' || has.has('ura')) ? COURSE_ORDER : COURSE_ORDER.slice(0, 4);
  const isOn = id => sel instanceof Set ? sel.has(id) : id === sel;
  const evMark = s => opts.eventIds && opts.eventIds.has(s.id) ? evBadge() : '';
  return `<div class="courses${mode === 'list' ? ' compact' : ''}" style="--n:${courses.length}">` + courses.map(c => {
    const s = has.get(c);
    if (mode === 'list') {
      if (!s) return `<button type="button" class="cbtn add cc-${c}" data-add="${c}" title="${COURSES[c]}を追加"><b>＋</b></button>`;
      return `<button type="button" class="cbtn cc-${c}${opts.hit && opts.hit.has(s.id) ? ' hit' : ''}" data-id="${esc(s.id)}" title="${esc(cname(s))}${brOf(s) ? '・譜面分岐あり' : brForced(s) ? '・強制分岐（' + brPathText(s) + '）' : ''}">${evMark(s)}${brMark(s)}<b>★${s.level}</b>${s.level === 10 && s.subLevel ? `<small>${esc(subLabel(s))}</small>` : ''}</button>`;
    }
    if (!s) return `<button type="button" class="cbtn cc-${c}" disabled><span>${COURSE_SHORT[c]}</span><small>未登録</small><small>&nbsp;</small></button>`;
    return `<button type="button" class="cbtn cc-${c}${isOn(s.id) ? ' on' : ''}" data-id="${esc(s.id)}">${evMark(s)}${brMark(s)}
      <span>${esc(cshort(s))}</span><small>${esc(lvShort(s))}</small><small>${s.maxCombo ?? '---'}コンボ</small></button>`;
  }).join('') + `</div>`;
}
const dots = g => `<span class="dots">${g.charts.map(c => cicon(c.course)).join('')}</span>`;
/**
 * 詳細ページの「攻略」「▶」「編集」ボタン
 *  攻略あり＋動画あり：両方表示／攻略あり＋動画なし：▶を薄く／攻略なし：攻略・▶とも非表示（場所は確保して位置をそろえる）
 *  編集：常に表示し、権限がなければ薄く
 */
function linkButtons(c, canEdit) {
  const wiki = isHttps(c.wikiUrl), vid = isHttps(c.videoUrl);
  return `<div class="lbtns">
    ${wiki ? `<a class="btn sub small" href="${esc(c.wikiUrl)}" target="_blank" rel="noopener">攻略</a>` : `<span class="btn sub small invis" aria-hidden="true">攻略</span>`}
    ${wiki && vid ? `<a class="btn sub small vbtn" href="${esc(c.videoUrl)}" target="_blank" rel="noopener" aria-label="プレイ動画">▶</a>`
      : `<span class="btn sub small vbtn ${wiki ? 'faded' : 'invis'}" aria-hidden="true">▶</span>`}
    <button type="button" class="btn sub small${canEdit ? '' : ' faded'}" data-edit="${esc(c.id)}">編集</button></div>`;
}

/* ----- 大会 ----- */
const eventActive = (e, now) => { now = now || Date.now(); return !e.deleted && ts(e.start) <= now && now <= ts(e.end); };
const eventCloseAt = e => ts(e.end) + CLOSE_HOURS * HOUR_MS;
/** 開催前 → 開催中 → 受付中（終了後18時間：期間内にプレイした記録の登録・写真追加のみ） → 確定 */
function eventState(e) {
  const now = Date.now();
  if (e.deleted) return '削除済み';
  if (now < ts(e.start)) return '開催前';
  if (now <= ts(e.end)) return '開催中';
  if (now <= eventCloseAt(e) && !e.finalizedAt) return '受付中';
  return '確定';
}
const eventOpen = e => ['開催中', '受付中'].includes(eventState(e));
/** 終了日までの日数（暦日の差。終了日当日は0） */
function daysLeft(e) {
  const n = new Date(), d = new Date(e.end);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
}
function eventBadges(e) {
  const s = eventState(e);
  let h = `<span class="badge ${s === '開催中' ? 'b-ok' : s === '受付中' ? 'b-warn' : 'b-mute'}">${s === '受付中' ? 'リザルト受付中' : s}</span>`;
  if (s === '開催中') { const d = daysLeft(e); if (d <= 14) h += `<span class="badge b-warn">あと${d}日</span>`; }
  if (s === '受付中') h += `<span class="badge b-warn">締切まで${Math.max(1, Math.ceil((eventCloseAt(e) - Date.now()) / HOUR_MS))}時間</span>`;
  return h;
}
const isMulti = e => e.multiCourse !== false;
/** その曲で一番難しいコース（基準コースの初期値） */
const hardestCourse = g => [...COURSE_ORDER].reverse().find(c => g.charts.some(x => x.course === c)) || 'oni';
/** ハンデの初期値：基準コースとのコース数差×(-30,000)、連打1打＝100−10×差。ハンデなしは0点・100点 */
function defaultHc(base, c) { const d = courseIdx(base) - courseIdx(c); return d < 0 ? null : -30000 * d; }
function defaultRoll(base, c) { const d = courseIdx(base) - courseIdx(c); return d < 0 ? null : 100 - 10 * d; }
/** 曲単位大会の各曲を、今の楽曲データに当てはめる（基準コースまでの譜面が対象） */
function resolveEventSongs(e, songs) {
  const gm = groupSongs(songs), byId = new Map(songs.map(s => [s.id, s]));
  return (e.songCfg || []).map(cfg => {
    const anchor = (cfg.ids || []).map(id => byId.get(id)).find(Boolean);
    const g = anchor ? gm.get(anchor.title) : null;
    if (!g) return null;
    const bi = courseIdx(cfg.base);
    const charts = g.charts.filter(c => courseIdx(c.course) <= bi);
    const above = g.charts.filter(c => courseIdx(c.course) > bi);
    // 同じ曲名の削除済み・重複の譜面に付いた記録も、その曲の記録として数える
    const same = songs.filter(c => normTitle(c.title) === normTitle(g.title));
    const ids = new Set(same.filter(c => courseIdx(c.course) <= bi).map(c => c.id));
    return { cfg, group: g, charts, ids, allIds: new Set(same.map(c => c.id)), above };
  }).filter(Boolean);
}
/** 譜面の同一性（曲名の前後の空白は無視）。同じ曲名・コースなら別IDでも同じ譜面として扱う */
const normTitle = t => String(t == null ? '' : t).trim();
const chartKey = s => normTitle(s.title) + '\u0000' + s.course;
/** 譜面単位の大会：指定譜面と同じ曲名・コースの譜面ID（重複登録・削除済みを含む） */
function sameChartIds(id, songs) {
  const s = songs.find(x => x.id === id), set = new Set([id]);
  if (s) { const k = chartKey(s); songs.forEach(x => { if (chartKey(x) === k) set.add(x.id); }); }
  return set;
}
function hcFor(cfg, c) { if (!cfg.hcOn) return 0; const v = cfg.hc && cfg.hc[c]; return v == null ? (defaultHc(cfg.base, c) || 0) : v; }
function rollFor(cfg, c) { if (!cfg.hcOn) return 100; const v = cfg.roll && cfg.roll[c]; return v == null ? (defaultRoll(cfg.base, c) ?? 100) : v; }
/** 補正後スコア＝素点−100×連打＋連打単価×連打＋コースハンデ（0点未満は0点） */
function adjScore(r, course, cfg) {
  if (r.score == null) return null;
  if (!cfg) return r.score;
  return Math.max(0, r.score - 100 * r.roll + rollFor(cfg, course) * r.roll + hcFor(cfg, course));
}
/** 大会の対象譜面ID */
function eventChartIds(e, songs) {
  if (isMulti(e)) { const s = new Set(); (e.chartIds || []).forEach(id => sameChartIds(id, songs).forEach(i => s.add(i))); return s; }
  const s = new Set(); resolveEventSongs(e, songs).forEach(x => x.ids.forEach(i => s.add(i))); return s;
}

/* ----- 通信 ----- */
/** GASウェブアプリへ送る。Content-Typeを付けない（text/plain扱い）ことで事前確認通信を避ける */
/** 管理者の書き込み操作（保存・却下・削除など）。通信中は画面を覆って、二重に押されるのを防ぐ */
const isBlockingAction = a => /^admin/.test(a) && !/^admin(GetAll|GetPhoto|Backups)$/.test(a);
const busy = {
  n: 0,
  on() {
    if (this.n++ > 0 || typeof document === 'undefined') return;
    let el = document.getElementById('busy');
    if (!el) { el = document.createElement('div'); el.id = 'busy'; el.innerHTML = '<div>保存中…</div>'; document.body.appendChild(el); }
    el.classList.add('show');
  },
  off() { if (--this.n > 0) return; this.n = 0; const el = document.getElementById('busy'); if (el) el.classList.remove('show'); }
};
async function api(action, payload, timeoutMs) {
  if (!isBlockingAction(action)) return apiCall(action, payload, timeoutMs);
  busy.on(); // ボタンを押した直後（通信の前）に覆うので、続けて押しても届かない
  try { return await apiCall(action, payload, timeoutMs); } finally { busy.off(); }
}
async function apiCall(action, payload, timeoutMs) {
  if (!API_URL) { const e = new Error('サーバーURLが未設定です（config.js）'); e.code = 'noapi'; throw e; }
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs || 30000) : null;
  let res;
  try { res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(Object.assign({ action }, payload || {})), signal: ctl && ctl.signal }); }
  catch (e) { const er = new Error('サーバーに接続できませんでした'); er.code = 'network'; throw er; }
  finally { if (timer) clearTimeout(timer); }
  if (!res.ok) { const e = new Error('サーバーエラー（HTTP ' + res.status + '）'); e.code = 'http'; throw e; }
  let j;
  try { j = await res.json(); } catch (e) { const er = new Error('サーバーの応答を読めませんでした'); er.code = 'parse'; throw er; }
  if (!j.ok) { const e = new Error(j.error || 'エラー'); e.code = j.code || 'error'; throw e; }
  return j;
}

/* ----- 共通UI ----- */
function toast(m, ms) { const t = $('#toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms || 1800); }
async function copyText(text) {
  let ok = false;
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; } } catch (e) {}
  if (!ok) {
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0, text.length);
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
  }
  if (ok) toast('コピーしました'); else showText('長押しで全選択してコピーしてください', text);
  return ok;
}
/** 検索用に文字をそろえる：全角/半角・大文字/小文字・カタカナ/ひらがな・空白や「・」などの記号の違いを無視する */
function searchKey(s) {
  return String(s || '').normalize('NFKC').toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・･\-‐－―ー〜~!！?？。、.,:：;；'"’”「」『』()（）［］\[\]【】☆★♪♡♥]/g, '');
}
function showModal(html, wide) {
  const m = document.createElement('div'); m.className = 'modal' + (wide ? ' wide' : '');
  m.innerHTML = `<div class="card">${html}<button class="btn sub" data-close>閉じる</button></div>`;
  m.querySelector('[data-close]').onclick = () => m.remove();
  m.onclick = e => { if (e.target === m) m.remove(); };
  document.body.appendChild(m);
  return m;
}
function showText(title, text) {
  const m = showModal(`<h2>${esc(title)}</h2><textarea readonly style="min-height:220px">${esc(text)}</textarea>`);
  const ta = m.querySelector('textarea'); ta.focus(); ta.select();
}
function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: type || 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

/* ===================== 複数コースをまとめて入力するタブ（楽曲の追加） =====================
   楽曲一覧と同じコースボタンをタブとして並べ、コースごとに★・細分・最大コンボ・初項（管理者はリンクも）を入れる。
   ★を選んだコースだけを登録する。登録済みのコースは「登録済み」として表示だけする。
   st = { tab, data: { course: { level, tier, tag, maxCombo, shoko, wikiUrl, videoUrl } }, existing: { course: 譜面 }, links } */
function mcNew(existingCharts, firstCourse, opts) {
  const st = { tab: null, data: {}, existing: {}, links: !!(opts && opts.links) };
  mcSetExisting(st, existingCharts);
  st.tab = firstCourse && !st.existing[firstCourse] ? firstCourse : (COURSE_ORDER.find(c => c === 'oni' && !st.existing[c]) || COURSE_ORDER.find(c => !st.existing[c]) || 'oni');
  return st;
}
function mcSetExisting(st, charts) {
  st.existing = {};
  (charts || []).forEach(c => { if (!c.deleted) st.existing[c.course] = c; });
}
const mcFilled = d => !!(d && d.level);
function mcTabLabel(st, c) {
  const ex = st.existing[c], d = st.data[c];
  if (ex) return "登録済";
  if (mcFilled(d)) return `★${d.level}${+d.level === 10 && d.tier ? ' ' + d.tier : ''}${d.br && d.br._on ? ' 分岐' : ''}`;
  return '未入力';
}
function mcTabsHtml(st) {
  return `<div class="courses mctabs" style="--n:5" role="tablist">${COURSE_ORDER.map(c => {
    const ex = st.existing[c], on = mcFilled(st.data[c]);
    return `<button type="button" role="tab" aria-selected="${st.tab === c}" class="cbtn mct cc-${c}${st.tab === c ? ' sel' : ''}${ex ? ' done' : on ? ' filled' : ''}" data-mct="${c}">
      <i class="cicon cc-${c}${ex || on ? '' : ' gray'}" aria-hidden="true">${COURSE_DOT[c]}</i><span>${COURSE_SHORT[c]}</span><small>${esc(mcTabLabel(st, c))}</small></button>`;
  }).join('')}</div>`;
}
function mcPanelHtml(st) {
  const c = st.tab, ex = st.existing[c], d = st.data[c] || {};
  if (ex) return `<div class="mcpanel"><div class="muted">${esc(COURSES[c])}は登録済みです（★${ex.level}・${ex.maxCombo ?? '---'}コンボ${ex.shoko ? '・初項' + ex.shoko : ''}）。<br>変更は、楽曲の詳細（またはその難易度のボタン）から行ってください。</div></div>`;
  const lv = d.level ? +d.level : 0, tag = d.tag || 'jiriki';
  return `<div class="mcpanel">
    <label>${esc(COURSES[c])}の難易度</label><select id="mcLevel"><option value="">― 登録しない</option>${[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(n => `<option value="${n}"${n === lv ? ' selected' : ''}>★${n}</option>`).join('')}</select>
    <div id="mcFields"${lv ? '' : ' class="hidden"'}>
      <div id="mcSub"${lv === 10 ? '' : ' class="hidden"'}>
        <label>★10 細分（全良難易度表）</label>
        <select id="mcTier"><option value="">未分類</option>${TIERS.map(t => `<option value="${t}"${t === d.tier ? ' selected' : ''}>${t}</option>`).join('')}</select>
        <div id="mcTag" class="seg${lv === 10 && TAGGED.has(d.tier) ? '' : ' hidden'}">
          <label><input type="radio" name="mcTag" value="jiriki"${tag !== 'kojinsa' ? ' checked' : ''}> 地力</label>
          <label><input type="radio" name="mcTag" value="kojinsa"${tag === 'kojinsa' ? ' checked' : ''}> 個人差</label></div>
      </div>
      <div class="grid2">
        <div><label>最大コンボ数</label><input id="mcCombo" type="number" inputmode="numeric" min="0" value="${esc(d.maxCombo ?? '')}"></div>
        <div><label>初項（良1回の点）</label><input id="mcShoko" type="number" inputmode="numeric" min="0" value="${esc(d.shoko ?? '')}" placeholder="不明なら空欄"></div>
      </div>
      ${brEditorHtml({ branch: d.br })}
      ${rankFieldsHtml(d.rk, 'mc')}
      ${st.links ? urlField('mcWiki', '攻略wikiのURL（任意・https://〜）', d.wikiUrl) + urlField('mcVideo', 'プレイ動画のURL（任意・https://〜）', d.videoUrl) : ''}
    </div>
    ${lv ? `<div class="mcbtns"><button type="button" class="btn sub small" id="mcClear">${esc(COURSES[c])}の入力を消す</button></div>` : '<div class="muted" style="margin-top:6px">★を選ぶと、このコースも一緒に登録します。</div>'}
  </div>`;
}
/* ----- URL欄（管理者画面）：「貼り付け」と「開いて確認」のボタン付き ----- */
function urlField(id, label, value, placeholder) {
  return `<label for="${id}">${esc(label)}</label><div class="urlf">
    <input id="${id}" type="url" inputmode="url" value="${esc(value || '')}" autocomplete="off" placeholder="${esc(placeholder || 'https://')}">
    <button type="button" class="btn sub small" data-paste="${id}" title="コピーしたURLを貼り付け">📋 貼り付け</button>
    <button type="button" class="btn sub small" data-openurl="${id}" title="新しいタブで開いて確認" aria-label="開いて確認">↗</button></div>`;
}
/** 貼り付けた文からURLだけを取り出す（共有した文に曲名などが付いていても、最初の http(s):// 〜 を使う） */
function pickUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s"'<>（）「」、。]+/);
  return m ? m[0].replace(/[)\]}.,!?！？]+$/, '') : String(text || '').trim();
}
function bindUrlFields(root) {
  (root || document).querySelectorAll('[data-paste]').forEach(b => b.onclick = async () => {
    const el = document.getElementById(b.dataset.paste); if (!el) return;
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch (e) { text = ''; }
    if (!text) { el.focus(); toast('この端末ではボタンから貼り付けできません。欄を長押し（右クリック）して貼り付けてください', 3500); return; }
    const url = pickUrl(text);
    if (!/^https:\/\//.test(url)) { toast(/^http:\/\//.test(url) ? 'http:// のURLは使えません（https:// のものを使ってください）' : 'コピーした内容にURLが見つかりませんでした', 3000); return; }
    el.value = url; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    toast('貼り付けました');
  });
  (root || document).querySelectorAll('[data-openurl]').forEach(b => b.onclick = () => {
    const el = document.getElementById(b.dataset.openurl), url = el ? pickUrl(el.value) : '';
    if (!isHttps(url)) { toast('https:// で始まるURLを入力してください', 2500); return; }
    window.open(url, '_blank', 'noopener');
  });
  // 手で貼り付けた場合も、URL以外の文字が混ざっていたら取り除く
  (root || document).querySelectorAll('.urlf input').forEach(el => el.addEventListener('paste', () => setTimeout(() => {
    const u = pickUrl(el.value); if (u !== el.value && /^https?:\/\//.test(u)) { el.value = u; el.dispatchEvent(new Event('input', { bubbles: true })); }
  }, 0)));
}
const mcHtml = st => `<div class="mcwrap">${mcTabsHtml(st)}${mcPanelHtml(st)}</div>`;
/** box（mcHtmlを入れた要素）にイベントを付ける。入力のたびに st に控えるので、タブを切り替えても消えない */
function mcBind(st, box, onChange) {
  const redraw = () => { box.innerHTML = mcHtml(st); mcBind(st, box, onChange); if (onChange) onChange(); };
  const tabsOnly = () => { box.querySelector('.mctabs').outerHTML = mcTabsHtml(st); box.querySelectorAll('[data-mct]').forEach(bindTab); if (onChange) onChange(); };
  const bindTab = b => b.onclick = () => { st.tab = b.dataset.mct; redraw(); };
  box.querySelectorAll('[data-mct]').forEach(bindTab);
  const c = st.tab; if (st.existing[c]) return;
  const d = () => (st.data[c] = st.data[c] || {});
  const q = s => box.querySelector(s);
  q('#mcLevel').onchange = e => { d().level = e.target.value; if (!d().level) delete st.data[c]; redraw(); };
  if (q('#mcClear')) q('#mcClear').onclick = () => { delete st.data[c]; redraw(); };
  if (q('#mcTier')) q('#mcTier').onchange = e => { d().tier = e.target.value; q('#mcTag').classList.toggle('hidden', !TAGGED.has(d().tier)); tabsOnly(); };
  box.querySelectorAll('input[name=mcTag]').forEach(r => r.onchange = () => { d().tag = r.value; });
  [['#mcCombo', 'maxCombo'], ['#mcShoko', 'shoko'], ['#mcWiki', 'wikiUrl'], ['#mcVideo', 'videoUrl']].forEach(([sel, k]) => { const el = q(sel); if (el) el.oninput = () => { d()[k] = el.value; }; });
  if (st.links) bindUrlFields(box);
  ['mcKiwami', 'mcBalloon', 'mcRoll'].forEach(id => { const el = q('#' + id); if (el) el.oninput = () => { d().rk = rankFieldsRead('mc'); }; });
  // 分岐の入力：タブの表示は文字だけ書き換える（タブを作り直すと、入力欄から離れた瞬間のタブのクリックが消えるため）
  if (q('#brOn')) brEditorBind('mcLevel', 'mcCombo', raw => { if (!st.data[c] && !raw._on) return; d().br = raw; d().maxCombo = q('#mcCombo').value;
    const sm = box.querySelector(`[data-mct="${c}"] small`); if (sm) sm.textContent = mcTabLabel(st, c); });
}
/** 登録するコースの一覧と、確認が必要な点 */
function mcCollect(st) {
  const list = [], warn = [], errs = [];
  COURSE_ORDER.forEach(c => {
    const d = st.data[c];
    if (st.existing[c] || !mcFilled(d)) return;
    const level = +d.level, tier = level === 10 ? (d.tier || '') : '';
    const subLevel = tier ? { tier, tag: tier === 'SS' ? null : tier === 'F' ? 'jiriki' : (d.tag || 'jiriki') } : null;
    let maxCombo = nn(d.maxCombo), branch = null;
    const shoko = nn(d.shoko);
    if (d.br && d.br._on && d.br.type === 'f') {   // 強制分岐：ノーツ数は最大コンボ数のまま
      if ((d.br.path || []).length < 2) errs.push(`${COURSES[c]}：強制分岐の場合は、通る譜面を順に2つ以上選んでください。`);
      else branch = { type: 'f', path: d.br.path.slice(0, 8) };
    } else if (d.br && d.br._on) {   // 譜面分岐（追加の時点から設定できる）
      const b = d.br, o = { type: b.type === 'b' ? 'b' : 'a' };
      if (o.type === 'a' && b.split) o.split = true;
      BR_KEYS.forEach(k => { const v = Math.round(Number(b[k])); o[k] = isFinite(v) && v > 0 ? v : null; });
      if (BR_KEYS.filter(k => o[k]).length < 2) errs.push(`${COURSES[c]}：譜面分岐ありの場合は、2つ以上の譜面のコンボ数を入れてください。`);
      else {
        if (o.split && level === 10) { const sub = {}; BR_KEYS.forEach(k => { const x = b.sub && b.sub[k]; if (o[k] && x && x.tier) sub[k] = { tier: x.tier, tag: x.tier === 'SS' ? null : x.tier === 'F' ? 'jiriki' : (x.tag || 'jiriki') }; });
          if (Object.keys(sub).length) o.sub = sub; }
        branch = o; maxCombo = Math.max(...BR_KEYS.map(k => o[k] || 0));
      }
    }
    const wikiUrl = String(d.wikiUrl || '').trim(), videoUrl = String(d.videoUrl || '').trim();
    if ((wikiUrl && !isHttps(wikiUrl)) || (videoUrl && !isHttps(videoUrl))) errs.push(`${COURSES[c]}：URLは https:// で始まるものを入力してください。`);
    if (shoko != null && shoko % 10 !== 0) warn.push(`${COURSES[c]}の初項（${shoko}）が10点単位ではありません。`);
    const rk = d.rk || {};
    list.push({ course: c, kiwami: rk.kiwami || null, balloon: rk.balloon ?? null, rollSec: rk.rollSec ?? null, level, subLevel: subLevel || (branch && branch.sub && branch.sub[['m', 'e', 'n'].find(k => branch.sub[k])]) || null, maxCombo, shoko, wikiUrl, videoUrl, branch });
  });
  return { list, warn, errs };
}
const mcSummary = list => list.map(x => `${COURSES[x.course]} ★${x.level}`).join('・');

/* ----- 課題曲を検索して選ぶ ----- */
const pickSt = { q: '', course: '', lv: '' };
/** songs：選べる譜面の一覧、opts.empty：見つからないときの案内 */
function pickChart(curId, onPick, songs, opts) {
  opts = opts || {};
  const m = showModal(`<h2>${esc(opts.title || '課題曲を選ぶ')}</h2>
    <input id="pkq" type="search" placeholder="曲名・作曲者・ジャンル（ひらがな・カタカナ・全角半角は区別しません）" value="${esc(pickSt.q)}" autocomplete="off">
    <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap" id="pkc">
      ${[['', 'すべて'], ...Object.entries(COURSES)].map(([k, l]) => `<button type="button" class="btn small${pickSt.course === k ? '' : ' sub'}" data-pkc="${k}">${k ? cicon(k) + ' ' : ''}${esc(l)}</button>`).join('')}
      <select id="pklv" style="width:auto;margin-left:auto"><option value="">★すべて</option>${[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(n => `<option value="${n}"${String(pickSt.lv) === String(n) ? ' selected' : ''}>★${n}</option>`).join('')}</select>
    </div>
    <div id="pkres" class="pklist"></div>`, true);
  const st = document.createElement('style');
  st.textContent = '.pklist{margin-top:10px;max-height:min(60vh,520px);overflow:auto;border:1px solid var(--line);border-radius:10px}' +
    '.pkitem{display:flex;align-items:center;gap:8px;width:100%;font:inherit;text-align:left;background:var(--card);color:var(--text);border:0;border-top:1px solid var(--line);padding:9px 10px;cursor:pointer}' +
    '.pkitem:first-child{border-top:0}.pkitem:hover,.pkitem:focus{background:var(--soft)}.pkitem.cur{background:var(--soft);font-weight:700}' +
    '.pkitem .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pkitem .meta{font-size:12px;color:var(--muted);white-space:nowrap}' +
    '.pkitem mark{background:#ffe27a;color:inherit;border-radius:2px}';
  m.appendChild(st);
  const all = songs.filter(s => !s.deleted);
  const gm = groupSongs(songs);
  const show = () => {
    const qk = searchKey(pickSt.q);
    let list = all.filter(s => (!pickSt.course || s.course === pickSt.course) && (!pickSt.lv || s.level === +pickSt.lv));
    if (qk) {
      // 一致した位置が前ほど上に（曲名の先頭一致 → 曲名の途中 → 作曲者・ジャンル）
      list = list.map(s => { const tk = searchKey(s.title), i = tk.indexOf(qk), g = gm.get(s.title) || {};
        const o = i >= 0 ? i : readingMatch(g.reading, qk) || searchKey((g.composer || '') + ' ' + (s.genre || '')).includes(qk) ? 1000 : -1; return { s, o }; })
        .filter(x => x.o >= 0).sort((a, b) => a.o - b.o || songSort(a.s, b.s)).map(x => x.s);
    } else list.sort(songSort);
    const LIMIT = 80, mark = s => { if (!qk) return esc(s.title); // 曲名の一致部分を強調（そろえた文字で位置を探すので、見つからなければそのまま）
      const i = s.title.toLowerCase().indexOf(pickSt.q.trim().toLowerCase()); const q = pickSt.q.trim();
      return i >= 0 && q ? esc(s.title.slice(0, i)) + '<mark>' + esc(s.title.slice(i, i + q.length)) + '</mark>' + esc(s.title.slice(i + q.length)) : esc(s.title); };
    m.querySelector('#pkres').innerHTML = list.length
      ? list.slice(0, LIMIT).map(s => `<button type="button" class="pkitem${s.id === curId ? ' cur' : ''}${s.removed ? ' rmsong' : ''}" data-pkid="${esc(s.id)}">${cicon(s.course)}<span class="nm">${mark(s)}</span>
          <span class="meta">${esc(cname(s))}・★${s.level}・${brOf(s) ? '譜面分岐 ' + notesText(s) + 'コンボ' : s.maxCombo ? dn(s.maxCombo) + 'コンボ' : 'コンボ未登録'}${s.shoko ? '' : '・初項なし'}${s.removed ? '・削除曲' : ''}</span></button>`).join('') +
        (list.length > LIMIT ? `<div class="muted" style="padding:8px 10px">ほか ${list.length - LIMIT}譜面。曲名やコースで絞り込んでください。</div>` : '')
      : `<div class="muted" style="padding:12px">見つかりませんでした。${esc(opts.empty || '')}</div>`;
    m.querySelectorAll('[data-pkid]').forEach(b => b.onclick = () => { m.remove(); onPick(b.dataset.pkid); });
  };
  const q = m.querySelector('#pkq');
  q.oninput = () => { pickSt.q = q.value; show(); };
  q.onkeydown = e => { if (e.key === 'Enter') { const first = m.querySelector('[data-pkid]'); if (first) first.click(); } };
  m.querySelectorAll('[data-pkc]').forEach(b => b.onclick = () => {
    pickSt.course = b.dataset.pkc;
    m.querySelectorAll('[data-pkc]').forEach(x => x.classList.toggle('sub', x.dataset.pkc !== pickSt.course)); show(); });
  m.querySelector('#pklv').onchange = e => { pickSt.lv = e.target.value; show(); };
  show(); q.focus(); q.select();
}

/* ----- スコアランク用の入力欄（極スコア・風船の理論打数・黄色連打の秒数。すべて任意） ----- */
function rankFieldsHtml(s, pre) {
  pre = pre || 's'; const v = k => s && s[k] != null && s[k] !== '' ? esc(s[k]) : '';
  return `<details class="rkbox"${s && (s.kiwami || s.balloon != null || s.rollSec != null) ? ' open' : ''}><summary>スコアランク用のデータ（任意）</summary>
    <div class="muted" style="font-size:12px">極スコアがあればそれを使います。空欄なら「初項×最大コンボ数＋（風船・くすだまの理論打数＋黄色連打の秒数×17打）×100」で計算します（推定。どちらかが空欄ならランクは出しません。風船・連打がない譜面は 0）。値は Wiki の極スコア表で確認できます。</div>
    <div class="grid2"><div><label>極スコア</label><input id="${pre}Kiwami" type="number" inputmode="numeric" min="0" value="${v('kiwami')}" placeholder="例：1003700"></div>
      <div><label>風船・くすだまの理論打数</label><input id="${pre}Balloon" type="number" inputmode="numeric" min="0" value="${v('balloon')}" placeholder="なしは 0"></div>
      <div><label>黄色連打の秒数（推定）</label><input id="${pre}Roll" type="number" inputmode="decimal" min="0" step="0.01" value="${v('rollSec')}" placeholder="例：4.5（なしは 0）"></div></div></details>`;
}
function rankFieldsRead(pre) {
  pre = pre || 's';
  const n = (id, dec) => { const el = document.getElementById(pre + id); if (!el || el.value.trim() === '') return null; const x = dec ? Math.round(Number(el.value) * 100) / 100 : Math.round(Number(el.value)); return isFinite(x) && x >= 0 ? x : null; };
  return { kiwami: n('Kiwami') || null, balloon: n('Balloon'), rollSec: n('Roll', true), rollHits: null };
}

/* ----- 譜面分岐の入力欄（楽曲の「難易度を編集」画面。管理画面・プレイヤー画面で共通） ----- */
function brEditorHtml(s) {
  const b = s && s.branch, on = !!brOf(s) || !!brForced(s) || !!(b && b._on), sub = (b && b.sub) || {};
  const path = (b && Array.isArray(b.path) ? b.path : []).concat(['', '', '', '', '', '']).slice(0, 6);
  return `<div class="brbox"><label class="chk"><input type="checkbox" id="brOn"${on ? ' checked' : ''}> 譜面分岐あり（普通・玄人・達人譜面）</label>
    <div id="brBody" class="${on ? '' : 'hidden'}">
      <div class="seg brtype"><label><input type="radio" name="brType" value="a"${!b || b.type !== 'b' ? ' checked' : ''}> 分岐が少ない</label>
        <label><input type="radio" name="brType" value="b"${b && b.type === 'b' ? ' checked' : ''}> 分岐し続ける</label>
        <label><input type="radio" name="brType" value="f"${b && b.type === 'f' ? ' checked' : ''}> 強制分岐</label></div>
      <div class="brforced">
        <div class="muted" style="font-size:12px">プレイに関係なく、決まった順に譜面が変わる曲（例：万戈イム－一ノ十は 普通→達人→達人）。通る順に選んでください。ノーツ数は上の「最大コンボ数」に、実際に通る道のコンボ数を入れます。</div>
        <div class="brpath">${path.map((k, i) => `<select id="brP_${i}"><option value="">${i < 2 ? '選ぶ' : '—'}</option>${BR_KEYS.map(x => `<option value="${x}"${k === x ? ' selected' : ''}>${BR_NAMES[x]}</option>`).join('')}</select>`).join('<span>→</span>')}</div>
      </div>
      <div class="brnorm">
      <label class="chk brsplitw"><input type="checkbox" id="brSplit"${b && b.split ? ' checked' : ''}> 譜面ごとに記録を分ける（★10の細分・ベストスコア・王冠を譜面ごとに持つ）</label>
      <div class="muted" style="font-size:12px">分岐が5回未満、または★10の細分が譜面ごとにある曲は「分岐が少ない」。それぞれの譜面を最初から最後まで通したときのコンボ数を入れてください（ない譜面は空欄）。最大コンボ数は、いちばん多い譜面の数になります。</div>
      ${BR_KEYS.map(k => `<div class="brrow"><span class="brtag br-${k}">${BR_SHORT[k]}</span><b>${BR_NAMES[k]}</b>
        <input id="brN_${k}" type="number" inputmode="numeric" min="0" value="${b && b[k] ? b[k] : ''}" placeholder="なし">
        <span class="brsub"><select id="brT_${k}"><option value="">細分なし</option>${TIERS.map(t => `<option value="${t}"${sub[k] && sub[k].tier === t ? ' selected' : ''}>${t}</option>`).join('')}</select>
          <select id="brG_${k}"><option value="jiriki">地力</option><option value="kojinsa"${sub[k] && sub[k].tag === 'kojinsa' ? ' selected' : ''}>個人差</option></select></span></div>`).join('')}
    </div></div></div>`;
}
/** levelId・comboId：★と最大コンボ数の入力欄、onRaw：入力のたびに入力途中の内容を受け取る（タブを切り替えても消えないように） */
function brEditorBind(levelId, comboId, onRaw) {
  levelId = levelId || 'sLevel'; comboId = comboId || 'sCombo';
  const q = id => document.getElementById(id);
  if (!q('brOn')) return;
  const upd = () => {
    const ty = (document.querySelector('input[name="brType"]:checked') || {}).value || 'a', f = ty === 'f';
    const on = q('brOn').checked, a = ty === 'a', lv = Number((q(levelId) || {}).value);
    document.querySelector('.brbox .brforced').classList.toggle('hidden', !f);
    document.querySelector('.brbox .brnorm').classList.toggle('hidden', f);
    q('brBody').classList.toggle('hidden', !on);
    const sp = a && q('brSplit').checked;
    q('brSplit').closest('label').classList.toggle('hidden', !a);
    document.querySelectorAll('.brsub').forEach(x => x.classList.toggle('hidden', !(sp && lv === 10)));
    const c = q(comboId);
    if (c) {   // 分岐（強制以外）は、いちばん多い譜面の数を自動で入れる。手で入れていた数は控えておき、戻したときに元に戻す
      c.disabled = on && !f;
      if (on && !f) { if (c.dataset.manual == null) c.dataset.manual = c.value; const mx = Math.max(...BR_KEYS.map(k => Number(q('brN_' + k).value) || 0)); c.value = mx || ''; }
      else if (c.dataset.manual != null) { c.value = c.dataset.manual; delete c.dataset.manual; }
    }
    if (onRaw) onRaw(brEditorRaw());
  };
  document.querySelectorAll('.brbox select').forEach(el => el.addEventListener('change', upd));
  if (q(comboId)) q(comboId).addEventListener('input', upd);
  ['brOn', 'brSplit', 'brN_n', 'brN_e', 'brN_m', levelId].forEach(id => { const el = q(id); if (el) el.addEventListener('input', upd); if (el) el.addEventListener('change', upd); });
  document.querySelectorAll('input[name="brType"]').forEach(r => r.addEventListener('change', upd));
  upd();
}
/** 入力途中の内容（保存前の控え） */
function brEditorRaw() {
  const q = id => document.getElementById(id), sub = {};
  BR_KEYS.forEach(k => { if (q('brT_' + k).value) sub[k] = { tier: q('brT_' + k).value, tag: q('brG_' + k).value }; });
  const ty = (document.querySelector('input[name="brType"]:checked') || {}).value;
  return { _on: q('brOn').checked, type: ty === 'b' || ty === 'f' ? ty : 'a', split: q('brSplit').checked,
    path: [0, 1, 2, 3, 4, 5].map(i => q('brP_' + i).value).filter(Boolean),
    n: q('brN_n').value, e: q('brN_e').value, m: q('brN_m').value, sub };
}
/** 入力欄から読み取る：{ branch, err }（分岐なしは branch=null） */
function brEditorRead(level) {
  const q = id => document.getElementById(id);
  if (!q('brOn') || !q('brOn').checked) return { branch: null };
  const ty = (document.querySelector('input[name="brType"]:checked') || {}).value;
  if (ty === 'f') {
    const path = [0, 1, 2, 3, 4, 5].map(i => q('brP_' + i).value).filter(Boolean);
    return path.length >= 2 ? { branch: { type: 'f', path } } : { err: '強制分岐の場合は、通る譜面を順に2つ以上選んでください。' };
  }
  const type = ty === 'b' ? 'b' : 'a';
  const o = { type };
  if (type === 'a' && q('brSplit').checked) o.split = true;
  BR_KEYS.forEach(k => { const v = Math.round(Number(q('brN_' + k).value)); o[k] = isFinite(v) && v > 0 ? v : null; });
  if (BR_KEYS.filter(k => o[k]).length < 2) return { err: '譜面分岐ありの場合は、2つ以上の譜面のコンボ数を入れてください。' };
  if (o.split && level === 10) {
    const sub = {};
    BR_KEYS.forEach(k => { const t = q('brT_' + k).value; if (o[k] && t) sub[k] = { tier: t, tag: t === 'SS' ? null : t === 'F' ? 'jiriki' : q('brG_' + k).value }; });
    if (Object.keys(sub).length) o.sub = sub;
  }
  return { branch: o };
}
