import { loadChartData, stockSeries, priceChart, lineChart, mirrorBars, MA } from './chart.js';
import { climaxSection, climaxCount } from './climax.js';
import { helpButton, addTerms } from './help.js';
import { readMarket } from './verdict.mjs';
// Trend-following view: market weather, RS-line leaders, sell warnings, climax/reversal tops,
// earnings dates and the signal scorecard. Reads wamo_trend.json only.
const LIGHT = { GREEN: '공격 가능', YELLOW: '조심', RED: '현금 비중 확대', UNKNOWN: '판단 보류' };
// [key, full label, short label for phones]
const SUBTABS = [['weather', '시장 날씨', '날씨'], ['climax', '천장 신호', '천장'], ['rs', 'RS선 선행 신고가', 'RS선'], ['sell', '팔 때 경고', '팔 때'], ['earnings', '실적발표 임박', '실적'], ['score', '신호 성적표', '성적표']];
const SUB_KEYS = SUBTABS.map(([k]) => k);
let data = null, loading = null, failed = false, sellFilter = 'HIGH';
let subtab = SUB_KEYS.includes(new URLSearchParams(location.search).get('sub')) ? new URLSearchParams(location.search).get('sub') : 'weather';
export const getSubtab = () => subtab;
export function setSubtab(key) { if (SUB_KEYS.includes(key)) subtab = key; }

const isNum = n => typeof n === 'number' && Number.isFinite(n);
const fmt = (n, d = 1) => isNum(n) ? n.toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '—';
const pct = n => isNum(n) ? `${n > 0 ? '+' : ''}${fmt(n)}%` : '—';
const tone = n => n > 0 ? 'up' : n < 0 ? 'down' : 'neutral';
function el(tag, text, cls) { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; }
function btn(text, active, action, cls = '') { const b = el('button', text, `${active ? 'active ' : ''}${cls}`.trim()); b.type = 'button'; b.onclick = action; return b; }
const block = market => data?.markets?.[market] || null;
const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;

export function loadTrend(force = false) {
  if (loading) return loading;
  if (data && !force) return Promise.resolve(data);
  loading = fetch('wamo_trend.json', { cache: 'no-store' })
    .then(r => { if (!r.ok) throw Error('HTTP'); return r.json(); })
    .then(json => { if (json && json.markets) { data = json; failed = false; } return data; })
    .catch(() => { failed = true; return data; })
    .finally(() => { loading = null; });
  return loading;
}

export function trendTabLabel(market) {
  const b = block(market);
  return b ? (LIGHT[b.weather?.level] || '—') : failed ? '대기' : '…';
}

// Same order and weights as wamo_ftd.DIST_RULE (heavy 1.5 · normal 1 · light 0.5 · hidden 1).
const DIST_KINDS = [['HEAVY', '꽉 찬 음봉', 1.5], ['NORMAL', '보통', 1], ['STALL', '정체(보합)', 1], ['HIDDEN', '위장(윗꼬리)', 1], ['LIGHT', '긴 아랫꼬리', 0.5]];
const DIST_SHORT = { HEAVY: '꽉 찬 음봉', NORMAL: '보통', LIGHT: '긴 아랫꼬리', HIDDEN: '위장 분산일', STALL: '정체일' };
const DIST_NAME = { HEAVY: '꽉 찬 음봉 · 위험', NORMAL: '보통 분산일', LIGHT: '긴 아랫꼬리 · 저가에서 회복 · 덜 위험', HIDDEN: '위장 분산일 · 올랐지만 아래쪽 마감', STALL: '정체일 · 보합인데 거래량 5% 이상 늘어남' };

// Tiny candle for one day with its volume underneath.
// Top: wick = high~low, body = open~close (green = 양봉 close above open, red = 음봉).
// Bottom: today's volume bar under the candle and the day before as a faint bar on the left,
// each coloured by its own candle. Older stored days may lack the open: then the wick, a close
// tick and grey volume bars are drawn.
function miniCandle(x, kind) {
  const SVGNS = 'http://www.w3.org/2000/svg', W = 24, CH = 26, VT = 30, VH = 12, H = VT + VH, pad = 2, cx = 16;
  const svg = document.createElementNS(SVGNS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'tr-candle');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => { const n = document.createElementNS(SVGNS, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); svg.append(n); return n; };
  const dir = c => c && isNum(c.open) && isNum(c.close) ? (c.close < c.open ? 'down' : 'up') : 'flat';
  const c = x.candle;
  if (c && isNum(c.high) && isNum(c.low) && isNum(c.close) && c.high > c.low) {
    const y = v => pad + (c.high - v) / (c.high - c.low) * (CH - pad * 2);
    add('line', { x1: cx, y1: y(c.high), x2: cx, y2: y(c.low), class: 'tr-candle-wick' });
    if (isNum(c.open)) {
      const top = y(Math.max(c.open, c.close)), bottom = y(Math.min(c.open, c.close));
      add('rect', { x: cx - 4.5, y: top, width: 9, height: Math.max(1.5, bottom - top), class: `tr-candle-${dir(c)}` });
    } else add('line', { x1: cx, y1: y(c.close), x2: cx + 6, y2: y(c.close), class: 'tr-candle-close' });
  }
  if (isNum(x.volume) && x.volume > 0) {
    const max = Math.max(x.volume, isNum(x.prevVolume) ? x.prevVolume : 0);
    const bar = (v, x0, w, cls) => { const h = Math.max(1, v / max * VH); add('rect', { x: x0, y: H - h, width: w, height: h, class: cls }); };
    add('line', { x1: 0, y1: H - 0.5, x2: W, y2: H - 0.5, class: 'tr-vol-base' });
    if (isNum(x.prevVolume) && x.prevVolume > 0) bar(x.prevVolume, 2, 6, `tr-vol tr-vol-${dir(x.prevCandle)} prev`);
    bar(x.volume, cx - 4.5, 9, `tr-vol tr-vol-${dir(c)}`);
  }
  svg.classList.add(kind);
  return svg;
}

function help(text) { const s = el('p', text, 'tr-help'); return s; }

function stockName(item, openStock) {
  const b = btn('', false, () => openStock(item.id), 'stock-link tr-stock');
  b.append(el('strong', item.name), el('small', `${item.symbol} · ${item.industry || ''}`));
  return b;
}

// ------------------------------------------------------------ weather strip
// 시장 날씨 점수 게이지: 숫자는 그대로 보여 주고, 최저~최고 사이 위치와 판정 구간을 함께 그린다.
// 항목마다 -1·0·+1점이라 범위는 ±항목 수, +2 이상 공격 가능 / -2 이하 현금 비중 확대.
function scoreGauge(w, compact = false) {
  if (!isNum(w?.score) || !(w.factors || []).length) return null;
  const max = w.factors.length, pos = v => ((v + max) / (2 * max) * 100).toFixed(1);
  const box = el('span', null, `tr-gauge${compact ? ' compact' : ''}`);
  box.setAttribute('aria-label', `시장 날씨 점수 ${w.score}점 (범위 -${max}~+${max})`);
  const track = el('span', null, 'tr-gauge-track');
  // 구간 경계는 -1.5 / +1.5 (점수는 정수라 -2 이하 = 나쁨, -1~+1 = 보통, +2 이상 = 좋음)
  [['bad', -max, -1.5], ['mid', -1.5, 1.5], ['good', 1.5, max]].forEach(([cls, a, b]) => {
    const z = el('i', null, `tr-gauge-zone ${cls}`); z.style.left = `${pos(a)}%`; z.style.width = `${(pos(b) - pos(a)).toFixed(1)}%`; track.append(z);
  });
  const mark = el('b', null, 'tr-gauge-mark'); mark.style.left = `${pos(w.score)}%`; track.append(mark);
  box.append(el('em', `${w.score > 0 ? '+' : ''}${w.score}점`), track, el('small', `-${max} ~ +${max}`));
  return box;
}
export function renderWeather(container, market, onOpen) {
  if (!container) return;
  container.replaceChildren();
  const b = block(market);
  if (!b) {
    container.hidden = !failed && !data;
    if (failed || data) {
      container.className = 'tr-weather level-unknown';
      container.append(el('span', null, 'tr-dot'), el('div', '시장 날씨 자료를 준비하고 있습니다. 다음 자동 갱신 때 채워집니다.', 'tr-weather-text'));
    }
    return;
  }
  const w = b.weather || {};
  container.hidden = false;
  container.className = `tr-weather level-${(w.level || 'UNKNOWN').toLowerCase()}`;
  const head = el('div', null, 'tr-weather-head');
  head.append(el('span', null, 'tr-dot'), el('span', '시장 날씨', 'tr-weather-kicker'), el('strong', w.label || '판단 보류'));
  const gauge = scoreGauge(w); if (gauge) head.append(gauge);
  // 지수별 판정(두 시장이 따로 움직일 때 어느 쪽이 나쁜지 바로 보이게). 위 큰 판정은 두 시장 중 나쁜 쪽 기준.
  const byIdx = (w.byIndex || []).filter(x => x && x.indexLabel);
  if (byIdx.length > 1) {
    const pills = el('span', null, 'tr-idx-pills');
    byIdx.forEach(x => { const p = el('span', null, `tr-idx-pill level-${(x.level || 'UNKNOWN').toLowerCase()}`); p.append(el('b', x.indexLabel), el('span', `${x.label} ${x.score > 0 ? '+' : ''}${x.score}`)); p.title = `${x.indexLabel}만 따로 매긴 날씨 · ${x.universe}종목`; pills.append(p); });
    head.append(pills);
  }
  const text = el('div', readMarket(b).short, 'tr-weather-text');
  // A late index bar never turns into a fake-index verdict; the last real one stays and says so.
  if (b.kept) text.append(el('span', ` ⏳ 지수 자료가 늦게 들어와서 ${md(b.asOf)} 종가로 낸 판정을 그대로 보여 줍니다. 다음 확인 때 다시 계산합니다.`, 'tr-weather-kept'));
  const chips = el('div', null, 'tr-chips');
  const dist = w.distribution || {}, br = w.breadth || {}, hl = w.highsLows || {}, idx = b.index || {};
  const score = key => (w.factors || []).find(f => f.key === key)?.score;
  const VERDICT = { 1: '좋음', 0: '보통', '-1': '나쁨' };
  const chip = (label, full, short, sc) => {
    const c = el('span', null, `tr-chip ${sc > 0 ? 'good' : sc < 0 ? 'bad' : sc === 0 ? 'mid' : ''}`);
    c.title = `${label}: ${full}${sc == null ? '' : ` (${VERDICT[sc]})`}`;
    c.setAttribute('aria-label', c.title);
    c.append(el('i', null, 'tr-chip-dot'), el('small', label), el('b', full, 'v-full'), el('b', short, 'v-short'));
    chips.append(c);
  };
  const idx2 = b.index2, dist2 = idx2?.distribution;
  const arrow = d => ({ up: '↗', flat: '→', down: '↘' })[d] || '·';
  const si = score('index'), ss = score('slope');
  chip('지수', [idx, idx2].filter(Boolean).map(i => `${i.label} ${pct(i.changePct)}`).join(' · '),
    { 1: '이동평균선 위', 0: '50일선 아래', '-1': '200일선 아래' }[si] ?? '—', si);
  chip('기울기', [idx, idx2].filter(Boolean).map(i => `${idx2 ? i.label + ' ' : ''}50${arrow(i.ma50Dir)} 200${arrow(i.ma200Dir)}`).join(' · '),
    { 1: '상승', 0: '꺾임', '-1': '하락' }[ss] ?? '—', ss);
  // 두 지수를 함께 적을 때는 횟수마다 지수 이름을 붙여 어느 쪽 값인지 보이게 한다(2026-11-23, 예: 'KOSPI 6 · KOSDAQ 4 / 25일').
  // 이름을 붙이면 칩이 길어져 넓은 화면 날씨 칸이 한 줄 늘어나므로, 가중 위험 점수는 칩 안내(마우스 올림·읽어 주기)에만 적는다.
  // 위험 점수는 분산일 카드(시장 전환·FTD, 추세 신호 자세히)에 그대로 나온다.
  const dpairs = [[idx, dist], [idx2, dist2]].filter(([, d]) => d?.status === 'OK');
  const dok = dpairs.map(([, d]) => d);
  const dcount = dok.map(d => d.count);
  const named = dpairs.length > 1 && dpairs.every(([i]) => i?.label);
  const tag = (i, v) => named ? `${i.label} ${v}` : `${v}`;
  const riskNote = dok.some(d => isNum(d.score) && d.score !== d.count) ? ` · 위험 점수 ${dpairs.map(([i, d]) => tag(i, fmt(d.score, 1))).join(' · ')}` : '';
  chip('분산일', dcount.length ? `${dpairs.map(([i, d]) => tag(i, d.count)).join(' · ')} / 25일` : '자료 없음', dcount.length ? `${dcount.join('·')}` : '—', score('distribution'));
  if (riskNote) { const c = chips.lastChild; c.title = c.title.replace(/( \([^)]*\))?$/, m => `${riskNote}${m}`); c.setAttribute('aria-label', c.title); }
  chip('50일선 위', br.status === 'OK' ? `${fmt(br.above50Pct, 0)}% 종목` : '—', br.status === 'OK' ? `${fmt(br.above50Pct, 0)}%` : '—', score('breadth'));
  // Turnover verdict: a chip on wide screens; on phones it rides on the advice line so the strip keeps two chip rows.
  const lq = b.liquidity;
  if (lq?.status === 'OK' && lq.groups?.length) {
    const worst = lq.groups.reduce((a, g) => (g.score < a.score ? g : a), lq.groups[0]);
    const SHORT = { HEALTHY: '건강', THIN: '힘 빠짐', DISTRIBUTION: '분산', EXHAUSTION: '소진', FLAT: '보합' };
    // Phones: the strip stays two short lines; the verdict is in the weather score and the card below.
    if (!window.matchMedia('(max-width:760px)').matches) {
      chip('거래량', lq.groups.map(g => `${g.label} ${SHORT[g.trend.key] || g.trend.label}`).join(' · '), SHORT[worst.trend.key] || worst.trend.label, score('liquidity'));
      chips.lastChild.title = `거래량: ${lq.summary}`;
    }
  }
  chip('신고가·신저가', hl.status === 'OK' ? `${hl.newHighs} · ${hl.newLows}` : '—', hl.status === 'OK' ? `${hl.newHighs}·${hl.newLows}` : '—', score('highsLows'));
  const more = btn('자세히', false, onOpen, 'tr-more');
  more.setAttribute('aria-label', '시장 날씨 자세히 보기');
  // 두 단추(자세히·펼치기)는 한 묶음으로 둬서 좁은 화면에서 줄이 바뀌어도 갈라지지 않게 한다.
  const acts = el('span', null, 'tr-weather-acts');
  acts.append(more);
  head.append(acts);
  // 휴대폰에서는 띠가 첫 화면을 다 차지하지 않게 설명·항목 칩을 접을 수 있다.
  // 판정·점수가 있는 머리줄은 항상 보이고, 접힘 상태는 브라우저가 기억한다. 화면이 넓으면 항상 펼쳐진 모양 그대로다.
  const FOLD_KEY = 'wamo-weather-fold';
  let folded = true;
  try { const saved = localStorage.getItem(FOLD_KEY); if (saved) folded = saved === '1'; } catch {}
  const fold = btn('', false, null, 'tr-fold');
  const paintFold = () => { container.classList.toggle('collapsed', folded); fold.textContent = folded ? '펼치기 ▾' : '접기 ▴'; fold.setAttribute('aria-expanded', String(!folded)); };
  fold.onclick = () => { folded = !folded; try { localStorage.setItem(FOLD_KEY, folded ? '1' : '0'); } catch {} paintFold(); };
  fold.setAttribute('aria-label', '시장 날씨 설명과 항목별 판정 접기/펼치기');
  acts.append(fold);
  paintFold();
  container.append(head, text, chips);
}

