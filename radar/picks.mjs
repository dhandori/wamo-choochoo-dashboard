// '오늘' 화면의 지켜볼 종목과 종목 팝업의 결론. 자료는 wamo_insights.json 의 셋업(stocks[].patterns)을 그대로 쓰고 새로 계산해 저장하지 않는다.
import { numeric } from './model.mjs';
import { canBuy, koDate } from './verdict.mjs';
export const RULE = { rs: 80, high: 10, stopMin: 2, stopMax: 8, chase: 5, flat: 2 };
/** 최근 20거래일 종가가 2% 안에서만 움직인 종목. 주식교환·공개매수처럼 가격이 정해진 종목이 여기에 걸린다. */
export function isFlat(s) {
  const x = (s.sparkline || []).slice(-20).filter(numeric);
  return x.length >= 20 && Math.min(...x) > 0 && (Math.max(...x) / Math.min(...x) - 1) * 100 < RULE.flat;
}
/** 종목의 대표 셋업에서 돌파가·손절선·손절폭을 뽑는다. 살 수 있는 자리 → 손절폭이 넓은 자리 → 만드는 중 순서로 고른다. */
export function planOf(s) {
  if (!numeric(s.close) || s.close <= 0) return null;
  const plans = (s.patterns?.setups || []).map(q => {
    const pivot = numeric(q.pivot) ? q.pivot : null, entry = pivot ?? (numeric(q.entry) ? q.entry : s.close);
    if (!numeric(q.stop) || q.stop <= 0 || q.stop >= entry) return null;
    const buy = Math.max(entry, s.close), gap = (entry / s.close - 1) * 100;
    return { key: q.key, status: q.status, pivot, entry, stop: q.stop, gap, width: (1 - q.stop / buy) * 100 };
  }).filter(Boolean);
  const live = p => (p.status === 'READY' && p.pivot != null && p.gap >= 0) || (p.status === 'BREAKOUT' && p.gap >= -RULE.chase);
  const rank = p => live(p) ? (p.width <= RULE.stopMax ? 0 : 1) : p.status === 'WATCH' ? 2 : 3;
  plans.sort((a, b) => rank(a) - rank(b) || a.width - b.width);
  return plans[0] ? { ...plans[0], live: live(plans[0]) } : null;
}
export const strong = s => !!s && s.stage2 === true && (s.rs ?? 0) >= RULE.rs && numeric(s.highDistancePct) && s.highDistancePct <= RULE.high;
const byRs = (a, b) => (b.stock.rs ?? 0) - (a.stock.rs ?? 0);
/** ready: 조건을 모두 채운 종목, wide: 나머지는 같지만 손절폭이 8%를 넘는 종목. */
export function watchList(stocks) {
  const rows = (stocks || []).filter(s => strong(s) && !isFlat(s)).map(stock => ({ stock, plan: planOf(stock) })).filter(r => r.plan?.live);
  return { ready: rows.filter(r => r.plan.width >= RULE.stopMin && r.plan.width <= RULE.stopMax).sort(byRs), wide: rows.filter(r => r.plan.width > RULE.stopMax).sort(byRs) };
}
/** 전 거래일과 비교해 강한 종목 명단에 새로 들었거나 빠진 종목. 전 거래일 자료가 없으면 null. */
export function movedIn(m, prior) {
  const entered = [], left = [];
  for (const s of m.stocks || []) {
    const p = prior(s); if (!p) continue;
    if (strong(s) && !strong(p) && !isFlat(s)) entered.push(s);
    if (!strong(s) && strong(p)) left.push(s);
  }
  const rs = (a, b) => (b.rs ?? 0) - (a.rs ?? 0);
  return { entered: entered.sort(rs), left: left.sort(rs) };
}
const n1 = v => v.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** 종목 팝업 맨 위 결론과 좋은 점·걸리는 점. ctx: { key: 시장 결론, warning: 팔 때 경고, earnings: 실적발표 } */
export function judge(s, ctx = {}) {
  const plan = planOf(s), flat = isFlat(s), good = [], bad = [];
  const fit = plan?.live && plan.width <= RULE.stopMax, ok = canBuy(ctx.key);
  let title, tone = 'mid';
  if (flat) { title = '주가가 거의 움직이지 않아서 매매하지 않습니다'; tone = 'none'; }
  else if (ctx.warning) { title = '팔라는 경고가 나와서 새로 사지 않습니다'; tone = 'bad'; }
  else if (s.stage2 !== true) { title = '아직 상승 추세가 아니어서 새로 사지 않습니다'; tone = 'none'; }
  else if (!plan) title = '추세는 좋지만 아직 살 만한 셋업이 보이지 않습니다';
  else if (!plan.live) title = '셋업을 만드는 중이라 조금 더 기다립니다';
  else if (!fit) title = '돌파해도 손절폭이 넓어서 사기 어렵습니다';
  else if (!strong(s)) title = '셋업은 나왔지만 걸리는 점이 있습니다';
  else if (!ok) { title = '종목 조건은 다 채웠고, 시장이 좋아지기를 기다립니다'; tone = 'good'; }
  else { title = `${plan.status === 'BREAKOUT' ? '돌파가 나왔으니' : '돌파하면'} ${ctx.key === 'TRIAL' || ctx.key === 'START' ? '총자금의 10% 안에서 ' : ''}사도 됩니다`; tone = 'good'; }
  if (flat) bad.push('최근 20거래일 동안 종가가 2% 안에서만 움직였습니다. 주식교환이나 공개매수로 가격이 정해진 종목일 수 있으니 공시부터 확인합니다.');
  if (numeric(s.rs)) (s.rs >= RULE.rs ? good : bad).push(s.rs >= RULE.rs ? `RS가 ${Math.round(s.rs)}로, 같은 시장 종목 가운데 상위 ${Math.max(1, 100 - Math.round(s.rs))}% 안에 듭니다.` : `RS가 ${Math.round(s.rs)}로 기준인 80에 못 미칩니다.`);
  if (s.stage2 === true) good.push('이동평균선이 위에서부터 차례로 놓인 상승 추세입니다.');
  if (s.aboveMa50 === false) bad.push('주가가 50일선 아래로 내려와 있습니다.');
  if (numeric(s.highDistancePct)) { if (s.highDistancePct <= 5) good.push(s.highDistancePct < 0.05 ? '52주 고점에 와 있습니다.' : `52주 고점까지 ${n1(s.highDistancePct)}%만 남겨 두고 있습니다.`); else if (s.highDistancePct > RULE.high) bad.push(`52주 고점보다 ${n1(s.highDistancePct)}% 내려와 있습니다.`); }
  if (plan?.live) (fit ? good : bad).push(fit ? `손절폭이 ${n1(plan.width)}%로 원칙인 8% 안에 들어옵니다.` : `손절선까지 ${n1(plan.width)}%나 떨어져 있어서 원칙인 8%를 넘습니다.`);
  if (!flat && numeric(s.return20d) && s.return20d > 50) bad.push(`최근 20거래일 동안 ${n1(s.return20d)}% 올라서, 지금 추격 매수하면 급락할 때 크게 물릴 수 있습니다.`);
  if (numeric(s.volumeRatio)) { if (s.volumeRatio >= 1.5 && s.changePct > 0) good.push(`거래량이 평소의 ${n1(s.volumeRatio)}배로 늘면서 올랐습니다.`); else if (s.volumeRatio >= 1.5 && s.changePct < 0) bad.push(`거래량이 평소의 ${n1(s.volumeRatio)}배로 늘면서 내렸습니다.`); }
  if (ctx.warning) (ctx.warning.reasons || []).slice(0, 2).forEach(r => bad.push(r.detail || r.label));
  if (ctx.earnings?.date) bad.push(`${koDate(ctx.earnings.date)}에 실적을 발표할 예정이라, 그 전에 사면 발표 날 크게 흔들릴 수 있습니다.`);
  if (!ok && ctx.key && ctx.key !== 'UNKNOWN' && fit && strong(s)) bad.push('시장이 아직 약해서, 돌파하더라도 얼마 못 가 되밀리기 쉽습니다.');
  return { title, tone, good, bad, plan, flat };
}
