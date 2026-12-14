/* 담당자 숫자 정본(js/domain/contact-stats.js) — node --test backend-node/test/contact-stats.test.js
   12-14 오너가 정한 네 가지(2차 기록만 · 오늘 TM은 건 사람 · 기업 수 · 끝냄·부정은 분모에서 뺌)와 문자 처리를
   운영에서 어긋났던 모양(owner-compare/report.md 3장)을 가짜 데이터로 다시 만들어 본다. 이름은 가짜다. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/contact-stats.js')).href);

const BUCKET = { positive: '관심 상', reply: '관심 상', hold: '관심 중·하', low: '관심 중·하', negative: '부정', noanswer: '미연결', wrongnum: '미연결', bounce: '미연결', sent: '보냄' };
const BUCKETS = ['관심 상', '관심 중·하', '부정', '미연결', '보냄'];
const OPTS = { bucketOf: (k) => BUCKET[k], negOf: (a) => BUCKET[a.reaction] === '부정', buckets: BUCKETS };
const TM2_START = '2026-12-14';
/* 명단 줄 하나 — atts는 최근 것부터. tm2면 12-14 전 기록은 1차(prev) */
const cell = (org, atts, { tm2 = true, ch = 'TM', closed = '' } = {}) => {
  const all = atts.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const cur = tm2 ? all.filter(a => a.at >= TM2_START) : all;
  const prev = tm2 ? all.filter(a => a.at < TM2_START) : [];
  return { org, m: { id: 'm' + org, closed_at: closed }, ch, cur, prev, all };
};
const att = (at, reaction, extra = {}) => ({ at, reaction, ...extra });

test('채널 — DM·TM·문자를 한 곳에서 가른다', async () => {
  const { isDmAtt, isTmAtt } = await load();
  assert.strictEqual(isDmAtt({ channel: 'DM', reaction: 'sent' }), true);
  assert.strictEqual(isDmAtt({ reaction: 'sent' }, 'TM'), true, 'TM 차수에 남은 메일 결과도 DM');
  assert.strictEqual(isTmAtt({ reaction: 'sent' }, 'TM'), false);
  assert.strictEqual(isTmAtt({ reaction: 'noanswer' }, ''), true, '채널이 다 비면 TM');
  assert.strictEqual(isTmAtt({ channel: '문자', reaction: 'positive' }, 'TM'), false, '문자는 TM이 아니다');
  assert.strictEqual(isDmAtt({ channel: '문자', reaction: 'positive' }, 'TM'), false, '문자는 DM도 아니다');
  assert.strictEqual(isTmAtt({ channel: '', reaction: 'hold' }, 'DM'), false, '기록 칸이 비면 차수 채널');
});

test('담당 — 줄 담당, 없으면 차수 담당, 둘 다 없으면 (담당 없음)', async () => {
  const { ownerOf, NO_OWNER } = await load();
  const label = (x) => ({ a1: '가담당' }[x] || x);
  assert.strictEqual(ownerOf({ assignee: 'a1' }, { owner: '나담당' }, label), '가담당');
  assert.strictEqual(ownerOf({ assignee: '' }, { owner: '나담당' }, label), '나담당');
  assert.strictEqual(ownerOf({}, null, label), NO_OWNER);
});

test('건 사람 — 이름이 빈 메일 DM은 같은 메일의 이름으로', async () => {
  const { callerOf, callerNameIndex, NO_CALLER } = await load();
  const atts = [
    { by_email: 'p1@x.net', by_name: '가직원', channel: 'TM' },
    { by_email: 'p1@x.net', by_name: '', channel: 'DM' },
    { by_email: 'p2@x.net', by_name: '' },
  ];
  const idx = callerNameIndex(atts, { p2: { name: '나직원' } });
  assert.strictEqual(callerOf(atts[1], idx), '가직원');
  assert.strictEqual(callerOf(atts[2], idx), '나직원', '직원 자리 번호 표(메일 앞부분)로');
  assert.strictEqual(callerOf({ by_email: 'p9@x.net' }, idx), 'p9@x.net', '이름을 못 찾으면 메일 그대로');
  assert.strictEqual(callerOf({}, idx), NO_CALLER);
});

