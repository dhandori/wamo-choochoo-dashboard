// '오늘' 화면의 결론(verdict.mjs)과 종목 고르기(picks.mjs) 검사.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readMarket, josa, canBuy } from '../radar/verdict.mjs';
import { isFlat, planOf, watchList, movedIn, judge } from '../radar/picks.mjs';
const D = '2026-12-22';
const idx = (label, phase, o = {}) => ({ label, phase, status: 'OK', asOf: D, latest: { close: 5173 }, rally: { day: 5, low: 4682.43 }, ftd: ['CONFIRMED', 'PRESSURE'].includes(phase) ? { date: '2026-12-08', low: 5105.98 } : null, policy: { gainPct: 1.7 }, ...o });
const block = (level, indexes, o = {}) => ({ asOf: D, weather: { level, factors: [] }, index: { label: 'KOSPI', close: 5173, ma50: 5320.74, ma200: 5600, aboveMa50: false, aboveMa200: false, ma50Dir: 'down' }, ftd: { indexes }, leadership: { emergence: { status: 'WEAK', count: 2, need: 5, ftd: {} } }, ...o });
const key = b => readMarket(b).key;
test('날씨가 나빠도 FTD가 나왔으면 총자금 10% 안에서만 시험 매수한다', () => {
  for (const level of ['RED', 'YELLOW']) { const v = readMarket(block(level, [idx('KOSPI', 'CONFIRMED'), idx('KOSDAQ', 'CORRECTION')])); assert.equal(v.key, 'TRIAL'); assert.match(v.title, /총자금의 10%/); assert.match(v.short, /총자금의 10%/); assert.equal(canBuy(v.key), true); }
});
test('FTD가 없으면 기다리고, 나온 뒤 약해지면 더 사지 않는다', () => {
  for (const level of ['RED', 'YELLOW', 'GREEN']) { assert.equal(key(block(level, [idx('S&P 500', 'RALLY')])), 'WAIT'); assert.equal(key(block(level, [idx('KOSPI', 'PRESSURE')])), 'PRESSURE'); }
});
test('날씨가 좋을 때는 선도주가 나왔는지까지 본다', () => {
  const ix = [idx('KOSPI', 'CONFIRMED')], ok = { leadership: { emergence: { status: 'CONFIRMED', count: 7, need: 5, ftd: {} } } };
  assert.equal(key(block('GREEN', ix)), 'START'); assert.equal(key(block('GREEN', ix, ok)), 'GO');
  assert.equal(key(block('GREEN', [idx('KOSPI', 'OUTSIDE')])), 'GO'); assert.equal(key(block('YELLOW', [idx('KOSPI', 'OUTSIDE')])), 'CAREFUL'); assert.equal(key(block('RED', [idx('KOSPI', 'OUTSIDE')])), 'HOLD');
});
test('하루 늦은 FTD 자료는 조심할 이유로만 쓰고 날짜를 밝힌다', () => {
  const late = p => [idx('닛케이 225', p, { status: 'STALE', asOf: '2026-12-21' })];
  const v = readMarket(block('YELLOW', late('RALLY'))); assert.equal(v.key, 'WAIT'); assert.match(v.why.join(' '), /12월 21일 자료로 판단/);
  assert.equal(key(block('RED', late('CONFIRMED'))), 'HOLD');
});
test('자료가 없으면 판단하지 않는다', () => { assert.equal(readMarket(null).key, 'UNKNOWN'); assert.equal(readMarket({ asOf: D }).key, 'UNKNOWN'); assert.equal(canBuy('UNKNOWN'), false); });
test('조건 문장에 가격과 조사가 맞게 들어간다', () => {
  const v = readMarket(block('RED', [idx('KOSPI', 'CONFIRMED')])); assert.match(v.turns.good.text, /코스피가 종가로 50일선\(5,320\.74\) 위로 올라서고/); assert.match(v.turns.risk.text, /5,105\.98 아래로 마감하면/); assert.match(v.turns.risk.text, /4,682\.43 아래로 내려가면 FTD가 무효/);
  const w = readMarket(block('RED', [idx('S&P 500', 'RALLY'), idx('나스닥', 'RALLY')])); assert.match(w.turns.good.text, /^S&P 500이나 나스닥이 거래량을/); assert.match(w.turns.risk.text, /S&P 500은 .*나스닥은/);
  assert.equal(josa('닛케이 225', '이', '가'), '닛케이 225가'); assert.equal(josa('대만 가권', '은', '는'), '대만 가권은');
  for (const level of ['RED', 'YELLOW', 'GREEN']) for (const p of ['CONFIRMED', 'PRESSURE', 'RALLY', 'LATE', 'CORRECTION', 'OUTSIDE', 'EXPIRED']) assert.doesNotMatch(JSON.stringify(readMarket(block(level, [idx('KOSPI', p)]))), /undefined|NaN|null\b.*때|\.\.|  /, `${level} ${p}`);
});
const stock = (o = {}) => ({ id: 'KR:1', name: '가', close: 100, rs: 90, stage2: true, aboveMa50: true, highDistancePct: 3, sparkline: Array.from({ length: 30 }, (_, i) => 80 + i), patterns: { setups: [{ key: 'flat', status: 'READY', pivot: 103, stop: 97 }] }, ...o });
test('가격이 묶인 종목은 지켜볼 종목에 넣지 않는다', () => {
  const s = stock({ sparkline: Array(30).fill(100) }); assert.equal(isFlat(s), true); assert.equal(isFlat(stock()), false); assert.equal(watchList([s]).ready.length, 0); assert.equal(judge(s, { key: 'GO' }).plan != null, true); assert.match(judge(s, { key: 'GO' }).title, /거의 움직이지 않아서/);
});
test('손절폭은 돌파가와 지금 가격 가운데 높은 쪽에서 잰다', () => {
  assert.equal(Math.round(planOf(stock()).width * 10) / 10, 5.8);
  assert.equal(Math.round(planOf(stock({ close: 104, patterns: { setups: [{ key: 'pp', status: 'BREAKOUT', pivot: null, entry: 102, stop: 98 }] } })).width * 10) / 10, 5.8);
  assert.equal(planOf(stock({ close: 120, patterns: { setups: [{ key: 'flat', status: 'BREAKOUT', pivot: 103, stop: 97 }] } })).live, false);
});
test('손절폭 8%를 넘으면 따로 모으고 RS 순으로 놓는다', () => {
  const r = watchList([stock(), stock({ id: 'KR:2', rs: 95 }), stock({ id: 'KR:3', patterns: { setups: [{ key: 'flat', status: 'READY', pivot: 103, stop: 90 }] } }), stock({ id: 'KR:4', rs: 70 })]);
  assert.deepEqual(r.ready.map(x => x.stock.id), ['KR:2', 'KR:1']); assert.deepEqual(r.wide.map(x => x.stock.id), ['KR:3']);
});
test('종목 결론은 시장 결론을 넘어서지 않는다', () => {
  assert.match(judge(stock(), { key: 'TRIAL' }).title, /총자금의 10% 안에서 사도/); assert.match(judge(stock(), { key: 'WAIT' }).title, /시장이 좋아지기를 기다립니다/); assert.match(judge(stock(), { key: 'HOLD' }).title, /시장이 좋아지기를/);
  assert.match(judge(stock(), { key: 'GO', warning: { reasons: [{ detail: '거래량이 늘며 내렸습니다.' }] } }).title, /팔라는 경고/); assert.match(judge(stock({ stage2: false }), { key: 'GO' }).title, /상승 추세가 아니어서/);
});
test('새로 들어온 종목과 빠진 종목을 나눈다', () => {
  const a = stock(), b = stock({ id: 'KR:2', rs: 60 }), before = { 'KR:1': { rs: 70, stage2: true, highDistancePct: 3 }, 'KR:2': { rs: 85, stage2: true, highDistancePct: 3 } };
  const r = movedIn({ stocks: [a, b] }, s => before[s.id]); assert.deepEqual(r.entered.map(x => x.id), ['KR:1']); assert.deepEqual(r.left.map(x => x.id), ['KR:2']);
});
