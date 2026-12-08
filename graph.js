/* 太鼓スコア記録：グラフ（カレンダー画面の「グラフ」タブ）
 *  ① 日別自己ベスト（可＋不可）  ② 日別プレイ回数  ③ 日別平均良率  ④ 到達時点の残り（段位の未満条件）
 *  描画は自前の SVG（軽く、オフラインでも動き、配色をサイトに合わせるため）
 */
'use strict';

const grSt = { g: {}, from: null, to: null, preset: 30, unit: 'day', lv: '', bm: 'miss', tip: null, br: {} };   // br：譜面ごとに表示する分岐 { 譜面ID: 'n'|'e'|'m'|'mix' }
/** 譜面分岐のある譜面で、グラフに使う分岐（初期値は達人、なければいちばん多い譜面） */
const grBrOf = id => { const s = getSong(id); if (!brOf(s)) return null; const l = brUnique(s);
  if (!l.length) return null;   // すべての譜面のコンボ数が同じ：譜面は判別できないので、分けずに1つのグラフにする
  if (!grSt.br[id] || !(l.includes(grSt.br[id]) || grSt.br[id] === 'mix')) grSt.br[id] = l.includes('m') ? 'm' : l[l.length - 1]; return grSt.br[id]; };
const GR_PRESETS = [[7, '7日'], [30, '30日'], [90, '90日'], [365, '1年'], [0, '全期間']];
const grDay = d => calDay(d);
const grDate = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const grAdd = (k, n) => { const d = grDate(k); d.setDate(d.getDate() + n); return grDay(d); };
const grDays = (a, b) => Math.round((grDate(b) - grDate(a)) / 864e5);

/** 期間（初期値：今日までの30日） */
function grRange(allFirst) {
  const today = grDay(new Date());
  if (!grSt.to) { grSt.to = today; grSt.from = grAdd(today, -29); }
  if (grSt.preset === 0 && allFirst) grSt.from = allFirst;
  if (grSt.from > grSt.to) [grSt.from, grSt.to] = [grSt.to, grSt.from];
  return [grSt.from, grSt.to];
}
function grSetPreset(n, allFirst) {
  grSt.preset = n; grSt.to = grDay(new Date());
  grSt.from = n ? grAdd(grSt.to, -(n - 1)) : (allFirst || grSt.to);
}

/* ---------- データ ---------- */
function grNormalRecs(scope) {
  if (scope.kind === 'dan') return [];
  let rs = activeRecs().filter(r => r.songId);
  if (scope.kind === 'chart') {
    rs = rs.filter(r => r.songId === scope.id);
    if (danSt.incDan) rs = rs.concat(danVirtualRecs().filter(r => r.songId === scope.id));   // 段位内のプレイを含める設定に従う
    // 譜面分岐：判定の合計から見分けた譜面ごとに分ける
    const br = grBrOf(scope.id);
    if (br) { const s = getSong(scope.id); rs = rs.filter(r => brDetect(s, r.good + r.ok + r.bad) === br); }
  }
  return rs;
}
const grDanRecs = scope => (db.danRecords || []).filter(r => !r.deleted && (scope.kind !== 'dan' || r.danId === scope.id));
/** ★の絞り込みの選択肢：★1〜★10と、★10の細分（登録されている譜面にあるものだけ） */
function grLvOptions() {
  const subs = new Map();
  db.songs.forEach(s => { if (!s.deleted && s.level === 10 && s.subLevel) subs.set(subLabel(s), 1); });
  const order = ['SS', 'S', 'A+', 'A', 'B+', 'B', 'C', 'D', 'E', 'F'];
  const sk = t => { const m = /(個人差|地力)?(.+)$/.exec(t); return (m[1] === '個人差' ? 100 : 0) + (order.indexOf(m[2]) + 1 || 50); };
  return [['', 'すべての★']].concat([...Array(10)].map((_, i) => [String(i + 1), `★${i + 1}`]),
    [...subs.keys()].sort((a, b) => sk(a) - sk(b)).map(t => [`10|${t}`, `★10 ${t}`]));
}
const grLvMatch = (s, lv) => { if (!lv) return true; if (!s) return false; const [l, t] = lv.split('|'); return s.level === Number(l) && (!t || subLabel(s) === t); };

