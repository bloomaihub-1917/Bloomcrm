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

/* ── 끝남 기준: 전시표에 있어도 배정 확정 전이면 전화 차례에 남는다(오너 12-16) ── */
test('lineGoal — 확정된 전시 기업만 목표 달성, 확정 전이면 등록 단추로 적힌 달성일이 있어도 아님', async () => {
  const { lineGoal, exhPending } = await F();
  assert.strictEqual(lineGoal({}, { status: '준비중' }), false);
  assert.strictEqual(lineGoal({ goal_at: '2026-12-16' }, { status: '준비중' }), false);
  assert.strictEqual(lineGoal({}, { booth_confirmed: 'yes' }), true);
  assert.strictEqual(lineGoal({}, { booth_confirmed_at: '2026-12-10' }), true, '확정일만 있어도 확정');
  assert.strictEqual(lineGoal({}, { scope: 'book' }), true, '협력사는 예전처럼 끝남');
  assert.strictEqual(lineGoal({ goal_at: '2026-12-16' }, null), true, '전시표에 없으면 손으로 누른 값');
  assert.strictEqual(lineGoal({}, null), false);
  assert.ok(!exhPending(null) && exhPending({}) && !exhPending({ scope: 'book' }));
});

test('pickExh — 확정된 줄 › 확정 전 줄 › 협력사 줄', async () => {
  const { pickExh } = await F();
  const book = { id: 'b', scope: 'book', booth_confirmed: 'yes' }, wait = { id: 'w' }, ok = { id: 'o', booth_confirmed: 'yes' };
  assert.strictEqual(pickExh([book, wait, ok]).id, 'o');
  assert.strictEqual(pickExh([book, wait]).id, 'w');
  assert.strictEqual(pickExh([book]).id, 'b');
  assert.strictEqual(pickExh([]), null);
});

/* 화면 모듈을 node에서 부른다 — firebase는 빈 모듈, 화면(document)은 아무것도 안 하는 것으로 */
let ui = null;
function loadUi() { return (ui ??= (async () => {
  const STUB = ['initializeApp', 'getAuth', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword', 'sendPasswordResetEmail', 'signOut', 'onAuthStateChanged', 'setPersistence',
    'browserLocalPersistence', 'browserSessionPersistence'].map((n) => `export const ${n} = () => ({});`).join('\n');
  require('node:module').registerHooks({
    resolve: (s, c, next) => (s.startsWith('https:') ? { url: s, format: 'module', shortCircuit: true } : next(s, c)),
    load: (u, c, next) => (u.startsWith('https:') ? { format: 'module', shortCircuit: true, source: STUB } : next(u, c)),
  });
  const el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][k].bind([]) : el), apply: () => el });
  globalThis.window ??= globalThis; globalThis.document ??= el; globalThis.addEventListener ??= () => {};
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }; globalThis.sessionStorage ??= globalThis.localStorage;
  const js = (p) => import(pathToFileURL(path.join(ROOT, 'js', p)).href);
  const tick = globalThis.setInterval;   // 화면이 켜 두는 30초 받아오기가 시험을 붙잡지 않게
  globalThis.setInterval = (...a) => tick(...a).unref();
  const S = await js('state.js'), T = await js('modules/contact-tab.js');
  globalThis.setInterval = tick;
  return { S, T, js };
})()); }

test('차수 화면과 전체 기업이 같은 기준 — 실제 isGoal·memberState로 확정 전·확정·취소·뺌·협력사', async () => {
  const { S, T } = await loadUi(), { orgState } = await F();
  S.CONTACT_ROUNDS.push({ id: 'R', event_id: 'E', channel: 'TM', goal_exh: 'yes' }, { id: 'N', event_id: 'E', channel: 'TM', goal_exh: '' });
  const put = (org, exh) => exh && S.EXHIBITORS.push({ id: 'x' + org, event_id: 'E', org_id: org, company_name: org, status: '준비중', ...exh });
  const line = (org, o = {}) => ({ id: 'm' + org, round_id: 'R', org_id: org, org_name: org, ...o });
  const both = (m) => { const st = T.memberState(m, []), goal = T.isGoal(m); return [st, orgState([{ st, goal, dnc: false, cur: [] }])].join('/'); };
  put('확정전', {}); put('확정', { booth_confirmed: 'yes' }); put('취소', { status: '취소', booth_confirmed: 'yes' }); put('뺌', { status: '제외', booth_confirmed: 'yes' }); put('협력사', { scope: 'book' });
  assert.strictEqual(both(line('확정전')), 'todo/todo');
  assert.strictEqual(both(line('확정전', { goal_at: '2026-12-16' })), 'todo/todo');
  assert.strictEqual(both(line('확정전', { closed_at: '2026-12-16' })), 'done/done', '사람이 끝낸 줄은 그대로 끝남');
  assert.strictEqual(both(line('확정')), 'done/done');
  assert.strictEqual(both(line('협력사')), 'done/done');
  assert.strictEqual(both(line('취소')), 'todo/todo');
  assert.strictEqual(both(line('뺌')), 'todo/todo');
  assert.strictEqual(both(line('확정', { round_id: 'N' })), 'todo/todo', '목표가 전시 등록이 아닌 차수는 전시표를 보지 않는다');
});

