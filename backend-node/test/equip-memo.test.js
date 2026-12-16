/* 비품 메모 읽기(js/domain/equip-memo.js) — node --test backend-node/test/equip-memo.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/equip-memo.js')).href);

test('쉼표·줄바꿈으로 나누고 끝의 수량만 뗀다', async () => {
  const { equipMemoLines } = await load();
  assert.deepEqual(equipMemoLines('라운드 테이블 2, 접이식 체어 4개\n- T-013 x 3'), [
    { name: '라운드 테이블', qty: '2' }, { name: '접이식 체어', qty: '4' }, { name: 'T-013', qty: '3' }]);
});

test('수량이 아닌 숫자는 건드리지 않는다', async () => {
  const { equipMemoLines } = await load();
  for (const s of ['전기 3kW', 'LED TV 55인치', 'C-040', '합계 55,000원']) assert.deepEqual(equipMemoLines(s), [{ name: s, qty: '' }]);
  assert.deepEqual(equipMemoLines(' \n '), []);
  assert.deepEqual(equipMemoLines(null), []);
});
