/* 메일 분류·스레드 이어서 — node --test backend-node/test/mail-thread-auto.test.js
   1) 받은메일 가져오기가 Gmail 메일함에서만 X-GM-THRID를 받아 thread_url을 채우는지(가짜 IMAP·가짜 pool로 처리기를 직접 돌림)
   2) /api/data가 mail_tag를 받고, 목록 밖 값은 막는지
   3) 주인 없는 메일 «연결»이 분류·링크를 옮기는지
   4) 시험 계정에 thread_url을 가리는지
   DB·메일 서버에 닿지 않는다. 메일 본문은 지어낸 글자다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');

/* ── 가짜 pool: SQL 글자로 답을 고른다 ── */
const sqls = [];
const state = { box: null, unassigned: null };
const answer = (sql) => {
  if (/FROM event_mailboxes/.test(sql)) return state.box ? [{ b: state.box }] : [];
  if (/FROM exhibitors WHERE event_id/.test(sql)) return [{ id: 'X-1', company_name: '가나상사' }];
  if (/FROM exhibitor_contacts xc/.test(sql)) return [{ exhibitor_id: 'X-1', email: 'buyer@acme.test' }];
  if (/SELECT \* FROM mail_unassigned WHERE id/.test(sql)) return state.unassigned ? [state.unassigned] : [];
  if (/SELECT id, event_id FROM exhibitors WHERE id/.test(sql)) return [{ id: 'X-1', event_id: 'EV' }];
  return [];
};
const client = { query: async (sql, vals) => { sqls.push({ sql, vals }); return { rows: answer(sql), rowCount: 1 }; }, release() {} };
const fakePool = { query: client.query, connect: async () => client, on() {} };
require.cache[require.resolve(path.join(__dirname, '../db/pool'))] = { id: 'pool', filename: 'pool', loaded: true, exports: fakePool };

/* ── 가짜 IMAP(imapflow) ── */
const imapCalls = [];
let caps = new Set();
const THRID = '1883355465398485168';   // 0x1a2307c6b7c1b1b0 꼴의 10진수
const raw = (from, subject) => Buffer.from(`From: ${from}\r\nTo: event@example.com\r\nSubject: ${subject}\r\nDate: Mon, 28 Dec 2026 10:00:00 +0900\r\nMessage-ID: <${Math.random()}@test>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n(시험용 본문)\r\n`);
class FakeImap {
  constructor() { this.capabilities = caps; this.mailbox = { exists: 2 }; }
  async connect() {}
  async getMailboxLock() { return { release() {} }; }
  async *fetch(range, query) {
    imapCalls.push(query);
    const now = new Date();
    yield { uid: 11, internalDate: now, envelope: { from: [{ address: 'buyer@acme.test', name: '바이어' }], subject: '참가 관련 문의', date: now, to: [], cc: [] }, ...(query.threadId ? { threadId: THRID } : {}) };
    yield { uid: 12, internalDate: now, envelope: { from: [{ address: 'stranger@other.test', name: '모르는 사람' }], subject: '처음 연락드립니다', date: now, to: [], cc: [] }, ...(query.threadId ? { threadId: '77' } : {}) };
  }
  async fetchOne(uid) { return { uid, source: uid === 11 ? raw('바이어 <buyer@acme.test>', '참가 관련 문의') : raw('모르는 사람 <stranger@other.test>', '처음 연락드립니다') }; }
  async logout() {} close() {} on() {}
}
require.cache[require.resolve('imapflow')] = { id: 'imapflow', filename: 'imapflow', loaded: true, exports: { ImapFlow: FakeImap } };

const { syncInboxHandler } = require('../lib/mail/sync-inbox');
const { gmailThreadUrl, wantsThread, MAIL_TAGS, okMailTag } = require('../lib/mail/thread-url');
const { maskRows } = require('../middleware/test-mask');
const dataRouter = require('../routes/data');
const mailRouter = require('../routes/mail');
const handlerOf = (router, p, m = 'post') => router.stack.find((l) => l.route && l.route.path === p && l.route.methods[m]).route.stack.at(-1).handle;
const call = (h, req) => new Promise((resolve) => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, json: j }); } };
  h(req, res);
});
const FRONT = () => import(pathToFileURL(path.join(ROOT, 'js/shared/mail/mail-thread.js')).href);
const inserts = (re) => sqls.filter((s) => re.test(s.sql));