// 휴대폰 차트의 그림 폭: 카드 안쪽 폭(화면 폭 - 약 58px)에 맞춰 그려 축 글자가 화면에서 줄지 않게 한다(2026-11-23).
// 예전에는 420으로 그려 390px 화면에서 0.79배(축 글자 9.5px)로 줄었다. 높이도 같은 비율로 줄여 차트 크기는 예전과 같다.
const phoneW = base => Math.max(280, Math.min(base, Math.round(window.innerWidth - 58)));
// --------------------------------------------------------------- index strip
// 화면 맨 위 지수 띠: 지수마다 종가, 전일 대비, 최근 20거래일 작은 선. 띠 자료가 없으면 주지수·보조지수로 대신 채운다.
function spark(values) {
  const NS = 'http://www.w3.org/2000/svg', W = 64, H = 22;
  const v = (values || []).filter(isNum);
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'ix-spark'); svg.setAttribute('aria-hidden', 'true');
  if (v.length < 2) return svg;
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((x, i) => `${(i / (v.length - 1) * (W - 2) + 1).toFixed(1)},${(H - 2 - (x - lo) / span * (H - 4)).toFixed(1)}`).join(' ');
  const line = document.createElementNS(NS, 'polyline'); line.setAttribute('points', pts); line.setAttribute('class', 'ix-line');
  svg.append(line); return svg;
}
export function renderStrip(container, market) {
  if (!container) return;
  container.replaceChildren();
  const b = block(market);
  let items = b?.strip || [];
  if (!items.length && b) items = [b.index, b.index2].filter(i => i && isNum(i.close)).map(i => ({ label: i.label, close: i.close, changePct: i.changePct, change: isNum(i.changePct) ? i.close - i.close / (1 + i.changePct / 100) : null, date: i.date }));
  container.hidden = !items.length;
  // 요약판(.bento)이 지수 칸 수에 맞춰 배치를 고르게 한다(2026-12-04: 한국 코스피200이 더해져 3칸이 됨)
  const box = container.parentElement;
  if (box) { box.dataset.ixMany = items.length >= 3 ? '1' : ''; box.dataset.ixCompact = items.length >= 4 ? '1' : ''; }
  if (!items.length) return;
  items.forEach(i => {
    const t = tone(isNum(i.change) ? i.change : i.changePct), cell = el('div', null, `ix-cell ix-${t}`);
    const top = el('div', null, 'ix-top'); top.append(el('b', i.label, 'ix-name'), el('strong', fmt(i.close, 2), 'ix-close'));
    const bottom = el('div', null, 'ix-bottom');
    const mv = el('span', null, `ix-move ${t}`);
    mv.append(el('i', t === 'up' ? '▲' : t === 'down' ? '▼' : '–'), el('span', isNum(i.change) ? `${i.change > 0 ? '+' : ''}${fmt(i.change, 2)}` : ''), el('span', pct(i.changePct)));
    bottom.append(mv, spark(i.spark));
    cell.append(top, bottom, el('small', `${i.date ? md(i.date) : ''} 종가${i.stale ? ' · 최신 아님' : ''}${i.spark ? ' · 선 = 20일' : ''}`, `ix-date${i.stale ? ' stale' : ''}`));
    cell.title = `${i.label} ${fmt(i.close, 2)} (${pct(i.changePct)})${i.spark ? ' · 작은 선 = 최근 20거래일' : ''}`;
    container.append(cell);
  });
}

// --------------------------------------------------------------- metrics
export function renderTrendMetrics(container, market) {
  const b = block(market);
  container.replaceChildren();
  const add = (label, value, sub) => { const box = el('div', null, 'metric'); box.append(el('span', label), el('strong', value, /^[\d—.,%+-]+$/.test(value) ? null : 'metric-word'), el('small', sub)); container.append(box); };
  if (!b) { add('천장 신호', '—', '자료 준비 중'); return; }
  // 시장 날씨는 바로 위 띠에 전부 있으니 여기서는 서브탭에 묻혀 있던 천장 신호 수를 보여 준다.
  add('천장 신호', `${climaxCount(b)}`, `과열·반전 관찰 · ${b.asOf} 종가`);
  add('RS선 선행 신고가', `${b.rsLeaders?.leadingCount ?? 0}`, `RS선 신고가 전체 ${b.rsLeaders?.count ?? 0}종목`);
  add('강한 경고', `${b.sellWarnings?.highCount ?? 0}`, `주의 포함 ${b.sellWarnings?.count ?? 0}종목`);
  const up = b.earnings?.upcoming || [];
  add('실적발표 14일 내', b.earnings?.status === 'OK' ? `${b.earnings.total ?? up.length}` : '—', b.earnings?.status === 'OK' ? `추세 종목 ${up.filter(x => x.inTrend).length}` : ({KR:'한국',JP:'일본',TW:'대만'})[market] ? '일정 자료 없음' : '일정 자료 기다리는 중');
}

