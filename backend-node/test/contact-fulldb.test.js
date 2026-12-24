/* «컨택 전체 다운로드» 줄 규칙(js/domain/contact-fulldb.js) — node --test backend-node/test/contact-fulldb.test.js
   기준 파일(20261218_컨택_전체DB.xlsx) «요약»에 적힌 출처·회차·제외 규칙을 가짜 데이터로 확인한다. 이름·번호는 가짜다. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/contact-fulldb.js')).href);
const LABEL = { positive: '관심 상', hold: '관심 중', low: '관심 하', negative: '부정', noanswer: '부재중', wrongnum: '번호 오류', sent: '보냄', bounce: '반송', reply: '회신' };

function fixture(){
  const orgs = {
    O1: { name: '가나상사', source: 'EVENT KOREA 2027 신규후보 1211', kind: '잠재고객사', sectors: ['음향'], phone: '02-000-0001', email: 'a@x.test' },
    O2: { name: '다라기획', source: '코엑스·킨텍스 등록업체 2026', kind: '벤더시공사', sectors: [], phone: '', email: '' },
    O3: { name: '스튜디오블룸', source: '', kind: '', sectors: [] },
    O4: { name: '반송만', source: '', kind: '', sectors: [] },
  };
  const people = {
    1: { id: 1, nameKo: '홍길동', titleKo: '팀장', phone1: '010-0000-0001', email1: 'h@x.test', source: '엑셀', origin: 'sales', org_id: 'O1', orgKo: '가나상사' },
    2: { id: 2, nameKo: '김철수', titleKo: '대리', phone1: '010-0000-0002', origin: '', org_id: 'O2', orgKo: '다라기획', left_at: '2026-12-03' },
  };
  const rounds = [{ id: 'R1', event_id: 'E', name: '음향', channel: 'TM' }, { id: 'R2', event_id: 'E', name: '판촉 DM', channel: 'DM' }];
  const members = [
    { id: 'M1', round_id: 'R1', org_id: 'O1', source: '명단A', tags: '2차 TM', assignee: '영업1' },
    { id: 'M2', round_id: 'R2', org_id: 'O2', source: '', contact_id: '2' },
    { id: 'M3', round_id: 'R1', org_id: 'O3' }, { id: 'M4', round_id: 'R2', org_id: 'O4' },
  ];
  const attempts = [
    { id: 'A1', round_id: 'R1', member_id: 'M1', org_id: 'O1', contact_id: '1', channel: 'TM', at: '2026-12-10 10:00', reaction: 'noanswer', note: '첫 통화' },
    { id: 'A2', round_id: 'R1', member_id: 'M1', org_id: 'O1', contact_id: '1', channel: 'TM', at: '2026-12-11 11:00', reaction: 'hold', note: '자료 요청' },
    { id: 'A3', round_id: 'R1', member_id: 'M1', org_id: 'O1', channel: 'TM', at: '2026-12-15 09:30', reaction: 'positive', note: '', source: 'xlsx:2026-12-18 14:10:11' },
    { id: 'A4', round_id: 'R2', member_id: 'M2', org_id: 'O2', channel: 'DM', at: '2026-12-01 09:00', reaction: 'sent' },
    { id: 'A5', round_id: 'R2', member_id: 'M2', org_id: 'O2', channel: 'DM', at: '2026-12-01 15:00', reaction: 'sent' },
    { id: 'A6', round_id: 'R2', member_id: 'M2', org_id: 'O2', channel: 'DM', at: '2026-12-05 09:00', reaction: 'bounce' },
    { id: 'A7', round_id: 'R2', member_id: 'M2', org_id: 'O2', channel: '문자', at: '2026-12-08 09:00', reaction: 'sent' },
    { id: 'A8', round_id: 'R1', member_id: 'M3', org_id: 'O3', channel: 'TM', at: '2026-12-08 09:00', reaction: 'noanswer' },
    { id: 'A9', round_id: 'R2', member_id: 'M4', org_id: 'O4', channel: 'DM', at: '2026-12-08 09:00', reaction: 'bounce' },
  ];
  return {
    eventLabel: 'EVENT KOREA 2027', asOf: '2026-12-18', tm2Tag: '2차 TM', tm2Start: '2026-12-14',
    rounds, members, attempts, otherAttempts: 3,
    orgOf: (id) => orgs[id] || null, personOf: (id) => people[id] || null,
    peopleOfOrg: (id) => Object.values(people).filter(p => p.org_id === id && !p.left_at),
    reactLabel: (k) => LABEL[k] || k || '', callerOf: (a) => a.by_name || '', ownerOf: (m) => m.assignee || '(담당 없음)',
    originLabel: (c) => ({ ours: '수주 행사 참가자', other: '타 행사', sales: 'DB 취합' }[c] || ''),
  };
}

test('기업 출처 종류 — 요약 95행 규칙', async () => {
  const { srcKind } = await load();
  assert.strictEqual(srcKind(''), '(비어 있음)');
  assert.strictEqual(srcKind('코엑스·킨텍스 등록업체 2026'), '코엑스·킨텍스 등록업체');
  assert.strictEqual(srcKind('EVENT KOREA 2027 신규후보 음향 1214'), '이벤트 코리아');
  assert.strictEqual(srcKind('이벤트코리아2027 운영서비스 유치후보(11-24)'), '이벤트 코리아');
  assert.strictEqual(srcKind('엑셀 명단 · 이벤트 코리아'), '엑셀 명단 · 이벤트 코리아');
  assert.strictEqual(srcKind('한국MICE협회 회원사 디렉토리 2026–27 1209'), '한국MICE협회 회원사 디렉토리');
  assert.strictEqual(srcKind('판촉 협력업체 명부(vendor_directory) 1209'), '판촉 협력업체 명부(vendor_directory)');
  assert.strictEqual(srcKind('이벤트넷 업무마켓 261124'), '이벤트넷 업무마켓');
  assert.strictEqual(srcKind('2026 바이오코리아'), '바이오코리아');
  assert.strictEqual(srcKind('KGI 34판 회원사명부 / 업로드'), 'KGI 34판 회원사명부');
});

test('열 — 기업 단위 26열, 기록 27열, 담당자 14열', async () => {
  const { FULLDB_COLS, COMPANY_GROUPS } = await load();
  assert.strictEqual(FULLDB_COLS.company.length, 26);
  assert.strictEqual(FULLDB_COLS.company[0][0], '기업 출처');
  assert.strictEqual(FULLDB_COLS.company[13][0], '담당 영업');
  assert.strictEqual(FULLDB_COLS.company[25][0], 'TM 3차 메모');
  assert.strictEqual(FULLDB_COLS.records.length, 27);
  assert.strictEqual(FULLDB_COLS.people.length, 14);
  assert.deepStrictEqual(COMPANY_GROUPS.map(g => g[2]), ['출처', '기업정보', '담당자', '블룸', 'DM', 'TM']);
  assert.strictEqual(COMPANY_GROUPS.at(-1)[1], 26);
});

test('기업 단위 — TM 회차·DM 발송일·담당자·제외', async () => {
  const { buildFullDb } = await load();
  const d = buildFullDb(fixture());
  assert.strictEqual(d.company.length, 2, '테스트 기업·반송만 있는 기업은 빠진다');
  const [o1, o2] = d.company;   // TM 기업 먼저
  assert.strictEqual(o1[2], '가나상사');
  assert.strictEqual(o1[8], 1); assert.strictEqual(o1[9], '홍길동');   // 마지막으로 기록에 붙은 사람
  assert.strictEqual(o1[13], '영업1');
  assert.deepStrictEqual(o1.slice(17, 20), ['2026-12-11 11:00', '관심 중', '첫 통화\n자료 요청']);   // 1차 = 마지막 기록, 메모 오래된 순
  assert.deepStrictEqual(o1.slice(20, 23), ['2026-12-15 09:30', '관심 상', '']);   // 2차 TM 태그 + 12-14 이후
  assert.deepStrictEqual(o1.slice(23, 26), ['', '', '']);
  assert.deepStrictEqual(o2.slice(14, 17), ['2026-12-01', '2026-12-08', ''], 'DM은 발송일만 — 같은 날 한 번, 반송 날짜는 뺀다, 문자 포함');
  assert.strictEqual(o2[9], '김철수', '기록에 사람이 없으면 명단 줄 사람');
  assert.strictEqual(o2[8], 0, '담당자 수는 재직자만');
  assert.strictEqual(o2[13], '', '담당 없음은 빈칸');
});

test('컨택 기록 전체·담당자 단위·요약', async () => {
  const { buildFullDb } = await load();
  const d = buildFullDb(fixture());
  assert.strictEqual(d.records.length, 7);
  const a3 = d.records.find(r => r[26] === 'A3');
  assert.strictEqual(a3[20], '엑셀 올리기(일회성 스크립트) 2026-12-18 14:10:11');
  assert.strictEqual(a3[8], '', '기록에 사람이 없으면 담당자 칸은 비우고');
  assert.deepStrictEqual([a3[21], a3[25]], ['홍길동', '기업 담당자 목록 첫 사람으로 추정']);
  const a7 = d.records.find(r => r[26] === 'A7');
  assert.deepStrictEqual([a7[1], a7[2]], ['DM', '문자']);
  assert.deepStrictEqual(d.records.find(r => r[26] === 'A4').slice(21, 26), ['김철수', '대리', '010-0000-0002', '', '명단 줄 담당자로 추정']);
  assert.strictEqual(d.people.length, 1);
  assert.deepStrictEqual(d.people[0].slice(0, 2).concat(d.people[0].slice(8, 13)), ['1', '홍길동', 'DB 취합', 2, 2, 0, '2026-12-11']);
  const sum = (a, b) => d.summary.find(r => r[0] === a && r[1] === b)?.[2];
  assert.strictEqual(sum('기업 수', '전체'), 2);
  assert.strictEqual(sum('기업 수', 'TM만'), 1);
  assert.strictEqual(sum('제외', '테스트 기업(스튜디오블룸) — 기업 수'), 1);
  assert.strictEqual(sum('제외', '반송만 있는 기업(DM 반송 외 기록 없음) — 기업 수'), 1);
  assert.strictEqual(sum('기업 수(기업 출처 종류)', '이벤트 코리아'), 1);
  assert.strictEqual(sum('기록 수(방식)', '문자'), 1);
});

test('바이어 차수 이름 — «[바이어]-»로 시작하는 것만', async () => {
  const { isBuyerRound } = await load();
  assert.ok(isBuyerRound({ name: '[바이어] - 대행사' }));
  assert.ok(isBuyerRound({ name: '[바이어]-공공기관' }));
  assert.ok(isBuyerRound({ name: ' [바이어] -  협단체' }));
  assert.ok(!isBuyerRound({ name: '바이어 명단' }));
  assert.ok(!isBuyerRound({ name: '판촉 [바이어] - 대행사' }));
  assert.ok(!isBuyerRound({ name: '[바이어] 대행사' }), '붙임표가 없으면 아니다');
  assert.ok(!isBuyerRound(null));
});

test('바이어 시트 — 바이어 차수에 명단 줄이 있는 기업만 옮기고 기업 단위에서 뺀다', async () => {
  const { buildFullDb } = await load();
  const f = fixture();
  f.rounds.push({ id: 'R3', event_id: 'E', name: '[바이어] - 대행사', channel: 'TM' }, { id: 'R4', event_id: 'E', name: '바이어 명단', channel: 'TM' });
  f.members.push({ id: 'M5', round_id: 'R3', org_id: 'O2', source: '바이어' },   // 기록이 없는 바이어 줄이어도 기업은 바이어로
    { id: 'M6', round_id: 'R4', org_id: 'O1' });                               // 접두어 없는 차수는 바이어가 아님
  const d = buildFullDb(f);
  assert.deepStrictEqual(d.company.map(r => r[3]), ['O1']);
  assert.deepStrictEqual(d.buyer.map(r => r[3]), ['O2']);
  assert.strictEqual(d.buyer[0].length, 26, '기업 단위와 같은 26열');
  assert.deepStrictEqual(d.buyer[0].slice(14, 17), ['2026-12-01', '2026-12-08', ''], '줄 값은 기업 단위 규칙 그대로');
  assert.strictEqual(d.records.length, 7, '기록·담당자 시트는 두 시트를 합친 전체');
  const sum = (a, b) => d.summary.find(r => r[0] === a && r[1] === b)?.[2];
  assert.strictEqual(sum('기업 수', '전체'), 2);
  assert.strictEqual(sum('기업 수(시트)', '기업 단위'), 1);
  assert.strictEqual(sum('기업 수(시트)', '바이어 — «[바이어]-» 차수에 명단 줄이 있는 기업'), 1);
  assert.strictEqual(sum('기업 수(기업 출처)', '채움'), 2, '출처 숫자는 전체 기준');
});

test('해외 시트 — 국가 칸이 해외인 기업(바이어 제외)만 옮기고 기업 단위에서 뺀다(오너 12-24)', async () => {
  const { buildFullDb } = await load();
  const f = fixture();
  const base = f.orgOf;
  const country = { O1: '중국', O2: 'China' };
  f.orgOf = (id) => (base(id) ? { ...base(id), country: country[id] || '' } : null);
  let d = buildFullDb(f);
  assert.deepStrictEqual(d.overseas.map(r => r[3]).sort(), ['O1', 'O2']);
  assert.strictEqual(d.company.length, 0);
  assert.strictEqual(d.overseas[0].length, 26, '기업 단위와 같은 26열');
  /* 바이어가 먼저 — 해외 기업이라도 바이어 차수에 있으면 «바이어»에 둔다 */
  f.rounds.push({ id: 'R3', event_id: 'E', name: '[바이어]-해외', channel: 'TM' });
  f.members.push({ id: 'M5', round_id: 'R3', org_id: 'O2' });
  d = buildFullDb(f);
  assert.deepStrictEqual(d.overseas.map(r => r[3]), ['O1']);
  assert.deepStrictEqual(d.buyer.map(r => r[3]), ['O2']);
  const sum = (a, b) => d.summary.find(r => r[0] === a && r[1] === b)?.[2];
  assert.strictEqual(sum('기업 수(시트)', '해외 — 바이어가 아니고 국가 칸이 해외인 기업'), 1);
  assert.strictEqual(sum('기업 수', '전체'), 2, '전체 숫자는 세 시트 합');
  /* 국가가 비거나 «-»·한국이면 기업 단위에 남는다 — 본사·전화로는 옮기지 않는다 */
  country.O1 = '-'; country.O2 = '대한민국';
  f.members.pop();
  d = buildFullDb(f);
  assert.strictEqual(d.overseas.length, 0);
  assert.strictEqual(d.company.length, 2);
});

