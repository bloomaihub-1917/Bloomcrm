/* «[확인 필요]»가 남은 메일을 서버가 거절하는지 — node --test backend-node/test/mail-pending-mark.test.js
   DB·메일 서버 없이 가짜 pool로 /send 라우터를 직접 부른다(실제 발송 없음) */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const http = require('http');

let queries = [];
const fakePool = { query: async (sql) => { queries.push(sql); return { rows: [] }; },
  connect: async () => ({ query: fakePool.query, release() {} }), on() {} };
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
const base = { to: 'a@example.com', subject: '안내', text: '본문', exhibitor_id: 'X-1' };

test('제목에 [확인 필요]가 있으면 409 — DB 조회(메일 계정 포함) 전에 끊기고 남은 곳을 알려 준다', async () => {
  queries = [];
  const r = await post({ ...base, subject: '[확인 필요] 안내' });
  assert.strictEqual(r.status, 409); assert.strictEqual(r.json.ok, false); assert.strictEqual(r.json.pending, true);
  assert.deepStrictEqual(r.json.where, ['제목']);
  assert.match(r.json.error, /\[확인 필요\]가 남아 있어요/); assert.match(r.json.error, /제목/);
  assert.strictEqual(queries.length, 0, '아무 DB 질의도 하기 전에 막혀야 함');
});
test('본문(text)에 있으면 409', async () => {
  queries = [];
  const r = await post({ ...base, text: '안녕하세요\n[소식 1 제목] [확인 필요]' });
  assert.strictEqual(r.status, 409); assert.deepStrictEqual(r.json.where, ['본문']); assert.strictEqual(queries.length, 0);
});
test('HTML 주석 안의 [확인 필요]도 막는다(받는 사람 원문에 남는다)', async () => {
  queries = [];
  const r = await post({ ...base, html: '<!-- 발송 전 [확인 필요] 채울 것 --><table><tr><td>안녕</td></tr></table>' });
  assert.strictEqual(r.status, 409); assert.deepStrictEqual(r.json.where, ['본문(HTML)']); assert.strictEqual(queries.length, 0);
});
test('제목·본문·html 여러 곳이면 모두 알려 준다', async () => {
  const r = await post({ ...base, subject: '[확인 필요]', text: '[확인 필요]', html: '<p>[확인 필요]</p>' });
  assert.strictEqual(r.status, 409); assert.deepStrictEqual(r.json.where, ['제목', '본문', '본문(HTML)']);
});
test('없으면 이 검사에 안 막힌다', async () => {
  queries = [];
  const r = await post({ ...base, subject: '뉴스레터 Vol.12', html: '<p>안녕</p>' });
  assert.ok(!(r.status === 409 && r.json.pending), '검사에 걸리면 안 됨');
  assert.ok(queries.length > 0, '다음 단계(행사 조회 등)로 넘어가야 함');
});
test('실제 발송(기록 대상 있음)은 [호수]도 409 — 남은 표시 이름을 알려 준다', async () => {
  queries = [];
  const r = await post({ ...base, subject: '뉴스레터 Vol.[호수]', html: '<p>안녕</p>' });
  assert.strictEqual(r.status, 409); assert.deepStrictEqual(r.json.where, ['제목']);
  assert.match(r.json.error, /\[호수\]가 남아 있어요/); assert.strictEqual(queries.length, 0);
});
test('시험 발송(test:true)은 [확인 필요]·[호수] 둘 다 통과 — 기록 ID가 붙어 있어도 막히지 않는다', async () => {
  for (const extra of [{}, { exhibitor_id: 'X-1' }, { speaker_id: 'S-1' }]) {
    queries = [];
    const r = await post({ ...base, exhibitor_id: undefined, ...extra, subject: '[시험] [확인 필요] Vol.[호수]', html: '<!-- [확인 필요] -->', test: true });
    assert.ok(!(r.status === 409 && r.json.pending), '시험 발송은 초안 표시에 안 막힘');
    assert.ok(r.status !== 409 || !r.json.pending);
  }
});
test('test가 true가 아니면(없음·"true" 문자열) 실제 발송으로 보고 막는다', async () => {
  for (const test of [undefined, 'true', 1]) {
    const r = await post({ ...base, subject: '[확인 필요]', test });
    assert.strictEqual(r.status, 409);
  }
});
test('시험 계정(isTest)은 기존대로 403 — 이 검사와 별개', async () => {
  const app = express(); app.use(express.json()); app.use((req, res, next) => { req.user = { isTest: true }; next(); }); app.use('/api/mail', router);
  const r = await new Promise((resolve) => { const srv = app.listen(0, () => { const d = JSON.stringify(base); const rq = http.request({ port: srv.address().port, path: '/api/mail/send', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } }, (res) => { res.resume(); res.on('end', () => { srv.close(); resolve(res.statusCode); }); }); rq.write(d); rq.end(); }); });
  assert.strictEqual(r, 403);
});
