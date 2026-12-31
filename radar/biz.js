// 종목 팝업의 '무엇으로 돈을 버는 회사인가'(2026-12-31 사용자 요청).
// 글은 taxonomy/company_biz/{시장}.json 에 손으로 써 둔다(종목코드 → 문장, 줄바꿈은 문단 나눔). 고치는 법은 tools/company_biz.py.
// 시장상황판(industry-strength docs/stock.js)도 같은 파일을 읽는다. 글이 없는 종목은 칸을 띄우지 않는다.
const cache = new Map();
export function loadBiz(market) {
  if (!cache.has(market)) {
    cache.set(market, fetch(`taxonomy/company_biz/${market}.json`, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw Error('HTTP'); return r.json(); })
      .catch(() => { cache.delete(market); return null; }));
  }
  return cache.get(market);
}
// 미국 클래스 주식은 자료마다 BRK-B·BRK.B 로 달라서 점으로 맞춘다.
export const bizText = (data, market, symbol) => data?.[market === 'US' ? String(symbol).replace('-', '.') : String(symbol)] || '';
export function bizSlot(market, symbol) {
  const box = document.createElement('section'); box.className = 'biz'; box.hidden = true;
  const h = document.createElement('h3'); h.textContent = '무엇으로 돈을 버는 회사인가'; box.append(h);
  loadBiz(market).then(data => {
    const text = bizText(data, market, symbol); if (!text) return;
    text.split('\n').forEach(t => { const p = document.createElement('p'); p.textContent = t; box.append(p); });
    box.hidden = false;
  });
  return box;
}
