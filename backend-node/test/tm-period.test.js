/* 주차별·일자별 요약(js/domain/tm-period.js) — node --test backend-node/test/tm-period.test.js
   월요일 시작 · 달과 해를 걸친 주 · 건 사람 기준 · 화면 «주간 TM»(callerCounts)과 같은 숫자. 이름은 가짜다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');
const esm = (p) => import(pathToFileURL(path.join(ROOT, p)).href);

const BUCKET = { positive: '관심 상', hold: '관심 중·하', low: '관심 중·하', negative: '부정', noanswer: '미연결', wrongnum: '미연결', sent: '보냄' };
const buckets = ['관심 상', '관심 중·하', '부정', '미연결'];
const opts = { caller: (a) => a.by_name, bucketOf: (k) => BUCKET[k], buckets };
const x = (at, by_name, reaction, ch = 'TM') => ({ a: { at, by_name, reaction }, ch });

test('주 — 월요일 시작, 일요일은 앞 주, 이름은 목요일이 든 달', async () => {
  const { weekOf, weekdayOf, NO_DATE } = await esm('js/domain/tm-period.js');
  assert.deepStrictEqual(weekOf('2026-12-14'), { mon: '2026-12-14', sun: '2026-12-20', label: '2026-12 3주차', range: '12/14~12/20' });
  assert.strictEqual(weekOf('2026-12-13').mon, '2026-12-07');
  assert.strictEqual(weekOf('2026-12-20').mon, '2026-12-14');
  assert.strictEqual(weekOf('2026-11-30').label, '2026-12 1주차', '11/30~12/6은 목요일이 12월');
  assert.strictEqual(weekOf('2026-12-31').label, weekOf('2027-01-03').label, '해를 걸친 주도 이름이 하나');
  assert.strictEqual(weekOf('').label, NO_DATE);
  assert.strictEqual(weekdayOf('2026-12-14'), '월');
});

test('통화일 — 없는 날짜·다른 꼴은 빈 글자', async () => {
  const { dayOf } = await esm('js/domain/tm-period.js');
  assert.strictEqual(dayOf({ at: '2026-12-14 09:30' }), '2026-12-14');
  assert.strictEqual(dayOf({ at: '2026-02-30 09:30' }), '');
  assert.strictEqual(dayOf({ at: '12/14' }), '');
  assert.strictEqual(dayOf({}), '');
});

test('기간별 건수 — 빠지는 기록 없이 합이 맞고, 같은 주를 callerCounts로 센 값과 같다', async () => {
  const { periodCounts, sumCounts } = await esm('js/domain/tm-period.js');
  const { callerCounts } = await esm('js/domain/contact-stats.js');
  const atts = [
    x('2026-12-07 10:00', '가직원', 'noanswer'), x('2026-12-13 10:00', '가직원', 'positive'),
    x('2026-12-14 10:00', '나직원', 'hold'), x('2026-12-14 11:00', '가직원', 'negative'), x('2026-12-15 11:00', '나직원', 'wrongnum'),
    x('2026-12-15 12:00', '나직원', 'sent'), x('2026-12-15 13:00', '다직원', 'positive', '문자'), x('', '가직원', 'low'),
  ];
  const w = periodCounts(atts, 'week', opts), d = periodCounts(atts, 'day', opts);
  assert.deepStrictEqual(w.map(p => p.day), ['2026-12-07', '2026-12-14', ''], '날짜 없는 기록은 맨 뒤 한 묶음');
  const tw = sumCounts(w.map(p => p.sum), buckets), td = sumCounts(d.map(p => p.sum), buckets);
  assert.deepStrictEqual(tw, td);
  assert.deepStrictEqual(tw, { tm: 6, dm: 1, '관심 상': 1, '관심 중·하': 2, '부정': 1, '미연결': 2 });
  assert.deepStrictEqual(new Map(w[1].people), new Map([...callerCounts(atts, { ...opts, from: '2026-12-14', to: '2026-12-20' })].filter(([k]) => k !== '다직원')));
});

test('엑셀 — 새 시트는 맨 뒤, «기록» 새 열은 맨 뒤(앞 칸 순서 그대로)', () => {
  const g = fs.readFileSync(path.join(ROOT, 'js/modules/contact-grid.js'), 'utf8');
  assert.match(g, /\['팔로업', 44\], \['통화일', 11\], \['주차', 14\]\];/);
  assert.ok(g.indexOf('addMailSheet(wb, rows.map') < g.indexOf('addPeriodSheets(wb, { evKey'), '메일 명단 다음');
});

test('기간 고르기 — 주(월요일)·하루·전체, 고를 수 있는 것은 기록에 있는 주·날짜만 최근 것부터', async () => {
  const { inPeriod, periodLabel, periodChoices } = await esm('js/domain/tm-period.js');
  assert.strictEqual(inPeriod('2026-12-20', 'w:2026-12-14'), true);
  assert.strictEqual(inPeriod('2026-12-21', 'w:2026-12-14'), false);
  assert.strictEqual(inPeriod('2026-12-15', 'd:2026-12-15'), true);
  assert.strictEqual(inPeriod('2026-12-14', 'd:2026-12-15'), false);
  assert.strictEqual(inPeriod('', ''), true);
  assert.strictEqual(periodLabel('w:2026-12-14'), '2026-12 3주차 (12/14~12/20)');
  assert.strictEqual(periodLabel('d:2026-12-15'), '2026-12-15 (화)');
  const c = periodChoices([x('2026-12-07 10:00', '가', 'hold'), x('2026-12-15 10:00', '가', 'hold'), x('2026-12-14 09:00', '나', 'low'), x('', '가', 'low')]);
  assert.deepStrictEqual(c.weeks.map(o => o.value), ['w:2026-12-14', 'w:2026-12-07']);
  assert.deepStrictEqual(c.days.map(o => o.value), ['d:2026-12-15', 'd:2026-12-14', 'd:2026-12-07']);
});
