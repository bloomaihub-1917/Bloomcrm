/* «프로그램북만» 판별 정본(js/domain/exh-scope.js) — node --test backend-node/test/exh-scope.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/exh-scope.js')).href);

test('scope=book만 프로그램북만이다', async () => {
  const { isBookOnly } = await load();
  assert.equal(isBookOnly({ scope: 'book' }), true);
  for (const s of ['', null, undefined, 'all', 'Book']) assert.equal(isBookOnly({ scope: s }), false);
  assert.equal(isBookOnly(null), false);
});

test('숨기기를 켜면 프로그램북만 기업만 빠지고, 끄면 그대로(같은 배열)', async () => {
  const { withoutBookOnly } = await load();
  const list = [{ id: 1, scope: 'book' }, { id: 2, scope: '' }, { id: 3 }];
  assert.deepEqual(withoutBookOnly(list, true).map((x) => x.id), [2, 3]);
  assert.strictEqual(withoutBookOnly(list, false), list);
});
