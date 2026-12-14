// 업종(섹터)을 누르면 구성 종목을 화면 가운데 팝업으로 띄운다(2026-12-14 사용자 요청).
// 산업 탭 순위표 · 산업 흐름 띠 · 선도업종 표 · 매수 후보 업종 표가 이 창 하나를 같이 쓴다.
// 창 안에서 종목을 누르면 종목 상세가 이 창 위에 뜨고, 상세를 닫으면 이 창으로 돌아온다.
// 바깥 누름·뒤로 가기로 닫는 처리는 view.js 가 모든 dialog 에 공통으로 한다.
const make = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
export function openSectorPopup({ title, sub, body, closeLabel = '업종 종목 창 닫기' }) {
  let d = document.getElementById('sector-dialog');
  if (!d) {
    d = make('dialog', null, 'sector-dialog'); d.id = 'sector-dialog';
    d.setAttribute('aria-labelledby', 'sector-dialog-title');
    document.body.append(d);
  }
  const close = make('button', '×', 'close'); close.type = 'button'; close.setAttribute('aria-label', closeLabel); close.onclick = () => d.close();
  const h = make('h2', title); h.id = 'sector-dialog-title';
  const parts = [close, h];
  if (sub) { const p = make('p', null, 'sector-dialog-sub'); p.append(sub); parts.push(p); }
  parts.push(...[].concat(body).filter(Boolean));
  d.replaceChildren(...parts);
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  return d;
}
