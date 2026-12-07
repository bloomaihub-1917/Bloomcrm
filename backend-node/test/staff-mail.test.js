/* 직원이 회사 계정(@13100m.net)으로 보낸 메일을 받는 사람(To→Cc)으로 붙이는지 — node --test backend-node/test/staff-mail.test.js
   DB·메일 서버 없이 가짜 pool·가짜 메일함으로 받은메일함 가져오기, 주인 없는 메일 추천, 다시 붙이기 스크립트를 직접 부른다 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

/* ── 가짜 DB ── */
const BOX = { event_id: 'EVK', provider: 'gmail', username: 'eventkoreabiz@gmail.com', from_addr: 'eventkoreabiz@gmail.com', host_domains: '', ignore_domains: '', pass_enc: 'x' };
let db;
const reset = () => {
  db = {
    calls: [],
    speakers: [{ id: 'SP-1', name_snapshot: '김연사', name_en: '', guide_sent_at: '2026-11-01', invite_replied_at: '', email1: 'sp@univ.edu', email2: '' }],
    exhibitors: [{ id: 'EX-1', company_name: '에이크미' }, { id: 'EX-2', company_name: '스튜디오블룸' }],
    exContacts: [{ exhibitor_id: 'EX-1', email: 'ceo@acme.com', email1: '', email2: '' }, { exhibitor_id: 'EX-2', email: 'me@bloomtest.kr' }],
    knownUn: ['6'],
    unassigned: [],
    outLogs: [],
  };
};
reset();
const q = async (sql, params = []) => {
  db.calls.push({ sql, params });
  if (/^\s*(CREATE|ALTER|BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [], rowCount: 0 };
  if (/FROM event_mailboxes/.test(sql)) return { rows: [BOX] };
  if (/FROM settings/.test(sql)) return { rows: [] };
  if (/FROM speakers s LEFT JOIN contacts/.test(sql)) return { rows: db.speakers };
  if (/FROM speaker_contacts/.test(sql)) return { rows: [] };
  if (/SELECT id, company_name FROM exhibitors/.test(sql)) return { rows: db.exhibitors };
  if (/FROM exhibitor_contacts xc/.test(sql)) return { rows: db.exContacts };
  if (/FROM (speaker|exhibitor)_logs WHERE direction/.test(sql)) return { rows: db.outLogs };
  if (/SELECT mail_uid FROM mail_unassigned/.test(sql)) return { rows: db.knownUn.map((u) => ({ mail_uid: u })) };
  if (/FROM mail_unassigned\s+WHERE status = 'new' AND mail_box = 'INBOX'/.test(sql)) return { rows: db.unassigned.filter((r) => r.status === 'new') };
  if (/FROM mail_unassigned WHERE id = \$1 FOR UPDATE/.test(sql)) return { rows: db.unassigned.filter((r) => r.id === params[0]) };
  if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { rows: [], rowCount: 1 };
  return { rows: [], rowCount: 0 };
};
const fakePool = { query: q, connect: async () => ({ query: q, release() {} }), on() {}, end: async () => {} };
require.cache[require.resolve(path.join(__dirname, '../db/pool'))] = { id: 'pool', filename: 'pool', loaded: true, exports: fakePool };

/* ── 가짜 메일함 ── */
const mime = (m) => Buffer.from([
  ...[`From: ${m.from}`, `To: ${m.to.join(', ')}`, m.cc ? `Cc: ${m.cc.join(', ')}` : null, `Subject: ${m.subject}`,
    'Date: Tue, 02 Dec 2026 10:00:00 +0900', 'Content-Type: text/plain; charset=utf-8'].filter(Boolean),
  '', '안녕하세요. 본문입니다.'].join('\r\n'));
const addr = (a) => { const m = String(a).match(/^(.*?)\s*<(.+)>$/); return m ? { name: m[1], address: m[2] } : { name: '', address: a }; };
let MAILS = [];
const fakeImap = () => ({
  mailbox: { exists: MAILS.length },
  async connect() {}, async logout() {},
  async getMailboxLock() { this.mailbox = { exists: MAILS.length }; return { release() {} }; },
  async *fetch(range, opts, o2) {
    const pick = o2 && o2.uid ? MAILS.filter((m) => String(range).split(',').includes(String(m.uid))) : MAILS;
    for (const m of pick) yield { uid: m.uid, internalDate: new Date('2026-12-02T01:00:00Z'),
      envelope: { from: [addr(m.from)], to: m.to.map(addr), cc: (m.cc || []).map(addr), subject: m.subject, date: new Date('2026-12-02T01:00:00Z') } };
  },
  async fetchOne(uid) { const m = MAILS.find((x) => String(x.uid) === String(uid)); return m ? { uid: m.uid, source: mime(m) } : null; },
});
const box = require('../lib/mail/box');
Object.assign(box, { boxOf: async () => BOX, imapClient: fakeImap, partDone: async () => false, markSynced: async () => {}, secretKey: () => Buffer.alloc(32) });
const { syncInboxHandler } = require('../lib/mail/sync-inbox');
const { matchStaffMail, counterOf } = require('../lib/mail/staff-mail');

const run = (handler, req) => new Promise((resolve) => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ status: this.code, json: j }); } };
  handler(req, res);
});
const inserts = (re) => db.calls.filter((c) => /^\s*INSERT/i.test(c.sql) && re.test(c.sql));

