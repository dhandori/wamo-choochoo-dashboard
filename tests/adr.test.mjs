// ADR(20일) 계산 검사. 차트북·시장상황판과 같은 식이어야 한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adr20 } from '../radar/chart.js';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
test('최근 20거래일만 평균한다', () => near(adr20([...Array(10).fill(150), ...Array(10).fill(104), ...Array(10).fill(106)], Array(30).fill(100)), 5));
test('거래가 없던 날은 뺀다', () => near(adr20([...Array(19).fill(105), null], [...Array(19).fill(100), null]), 5));
test('10거래일이 안 되거나 고가·저가가 없으면 계산하지 않는다', () => { assert.equal(adr20(Array(9).fill(105), Array(9).fill(100)), null); assert.equal(adr20(null, null), null); });