/** 日ごとにまとめる（期間内だけ） */
function grByDay(recs, from, to) {
  const m = new Map();
  recs.forEach(r => { const k = grDay(r.playedAt); if (k < from || k > to) return; if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
  return m;
}

/* ---------- SVG の描画部品 ---------- */
const GR_COL = { normal: '#0ead50', dan: '#0088c7', danThin: 'rgba(0,136,199,.2)', best: '#d9442b', band: 'rgba(14,173,80,.18)', red: '#d9442b', gold: '#c99a06' };
/** 縦軸：lin（等間隔）／log（0付近を広げる：log(1+v)）。ticks は目盛りの値 */
function grYScale(min, max, kind, top, bottom) {
  const f = kind === 'log' ? v => Math.log1p(Math.max(0, v)) : v => v;
  const a = f(min), b = f(max) === a ? a + 1 : f(max);
  return v => bottom - (f(v) - a) / (b - a) * (bottom - top);
}
function grTicks(min, max, kind) {
  if (kind === 'log') return [0, 1, 2, 3, 5, 10, 20, 30, 50, 100, 200, 300, 500, 1000, 2000].filter(v => v >= min && v <= max);
  // 目盛りの間隔は 1・2・2.5・5 ×10ⁿ から、6本以内になるものを選ぶ
  const span = max - min || 1, p10 = Math.pow(10, Math.floor(Math.log10(span / 6)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * p10).find(s => span / s <= 6);
  const out = []; for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
/**
 * グラフ1枚の SVG
 *  o.x：{ type:'time', from, to } または { type:'cat', labels }
 *  o.y：{ min, max, kind, fmt }
 *  o.series：[{ kind:'bar'|'line'|'step'|'dots'|'band', pts:[{ x, y, y2, tip, day }], color, dash }]
 *  o.refs：横線 [{ y, label, color, dash }]、o.fail：この値以下を赤く塗る
 */
function grSvg(o, W) {
  const fmt = o.y.fmt || (v => v);
  const labW = Math.max(...grTicks(o.y.min, o.y.max, o.y.kind).map(v => String(fmt(v)).length), 2);
  const H = o.h || 240, L = Math.max(36, 10 + labW * 7), R = 12, T = 14, B = 30;   // 左の余白は目盛りの文字数に合わせる
  const pw = W - L - R;
  const isT = o.x.type === 'time';
  const nX = isT ? grDays(o.x.from, o.x.to) + 1 : o.x.labels.length;
  const slot = pw / nX;
  const X = x => L + (isT ? (grDays(o.x.from, x) + 0.5) * slot : (x + 0.5) * slot);
  const Y = grYScale(o.y.min, o.y.max, o.y.kind, T, H - B);
  let g = '';
  // 不合格の範囲・目盛り
  if (o.fail != null) { const y0 = Y(o.fail); g += `<rect x="${L}" y="${y0}" width="${pw}" height="${H - B - y0}" class="gr-fail"/>`; }
  grTicks(o.y.min, o.y.max, o.y.kind).forEach(v => { const y = Y(v); g += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="gr-grid"/><text x="${L - 6}" y="${y + 4}" class="gr-yt">${fmt(v)}</text>`; });
  // 横軸の目盛り（日付は間引く）
  if (isT) {
    const every = Math.max(1, Math.ceil(nX / Math.max(2, Math.floor(pw / 56))));
    for (let i = 0; i < nX; i += every) { const k = grAdd(o.x.from, i), d = grDate(k); g += `<text x="${X(k)}" y="${H - B + 18}" class="gr-xt">${d.getMonth() + 1}/${d.getDate()}</text>`; }
  } else o.x.labels.forEach((l, i) => { g += `<text x="${X(i)}" y="${H - B + 18}" class="gr-xt">${esc(l)}</text>`; });
  g += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="gr-axis"/>`;
  // 系列
  const hits = [];
  o.series.forEach(s => {
    const pts = s.pts.filter(p => p.y != null);
    if (s.kind === 'bar') {
      const bw = Math.max(2, Math.min(28, slot * 0.7));
      // 週・月でまとめた棒は、その期間の幅で描く（span＝日数。期間の端は表示範囲で切る）
      pts.forEach(p => {
        const span = p.span || 1, x0 = X(p.x) - slot / 2, x1 = Math.min(W - R, x0 + span * slot), w0 = x1 - x0;
        const bw2 = span > 1 ? Math.max(2, w0 - Math.min(6, slot * 0.6)) : bw, cx = x0 + w0 / 2, y = Y(p.y);
        g += `<rect x="${cx - bw2 / 2}" y="${y}" width="${bw2}" height="${Math.max(0, H - B - y)}" rx="2" fill="${s.color}"/>`; hits.push({ ...p, cx });
      });
    } else if (s.kind === 'band') {
      pts.forEach(p => { const y1 = Y(p.y), y2 = Y(p.y2); g += `<line x1="${X(p.x)}" x2="${X(p.x)}" y1="${y1}" y2="${y2}" stroke="${s.color}" stroke-width="${Math.max(3, Math.min(10, slot * .5))}" stroke-linecap="round"/>`; });
    } else if (s.kind === 'step') {
      if (!pts.length) return;
      let d = `M${L} ${Y(pts[0].y)}`;
      pts.forEach((p, i) => { const x = i === 0 ? Math.max(L, X(p.x)) : X(p.x); d += ` H${x} V${Y(p.y)}`; });
      d += ` H${W - R}`;
      g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"${s.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
    } else {
      if (s.thin) {   // 薄い細線（点・当たり判定なし）。1地点だけなら小さな点
        g += pts.length > 1 ? `<polyline points="${pts.map(p => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`
          : pts.map(p => `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="2.5" fill="${s.color}"/>`).join('');
        return;
      }
      if (s.kind === 'line' && pts.length > 1) g += `<polyline points="${pts.map(p => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2"${s.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
      pts.forEach(p => { g += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${s.r || 4}" fill="${s.hollow ? 'var(--card)' : s.color}" stroke="${s.color}" stroke-width="2"/>`; hits.push(p); });
    }
  });
  (o.refs || []).forEach(r => { const y = Y(r.y); g += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="${r.color}" stroke-width="1.5"${r.dash ? ' stroke-dasharray="6 4"' : ''}/><text x="${W - R - 4}" y="${r.below ? y + 14 : y - 5}" class="gr-ref" fill="${r.color}">${esc(r.label)}</text>`; });
  // タップ用の透明な当たり判定（同じ横位置の点はまとめる）
  const byX = new Map();
  hits.forEach(p => { const k = String(p.x); if (!byX.has(k)) byX.set(k, []); byX.get(k).push(p); });
  byX.forEach((ps, k) => {
    const x = ps[0].cx != null ? ps[0].cx : X(isT ? k : Number(k)), tip = ps.map(p => p.tip).filter(Boolean).join('\n');
    const hw = slot * (ps[0].span || 1);
    g += `<rect x="${x - hw / 2}" y="${T}" width="${hw}" height="${H - B - T}" class="gr-hit" data-tip="${esc(tip)}"${ps[0].day ? ` data-tday="${ps[0].day}"` : ''}${ps[0].rec ? ` data-trec="${esc(ps[0].rec)}"` : ''} data-tx="${x}"/>`;
  });
  return `<svg class="gr" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">${g}</svg>`;
}

/* ---------- 各グラフ ---------- */
/** ① 日別自己ベスト（可＋不可）：点＝その日の最少、階段＝その日までの自己ベスト */
function grBest(scope, from, to) {
  const s = getSong(scope.id), score = grSt.bm === 'score';
  // 可＋不可は少ないほど良い、スコアは多いほど良い
  const val = score ? r => r.score : r => r.ok + r.bad;
  const better = score ? (a, b) => a > b : (a, b) => a < b;
  const all = grNormalRecs(scope).filter(r => score ? r.score != null : r.ok != null && r.bad != null);
  const sorted = [...all].sort((a, b) => ts(a.playedAt) - ts(b.playedAt));
  let best = null; const steps = [];
  sorted.forEach(r => { const v = val(r), k = grDay(r.playedAt); if (best == null || better(v, best)) { best = v; if (k <= to) steps.push({ x: k < from ? from : k, y: v }); } });
  // 期間より前に出したベストは、期間の最初の値としてまとめる
  const st2 = []; steps.forEach(p => { if (st2.length && st2[st2.length - 1].x === p.x) st2[st2.length - 1] = p; else st2.push(p); });
  const days = grByDay(all, from, to), dots = [];
  days.forEach((rs, k) => {
    const b = rs.reduce((a, r) => !a || better(val(r), val(a)) ? r : a, null), m = val(b);
    const d = k.slice(5).replace('-', '/');
    dots.push({ x: k, y: m, day: k, rec: b.id, tip: score ? `${d}　その日の最高 ${fmtN(m)}点（可${b.ok ?? '—'}・不可${b.bad ?? '—'}）・${rs.length}回` : `${d}　その日の最少 ${m}（可${b.ok}・不可${b.bad}）・${rs.length}回` });
  });
  if (!dots.length && !st2.length) return null;
  const vals = dots.map(p => p.y).concat(st2.map(p => p.y));
  const series = [{ kind: 'step', pts: st2, color: GR_COL.best }, { kind: 'dots', pts: dots.sort((a, b) => a.x < b.x ? -1 : 1), color: GR_COL.normal }];
  if (score) {
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = Math.max(2000, (hi - lo) * 0.08);
    const man = v => { const x = v / 10000; return (Number.isInteger(x) ? x : +x.toFixed(2)) + '万'; };
    return { x: { type: 'time', from, to }, y: { min: Math.max(0, Math.floor((lo - pad) / 1000) * 1000), max: Math.ceil((hi + pad) / 1000) * 1000, kind: 'lin', fmt: man },
      series, legend: [['dot', GR_COL.normal, 'その日の最高スコア'], ['line', GR_COL.best, 'その日までの自己ベスト']], note: '上に行くほど良い' };
  }
  return { x: { type: 'time', from, to }, y: { min: 0, max: Math.max(5, ...vals), kind: 'log' }, series,
    legend: [['dot', GR_COL.normal, 'その日の最少（可＋不可）'], ['line', GR_COL.best, 'その日までの自己ベスト']],
    note: s ? `${brOf(s) ? (grBrOf(s.id) === 'mix' ? '途中で譜面が変わったプレイ・' : `${BR_NAMES[grBrOf(s.id)]}譜面 ${s.branch[grBrOf(s.id)]}ノーツ・`) + (brUnique(s).length < brList(s).length ? '譜面を判別できないプレイは含みません・' : '') : s.maxCombo ? `${s.maxCombo}ノーツ・` : ''}下に行くほど良い。0〜10付近を広げて表示しています` : '' };
}
/** ② プレイ回数（日・週・月でまとめる） */
function grCount(scope, from, to) {
  const mode = scope.kind === 'dan' ? 'dan' : scope.kind === 'chart' ? 'normal' : calSt.mode;
  const recs = mode === 'dan' ? grDanRecs(scope) : grNormalRecs(scope);
  const unit = grSt.unit, key = k => {
    if (unit === 'day') return k;
    const d = grDate(k);
    if (unit === 'week') { d.setDate(d.getDate() - (d.getDay() + 6) % 7); return grDay(d); }
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-01`;
  };
  const m = new Map();
  recs.forEach(r => { const k = grDay(r.playedAt); if (k < from || k > to) return; const b = key(k); m.set(b, (m.get(b) || 0) + 1); });
  if (!m.size) return null;
  const lb = k => { const d = grDate(k); return unit === 'month' ? `${d.getFullYear()}年${d.getMonth() + 1}月` : unit === 'week' ? `${d.getMonth() + 1}/${d.getDate()}〜の週` : `${d.getMonth() + 1}/${d.getDate()}`; };
  const word = mode === 'dan' ? '挑戦' : 'プレイ';
  const span = k => unit === 'day' ? 1 : unit === 'week' ? 7 : new Date(grDate(k).getFullYear(), grDate(k).getMonth() + 1, 0).getDate();
  const pts = [...m.entries()].map(([k, n]) => ({ x: k < from ? from : k, span: k < from ? span(k) - grDays(k, from) : span(k), y: n, day: unit === 'day' ? k : null, tip: `${lb(k)}　${n}回${word}` }));
  return { x: { type: 'time', from, to }, y: { min: 0, max: Math.max(4, ...pts.map(p => p.y)), kind: 'lin' },
    series: [{ kind: 'bar', pts, color: GR_COL[mode] }], legend: [['bar', GR_COL[mode], `${word}回数（${{ day: '日', week: '週', month: '月' }[unit]}ごと）`]] };
}
/** ③ 日別平均良率（帯＝その日の最高・最低） */
function grRate(scope, from, to) {
  const recs = grNormalRecs(scope).filter(r => r.good + r.ok + r.bad > 0 && (scope.kind !== 'all' || grLvMatch(getSong(r.songId), grSt.lv)));
  const days = grByDay(recs, from, to), avg = [], band = [];
  days.forEach((rs, k) => {
    const v = rs.map(r => r.good / (r.good + r.ok + r.bad) * 100), a = v.reduce((x, y) => x + y, 0) / v.length;
    avg.push({ x: k, y: a, day: k, tip: `${k.slice(5).replace('-', '/')}　平均 ${a.toFixed(2)}%（最高 ${Math.max(...v).toFixed(2)}%・最低 ${Math.min(...v).toFixed(2)}%）・${rs.length}回` });
    band.push({ x: k, y: Math.min(...v), y2: Math.max(...v) });
  });
  if (!avg.length) return null;
  avg.sort((a, b) => a.x < b.x ? -1 : 1);
  const lo = Math.min(...band.map(b => b.y)), hi = Math.max(...band.map(b => b.y2));
  const min = Math.max(0, Math.floor((lo - 1) / 5) * 5), max = Math.min(100, Math.ceil((hi + 0.5) / 5) * 5);
  return { x: { type: 'time', from, to }, y: { min, max: Math.max(max, min + 5), kind: 'lin', fmt: v => v + '%' },
    series: [{ kind: 'band', pts: band, color: GR_COL.band }, { kind: 'line', pts: avg, color: GR_COL.normal }],
    legend: [['line', GR_COL.normal, '平均良率'], ['band', GR_COL.band, 'その日の最高〜最低']] };
}
/** ④ 段位：3曲合計の「未満」の条件ごとに、各曲へ到達した時点の残り（1＝赤合格の限界、0以下＝不合格） */
function grDanLeft(scope, from, to) {
  const d = danById(scope.id); if (!d) return [];
  const charts = danCharts(d), gold = danSt.mode[d.id] === 'gold';
  const recs = grDanRecs(scope).filter(r => { const k = grDay(r.playedAt); return k >= from && k <= to; }).sort((a, b) => ts(a.playedAt) - ts(b.playedAt));
  const stages = [['1曲目開始', 0, 1], ['2曲目到達', 1, 2], ['3曲目到達', 2, 3], ['演奏終了', 3, 3]];   // [名前, 足す曲数, 必要な演奏曲数]
  return (d.conds || []).filter(c => c.op === 'lt' && c.scope !== 'per' && c.red != null).map(c => {
    const red = Number(c.red);
    const at = stages.map(([nm, n, need]) => recs.filter(r => danPlayed(r) >= need).map(r => {
      let used = 0; for (let i = 0; i < n; i++) used += danTrackVal(r.tracks[i], c.type, charts[i]) || 0;
      return red - used;
    }));
    const mx = at.map((v, i) => v.length ? { x: i, y: Math.max(...v), tip: `${stages[i][0]}　最高 ${Math.max(...v)}（${v.length}回）` } : { x: i, y: null });
    const av = at.map((v, i) => { const l = v.slice(-10); return l.length ? { x: i, y: l.reduce((a, b) => a + b, 0) / l.length, tip: `${stages[i][0]}　直近${l.length}回平均 ${(l.reduce((a, b) => a + b, 0) / l.length).toFixed(1)}` } : { x: i, y: null }; });
    if (!recs.length) return { c, empty: true };
    // 直近10回の挑戦それぞれの推移（薄い青の細線。到達した地点まで）
    const each = recs.slice(-10).map(r => {
      const n = danPlayed(r); let used = 0;
      return stages.map(([, k, need], i) => {
        if (n < need) return { x: i, y: null };
        used = 0; for (let j = 0; j < k; j++) used += danTrackVal(r.tracks[j], c.type, charts[j]) || 0;
        return { x: i, y: red - used };
      }).filter(p => p.y != null);
    });
    // 大きく不合格になった回で縦軸が伸びすぎないよう、下は「条件の値の分だけ下」までにする（はみ出す点は下端に置き、吹き出しは実際の値）
    const floor = -Math.max(3, red);
    [mx, av, ...each].forEach(arr => arr.forEach(p => { if (p.y != null && p.y < floor) p.y = floor; }));
    const vals = mx.concat(av).map(p => p.y).filter(v => v != null);
    const refs = [{ y: 1, label: '赤合格の限界', color: GR_COL.red, below: true }];
    if (gold && c.gold != null) refs.push({ y: red - Number(c.gold) + 1, label: '金合格の限界', color: GR_COL.gold, dash: true });
    return { c, o: { x: { type: 'cat', labels: stages.map(s => s[0]) }, y: { min: Math.min(0, ...vals), max: Math.max(red, ...vals), kind: 'lin' }, h: 210, fail: 0, refs,
      series: [...each.map(pts => ({ kind: 'line', pts, color: GR_COL.danThin, thin: true })), { kind: 'line', pts: mx, color: GR_COL.dan }, { kind: 'line', pts: av, color: GR_COL.dan, dash: true, hollow: true, r: 3.5 }],
      legend: [['line', GR_COL.dan, '最高'], ['dash', GR_COL.dan, '直近10回平均'], ['line', GR_COL.danThin, '直近10回の各挑戦']] } };
  });
}

/* ---------- 画面 ---------- */
const GR_LIST = { chart: [['best', '日別自己ベスト'], ['count', 'プレイ回数'], ['rate', '平均良率']], dan: [['left', '到達時点の残り'], ['count', '挑戦回数']], all: [['count', 'プレイ回数'], ['rate', '平均良率']] };
function grLegend(lg) {
  const key = (k, c) => k === 'dot' ? `<svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="${c}"/></svg>`
    : k === 'bar' || k === 'band' ? `<svg width="16" height="10"><rect width="16" height="10" rx="2" fill="${c}"/></svg>`
    : `<svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" stroke="${c}" stroke-width="2.5"${k === 'dash' ? ' stroke-dasharray="4 3"' : ''}/></svg>`;
  return `<div class="gr-lg">${(lg || []).map(([k, c, t]) => `<span>${key(k, c)}${esc(t)}</span>`).join('')}</div>`;
}
/** カレンダー画面のグラフタブの中身（描画は grDraw で幅を測ってから） */
function grHtml(scope) {
  const list = GR_LIST[scope.kind], key = scope.kind;
  if (!grSt.g[key] || !list.some(([k]) => k === grSt.g[key])) grSt.g[key] = list[0][0];
  const which = grSt.g[key];
  const first = grFirstDay(scope); const [from, to] = grRange(first);
  const sel = `<div class="seg grsel">${list.map(([k, l]) => `<button data-gg="${k}" class="${which === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const range = `<div class="card grrange"><div class="grdates"><input type="date" id="grFrom" value="${from}" max="${to}"><span>〜</span><input type="date" id="grTo" value="${to}" min="${from}"></div>
    <div class="grpre">${GR_PRESETS.map(([n, l]) => `<button class="btn sub small${grSt.preset === n ? ' on' : ''}" data-gp="${n}">${n ? '直近' : ''}${l}</button>`).join('')}</div></div>`;
  let opts = '';
  if (which === 'count') opts = (scope.kind === 'all' ? `<div class="seg calmode"><button data-cm="normal" class="${calSt.mode === 'normal' ? 'on' : ''}">通常の演奏</button><button data-cm="dan" class="${calSt.mode === 'dan' ? 'on' : ''}">段位道場</button></div>` : '')
    + `<div class="seg grunit">${[['day', '日ごと'], ['week', '週ごと'], ['month', '月ごと']].map(([k, l]) => `<button data-gu="${k}" class="${grSt.unit === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (which === 'best') opts = `<div class="seg grunit">${[['miss', '可＋不可'], ['score', 'スコア']].map(([k, l]) => `<button data-gb="${k}" class="${grSt.bm === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (which === 'rate' && scope.kind === 'all') opts = `<label class="grlv">★の絞り込み <select id="grLv">${grLvOptions().map(([v, l]) => `<option value="${v}"${grSt.lv === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const brSel = scope.kind === 'chart' && grBrOf(scope.id) ? (() => { const s = getSong(scope.id), cur = grBrOf(scope.id);
    return `<div class="seg grunit grbr">${brUnique(s).concat('mix').map(k => `<button data-gbr="${k}" class="${cur === k ? 'on' : ''}">${BR_NAMES[k]}${k === 'mix' ? '' : '譜面'}</button>`).join('')}</div>`; })() : '';
  return `${sel}${brSel}${range}${opts}<div id="grBody"></div>`;
}
function grFirstDay(scope) {
  const rs = grNormalRecs(scope).concat(grDanRecs(scope));
  return rs.length ? grDay(Math.min(...rs.map(r => ts(r.playedAt)))) : null;
}
/** 幅を測ってからグラフを描き、操作をつなぐ */
function grDraw(scope) {
  const host = $('#grBody'); if (!host) return;
  const which = grSt.g[scope.kind], [from, to] = [grSt.from, grSt.to];
  const W = Math.max(280, Math.min(900, host.clientWidth - 2));
  const empty = '<div class="card muted">この期間の記録がありません。期間を広げると表示されます。</div>';
  if (which === 'left') {
    const gs = grDanLeft(scope, from, to);
    host.innerHTML = gs.length ? gs.map(x => `<div class="card grcard">${grHead(scope, `到達時点の残り：${DAN_COND[x.c.type]} ${x.c.red}未満`, !x.empty)}
      ${x.empty ? '<div class="muted">この期間の挑戦がありません。</div>' : grSvg(x.o, W - 24) + grLegend(x.o.legend) + `<div class="muted gr-note">1＝赤合格の限界、0以下（赤い範囲）＝不合格。到達した挑戦だけで計算します</div>`}</div>`).join('')
      : '<div class="card muted">この段位には、3曲合計の「未満」の条件がありません。</div>';
  } else {
    const o = which === 'best' ? grBest(scope, from, to) : which === 'rate' ? grRate(scope, from, to) : grCount(scope, from, to);
    const dots = o ? o.series.reduce((a, s) => a + s.pts.filter(p => p.y != null).length, 0) : 0;
    host.innerHTML = !o ? empty : dots < 2 && which !== 'count' ? '<div class="card muted">記録が増えるとグラフが表示されます（この期間は1日分だけです）。</div>'
      : `<div class="card grcard">${grHead(scope, grTitle(scope, which), true)}${grSvg(o, W - 24)}${grLegend(o.legend)}${o.note ? `<div class="muted gr-note">${esc(o.note)}</div>` : ''}</div>`;
  }
  grPrepareImages(scope, host);
  // 吹き出し
  host.querySelectorAll('.gr-hit').forEach(h => h.onclick = e => {
    e.stopPropagation();
    host.querySelectorAll('.gr-tip').forEach(t => t.remove());
    const card = h.closest('.grcard'), svg = h.ownerSVGElement, r = svg.getBoundingClientRect(), cr = card.getBoundingClientRect();
    const tip = document.createElement('div'); tip.className = 'gr-tip';
    tip.className = 'gr-tip snap-skip';
    tip.innerHTML = esc(h.dataset.tip).replace(/\n/g, '<br>') + (h.dataset.trec ? `<button class="btn sub small" data-gorec="${esc(h.dataset.trec)}">このプレイを見る</button>` : '')
      + (h.dataset.tday ? `<button class="btn sub small" data-goday="${h.dataset.tday}">この日を見る</button>` : '');
    card.appendChild(tip);
    const x = r.left - cr.left + Number(h.dataset.tx) * r.width / svg.viewBox.baseVal.width;
    tip.style.left = Math.max(6, Math.min(cr.width - tip.offsetWidth - 6, x - tip.offsetWidth / 2)) + 'px';
    tip.style.top = (r.top - cr.top + 4) + 'px';
    const b = tip.querySelector('[data-goday]');
    if (b) b.onclick = () => { calSt.tab = 'cal'; calSt.sel = b.dataset.goday; calSt.ym = b.dataset.goday.slice(0, 7); render(); };
    const pr = tip.querySelector('[data-gorec]');
    // 段位内のプレイ（id に # を含む）は挑戦結果の画面へ
    if (pr) pr.onclick = () => { const id = pr.dataset.gorec; if (id.includes('#')) openDanRec(id.split('#')[0]); else recPush({ t: 'play', id }); };
  });
}
function grBind(scope) {
  const first = () => grFirstDay(scope);
  document.querySelectorAll('[data-gg]').forEach(b => b.onclick = () => { grSt.g[scope.kind] = b.dataset.gg; render(); });
  document.querySelectorAll('[data-gp]').forEach(b => b.onclick = () => { grSetPreset(Number(b.dataset.gp), first()); render(); });
  document.querySelectorAll('[data-gu]').forEach(b => b.onclick = () => { grSt.unit = b.dataset.gu; render(); });
  document.querySelectorAll('[data-gb]').forEach(b => b.onclick = () => { grSt.bm = b.dataset.gb; render(); });
  document.querySelectorAll('[data-gbr]').forEach(b => b.onclick = () => { grSt.br[scope.id] = b.dataset.gbr; render(); });
  const f = $('#grFrom'), t = $('#grTo');
  if (f) f.onchange = () => { if (f.value) { grSt.from = f.value; grSt.preset = null; render(); } };
  if (t) t.onchange = () => { if (t.value) { grSt.to = t.value; grSt.preset = null; render(); } };
  if ($('#grLv')) $('#grLv').onchange = e => { grSt.lv = e.target.value; render(); };
  grDraw(scope);
}

/* ---------- グラフの画像（保存・共有） ---------- */
function grScopeName(scope) {
  if (scope.kind === 'chart') { const s = getSong(scope.id); const br = s && grBrOf(s.id); return s ? songName(s) + (br ? `（${BR_NAMES[br]}${br === 'mix' ? '' : '譜面'}）` : '') : ''; }
  if (scope.kind === 'dan') { const d = danById(scope.id); return d ? danFullName(d) : ''; }
  return 'すべての記録';
}
function grTitle(scope, which) {
  const nm = { best: grSt.bm === 'score' ? '日別自己ベスト（スコア）' : '日別自己ベスト（可＋不可）', count: scope.kind === 'dan' || (scope.kind === 'all' && calSt.mode === 'dan') ? '挑戦回数' : 'プレイ回数', rate: '平均良率' }[which] || '';
  return nm + (which === 'count' ? `（${{ day: '日', week: '週', month: '月' }[grSt.unit]}ごと）` : '') + (which === 'rate' && scope.kind === 'all' && grSt.lv ? `（${grLvOptions().find(o => o[0] === grSt.lv)[1]}）` : '');
}
const grPeriod = () => `${grSt.from.replace(/-/g, '/')}〜${grSt.to.slice(5).replace('-', '/')}`;
/** カードの見出し：何のグラフか・期間（画像にも入る）と、保存・共有ボタン（画像には入れない） */
function grHead(scope, title, btns) {
  return `<div class="grhd"><div class="grht"><b>${esc(grScopeName(scope))}</b><span>${esc(title)}</span><span class="muted">${grPeriod()}</span></div>
    ${btns ? `<div class="grbtns snap-skip"><button class="btn sub small" data-gsave disabled>保存</button><button class="btn sub small" data-gshare disabled>共有</button></div>` : ''}</div>
    <div class="grmsg muted snap-skip"></div>`;
}
/** 表示したグラフを先に画像にしておく（押した瞬間に共有しないとスマホで止められるため） */
function grPrepareImages(scope, host) {
  const my = (grPrepareImages.seq = (grPrepareImages.seq || 0) + 1);
  setTimeout(async () => {
    for (const card of host.querySelectorAll('.grcard')) {
      const bs = card.querySelector('[data-gsave]'), bh = card.querySelector('[data-gshare]'), msg = card.querySelector('.grmsg');
      if (!bs) continue;
      try {
        card.querySelectorAll('.gr-tip').forEach(t => t.remove());
        const r = card.getBoundingClientRect(), k = Math.max(2, 1080 / r.width);
        const cv = await SNAP.render(card, Math.ceil(r.width), Math.ceil(r.height), k, getComputedStyle(document.body).backgroundColor);
        if (my !== grPrepareImages.seq || !card.isConnected) return;
        const png = await SNAP.blob(cv, 'image/png'), jpg = await SNAP.blob(cv, 'image/jpeg', 0.92);
        const t = card.querySelector('.grht span').textContent.replace(/（.*?）/g, '');
        const n = new Date(), fn = `taiko_graph_${grScopeName(scope)}_${t}_${n.getFullYear()}-${p2(n.getMonth() + 1)}-${p2(n.getDate())}`.replace(/[\\/:*?"<>|\s［］]+/g, '');
        const out = { png, jpg, pngFile: new File([png], fn + '.png', { type: 'image/png' }), jpgFile: new File([jpg], fn + '.jpg', { type: 'image/jpeg' }) };
        const text = `${db.player.name || db.player.id || ''}さんの${grScopeName(scope)}　${card.querySelector('.grht span').textContent}`;
        bs.disabled = bh.disabled = false;
        bs.onclick = () => dimgSave(out, msg);
        bh.onclick = () => dimgShare(out, text, msg);
      } catch (e) { msg.textContent = '画像を作れませんでした'; }
    }
  }, 300);
}
