/* 메일 기록 분류·«스레드 열기» — node --test backend-node/test/mail-thread.test.js
   화면 도우미(js/shared/mail/mail-thread.js)의 규칙, 세 화면에 이어 붙였는지(파일 글자),
   마이그레이션이 다시 돌아도 바꾸는 게 없는지(가짜 pool — 운영 DB에 닿지 않음)를 본다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');
const M = () => import(pathToFileURL(path.join(ROOT, 'js/shared/mail/mail-thread.js')).href);
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const GMAIL = 'https://mail.google.com/mail/u/0/#all/1a2636015c3e5cd0';

test('스레드 주소 — https 메일 서비스만 통과', async () => {
  const { safeThreadUrl } = await M();
  assert.strictEqual(safeThreadUrl(GMAIL), GMAIL);
  assert.ok(safeThreadUrl('https://mail.worksmobile.com/#/thread/1'));
  for (const bad of ['', null, undefined, 'http://mail.google.com/mail/u/0/#all/1', 'javascript:alert(1)',
    'https://evil.example.com/mail.google.com', 'https://mail.google.com.evil.com/x', 'https://user:pw@mail.google.com/x',
    'data:text/html,hi', '//mail.google.com/x', 'mail.google.com/mail', ' JAVASCRIPT:alert(1)'])
    assert.strictEqual(safeThreadUrl(bad), '', String(bad));
});

test('스레드 열기 버튼 — 링크 있는 줄에만, 새 탭·noopener', async () => {
  const { threadBtnHtml } = await M();
  assert.strictEqual(threadBtnHtml({}), '');
  assert.strictEqual(threadBtnHtml({ thread_url: '' }), '');
  assert.strictEqual(threadBtnHtml({ thread_url: 'javascript:alert(1)' }), '');
  const h = threadBtnHtml({ thread_url: GMAIL });
  assert.match(h, /target="_blank"/);
  assert.match(h, /rel="noopener noreferrer"/);
  assert.match(h, /href="https:\/\/mail\.google\.com\/mail\/u\/0\/#all\/1a2636015c3e5cd0"/);
  assert.match(h, /event\.stopPropagation\(\)/);   // 줄 펼치기와 섞이지 않게
  // 따옴표가 섞인 주소도 속성을 깨지 못한다
  assert.doesNotMatch(threadBtnHtml({ thread_url: 'https://mail.google.com/x"onmouseover="alert(1)' }), /"onmouseover=/);
});

test('분류 알약 — 값 없으면 없음, 이미 보이는 category와 같으면 한 번만', async () => {
  const { mailTagHtml } = await M();
  assert.strictEqual(mailTagHtml({}), '');
  assert.strictEqual(mailTagHtml({ mail_tag: '  ' }), '');
  assert.match(mailTagHtml({ mail_tag: '불참' }), />불참</);
  assert.strictEqual(mailTagHtml({ mail_tag: '반송' }, ['반송']), '');
  assert.strictEqual(mailTagHtml({ mail_tag: '반송' }, ['받은 메일 · 반송']), '');
  assert.match(mailTagHtml({ mail_tag: '취소' }, ['회신']), />취소</);
  assert.match(mailTagHtml({ mail_tag: '<b>x' }), /&lt;b&gt;x/);
});

test('메일함 줄 아래 한 줄 — 값 없으면 줄 자체가 없음', async () => {
  const { mailMetaLine } = await M();
  assert.strictEqual(mailMetaLine({}), '');
  assert.strictEqual(mailMetaLine({ mail_tag: '회신' }, ['회신']), '');   // category와 같고 링크 없음 → 아무것도 없음
  assert.strictEqual(mailMetaLine({ thread_url: 'http://mail.google.com/x' }), '');
  const h = mailMetaLine({ mail_tag: '취소', thread_url: GMAIL });
  assert.match(h, /data-mail-meta/); assert.match(h, />취소</); assert.match(h, /스레드 열기/);
});

test('세 화면에 이어 붙임 — 참가사 메일함·문의기록, 연사 메일, 주인 없는 메일', () => {
  const files = ['js/features/exhibition/exh-dr-mail.js', 'js/features/exhibition/exh-dr-logs.js',
    'js/features/conference/sp-dr-mail.js', 'js/shared/mail/mail-original.js'];
  for (const f of files) {
    const s = src(f);
    assert.match(s, /mail-thread\.js'/, f);
    assert.match(s, /mailMetaLine\(|mailTagHtml\(/, f);
    assert.match(s, /mailMetaLine\(|threadBtnHtml\(/, f);
  }
  // 버튼을 직접 <a href>로 만든 곳이 없다 — 주소 검사를 한 곳으로
  for (const f of files) assert.doesNotMatch(src(f), /href="\$\{[^}]*thread_url/, f);
});

test('마이그레이션 — 칸이 다 있으면 ALTER를 보내지 않는다(멱등)', async () => {
  const { run, STATEMENTS } = require('../db/migrations/add-mail-tag-thread');
  assert.strictEqual(STATEMENTS.length, 6);
  assert.ok(STATEMENTS.every((x) => /^ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS (mail_tag|thread_url) TEXT$/.test(x.sql)));
  const all = STATEMENTS.map((x) => ({ t: x.t, c: x.c }));
  const mk = (cols) => {
    const sent = [];
    const pool = {
      query: async (sql) => { sent.push(sql); return { rows: /information_schema/.test(sql) ? cols() : [] }; },
      connect: async () => ({ query: async (sql) => { sent.push(sql); cols.add?.(sql); return { rows: [] }; }, release() {} }),
    };
    return { pool, sent };
  };
  // 운영처럼 6칸 다 있음 → SELECT 두 번뿐
  const a = mk(() => all);
  const ra = await run(a.pool);
  assert.deepStrictEqual(ra.added, []);
  assert.strictEqual(ra.have, 6);
  assert.ok(a.sent.every((s) => /^SELECT/.test(s.trim())), a.sent.join('\n'));
  // 한 칸 빠짐 → 그 칸만
  const b = mk(() => all.filter((x) => !(x.t === 'speaker_logs' && x.c === 'thread_url')));
  const rb = await run(b.pool);
  assert.deepStrictEqual(rb.added, ['speaker_logs.thread_url']);
  assert.strictEqual(b.sent.filter((s) => /^ALTER/.test(s)).length, 1);
  // UPDATE·INSERT·DELETE는 어느 경우에도 없다
  assert.ok([...a.sent, ...b.sent].every((s) => !/\b(UPDATE|INSERT|DELETE|DROP)\b/i.test(s)));
});

test('schema.sql에도 6칸', () => {
  const s = src('backend-node/db/schema.sql');
  for (const t of ['exhibitor_logs', 'speaker_logs', 'mail_unassigned'])
    for (const c of ['mail_tag', 'thread_url'])
      assert.match(s, new RegExp(`ALTER TABLE ${t}\\s+ADD COLUMN IF NOT EXISTS ${c} TEXT;`), `${t}.${c}`);
});