test('lineGoalDay·goalBy — 확정일이 달성일, 확정일이 비면 누계에만', async () => {
  const { lineGoalDay, goalBy } = await F();
  assert.strictEqual(lineGoalDay({ goal_at: '2026-12-01' }, { booth_confirmed_at: '2026-12-10 09:00' }), '2026-12-10', '등록일이 아니라 확정일');
  assert.strictEqual(lineGoalDay({ goal_at: '2026-12-01' }, { booth_confirmed: 'yes' }), '', '확정일이 비면 등록일로 메우지 않는다');
  assert.strictEqual(lineGoalDay({ goal_at: '2026-12-01' }, {}), '', '확정 전');
  assert.strictEqual(lineGoalDay({ goal_at: '2026-12-01' }, { scope: 'book' }), '2026-12-01');
  assert.strictEqual(lineGoalDay({ goal_at: '2026-12-01' }, null), '2026-12-01');
  assert.ok(goalBy({ goal: true, day: '' }, '2026-12-01') && goalBy({ goal: true, day: '2026-12-01' }, '2026-12-01'));
  assert.ok(!goalBy({ goal: true, day: '2026-12-02' }, '2026-12-01') && !goalBy({ goal: false, day: '' }, '2026-12-01'));
});

test('보고 — 누계는 확정 기준, 기준일 뒤 확정은 빼고, 확정일 빈칸은 따로 센다', async () => {
  const { S, js } = await loadUi(), { roundReport, weeklyText } = await js('modules/contact-report.js');
  S.CONTACT_ROUNDS.push({ id: 'RP', event_id: 'P', channel: 'TM', name: '모집', goal: '등록', goal_exh: 'yes' });
  const put = (org, exh, m = {}) => { S.ROUND_MEMBERS.push({ id: 'p' + org, round_id: 'RP', org_id: org, org_name: org, ...m }); if(exh) S.EXHIBITORS.push({ id: 'xp' + org, event_id: 'P', org_id: org, company_name: org, status: '준비중', ...exh }); };
  put('이번주', { booth_confirmed: 'yes', booth_confirmed_at: '2026-12-15' }, { goal_at: '2026-12-01' });
  put('지난주', { booth_confirmed: 'yes', booth_confirmed_at: '2026-12-08' });
  put('날짜없음', { booth_confirmed: 'yes' });
  put('등록만', {}, { goal_at: '2026-12-15' });
  put('손으로', null, { goal_at: '2026-12-16' });
  const at = (d) => { const { goal, goalNoDay } = roundReport(S.CONTACT_ROUNDS.find(r => r.id === 'RP'), d).sum; return [goal, goalNoDay]; };
  assert.deepStrictEqual(at('2026-12-16'), [4, 1]);
  assert.deepStrictEqual(at('2026-12-10'), [2, 1]);
  const w = weeklyText(null, '2026-12-16', 'P');
  assert.match(w, /등록 2곳/); assert.match(w, /등록 4곳/);
  assert.ok(w.includes('- 이번주') && w.includes('- 손으로') && !w.includes('- 등록만') && !w.includes('- 날짜없음'));
});

test('전시표에 있는 줄에서는 목표 달성 단추가 달성일을 켜고 끄지 않는다(AI 반영도 이 함수)', async () => {
  const { S, T } = await loadUi();
  S.CONTACT_ROUNDS.push({ id: 'RT', event_id: 'T', channel: 'TM', goal_exh: 'yes' });
  const put = (org, exh, goal_at = '') => { const m = { id: 't' + org, round_id: 'RT', org_id: org, org_name: org, goal_at }; S.ROUND_MEMBERS.push(m); S.EXHIBITORS.push({ id: 'xt' + org, event_id: 'T', org_id: org, company_name: org, status: '준비중', ...exh }); return m; };
  for (const m of [put('가', {}), put('나', {}, '2026-12-01'), put('다', { booth_confirmed: 'yes' }, '2026-12-01')]) {
    const before = m.goal_at;
    assert.strictEqual(await T.toggleContactGoal(m.id), false);
    assert.strictEqual(m.goal_at, before);
  }
  assert.match(src('js/features/contact/contact-ai-ask.js'), /else if\(await window\.toggleContactGoal\?\.\(mid\)\) saved\.push/, '바뀐 때만 저장으로 알린다');
});

