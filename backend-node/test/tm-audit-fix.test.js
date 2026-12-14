/* 12-14 점검 5건 수정 — node --test backend-node/test/tm-audit-fix.test.js (data/tm-excel/audit.md)
   현황표 2차만 · 통화한 사람 열 이름 · 채널 미상 합계 · 오늘 TM 결과 줄 담당·1차 요약 열. 이름은 가짜다.
   화면 모듈(contact-grid·contact-report)은 CDN을 읽어 node에서 못 부르므로, 판정은 정본(domain)으로, 열 이름은 파일 글자로 본다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');
const esm = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('현황표 — «2차 TM» 줄은 2차 기록만(phaseAttempts), 담당자별 현황과 같은 기록', async () => {
  const S = await esm('js/state.js');
  const R = await esm('js/domain/rounds.js');
  S.CONTACT_ROUNDS.push({ id: 'CR-x', channel: 'TM' });
  const m = { id: 'RM-x', round_id: 'CR-x', org_id: 'O-x', tags: '2차 TM' };
  S.CONTACT_ATTEMPTS.push(
    { id: 'a1', member_id: 'RM-x', round_id: 'CR-x', at: '2026-12-10 10:00', reaction: 'hold', by_name: '가담당' },
    { id: 'a2', member_id: 'RM-x', round_id: 'CR-x', at: '2026-12-14 10:00', reaction: 'positive', by_name: '나담당' });
  const sc = R.statCell(m);
  assert.deepStrictEqual(sc.cur.map(a => a.id), ['a2']);
  assert.deepStrictEqual(sc.prev.map(a => a.id), ['a1']);
  const g = src('js/modules/contact-grid.js');
  assert.match(g, /const cur = c\.sc \? c\.sc\.cur : c\.atts;\s*\n\s*const a = cur\[0\];/, '현황표 최근 반응은 cur[0]');
  assert.match(g, /excelCells\(c, r\)\.tmN/, '현황표 횟수 = 담당자별 현황 TM 횟수(excelCells)');
  assert.match(g, /cur\.slice\(\)\.reverse\(\)\.filter\(a => !isMailLine\(a, r\)\)\.map\(attLine\)/, '현황표 내용도 cur');
});

test('기록 시트 — «통화한 사람»(건 사람 정본)과 «줄 담당»을 따로', () => {
  const g = src('js/modules/contact-grid.js');
  assert.ok(!g.includes("'담당(우리)'"), '«담당(우리)» 머리글 없음');
  assert.match(g, /\['통화한 사람', 10\], \['줄 담당', 10\]/);
  assert.match(g, /a\.at \|\| '', callerOf\(a\), c \? ownerOf\(c\.m\) : ''/);
  assert.match(g, /const attLine = \(a\) => \[String\(a\.at \|\| ''\)\.slice\(5\)\.replace\('-', '\/'\), callerOf\(a\)/, '현황표 내용 줄도 callerOf');
});

test('건 사람 — 이름이 빈 기록은 같은 메일의 이름으로', async () => {
  const CS = await esm('js/domain/contact-stats.js');
  const atts = [{ by_email: 'b@x', by_name: '나담당' }, { by_email: 'b@x', by_name: '' }];
  assert.strictEqual(CS.callerOf(atts[1], CS.callerNameIndex(atts)), '나담당');
});

test('채널 칸 — 채널 빈 기록은 차수 채널 → TM, TM + DM + 문자 = 전체', async () => {
  const CS = await esm('js/domain/contact-stats.js');
  const atts = [
    { channel: 'TM', reaction: 'noanswer' }, { channel: '', reaction: 'positive' }, { channel: '', reaction: 'sent' },
    { channel: 'DM', reaction: 'reply' }, { channel: '문자', reaction: 'sent' }, { channel: '문자', reaction: 'negative' }, {},
  ];
  const keys = atts.map(a => CS.chKeyOf(a, ''));
  assert.deepStrictEqual(keys, ['TM', 'TM', 'DM', 'DM', 'DM', '문자', 'TM']);
  assert.strictEqual(CS.CHANNEL_KEYS.reduce((n, k) => n + keys.filter(x => x === k).length, 0), atts.length);
  assert.strictEqual(CS.chKeyOf({ channel: '', reaction: 'positive' }, 'DM'), 'DM', '빈 채널은 차수 채널을 따른다');
  keys.forEach((k, i) => assert.strictEqual(k === 'TM', CS.isTmAtt(atts[i], '')));
  const rep = src('js/modules/contact-report.js');
  assert.match(rep, /\(!coCh \|\| chKey\(a\) === coCh\)/, '보고 탭 거르기는 chKey');
});

test('오늘 TM 결과 — 줄 담당·1차 요약 열', async () => {
  const T = await esm('js/domain/today-tm.js');
  const { detail } = T.todayTmAoa([{ id: 'a', at: '2026-12-14 10:00', reaction: 'noanswer', by_name: '가담당' }],
    { info: () => ({ org: '가짜기업', owner: '나담당', prev: '12/10 관심 중(가담당)' }) });
  assert.strictEqual(detail[0][1], '줄 담당');
  assert.strictEqual(detail[0].at(-1), '1차 요약');
  assert.deepStrictEqual([detail[1][0], detail[1][1], detail[1].at(-1)], ['가담당', '나담당', '12/10 관심 중(가담당)']);
});