// ------------------------------------------------------------ detail view
// 지수별 날씨 표: 줄 = 판단 항목, 칸 = 지수(KOSPI | KOSDAQ, S&P 500 | 나스닥). 각 칸에 좋음·보통·나쁨과 그 지수만의 설명.
// 맨 위 줄은 지수별 종합 판정, 맨 아래 줄은 두 시장 중 나쁜 쪽으로 매긴 위쪽 큰 판정과의 관계를 적는다.
function indexFactorTable(w, byIdx) {
  const TAG = s => s > 0 ? '좋음' : s < 0 ? '나쁨' : '보통', TONE = s => s > 0 ? 'good' : s < 0 ? 'bad' : '';
  const table = el('div', null, 'tr-idx-table'); table.style.setProperty('--cols', byIdx.length);
  const head = el('div', null, 'tr-idx-row tr-idx-head');
  head.append(el('span', '항목', 'tr-idx-key'));
  byIdx.forEach(x => { const c = el('div', null, `tr-idx-cell level-${(x.level || 'UNKNOWN').toLowerCase()}`); c.append(el('b', x.indexLabel, 'tr-idx-name'), el('strong', x.label), el('small', `${x.score > 0 ? '+' : ''}${x.score}점 · ${x.universe}종목`)); head.append(c); });
  table.append(head);
  const keys = [];
  byIdx.forEach(x => (x.factors || []).forEach(f => { if (!keys.some(k => k.key === f.key)) keys.push({ key: f.key, label: f.label }); }));
  keys.forEach(({ key, label }) => {
    const row = el('div', null, 'tr-idx-row');
    row.append(el('strong', label, 'tr-idx-key'));
    byIdx.forEach(x => {
      const f = (x.factors || []).find(v => v.key === key), c = el('div', null, `tr-idx-cell tr-factor ${f ? TONE(f.score) : ''}`);
      c.dataset.index = x.indexLabel;   // 휴대폰에서는 칸 앞에 지수 이름을 붙인다(CSS)
      if (f) c.append(el('span', TAG(f.score), 'tr-factor-tag'), el('span', f.text)); else c.append(el('span', '—'));
      row.append(c);
    });
    table.append(row);
  });
  table.append(el('p', `위쪽 큰 판정(${w.label || '—'} ${w.score > 0 ? '+' : ''}${w.score ?? '—'}점)은 항목 점수를 더해 매깁니다. 지수 추세, 기울기, 분산일, 거래대금은 두 지수 가운데 나쁜 쪽 점수를 쓰고, 시장 체력과 신고가는 전체 종목으로 매긴 점수를 씁니다. 종목을 볼 때는 그 종목이 속한 시장 칸을 봅니다. 시장 상황판의 ‘시장 국면’은 대표 지수가 50일·200일선 위인지만 봐서 이 판정과 다를 수 있습니다.`, 'tr-idx-note'));
  return table;
}
// 분산일 자세히: 화면 가운데 큰 팝업. 바깥·× ·Esc 로 닫는다.
const MARKET_NAME = { KR: '한국', US: '미국', JP: '일본', TW: '대만' };
function openDistDialog(summary, more, market) {
  let d = document.getElementById('dist-dialog');
  if (!d) {
    d = el('dialog'); d.id = 'dist-dialog'; d.className = 'dist-dialog';
    d.setAttribute('aria-labelledby', 'dist-dialog-title');
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    document.body.append(d);
  }
  const close = el('button', '×', 'close'); close.type = 'button'; close.setAttribute('aria-label', '분산일 자세히 닫기'); close.onclick = () => d.close();
  const title = el('h2', `분산일 (기관이 판 흔적)${MARKET_NAME[market] ? ` · ${MARKET_NAME[market]}` : ''}`); title.id = 'dist-dialog-title';
  const head = summary.cloneNode(true); head.classList.add('dist-dialog-summary');
  d.replaceChildren(close, title, head, more);
  d.showModal(); d.scrollTop = 0;
}
// 이격도는 지수·종목마다 평소 크기가 달라, 자기 과거 범위 안에서 지금 자리를 함께 적는다.
export function gapRangeText(lo, hi, pctile, days) {
  const span = days >= 250 ? '지난 1년' : `최근 ${days}거래일`;
  const where = pctile >= 90 ? ' 과거에 비해 위로 많이 벌어진 편입니다.' : pctile <= 10 ? ' 과거에 비해 많이 눌린 편입니다.' : '';
  const r1 = v => Math.round(v * 10) / 10 || 0;   // -0.0% 로 찍히지 않게
  return `${span} 동안 ${pct(r1(lo))} ~ ${pct(r1(hi))} 사이에서 움직였고, 지금보다 낮았던 날이 전체의 ${fmt(pctile, 0)}%입니다.${where}`;
}
function weatherDetail(b, market) {
  const w = b.weather || {}, wrap = el('section', null, 'tr-weather-detail');
  const byIdx = (w.byIndex || []).filter(x => x && x.indexLabel && (x.factors || []).length);
  const factors = byIdx.length > 1 ? indexFactorTable(w, byIdx) : el('div', null, 'tr-factor-list');
  if (byIdx.length <= 1) (w.factors || []).forEach(f => {
    const row = el('div', null, `tr-factor ${f.score > 0 ? 'good' : f.score < 0 ? 'bad' : ''}`);
    row.append(el('span', f.score > 0 ? '좋음' : f.score < 0 ? '나쁨' : '보통', 'tr-factor-tag'), el('strong', f.label), el('span', f.text));
    factors.append(row);
  });
  const grid = el('div', null, 'tr-cards');
  // Index
  const idx = b.index || {}, idx2 = b.index2, c1 = el('article', null, 'tr-card');
  c1.append(el('h3', idx2 ? `지수 추세 (${idx.label} · ${idx2.label})` : '지수 추세'));
  [idx, idx2].filter(Boolean).forEach(i => {
    const line = el('div', null, 'tr-index-line');
    const big = el('div', null, 'tr-big'); big.append(el('b', fmt(i.close, 2)), el('span', pct(i.changePct), tone(i.changePct)));
    const word = d => ({ up: '↗ 상승', flat: '→ 평평', down: '↘ 하락' })[d] || '—';
    const sl = (v, d, back) => d ? `${word(d)} (${v > 0 ? '+' : ''}${fmt(v)}% / ${back}일)` : '계산할 수 없음';
    line.append(el('small', i.label), big,
      el('p', `가격: 50일선 ${i.aboveMa50 ? '위' : '아래'} · 200일선 ${i.aboveMa200 ? '위' : '아래'}`),
      // 보조자료: 종가가 200일선에서 얼마나 떨어져 있는지. 날씨 점수에는 넣지 않는다.
      ...(isNum(i.close) && isNum(i.ma200) && i.ma200 > 0
        ? [el('p', `200일선 이격도: ${pct((i.close / i.ma200 - 1) * 100)} (200일선 ${fmt(i.ma200, 2)})`, 'tr-gap200')] : []),
      // 지난 1년(자료가 짧으면 있는 만큼) 이격도 범위에서 지금이 어디쯤인지. 자료에 없으면 줄을 뺀다.
      ...(isNum(i.gap200Lo) && isNum(i.gap200Hi) && isNum(i.gap200Pctile)
        ? [el('p', gapRangeText(i.gap200Lo, i.gap200Hi, i.gap200Pctile, i.gap200Days), 'tr-gap200-range')] : []),
      el('p', `기울기: 50일선 ${sl(i.ma50Slope, i.ma50Dir, 10)} · 200일선 ${sl(i.ma200Slope, i.ma200Dir, 20)}`, 'tr-slope'));
    c1.append(line);
  });
  c1.append(help(idx.synthetic ? '지수 자료를 받지 못해 화면 속 종목의 중앙값으로 만든 대체 지수입니다.' : `가격은 ${idx2 ? '두 지수가 모두 50·200일선 위에 있으면 좋음, 하나라도 200일선 아래에 있으면 나쁨' : '50일선과 200일선 위에 있으면 좋음, 200일선 아래에 있으면 나쁨'}으로 봅니다. 기울기는 50일선이 10일, 200일선이 20일 동안 얼마나 변했는지로 봅니다. 변화가 50일선은 ±0.5%, 200일선은 ±0.3%보다 작으면 평평하다고 봅니다. 200일선 이격도는 종가가 200일선보다 몇 % 위·아래인지입니다. 지수마다 평소 벌어지는 크기가 달라 지난 1년 범위와 함께 보여 줍니다. 참고용이라 점수에는 넣지 않았습니다.`));
  // Distribution days
  const dist = w.distribution || {}, c2 = el('article', null, 'tr-card');
  c2.append(el('h3', '분산일 (기관이 판 흔적)'));
  const distRows = [[idx.label, dist], [idx2?.label, idx2?.distribution]].filter(([, d]) => d?.status === 'OK');
  // 접힌 상태에서는 지수별 횟수와 지금 단계만 보여 주고, 나머지(단계표·점·목록·설명)는 '자세히'를 누르면 아래로 펼쳐진다.
  const summary = el('div', null, 'tr-dist-summary');
  const more = el('div', null, 'tr-dist-more');
  if (distRows.length) {
    distRows.forEach(([label, d]) => {
      const big = el('div', null, 'tr-big'); big.append(el('b', `${d.count}`), el('span', `${distRows.length > 1 ? label + ' · ' : ''}최근 25거래일`));
      const st = d.stage;
      const corrHealthy = st && d.inCorrection && st.key === 'HEALTHY';
      if (st) big.append(el('span', corrHealthy ? '조정 중' : st.label, `tr-dist-score ${corrHealthy ? 'mid' : STAGE_TONE[st.key]}`));
      summary.append(big);
      if (st) summary.append(stageHead(st, d.count, corrHealthy));
      const c2 = more;
      if (distRows.length > 1) c2.append(el('h4', label, 'tr-dist-sub'));
      if (st) c2.append(stageLadder(st, d.count, corrHealthy, false));
      if (d.inCorrection) c2.append(el('p', `ⓘ ${distRows.length > 1 ? label + ': ' : ''}지금 상승 추세가 아니라 조정 중입니다. 분산일은 오르는 시장의 고점을 잡는 신호라, 이미 내린 조정장에서는 숫자가 적어도 '건강함'으로 보지 않습니다. 새 매수는 FTD(상승 전환 신호)가 나온 뒤에 하는 편이 낫습니다.`, 'tr-prelim'));
      if (d.resetOn) c2.append(el('p', `ⓘ ${md(d.resetOn)} FTD로 새 상승 추세가 시작돼, 그 전 분산일은 지우고 새로 셌습니다.`, 'tr-prelim'));
      if (d.prelim) c2.append(prelimNote(d.prelim, b.volumeSchedule));
      else if (d.confirmed) c2.append(confirmedNote(d.confirmed));
      const k = d.kinds || {};
      if (d.kinds) {
        const mix = el('div', null, 'tr-dist-mix');
        DIST_KINDS.forEach(([key, name, w]) => { const c = el('span', null, `tr-dist-chip ${key.toLowerCase()}`); c.append(el('i'), el('b', name), el('span', `${k[key] || 0}번 · ×${w}`)); mix.append(c); });
        c2.append(mix);
      }
      const dots = el('div', null, 'tr-dots');
      (d.days || []).forEach(x => {
        const kind = x.kind ? x.kind.toLowerCase() : '';
        const s = el('span', null, `tr-d ${x.distribution ? (x.expired ? 'expired' : `hit ${kind}`) : x.stallWatch ? 'watch' : ''}`);
        s.title = `${x.date} ${pct(x.changePct)}${x.stallWatch ? ` · 안 센 후보: ${x.watchReason || ''} · 거래량 ${fmt(x.volumeRatio, 2)}배` : ''}${x.distribution ? ` · ${DIST_NAME[x.kind] || '분산일'}${isNum(x.closePos) ? ` · 종가 위치 ${x.closePos}%` : ''}${x.expired ? ' (지워짐)' : ''}` : ''}`;
        dots.append(s);
      });
      c2.append(dots);
      const watch = (d.days || []).filter(x => x.stallWatch);
      if (watch.length) {
        const box = el('div', null, 'tr-thin tr-watch');
        box.append(el('b', `세지 않은 후보 ${watch.length}번`), el('em', '거래량은 늘었지만 오닐 기준에 못 미쳐 횟수에 넣지 않은 날입니다.'));
        watch.forEach(x => box.append(el('p', `${md(x.date)} ${pct(x.changePct)} · 거래량 ${fmt(x.volumeRatio, 2)}배 · ${x.watchReason || ''}`, 'tr-watch-row')));
        c2.append(box);
      }
      if (d.thinRally) c2.append(thinRallyLine(d.thinRally));
      const days = d.days || [];
      if (days.length) { const ax = el('div', null, 'tr-dots-axis'); ax.append(el('span', md(days[0].date)), el('span', d.kinds ? '테두리만 = 지워진 날' : '빨강 = 분산일 · 테두리 = 지워진 분산일'), el('span', md(days.at(-1).date))); c2.append(ax); }
      // 지금 세고 있는 분산일: 날짜 · 등락 · 종가가 그날 범위 어디서 끝났는지
      const live = days.filter(x => x.distribution && !x.expired && x.kind);
      if (live.length) {
        const box = el('div', null, 'tr-dist-list');
        box.append(el('b', '지금 세는 분산일'), el('small', '그림: 위 = 그날 캔들, 아래 = 거래량(왼쪽 흐린 막대 = 전날) · 초록 = 양봉, 빨강 = 음봉 · 종가 위치: 0% = 그날 저가에서 끝남, 100% = 고가에서 끝남'));
        const head = el('p', null, 'tr-dist-row tr-dist-head');
        ['', '날짜', '등락', '위치', '거래량', '종류'].forEach(t => head.append(el('span', t)));
        box.append(head);
        live.slice().reverse().forEach(x => {
          const row = el('p', null, `tr-dist-row ${x.kind.toLowerCase()}`);
          row.append(miniCandle(x, (x.kind || '').toLowerCase()), el('time', md(x.date)), el('span', pct(x.changePct), tone(x.changePct)), el('span', isNum(x.closePos) ? `${x.closePos}%` : '—'), el('span', isNum(x.volumeRatio) ? `${fmt(x.volumeRatio, 2)}배` : '—', 'tr-dist-vol'), el('strong', DIST_SHORT[x.kind]));
          box.append(row);
        });
        c2.append(box);
      }
      // 지워진 분산일마다 이유를 한 줄씩 적어 둠
      const gone = days.filter(x => x.distribution && x.expired);
      if (gone.length) {
        const box = el('div', null, 'tr-expired');
        box.append(el('b', `지워진 분산일 ${gone.length}개`));
        gone.forEach(x => {
          const why = x.expiredByFtd
            ? `${md(x.date)} 분산일(${pct(x.changePct)})은 ${md(x.expiredByFtd)} 팔로우스루데이(FTD)로 새 상승 추세가 시작돼 지웠습니다.`
            : x.expiredOn
            ? `${md(x.date)} 분산일(종가 ${fmt(x.close, 2)}, ${pct(x.changePct)})은 ${md(x.expiredOn)} 종가가 ${fmt(x.expiredClose, 2)}로 ${pct(x.expiredRisePct)} 올라 5% 기준을 넘겨서 지웠습니다.`
            : `${md(x.date)} 분산일(${pct(x.changePct)})은 그 뒤 지수가 그날 종가보다 5% 넘게 올라 지웠습니다.`;
          box.append(el('p', why));
        });
        c2.append(box);
      }
    });
    more.append(help(dist.note || ''));
    // '자세히 보기'는 카드를 아래로 늘리지 않고 큰 팝업으로 연다(2026-11-11 사용자 요청).
    const toggle = btn('자세히 보기 ⤢', false, null, 'tr-dist-toggle');
    toggle.setAttribute('aria-haspopup', 'dialog');
    toggle.onclick = () => openDistDialog(summary, more, market);
    c2.classList.add('tr-dist-card');
    c2.append(summary, toggle);
  } else { c2.append(el('p', '자료 없음')); c2.append(help(dist.note || '')); }
  // Breadth
  const br = w.breadth || {}, c3 = el('article', null, 'tr-card');
  c3.append(el('h3', '시장 체력 (50일선 위 종목 비율)'));
  if (br.status === 'OK') {
    const big = el('div', null, 'tr-big'); big.append(el('b', `${fmt(br.above50Pct, 0)}%`), el('span', `5일 ${br.above50Change5d > 0 ? '+' : ''}${fmt(br.above50Change5d, 0)}%p`, tone(br.above50Change5d))); c3.append(big);
    const s = br.series || [];
    // 판정 기준(60% 넘으면 좋음, 40% 아래면 나쁨)을 차트에 그대로 그린다. 기준값은 wamo_trend.weather 와 같다.
    c3.append(lineChart(s, { lines: [{ key: 'above50', label: '50일선 위', short: '50일', color: 'var(--green)' }, { key: 'above200', label: '200일선 위', short: '200일', color: '#9aacc3', dash: true }],
      bands: [{ from: 60, to: 100, cls: 'good', label: '60% 이상 · 건강' }, { from: 0, to: 40, cls: 'bad', label: '40% 미만 · 약한 시장' }],
      refs: [{ value: 60, cls: 'good', label: '60 건강' }, { value: 40, cls: 'bad', label: '40 약함' }] }));
    const lg = el('div', null, 'pc-legend small');
    [['var(--green)', `50일선 위 ${fmt(br.above50Pct, 0)}%`, ''], ['#9aacc3', `200일선 위 ${fmt(br.above200Pct, 0)}%`, 'dash']].forEach(([c, t, cls]) => { const k = el('span', null, `pc-key ${cls}`); const i = el('i'); i.style.background = c; k.append(i, el('b', t)); lg.append(k); });
    c3.append(lg);
  } else c3.append(el('p', '자료 없음'));
  c3.append(help(`이 비율이 60%를 넘으면 건강한 시장(초록 띠), 40% 아래면 약한 시장(붉은 띠)으로 봅니다. 지수는 오르는데 이 비율이 떨어지면 대형주 몇 개가 지수를 끌어올리고 있는 것입니다. 최근 ${(br.series || []).length}거래일 기록이고, 차트에 손가락을 대면 그날 값이 나옵니다.`));
  // Highs vs lows
  const hl = w.highsLows || {}, c4 = el('article', null, 'tr-card');
  c4.append(el('h3', '신고가 vs 신저가'));
  if (hl.status === 'OK') {
    const big = el('div', null, 'tr-big'); big.append(el('b', `${hl.newHighs}`, 'up'), el('span', '·'), el('b', `${hl.newLows}`, 'down')); c4.append(big);
    c4.append(mirrorBars(hl.series || [], { upKey: 'newHighs', downKey: 'newLows', upLabel: '신고가', downLabel: '신저가' }));
    const lg = el('div', null, 'pc-legend small');
    [['var(--up)', '위: 신고가 종목 수'], ['var(--down)', '아래: 신저가 종목 수']].forEach(([c, t]) => { const k = el('span', null, 'pc-key'); const i = el('i'); i.style.background = c; k.append(i, el('b', t)); lg.append(k); });
    c4.append(lg);
  } else c4.append(el('p', '자료 없음'));
  c4.append(help('최근 1년(252거래일) 최고가를 새로 쓴 종목과 최저가를 새로 쓴 종목이 날마다 몇 개였는지 비교합니다.'));
  grid.append(c1, c2, c3, c4);
  wrap.append(breadthCard(w.marketBreadth), factors, liquidityCard(b, market), ...(market === 'KR' ? [creditCard(b)] : market === 'US' ? [creditCardUS(b)] : []), grid, stageCard(w.stages));
  return wrap;
}