test('한꺼번에 메일 — 목록·단추·발송이 모두 확정 전을 뺀 pool()만 본다', () => {
  const s = src('js/modules/contact-mail.js');
  assert.match(s, /const pool = \(\) => membersOf\(cm\.rid\)\.filter\(m => cm\.withPend \|\| !isHeld\(m\)\)/);
  assert.match(s, /withPend: false/, '기본은 뺌');
  assert.match(s, /const list = \(cm\.only \? membersOf\(cm\.rid\) : pool\(\)\)\.filter/);
  assert.ok(!/cm\.ids = new Set\((on \? )?membersOf/.test(s));
});

test('kstDay — 날짜만 적힌 값은 그대로, 시각 붙은 ISO는 서울 날짜로', async () => {
  const { kstDay, lineGoalDay } = await F();
  assert.strictEqual(kstDay('2026-12-10'), '2026-12-10');
  assert.strictEqual(kstDay('2026-12-10 09:00'), '2026-12-10');
  assert.strictEqual(kstDay('2026-12-09T15:30:00Z'), '2026-12-10', 'UTC 15:30 = 서울 다음 날 00:30');
  assert.strictEqual(kstDay('2026-12-10T08:00:00+09:00'), '2026-12-10');
  assert.strictEqual(kstDay(''), '');
  assert.strictEqual(lineGoalDay({}, { booth_confirmed: 'yes', booth_confirmed_at: '2026-12-09T20:00:00.000Z' }), '2026-12-10');
});

test('withGoalIndex — 맵으로 찾아도 줄마다 훑던 것과 같은 결과(org_id·company_key·이름, 취소 뺌, 확정 줄 먼저)', async () => {
  const { S, T } = await loadUi();
  S.CONTACT_ROUNDS.push({ id: 'RI', event_id: 'I', channel: 'TM', goal_exh: 'yes' });
  const ex = (id, o) => S.EXHIBITORS.push({ id, event_id: 'I', status: '준비중', ...o });
  ex('i1', { org_id: 'O1' }); ex('i2', { company_key: 'b회사' }); ex('i3', { company_name: '(주)C 회사' }); ex('i4', { org_id: 'O4', status: '취소', booth_confirmed: 'yes' });
  ex('i5', { org_id: 'O5' }); ex('i6', { company_name: 'e회사', booth_confirmed: 'yes' }); ex('i7', { org_id: 'O7', status: '제외', booth_confirmed: 'yes' });
  const ms = [['O1', 'x'], ['O2', 'B회사'], ['O3', 'C회사'], ['O4', 'd'], ['O5', 'E회사'], ['O7', 'g'], ['O9', '없음']].map(([org, nm]) => ({ id: 'mi' + org, round_id: 'RI', org_id: org, org_name: nm }));
  S.ROUND_MEMBERS.push(...ms);
  const look = () => ms.map(m => [T.isGoal(m), T.isExhPending(m), T.goalOf(m).day].join('/'));
  const plain = look(), fast = T.withGoalIndex(look);
  assert.deepStrictEqual(fast, plain);
  assert.deepStrictEqual(plain.map(x => x.split('/').slice(0, 2).join('/')), ['false/true', 'false/true', 'false/true', 'false/false', 'true/false', 'false/false', 'false/false']);
});

test('현황표 엑셀 — 달성·확정 날짜는 goalOf(확정일), 머리에 안내 한 줄', () => {
  const s = src('js/modules/contact-grid.js');
  assert.ok(!/goal_at/.test(s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/goal_at, m\.closed_at|m\.goal_at \? ' ' \+ mdOf\(m\.goal_at\)|c\.m\.closed_at && !c\.m\.goal_at/g, '')), '날짜 칸이 goal_at을 읽지 않는다');
  assert.match(s, /goal: goalOf\(c\.m\)\.day/);
  assert.strictEqual((s.match(/\$\{GOAL_DAY_NOTE\}/g) || []).length, 2);
});

