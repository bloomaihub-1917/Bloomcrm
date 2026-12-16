/* 전시 «신청순» 자동 매기기(db/apply-order.js, /api/data) — node --test backend-node/test/apply-order.test.js
   DB 없이 exhibitors만 흉내 내는 가짜 pool로 진짜 저장 라우터를 부른다 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const T = new Map();
const locks = [];
const LOG = [];   // activity_log.link — 최근 것이 앞
/* 화면(exh-tab.js logExhEdit)이 남기는 모양 그대로 */
const cleared = (id, was, by = { status: '취소' }) => LOG.unshift(JSON.stringify({ kind: 'exhibitor', id, table: 'exhibitors', op: 'update', before: { status: '준비중', apply_order: was }, after: { ...by, apply_order: '' } }));
async function query(sql, v) {
  if (/^INSERT INTO exhibitors /.test(sql)) {
    const cols = sql.match(/\(([^)]*)\)/)[1].split(', ').map((c) => c.replace(/"/g, ''));
    for (let i = 0; i < v.length; i += cols.length) {
      const r = Object.fromEntries(cols.map((c, k) => [c, v[i + k]]));
      T.set(r.id, { ...(T.get(r.id) || {}), ...r });
    }
  } else if (/^SELECT id, event_id, status/.test(sql)) return { rows: v[0].filter((i) => T.has(i)).map((i) => ({ ...T.get(i) })) };
  else if (/^SELECT apply_order FROM exhibitors/.test(sql)) return { rows: [...T.values()].filter((r) => r.event_id === v[0] && r.apply_order).map((r) => ({ apply_order: r.apply_order })) };
  else if (/^SELECT link FROM activity_log/.test(sql)) return { rows: LOG.filter((l) => l.includes(v[0])).map((link) => ({ link })) };
  else if (/^UPDATE exhibitors SET apply_order/.test(sql)) T.get(v[1]).apply_order = v[0];
  else if (/pg_advisory/.test(sql)) locks.push(v[0]);
  return { rows: [], rowCount: 0 };
}
require.cache[require.resolve(path.join(__dirname, '../db/pool'))] = { id: 'pool', filename: 'pool', loaded: true,
  exports: { query, connect: async () => ({ query, release() {} }), on() {} } };
const router = require('../routes/data');
const handle = router.stack.find((l) => l.route && l.route.path === '/' && l.route.methods.post).route.stack.at(-1).handle;
const post = (body) => new Promise((resolve) => handle({ body: { sheet: 'exhibitors', ...body }, user: {} }, { json: resolve, status() { return this; } }));
const seed = (...rows) => { T.clear(); locks.length = 0; LOG.length = 0; rows.forEach((r) => T.set(r.id, { event_id: 'E', status: '준비중', scope: '', apply_order: '', ...r })); };
const no = (name) => [...T.values()].find((r) => r.company_name === name).apply_order || '';

test('여러 곳을 한꺼번에 넣으면 보낸 순서대로 다음 번호 · 협력사·취소는 안 받는다', async () => {
  seed({ id: 'a', apply_order: '7' }, { id: 'z', event_id: '다른행사', apply_order: '90' });
  const r = await post({ action: 'batchUpsert', dataRows: [
    { event_id: 'E', company_name: '하나', status: '준비중' }, { event_id: 'E', company_name: '협력', scope: 'book' },
    { event_id: 'E', company_name: '둘', status: '준비중', note: '칸 모양이 다른 줄' }, { event_id: 'E', company_name: '접음', status: '취소' }] });
  assert.ok(r.ok);
  assert.deepEqual(['하나', '협력', '둘', '접음'].map(no), ['8', '', '9', '']);
  assert.deepEqual(locks, ['E']); assert.equal(T.get('z').apply_order, '90');
});

test('단건으로 넣어도 붙고, 사람이 적은 번호는 그대로 둔다', async () => {
  seed({ id: 'a', apply_order: '3' });
  const r = await post({ data: { event_id: 'E', company_name: '새곳' } });
  assert.deepEqual(r.applyOrders, { [r.id]: '4' });
  await post({ data: { event_id: 'E', company_name: '같은신청', apply_order: '3' } });
  assert.equal(no('같은신청'), '3');
});

test('취소하면 비운다 · 작업 기록에 이전 번호가 없으면 되돌릴 때 다음 번호 · 협력사도 같다', async () => {
  seed({ id: 'a', apply_order: '1' }, { id: 'b', apply_order: '2' });
  assert.deepEqual((await post({ data: { id: 'a', status: '취소' } })).applyOrders, { a: '' });
  assert.deepEqual((await post({ data: { id: 'a', status: '준비중' } })).applyOrders, { a: '3' });
  assert.deepEqual((await post({ data: { id: 'b', scope: 'book' } })).applyOrders, { b: '' });
  // 되돌리기(작업 기록)는 번호까지 함께 보낸다 — 그 번호를 지킨다
  await post({ data: { id: 'b', scope: '', apply_order: '2' } });
  assert.equal(T.get('b').apply_order, '2');
});

test('이미 있던 줄의 다른 칸을 고칠 때는 번호를 건드리지 않는다(다른 행사 옛 자료)', async () => {
  seed({ id: 'old' }, { id: 'cx', status: '취소', apply_order: '5' });
  assert.equal((await post({ data: { id: 'old', note: 'x', status: '완료' } })).applyOrders, undefined);
  assert.equal((await post({ data: { id: 'cx', note: 'x' } })).applyOrders, undefined);
  assert.equal(T.get('old').apply_order, ''); assert.equal(T.get('cx').apply_order, '5');
});

test('리스트에서 빼면(제외) 번호를 비운다', async () => {
  seed({ id: 'a', apply_order: '1' }, { id: 'b', apply_order: '2' });
  assert.deepEqual((await post({ data: { id: 'a', status: '제외' } })).applyOrders, { a: '' });
  assert.equal((await post({ data: { id: 'a', status: '취소' } })).applyOrders, undefined);
  assert.deepEqual((await post({ data: { id: 'a', status: '준비중' } })).applyOrders, { a: '3' });
});

test('되돌리면 비우기 전 번호를 돌려준다 · 그 번호를 다른 기업이 쓰고 있으면 맨 뒤', async () => {
  seed({ id: 'a', apply_order: '1' }, { id: 'b', apply_order: '2' }, { id: 'c', apply_order: '3' }, { id: 'z', event_id: '다른행사', apply_order: '1' });
  await post({ data: { id: 'a', status: '제외' } }); cleared('a', '1', { status: '제외' });
  assert.deepEqual((await post({ data: { id: 'a', status: '준비중' } })).applyOrders, { a: '1' });
  await post({ data: { id: 'c', status: '취소' } }); cleared('c', '3');
  const n = await post({ data: { event_id: 'E', company_name: '새곳' } });
  assert.deepEqual(n.applyOrders, { [n.id]: '3' });   // 맨 뒤 번호가 비면 다음 기업이 받는다
  assert.deepEqual((await post({ data: { id: 'c', status: '준비중' } })).applyOrders, { c: '4' });
});

test('이전 번호는 가장 최근에 비운 기록에서 — 사람이 번호만 지운 기록·깨진 기록은 건너뛴다', async () => {
  seed({ id: 'a', scope: 'book' }, { id: 'b', apply_order: '9' });
  cleared('a', '2'); cleared('a', '5', { scope: 'book' });
  LOG.unshift(JSON.stringify({ id: 'a', table: 'exhibitors', before: { apply_order: '7' }, after: { apply_order: '' } }), '{"id":"a","table":"exhib');
  assert.deepEqual((await post({ data: { id: 'a', scope: '' } })).applyOrders, { a: '5' });
});

test('둘을 한꺼번에 되돌릴 때 이전 번호가 같으면 하나만 그 번호', async () => {
  seed({ id: 'a', status: '취소' }, { id: 'b', status: '취소' }, { id: 'c', apply_order: '6' });
  cleared('a', '2'); cleared('b', '2');
  const r = await post({ action: 'batchUpsert', dataRows: [{ id: 'a', status: '준비중' }, { id: 'b', status: '준비중' }] });
  assert.deepEqual(r.applyOrders, { a: '2', b: '7' });
});
