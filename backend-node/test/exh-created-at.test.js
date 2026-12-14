/* 전시 진행 줄 «만든 시각»(exhibitors.created_at) — node --test backend-node/test/exh-created-at.test.js
   서버가 새 id를 만든 줄에만 찍고, 이미 있는 줄을 고칠 때는 화면이 보낸 값도 받지 않는지.
   DB 없이 가짜 pool로 /api/data POST 라우터를 직접 부르고, 나간 INSERT의 칸만 본다 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const sqls = [];
const client = { query: async (sql, vals) => { sqls.push({ sql, vals }); return { rows: [], rowCount: 0 }; }, release() {} };
const fakePool = { query: client.query, connect: async () => client, on() {} };
require.cache[require.resolve(path.join(__dirname, '../db/pool'))] = { id: 'pool', filename: 'pool', loaded: true, exports: fakePool };
const router = require('../routes/data');
const handle = router.stack.find((l) => l.route && l.route.path === '/' && l.route.methods.post).route.stack.at(-1).handle;
const post = (body) => new Promise((resolve) => handle({ body, user: {} }, { json: resolve, status() { return this; } }));

/* 보낸 저장에서 나간 exhibitors INSERT — [{ cols, rec }] */
async function inserts(body) {
  sqls.length = 0;
  await post(body);
  return sqls.filter((s) => /INSERT INTO exhibitors /.test(s.sql)).map((s) => {
    const cols = s.sql.match(/\(([^)]*)\)/)[1].split(', ').map((c) => c.replace(/"/g, ''));
    const rec = {};
    cols.forEach((c, i) => { rec[c] = s.vals[i]; });
    return { cols, rec };
  });
}
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

test('새 줄(단건) — 서버가 만든 id와 함께 지금 시각을 찍는다', async () => {
  const [ins] = await inserts({ sheet: 'exhibitors', data: { event_id: 'EVK', company_name: '새기업' } });
  assert.match(ins.rec.id, /^X-\d{13}_\d+$/);
  assert.match(ins.rec.created_at, ISO);
  assert.ok(Math.abs(Date.parse(ins.rec.created_at) - Number(ins.rec.id.slice(2, 15))) < 5000, 'id 시각과 같은 때');
});

test('있는 줄 고치기(단건) — 화면이 created_at을 보내도 덮지 않는다', async () => {
  const [ins] = await inserts({ sheet: 'exhibitors', data: { id: 'X-1_1', booth_no: 'A1', created_at: '2000-01-01T00:00:00.000Z' } });
  assert.deepStrictEqual(ins.cols, ['id', 'booth_no']);
});

test('일괄 저장 — 새 줄만 찍고, 있는 줄은 따로 묶여 created_at 없이 나간다', async () => {
  const ins = await inserts({ sheet: 'exhibitors', action: 'batchUpsert',
    dataRows: [{ event_id: 'EVK', company_name: 'a' }, { id: 'X-2_1', note: 'x', created_at: 'zzz' }] });
  assert.strictEqual(ins.length, 2);
  const fresh = ins.find((i) => i.rec.id !== 'X-2_1');
  const old = ins.find((i) => i.rec.id === 'X-2_1');
  assert.match(fresh.rec.created_at, ISO);
  assert.ok(!old.cols.includes('created_at'));
});

test('다른 표는 만든 시각을 찍지 않는다', async () => {
  sqls.length = 0;
  await post({ sheet: 'exhibitor_items', data: { exhibitor_id: 'X-1_1', name: '의자' } });
  assert.ok(!sqls.some((s) => /created_at/.test(s.sql)));
});
