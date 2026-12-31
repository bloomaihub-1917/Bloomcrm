/* 자동 가져오기 기록에 메일 주소 안 찍기 — node --test backend-node/test/mail-log-mask.test.js
   /api/cron/mail-sync 응답은 공개 GitHub Actions 기록에 그대로 찍힌다(.github/workflows/mail-sync.yml).
   1) 성공 2) 실패(오류 문구에 주소) 3) 메일 서버(imap 라이브러리) 오류 문구에 섞인 주소 — 세 경우 모두 응답·찍히는 줄에 주소가 없고,
   어느 메일함인지는 종류(kind)로 남는지. 워크플로의 mask(sed)도 bash가 있으면 같은 글로 돌려 본다.
   DB·메일 서버에 닿지 않는다. 주소는 지어낸 것이다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '../..');
process.env.MAIL_SECRET = process.env.MAIL_SECRET || 'test-only-secret';

const ADDR = 'event5.box@works-sample.test';
const LOGIN_ID = 'event5box';   // @ 없는 로그인 아이디(웍스는 아이디만 쓰기도 한다)
const NO_ADDR = /[^\s"'<>()]+(@|%40)[^\s"'<>()]+/i;

/* ── 가짜 pool ── */
const state = { box: null };
const answer = (sql) => {
  if (/FROM event_mailboxes/.test(sql)) return state.box ? [{ b: state.box }] : [];
  if (/FROM settings WHERE key/.test(sql)) return [{ value: JSON.stringify({ parts: { conf: 'doing', exh: 'doing' } }) }];
  return [];
};
const client = { query: async (sql) => ({ rows: answer(sql), rowCount: 1 }), release() {} };
const fakePool = { query: client.query, connect: async () => client, on() {} };
require.cache[require.resolve(path.join(__dirname, '../db/pool'))] = { id: 'pool', filename: 'pool', loaded: true, exports: fakePool };

/* ── 가짜 IMAP: mode로 성공·실패·라이브러리 오류를 고른다 ── */
let mode = 'ok';
class FakeImap {
  constructor() { this.capabilities = new Set(); this.mailbox = { exists: 0 }; }
  async connect() {
    if (mode === 'fail') throw new Error(`Invalid credentials for ${ADDR} (login ${LOGIN_ID})`);
    if (mode === 'lib') {
      // imapflow가 서버 응답을 그대로 담아 던지는 꼴
      const e = new Error('Command failed');
      e.responseText = `"${ADDR}": Authentication failed. (Contact your administrator to enable IMAP/SMTP) user=${LOGIN_ID} url=mailto%3A${ADDR.replace('@', '%40')}`;
      e.serverResponseCode = 'AUTHENTICATIONFAILED';
      throw e;
    }
  }
  async getMailboxLock() { return { release() {} }; }
  async *fetch() {}
  async fetchOne() { return null; }
  async list() { return [{ path: 'Sent', specialUse: '\\Sent' }]; }
  async mailboxOpen() { return { exists: 0 }; }
  async logout() {} close() {} on() {}
}
require.cache[require.resolve('imapflow')] = { id: 'imapflow', filename: 'imapflow', loaded: true, exports: { ImapFlow: FakeImap } };

const { seal } = require('../lib/mail/box');
const { maskMailLog } = require('../lib/mail/log-mask');
const { cron } = require('../routes/mail');
const handler = cron.stack.find((l) => l.route && l.route.path === '/mail-sync').route.stack.at(-1).handle;
const call = (query) => new Promise((resolve) => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, json: j }); } };
  handler({ query, headers: {} }, res);
});

/* 워크플로가 찍는 줄을 똑같이 만든다(jq 대신 JS) */
const logLine = (n, part, j) => `행사 ${n}(${j.kind ?? '?'}) ${part}: ${JSON.stringify({ ok: j.ok, 보낸: j.sent?.added ?? null, 받은: j.inbox?.added ?? null, 회신체크: j.inbox?.replied ?? null, 오류: (j.sent?.error || '') + (j.inbox?.error || '') })}`;

const BOX = () => ({ event_id: 'EV5', provider: 'naverworks', username: LOGIN_ID, from_addr: ADDR, host_domains: '', ignore_domains: '', pass_enc: seal('pw-not-real') });

async function run(m, part) {
  mode = m; state.box = BOX();
  const r = await call({ event: 'EV5', part });
  const text = JSON.stringify(r.json);
  const line = logLine(5, part, r.json);
  return { r, text, line };
}

