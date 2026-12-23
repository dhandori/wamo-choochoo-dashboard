// 내 종목: 매수가와 손절가. 레이더는 누구나 볼 수 있는 사이트라 서버나 저장소에 올리지 않고 이 브라우저(localStorage)에만 둔다.
const KEY = 'wamo-holdings-v1';
const num = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
export function holdings(market) {
  try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return (Array.isArray(a) ? a : []).filter(h => h && typeof h.id === 'string' && num(h.buy) && num(h.stop) && (!market || h.market === market)); }
  catch { return []; }
}
export const holdingOf = id => holdings().find(h => h.id === id) || null;
function save(list) { try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } }
export function putHolding(h) { return save([...holdings().filter(x => x.id !== h.id), h]); }
export function dropHolding(id) { return save(holdings().filter(x => x.id !== id)); }
export function parsePrice(text) { const v = Number(String(text).replace(/[,\s₩$¥원]/g, '')); return num(v) ? v : null; }
/** 지금 종가로 본 상태. stopGap: 손절가까지 남은 폭(%), 음수면 이미 깨진 것이다. */
export function holdingState(h, s) {
  if (!s) return null;
  const stopGap = (s.close / h.stop - 1) * 100;
  const alert = stopGap <= 0 ? 'STOP' : s.aboveMa50 === false ? 'MA50' : stopGap <= 3 ? 'NEAR' : 'OK';
  return { gain: (s.close / h.buy - 1) * 100, stopGap, alert };
}