// ------------------------------------------------------------ market breadth (2026-11-28)
// 마켓 브레스: 지수가 오를 때 시장 속도 건강한지 52주 신고가 비율·ADL·200일선 위 종목 비율 세 가지로 짧게 본다.
// 자료가 아직 없는 판(병합 직후)이면 칸을 만들지 않는다.
const MB_MEAN = {
  nh: ['오늘 1년 최고가를 새로 쓴 종목의 비중입니다. 이 비율이 높을수록 시장을 이끄는 종목이 많습니다.',
    '52주 신고가 비율: 전체 종목 가운데 오늘 장중 고가가 지난 1년 최고가를 넘은 종목의 비중입니다. 지수는 신고가를 쓰는데 이 비율이 떨어지면 일부 종목만 오르고 있다고 봅니다.'],
  adl: ['매일 상승 종목 수에서 하락 종목 수를 빼고 계속 더해 그린 선입니다. 이 선이 오르면 여러 종목이 함께 오르고 있다고 봅니다.',
    'ADL(Advance-Decline Line, 등락주선): 매일 상승 종목 수에서 하락 종목 수를 빼고, 그 결과를 계속 더해 그린 선입니다. 지수는 대형주 몇 개에 끌려가기 쉽지만, ADL은 대형주든 소형주든 똑같이 한 종목으로 세기 때문에 시장 전체 분위기를 알 수 있습니다. 지수는 신고가를 쓰는데 ADL이 꺾이면 하락을 앞둔 경고 신호로 봅니다. 숫자는 최근 20거래일 동안 ADL이 오르내린 폭입니다.'],
  a200: ['장기 상승 추세(200일선 위)에 있는 종목의 비중입니다. 50%를 밑돌면 시장이 약하다고 봅니다.',
    '200일선 위 종목 비율: 종가가 200일 이동평균선 위에 있는 종목의 비중입니다. 장기 상승 추세를 지키는 종목이 얼마나 되는지 알 수 있습니다. 지수는 오르는데 이 비율이 떨어지면 일부 종목만 오르고 나머지는 추세가 꺾이고 있다고 봅니다.'],
};
// 누르거나(휴대폰) 마우스를 올리면(PC) 레이더 공통 용어 팝업으로 뜻이 나온다(2026-11-28 사용자 지적: title 말풍선은 눌러도 안 뜸)
addTerms({
  mbAll: ['마켓 브레스 · 시장 속 건강', '지수가 오른다고 해서 시장이 늘 건강한 것은 아닙니다. 대형주 몇 개가 지수를 끌어올리는 동안 나머지 종목은 빠질 수 있어서, 52주 신고가 비율과 ADL, 200일선 위 종목 비율을 같이 봐야 합니다. 최근 20거래일 동안 지수는 올랐는데 셋 가운데 둘 이상이 나빠졌으면 ‘속이 빈 상승’(다이버전스), 나빠진 지표 없이 둘 이상이 좋아졌으면 ‘고르게 상승’으로 판정합니다. 지수가 내렸을 때는 둘 이상이 좋아졌으면 ‘종목은 버티는 중’, 둘 이상이 나빠졌으면 ‘함께 하락’입니다. 지수는 거의 그대로인데 둘 이상이 나빠졌으면 ‘종목이 먼저 약세’로 표시합니다. 나머지는 ‘엇갈림’으로 표시합니다. 이 판정은 날씨 점수에 넣지 않습니다.'],
  mbNh: ['52주 신고가 비율', MB_MEAN.nh[1]],
  mbAdl: ['ADL · 등락주선', MB_MEAN.adl[1]],
  mbA200: ['200일선 위 종목 비율', MB_MEAN.a200[1]],
});
const MB_TONE = { DIVERGENCE: 'bad', WEAK: 'bad', HEALTHY: 'good', POSITIVE: 'good', MIXED: 'mid', UNKNOWN: '' };
function breadthCard(mb) {
  if (!mb || mb.status !== 'OK') return document.createDocumentFragment();
  const v = mb.verdict || {}, card = el('article', null, `tr-card tr-mb ${MB_TONE[v.key] || ''}`.trim());
  const head = el('div', null, 'tr-mb-head');
  const h3 = el('h3', '마켓 브레스 '); h3.append(helpButton('마켓 브레스', 'mbAll', true));
  head.append(h3, el('span', v.label || '—', 'tr-mb-tag'));
  if (isNum(mb.indexChangePct)) head.append(el('small', `지수 ${mb.lookback}일 ${pct(mb.indexChangePct)}`));
  card.append(head, el('p', v.text || '', 'tr-mb-text'));
  const arrow = d => d > 0 ? '↗' : d < 0 ? '↘' : d === 0 ? '→' : '';
  const rows = el('div', null, 'tr-mb-rows');
  // 지표마다 한 줄 뜻(늘 보임)과 마우스를 올리면 뜨는 긴 풀이(title)
  const row = (label, now, ago, dir, extra, [mean], key) => {
    const r = el('div', null, `tr-mb-row ${dir > 0 ? 'up' : dir < 0 ? 'down' : ''}`);
    r.append(helpButton(label, key), el('b', `${now} ${arrow(dir)}`.trim()), el('small', ago));
    if (extra) r.append(extra);
    r.append(el('em', mean, 'tr-mb-mean'));
    rows.append(r);
  };
  row('52주 신고가 비율', isNum(mb.newHighPct) ? `${fmt(mb.newHighPct)}%` : '—', isNum(mb.newHighPctAgo) ? `${mb.lookback}일 전 ${fmt(mb.newHighPctAgo)}%` : '', mb.newHighDir, null, MB_MEAN.nh, 'mbNh');
  const a = mb.adl || {};
  row('ADL', `${mb.lookback}일 ${a.change > 0 ? '+' : ''}${(a.change ?? 0).toLocaleString('ko-KR')}`, `오늘 상승 ${a.advances} · 하락 ${a.declines}`, a.dir, spark(a.series), MB_MEAN.adl, 'mbAdl');
  row('200일선 위 종목', isNum(mb.above200Pct) ? `${fmt(mb.above200Pct, 0)}%` : '—', isNum(mb.above200PctAgo) ? `${mb.lookback}일 전 ${fmt(mb.above200PctAgo, 0)}%` : '', mb.above200Dir, null, MB_MEAN.a200, 'mbA200');
  // 휴대폰에서도 짧게: 핵심 문장 한 줄만 보이고, 자세한 풀이(note)는 칸에 마우스를 올리면 나온다.
  card.append(rows, help(`지수가 오른다고 해서 시장이 늘 건강한 것은 아닙니다. 지수는 오르는데 셋 가운데 둘 이상이 나빠지면 ‘속이 빈 상승’으로 판정합니다. 종목 ${mb.denominator}개를 집계했습니다.`));
  return card;
}

// ------------------------------------------------------------ market stage distribution (2026-11-17)
// 시장 전체 종목의 Stage 1~4 비율. 날씨 점수에는 들어가지 않고 보여 주기만 한다.
const STAGE_COLOR = { 1: '#9aacc3', 2: 'var(--green)', 3: 'var(--bad)', 4: 'var(--down)' };
function stageCard(sd) {
  const card = el('article', null, 'tr-card tr-stage-card');
  card.append(el('h3', '스테이지 분포 (Stage 1~4)'));
  if (!sd || sd.status !== 'OK' || !Array.isArray(sd.stages)) { card.append(el('p', '자료 없음')); return card; }
  const by = Object.fromEntries(sd.stages.map(x => [x.stage, x]));
  card.append(el('p', stageVerdict(by), 'tr-stage-verdict'));
  const bar = el('div', null, 'tr-stage-bar');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', sd.stages.map(x => `Stage ${x.stage} ${fmt(x.pct)}%`).join(', '));
  sd.stages.forEach(x => { const seg = el('i'); seg.style.width = `${Math.max(0, x.pct || 0)}%`; seg.style.background = STAGE_COLOR[x.stage]; seg.title = `Stage ${x.stage} ${x.name} ${fmt(x.pct)}%`; bar.append(seg); });
  const boxes = el('div', null, 'tr-stage-boxes');
  sd.stages.forEach(x => {
    const box = el('div', null, `tr-stage-box s${x.stage}`);
    const head = el('span', null, 'tr-stage-name'); const dot = el('i'); dot.style.background = STAGE_COLOR[x.stage];
    head.append(dot, document.createTextNode(`Stage ${x.stage} · ${x.name}`));
    box.append(head, el('b', `${fmt(x.pct)}%`), el('span', `${x.count.toLocaleString('ko-KR')}종목`, 'tr-stage-sub'));
    if (isNum(x.change5d)) {
      // Stage 2가 늘거나 Stage 4가 줄면 좋은 쪽(초록), 반대면 나쁜 쪽(주황). Stage 1·3은 색 없이.
      const good = x.stage === 2 ? x.change5d > 0 : x.stage === 4 ? x.change5d < 0 : null;
      const cls = Math.abs(x.change5d) < 0.05 || good === null ? '' : good ? ' good' : ' bad';
      box.append(el('span', `5일 ${x.change5d > 0 ? '+' : ''}${fmt(x.change5d)}%p`, `tr-stage-sub tr-stage-chg${cls}`));
    }
    boxes.append(box);
  });
  const body = el('div', null, 'tr-stage-body'), left = el('div', null, 'tr-stage-left'), right = el('div', null, 'tr-stage-right');
  left.append(bar, boxes); body.append(left);
  const s = sd.series || [];
  if (s.length > 1) {
    const top = Math.min(100, Math.ceil(Math.max(...s.flatMap(p => [p.s2 || 0, p.s4 || 0])) / 20) * 20 || 100);
    right.append(lineChart(s, { lines: [{ key: 's2', label: 'Stage 2', color: STAGE_COLOR[2] }, { key: 's4', label: 'Stage 4', color: STAGE_COLOR[4], dash: true }], max: top }));
    const lg = el('div', null, 'pc-legend small');
    [[STAGE_COLOR[2], 'Stage 2 비율 (최근 60거래일)', ''], [STAGE_COLOR[4], 'Stage 4 비율', 'dash']].forEach(([c, t, cls]) => { const k = el('span', null, `pc-key ${cls}`); const i = el('i'); i.style.background = c; k.append(i, el('b', t)); lg.append(k); });
    right.append(lg); body.append(right);
  }
  card.append(body);
  card.append(help(`200일 이력이 있는 ${sd.denominator.toLocaleString('ko-KR')}종목 기준입니다. 시장 날씨 점수에는 넣지 않았습니다.`));
  if (sd.note) {
    const more = el('details', null, 'tr-stage-rule');
    more.append(el('summary', '단계 기준 보기'), el('p', sd.note, 'tr-help'));
    card.append(more);
  }
  return card;
}

// 한 줄 결론: Stage 2와 Stage 4 중 어느 쪽이 많은지, 5일 동안 어느 쪽으로 움직였는지.
function stageVerdict(by) {
  const s2 = by[2]?.pct, s4 = by[4]?.pct;
  if (!isNum(s2) || !isNum(s4)) return '';
  const gap = s2 - s4;
  const lead = gap >= 10 ? '상승 추세 종목이 하락 추세보다 확실히 많습니다.'
    : gap >= 2 ? '상승 추세 종목이 하락 추세보다 조금 많습니다.'
    : gap > -2 ? '상승 추세와 하락 추세 종목 수가 비슷합니다.'
    : gap > -10 ? '하락 추세 종목이 상승 추세보다 조금 많습니다.'
    : '하락 추세 종목이 상승 추세보다 훨씬 많습니다. 약한 시장입니다.';
  const d2 = by[2]?.change5d, d4 = by[4]?.change5d;
  let move = '';
  if (isNum(d2) && isNum(d4)) {
    if (d2 - d4 >= 2) move = ' 최근 5일 동안 상승 추세로 넘어가는 종목이 늘고 있습니다.';
    else if (d4 - d2 >= 2) move = ' 최근 5일 동안 하락 추세로 넘어가는 종목이 늘고 있습니다.';
  }
  return lead + move;
}

// ------------------------------------------------------------ market turnover (liquidity)
const SVGNS = 'http://www.w3.org/2000/svg';
function node(tag, attrs = {}, parent) { const n = document.createElementNS(SVGNS, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); if (parent) parent.append(n); return n; }
function text(parent, x, y, value, attrs = {}) { const t = node('text', { x, y, ...attrs }, parent); t.textContent = value; return t; }
const TONE = { 1: 'good', 0: 'mid', '-1': 'bad' };
let lqPick = {};   // which index the card shows, per market (in-memory)
// 거래량·거래대금 그래프 기간 (2026-12-03 사용자 요청: 60거래일보다 길게). 자료는 최대 250거래일.
const LQ_RANGES = [['3M', '3개월', 60], ['6M', '6개월', 120], ['1Y', '1년', 250]];
let lqRange = '6M';
const lqSlice = series => series.slice(-(LQ_RANGES.find(r => r[0] === lqRange) || LQ_RANGES[1])[2]);
// 거래대금 단위: 한국·일본은 조, 미국·대만은 억
const MONEY = { KR: [1e12, '조 원', 1], US: [1e8, '억 달러', 0], JP: [1e12, '조 엔', 1], TW: [1e8, '억 대만달러', 0] };
const money = (v, market) => { const [div, unit, d] = MONEY[market] || MONEY.US; return isNum(v) ? `${fmt(v / div, d)}${unit}` : '—'; };
function niceStep(max, ticks = 4) {
  const raw = max / ticks, mag = 10 ** Math.floor(Math.log10(raw || 1)), f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}