const assertClean = (s, what) => {
  assert.doesNotMatch(s, NO_ADDR, `${what}에 주소 꼴이 있음`);
  assert.ok(!s.toLowerCase().includes(ADDR.toLowerCase()), `${what}에 주소`);
  assert.ok(!s.toLowerCase().includes(LOGIN_ID), `${what}에 로그인 아이디`);
};

test('성공 — 찍히는 줄에 주소가 없고 종류(naverworks)는 남는다', async () => {
  for (const part of ['inbox', 'sent']) {
    const { r, text, line } = await run('ok', part);
    assert.strictEqual(r.json.ok, true, `${part}: ${maskMailLog(text)}`);
    assert.strictEqual(r.json.kind, 'naverworks');
    assertClean(text, `${part} 응답`);
    assertClean(line, `${part} 기록 줄`);
    assert.match(line, /^행사 5\(naverworks\) /);
  }
});

test('실패 — 오류 문구에 든 주소·로그인 아이디를 가린다', async () => {
  for (const part of ['inbox', 'sent']) {
    const { r, text, line } = await run('fail', part);
    assert.strictEqual(r.json.ok, false);
    const err = (r.json.inbox && r.json.inbox.error) || (r.json.sent && r.json.sent.error) || '';
    assert.match(err, /실패/, '무엇이 실패했는지는 남는다');
    assert.match(err, /<메일 주소>/);
    assertClean(text, `${part} 응답`);
    assertClean(line, `${part} 기록 줄`);
    assert.match(line, /^행사 5\(naverworks\) /);
  }
});

test('메일 서버(imap 라이브러리) 오류 문구에 섞인 주소도 가린다', async () => {
  for (const part of ['inbox', 'sent']) {
    const { r, text, line } = await run('lib', part);
    assert.strictEqual(r.json.ok, false);
    const err = (r.json.inbox && r.json.inbox.error) || (r.json.sent && r.json.sent.error) || '';
    assert.match(err, /Authentication failed/, '서버가 말한 이유는 남는다');
    assertClean(text, `${part} 응답`);
    assertClean(line, `${part} 기록 줄`);
  }
});

test('maskMailLog — 주소 꼴·%40·아는 아이디', () => {
  assert.strictEqual(maskMailLog('a "x.y+z@ex-ample.co.kr": no', []), 'a "<메일 주소>": no');
  assert.strictEqual(maskMailLog('u evt%40host.test', []), 'u <메일 주소>');
  assert.strictEqual(maskMailLog('login MyBox failed', ['mybox']), 'login <메일 주소> failed');
  assert.strictEqual(maskMailLog('컨퍼런스가 진행 완료라 기록을 바꿀 수 없어요'), '컨퍼런스가 진행 완료라 기록을 바꿀 수 없어요');
  assert.strictEqual(maskMailLog(undefined), undefined);
  assert.strictEqual(maskMailLog('ab', ['ab']), 'ab', '두 글자 이하 아이디는 다른 글자를 지우지 않게 건너뛴다');
});

test('워크플로 mask(sed)도 주소를 가린다 — 서버가 놓쳐도 두 번째 칸', (t) => {
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/mail-sync.yml'), 'utf8');
  const m = yml.match(/# mask-begin\n([\s\S]*?)# mask-end/);
  assert.ok(m, 'mask-begin~mask-end');
  assert.match(yml, /\| mask\n/, '결과 줄을 mask에 통과시킨다');
  assert.match(yml, /행사 \$n\(\$kind\)/, '행사 순번(종류)로 찍는다');
  const probe = spawnSync('bash', ['-c', 'command -v sed'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('bash·sed가 없어 sed는 건너뜀');
  const raw = `행사 5(naverworks) inbox: {"ok":false,"오류":"메일함 로그인 실패: \\"${ADDR}\\": Authentication failed mailto%3A${ADDR.replace('@', '%40')} <${ADDR}>"}`;
  const out = spawnSync('bash', ['-c', `${m[1]}\nmask`], { input: `${raw}\n행사 1(gmail) sent: {"ok":true,"보낸":0}\n`, encoding: 'utf8' });
  assert.strictEqual(out.status, 0, out.stderr);
  assertClean(out.stdout, 'sed 결과');
  assert.match(out.stdout, /행사 5\(naverworks\) inbox: .*Authentication failed/);
  assert.match(out.stdout, /행사 1\(gmail\) sent: \{"ok":true,"보낸":0\}/, '주소 없는 줄은 그대로');
});