test('matchStaffMail — To 한 곳이면 붙이고, 여러 곳·숨은참조·모르는 주소는 사람이 고른다', () => {
  const by = new Map([['ceo@acme.com', { t: 'ex', id: 'EX-1' }], ['sales@acme.com', { t: 'ex', id: 'EX-1' }], ['sp@univ.edu', { t: 'sp', id: 'SP-1' }]]);
  const o = { self: new Set(['eventkoreabiz@gmail.com']), hostDomains: [] };
  const A = (...xs) => xs.map((a) => ({ name: '', addr: a }));
  assert.deepStrictEqual(matchStaffMail({ to: A('ceo@acme.com'), cc: A('eventkoreabiz@gmail.com', 'jryu@13100m.net') }, by, o).who, { t: 'ex', id: 'EX-1' });
  assert.strictEqual(matchStaffMail({ to: A('ceo@acme.com', 'sales@acme.com', 'new@acme.com') }, by, o).who.id, 'EX-1', '같은 회사 동료는 한 곳');
  assert.strictEqual(matchStaffMail({ to: A('ceo@acme.com', 'sp@univ.edu') }, by, o).why, 'multi');
  assert.strictEqual(matchStaffMail({ to: A('ceo@acme.com', 'x@other.com') }, by, o).why, 'multi', '다른 회사가 섞이면 사람이 고름');
  assert.strictEqual(matchStaffMail({ to: A('eventkoreabiz@gmail.com'), cc: A('goo@13100m.net') }, by, o).why, 'bcc');
  assert.strictEqual(matchStaffMail({ to: A('x@nowhere.com') }, by, o).why, 'unknown');
  assert.strictEqual(matchStaffMail({ to: A('eventkoreabiz@gmail.com'), cc: A('sp@univ.edu') }, by, o).from, 'cc', 'To에 바깥 주소가 없으면 Cc');
  assert.strictEqual(matchStaffMail({ to: A('x@nowhere.com'), cc: A('sp@univ.edu') }, by, o).why, 'unknown', 'To에 모르는 상대가 있으면 Cc로 붙이지 않음');
});