function dateMarks(svg, series, x, y, narrow) {
  const n = series.length, yearSpan = series[0].date.slice(0, 4) !== series[n - 1].date.slice(0, 4);
  const marks = narrow ? [0, Math.floor((n - 1) / 2), n - 1] : [0, Math.floor((n - 1) / 4), Math.floor((n - 1) / 2), Math.floor(3 * (n - 1) / 4), n - 1];
  marks.forEach((k, j) => text(svg, x(k), y, yearSpan && (j === 0 || j === marks.length - 1) ? `${series[k].date.slice(2, 4)}.${+series[k].date.slice(5, 7)}.${+series[k].date.slice(8, 10)}` : md(series[k].date), { class: 'pc-axis', 'text-anchor': j === 0 ? 'start' : j === marks.length - 1 ? 'end' : 'middle' }));
}
// 화면 속 종목 거래대금 합. 막대 = 그날 거래대금(색은 지수 방향), 주황 선 = 20일 평균.
function turnoverChart(series, market) {
  const narrow = window.innerWidth < 760;
  const W = narrow ? phoneW(420) : 1000, H = narrow ? Math.round(240 * W / 420) : 210, pad = { l: 6, r: narrow ? 58 : 84, t: 10, b: 22 }, plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b;
  const [div, unit, d] = MONEY[market] || MONEY.US;
  const n = series.length, slot = plotW / n, bw = Math.max(1, slot * 0.66);
  const max = Math.max(...series.map(p => Math.max(p.value || 0, p.avg20 || 0))) / div;
  const step = niceStep(max), top = Math.ceil(max / step) * step || 1;
  const x = k => pad.l + slot * (k + 0.5), y = v => pad.t + (1 - v / div / top) * plotH;
  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pc-svg lq-svg', role: 'img', 'aria-label': `최근 ${n}거래일 화면 속 종목 거래대금 (${unit})` });
  for (let t = step; t <= top + 1e-9; t += step) {
    node('line', { x1: pad.l, x2: pad.l + plotW, y1: y(t * div), y2: y(t * div), class: 'pc-grid' }, svg);
    text(svg, W - pad.r + 6, y(t * div) + 4, `${fmt(t, step < 1 ? 1 : 0)}${unit.split(' ')[0]}`, { class: 'pc-axis' });
  }
  const axisY = H - pad.b; node('line', { x1: pad.l, x2: pad.l + plotW, y1: axisY, y2: axisY, class: 'pc-baseline' }, svg);
  series.forEach((p, k) => { if (isNum(p.value)) { const r = node('rect', { x: x(k) - bw / 2, y: y(p.value), width: bw, height: Math.max(1, axisY - y(p.value)), class: `lq-bar ${p.up ? 'up' : 'down'}` }, svg); const tt = node('title', {}, r); tt.textContent = `${p.date} ${money(p.value, market)}${isNum(p.x50) ? ` · 50일 평균의 ${fmt(p.x50, 2)}배` : ''}`; } });
  const pts = series.map((p, k) => isNum(p.avg20) ? `${x(k)},${y(p.avg20)}` : null).filter(Boolean);
  if (pts.length > 1) node('polyline', { points: pts.join(' '), stroke: MA.find(m => m.n === 20)?.color || '#f0a35a', class: 'pc-ma lq-avg' }, svg);
  dateMarks(svg, series, x, axisY + 15, narrow);
  return svg;
}

function volumeChart(series) {
  // 60 bars = index official volume as a multiple of its 50-day average (units differ by index).
  // Colour = index up/down that day; orange line = 20-day average ÷ 50-day average; dashed = 1.0 (normal).
  const narrow = window.innerWidth < 760;
  const W = narrow ? phoneW(420) : 1000, H = narrow ? Math.round(240 * W / 420) : 210, pad = { l: 6, r: narrow ? 46 : 58, t: 10, b: 22 }, plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b;
  const n = series.length, slot = plotW / n, bw = Math.max(1, slot * 0.66);
  const top = Math.max(2, Math.ceil(Math.max(...series.map(p => p.x50 || 0)) * 2) / 2);
  const x = k => pad.l + slot * (k + 0.5), y = v => pad.t + (1 - v / top) * plotH;
  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pc-svg lq-svg', role: 'img', 'aria-label': `최근 ${n}거래일 지수 거래량 (50일 평균 대비 배수)` });
  for (let t = 0.5; t <= top + 1e-9; t += 0.5) {
    node('line', { x1: pad.l, x2: pad.l + plotW, y1: y(t), y2: y(t), class: t === 1 ? 'pc-grid lq-one' : 'pc-grid' }, svg);
    text(svg, W - pad.r + 6, y(t) + 4, `${fmt(t, 1)}배`, { class: t === 1 ? 'pc-axis lq-one-label' : 'pc-axis' });
  }
  const axisY = H - pad.b; node('line', { x1: pad.l, x2: pad.l + plotW, y1: axisY, y2: axisY, class: 'pc-baseline' }, svg);
  series.forEach((p, k) => { if (isNum(p.x50)) { const r = node('rect', { x: x(k) - bw / 2, y: y(p.x50), width: bw, height: Math.max(1, axisY - y(p.x50)), class: `lq-bar ${p.up ? 'up' : 'down'}` }, svg); const tt = node('title', {}, r); tt.textContent = `${p.date} · 50일 평균의 ${fmt(p.x50, 2)}배`; } });
  const pts = series.map((p, k) => isNum(p.avg20x50) ? `${x(k)},${y(p.avg20x50)}` : null).filter(Boolean);
  if (pts.length > 1) node('polyline', { points: pts.join(' '), stroke: MA.find(m => m.n === 20)?.color || '#f0a35a', class: 'pc-ma lq-avg' }, svg);
  dateMarks(svg, series, x, axisY + 15, narrow);
  return svg;
}

// Yahoo의 최신일 지수 거래량은 장 마감 직후 '확정 전' 값이라 다음 날 더 크게 고쳐져요.
// 전날도 확정 전 값 기준으로 맞춰 비교했다는 걸 알려 줌.
// 책의 표: 25거래일 안 분산일 누적 횟수에 따른 시장 상태와 대응
// 여기서는 분산일이 말해 주는 사실만 적는다. 살지 말지는 '오늘의 결론'(verdict.mjs) 하나만 말한다(2026-12-23). 횟수별 대응은 아래 표에 그대로 있다.
const STAGE_FACT = { HEALTHY: '기관이 크게 판 날이 거의 없었습니다', CAUTION: '기관이 판 날이 조금씩 쌓이고 있습니다', WARNING: '기관이 판 날이 잦아졌습니다', DANGER: '기관이 자주 팔고 있습니다' };
const STAGE_TONE = { HEALTHY: 'good', CAUTION: 'mid', WARNING: 'warn', DANGER: 'bad' };
function stageHead(st, count, corrHealthy = false) {
  const head = el('p', null, `tr-stage-now ${corrHealthy ? 'mid' : STAGE_TONE[st.key]}`);
  head.append(el('b', `지금 ${count}번 · ${corrHealthy ? '조정 중' : st.label}`), el('span', corrHealthy ? '분산일은 적지만, 지수가 크게 내린 뒤라 이것만 보고 안심하기는 이릅니다' : STAGE_FACT[st.key] || st.action));
  return head;
}
function stageLadder(st, count, corrHealthy = false, withHead = true) {
  const box = el('div', null, 'tr-stage');
  if (withHead) box.append(stageHead(st, count, corrHealthy));
  if (st.bumped) box.append(el('p', `⚠ ${st.reason}`, 'tr-stage-bump'));
  const ladder = el('div', null, 'tr-stage-ladder');
  (st.ladder || []).forEach(x => {
    const cell = el('div', null, `tr-stage-step ${STAGE_TONE[x.key]}${x.key === st.key ? ' on' : ''}`);
    cell.append(el('b', x.range), el('strong', x.label), el('span', x.action));
    ladder.append(cell);
  });
  box.append(ladder, el('p', '꼭 지켜야 하는 기준은 아니고 참고선입니다. 숫자가 쌓였다고 바로 다 팔기보다, 보유 종목에서도 매도 신호가 같이 나오는지 확인하고 판단하는 편이 낫습니다.', 'tr-help'));
  return box;
}
// 보조 신호: 올랐는데 거래량이 줄어든 날 (분산일로 세지는 않음)
function thinRallyLine(t) {
  const p = el('p', null, `tr-thin ${t.warn ? 'warn' : ''}`);
  p.append(el('b', '보조 신호 · 거래량 줄며 오른 날'),
    el('span', `최근 5거래일 상승 ${t.upDays5}일 중 ${t.thinDays5}일 · 25거래일 상승 ${t.upDays}일 중 ${t.thinDays}일`),
    el('em', t.warn ? '매수세가 약해지고 있습니다. 분산일과 같이 나오면 더 조심해야 합니다' : '오르는 날 거래량이 대체로 받쳐 줍니다'));
  return p;
}
function prelimNote(p, sched) {
  const when = sched ? ' 저녁 6시 10분에 확정 값으로 다시 계산합니다.' : ' 확정되면 다시 계산합니다.';
  return el('p', `ⓘ ${md(p.date)} 거래량은 아직 확정 전입니다. 전날 거래량이 확정되면서 ${fmt(p.scale, 2)}배로 늘어서, 이날 거래량도 그만큼 늘려 잡고 비교했습니다.${when}`, 'tr-prelim');
}
function confirmedNote(c) {
  return el('p', `✓ ${md(c.date)} 거래량은 확정 값입니다 (처음 나온 값의 ${fmt(c.scale, 2)}배). 확정 값으로 다시 계산했습니다.`, 'tr-prelim ok');
}
// 미국 지수 거래량이 언제 확정되는지: 저녁 확인 기록이 쌓여 맞다고 나올 때만 '저녁 6시면 확정'이라고 씀
function scheduleNote(s) {
  if (!s) return null;
  const head = '미국 지수 거래량은 장이 끝난 직후(한국 시간 아침)엔 확정 전 값이 먼저 나오고, 한국 시간 오후에 확정 값으로 바뀝니다. 그래서 아침에 한 번 계산하고, 저녁 6시 10분에 확정 값으로 한 번 더 계산합니다.';
  const tail = s.verified
    ? ` 실제로 최근 ${s.checks}번 중 ${s.confirmedAtFirst}번은 저녁 6시 10분 확인 때 이미 확정돼 있었습니다. 아직이면 밤 9시 10분에 한 번 더 봅니다.`
    : ` 저녁 6시 10분이면 확정되는지 기록을 모으는 중입니다 (지금까지 ${s.checks}번 중 ${s.confirmedAtFirst}번 확정). 아직이면 밤 9시 10분에 한 번 더 봅니다.`;
  return el('p', head + tail, 'tr-help lq-schedule');
}
function liquidityCard(b, market) {
  const q = b.liquidity, card = el('article', null, 'tr-card lq-card');
  card.append(el('h3', '시장 거래량 (거래소 전체 · 돈의 흐름)'));
  const groups = q?.groups || [];
  if (!q || q.status !== 'OK' || !groups.length) { card.append(el('p', q?.note || '거래량 자료는 다음 자동 갱신 때 채워집니다.', 'tr-help')); return card; }
  // 1. one verdict per index, side by side — the conclusion comes first
  const verdicts = el('div', null, 'lq-verdicts');
  groups.forEach(g => {
    const v = el('div', null, `lq-verdict ${TONE[g.score]}`);
    const top = el('div', null, 'lq-verdict-top');
    top.append(el('span', g.label, 'lq-verdict-index'), el('span', '5일 판정', 'lq-verdict-kind'), el('strong', g.trend.label));
    if (g.liquidity.key !== 'NORMAL') top.append(el('span', g.liquidity.label, `lq-pill ${TONE[g.liquidity.score]}`));
    // The last session on its own line, with its date, so a big up day never looks contradicted by the 5-day verdict.
    const d = g.today || {}, dayUp = isNum(d.changePct) && d.changePct > 0, dayDown = isNum(d.changePct) && d.changePct < 0;
    const heavy = isNum(d.vsAvg50) && d.vsAvg50 >= 1;
    const dayWord = dayUp ? (heavy ? '거래량 실린 상승' : '거래량 적은 반등') : dayDown ? (heavy ? '거래량 실린 하락' : '거래량 적은 하락') : '보합';
    const dayTone = dayUp ? (heavy ? 'good' : 'mid') : dayDown ? (heavy ? 'bad' : 'mid') : 'mid';
    const day = el('div', null, 'lq-verdict-line');
    day.append(el('b', `${md(g.asOf)} 하루`), el('span', `지수 ${pct(d.changePct)} · 거래량 50일 평균의 ${fmt(d.vsAvg50, 2)}배`), el('em', dayWord, `lq-day ${dayTone}`));
    const five = el('div', null, 'lq-verdict-line');
    five.append(el('b', '최근 5거래일'), el('span', `지수 ${pct(g.trend.priceChange5dPct)} (5거래일 전 종가 대비) · 거래량 ${pct(g.trend.flowChange5dPct)} (그 전 5일 평균 대비)`));
    v.append(top, day, five, el('p', g.trend.text));
    if (g.volumePrelim) v.append(prelimNote(g.volumePrelim, b.volumeSchedule));
    else if (g.volumeConfirmed) v.append(confirmedNote(g.volumeConfirmed));
    verdicts.append(v);
  });
  card.append(verdicts);
  // 2. pick an index for the detail
  const key = groups.some(g => g.key === lqPick[market]) ? lqPick[market] : groups[0].key;
  const g = groups.find(x => x.key === key);
  const detail = el('div', null, 'lq-detail');
  const headRow = el('div', null, 'lq-detail-head');
  if (groups.length > 1) {
    const seg = el('div', null, 'rail-seg lq-seg'); seg.setAttribute('aria-label', '지수 고르기');
    groups.forEach(x => { const bt = btn(x.label, x.key === key, () => { lqPick[market] = x.key; card.replaceWith(liquidityCard(b, market)); }); bt.setAttribute('aria-pressed', String(x.key === key)); seg.append(bt); });
    headRow.append(seg);
  }
  const tv = el('div', null, 'tr-big'); tv.append(el('b', `${fmt(g.today.vsAvg50, 2)}배`), el('span', `${md(g.asOf)} ${g.label} 거래량 · 50일 평균 대비 · 20일 평균의 ${fmt(g.today.vsAvg20, 2)}배${g.today.surge ? ' · 급증' : ''}`));
  headRow.append(tv);
  const rng = el('div', null, 'rail-seg lq-seg lq-range'); rng.setAttribute('aria-label', '그래프 기간');
  LQ_RANGES.forEach(([k, label]) => { const bt = btn(label, k === lqRange, () => { lqRange = k; card.replaceWith(liquidityCard(b, market)); }); bt.setAttribute('aria-pressed', String(k === lqRange)); rng.append(bt); });
  headRow.append(rng);
  const vser = lqSlice(g.series || []);
  detail.append(headRow, el('h4', `${g.label} 거래량 · 50일 평균 대비 배수`, 'lq-sub lq-chart-title'), volumeChart(vser));
  const legend = (items, hint) => {
    const lg = el('div', null, 'pc-legend small');
    items.forEach(([c, tx]) => { const k = el('span', null, 'pc-key'); const i = el('i'); i.style.background = c; k.append(i, el('b', tx)); lg.append(k); });
    lg.append(el('span', hint, 'pc-hint'));
    return lg;
  };
  const ma20 = MA.find(m => m.n === 20)?.color || '#f0a35a';
  detail.append(legend([['var(--up)', '지수 오른 날'], ['var(--down)', '지수 내린 날'], [ma20, '20일 평균'], ['#8aa0b9', '점선 1.0배 = 50일 평균']],
    `${g.label} 공식 거래량 (거래소 전체) · 최근 ${vser.length}거래일`));
  // 거래대금: 거래소 전체 공식 숫자는 받지 않아서 그 지수에 상장된 화면 속 종목의 (종가 × 거래량) 합
  const to = g.turnover;
  if (to && (to.series || []).length > 1) {
    const tser = lqSlice(to.series);
    const th = el('div', null, 'tr-big lq-turnover-big');
    th.append(el('b', money(to.value, market)), el('span', `${md(to.asOf)} ${g.label} 화면 속 ${to.members}종목 거래대금 · 50일 평균의 ${fmt(to.vsAvg50, 2)}배 · 20일 평균의 ${fmt(to.vsAvg20, 2)}배`));
    detail.append(el('h4', `${g.label} 거래대금 · 화면 속 종목 합`, 'lq-sub lq-chart-title'), th, turnoverChart(tser, market));
    const short = tser.length < (LQ_RANGES.find(r => r[0] === lqRange) || [])[2];
    detail.append(legend([['var(--up)', '지수 오른 날'], ['var(--down)', '지수 내린 날'], [ma20, '20일 평균']],
      `종가 × 거래량 합 · 최근 ${tser.length}거래일${short ? ' (종목 이력이 여기까지라 더 길게는 못 그립니다)' : ''}`));
  }
  // 3. tiles: liquidity (exchange-wide), up/down money (screened stocks), selling climax
  const tiles = el('div', null, 'lq-tiles');
  const lq = g.liquidity, t2 = el('div', null, `lq-tile ${TONE[lq.score]}`);
  t2.append(el('span', '유동성 · 20일 ÷ 50일 평균 거래량', 'lq-tile-label'), el('strong', lq.label), el('small', isNum(lq.ratio20to50) ? `${fmt(lq.ratio20to50 * 100, 0)}% · 거래소 전체` : '—'), el('p', lq.text));
  tiles.append(t2);
  const ud = g.upDown;
  if (ud) {
    const udTone = isNum(ud.avg10) ? (ud.avg10 >= 1.2 ? 'good' : ud.avg10 <= 0.8 ? 'bad' : 'mid') : 'mid';
    const t1 = el('div', null, `lq-tile ${udTone}`);
    t1.append(el('span', '상승 ÷ 하락 거래대금 · 화면 속 종목', 'lq-tile-label'), el('strong', isNum(ud.today) ? `${fmt(ud.today, 2)}배` : '—'),
      el('small', `오늘 · 최근 10일 평균 ${isNum(ud.avg10) ? fmt(ud.avg10, 2) + '배' : '—'} · 돈 들어온 날 ${ud.inflowDays10}/10 · ${g.members}종목`),
      el('p', '오른 종목에 몰린 돈을 내린 종목에 몰린 돈으로 나눈 값으로, 1보다 크면 돈이 들어온 날입니다. 지수는 오르는데 계속 1 아래면 대형주 몇 개가 지수를 끌어올리고 있는 것입니다.'));
    tiles.append(t1);
  }
  if (g.sellingClimax) {
    const sc = g.sellingClimax, t3 = el('div', null, 'lq-tile lead');
    t3.append(el('span', '셀링 클라이맥스 · 바닥 후보', 'lq-tile-label'), el('strong', `${md(sc.date)} · ${pct(sc.changePct)}`),
      el('small', `그날 거래량 50일 평균의 ${fmt(sc.valueVsAvg50, 1)}배 · 1년 최대 · 그 뒤 ${pct(sc.sinceThenPct)}`),
      el('p', '급락하면서 1년 중 가장 많이 거래된 날입니다. 공포 매도가 한꺼번에 나온 흔적이라 바닥 후보로 보고, FTD가 나오는지 기다립니다.'));
    tiles.append(t3);
  }
  detail.append(tiles);
  card.append(detail);
  // 4. money-flow industries (screened stocks, whole market)
  const ind = q.industries || {};
  if ((ind.inflow || []).length || (ind.outflow || []).length) {
    const flow = el('div', null, 'lq-flow');
    const col = (title, items, cls) => {
      const c = el('div', null, `lq-flow-col ${cls}`); c.append(el('b', title));
      if (!items.length) c.append(el('small', '해당 없음'));
      items.slice(0, 5).forEach(it => {
        const row = el('div', null, 'lq-flow-row');
        const mark = it.flow === 'IN' ? ' 💰' : it.flow === 'OUT' ? ' ⬇' : '';
        row.append(el('span', `${it.label || it.name}${mark}`, 'lq-flow-name'), el('span', `${it.shareChangePp > 0 ? '+' : ''}${fmt(it.shareChangePp, 1)}%p`, 'lq-flow-delta'), el('span', `비중 ${fmt(it.sharePct, 1)}%`, 'lq-flow-share'), el('span', `5일 ${pct(it.return5d)}`, tone(it.return5d)));
        row.title = `${it.label || it.name}${it.flow === 'IN' ? ' · 돈 몰림(5일·20일 비중과 20일 가격이 모두 위)' : it.flow === 'OUT' ? ' · 돈 빠짐(5일·20일 비중과 20일 가격이 모두 아래)' : ''}${it.share20ChangePp != null ? ` · 20일 비중 ${it.share20ChangePp > 0 ? '+' : ''}${fmt(it.share20ChangePp, 1)}%p · 20일 ${pct(it.return20d)}` : ''}`;
        c.append(row);
      });
      return c;
    };
    flow.append(col('거래 비중이 늘어난 업종', ind.inflow || [], 'in'), col('거래 비중이 줄어든 업종', ind.outflow || [], 'out'));
    card.append(el('h4', '업종 거래대금 비중 · 최근 5일 변화 (화면 속 종목)', 'lq-sub'), flow);
    card.append(help('한 주 움직임이라 이것만으로 돈이 들어오고 나갔다고 보지는 않습니다. 20일 비중과 20일 가격까지 같은 쪽으로 움직인 업종에만 💰(돈 몰림)이나 ⬇(돈 빠짐)을 붙였습니다. 비중이 늘면서 값도 오르는 업종이 선도업종 후보입니다.'));
  }
  card.append(help(q.note || ''));
  if (market === 'US') { const sn = scheduleNote(b.volumeSchedule); if (sn) card.append(sn); }
  return card;
}

