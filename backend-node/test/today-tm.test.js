/* 컨택 «오늘 TM 결과 내려받기»(js/domain/today-tm.js) — 12-14. node --test backend-node/test/today-tm.test.js
   - 오늘 = 서울 날짜(UTC 밤 시각도 서울 다음 날로)
   - 오늘·이 차수·TM만(어제 기록·다른 차수·DM·메일 반응 줄 빠짐), «내 기록만»은 by_email 기준
   - 요약 시트 합계 = 통화 기록 줄 수, 담당자별 건수 합 = 합계, 결과별 칸 합 = 건수
   - SheetJS로 실제 .xlsx를 만들어 다시 읽었을 때 시트 이름·머리글·줄 수
   기록은 모두 지어낸 것이다(실제 고객·통화 아님). DB에 닿지 않는다 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const esm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const LABEL = { noanswer: '부재중', positive: '관심 상', hold: '관심 중', low: '관심 하', negative: '부정', wrongnum: '번호 오류', sent: '보냄', reply: '회신', bounce: '반송' };

const DAY = '2026-12-14';
const A = (id, by, at, reaction, extra = {}) => ({ id, round_id: 'R1', member_id: 'M' + id, org_id: 'O' + id, channel: 'TM', at, reaction,
  by_email: by === '가나' ? 'ga@test' : by === '다라' ? 'da@test' : '', by_name: by, note: `메모 ${id}`, ...extra });
const ATTS = [
  A('1', '가나', `${DAY} 09:10`, 'noanswer'),
  A('2', '가나', `${DAY} 10:00`, 'positive'),
  A('3', '다라', `${DAY} 11:30`, 'hold'),
  A('4', '다라', `${DAY} 13:05`, 'negative'),
  A('5', '다라', `${DAY} 14:40`, 'low', { org_id: 'O3', member_id: 'M3' }),    // 같은 곳 두 번 — 2건 1곳
  A('6', '가나', `${DAY} 15:00`, 'wrongnum'),
  A('y1', '가나', '2026-12-13 17:00', 'positive'),                             // 어제 — 빠짐
  A('d1', '가나', `${DAY} 09:00`, 'sent', { channel: 'DM' }),                   // DM — 빠짐
  A('d2', '다라', `${DAY} 12:00`, 'reply'),                                     // 메일 반응 — 빠짐
  A('x1', '가나', `${DAY} 10:00`, 'positive', { round_id: 'R2' }),              // 다른 차수 — 빠짐
  A('s1', '가나', `${DAY} 16:00`, 'positive', { channel: '문자' }),              // 문자 — 빠짐(오너 «TM 진행한 결과만»)
];

test('TM 기록 판정 — isTmLine·hasTmRecord (현황 엑셀과 오늘 내려받기가 같이 쓴다)', async () => {
  const { isTmLine, hasTmRecord } = await esm('js/domain/tm-lines.js');
  assert.strictEqual(isTmLine({ channel: 'TM', reaction: 'noanswer' }), true);     // 부재중도 건 것
  assert.strictEqual(isTmLine({ channel: '', reaction: 'negative' }, 'TM'), true); // 칸이 비면 차수 채널
  assert.strictEqual(isTmLine({ channel: '', reaction: 'positive' }), true);       // 둘 다 비면 TM
  assert.strictEqual(isTmLine({ channel: '', reaction: 'positive' }, 'DM'), false);
  assert.strictEqual(isTmLine({ channel: 'DM', reaction: 'sent' }), false);
  assert.strictEqual(isTmLine({ channel: '문자', reaction: 'negative' }), false);
  assert.strictEqual(isTmLine({ channel: 'TM', reaction: 'reply' }), false);       // TM 차수에 남은 메일 회신
  assert.strictEqual(hasTmRecord([{ channel: 'DM', reaction: 'sent' }, { channel: '문자', reaction: 'sent' }]), false);
  assert.strictEqual(hasTmRecord([{ channel: 'DM', reaction: 'sent' }, { channel: 'TM', reaction: 'wrongnum' }]), true);
  assert.strictEqual(hasTmRecord([]), false);
});

test('오늘 = 서울 날짜', async () => {
  const { seoulDay } = await esm('js/domain/today-tm.js');
  assert.strictEqual(seoulDay(new Date('2026-12-13T15:30:00Z')), '2026-12-14');   // UTC 13일 밤 = 서울 14일 00:30
  assert.strictEqual(seoulDay(new Date('2026-12-14T14:59:00Z')), '2026-12-14');
  assert.strictEqual(seoulDay(new Date('2026-12-14T15:00:00Z')), '2026-12-15');
});

test('오늘·이 차수·TM만, 내 기록만', async () => {
  const { todayTmAttempts } = await esm('js/domain/today-tm.js');
  const all = todayTmAttempts(ATTS, { roundId: 'R1', day: DAY, roundChannel: 'TM' });
  assert.deepStrictEqual(all.map(a => a.id).sort(), ['1', '2', '3', '4', '5', '6']);
  const mine = todayTmAttempts(ATTS, { roundId: 'R1', day: DAY, roundChannel: 'TM', mineEmail: 'ga@test' });
  assert.deepStrictEqual(mine.map(a => a.id).sort(), ['1', '2', '6']);
  assert.deepStrictEqual(todayTmAttempts(ATTS, { roundId: 'R1', day: DAY, roundChannel: 'TM', mineEmail: '' }), []);   // 로그인 메일이 없으면 아무것도 «내 기록» 아님
  assert.deepStrictEqual(todayTmAttempts(ATTS, { roundId: 'R1', day: '2026-12-15', roundChannel: 'TM' }), []);
});

test('요약 숫자 = 통화 기록 줄 수', async () => {
  const { todayTmAttempts, todayTmAoa } = await esm('js/domain/today-tm.js');
  const list = todayTmAttempts(ATTS, { roundId: 'R1', day: DAY, roundChannel: 'TM' });
  const { summary, detail, count, callers } = todayTmAoa(list, { title: 't', label: (k) => LABEL[k], info: (a) => ({ org: '기업' + a.org_id }) });
  assert.deepStrictEqual(summary[2], ['담당자', '건수', '곳 수', '부재중', '관심 상', '관심 중', '관심 하', '부정', '번호 오류']);
  assert.deepStrictEqual(detail[0], ['담당자(통화)', '줄 담당', '기업명', '결과', '통화 시각', '메모', '대표 전화', '대표 메일', '기업 담당자', '담당자 전화', '담당자 메일', '1차 요약']);
  assert.strictEqual(count, 6); assert.strictEqual(callers, 2);
  assert.strictEqual(detail.length - 1, 6);
  const rows = summary.slice(3, -1), tot = summary[summary.length - 1];
  assert.strictEqual(tot[0], '합계'); assert.strictEqual(tot[1], detail.length - 1);
  assert.strictEqual(rows.reduce((s, r) => s + r[1], 0), tot[1]);
  rows.concat([tot]).forEach(r => assert.strictEqual(r.slice(3).reduce((s, n) => s + n, 0), r[1]));
  const ga = rows.find(r => r[0] === '가나'), da = rows.find(r => r[0] === '다라');
  assert.deepStrictEqual(ga, ['가나', 3, 3, 1, 1, 0, 0, 0, 1]);
  assert.deepStrictEqual(da, ['다라', 3, 2, 0, 0, 1, 1, 1, 0]);   // 같은 곳 두 번 = 2곳
  assert.strictEqual(tot[2], 5);
  /* 담당자별로 묶이고 그 안은 시각 순 */
  assert.deepStrictEqual(detail.slice(1).map(r => [r[0], r[4]]), [['가나', `${DAY} 09:10`], ['가나', `${DAY} 10:00`], ['가나', `${DAY} 15:00`],
    ['다라', `${DAY} 11:30`], ['다라', `${DAY} 13:05`], ['다라', `${DAY} 14:40`]]);
  assert.ok(!detail.flat().some(v => v === '보냄' || v === '회신'));
});