test('2차 기록만 — 1차만 걸린 담당은 진행률 0%, 1차는 prevTm으로 따로 (이시내 경우)', async () => {
  const { orgStats } = await load();
  // 새 담당에게 넘어온 줄 3곳 — 1차에 다른 사람이 걸었고, 2차에는 아직 아무도 안 걸었다
  const cells = [1, 2, 3].map(o => cell(o, [att('2026-12-01 10:00', 'hold', { channel: 'TM' })]));
  const s = orgStats(cells, OPTS);
  assert.strictEqual(s.tmT, 0);
  assert.strictEqual(s.touched, 0);
  assert.strictEqual(s.prevTm, 3);
  assert.strictEqual(s['관심 중·하'], 0, '1차 반응은 총계 관심에 안 든다');
  assert.strictEqual(s.tmN, 3);
});

test('기업 수 — 여러 차수에 든 같은 기업은 1곳', async () => {
  const { orgStats } = await load();
  const s = orgStats([cell(7, [], { tm2: false }), cell(7, [att('2026-12-14 11:00', 'sent')], { tm2: false, ch: 'DM' }), cell(8, [], { tm2: false })], OPTS);
  assert.strictEqual(s.total, 2);
  assert.strictEqual(s.lines, 3);
  assert.strictEqual(s.dmT, 1);
  assert.strictEqual(s.tmT, 0);
});

test('분모 — 이번 차수 기록 없이 끝냄·부정인 곳은 뺀다, 이번 차수에 건 곳은 닫혀도 남는다', async () => {
  const { orgStats } = await load();
  const cells = [
    cell(1, [att('2026-12-02 10:00', 'negative')]),                       // 1차 부정, 2차 안 걸음 → 뺌
    cell(2, [], { closed: '2026-12-10' }),                                // 끝냄, 기록 없음 → 뺌
    cell(3, [att('2026-12-14 14:00', 'negative')], { closed: '2026-12-14' }),   // 2차에 걸어 부정·끝냄 → 남음(분자에도)
    cell(4, []),                                                          // 안 걸음 → 남음
  ];
  const s = orgStats(cells, OPTS);
  assert.strictEqual(s.total, 4);
  assert.strictEqual(s.tmN, 2);
  assert.strictEqual(s.tmT, 1);
  assert.ok(s.tmT <= s.tmN);
});

test('오늘 TM은 건 사람 기준 — 남의 줄에 건 것도 건 사람 몫 (이병연·류재영 경우)', async () => {
  const { callerCounts, isTmAtt } = await load();
  const day = '2026-12-14';
  const atts = [
    ...Array.from({ length: 23 }, (_, i) => ({ a: { at: `${day} 14:${String(i).padStart(2, '0')}`, reaction: 'noanswer', by_name: '류직원', owner: '이직원' }, ch: 'TM' })),
    ...Array.from({ length: 14 }, (_, i) => ({ a: { at: `${day} 15:${String(i).padStart(2, '0')}`, reaction: 'hold', by_name: '류직원', owner: '류직원' }, ch: 'TM' })),
    { a: { at: `${day} 16:00`, reaction: 'sent', by_name: '류직원' }, ch: 'TM' },          // 메일 결과 → DM
    { a: { at: `${day} 16:01`, reaction: 'positive', channel: '문자', by_name: '류직원' }, ch: 'TM' },   // 문자 → 안 셈
    { a: { at: '2026-12-13 16:00', reaction: 'hold', by_name: '류직원' }, ch: 'TM' },      // 다른 날
  ];
  const m = callerCounts(atts, { from: day, to: day, caller: (a) => a.by_name, bucketOf: (k) => BUCKET[k], buckets: ['미연결', '관심 중·하'] });
  assert.strictEqual(m.get('류직원').tm, 37);
  assert.strictEqual(m.get('류직원').dm, 1);
  assert.strictEqual(m.get('류직원')['미연결'], 23);
  assert.strictEqual(m.has('이직원'), false, '줄 담당은 건수를 받지 않는다');
  assert.strictEqual(atts.filter(x => isTmAtt(x.a, x.ch) && x.a.at.startsWith(day)).length, 37);
});

/* ── 판정은 한 곳 — 예전 이름(tm-lines·today-tm·현황 엑셀)이 정본과 같은 함수인지, 같은 기록 묶음에서 같은 건수를 내는지 ── */
const esm = (rel) => import(pathToFileURL(path.join(__dirname, '../..', rel)).href);
const MIX = (day) => [
  { a: { round_id: 'R1', at: `${day} 10:00`, reaction: 'noanswer', by_name: '가', channel: 'TM' }, ch: 'TM' },
  { a: { round_id: 'R1', at: `${day} 10:01`, reaction: 'hold', by_name: '가', channel: '' }, ch: 'TM' },
  { a: { round_id: 'R1', at: `${day} 10:02`, reaction: 'sent', by_name: '가', channel: '' }, ch: 'TM' },          // TM 차수에 남은 메일 결과
  { a: { round_id: 'R1', at: `${day} 10:03`, reaction: 'positive', by_name: '가', channel: '문자' }, ch: 'TM' },
  { a: { round_id: 'R1', at: `${day} 10:04`, reaction: 'reply', by_name: '', by_email: 'n@x.net', channel: 'DM' }, ch: 'TM' },
  { a: { round_id: 'R1', at: `${day} 10:05`, reaction: 'negative', by_name: '나', channel: '' }, ch: '' },
  { a: { round_id: 'R1', at: '2026-12-13 10:05', reaction: 'hold', by_name: '나', channel: 'TM' }, ch: 'TM' },
];