test('스레드 번호 → Gmail 주소 (16진수, 계정 주소로)', async () => {
  assert.strictEqual(gmailThreadUrl(THRID, { username: 'Event@Gmail.com' }),
    `https://mail.google.com/mail/u/event@gmail.com/#all/${BigInt(THRID).toString(16)}`);
  assert.strictEqual(gmailThreadUrl('255', {}), 'https://mail.google.com/mail/u/0/#all/ff');
  for (const bad of [undefined, null, '', '0', 'abc', '12a', '-5', '1'.repeat(21), 'javascript:1'])
    assert.strictEqual(gmailThreadUrl(bad, { username: 'e@gmail.com' }), null, String(bad));
  // 계정 칸에 이상한 글자가 있으면 u/0으로
  assert.match(gmailThreadUrl('255', { username: 'a/b@x.com' }), /\/u\/0\//);
  // 화면 허용 검사를 통과한다
  const { safeThreadUrl } = await FRONT();
  assert.ok(safeThreadUrl(gmailThreadUrl(THRID, { username: 'event@gmail.com' })));
});

test('Gmail일 때만 스레드 번호를 묻는다', () => {
  const gx = { capabilities: new Set(['X-GM-EXT-1']) };
  assert.strictEqual(wantsThread({ provider: 'gmail' }, gx), true);
  assert.strictEqual(wantsThread({ provider: 'mailplug' }, gx), false);
  assert.strictEqual(wantsThread({ provider: 'gmail' }, { capabilities: new Set() }), false);
  assert.strictEqual(wantsThread({ provider: 'naverworks' }, { capabilities: new Set(['OBJECTID']) }), false);
  assert.strictEqual(wantsThread(null, gx), false);
});

async function runSync(box, capSet) {
  sqls.length = 0; imapCalls.length = 0; caps = capSet; state.box = box;
  return call(syncInboxHandler, { params: { eventId: 'EV' }, body: { apply: true }, user: { email: 'staff@13100m.net', name: '직원' } });
}

test('받은메일 가져오기 — Gmail: 아는 사람 기록·주인 없는 메일에 thread_url', async () => {
  const r = await runSync({ provider: 'gmail', username: 'event@gmail.com', from_addr: 'event@gmail.com' }, new Set(['X-GM-EXT-1']));
  assert.strictEqual(r.json.ok, true, JSON.stringify(r.json));
  assert.strictEqual(imapCalls[0].threadId, true);
  const log = inserts(/INSERT INTO exhibitor_logs/)[0];
  assert.ok(log, '참가사 기록 INSERT');
  assert.match(log.sql, /mail_uid, thread_url\)/);
  assert.strictEqual(log.vals.at(-1), `https://mail.google.com/mail/u/event@gmail.com/#all/${BigInt(THRID).toString(16)}`);
  const un = inserts(/INSERT INTO mail_unassigned/)[0];
  assert.ok(un, '주인 없는 메일 INSERT');
  assert.match(un.sql, /cc_addrs, thread_url\)/);
  assert.strictEqual(un.vals.at(-1), 'https://mail.google.com/mail/u/event@gmail.com/#all/4d');
  // 분류(mail_tag)는 가져오기가 정하지 않는다 — 사람이 고른다
  assert.ok(sqls.every((s) => !/mail_tag/.test(s.sql)));
});

test('받은메일 가져오기 — 메일플러그: 스레드 번호를 묻지 않고 thread_url은 비움(예전 가져오기 그대로)', async () => {
  const r = await runSync({ provider: 'mailplug', username: 'event@example.com', from_addr: 'event@example.com' }, new Set(['X-GM-EXT-1', 'OBJECTID']));
  assert.strictEqual(r.json.ok, true, JSON.stringify(r.json));
  assert.deepStrictEqual(Object.keys(imapCalls[0]).sort(), ['envelope', 'internalDate', 'uid']);
  assert.strictEqual(inserts(/INSERT INTO exhibitor_logs/)[0].vals.at(-1), null);
  assert.strictEqual(inserts(/INSERT INTO mail_unassigned/)[0].vals.at(-1), null);
  // 기록 칸 값은 예전과 같다(분류 «받은 메일», 방향 in, 상태 open)
  const v = inserts(/INSERT INTO exhibitor_logs/)[0].vals;
  assert.strictEqual(v[4], '받은 메일'); assert.strictEqual(v[10], 'in'); assert.strictEqual(v[11], 'open');
});

test('/api/data — 기록 두 표가 mail_tag를 받고, 목록 밖 값은 400', async () => {
  const post = handlerOf(dataRouter, '/');
  for (const sheet of ['exhibitor_logs', 'speaker_logs']) {
    sqls.length = 0;
    const ok = await call(post, { body: { sheet, action: 'upsertPartial', data: { id: 'XL-1', mail_tag: '불참' } }, user: {} });
    assert.notStrictEqual(ok.code, 400, JSON.stringify(ok.json));
    const ins = sqls.find((s) => new RegExp(`INSERT INTO ${sheet} `).test(s.sql));
    assert.ok(ins, `${sheet} INSERT`);
    assert.match(ins.sql, /"?mail_tag"?/);
    assert.ok(ins.vals.includes('불참'));
    assert.doesNotMatch(ins.sql, /thread_url/);   // 화면은 링크를 못 바꾼다
    // 비우기도 된다
    const clear = await call(post, { body: { sheet, action: 'upsertPartial', data: { id: 'XL-1', mail_tag: '' } }, user: {} });
    assert.notStrictEqual(clear.code, 400);
    // 목록 밖 값
    sqls.length = 0;
    const bad = await call(post, { body: { sheet, action: 'upsertPartial', data: { id: 'XL-1', mail_tag: '<b>스팸</b>' } }, user: {} });
    assert.strictEqual(bad.code, 400);
    assert.ok(sqls.every((s) => !/INSERT/.test(s.sql)), '막힌 저장은 DB에 안 간다');
    // thread_url을 보내도 버린다
    sqls.length = 0;
    await call(post, { body: { sheet, action: 'upsertPartial', data: { id: 'XL-1', thread_url: 'javascript:alert(1)' } }, user: {} });
    assert.ok(sqls.every((s) => !/thread_url/.test(s.sql)));
  }
  // 시험 계정은 저장 자체가 막힌다(예전 그대로)
  const t = await call(post, { body: { sheet: 'exhibitor_logs', action: 'upsertPartial', data: { id: 'XL-1', mail_tag: '불참' } }, user: { isTest: true } });
  assert.strictEqual(t.code, 403);
});

