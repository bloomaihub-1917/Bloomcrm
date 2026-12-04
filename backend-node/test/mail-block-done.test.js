/* 끝난 컨택 줄로 가는 발송을 서버가 거절하는지 — node --test backend-node/test/mail-block-done.test.js
   DB·메일 서버 없이 가짜 pool로 /send 라우터를 직접 부른다(실제 발송 없음) */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const http = require('http');

let rows = {};          // 가짜 DB: 질의 글자에 따라 돌려줄 줄
let queries = [];
const fakePool = { query: async (sql, params) => {
  queries.push(sql);
  if (/SELECT closed_at, goal_at FROM round_members/.test(sql)) { if (rows.fail) throw new Error('db down'); return { rows: rows.member ? [rows.member] : [] }; }
  if (/SELECT event_id FROM round_members|JOIN contact_rounds r ON r\.id = m\.round_id WHERE m\.id/.test(sql)) return { rows: [{ event_id: 'EVK' }] };
  return { rows: [] };
}, connect: async () => ({ query: fakePool.query, release() {} }), on() {} };
require.cache[require.resolve(path.join(__dirname, '../db/pool'))] = { id: 'pool', filename: 'pool', loaded: true, exports: fakePool };
const express = require('express');
const router = require('../routes/mail');

function post(body) {
  return new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { email: 't@13100m.net' }; next(); });
    app.use('/api/mail', router);
    const srv = app.listen(0, () => {
      const data = JSON.stringify(body);
      const req = http.request({ port: srv.address().port, path: '/api/mail/send', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
        let t = ''; res.on('data', (c) => t += c); res.on('end', () => { srv.close(); resolve({ status: res.statusCode, json: JSON.parse(t || '{}') }); });
      });
      req.write(data); req.end();
    });
  });
}
const base = { to: 'a@example.com', subject: 's', text: 't', round_member_id: 'RM-1' };

test('끝냄(closed_at) 줄은 409로 거절 — 메일 계정 조회 전에 끊기고, 「다시 열기」 안내가 나간다', async () => {
  rows = { member: { closed_at: '2026-12-01', goal_at: '' } }; queries = [];
  const r = await post(base);
  assert.strictEqual(r.status, 409); assert.strictEqual(r.json.done, true); assert.strictEqual(r.json.reason, 'closed');
  assert.match(r.json.error, /다시 열기/);
  assert.ok(!queries.some((q) => /event_mailboxes/.test(q)), '메일 계정을 읽기 전에 막혀야 함');
});
test('목표 달성(goal_at) 줄도 409 — 사유 안내가 다르다', async () => {
  rows = { member: { closed_at: '', goal_at: '2026-12-02' } };
  const r = await post(base);
  assert.strictEqual(r.status, 409); assert.strictEqual(r.json.reason, 'goal'); assert.match(r.json.error, /목표를 달성/);
});
test('전시 참가 신청으로 «끝남»이 된 기업(closed_at·goal_at 없음)은 막지 않는다 — 신청서·인보이스를 보내야 한다', async () => {
  // 서버는 closed_at·goal_at만 본다. 전시 참가 여부는 질의조차 하지 않는다
  rows = { member: { closed_at: '', goal_at: '' } }; queries = [];
  const r = await post(base);
  assert.notStrictEqual(r.status, 409);
  assert.ok(!queries.some((q) => /exhibitors/.test(q)), '전시 참가 여부는 보지 않는다');
});
test('끝나지 않은 줄(스튜디오블룸·블룸 테스트 줄 포함)은 이 검사에 안 막힌다', async () => {
  rows = { member: { closed_at: '', goal_at: '' } };
  assert.notStrictEqual((await post(base)).status, 409);   // 이후 단계(메일 계정 없음 등)에서 다른 코드로 끝날 수 있다
});
test('확인 질의가 실패하면 보내지 않는다(500)', async () => {
  rows = { fail: true };
  const r = await post(base); assert.strictEqual(r.status, 500); assert.match(r.json.error, /보내지 않았어요/);
});
test('round_member_id 없는 발송(다른 화면)은 이 검사를 건너뛴다', async () => {
  rows = { member: { closed_at: '2026-12-01' } };
  const r = await post({ to: 'a@example.com', subject: 's', text: 't' });
  assert.notStrictEqual(r.status, 409);
});