// ------------------------------------------------------------ 신용잔고와 반대매매 (한국, 금융투자협회)
// 2026-11-11 사용자 요청. 파란 선 = 신용융자 잔고(조 원, 오른쪽 눈금), 막대 = 반대매매 금액(억 원, 왼쪽 눈금),
// 주황 막대 = 그날 반대매매가 직전 20거래일 평균의 1.5배 이상(급증일). 코스피 겹쳐 보기는 회색 점선(눈금 없음).
let crRange = '1Y', crKospi = false;
const jo = v => isNum(v) ? fmt(v / 10000, 1) : '—';   // 억 원 → 조 원
const eokStr = v => isNum(v) ? `${Math.round(v).toLocaleString('ko-KR')}억 원` : '—';
function creditChart(series, showKospi, onPick) {
  const narrow = window.innerWidth < 760;
  const W = narrow ? phoneW(420) : 1000, H = narrow ? Math.round(260 * W / 420) : 280, pad = { l: narrow ? 40 : 52, r: narrow ? 40 : 52, t: 26, b: 24 };
  const plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b, n = series.length, slot = plotW / n, bw = Math.max(1, slot * 0.7);
  const fMax = Math.max(100, ...series.map(p => p.forced || 0));
  const step = fMax > 1200 ? 400 : fMax > 600 ? 200 : 100, fTop = Math.ceil(fMax / step) * step;
  const cs = series.map(p => p.credit).filter(isNum), cLo = Math.min(...cs), cHi = Math.max(...cs);
  const cStep = (cHi - cLo) / 10000 > 8 ? 40000 : 20000;
  const cMin = Math.floor(cLo / cStep) * cStep, cMax = Math.max(cMin + cStep, Math.ceil(cHi / cStep) * cStep);
  const x = k => pad.l + slot * (k + 0.5), yF = v => pad.t + (1 - v / fTop) * plotH, yC = v => pad.t + (1 - (v - cMin) / (cMax - cMin)) * plotH;
  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pc-svg cr-svg', role: 'img', 'aria-label': '신용융자 잔고와 반대매매 금액' });
  for (let t = 0; t <= fTop + 1e-9; t += step) {
    node('line', { x1: pad.l, x2: pad.l + plotW, y1: yF(t), y2: yF(t), class: 'pc-grid' }, svg);
    text(svg, pad.l - 6, yF(t) + 4, t.toLocaleString('ko-KR'), { class: 'pc-axis', 'text-anchor': 'end' });
  }
  for (let t = cMin; t <= cMax + 1e-9; t += cStep) text(svg, W - pad.r + 6, yC(t) + 4, fmt(t / 10000, 0), { class: 'pc-axis cr-axis-credit' });
  text(svg, pad.l - 6, 11, '억 원', { class: 'pc-axis cr-unit', 'text-anchor': 'end' });
  text(svg, W - pad.r + 6, 11, '조 원', { class: 'pc-axis cr-unit cr-axis-credit' });
  series.forEach((p, k) => { if (isNum(p.forced) && p.forced > 0) node('rect', { x: x(k) - bw / 2, y: yF(p.forced), width: bw, height: Math.max(1, yF(0) - yF(p.forced)), class: `cr-bar${p.spike ? ' spike' : ''}` }, svg); });
  const line = series.map((p, k) => isNum(p.credit) ? `${x(k)},${yC(p.credit)}` : null).filter(Boolean);
  if (line.length > 1) node('polyline', { points: line.join(' '), class: 'cr-credit' }, svg);
  if (showKospi) {
    const ks = series.map(p => p.kospi).filter(isNum);
    if (ks.length > 1) {
      const kLo = Math.min(...ks), kHi = Math.max(...ks), yK = v => pad.t + 6 + (1 - (v - kLo) / ((kHi - kLo) || 1)) * (plotH - 12);
      const pts = series.map((p, k) => isNum(p.kospi) ? `${x(k)},${yK(p.kospi)}` : null).filter(Boolean);
      node('polyline', { points: pts.join(' '), class: 'cr-kospi' }, svg);
    }
  }
  const marks = narrow ? [0, Math.floor((n - 1) / 2), n - 1] : [0, Math.floor((n - 1) / 4), Math.floor((n - 1) / 2), Math.floor(3 * (n - 1) / 4), n - 1];
  marks.forEach((k, j) => text(svg, x(k), H - 6, crRange === '1Y' ? md(series[k].date) : series[k].date.slice(2, 7).replace('-', '.'), { class: 'pc-axis', 'text-anchor': j === 0 ? 'start' : j === marks.length - 1 ? 'end' : 'middle' }));
  const cursor = node('line', { x1: 0, x2: 0, y1: pad.t, y2: pad.t + plotH, class: 'cr-cursor', visibility: 'hidden' }, svg);
  const hit = node('rect', { x: pad.l, y: pad.t, width: plotW, height: plotH, fill: 'transparent', class: 'cr-hit' }, svg);
  const pick = e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W;
    const k = Math.max(0, Math.min(n - 1, Math.floor((px - pad.l) / slot)));
    cursor.setAttribute('x1', x(k)); cursor.setAttribute('x2', x(k)); cursor.setAttribute('visibility', 'visible');
    onPick(series[k]);
  };
  hit.addEventListener('pointermove', pick); hit.addEventListener('pointerdown', pick);
  hit.addEventListener('pointerleave', () => { cursor.setAttribute('visibility', 'hidden'); onPick(series[n - 1]); });
  return svg;
}
function creditCard(b) {
  const c = b.credit, card = el('article', null, 'tr-card lq-card cr-card');
  card.append(el('h3', '신용잔고와 반대매매 (빚투가 얼마나 쌓였고, 얼마나 강제로 팔렸나)'));
  if (!c || c.status !== 'OK') { card.append(el('p', c?.note || '신용잔고·반대매매 자료는 다음 자동 갱신 때 채워집니다.', 'tr-help')); return card; }
  if (c.staleNote) card.append(el('p', `⚠ ${c.staleNote}`, 'tr-help cr-stale'));
  const L = c.latest || {}, peak = c.creditPeak;
  const chips = el('div', null, 'cr-chips');
  const chip = (title, value, sub, cls = '') => { const d = el('div', null, `cr-chip ${cls}`); d.append(el('span', title), el('strong', value), el('small', sub)); chips.append(d); };
  chip(`반대매매 · ${md(c.asOf)}`, eokStr(L.forced), isNum(L.ratio) ? `직전 20거래일 평균 ${eokStr(L.avg20)}의 ${fmt(L.ratio, 2)}배${L.spike ? ' · 급증' : ''}` : '평균 계산 전', L.spike ? 'warn' : '');
  chip('신용융자 잔고', `${jo(L.credit)}조 원`, `20거래일 ${pct(c.credit20dChangePct)}${peak && isNum(L.credit) ? ` · ${md(peak.date)} 고점 ${jo(peak.credit)}조 대비 ${pct((L.credit / peak.credit - 1) * 100)}` : ''}`, c.credit20dChangePct <= -10 ? 'down' : c.credit20dChangePct >= 10 ? 'up' : '');
  chip('최근 1년 반대매매 급증일', `${c.yearSpikeDays}일`, `거래한 ${c.yearDays}일 중 · 최근 20거래일 중 ${c.recentSpikeDays}일`, c.recentSpikeDays >= 5 ? 'warn' : '');
  card.append(chips);
  const tools = el('div', null, 'cr-tools');
  const holder = el('div', null, 'cr-chart'), readout = el('p', null, 'cr-readout');
  const show = p => {
    readout.replaceChildren(el('b', p.date.replace(/-/g, '.')), el('span', `반대매매 ${eokStr(p.forced)}${isNum(p.ratio) ? ` (20일 평균의 ${fmt(p.ratio, 2)}배)` : ''}`, p.spike ? 'warn' : ''),
      el('span', `신용잔고 ${jo(p.credit)}조 원 (코스피 ${jo(p.creditKospi)} · 코스닥 ${jo(p.creditKosdaq)})`), el('span', `미수금 ${eokStr(p.misu)} · 반대매매 비중 ${isNum(p.forcedPct) ? fmt(p.forcedPct, 1) + '%' : '—'}`),
      ...(crKospi && isNum(p.kospi) ? [el('span', `코스피 ${fmt(p.kospi, 2)}`)] : []));
  };
  const draw = () => {
    const all = c.series || [], cut = new Date(c.asOf); cut.setFullYear(cut.getFullYear() - 1);
    const s = crRange === '1Y' ? all.filter(p => p.date > cut.toISOString().slice(0, 10)) : all;
    holder.replaceChildren(creditChart(s, crKospi, show)); show(s[s.length - 1]);
    tools.querySelectorAll('button').forEach(t => t.classList.toggle('active', t.dataset.k === crRange || (t.dataset.k === 'kospi' && crKospi)));
  };
  [['1Y', '1년'], ['3Y', '3년']].forEach(([k, label]) => { const t = btn(label, false, () => { crRange = k; draw(); }); t.dataset.k = k; tools.append(t); });
  const kb = btn('+ 코스피 겹쳐 보기', false, () => { crKospi = !crKospi; kb.textContent = crKospi ? '− 코스피 빼기' : '+ 코스피 겹쳐 보기'; draw(); }, 'cr-kospi-btn'); kb.dataset.k = 'kospi'; tools.append(kb);
  const lg = el('div', null, 'pc-legend small');
  [['cr-key-credit', '신용융자 잔고 (조 원, 오른쪽)'], ['cr-key-bar', '반대매매 금액 (억 원, 왼쪽)'], ['cr-key-spike', `20일 평균의 ${c.spikeRatio}배 이상 (급증)`], ['cr-key-kospi', '코스피 (겹쳐 보기, 눈금 없음)']].forEach(([cls, t]) => { const k = el('span', null, `pc-key ${cls}`); k.append(el('i'), el('b', t)); lg.append(k); });
  card.append(tools, lg, holder, readout);
  card.append(help('신용융자는 증권사에서 돈을 빌려 산 주식(빚투)의 잔고입니다. 반대매매는 빌린 돈이나 미수(외상으로 산 주식) 대금을 제때 못 갚아 증권사가 강제로 판 금액입니다. 주가가 급히 빠지면 반대매매가 몰리고, 그 매도가 다시 지수를 누르기도 합니다. 반대매매 급증이 몇 번 몰려 나온 뒤 잦아들면 빚이 정리됐다는 신호로 보기도 합니다.'));
  card.append(el('p', `자료: ${c.source} · ${c.note}`, 'tr-help cr-source'));
  draw();
  return card;
}

