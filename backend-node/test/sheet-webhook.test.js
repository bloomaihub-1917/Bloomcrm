/* 등록 링크 접수 → 구글 시트(Apps Script) 전송 (lib/sheet-webhook.js, routes/register.js) — 2026-12-18
   돌리기: backend-node에서 node --test test/sheet-webhook.test.js
   운영 DB·운영 시트에 닿지 않는다 — 가짜 pool과 이 컴퓨터 안의 모의 웹훅 서버(127.0.0.1)만 쓴다. 이름·메일은 지어낸 값. */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const { sheetParams, sheetOf, cleanSheet, sendToSheet, sheetAfterStage, listSheetFailures, resendSubmission } = require('../lib/sheet-webhook');

const V = { name: '김테스트', org: '가나상사', title: '과장', email: 'kim@gana.test', phone: '010-0000-0000',
  extra: { 참관목적: '기타', 선호분야: '음향, 조명', 문의사항: '없음', 신청언어: 'ko' } };
const GENERAL = { token: 'tok-general-0000000', event_id: 'EVK', title: '일반 참관 사전등록', event_name: '이벤트코리아 2027',
  sheet: JSON.stringify({ type: 'general', tab: '일반참관' }) };

/* 모의 웹훅 — mode: ok(성공 JSON) · dup(이미 있음 — Code.gs 중복 건너뜀) · err(Apps Script 오류 JSON) · 500 · slow(응답 안 함) · late(지연 뒤 성공) */
function mockHook(mode) {
  const got = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      got.push(new URLSearchParams(b));
      if (mode === 'slow') return;   // 응답하지 않는다 — 시간 초과
      if (mode === 'dup') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ result: 'success', duplicate: true })); }
      if (typeof mode === 'number') { setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"result":"success"}'); }, mode); return; }
      if (mode === '500') { res.writeHead(500); return res.end('boom'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const msg = { err: '시트를 찾을 수 없습니다: general', leak: 'Exception: 김테스트 kim@gana.test 010-0000-0000 가나상사 http://127.0.0.1/x', name: 'script_error: TypeError' }[mode];
      res.end(JSON.stringify(mode === 'ok' ? { result: 'success' } : { result: 'error', message: msg }));
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}/exec`, got,
    close: () => { srv.closeAllConnections?.(); srv.close(); } })));
}
const fakePool = () => { const q = []; return { q, async query(sql, args) { q.push({ sql, args }); return { rows: [], rowCount: 1 }; } }; };

test('general → Code.gs general 분기 칸 이름(앞 9칸 바이어 탭과 같음 + 뒤 칸)', () => {
  const p = sheetParams(sheetOf(GENERAL), V, { eventName: '이벤트코리아 2027', submissionId: 'R-1' });
  assert.strictEqual(p.get('type'), 'general');
  assert.strictEqual(p.get('name'), '김테스트');
  assert.strictEqual(p.get('company'), '가나상사');
  assert.strictEqual(p.get('purpose'), '기타');
  assert.deepStrictEqual(p.getAll('preferredFields'), ['음향', '조명']);
  assert.strictEqual(p.get('jobTitle'), '과장');
  assert.strictEqual(p.get('eventName'), '이벤트코리아 2027');
  assert.strictEqual(p.get('lang'), 'ko');
  assert.strictEqual(p.get('submissionId'), 'R-1');
});

test('링크 설정 — 빈 값은 끔, 모르는 type은 거절, 탭 기본값', () => {
  assert.strictEqual(sheetOf({}), null);
  assert.strictEqual(sheetOf({ sheet: '{"type":"nope"}' }), null);
  assert.deepStrictEqual(cleanSheet({ type: '' }), { value: null });
  assert.ok(cleanSheet({ type: 'nope' }).error);
  assert.deepStrictEqual(JSON.parse(cleanSheet({ type: 'general' }).value), { type: 'general', tab: '일반참관' });
  assert.deepStrictEqual(JSON.parse(cleanSheet({ type: 'visitor' }).value), { type: 'visitor', tab: '바이어' });
  // 탭은 type으로 정한다 — 받은 tab·저장된 옛 탭 이름(12-18 전 «방문자»·«참관객»)은 쓰지 않는다
  assert.deepStrictEqual(JSON.parse(cleanSheet({ type: 'general', tab: '방문자' }).value), { type: 'general', tab: '일반참관' });
  assert.deepStrictEqual(sheetOf({ sheet: '{"type":"general","tab":"방문자"}' }), { type: 'general', tab: '일반참관' });
  assert.deepStrictEqual(sheetOf({ sheet: '{"type":"visitor","tab":"참관객"}' }), { type: 'visitor', tab: '바이어' });
});

test('전송 성공 — 모의 웹훅이 받은 본문', async () => {
  const h = await mockHook('ok');
  try {
    const r = await sendToSheet(GENERAL, V, { url: h.url, submissionId: 'R-9' });
    assert.deepStrictEqual([r.sent, r.ok], [true, true]);
    assert.strictEqual(h.got.length, 1);
    assert.strictEqual(h.got[0].get('type'), 'general');
    assert.strictEqual(h.got[0].get('submissionId'), 'R-9');
  } finally { h.close(); }
});

test('변수 없음 — 보내지 않고 오류도 아님. 링크 설정 없음도 마찬가지', async () => {
  const h = await mockHook('ok');
  try {
    assert.deepStrictEqual(await sendToSheet(GENERAL, V, { url: '' }), { sent: false, reason: 'no-url' });
    assert.deepStrictEqual(await sendToSheet({ ...GENERAL, sheet: null }, V, { url: h.url }), { sent: false, reason: 'off' });
    const saved = process.env.SHEET_WEBHOOK_URL; delete process.env.SHEET_WEBHOOK_URL;
    try { assert.deepStrictEqual(await sendToSheet(GENERAL, V), { sent: false, reason: 'no-url' }); }
    finally { if (saved !== undefined) process.env.SHEET_WEBHOOK_URL = saved; }
    assert.strictEqual(h.got.length, 0);
    const pool = fakePool();
    await sheetAfterStage(pool, GENERAL, V, 'R-1', { url: '' });
    assert.strictEqual(pool.q.length, 0, '변수 없으면 활동 기록도 안 남긴다');
  } finally { h.close(); }
});

const WANT = { err: 'Apps Script 오류(탭 없음)', leak: 'Apps Script 오류', name: 'Apps Script 오류(TypeError)', 500: 'HTTP 500', slow: '시간 초과', down: /^연결 실패/ };
for (const mode of ['err', 'leak', 'name', '500', 'slow', 'down']) {
  test(`전송 실패(${mode}) — throw 안 함, 활동 기록에 개인정보·주소 없이 남김`, async () => {
    const h = mode === 'down' ? null : await mockHook(mode);
    const url = h ? h.url : 'http://127.0.0.1:9/exec';
    try {
      const pool = fakePool();
      const r = await sheetAfterStage(pool, GENERAL, V, 'R-7', { url, timeoutMs: 300 });
      assert.deepStrictEqual([r.sent, r.ok], [true, false]);
      if (WANT[mode] instanceof RegExp) assert.match(r.error, WANT[mode]); else assert.strictEqual(r.error, WANT[mode]);
      assert.ok(r.error.length <= 60);
      assert.strictEqual(pool.q.length, 1);
      const txt = JSON.stringify(pool.q[0].args);
      assert.match(txt, /구글 시트|R-7/);
      for (const bad of ['김테스트', 'kim@gana.test', '010-0000-0000', '가나상사', '127.0.0.1']) assert.ok(!txt.includes(bad), `${bad}가 기록에 들어감`);
    } finally { h && h.close(); }
  });
}

/* 공개 접수 길 그대로 — 웹훅이 500이어도 /r/<열쇠>/submit 은 ok, 임시 표에 들어감 */
test('홈페이지 접수(/submit)·CRM 신청서(POST /r/<열쇠>) — 웹훅이 실패해도 접수 성공', async () => {
  const h = await mockHook('500');
  const LINK = { token: 'tokGeneral0000000000', event_id: 'EVK', role: '참가자', title: '일반 참관 사전등록', enabled: 'yes',
    fields: null, header: null, sheet: JSON.stringify({ type: 'general', tab: '일반참관' }), event_name: '이벤트코리아 2027' };
  const pool = fakePool();
  pool.query = async (sql, args) => {
    pool.q.push({ sql, args });
    if (/FROM register_links l JOIN events/.test(sql)) return { rows: [LINK] };
    return { rows: [], rowCount: 1 };
  };
  const poolPath = path.join(__dirname, '..', 'db', 'pool.js');
  require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: pool };
  process.env.SHEET_WEBHOOK_URL = h.url;
  const express = require('express');
  const { publicRouter } = require('../routes/register');
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use('/r', publicRouter);
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/r/${LINK.token}`;
  try {
    const r1 = await fetch(`${base}/submit`, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ ...V, consent: 'yes' }) });
    assert.strictEqual(r1.status, 200);
    assert.deepStrictEqual(await r1.json(), { ok: true });
    const form = new URLSearchParams({ name: V.name, org: V.org, email: V.email, phone: V.phone, purpose: 'other', consent: 'yes' });
    const r2 = await fetch(base, { method: 'POST', body: form });
    assert.strictEqual(r2.status, 200);
    assert.match(await r2.text(), /접수/);
    assert.strictEqual(pool.q.filter((x) => /INSERT INTO register_submissions/.test(x.sql)).length, 2, '두 번 다 임시 표에 들어감');
    assert.strictEqual(h.got.length, 2, '두 번 다 시트로 보내 봄');
    assert.strictEqual(h.got[1].get('purpose'), '기타');
    const logs = pool.q.filter((x) => /INSERT INTO activity_log/.test(x.sql));
    assert.strictEqual(logs.length, 2, '실패 두 번 다 활동 기록');
  } finally {
    delete process.env.SHEET_WEBHOOK_URL;
    srv.closeAllConnections?.(); srv.close(); h.close();
  }
});