test('바이어 차수가 없으면 바이어 시트는 비고 기업 단위는 그대로', async () => {
  const { buildFullDb } = await load();
  const d = buildFullDb(fixture());
  assert.strictEqual(d.buyer.length, 0);
  assert.strictEqual(d.company.length, 2);
});

test('요약 «제외» — 기업을 못 찾은 기록·연락 전 기업(0이어도 줄은 남는다)', async () => {
  const { buildFullDb } = await load();
  const K1 = '기업을 못 찾은 기록(기록·명단 줄 모두 기업 id 없음) — 기록 수';
  const K2 = '기업 단위·바이어는 연락 기록 1건 이상인 기업만 담음 — 연락 전 기업(명단에만 있음) 기업 수';
  const sum = (d, b) => d.summary.find(r => r[0] === '제외' && r[1] === b)?.[2];
  const d0 = buildFullDb(fixture());
  assert.strictEqual(sum(d0, K1), 0);
  assert.strictEqual(sum(d0, K2), 0);
  const f = fixture();
  f.members.push({ id: 'M7', round_id: 'R1', org_id: 'O9' }, { id: 'M8', round_id: 'R2', org_id: 'O9' }, { id: 'M9', round_id: 'R1', org_id: '' });
  f.attempts.push({ id: 'A10', round_id: 'R1', member_id: 'M9', org_id: '', channel: 'TM', at: '2026-12-09 10:00', reaction: 'noanswer' },
    { id: 'A11', round_id: 'R1', member_id: 'M-없음', channel: 'TM', at: '2026-12-09 11:00', reaction: 'noanswer' });
  const d = buildFullDb(f);
  assert.strictEqual(sum(d, K1), 2, '기록·명단 줄 어디에도 기업 id가 없으면 못 찾은 기록');
  assert.strictEqual(sum(d, K2), 1, '명단 줄이 둘이어도 기업 하나 — 기록이 없으면 연락 전');
  assert.strictEqual(d.company.length + d.buyer.length, 2, '연락 전 기업·못 찾은 기록은 시트에 안 들어간다');
  assert.strictEqual(d.records.length, 7);
});