test('모르는 반응은 «기타» 칸', async () => {
  const { todayTmAoa } = await esm('js/domain/today-tm.js');
  const { summary } = todayTmAoa([A('z', '가나', `${DAY} 09:00`, '')], { label: (k) => LABEL[k] });
  assert.strictEqual(summary[2][summary[2].length - 1], '기타');
  assert.strictEqual(summary[3][summary[3].length - 1], 1);
});

test('SheetJS .xlsx — 시트 이름·머리글·줄 수', async (t) => {
  let XLSX;
  try { XLSX = require('xlsx'); } catch (e) { return t.skip('xlsx 모듈 없음 — NODE_PATH를 메인 체크아웃 node_modules로'); }
  const { todayTmAttempts, todayTmAoa } = await esm('js/domain/today-tm.js');
  const { summary, detail } = todayTmAoa(todayTmAttempts(ATTS, { roundId: 'R1', day: DAY, roundChannel: 'TM' }), { title: 't', label: (k) => LABEL[k] });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), '담당자별 요약');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detail), '통화 기록');
  const back = XLSX.read(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  assert.deepStrictEqual(back.SheetNames, ['담당자별 요약', '통화 기록']);
  const d = XLSX.utils.sheet_to_json(back.Sheets['통화 기록'], { header: 1 });
  assert.strictEqual(d.length - 1, 6);
  const s = XLSX.utils.sheet_to_json(back.Sheets['담당자별 요약'], { header: 1, blankrows: true });
  assert.strictEqual(s[s.length - 1][1], d.length - 1);
});