test('분류 목록 — 서버와 화면이 같다', async () => {
  const { MAIL_TAGS: FRONT_TAGS } = await FRONT();
  assert.deepStrictEqual(MAIL_TAGS, FRONT_TAGS);
  assert.ok(okMailTag(undefined) && okMailTag('') && okMailTag(null) && okMailTag('반송'));
  assert.ok(!okMailTag('기타') && !okMailTag(1));
});

test('주인 없는 메일 «연결» — 분류·링크를 새 기록 줄로 옮긴다', async () => {
  const link = handlerOf(mailRouter, '/unassigned/:id/link');
  const base = { id: 'MU-1', event_id: 'EV', mail_box: 'INBOX', mail_uid: '12', ts: '2026-12-28 10:00', from_addr: 'stranger@other.test',
    from_name: '모르는 사람', subject: '처음 연락드립니다', body: '(시험용 본문)', warnings: '[]', status: 'new' };
  for (const [extra, want] of [
    [{ mail_tag: '협찬', thread_url: 'https://mail.google.com/mail/u/0/#all/4d' }, ['협찬', 'https://mail.google.com/mail/u/0/#all/4d']],
    [{}, [null, null]],   // 값 없는 옛 줄 — 빈 칸 그대로
  ]) {
    sqls.length = 0; state.box = { provider: 'gmail', username: 'event@gmail.com' }; state.unassigned = { ...base, ...extra };
    const r = await call(link, { params: { id: 'MU-1' }, body: { t: 'ex', ownerId: 'X-1' }, user: { email: 'staff@13100m.net' } });
    assert.strictEqual(r.json.ok, true, JSON.stringify(r.json));
    const ins = inserts(/INSERT INTO exhibitor_logs/)[0];
    assert.match(ins.sql, /mail_tag, thread_url\)/);
    assert.deepStrictEqual(ins.vals.slice(-2), want);
    // 다른 칸은 예전 그대로
    assert.strictEqual(ins.vals[4], '받은 메일'); assert.strictEqual(ins.vals[11], 'in'); assert.strictEqual(ins.vals[12], 'open');
  }
});

test('시험 계정 — thread_url을 가린다(화면은 «***»를 링크로 안 본다)', async () => {
  const url = 'https://mail.google.com/mail/u/event@gmail.com/#all/ff';
  for (const t of ['exhibitor_logs', 'speaker_logs']) {
    const [m] = maskRows(t, [{ id: 'L1', thread_url: url, mail_tag: '불참' }]);
    assert.strictEqual(m.thread_url, '***');
    assert.strictEqual(m.mail_tag, '불참');   // 분류는 개인정보가 아니다
    assert.strictEqual(maskRows(t, [{ id: 'L2', thread_url: null }])[0].thread_url, null);
  }
  const { safeThreadUrl, threadBtnHtml } = await FRONT();
  assert.strictEqual(safeThreadUrl('***'), '');
  assert.strictEqual(threadBtnHtml({ thread_url: '***' }), '');
});

test('화면 분류 고르기 — 펼친 메일 단추 줄, 저장은 mail_tag만', async () => {
  const { mailTagPickHtml } = await FRONT();
  const h = mailTagPickHtml('ex', { id: "XL-1'x", mail_tag: '취소' });
  assert.match(h, /data-mail-tag-pick/);
  assert.match(h, /onchange="setMailTag\('ex','XL-1/);
  assert.match(h, /<option value="취소" selected>/);
  assert.match(h, /<option value="">없음<\/option>/);
  assert.match(mailTagPickHtml('sp', { id: 'SL-1', mail_tag: '옛값' }), /<option value="옛값" selected>/);
  assert.strictEqual(mailTagPickHtml('ex', {}), '');
  const mark = fs.readFileSync(path.join(ROOT, 'js/shared/mail/mail-mark.js'), 'utf8');
  assert.match(mark, /mailTagPickHtml\(t, l\)/);
  assert.match(mark, /save\(t, \{ id, mail_tag: tag \}\)/);
  assert.match(mark, /window\.setMailTag = setMailTag/);
});