test('판정은 한 곳 — tm-lines·contact-stats 예전 이름이 정본 함수 그대로다', async () => {
  const CS = await load();
  const TL = await esm('js/domain/tm-lines.js');
  assert.strictEqual(TL.isTmLine, CS.isTmAtt, 'tm-lines isTmLine = 정본 isTmAtt');
  assert.strictEqual(TL.hasTmRecord, CS.hasTmRecord);
  assert.strictEqual(TL.MAIL_REACTIONS, CS.MAIL_REACTIONS);
  assert.strictEqual(CS.isMailLine, CS.isDmAtt, '현황 엑셀 isMailLine = 정본 isDmAtt');
  const src = require('fs').readFileSync(path.join(__dirname, '../../js/modules/contact-grid.js'), 'utf8');
  assert.ok(!/function isMailLine|const isMailLine|new Set\(\['sent'/.test(src), 'contact-grid.js에 판정을 다시 쓰지 않는다');
  const tt = require('fs').readFileSync(path.join(__dirname, '../../js/domain/today-tm.js'), 'utf8');
  assert.ok(!/export const callerOf/.test(tt), 'today-tm.js에 건 사람 함수를 다시 쓰지 않는다');
});

test('같은 기록 묶음 → 오늘 TM 결과 엑셀 = 비교 요약 «오늘 TM(건 사람)» = 현황 엑셀 TM/DM 줄 수', async () => {
  const CS = await load();
  const TT = await esm('js/domain/today-tm.js');
  const day = '2026-12-14';
  const idx = CS.callerNameIndex(MIX(day).map(x => x.a).concat([{ by_email: 'n@x.net', by_name: '나' }]));
  const caller = (a) => CS.callerOf(a, idx);
  // 비교 요약
  const cmp = CS.callerCounts(MIX(day), { from: day, to: day, caller, bucketOf: (k) => BUCKET[k] });
  // 오늘 TM 결과 엑셀(차수 채널 TM 하나로 넘긴다 — 화면과 같음)
  const list = TT.todayTmAttempts(MIX(day).filter(x => x.ch === 'TM').map(x => x.a), { roundId: 'R1', roundChannel: 'TM', day })
    .concat(TT.todayTmAttempts(MIX(day).filter(x => x.ch === '').map(x => x.a), { roundId: 'R1', roundChannel: '', day }));
  const { summary } = TT.todayTmAoa(list, { caller });
  const fileBy = Object.fromEntries(summary.slice(3, -1).map(r => [r[0], r[1]]));
  assert.deepStrictEqual(fileBy, { 가: cmp.get('가').tm, 나: cmp.get('나').tm });
  assert.deepStrictEqual(fileBy, { 가: 2, 나: 1 });
  // 현황 엑셀 «진행 내용»이 빼는 메일 줄(isMailLine) = 비교 요약 DM 건수
  const mailN = MIX(day).filter(x => CS.isMailLine(x.a, x.ch)).length;
  assert.strictEqual(mailN, [...cmp.values()].reduce((n, x) => n + x.dm, 0));
  assert.strictEqual(cmp.get('나').dm, 1, '이름 빈 메일 회신은 같은 메일의 이름(나)으로 — 한 사람이 두 줄로 갈리지 않는다');
  assert.ok(!cmp.has('n@x.net'));
});

test('분모 규칙 — BASE_RULE 한 곳, 규칙을 바꿔도 진행률이 100%를 넘지 않는다', async () => {
  const CS = await load();
  assert.strictEqual(CS.BASE_RULE, 'untouched');
  const cells = [cell(1, [att('2026-12-14 14:00', 'negative')], { closed: '2026-12-14' }), cell(2, [])];
  const now = CS.orgStats(cells, OPTS), alt = CS.orgStats(cells, { ...OPTS, rule: 'all' });
  assert.deepStrictEqual([now.tmT, now.tmN], [1, 2]);
  assert.deepStrictEqual([alt.tmT, alt.tmN], [0, 1]);
});