/* 시트가 응답하지 않아도 접수 응답은 기본 시간 초과(6초) 안에 200 — 실측 대기 시간을 찍는다 */
test('웹훅이 응답 안 함 — /submit 200이 6초 남짓에 온다(기본 시간 초과)', async () => {
  const { TIMEOUT_MS } = require('../lib/sheet-webhook');
  assert.strictEqual(TIMEOUT_MS, 6000);
  const h = await mockHook('slow');
  const LINK = { token: 'tokGeneral0000000000', event_id: 'EVK', role: '참가자', title: '일반 참관 사전등록', enabled: 'yes',
    fields: null, header: null, sheet: JSON.stringify({ type: 'general', tab: '일반참관' }), event_name: '이벤트코리아 2027' };
  const pool = require('../db/pool');   // 앞 시험이 넣어 둔 가짜 pool
  const prevQuery = pool.query;
  pool.query = async (sql) => (/FROM register_links l JOIN events/.test(sql) ? { rows: [LINK] } : { rows: [], rowCount: 1 });
  process.env.SHEET_WEBHOOK_URL = h.url;
  const express = require('express');
  const { publicRouter } = require('../routes/register');
  const app = express(); app.use('/r', publicRouter);
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  try {
    const t0 = Date.now();
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/r/${LINK.token}/submit`, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ ...V, consent: 'yes' }) });
    const ms = Date.now() - t0;
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(await r.json(), { ok: true });
    console.log(`[실측] 시트 무응답일 때 /submit 응답까지 ${ms}ms`);
    assert.ok(ms >= 5900 && ms < 6800, `대기 ${ms}ms`);
  } finally {
    pool.query = prevQuery; delete process.env.SHEET_WEBHOOK_URL;
    srv.closeAllConnections?.(); srv.close(); h.close();
  }
});

/* ── 시간 초과 한도·중복 건너뜀·재전송 (12-18 16:04 바이어 접수 3초 시간 초과 뒤) ── */

test('기본 시간 초과 6초 — 4초 늦게 오는 성공 응답도 성공으로 받는다(3초였으면 실패)', async () => {
  const h = await mockHook(4000);
  try {
    const r = await sendToSheet(GENERAL, V, { url: h.url, submissionId: 'R-4' });
    assert.deepStrictEqual([r.sent, r.ok], [true, true]);
    const r3 = await sendToSheet(GENERAL, V, { url: h.url, submissionId: 'R-4', timeoutMs: 3000 });
    assert.deepStrictEqual([r3.ok, r3.error], [false, '시간 초과']);
  } finally { h.close(); }
});

test('Code.gs가 «이미 있음»(duplicate)으로 답하면 성공 — 실패 기록 안 남김', async () => {
  const h = await mockHook('dup');
  try {
    const pool = fakePool();
    const r = await sheetAfterStage(pool, GENERAL, V, 'R-5', { url: h.url });
    assert.deepStrictEqual([r.sent, r.ok, r.duplicate], [true, true, true]);
    assert.strictEqual(pool.q.length, 0);
  } finally { h.close(); }
});

/* 재전송용 가짜 DB — register_submissions·register_links·activity_log만 흉내 */
function resendPool(link) {
  const subs = { 'R-100': { id: 'R-100', token: link.token, event_id: 'EVK', role: '참가자', data: JSON.stringify(V), status: '', created_at: '2026-12-18 16:04' } };
  const log = [];
  return {
    log, links: [link],
    async query(sql, a = []) {
      if (/INSERT INTO activity_log/.test(sql)) {
        // sheetAfterStage: [id, ts, target, detail, link, action] / resendSubmission: [id, ts, name, action, target, detail]
        const fromStage = /\$6,\$3,\$4,\$5/.test(sql);
        log.push(fromStage ? { ts: a[1], action: a[5], target: a[2], detail: a[3], args: a }
          : { ts: a[1], action: a[3], target: a[4], detail: a[5], args: a });
        return { rowCount: 1 };
      }
      if (/FROM register_submissions WHERE id/.test(sql)) return { rows: subs[a[0]] ? [subs[a[0]]] : [] };
      if (/FROM register_links l LEFT JOIN events/.test(sql)) return { rows: this.links.filter((l) => l.token === a[0]) };
      if (/SELECT ts, target, detail FROM activity_log WHERE action/.test(sql)) return { rows: log.filter((x) => x.action === a[0]).reverse().slice(0, a[1]) };
      if (/SELECT detail FROM activity_log WHERE action/.test(sql)) return { rows: log.filter((x) => x.action === a[0]) };
      if (/SELECT 1 FROM activity_log WHERE action = \$1 AND detail LIKE/.test(sql)) {
        const mid = a[1].replace(/^%|%$/g, '');
        return { rows: log.filter((x) => x.action === a[0] && x.detail.includes(mid)) };
      }
      throw new Error('모르는 SQL: ' + sql.slice(0, 60));
    },
  };
}
const PII = ['김테스트', 'kim@gana.test', '010-0000-0000', '가나상사', '127.0.0.1'];
const noPII = (x, what) => { const t = JSON.stringify(x); for (const b of PII) assert.ok(!t.includes(b), `${what}에 ${b}`); };

test('재전송 — 실패 목록(접수 번호를 기록에서 읽음) → 시험 → --apply → 재전송함 표시', async () => {
  const slow = await mockHook('slow');
  const h = await mockHook('ok');
  const pool = resendPool({ ...GENERAL, token: 'tokG' });
  try {
    await sheetAfterStage(pool, pool.links[0], V, 'R-100', { url: slow.url, timeoutMs: 200 });
    let list = await listSheetFailures(pool);
    assert.strictEqual(list.length, 1);
    assert.deepStrictEqual([list[0].submissionId, list[0].type, list[0].tab, list[0].error, list[0].resent], ['R-100', 'general', '일반참관', '시간 초과', false]);
    noPII(list, '실패 목록');

    const dry = await resendSubmission(pool, 'R-100', { url: h.url });
    assert.deepStrictEqual([dry.ok, dry.dryRun, dry.canDedup, dry.type], [true, true, true, 'general']);
    assert.ok(dry.fields.includes('submissionId') && dry.fields.includes('name'));
    assert.strictEqual(h.got.length, 0, '시험은 보내지 않는다');
    noPII(dry, '시험 결과');

    const r = await resendSubmission(pool, 'R-100', { apply: true, url: h.url, by: '시험' });
    assert.deepStrictEqual([r.ok, r.sent, r.duplicate], [true, true, false]);
    assert.strictEqual(h.got.length, 1);
    assert.strictEqual(h.got[0].get('submissionId'), 'R-100');
    assert.strictEqual(h.got[0].get('name'), '김테스트', '시트에는 신청 내용 그대로');
    noPII(r, '재전송 결과');
    noPII(pool.log.map((x) => x.args), '활동 기록');

    list = await listSheetFailures(pool);
    assert.strictEqual(list[0].resent, true);

    const again = await resendSubmission(pool, 'R-100', { apply: true, url: h.url });
    assert.strictEqual(again.ok, false, '이미 재전송한 건 --force 없이 안 보냄');
    assert.strictEqual(h.got.length, 1);
    const forced = await resendSubmission(pool, 'R-100', { apply: true, force: true, url: h.url });
    assert.strictEqual(forced.ok, true);
  } finally { slow.close(); h.close(); }
});

test('재전송 — 시트가 «이미 있음»이면 줄 안 더한 성공으로 기록', async () => {
  const h = await mockHook('dup');
  const pool = resendPool({ ...GENERAL, token: 'tokG' });
  try {
    const r = await resendSubmission(pool, 'R-100', { apply: true, url: h.url });
    assert.deepStrictEqual([r.ok, r.duplicate], [true, true]);
    assert.match(pool.log[0].detail, /신청 R-100 · 이미 있음\(건너뜀\)$/);
  } finally { h.close(); }
});

test('재전송 — 접수 번호 칸 없는 탭(바이어)은 --checked 없이 안 보냄, 실패해도 성공 기록 없음', async () => {
  const h = await mockHook('ok');
  const bad = await mockHook('500');
  const pool = resendPool({ ...GENERAL, token: 'tokV', title: '바이어 사전등록', sheet: JSON.stringify({ type: 'visitor' }) });
  pool.links[0].token = 'tokV';
  try {
    const sub = await pool.query('SELECT id FROM register_submissions WHERE id = $1', ['R-100']);
    sub.rows[0].token = 'tokV';
    const dry = await resendSubmission(pool, 'R-100', { url: h.url });
    assert.deepStrictEqual([dry.ok, dry.canDedup, dry.tab], [true, false, '바이어']);
    const no = await resendSubmission(pool, 'R-100', { apply: true, url: h.url });
    assert.strictEqual(no.ok, false);
    assert.match(no.error, /--checked/);
    assert.strictEqual(h.got.length, 0);
    const fail = await resendSubmission(pool, 'R-100', { apply: true, checked: true, url: bad.url });
    assert.deepStrictEqual([fail.ok, fail.error], [false, 'HTTP 500']);
    assert.strictEqual(pool.log.length, 0, '실패한 재전송은 성공 기록 안 남김');
    const ok = await resendSubmission(pool, 'R-100', { apply: true, checked: true, url: h.url });
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(h.got[0].get('type'), 'visitor');
  } finally { h.close(); bad.close(); }
});

test('재전송 — 잘못된 번호·없는 번호·링크 꺼짐·주소 없음', async () => {
  const pool = resendPool({ ...GENERAL, token: 'tokG' });
  assert.match((await resendSubmission(pool, "R-1' OR 1=1")).error, /모양/);
  assert.match((await resendSubmission(pool, 'R-999')).error, /없어요/);
  assert.match((await resendSubmission(pool, 'R-100', { apply: true, url: '' })).error, /SHEET_WEBHOOK_URL/);
  pool.links[0].sheet = null;
  assert.match((await resendSubmission(pool, 'R-100', { apply: true, url: 'http://127.0.0.1:9/x' })).error, /꺼져/);
});
