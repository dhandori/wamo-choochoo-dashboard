// '오늘' 화면(2026-12-23 사용자 요청: 한눈에 들어오게). 결론 → 달라진 점 → 지켜볼 종목 → 강한 업종 → 내 종목 순서로 읽는다.
// 숫자와 그래프 전체는 기존 탭에 그대로 있고, 여기서는 그날 판단에 필요한 것만 골라 보여 준다.
import { trendBlock } from './trend.js';
import { readMarket, canBuy } from './verdict.mjs';
import { watchList, movedIn, isFlat, RULE } from './picks.mjs';
import { hasComparison, priorSignal, numeric } from './model.mjs';
import { holdings, holdingState } from './holdings.js';
const SHOW = 5;
const md = d => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`;
const n1 = v => Math.abs(v).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// ui: view.js 가 넘기는 공통 부품(el, button, pct, tone, fmtPrice, shortName, industry, spark, detail, stockPopup, industryPopup, go)
export function renderToday(root, m, market, patternMeta, ui) {
  const { el } = ui, block = trendBlock(market), v = readMarket(block);
  const page = el('div', null, 'td');
  page.append(verdictBox(v, block, m, ui), changesBox(m, block, ui), watchBox(m, block, market, patternMeta, ui, canBuy(v.key) || v.key === 'UNKNOWN'), industryBox(m, block, ui), holdingBox(m, market, ui), scoreBox(block, ui));
  root.replaceChildren(page);
}
const section = (ui, title, sub) => { const s = ui.el('section', null, 'td-sec'); s.append(ui.el('h3', title)); if (sub) s.append(ui.el('p', sub, 'td-sub')); return s; };
const link = (ui, text, action) => { const b = ui.button(text, false, action); b.className = 'td-link'; return b; };

function verdictBox(v, block, m, ui) {
  const { el } = ui, box = el('section', null, `td-verdict tone-${v.tone}`);
  box.append(el('h3', v.title, 'td-title'));
  if (v.why.length) box.append(el('p', v.why.join(' '), 'td-why'));
  else box.append(el('p', '시장 날씨 자료가 아직 들어오지 않았습니다. 잠시 뒤 다시 열면 결론이 나옵니다.', 'td-why'));
  if (v.asOf && v.asOf !== m.asOf) box.append(el('p', `시장 판단은 ${md(v.asOf)} 종가 기준입니다. 종목 가격과 날짜가 다르니 다음 갱신 뒤 다시 확인합니다.`, 'td-late'));
  const strip = (block?.strip || []).filter(i => numeric(i.close));
  if (strip.length) {
    const line = el('div', null, 'td-index'); line.setAttribute('aria-label', '주요 지수');
    strip.forEach(i => { const c = el('span'); c.append(el('small', i.label), el('b', i.close.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })), el('em', ui.pct(i.changePct), ui.tone(i.changePct))); if (i.stale) c.append(el('i', `${md(i.date)} 종가`)); line.append(c); });
    box.append(line);
  }
  if (v.turns) {
    const two = el('div', null, 'td-turns');
    [['good', v.turns.good], ['bad', v.turns.risk]].forEach(([cls, t]) => { const c = el('div', null, cls); c.append(el('b', t.head), el('p', t.text)); two.append(c); });
    box.append(two);
  }
  const more = el('p', null, 'td-more');
  more.append(link(ui, '시장 날씨와 분산일 자세히', () => ui.go('trend')), link(ui, 'FTD 자세히', () => ui.go('ftd')));
  box.append(more); return box;
}

function changesBox(m, block, ui) {
  const { el } = ui, s = section(ui, '전 거래일과 달라진 점'), p = el('p', null, 'td-text');
  if (!hasComparison(m)) { p.append('전 거래일 자료가 없어 비교하지 못했습니다.'); s.append(p); return s; }
  const { entered, left } = movedIn(m, x => priorSignal(m, x)), RULES = 'RS 80 이상이고 상승 추세이면서 52주 고점 10% 안에 있는 종목';
  const open = (list, title) => () => ui.stockPopup(title, `${md(m.comparison.asOf)}과 비교 · ${RULES} 기준`, list);
  if (!entered.length && !left.length) p.append(`강한 종목 명단은 ${md(m.comparison.asOf)}과 같습니다. `);
  else {
    p.append('강한 종목 명단에 ');
    if (entered.length) { p.append(link(ui, `${entered.length}종목이 새로 들어왔`, open(entered, '새로 들어온 종목')), left.length ? '고, ' : '습니다. '); }
    if (left.length) p.append(...(entered.length ? [] : ['있던 ']), link(ui, `${left.length}종목이 빠졌`, open(left, '빠진 종목')), '습니다. ');
    if (entered.length) p.append(`새로 들어온 종목 가운데서는 ${entered.slice(0, 3).map(ui.shortName).join(', ')}의 RS가 가장 높습니다. `);
  }
  s.append(p);
  const out = block?.leadership?.industries?.dropped || [];
  if (out.length) s.append(el('p', `업종에서는 5거래일 전까지 상위 20% 안에 들던 ${out.slice(0, 3).map(x => x.label || x.name).join(', ')} 업종이 순위에서 밀려났습니다.`, 'td-text'));
  s.append(el('p', `강한 종목 명단은 ${RULES}을 모은 것입니다.`, 'td-note'));
  return s;
}

function watchBox(m, block, market, meta, ui, ok) {
  const { el } = ui, { ready, wide } = watchList(m.stocks), byId = new Map(m.stocks.map(x => [x.id, x]));
  let rows = [...ready, ...wide].slice(0, SHOW), text;
  const total = `${m.stocks.length.toLocaleString()}종목`;
  if (ready.length) text = `${total} 가운데 살 조건을 모두 채운 종목은 ${ready.length}개입니다.${rows.length > ready.length ? ' 나머지는 돌파가에 가깝지만 손절폭이 8%를 넘어서 지켜보기만 합니다.' : ''}`;
  else if (wide.length) text = `${total} 가운데 살 조건을 모두 채운 종목은 없습니다. 아래 종목은 돌파가에 가깝지만 손절폭이 8%를 넘어서 지켜보기만 합니다.`;
  else {
    rows = (block?.leadership?.leaders?.items || []).map(x => byId.get(x.id)).filter(x => x && !isFlat(x)).slice(0, SHOW).map(stock => ({ stock, plan: null }));
    text = rows.length ? `${total} 가운데 살 조건을 모두 채운 종목은 없습니다. 아래는 지금 가장 강한 선도주인데, 아직 셋업을 만들지 못해 돌파가 대신 52주 고가를 적었습니다.` : `${total} 가운데 살 조건을 모두 채운 종목도, 눈에 띄는 선도주도 없습니다.`;
  }
  if (!ok && ready.length) text += ' 지금은 시장이 약해서, 조건을 채운 종목도 바로 사지 않고 지켜보기만 합니다.';
  const s = section(ui, '지켜볼 종목', text), all = [...ready, ...wide], stocks = rows.map(r => r.stock);
  rows.forEach(({ stock: x, plan }) => {
    const b = ui.button('', false, () => ui.detail(x, stocks)); b.className = 'td-row';
    const who = el('span', null, 'td-who'), name = el('strong', ui.shortName(x)); name.title = x.name; who.append(name);
    if (plan) { const fit = plan.width <= RULE.stopMax; who.append(el('i', fit ? (plan.status === 'BREAKOUT' ? '막 돌파' : '조건 충족') : '손절폭 넓음', `td-tag ${fit ? 'good' : 'bad'}`)); }
    who.append(el('small', [ui.industry(x), `RS ${Math.round(x.rs)}`, plan && meta?.[plan.key]?.name].filter(Boolean).join(' · ')));
    const target = plan ? plan.entry : x.high52, gap = numeric(target) ? (target / x.close - 1) * 100 : null, label = '돌파가';
    // 52주 고가는 팝업과 같은 숫자(고가에서 내려온 폭)를 쓴다.
    const under = !plan && numeric(x.highDistancePct) ? (x.highDistancePct < 0.05 ? '52주 고가에 도달' : `52주 고가보다 ${n1(x.highDistancePct)}% 아래`) : null;
    const go = el('span', null, 'td-num'); go.append(el('b', numeric(target) ? ui.fmtPrice(target, market) : '—'), el('small', under ?? (gap == null ? label : gap >= 0.05 ? `${label}까지 ${n1(gap)}%` : gap > -0.05 ? `${label}와 같은 가격` : `${label}보다 ${n1(gap)}% 위`)));
    const end = el('span', null, 'td-num td-end'); end.append(...(plan ? [el('b', `${n1(plan.width)}%`), el('small', '손절폭')] : [el('b', ui.pct(x.changePct), ui.tone(x.changePct)), el('small', '당일')]));
    const line = el('span', null, 'td-spark'); line.append(ui.spark(x)); b.append(who, line, go, end); s.append(b);
  });
  const foot = el('p', null, 'td-more');
  if (all.length > rows.length) foot.append(link(ui, `돌파가에 가까운 종목 ${all.length}개 모두 보기`, () => ui.stockPopup('돌파가에 가까운 종목', 'RS 80 이상이고 상승 추세이면서 52주 고점 10% 안에 있는 종목, 손절폭 8%를 넘는 종목도 포함', all.map(r => r.stock))));
  foot.append(link(ui, '패턴 셋업 전체 보기', () => ui.go('patterns'))); s.append(foot);
  s.append(el('p', 'RS 80 이상, 상승 추세, 52주 고점 10% 안, 돌파가 직전(또는 막 돌파), 손절폭 8% 안. 이 다섯 가지를 모두 채우면 살 조건을 갖춘 것으로 봅니다.', 'td-note'));
  return s;
}

function industryBox(m, block, ui) {
  const { el } = ui, items = (block?.leadership?.industries?.items || []).filter(x => (x.above50Pct ?? 0) >= 50).slice(0, 4);
  const s = section(ui, '강한 업종', items.length ? 'RS 순위가 높고, 절반 넘는 종목이 50일선을 지키고 있는 업종입니다. 누르면 구성 종목이 나옵니다.' : '절반 넘는 종목이 50일선을 지키는 상위 업종이 없습니다. 시장 전체가 밀리고 있어서 업종을 서둘러 고르지 않는 편이 낫습니다.');
  const grid = el('div', null, 'td-inds');
  items.forEach(x => {
    const g = (m.industries || []).find(i => i.name === x.name), b = ui.button('', false, () => g ? ui.industryPopup(g) : ui.go('leaders')); b.className = 'td-ind';
    const d = numeric(x.rs) && numeric(x.rs20) ? Math.round(x.rs) - Math.round(x.rs20) : null;
    b.append(el('strong', x.label || x.name), el('b', `RS ${Math.round(x.rs)}`), el('small', d == null ? '' : d > 0 ? `20거래일 전보다 ${d} 올랐습니다` : d < 0 ? `20거래일 전보다 ${-d} 내렸습니다` : '20거래일 전과 같습니다'), el('small', `${x.members}종목 중 ${Math.round(x.members * x.above50Pct / 100)}종목이 50일선 위`));
    grid.append(b);
  });
  if (items.length) s.append(grid);
  const foot = el('p', null, 'td-more'); foot.append(link(ui, '선도업종 전체 보기', () => ui.go('leaders')), link(ui, '산업별 수익률 보기', () => ui.go('industries'))); s.append(foot); return s;
}

const HOLD = { STOP: ['손절가 이탈', 'bad'], MA50: ['50일선 이탈', 'bad'], NEAR: ['손절가 근접', 'mid'], OK: ['이상 없음', 'good'] };
const ORDER = ['STOP', 'NEAR', 'MA50', 'OK'];
function holdingBox(m, market, ui) {
  const { el } = ui, byId = new Map(m.stocks.map(x => [x.id, x]));
  const list = holdings(market).map(h => ({ h, s: byId.get(h.id), st: holdingState(h, byId.get(h.id)) })).sort((a, b) => (a.st ? ORDER.indexOf(a.st.alert) : 9) - (b.st ? ORDER.indexOf(b.st.alert) : 9));
  if (!list.length) return section(ui, '내 종목', '아직 담은 종목이 없습니다. 종목을 눌러 연 창 아래쪽에서 매수가와 손절가를 적으면, 손절가까지 얼마나 남았는지와 50일선을 지키고 있는지를 여기서 매일 확인할 수 있습니다. 적은 값은 이 기기에만 저장됩니다.');
  const broke = list.filter(x => x.st?.alert === 'STOP').length, ma = list.filter(x => x.st?.alert === 'MA50').length;
  const s = section(ui, '내 종목', broke ? `${broke}종목이 손절가 아래로 내려왔습니다. 정한 대로 정리했는지 먼저 확인합니다.` : ma ? `손절가를 깬 종목은 없지만, ${ma}종목이 50일선 아래로 내려왔습니다.` : '손절가나 50일선 아래로 내려온 종목이 없습니다.');
  const stocks = list.map(x => x.s).filter(Boolean);
  list.forEach(({ h, s: x, st }) => {
    const b = ui.button('', false, () => x && ui.detail(x, stocks)); b.className = 'td-row td-hold'; b.disabled = !x;
    const who = el('span', null, 'td-who'); who.append(el('strong', x ? ui.shortName(x) : h.name));
    if (st) who.append(el('i', HOLD[st.alert][0], `td-tag ${HOLD[st.alert][1]}`));
    who.append(el('small', st ? `매수가 ${ui.fmtPrice(h.buy, market)} · 손절가 ${ui.fmtPrice(h.stop, market)}` : '오늘 레이더 목록에 없어 가격을 확인하지 못했습니다'));
    b.append(who);
    if (st) { const a = el('span', null, 'td-num'), c = el('span', null, 'td-num td-end'); a.append(el('b', `${n1(st.stopGap)}%`), el('small', st.stopGap > 0 ? '손절가까지' : '손절가 아래로')); c.append(el('b', ui.pct(st.gain), ui.tone(st.gain)), el('small', '수익률')); b.append(a, c); }
    s.append(b);
  });
  return s;
}

function scoreBox(block, ui) {
  const sig = block?.scorecard?.signals || {}, row = k => { const t = sig[k]?.stats?.['20']; return t && t.n >= 20 && numeric(t.avgExcess) ? { ...t, label: sig[k].label } : null; };
  const list = ['stage2', 'high52', 'rsLead'].map(row).filter(Boolean).sort((a, b) => b.avgExcess - a.avgExcess), s = section(ui, '신호 성적');
  const say = x => `${x.label} 신호는 평균 ${n1(x.avgExcess)}%p ${x.avgExcess >= 0 ? '앞섰' : '뒤처졌'}`;
  s.append(ui.el('p', list.length > 1 ? `신호가 나온 날 샀다고 치고 20거래일 뒤 지수와 비교해 봤습니다. ${say(list[0])}고, ${say(list.at(-1))}습니다. ${block.scorecard.since ? `${md(block.scorecard.since)}부터 쌓은 기록이라 아직 짧고, ` : ''}몇몇 종목이 평균을 크게 움직이기도 하니 참고만 합니다.` : '20거래일이 지난 신호가 아직 적어서 성적을 비교하기 이릅니다.', 'td-text'));
  const foot = ui.el('p', null, 'td-more'); foot.append(link(ui, '신호 성적표 보기', () => ui.go('trend', 'score')), link(ui, 'RS선 선행 신고가 보기', () => ui.go('trend', 'rs')), link(ui, '팔 때 경고 보기', () => ui.go('trend', 'sell'))); s.append(foot); return s;
}