test('받은메일함 가져오기 — 직원 발신은 받는 사람의 «보낸 기록», 못 정하면 받는 사람과 함께 주인 없는 메일', async () => {
  reset();
  MAILS = [
    { uid: 1, from: '류재영 <jryu@13100m.net>', to: ['ceo@acme.com'], cc: ['eventkoreabiz@gmail.com'], subject: '부스 안내' },
    { uid: 2, from: 'jryu@13100m.net', to: ['x@unknown.com'], cc: ['eventkoreabiz@gmail.com'], subject: '제안' },
    { uid: 3, from: 'jryu@13100m.net', to: ['ceo@acme.com', 'boss@other.com'], subject: '둘에게' },
    { uid: 4, from: 'goo@13100m.net', to: ['sp@univ.edu'], cc: ['eventkoreabiz@gmail.com'], subject: '연사님께' },
    { uid: 5, from: 'CEO <ceo@acme.com>', to: ['eventkoreabiz@gmail.com'], subject: '문의' },
    { uid: 6, from: 'jryu@13100m.net', to: ['ceo@acme.com'], subject: '이미 대기 중' },
    { uid: 7, from: 'jryu@13100m.net', to: ['eventkoreabiz@gmail.com'], subject: '숨은참조' },
  ];
  const r = await run(syncInboxHandler, { params: { eventId: 'EVK' }, body: { apply: true }, user: { email: 't@13100m.net', name: '테스트' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  const ex = inserts(/INTO exhibitor_logs/), sp = inserts(/INTO speaker_logs/);
  assert.strictEqual(ex.length, 2, '참가사 기록: 직원 발송 1 + 바깥에서 온 받은 메일 1');
  const exOut = ex.find((c) => c.params[10] === 'out');
  assert.ok(exOut, '직원 발송은 direction out');
  assert.strictEqual(exOut.params[1], 'EX-1'); assert.strictEqual(exOut.params[4], '직원 발송');
  assert.match(exOut.params[3], /ceo@acme\.com/); assert.doesNotMatch(exOut.params[3], /13100m/, '상대 칸에 직원 주소 없음');
  assert.match(exOut.params[8], /류재영 발송/);
  assert.strictEqual(exOut.params[11], 'done', '직원 발송 기록은 답할 일이 아니다 — sync-sent 보낸 기록과 같이 done(가드 지적 3)');
  assert.strictEqual(ex.find((c) => c.params[10] === 'in').params[11], 'open', '받은 메일은 예전처럼 open');
  assert.strictEqual(ex.find((c) => c.params[10] === 'in').params[5], '문의', '바깥에서 온 메일은 예전처럼 받은 메일');
  assert.strictEqual(sp.length, 1); assert.strictEqual(sp[0].params[10], 'out');
  assert.ok(!db.calls.some((c) => /UPDATE speakers SET invite_replied_at/.test(c.sql)), '직원이 보낸 메일은 회신 받음이 아니다');
  const un = inserts(/INTO mail_unassigned/);
  assert.deepStrictEqual(un.map((c) => c.params[2]).sort(), ['2', '3', '7'], '모르는 주소·여러 곳·숨은참조는 주인 없는 메일 (6은 이미 대기 중이라 다시 붙이기 스크립트 몫)');
  const u2 = un.find((c) => c.params[2] === '2');
  assert.deepStrictEqual(JSON.parse(u2.params[11]), [{ name: '', addr: 'x@unknown.com' }], '받는 사람 저장');
  assert.deepStrictEqual(JSON.parse(u2.params[12]), [{ name: '', addr: 'eventkoreabiz@gmail.com' }], '참조 저장');
  assert.ok(![...ex, ...sp].some((c) => c.params[9] === '6'), '이미 대기 중인 메일은 두 번 남기지 않는다');
});

test('주인 없는 메일 «상대 주소» — 직원 발신이면 받는 사람, 아니면 보낸 사람', () => {
  const o = { self: new Set(['eventkoreabiz@gmail.com']), hostDomains: [] };
  const staff = counterOf({ from_addr: 'jryu@13100m.net', to_addrs: '[{"name":"대표","addr":"ceo@acme.com"}]', cc_addrs: '[{"name":"","addr":"eventkoreabiz@gmail.com"}]' }, o);
  assert.strictEqual(staff.addr, 'ceo@acme.com'); assert.strictEqual(staff.staff, true); assert.deepStrictEqual(staff.addrs, ['ceo@acme.com']);
  assert.strictEqual(counterOf({ from_addr: 'jryu@13100m.net', to_addrs: null }, o).addr, '', '받는 사람을 모르는 옛 줄은 상대 없음(직원 주소를 상대로 쓰지 않음)');
  assert.strictEqual(counterOf({ from_addr: 'A@x.com' }, o).addr, 'a@x.com');
});

test('주인 없는 메일 창 — 직원 메일은 받는 사람으로 추천, 직원 주소 연결 이력(+6점)이 다른 메일로 번지지 않는다', async () => {
  reset();
  const express = require('express'); const http = require('http');
  const router = require('../routes/mail');
  const rows = [
    { id: 'MU-1', event_id: 'EVK', status: 'new', from_addr: 'jryu@13100m.net', from_name: '류재영', subject: '부스 안내', body: '안녕하세요', to_addrs: '[{"name":"","addr":"ceo@acme.com"}]', cc_addrs: null, warnings: '[]' },
    { id: 'MU-2', event_id: 'EVK', status: 'new', from_addr: 'jryu@13100m.net', from_name: '류재영', subject: '다른 회사', body: '안녕하세요', to_addrs: '[{"name":"","addr":"y@zeta.com"}]', cc_addrs: null, warnings: '[]' },
  ];
  const linked = [{ from_addr: 'jryu@13100m.net', to_addrs: null, linked_t: 'ex', linked_id: 'EX-1' }];   // 예전에 직원 메일 하나를 EX-1에 연결함
  const orig = fakePool.query;
  fakePool.query = async (sql, p) => {
    if (/FROM mail_unassigned WHERE event_id = \$1 AND status = 'new'/.test(sql)) return { rows };
    if (/FROM mail_unassigned\s+WHERE event_id = \$1 AND status = 'linked'/.test(sql)) return { rows: linked };
    if (/FROM exhibitors x\s+LEFT JOIN exhibitor_contacts/.test(sql)) return { rows: [{ id: 'EX-1', company_name: '에이크미', name: '대표', email: 'ceo@acme.com' }] };
    return orig(sql, p);
  };
  const app = express(); app.use(express.json()); app.use((req, res, next) => { req.user = { email: 't@13100m.net' }; next(); }); app.use('/api/mail', router);
  const out = await new Promise((resolve) => { const srv = app.listen(0, () => http.get({ port: srv.address().port, path: '/api/mail/unassigned/EVK' }, (res) => {
    let t = ''; res.on('data', (c) => t += c); res.on('end', () => { srv.close(); resolve(JSON.parse(t)); }); })); });
  fakePool.query = orig;
  assert.ok(out.ok, out.error);
  const [a, b] = out.items;
  assert.strictEqual(a.suggestions[0].id, 'EX-1'); assert.strictEqual(a.suggestions[0].why, '받는 사람 주소');
  assert.strictEqual(a.staff.to, 'ceo@acme.com'); assert.strictEqual(a.fwd, null); assert.strictEqual(a.contact_addr, 'ceo@acme.com');
  assert.deepStrictEqual(b.suggestions, [], '직원 주소로 연결한 이력은 다른 회사에 보낸 메일 추천에 쓰지 않는다');
});

const REMATCH = path.join(__dirname, '../db/oneoff/rematch-staff-mail.js');
// 머리 한 통 — 그 줄과 같은 메일(제목·보낸 사람·날짜)이어야 쓴다. 2026-12-02T01:00Z = 한국 10:00
const H = (uid, to, cc = [], extra = {}) => [String(uid), { to: to.map((addr) => ({ name: '', addr })), cc: cc.map((addr) => ({ name: '', addr })),
  subject: `제목${uid}`, from: 'jryu@13100m.net', date: new Date('2026-12-02T01:00:00Z'), ...extra }];
test('다시 붙이기(rematch-staff-mail) — 머리를 다시 읽어 나누고, 저장하면 보낸 기록·연결·받는 사람 칸', async () => {
  reset();
  const row = (id, uid, extra = {}) => ({ id, event_id: 'EVK', mail_box: 'INBOX', mail_uid: String(uid), ts: '2026-12-02 10:00', from_addr: 'jryu@13100m.net', from_name: '류재영',
    subject: `제목${uid}`, body: '안녕하세요', status: 'new', linked_t: null, linked_id: null, handled_by: null, to_addrs: null, cc_addrs: null, ...extra });
  db.unassigned = [row('MU-1', 11), row('MU-2', 12), row('MU-3', 13), row('MU-4', 14), row('MU-5', 15),
    row('MU-6', 16, { body: '---------- Forwarded message ---------\nFrom: CEO <ceo@acme.com>\nDate: 2026-12-01 10:00\nSubject: 문의\nTo: jryu@13100m.net\n\n본문' })];
  const heads = new Map([
    H(11, ['ceo@acme.com'], ['eventkoreabiz@gmail.com']),
    H(12, ['ceo@acme.com', 'b@other.com']),
    H(13, ['eventkoreabiz@gmail.com']),
    H(15, ['me@bloomtest.kr']),
  ]);   // 14는 메일함에서 못 찾음
  const { plan, report, write } = require(REMATCH);
  const p = await plan(fakePool, { only: 'EVK', read: async () => ({ heads }) });
  const s = report(p);
  assert.deepStrictEqual(s.auto.map((x) => x.r.id), ['MU-1']);
  assert.deepStrictEqual(s.human.map((x) => [x.r.id, x.why]), [['MU-2', '받는 사람이 여러 곳'], ['MU-3', '받는 사람이 안 보임(숨은참조)']]);
  const keep = Object.fromEntries(s.keep.map((x) => [x.r.id, x.why]));
  assert.strictEqual(keep['MU-4'], '메일함 머리 못 읽음'); assert.strictEqual(keep['MU-5'], '스튜디오블룸·블룸 테스트 상대');
  assert.strictEqual(keep['MU-6'], '전달 메일(원래 머리로 추천됨)');
  db.calls = [];
  const w = await write(fakePool, s);
  assert.deepStrictEqual([w.inserted, w.linked, w.filled, w.skipped], [1, 1, 3, 0]);
  const log = inserts(/INTO exhibitor_logs/)[0];
  assert.match(log.sql, /'out'/); assert.match(log.sql, /'직원 발송',\$5,\$6,'','','done'/, '보낸 기록은 done(가드 지적 3)'); assert.strictEqual(log.params[1], 'EX-1'); assert.doesNotMatch(log.params[3], /13100m/);
  assert.ok(db.calls.some((c) => /SET status = 'linked'/.test(c.sql) && c.params[3] === 'MU-1'));
  assert.strictEqual(w.bak.rows.length, 3); assert.strictEqual(w.bak.logs.length, 1, '되돌리기 백업에 넣은 기록 id');
  assert.ok(!db.calls.some((c) => /sales_targets/.test(c.sql)), 'sales_targets는 건드리지 않는다');
});

test('손으로 연결(/unassigned/:id/link) — 직원 메일은 «보낸 기록», 상대 칸·연락처 추가는 받는 사람 주소', async () => {
  reset();
  const express = require('express'); const http = require('http');
  const router = require('../routes/mail');
  const u = { id: 'MU-9', event_id: 'EVK', status: 'new', mail_box: 'INBOX', mail_uid: '9', ts: '2026-12-02 10:00', from_addr: 'goo@13100m.net', from_name: '이병연',
    subject: '견적', body: '본문', to_addrs: '[{"name":"김대표","addr":"ceo@acme.com"}]', cc_addrs: '[{"name":"","addr":"eventkoreabiz@gmail.com"}]', warnings: '[]' };
  const orig = fakePool.query;
  fakePool.query = async (sql, p) => {
    if (/SELECT \* FROM mail_unassigned WHERE id = \$1/.test(sql)) return { rows: [u] };
    if (/SELECT id, event_id FROM exhibitors WHERE id/.test(sql)) return { rows: [{ id: 'EX-1', event_id: 'EVK' }] };
    if (/SELECT 1 FROM exhibitor_contacts/.test(sql)) return { rows: [], rowCount: 0 };
    return orig(sql, p);
  };
  const app = express(); app.use(express.json()); app.use((req, res, next) => { req.user = { email: 't@13100m.net', name: '테스트' }; next(); }); app.use('/api/mail', router);
  const body = JSON.stringify({ t: 'ex', ownerId: 'EX-1', addContact: true });
  const out = await new Promise((resolve) => { const srv = app.listen(0, () => { const rq = http.request({ port: srv.address().port, path: '/api/mail/unassigned/MU-9/link', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => { let t = ''; res.on('data', (c) => t += c); res.on('end', () => { srv.close(); resolve(JSON.parse(t)); }); });
    rq.write(body); rq.end(); }); });
  fakePool.query = orig;
  assert.ok(out.ok, out.error);
  const log = inserts(/INTO exhibitor_logs/)[0];
  assert.strictEqual(log.params[11], 'out'); assert.strictEqual(log.params[4], '직원 발송');
  assert.strictEqual(log.params[12], 'done', '손으로 연결한 직원 발송 기록도 done(가져오기와 같이)');
  assert.match(log.params[3], /ceo@acme\.com/); assert.match(log.params[8], /이병연 발송/);
  const xc = inserts(/INTO exhibitor_contacts/)[0];
  assert.strictEqual(xc.params[3], 'ceo@acme.com', '연락처로는 받는 사람을 넣는다(직원 주소 아님)'); assert.strictEqual(xc.params[2], '김대표');
});

/* ── 가드 지적(2026-12-07 guard-review.md) 확인 ── */
test('가드 1 — UID로 읽은 머리가 그 줄과 다른 메일이면(제목·보낸 사람·날짜) «머리 못 읽음»으로 둔다', async () => {
  reset();
  const { plan, report, sameMail } = require(REMATCH);
  const row = (id, uid) => ({ id, event_id: 'EVK', mail_box: 'INBOX', mail_uid: String(uid), ts: '2026-12-02 10:00', from_addr: 'JRYU@13100m.net', from_name: '류재영',
    subject: `제목${uid}`, body: '안녕하세요', status: 'new' });
  db.unassigned = [row('MU-1', 21), row('MU-2', 22), row('MU-3', 23), row('MU-4', 24)];
  const heads = new Map([
    H(21, ['ceo@acme.com']),                                                // 같은 메일(보낸 주소 대소문자만 다름) → 붙임
    H(22, ['ceo@acme.com'], [], { subject: '다른 메일 제목' }),               // 제목 다름
    H(23, ['ceo@acme.com'], [], { from: 'goo@13100m.net' }),                 // 보낸 사람 다름
    H(24, ['ceo@acme.com'], [], { date: new Date('2026-11-20T01:00:00Z') }), // 날짜가 하루 넘게 다름
  ]);
  const s = report(await plan(fakePool, { only: 'EVK', read: async () => ({ heads }) }));
  assert.deepStrictEqual(s.auto.map((x) => x.r.id), ['MU-1']);
  assert.deepStrictEqual(s.keep.map((x) => x.r.id).sort(), ['MU-2', 'MU-3', 'MU-4']);
  assert.ok(s.keep.every((x) => x.unread && /그 번호의 메일이 다름/.test(x.why)));
  assert.strictEqual(s.unread, 3, '어긋난 것은 «머리 못 읽음»으로 세어 10% 멈춤에 걸린다');
  assert.strictEqual(sameMail({ subject: 'a', from_addr: 'x@13100m.net', ts: '2026-12-02 10:00' }, null), false);
  assert.strictEqual(sameMail({ subject: 'a', from_addr: 'x@13100m.net', ts: '2026-12-02 10:00' }, { subject: ' a ', from: 'x@13100m.net', date: null }), false, '날짜 없으면 못 믿음');
});

test('가드 2 — gmail·naver 같은 무료 메일은 도메인이 같아도 «같은 회사 동료»가 아니다', () => {
  const by = new Map([['kim@gmail.com', { t: 'ex', id: 'EX-1' }], ['lee@naver.com', { t: 'sp', id: 'SP-1' }], ['ceo@acme.com', { t: 'ex', id: 'EX-2' }]]);
  const o = { self: new Set(['eventkoreabiz@gmail.com']), hostDomains: [] };
  const A = (...xs) => xs.map((a) => ({ name: '', addr: a }));
  assert.strictEqual(matchStaffMail({ to: A('kim@gmail.com') }, by, o).who.id, 'EX-1', '아는 무료 메일 주소 하나면 붙임');
  for (const d of ['gmail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'outlook.com', 'hotmail.com', 'yahoo.com']) {
    assert.strictEqual(matchStaffMail({ to: A('kim@gmail.com', `stranger@${d}`) }, by, o).why, 'multi', `모르는 ${d} 주소가 섞이면 사람이 고름`);
  }
  assert.strictEqual(matchStaffMail({ to: A('lee@naver.com', 'other@naver.com') }, by, o).why, 'multi');
  assert.strictEqual(matchStaffMail({ to: A('ceo@acme.com', 'new@acme.com') }, by, o).who.id, 'EX-2', '회사 도메인 동료는 그대로 한 곳');
});

test('가드 2 — 받은메일함 가져오기도 같은 규칙(무료 메일이 섞이면 주인 없는 메일)', async () => {
  reset();
  db.exContacts = [{ exhibitor_id: 'EX-1', email: 'kim@gmail.com' }];
  db.knownUn = [];
  MAILS = [
    { uid: 31, from: 'jryu@13100m.net', to: ['kim@gmail.com', 'park@gmail.com'], cc: ['eventkoreabiz@gmail.com'], subject: '두 사람' },
    { uid: 32, from: 'jryu@13100m.net', to: ['kim@gmail.com'], cc: ['eventkoreabiz@gmail.com'], subject: '한 사람' },
  ];
  const r = await run(syncInboxHandler, { params: { eventId: 'EVK' }, body: { apply: true }, user: { email: 't@13100m.net' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.deepStrictEqual(inserts(/INTO exhibitor_logs/).map((c) => c.params[9]), ['32']);
  assert.deepStrictEqual(inserts(/INTO mail_unassigned/).map((c) => c.params[2]), ['31']);
});

test('가드 4 — 다시 붙이기는 --event가 없으면 멈춘다(DB에 붙기 전)', async () => {
  const { plan } = require(REMATCH);
  await assert.rejects(plan(fakePool, { only: undefined, read: async () => ({ heads: new Map() }) }), /--event/);
  const { spawnSync } = require('child_process');
  // DB 주소를 비워 둔다 — 멈추지 않고 DB에 붙으려 하면 다른 오류가 난다
  const env = { ...process.env, DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', MAIL_SECRET: '' };
  for (const args of [[], ['--apply', '--expect', '0'], ['--rehearse']]) {
    const r = spawnSync(process.execPath, [REMATCH, ...args], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /멈춤 — --event/, `${args.join(' ') || '(인자 없음)'}: --event 없이는 멈춤`);
  }
});