// ------------------------------------------------------------ 미국: 신용잔고(FINRA, 월별)와 투매일(S&P 500)
// 2026-11-11 사용자 요청. 미국은 반대매매 금액이 공개되지 않아 막대는 S&P 500 하락폭, 주황은 투매일
// (하루 -2% 이상 + 거래량 직전 20거래일 평균의 1.2배 이상). 파란 점선 = FINRA 신용융자 잔고(월말, 조 달러).
let usRange = '1Y', usSpx = false;
const tri = v => isNum(v) ? fmt(v / 1e6, 2) : '—';   // 백만 달러 → 조 달러
function creditChartUS(c, series, showSpx, onPick) {
  const narrow = window.innerWidth < 760;
  const W = narrow ? phoneW(420) : 1000, H = narrow ? Math.round(260 * W / 420) : 280, pad = { l: narrow ? 40 : 52, r: narrow ? 44 : 56, t: 26, b: 24 };
  const plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b, n = series.length, slot = plotW / n, bw = Math.max(1, slot * 0.7);
  const dMax = Math.max(2, ...series.map(p => isNum(p.changePct) && p.changePct < 0 ? -p.changePct : 0));
  const dTop = Math.ceil(dMax), step = dTop > 6 ? 2 : 1;
  const x = k => pad.l + slot * (k + 0.5), yD = v => pad.t + (1 - v / dTop) * plotH;
  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pc-svg cr-svg', role: 'img', 'aria-label': '미국 신용융자 잔고와 S&P 500 투매일' });
  for (let t = 0; t <= dTop + 1e-9; t += step) {
    node('line', { x1: pad.l, x2: pad.l + plotW, y1: yD(t), y2: yD(t), class: 'pc-grid' }, svg);
    text(svg, pad.l - 6, yD(t) + 4, t ? `-${t}%` : '0', { class: 'pc-axis', 'text-anchor': 'end' });
  }
  text(svg, pad.l - 6, 11, '하락폭', { class: 'pc-axis cr-unit', 'text-anchor': 'end' });
  series.forEach((p, k) => { if (isNum(p.changePct) && p.changePct < 0) node('rect', { x: x(k) - bw / 2, y: yD(-p.changePct), width: bw, height: Math.max(1, yD(0) - yD(-p.changePct)), class: `cr-bar${p.flush ? ' spike' : ''}` }, svg); });
  // 월말 신용잔고: 그 달의 마지막 거래일 위치에 점을 찍고 잇는다.
  const lastIdx = {}; series.forEach((p, k) => { lastIdx[p.date.slice(0, 7)] = k; });
  const pts = (c.months || []).filter(([ym]) => ym in lastIdx).map(([ym, v]) => [lastIdx[ym], v]);
  if (pts.length) {
    const vs = pts.map(q => q[1]), lo = Math.min(...vs), hi = Math.max(...vs), stepM = (hi - lo) > 4e5 ? 2e5 : 1e5;
    const mMin = Math.floor(lo / stepM) * stepM, mMax = Math.max(mMin + stepM, Math.ceil(hi / stepM) * stepM);
    const yM = v => pad.t + (1 - (v - mMin) / (mMax - mMin)) * plotH;
    for (let t = mMin; t <= mMax + 1e-9; t += stepM) text(svg, W - pad.r + 6, yM(t) + 4, fmt(t / 1e6, 1), { class: 'pc-axis cr-axis-credit' });
    text(svg, W - pad.r + 6, 11, '조 달러', { class: 'pc-axis cr-unit cr-axis-credit' });
    if (pts.length > 1) node('polyline', { points: pts.map(([k, v]) => `${x(k)},${yM(v)}`).join(' '), class: 'cr-credit' }, svg);
    pts.forEach(([k, v]) => node('circle', { cx: x(k), cy: yM(v), r: 3, class: 'cr-dot' }, svg));
  }
  if (showSpx) {
    const ks = series.map(p => p.close).filter(isNum), lo = Math.min(...ks), hi = Math.max(...ks);
    const yK = v => pad.t + 6 + (1 - (v - lo) / ((hi - lo) || 1)) * (plotH - 12);
    node('polyline', { points: series.map((p, k) => `${x(k)},${yK(p.close)}`).join(' '), class: 'cr-kospi' }, svg);
  }
  const marks = narrow ? [0, Math.floor((n - 1) / 2), n - 1] : [0, Math.floor((n - 1) / 4), Math.floor((n - 1) / 2), Math.floor(3 * (n - 1) / 4), n - 1];
  marks.forEach((k, j) => text(svg, x(k), H - 6, usRange === '1Y' ? md(series[k].date) : series[k].date.slice(2, 7).replace('-', '.'), { class: 'pc-axis', 'text-anchor': j === 0 ? 'start' : j === marks.length - 1 ? 'end' : 'middle' }));
  const cursor = node('line', { x1: 0, x2: 0, y1: pad.t, y2: pad.t + plotH, class: 'cr-cursor', visibility: 'hidden' }, svg);
  const hit = node('rect', { x: pad.l, y: pad.t, width: plotW, height: plotH, fill: 'transparent', class: 'cr-hit' }, svg);
  const pick = e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W;
    const k = Math.max(0, Math.min(n - 1, Math.floor((px - pad.l) / slot)));
    cursor.setAttribute('x1', x(k)); cursor.setAttribute('x2', x(k)); cursor.setAttribute('visibility', 'visible');
    onPick(series[k]);
  };
  hit.addEventListener('pointermove', pick); hit.addEventListener('pointerdown', pick);
  hit.addEventListener('pointerleave', () => { cursor.setAttribute('visibility', 'hidden'); onPick(series[n - 1]); });
  return svg;
}
function creditCardUS(b) {
  const c = b.credit, card = el('article', null, 'tr-card lq-card cr-card');
  card.append(el('h3', '신용잔고와 투매일 (빚투가 얼마나 쌓였고, 언제 한꺼번에 팔았나)'));
  if (!c || c.status !== 'OK') { card.append(el('p', c?.note || '미국 신용잔고·투매일 자료는 다음 자동 갱신 때 채워집니다.', 'tr-help')); return card; }
  const m = c.margin || {}, lf = c.lastFlush, mon = ym => `${+ym.slice(0, 4) % 100}년 ${+ym.slice(5, 7)}월`;
  const chips = el('div', null, 'cr-chips');
  const chip = (title, value, sub, cls = '') => { const d = el('div', null, `cr-chip ${cls}`); d.append(el('span', title), el('strong', value), el('small', sub)); chips.append(d); };
  chip(`신용융자 잔고 · ${mon(m.month)} 말`, `${tri(m.level)}조 달러`, `1년 전보다 ${pct(m.yoyPct)} · 전월 ${pct(m.momPct)} · 최근 12개월 고점(${mon(m.peak12.month)}) 대비 ${pct(m.fromPeakPct)}`, m.yoyPct >= 30 ? 'warn' : '');
  chip('마지막 투매일', lf ? md(lf.date) + (lf.date.slice(0, 4) !== c.asOf.slice(0, 4) ? ` (${lf.date.slice(0, 4)})` : '') : '없음', lf ? `S&P 500 ${pct(lf.changePct)} · 거래량 20일 평균의 ${fmt(lf.volRatio, 2)}배` : '최근 3년 안에 없음');
  chip('최근 1년 투매일', `${c.yearFlushDays}일`, `거래한 ${c.yearDays}일 중 · 최근 20거래일 중 ${c.recentFlushDays}일`, c.recentFlushDays >= 2 ? 'warn' : '');
  card.append(chips);
  const monthVal = {}; (c.months || []).forEach(([ym, v]) => { monthVal[ym] = v; });
  const tools = el('div', null, 'cr-tools'), holder = el('div', null, 'cr-chart'), readout = el('p', null, 'cr-readout');
  const show = p => {
    const ym = p.date.slice(0, 7), mv = monthVal[ym];
    readout.replaceChildren(el('b', p.date.replace(/-/g, '.')), el('span', `S&P 500 ${fmt(p.close, 2)} (${pct(p.changePct)})`, p.flush ? 'warn' : ''),
      el('span', `거래량 20일 평균의 ${fmt(p.volRatio, 2)}배${p.flush ? ' · 투매일' : ''}`, p.flush ? 'warn' : ''),
      el('span', isNum(mv) ? `${mon(ym)} 말 신용잔고 ${tri(mv)}조 달러` : `${mon(ym)} 신용잔고는 아직 발표 전`));
  };
  const draw = () => {
    const all = c.series || [], cut = new Date(c.asOf); cut.setFullYear(cut.getFullYear() - 1);
    const s = usRange === '1Y' ? all.filter(p => p.date > cut.toISOString().slice(0, 10)) : all;
    holder.replaceChildren(creditChartUS(c, s, usSpx, show)); show(s[s.length - 1]);
    tools.querySelectorAll('button').forEach(t => t.classList.toggle('active', t.dataset.k === usRange || (t.dataset.k === 'spx' && usSpx)));
  };
  [['1Y', '1년'], ['3Y', '3년']].forEach(([k, label]) => { const t = btn(label, false, () => { usRange = k; draw(); }); t.dataset.k = k; tools.append(t); });
  const kb = btn('+ S&P 500 겹쳐 보기', false, () => { usSpx = !usSpx; kb.textContent = usSpx ? '− S&P 500 빼기' : '+ S&P 500 겹쳐 보기'; draw(); }, 'cr-kospi-btn'); kb.dataset.k = 'spx'; tools.append(kb);
  const lg = el('div', null, 'pc-legend small');
  [['cr-key-credit', '신용융자 잔고 (월말, 조 달러, 오른쪽)'], ['cr-key-bar', 'S&P 500 하루 하락폭 (왼쪽)'], ['cr-key-spike', `투매일 (${c.dropPct}% 이하 + 거래량 20일 평균의 ${c.volRatio}배 이상)`], ['cr-key-kospi', 'S&P 500 (겹쳐 보기, 눈금 없음)']].forEach(([cls, t]) => { const k = el('span', null, `pc-key ${cls}`); k.append(el('i'), el('b', t)); lg.append(k); });
  card.append(tools, lg, holder, readout);
  card.append(help('신용융자는 증권사에서 돈을 빌려 산 주식(빚투)의 잔고입니다. 미국은 반대매매(빚을 못 갚아 증권사가 강제로 판 금액)를 공개하지 않아서, 지수가 하루 2% 넘게 빠지면서 거래량이 평소보다 크게 늘어난 날을 투매일로 표시했습니다. 빚이 많이 쌓인 상태(1년 전보다 30% 넘게 증가)에서 투매일이 몰리면 강제 매도가 또 다른 매도를 부를 수 있어 조심해야 합니다.'));
  card.append(el('p', `자료: ${c.source} · ${c.note}`, 'tr-help cr-source'));
  draw();
  return card;
}


