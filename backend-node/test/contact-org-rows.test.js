/* 행사 전체 컨택 «전체 기업» — node --test backend-node/test/contact-org-rows.test.js (12-16 C안)
   묶기·상태·기록할 줄·정렬은 domain/contact-org-rows.js로, 화면에 이어 붙인 곳은 파일 글자로 본다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');
const F = () => import(pathToFileURL(path.join(ROOT, 'js/domain/contact-org-rows.js')).href);
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const att = (at, reaction = 'noanswer', extra = {}) => ({ at, reaction, ...extra });
const cell = (id, org, o = {}) => ({ m: { id, org_id: org }, r: { id: o.r || 'R1' }, cur: [], prev: [], st: 'todo', goal: false, dnc: false, owner: '가', mine: false, until: '', ...o, r: { id: o.r || 'R1' } });
const INT = ['positive', 'hold', 'low', 'negative'];
const opts = { interestOf: (xs) => xs.find(a => INT.includes(a.reaction))?.reaction || '', nameOf: (o) => o, noTelOf: (o) => o.startsWith('무번호') };
const ids = (xs) => xs.map(x => x.org);

test('두 차수에 든 기업은 한 줄, 연락 전 기업도 나온다', async () => {
  const { buildOrgRows } = await F();
  const rows = buildOrgRows([
    cell('m1', 'A', { r: 'R1', owner: '가', st: 'again', cur: [att('2026-12-14 10:00', 'positive')] }),
    cell('m2', 'A', { r: 'R2', owner: '나', st: 'again', cur: [att('2026-12-15 10:00', 'sent'), att('2026-12-13 10:00', 'sent')] }),
    cell('m3', 'B'),
  ], opts);
  assert.deepStrictEqual(ids(rows), ['A', 'B']);
  assert.deepStrictEqual(rows[0].owners, ['가', '나'], '담당이 다르면 모두');
  assert.deepStrictEqual(rows[0].cur.map(a => a.at), ['2026-12-15 10:00', '2026-12-14 10:00', '2026-12-13 10:00'], '이력은 시간순 한 줄기');
  assert.strictEqual(rows[0].last.reaction, 'sent');
  assert.strictEqual(rows[0].int, 'positive', '관심도는 보냄·부재중을 건너뛴다');
  assert.strictEqual(rows[1].st, 'todo');
});

test('상태 — 끝남 → 기다림 → 다시 → 처음', async () => {
  const { orgState } = await F();
  const c = (st, o = {}) => cell('m', 'A', { st, ...o });
  assert.strictEqual(orgState([c('done'), c('done')]), 'done');
  assert.strictEqual(orgState([c('done', { goal: true }), c('todo')]), 'done', '한 차수라도 목표 달성');
  assert.strictEqual(orgState([c('done', { dnc: true }), c('todo')]), 'done', '한 차수라도 연락 안 함');
  assert.strictEqual(orgState([c('wait', { cur: [att('x')] }), c('todo')]), 'wait', '한 차수가 기다리면 다른 차수에서 걸지 않게');
  assert.strictEqual(orgState([c('done', { cur: [att('x')] }), c('todo')]), 'again');
  assert.strictEqual(orgState([c('done'), c('todo')]), 'todo');
});

test('기다림이 풀리는 때 — 여러 줄이면 모두 풀리는 날', async () => {
  const { buildOrgRows } = await F();
  const [x] = buildOrgRows([cell('a', 'A', { st: 'wait', until: '2026-12-20' }), cell('b', 'A', { st: 'wait', until: '2026-12-18' })], opts);
  assert.strictEqual(x.until, '2026-12-20');
});

test('부정 — 최근 관심도 기준, 2차 기록이 없으면 1차로, 목표 달성이면 아님', async () => {
  const { buildOrgRows } = await F();
  const neg = (cells) => buildOrgRows(cells, opts)[0].neg;
  assert.strictEqual(neg([cell('a', 'A', { cur: [att('2026-12-15', 'negative')] }), cell('b', 'A', { cur: [att('2026-12-14', 'positive')] })]), true);
  assert.strictEqual(neg([cell('a', 'A', { cur: [att('2026-12-14', 'negative')] }), cell('b', 'A', { cur: [att('2026-12-15', 'positive')] })]), false);
  assert.strictEqual(neg([cell('a', 'A', { prev: [att('2026-12-01', 'negative')] })]), true);
  assert.strictEqual(neg([cell('a', 'A', { goal: true, cur: [att('2026-12-15', 'negative')] })]), false);
  assert.strictEqual(neg([cell('a', 'A', { dnc: true })]), true);
});

test('기록할 줄 — 고른 줄 › 내 담당 안 끝난 줄 › 최근 연락한 안 끝난 줄', async () => {
  const { pickLine } = await F();
  const mine = cell('mine', 'A', { mine: true }), recent = cell('recent', 'A', { st: 'again', cur: [att('2026-12-15')] }), old = cell('old', 'A', { st: 'again', cur: [att('2026-12-01')] });
  const done = cell('done', 'A', { st: 'done', mine: true, cur: [att('2026-12-16')] });
  const id = (...a) => pickLine(...a).m.id;
  assert.strictEqual(id([old, recent, mine]), 'mine');
  assert.strictEqual(id([done, old, recent]), 'recent', '내 담당이라도 끝난 줄에는 안 남긴다');
  assert.strictEqual(id([old, recent, mine], 'old'), 'old', '칩으로 고른 줄');
  assert.strictEqual(id([old, recent], '없는줄'), 'recent');
  assert.strictEqual(id([cell('n1', 'A'), cell('n2', 'A')]), 'n1', '연락한 줄이 없으면 첫 줄');
  assert.strictEqual(id([done]), 'done');
});

test('정렬 — 번호 없음 맨 아래, 부정은 그 위, 나머지는 다시 → 처음 → 기다림 → 끝남', async () => {
  const { buildOrgRows, orderRows } = await F();
  const rows = buildOrgRows([
    cell('1', '무번호부정', { st: 'done', cur: [att('2026-12-15', 'negative')] }), cell('2', '부정', { st: 'again', cur: [att('2026-12-01', 'negative')] }),
    cell('3', '끝남', { st: 'done' }), cell('4', '기다림', { st: 'wait', until: '2026-12-20' }), cell('5', '처음'),
    cell('6', '다시최근', { st: 'again', cur: [att('2026-12-15')] }), cell('7', '다시오래', { st: 'again', cur: [att('2026-12-02')] }),
    cell('8', '번호오류', { st: 'again', cur: [att('2026-12-01', 'wrongnum')] }), cell('9', '무번호'),
  ], opts);
  assert.deepStrictEqual(ids(orderRows(rows).list), ['다시오래', '다시최근', '처음', '기다림', '끝남', '번호오류', '부정', '무번호', '무번호부정']);
});

test('카드를 펼친 동안 자리를 지키고, 접으면 다시 세운다', async () => {
  const { buildOrgRows, orderRows } = await F();
  const a = cell('1', 'A', { st: 'again', cur: [att('2026-12-01')] }), b = cell('2', 'B', { st: 'again', cur: [att('2026-12-02')] });
  const first = orderRows(buildOrgRows([a, b], opts));
  const after = buildOrgRows([{ ...a, st: 'done', cur: [att('2026-12-16', 'negative')] }, b, cell('3', 'C')], opts);
  const held = orderRows(after, first.keep);
  assert.deepStrictEqual(ids(held.list), ['A', 'B', 'C']);
  assert.strictEqual(held.keep.get('A').g, 0, '구분 줄도 그대로');
  assert.deepStrictEqual(ids(orderRows(after).list), ['B', 'C', 'A']);
});

test('거르기 — 차수·내 담당·관심도', async () => {
  const { buildOrgRows, orgHit, emptyOrgFilter } = await F();
  const [x] = buildOrgRows([cell('1', 'A', { r: 'R1', mine: true, st: 'again', cur: [att('2026-12-15', 'noanswer'), att('2026-12-14', 'hold')] }), cell('2', 'A', { r: 'R2', owner: '나' })], opts);
  const hit = (f) => orgHit(x, { ...emptyOrgFilter(), ...f });
  assert.ok(hit({}) && hit({ st: 'now' }) && hit({ round: 'R2' }) && hit({ owner: '나' }) && hit({ owner: '__me' }) && hit({ int: 'hold' }) && hit({ int: 'noanswer' }));
  assert.ok(!hit({ st: 'done' }) && !hit({ round: 'R3' }) && !hit({ owner: '다' }) && !hit({ int: 'none' }) && !hit({ int: 'dnc' }));
});

test('«연락 기록 › 기업별» — 명단 줄이 달라도 같은 기업이면 한 묶음', async () => {
  const { attemptOrgKey } = await F();
  const byId = new Map([['m1', { org_id: 'A' }], ['m2', { org_id: 'A' }]]);
  assert.strictEqual(attemptOrgKey({ member_id: 'm1' }, byId), attemptOrgKey({ member_id: 'm2' }, byId));
  assert.strictEqual(attemptOrgKey({ member_id: '없음', org_id: 'B' }, byId), 'B');
});

test('화면 이어 붙임 — 일괄 단추 없음, 단축키는 펼친 카드가 있을 때만', () => {
  const s = src('js/modules/contact-tab.js');
  const from = s.indexOf('행사 전체 컨택 › 전체 기업'), part = s.slice(from, s.indexOf('/* 기다림이 언제 풀리나', from));
  assert.ok(from > 0 && part.length > 1000);
  assert.ok(!/openRoundMail|openFillRound|openAssign|openBulkRemove/.test(part), '통합 보기에 한꺼번에 하는 단추를 두지 않는다');
  assert.match(s, /\(!evAll \|\| \(evAllTab === 'orgs' && !!evOpen\)\)/);
  assert.match(src('js/modules/crm-tab.js'), /eventAllOn\(\) \|\|/);
});
