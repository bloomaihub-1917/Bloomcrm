/* «진행 단계» 확정/미정/해당 없음/전체(오너 12-16) — node --test backend-node/test/exh-confirmed.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = (f) => import(pathToFileURL(path.join(__dirname, '../../js', f)).href);

test('기본은 확정, 필터·검색으로 좁힌 동안의 기본은 전체', async () => {
  const { confValue, exhUi } = await load('features/exhibition/exh-ui.js');
  assert.equal(exhUi.confPick, null);
  assert.equal(confValue(null, 'a', false), 'yes');
  assert.equal(confValue(null, 'a', true), 'all');
});

test('고른 값은 고른 조건에서만 산다 — 다른 필터로 가면 그 조건의 기본, 돌아오면 고른 값', async () => {
  const { confValue } = await load('features/exhibition/exh-ui.js');
  const pick = { ctx: 'a', v: 'no' };
  assert.equal(confValue(pick, 'a', false), 'no');
  assert.equal(confValue(pick, 'b', true), 'all');
  assert.equal(confValue(pick, 'b', false), 'yes');
});

test('가르기와 세기 — 확정 + 미정 + 해당 없음 = 전체, 한 기업은 한 쪽에만', async () => {
  const { splitConf, countConf, confRest } = await load('features/exhibition/exh-ui.js');
  const list = ['yes', 'yes', 'no', 'na', 'na', 'na'].map((k, id) => ({ id, k }));
  const n = countConf(list, (x) => x.k);
  assert.deepEqual(n, { yes: 2, no: 1, na: 3, all: 6 });
  assert.equal(n.yes + n.no + n.na, n.all);
  for (const k of ['yes', 'no', 'na', 'all']) assert.equal(splitConf(list, k, (x) => x.k).length, n[k], k);
  assert.equal(confRest(n, 'yes'), '미정 1곳·해당 없음 3곳');
  assert.equal(confRest({ yes: 2, no: 0, na: 0 }, 'yes'), '');
});