const MINI_MA = MA.filter(m => m.n === 50 || m.n === 200);
function miniChart(item) {
  const box = el('div', null, 'tr-mini'); box.dataset.symbol = item.symbol;
  box.append(el('span', '차트 불러오는 중…', 'tr-mini-wait'));
  return box;
}
function miniLegend() {
  const lg = el('div', null, 'pc-legend small');
  [['#eaf0f8', '종가'], ...MINI_MA.map(m => [m.color, m.label])].forEach(([c, t]) => { const k = el('span', null, 'pc-key'); const i = el('i'); i.style.background = c; k.append(i, el('b', t)); lg.append(k); });
  lg.append(el('span', '최근 60거래일 · 오른쪽 숫자는 가격 · 이름을 누르면 큰 차트', 'pc-hint'));
  return lg;
}
function fillMiniCharts(content, market) {
  loadChartData(market).then(data => {
    content.querySelectorAll('.tr-mini[data-symbol]').forEach(box => {
      const series = data && stockSeries(data, box.dataset.symbol);
      box.replaceChildren(series ? priceChart(series, { market, days: 60, compact: true, mas: MINI_MA }) : el('span', '차트 자료 없음', 'tr-mini-wait'));
    });
  });
}

function emptyBox(text) { return el('div', text, 'empty'); }

function rsSection(b, openStock) {
  const r = b.rsLeaders || {}, wrap = el('div');
  wrap.append(help((r.note || '') + ' 최근 5거래일 안에 RS선 신고가를 찍은 종목만 모았고, "오늘"이나 "며칠 전"은 신고가를 찍은 날입니다.'));
  const items = r.items || [];
  if (!items.length) return wrap.append(emptyBox('오늘은 RS선 신고가 종목이 없습니다.')), wrap;
  const list = el('div', null, 'tr-list');
  items.forEach(x => {
    const row = el('article', null, 'tr-row');
    const main = el('div', null, 'tr-row-main'); main.append(stockName(x, openStock));
    const when = x.rsLineHigh ? '오늘' : `${x.rsHighDaysAgo}일 전`;
    const tag = el('span', `${x.leading ? '주가보다 먼저' : '주가와 함께'} · ${when}`, `tr-tag ${x.leading ? 'lead' : ''}`);
    tag.title = `RS선 1년 신고가: ${when}`;
    const facts = el('div', null, 'tr-facts');
    [['종가 변화', pct(x.changePct), tone(x.changePct)], ['고점까지', isNum(x.highDistancePct) ? `${fmt(x.highDistancePct)}%` : '—'], ['RS 순위', fmt(x.rs, 0)], ['단계', x.stage ? `Stage ${x.stage}` : '—']]
      .forEach(([k, v, c]) => { const f = el('span'); f.append(el('small', k), el('b', v, c)); facts.append(f); });
    main.append(tag);
    row.append(main, facts, miniChart(x));
    list.append(row);
  });
  wrap.append(miniLegend(), list);
  return wrap;
}

function sellSection(b, openStock, rerender) {
  const s = b.sellWarnings || {}, wrap = el('div');
  wrap.append(help(s.note || ''));
  const filters = el('div', null, 'tr-seg');
  [['HIGH', `강한 경고 ${s.highCount ?? 0}`], ['ALL', `전체 ${s.count ?? 0}`]].forEach(([k, t]) => filters.append(btn(t, sellFilter === k, () => { sellFilter = k; rerender(); })));
  wrap.append(filters);
  const items = (s.items || []).filter(x => sellFilter === 'ALL' || x.severity === 'HIGH');
  if (!items.length) return wrap.append(emptyBox('조건에 맞는 경고가 없습니다.')), wrap;
  const list = el('div', null, 'tr-list');
  items.forEach(x => {
    const row = el('article', null, `tr-row sev-${x.severity.toLowerCase()}`);
    const main = el('div', null, 'tr-row-main'); main.append(stockName(x, openStock), el('span', x.severity === 'HIGH' ? '강한 경고' : '주의', `tr-tag ${x.severity === 'HIGH' ? 'bad' : 'warn'}`));
    const facts = el('div', null, 'tr-facts');
    [['종가 변화', pct(x.changePct), tone(x.changePct)], ['고점까지', isNum(x.highDistancePct) ? `${fmt(x.highDistancePct)}%` : '—'], ['RS 순위', fmt(x.rs, 0)]]
      .forEach(([k, v, c]) => { const f = el('span'); f.append(el('small', k), el('b', v, c)); facts.append(f); });
    const reasons = el('ul', null, 'tr-reasons');
    x.reasons.forEach(r => { const li = el('li'); li.append(el('b', r.label), el('span', r.detail)); reasons.append(li); });
    const side = el('div', null, 'tr-side'); side.append(reasons, miniChart(x));
    row.append(main, facts, side);
    list.append(row);
  });
  wrap.append(miniLegend(), list);
  return wrap;
}

function earningsSection(b, openStock) {
  const e = b.earnings || {}, wrap = el('div');
  wrap.append(help(e.note || ''));
  const items = e.upcoming || [];
  if (e.status !== 'OK') return wrap.append(emptyBox(e.note || '실적 일정 자료가 없습니다.')), wrap;
  if (!items.length) return wrap.append(emptyBox('앞으로 14일 안에 실적을 발표하는 화면 속 종목이 없습니다.')), wrap;
  const byDate = new Map();
  items.forEach(x => { if (!byDate.has(x.date)) byDate.set(x.date, []); byDate.get(x.date).push(x); });
  const list = el('div', null, 'tr-cal');
  for (const [date, rows] of byDate) {
    const day = el('section', null, 'tr-cal-day');
    const head = el('header'); head.append(el('b', `D-${rows[0].daysUntil}`), el('span', date)); day.append(head);
    rows.sort((a, c) => Number(c.inTrend) - Number(a.inTrend)).forEach(x => {
      const row = el('div', null, `tr-cal-row ${x.inTrend ? 'trend' : ''}`);
      row.append(stockName(x, openStock), el('span', x.time, 'tr-time'));
      if (x.inTrend) row.append(el('span', '추세 종목', 'tr-tag lead'));
      day.append(row);
    });
    list.append(day);
  }
  wrap.append(list);
  if (e.fetchedAt) wrap.append(el('small', `${e.source} · 확인 ${new Date(e.fetchedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} KST`, 'tr-legend'));
  return wrap;
}

function scoreSection(b, openStock) {
  const sc = b.scorecard || {}, wrap = el('div');
  wrap.append(help(sc.note || ''));
  if (sc.status !== 'OK') return wrap.append(emptyBox('아직 기록된 신호가 없습니다. 신호는 매일 자동으로 쌓입니다.')), wrap;
  wrap.append(el('p', `${sc.since}부터 신호 ${sc.eventCount}건 기록 · 5·20·60거래일이 지나야 해당 칸이 채워집니다.`, 'tr-sub'));
  const grid = el('div', null, 'tr-score-grid');
  Object.entries(sc.signals || {}).forEach(([key, s]) => {
    const card = el('article', null, `tr-card tr-score ${s.side}`);
    card.append(el('h3', s.label), el('p', s.why, 'tr-why'));
    const t = el('table', null, 'tr-score-table'), head = el('tr');
    ['보유 기간', '건수', '평균 수익', s.side === 'sell' ? '이후 하락 비율' : '오른 비율', '지수 대비'].forEach(h => head.append(el('th', h)));
    t.append(head);
    ['5', '20', '60'].forEach(h => {
      const st = s.stats?.[h] || { n: 0 }, tr = el('tr');
      tr.append(el('td', `${h}거래일`), el('td', `${st.n}`));
      if (!st.n) tr.append(el('td', '쌓이는 중', 'muted'), el('td', '—'), el('td', '—'));
      else tr.append(el('td', pct(st.avg), tone(st.avg)), el('td', `${fmt(st.hitRate, 0)}%`), el('td', pct(st.avgExcess), tone(st.avgExcess)));
      t.append(tr);
    });
    card.append(t);
    if (s.recent?.length) {
      const rec = el('details', null, 'tr-recent'); rec.append(el('summary', `최근 신호 ${s.recent.length}건`));
      s.recent.forEach(r => {
        const line = el('div', null, 'tr-recent-row'), n = btn(r.name, false, () => openStock(r.id), 'tr-link');
        line.append(el('span', r.date.slice(5)), n, el('span', isNum(r.ret?.['5']) ? `5일 ${pct(r.ret['5'])}` : '진행 중', tone(r.ret?.['5'])));
        rec.append(line);
      });
      card.append(rec);
    }
    grid.append(card);
  });
  wrap.append(grid);
  return wrap;
}

export function renderTrend(content, market, { openStock, onSubtab }) {
  content.replaceChildren();
  const b = block(market);
  if (!b) {
    content.append(emptyBox(failed ? '추세 자료를 불러오지 못했습니다. 다음 자동 갱신 뒤 다시 확인해 주세요.' : '추세 자료를 불러오는 중입니다.'));
    return;
  }
  // The sub-navigation sticks to the top; switching only redraws the body below it.
  const anchor = el('div', null, 'tr-anchor');
  const seg = el('nav', null, 'tr-subtabs'); seg.setAttribute('aria-label', '추세 신호 보기');
  const counts = {
    weather: ({ GREEN: '공격 가능', YELLOW: '조심', RED: '현금 확대' })[b.weather?.level] || '—',
    rs: b.rsLeaders?.leadingCount ?? 0,
    sell: b.sellWarnings?.highCount ?? 0,
    climax: climaxCount(b),
    earnings: b.earnings?.status === 'OK' ? (b.earnings.upcoming || []).filter(x => x.inTrend).length : '—',
    score: b.scorecard?.eventCount ?? 0,
  };
  const body = el('section', null, 'tr-body');
  const draw = () => {
    seg.querySelectorAll('button').forEach(t => { const on = t.dataset.sub === subtab; t.classList.toggle('active', on); t.setAttribute('aria-pressed', String(on)); });
    body.replaceChildren();
    if (subtab === 'weather') body.append(weatherDetail(b, market));
    if (subtab === 'rs') body.append(rsSection(b, openStock));
    if (subtab === 'sell') body.append(sellSection(b, openStock, draw));
    if (subtab === 'climax') body.append(climaxSection(b, market, openStock, draw));
    if (subtab === 'earnings') body.append(earningsSection(b, openStock));
    if (subtab === 'score') body.append(scoreSection(b, openStock));
    fillMiniCharts(body, market);
  };
  SUBTABS.forEach(([k, label, short]) => {
    const t = btn('', false, () => {
      if (subtab === k) return;
      subtab = k; draw(); onSubtab?.(k);
      // Keep the reader where they were: bar at the top, new content right under it.
      const top = anchor.getBoundingClientRect().top;
      if (top < 0) window.scrollTo({ top: window.scrollY + top, behavior: 'instant' });
    });
    t.dataset.sub = k;
    t.append(el('span', label, 'lbl-full'), el('span', short, 'lbl-short'), el('span', `${counts[k]}`, `tab-count ${k === 'weather' ? 'weather-' + (b.weather?.level || 'UNKNOWN').toLowerCase() : ''}`));
    seg.append(t);
  });
  content.append(anchor, seg, body);
  draw();
  content.append(el('p', `${b.asOf} 종가 기준 · 계산 ${new Date(b.builtAt || data.generatedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} KST · 지수 ${b.index?.source || '—'} · 대상 ${b.universe}종목 · 투자 권유가 아니라 확인용 신호입니다.`, 'tr-foot'));
}

// Read-only access for the separate FTD workspace.
export const trendBlock = market => block(market);
export const trendLoadFailed = () => failed;
