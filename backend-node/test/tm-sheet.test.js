/* TM 작업 엑셀(js/domain/tm-sheet.js) — node --test backend-node/test/tm-sheet.test.js
   드롭다운 값 일치 · 요약 수식 · 왕복(만들기 → 채우기 → 읽기 → 판정) · 중복 올리기 · 잘못된 파일.
   ExcelJS·xlsx가 필요한 시험은 TM_XLSX_MODULES(두 패키지가 든 node_modules 폴더)나 backend-node/node_modules에서 찾고, 없으면 건너뛴다.
   이름·번호는 가짜다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '../..');
const load = () => import(pathToFileURL(path.join(ROOT, 'js/domain/tm-sheet.js')).href);
const libs = () => {
  for(const dir of [process.env.TM_XLSX_MODULES, path.join(__dirname, '../node_modules')].filter(Boolean)){
    try { return { ExcelJS: require(path.join(dir, 'exceljs')), XLSX: require(path.join(dir, 'xlsx')) }; } catch(e){ /* 다음 */ }
  }
  return null;
};
const L = libs();
const needLibs = { skip: L ? false : 'exceljs·xlsx 없음 — TM_XLSX_MODULES로 폴더를 알려 주세요' };

/* 화면 결과 이름(contact-tab.js REACTIONS) — 파일 글자에서 읽는다(화면 모듈은 DOM을 읽어 node에서 못 부른다) */
const SCREEN = Object.fromEntries([...fs.readFileSync(path.join(ROOT, 'js/modules/contact-tab.js'), 'utf8')
  .matchAll(/^\s+(\w+):\s*\{\s*label:\s*'([^']+)'/gm)].map(m => [m[1], m[2]]));
const RESULTS = ['noanswer', 'positive', 'hold', 'low', 'negative'].map(key => ({ key, label: SCREEN[key] }));
const REPS = ['가담당', '나담당'];
const ROWS = [
  { rid: 'CR-1', mid: 'RM-1', org: 'O-1', name: '가나상사', repPhone: '02-000-0001', person: '홍길동', personTel: '010-0000-0001', owner: '나담당', prev: '12/10 관심 중(가담당)' },
  { rid: 'CR-1', mid: 'RM-2', org: 'O-2', name: '다라산업', repPhone: '02-000-0002', person: '', personTel: '', owner: '나담당', prev: '' },
  { rid: 'CR-1', mid: 'RM-3', org: 'O-3', name: '마바전자', repPhone: '', person: '김철수', personTel: '010-0000-0003', owner: '가담당', prev: '' },
];
const ctxOf = (existing = []) => ({
  roundId: 'CR-1',
  members: new Map(ROWS.map(r => [r.mid, { id: r.mid, org_id: r.org, round_id: 'CR-1' }])),
  results: new Map(RESULTS.map(r => [r.label, r.key])), reps: new Set(REPS), existing,
});
const H = ['차수 id', '명단 줄 id', '기업 id', 'No', '기업명', '대표 전화', '담당자', '연락처', '담당 영업', '1차 기록 요약', '결과', '통화한 사람', '통화일시', '메모', '다음 연락일'];
const row = (mid, org, res, who, at, note = '', next = '', rid = 'CR-1') => [rid, mid, org, 1, '', '', '', '', '', '', res, who, at, note, next];

test('드롭다운 결과 — 화면 TM 결과 글자와 같다', async () => {
  const { RESULT_KEYS } = await load();
  assert.deepStrictEqual(RESULT_KEYS, ['noanswer', 'positive', 'hold', 'low', 'negative']);
  assert.deepStrictEqual(RESULTS.map(r => r.label), ['부재중', '관심 상', '관심 중', '관심 하', '부정']);
});

test('통화일시 읽기 — 일련번호·글자, 못 읽으면 빈값', async () => {
  const { readStamp } = await load();
  assert.strictEqual(readStamp(46371.4375), '2026-12-15 10:30');   // 엑셀 2026-12-15 10:30
  assert.strictEqual(readStamp('2026-12-15 9:05'), '2026-12-15 09:05');
  assert.strictEqual(readStamp('2026.12.15'), '2026-12-15 00:00');
  assert.strictEqual(readStamp('내일 오후'), '');
  assert.strictEqual(readStamp('2026-02-30'), '');
});

test('판정 — 결과 빔은 건너뜀, 목록 밖 값·다른 차수·명단 밖·사람·날짜는 오류', async () => {
  const { planUpload } = await load();
  const p = planUpload([{ name: 'a.xlsx', rows: [H,
    row('RM-1', 'O-1', '관심 상', '나담당', '2026-12-15 10:00', '자료 요청'),
    row('RM-2', 'O-2', '', '', ''),
    row('RM-3', 'O-3', '긍정', '가담당', '2026-12-15 10:00'),
    row('RM-3', 'O-3', '부재중', '가담당', '2026-12-15 10:00', '', '', 'CR-9'),
    row('RM-9', 'O-3', '부재중', '가담당', '2026-12-15 10:00'),
    row('RM-3', 'O-1', '부재중', '가담당', '2026-12-15 10:00'),
    row('RM-3', 'O-3', '부재중', '다른사람', '2026-12-15 10:00'),
    row('RM-3', 'O-3', '부재중', '가담당', '어제'),
    row('RM-3', 'O-3', '관심 중', '가담당', '2026-12-15 11:00', '', '2026-12-01'),
    row('RM-3', 'O-3', '관심 중', '가담당', '2026-12-15 11:00', '', '2026-12-18'),
  ] }], ctxOf());
  assert.strictEqual(p.ok.length, 2);
  assert.strictEqual(p.skipped.length, 1);
  assert.deepStrictEqual(p.errors.map(e => e.row), [4, 5, 6, 7, 8, 9, 10]);
  assert.deepStrictEqual(p.counts.byResult, { positive: 1, hold: 1 });
  assert.deepStrictEqual(p.counts.byCaller, { 나담당: 1, 가담당: 1 });
  assert.ok(p.errors.every(e => !/가나상사|010-/.test(e.why)), '오류 글에 기업명·번호 없음');
});

test('잘못된 파일 — 머리글이 다르면 그 파일 전체 오류', async () => {
  const { planUpload } = await load();
  const p = planUpload([{ name: 'x.xlsx', rows: [['기업', '결과'], ['가나상사', '관심 상']] }, { name: 'empty.xlsx', rows: [] }], ctxOf());
  assert.strictEqual(p.ok.length, 0);
  assert.strictEqual(p.errors.length, 2);
});

test('중복 — 같은 파일 두 번, 이미 올린 뒤 다시', async () => {
  const { planUpload } = await load();
  const f = { name: 'b.xlsx', rows: [H, row('RM-1', 'O-1', '부재중', '나담당', '2026-12-15 10:00'), row('RM-2', 'O-2', '부정', '나담당', '2026-12-15 10:05')] };
  const once = planUpload([f, { ...f, name: 'b (1).xlsx' }], ctxOf());
  assert.strictEqual(once.ok.length, 2);
  assert.strictEqual(once.dup.length, 2);
  const again = planUpload([f], ctxOf(once.ok));
  assert.strictEqual(again.ok.length, 0);
  assert.strictEqual(again.dup.length, 2);
  /* 시각이나 결과가 다르면 새 기록 */
  const diff = planUpload([{ name: 'c.xlsx', rows: [H, row('RM-1', 'O-1', '부재중', '나담당', '2026-12-15 14:00')] }], ctxOf(once.ok));
  assert.strictEqual(diff.ok.length, 1);
});

test('메모만 다른 중복 — 따로 세고 건너뛴다', async () => {
  const { planUpload } = await load();
  const first = planUpload([{ name: 'd.xlsx', rows: [H, row('RM-1', 'O-1', '관심 중', '나담당', '2026-12-15 10:00', '자료 요청')] }], ctxOf());
  const p = planUpload([{ name: 'e.xlsx', rows: [H,
    row('RM-1', 'O-1', '관심 중', '나담당', '2026-12-15 10:00', '자료 요청'),
    row('RM-1', 'O-1', '관심 중', '나담당', '2026-12-15 10:00', '자료 요청 — 다음 주 회의'),
  ] }], ctxOf(first.ok));
  assert.strictEqual(p.ok.length, 0);
  assert.strictEqual(p.dup.length, 1);
  assert.deepStrictEqual(p.dupMemo.map(x => x.row), [3]);
  assert.match(p.dupMemo[0].why, /건너뜀/);
});

test('명단 줄 고칠 것 — 가장 늦은 기록만, 부정은 끝냄, 다음 연락일은 적은 날 또는 기본 일수', async () => {
  const { memberPatches } = await load();
  const R = { noanswer: { next: 0 }, hold: { next: 3 }, negative: { label: '부정', close: true } };
  const ok = [
    { member_id: 'RM-1', reaction: 'noanswer', at: '2026-12-15 10:00', next: '' },
    { member_id: 'RM-1', reaction: 'hold', at: '2026-12-15 15:00', next: '' },
    { member_id: 'RM-2', reaction: 'negative', at: '2026-12-15 10:00', next: '' },
    { member_id: 'RM-3', reaction: 'hold', at: '2026-12-15 10:00', next: '2026-12-20' },
  ];
  const ps = memberPatches(ok, { reactions: R, lastAtOf: (mid) => (mid === 'RM-3' ? '2026-12-16 09:00' : '') });
  assert.deepStrictEqual(ps, [
    { id: 'RM-1', next_at: '2026-12-18' },
    { id: 'RM-2', closed_at: '2026-12-15', closed_reason: '부정', next_at: '' },
  ]);
});

test('출처 칸 — 켜져 있고(12-14 승인), 끄면 보내지 않는다', async () => {
  const { SOURCE_COL, sourceTag } = await load();
  assert.strictEqual(SOURCE_COL, true);
  assert.strictEqual(sourceTag('2026-12-15 18:30'), 'xlsx:2026-12-15 18:30');
  const io = fs.readFileSync(path.join(ROOT, 'js/features/contact/tm-sheet-io.js'), 'utf8');
  assert.match(io, /if\(SOURCE_COL\) a\.source = /, 'source는 SOURCE_COL이 켜졌을 때만');
});

test('양식 — 드롭다운·숨김 열쇠·보호·요약 수식', needLibs, async () => {
  const { buildTmWorkbook, C } = await load();
  const { wb, protect } = buildTmWorkbook(L.ExcelJS, { rows: ROWS, results: RESULTS, reps: REPS, title: '시험' });
  await protect();
  assert.deepStrictEqual(wb.worksheets.map(w => w.name), ['입력', '요약', '목록']);
  const ws = wb.getWorksheet('입력');
  assert.deepStrictEqual([1, 2, 3].map(c => ws.getColumn(c).hidden), [true, true, true]);
  assert.deepStrictEqual([ws.getCell(2, C.rc[0]).dataValidation.type, ws.getCell(2, C.rc[0]).dataValidation.formulae[0]], ['whole', 1], '결과 열은 1만');
  assert.strictEqual(ws.getCell(2, C.who).dataValidation.formulae[0], "'목록'!$B$2:$B$3");
  assert.strictEqual(ws.getCell(2, C.at).dataValidation.type, 'date');
  assert.strictEqual(ws.getCell(5, C.next).dataValidation.type, 'date');
  assert.strictEqual(ws.getCell(2, C.rc[0]).protection.locked, false);
  assert.notStrictEqual(ws.getCell(2, 6).protection?.locked, false, '기업명은 잠금');
  assert.ok(!ws.sheetProtection?.sheet, '«입력»은 보호 안 함(웹 필터·행 삭제)');
  assert.ok(wb.worksheets.every(w => !w.sheetProtection?.sheet), '어느 시트도 보호 안 함');
  const ls = wb.getWorksheet('목록');
  assert.deepStrictEqual([2, 3, 4, 5].map(y => ls.getCell(y, 1).value), ['긍정', '보류', '부정', '부재중']);
  /* 요약 — 숫자 칸은 모두 수식(값 하드코딩 없음) */
  const ss = wb.getWorksheet('요약');
  let nums = 0, formulas = 0;
  ss.eachRow((r, y) => { if(y < 5 || r.getCell(1).value === '오늘 할당 곳 수') return; /* 오늘 할당 곳 수 = 받을 때 정한 상수(수식이 이 칸을 따른다) */ r.eachCell((cell, c) => { if(c === 1) return; if(typeof cell.value === 'number') nums++; if(cell.value && cell.value.formula) formulas++; }); });
  assert.strictEqual(nums, 0, '숫자를 적어 넣은 칸 없음');
  assert.ok(formulas >= 2 * 8 + 3 * 7, `수식 ${formulas}개`);
  assert.match(String(ss.getCell(3, 1).value), /번호 오류.*부재중.*번호 확인 필요/, '요약에 번호 오류 규칙 한 줄');
  assert.match(ws.getCell(2, C.rc[0]).dataValidation.prompt, /번호 확인 필요/, '결과 칸 안내');
  assert.match(ss.getCell(5, 2).value.formula, /^COUNTIF\('입력'!\$M\$2:\$M\$6,\$A5\)$/);
  assert.strictEqual(ss.getCell(5, 3).value.formula, "COUNTIFS('입력'!$M$2:$M$6,$A5,'입력'!$O$2:$O$6,1)", '긍정 열(O)에 1인 곳');
  assert.strictEqual(ss.getCell(5, 6).value.formula, "COUNTIFS('입력'!$M$2:$M$6,$A5,'입력'!$R$2:$R$6,1)", '부재중 열(R)');
  assert.strictEqual(ss.getCell(5, 7).value.formula, 'SUM(C5:F5)', '통화한 곳 = 결과 열 합계');
});

test('왕복 — 만들고, 채우고, 다시 읽어 판정', needLibs, async () => {
  const { buildTmWorkbook, planUpload, C } = await load();
  const { wb, protect } = buildTmWorkbook(L.ExcelJS, { rows: ROWS, results: RESULTS, reps: REPS });
  await protect();
  const ws = wb.getWorksheet('입력');
  ws.getCell(2, C.rc[0]).value = 1; ws.getCell(2, C.who).value = '나담당'; ws.getCell(2, C.at).value = new Date(Date.UTC(2026, 11, 15, 10, 30)); ws.getCell(2, C.note).value = '자료 요청';
  ws.getCell(5, C.rc[3]).value = 1; ws.getCell(5, C.who).value = '가담당'; ws.getCell(5, C.at).value = new Date(Date.UTC(2026, 11, 15, 11, 0)); ws.getCell(5, C.next).value = new Date(Date.UTC(2026, 11, 16));
  const buf = await wb.xlsx.writeBuffer();
  const book = L.XLSX.read(buf, { type: 'buffer' });
  const rows = L.XLSX.utils.sheet_to_json(book.Sheets['입력'], { header: 1, raw: true, defval: '' });
  const p = planUpload([{ name: 'rt.xlsx', rows }], ctxOf());
  assert.strictEqual(p.errors.length, 0, JSON.stringify(p.errors));
  assert.strictEqual(p.skipped.length, 1, '결과를 안 적은 RM-2는 건너뜀');
  assert.deepStrictEqual(p.ok.map(x => [x.member_id, x.reaction, x.by_name, x.at, x.next]), [
    ['RM-1', 'positive', '나담당', '2026-12-15 10:30', ''],
    ['RM-3', 'noanswer', '가담당', '2026-12-15 11:00', '2026-12-16'],
  ]);
});

/* ── 12-14 CRM 리뷰 🔴1·🟡5 ── */
test('통화일시 상한 — 오늘+1일을 넘으면 오류(연도 오타)', async () => {
  const { planUpload, maxCallDay } = await load();
  assert.strictEqual(maxCallDay('2026-12-14'), '2026-12-14', '오늘까지(QA 유의 1)');
  const ctx = { ...ctxOf(), maxDay: maxCallDay('2026-12-14') };
  const p = planUpload([{ name: 'f.xlsx', rows: [H,
    row('RM-1', 'O-1', '부재중', '나담당', '2026-12-14 23:59'),
    row('RM-2', 'O-2', '부재중', '나담당', '2062-12-15 10:00'),
    row('RM-3', 'O-3', '부재중', '가담당', '2026-12-15 00:00'),
  ] }], ctx);
  assert.strictEqual(p.ok.length, 1);
  assert.deepStrictEqual(p.errors.map(e => e.row), [3, 4]);
  assert.match(p.errors[0].why, /오늘보다 뒤/);
});

test('재업로드 — 명단 줄로 같은 기록을 찾는다(org_id가 빈 옛 기록 포함)', async () => {
  const { planUpload, sameCallKey } = await load();
  const old = { member_id: 'RM-1', org_id: '', at: '2026-12-15 10:00', by_name: '나담당', reaction: 'noanswer', note: '' };
  assert.strictEqual(sameCallKey(old), sameCallKey({ ...old, org_id: 'O-1' }));
  const p = planUpload([{ name: 'g.xlsx', rows: [H, row('RM-1', 'O-1', '부재중', '나담당', '2026-12-15 10:00'), row('RM-2', 'O-2', '부재중', '나담당', '2026-12-15 10:00')] }], ctxOf([old]));
  assert.deepStrictEqual(p.ok.map(x => x.member_id), ['RM-2'], '다른 줄은 같은 시각·사람·결과라도 새 기록');
  assert.strictEqual(p.dup.length, 1);
  const again = planUpload([{ name: 'g.xlsx', rows: [H, row('RM-1', 'O-1', '부재중', '나담당', '2026-12-15 10:00'), row('RM-2', 'O-2', '부재중', '나담당', '2026-12-15 10:00')] }], ctxOf([old, ...p.ok]));
  assert.strictEqual(again.ok.length, 0);
  assert.strictEqual(again.dup.length, 2);
});

test('올리기 이중 클릭 — busy 플래그·finally·다시 읽기·안내', () => {
  const io = fs.readFileSync(path.join(ROOT, 'js/features/contact/tm-sheet-io.js'), 'utf8');
  assert.match(io, /if\(committing \|\| !up\?\.plan\?\.ok\.length\) return;\s*\n\s*committing = true;/);
  assert.match(io, /try \{ await commitOnce\(\); \}[\s\S]*?finally \{ committing = false; render\(\); \}/, '실패해도 finally에서 푼다');
  assert.match(io, /p\.ok\.length && !committing \? '' : ' disabled'/, '다시 그려도 단추는 꺼진 채');
  assert.match(io, /const fresh = await reloadContactData\(\);/, '올리기 직전 다시 읽기');
  assert.match(io, /메모를 고친 기록도 함께 지워져요/);
  assert.match(io, /내 기록만/);
});

/* ── 12-14 재리뷰 🟡 — 재조회 실패·예외·옛 기록 ── */
test('재조회 — 서버 로그인에서 못 읽으면 올리지 않고, 테스트 로그인은 화면 데이터로', async () => {
  const { freshPlan } = await load();
  assert.strictEqual(freshPlan({ attempts: [] }, true), 'use');
  assert.strictEqual(freshPlan(null, true), 'stop', '서버가 있는데 null → 올리지 않음');
  assert.strictEqual(freshPlan(null, false), 'local', '테스트 로그인 → 화면 데이터');
  const io = fs.readFileSync(path.join(ROOT, 'js/features/contact/tm-sheet-io.js'), 'utf8');
  assert.match(io, /if\(how === 'stop'\)\{ up\.msg = '최신 기록을 못 읽어 올리지 않았어요[^']*'; return; \}/);
  assert.ok(io.indexOf("how === 'stop'") < io.indexOf('await addAttempts('), 'stop 판단이 저장보다 먼저');
});

test('예외 — 안내를 띄우고 원인을 남기며(console.error·토스트) 플래그는 finally에서 푼다', () => {
  const io = fs.readFileSync(path.join(ROOT, 'js/features/contact/tm-sheet-io.js'), 'utf8');
  const m = io.match(/try \{ await commitOnce\(\); \}\s*catch\(e\)\{([\s\S]*?)\}\s*finally \{ committing = false; render\(\); \}/);
  assert.ok(m, 'try → catch → finally');
  assert.match(m[1], /console\.error\(/);
  assert.match(m[1], /showSaveErrorToast\(/);
  assert.match(m[1], /올리지 못했어요/);
  assert.match(io, /if\(committing\)\{ up\.msg = '올리는 중에는 닫을 수 없어요'/, '올리는 중 닫기 안내');
});

test('member_id 없는 옛 기록 — 기업 id까지 맞춰 중복으로 거른다', async () => {
  const { planUpload } = await load();
  const old = { member_id: '', org_id: 'O-1', at: '2026-12-15 10:00', by_name: '나담당', reaction: 'noanswer', note: '' };
  const p = planUpload([{ name: 'h.xlsx', rows: [H, row('RM-1', 'O-1', '부재중', '나담당', '2026-12-15 10:00'), row('RM-2', 'O-2', '부재중', '나담당', '2026-12-15 10:00')] }], ctxOf([old]));
  assert.deepStrictEqual(p.ok.map(x => x.member_id), ['RM-2']);
  assert.strictEqual(p.dup.length, 1);
});

/* ── 12-14 QA 유의 1·4·5·6 ── */
test('다음 연락일 — 오늘 + 1년까지', async () => {
  const { planUpload, addYear } = await load();
  assert.strictEqual(addYear('2026-12-14'), '2027-12-14');
  assert.strictEqual(addYear('2028-02-29'), '2029-02-28');
  const ctx = { ...ctxOf(), maxDay: '2026-12-14' };
  const p = planUpload([{ name: 'n.xlsx', rows: [H,
    row('RM-1', 'O-1', '관심 중', '나담당', '2026-12-14 10:00', '', '2027-12-14'),
    row('RM-2', 'O-2', '관심 중', '나담당', '2026-12-14 10:00', '', '2027-12-15'),
  ] }], ctx);
  assert.strictEqual(p.ok.length, 1);
  assert.match(p.errors[0].why, /1년/);
});

test('메뉴 소제목·오류 줄 안내', () => {
  const tab = fs.readFileSync(path.join(ROOT, 'js/modules/contact-tab.js'), 'utf8');
  assert.match(tab, /<div class="ct-more-h">엑셀로 TM 하기<\/div>\$\{mi\(`exportTmSheet/, '«내 기록만»과 «TM 작업 엑셀 받기» 사이 소제목');
  assert.match(fs.readFileSync(path.join(ROOT, 'styles/components.css'), 'utf8'), /\.ct-more-h\{[^}]*border-top/);
  const io = fs.readFileSync(path.join(ROOT, 'js/features/contact/tm-sheet-io.js'), 'utf8');
  assert.match(io, /오류 줄은 올라가지 않아요/);
  assert.match(io, /오류 \$\{p\.errors\.length\}줄은 올라가지 않아요/);
  assert.match(io, /maxDay: maxCallDay\(seoulDay\(\)\)/, '오늘 = 서울 날짜');
});

/* ── 명단 순서·메뉴 ── */
const many = (n, owner = '나담당', extra = () => ({})) => Array.from({ length: n }, (_, i) => ({ rid: 'CR-1', mid: `RM-${owner}-${i}`, org: `O-${owner}-${i}`,
  name: `가짜기업${String(i).padStart(3, '0')}`, repPhone: '02-000-0000', person: '', personTel: '', owner, prev: '', ...extra(i) }));

test('명단 순서 — 처음·재통화 → 부정 → 전화번호 없음 맨 아래(담당끼리)', async () => {
  const { orderTmRows } = await load();
  const rows = [
    { name: '라', owner: '가', grp: 0, noTel: 1 }, { name: '다', owner: '가', grp: 2, noTel: 0 },
    { name: '나', owner: '가', grp: 1, noTel: 0 }, { name: '가', owner: '가', grp: 0, noTel: 0 }, { name: '마', owner: '나', grp: 0, noTel: 0 },
  ];
  assert.deepStrictEqual(orderTmRows(rows).map(r => r.name), ['가', '나', '다', '라', '마']);
});

test('메뉴 — 담당자별 받기는 TM 작업 엑셀 메뉴 안(새 단추 없음)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js/modules/contact-tab.js'), 'utf8');
  assert.match(src, /TM 작업 엑셀 — 담당자별 받기/);
  assert.match(src, /exportTmSheet\('\$\{rid\}',\{owner:/);
});

/* ── 오늘 할당 170 · 홈페이지 열 (12-15 오너, 시간대는 지움) ── */
test('오늘 할당 — 담당마다 앞 170곳, 그 뒤 «오늘 할당»·«다음 날» 구분, 170 미만이면 «오늘 할당»만 끝에', async () => {
  const { quotaSlots, DAY_QUOTA, quotaLabel, NEXT_DAY_LABEL } = await load();
  assert.strictEqual(DAY_QUOTA, 170);
  assert.strictEqual(quotaLabel(), '오늘 할당(170곳)'); assert.strictEqual(NEXT_DAY_LABEL, '다음 날');
  const s = quotaSlots([...many(250, '가담당'), ...many(30, '나담당')]);
  assert.strictEqual(s.filter(x => x.today).length, 170 + 30);
  assert.deepStrictEqual(s.map((x, i) => x.quotaAfter ? i : -1).filter(i => i >= 0), [169, 279]);
  assert.deepStrictEqual(s.map((x, i) => x.nextBefore ? i : -1).filter(i => i >= 0), [170], '나담당(30곳)은 다음 날 없음');
  assert.strictEqual(quotaSlots(many(10), 4).filter(x => x.today).length, 4, '할당 곳 수는 인자로 바뀐다');
});

test('양식 — 홈페이지 열·구분 줄 두 개·요약 «오늘 할당 완료 N / 170» 수식', needLibs, async () => {
  const { buildTmWorkbook, C, COLS } = await load();
  assert.ok(!COLS.some(c => c[0] === '시간대'), '시간대 열 없음');
  assert.strictEqual(COLS[COLS.findIndex(c => c[0] === '기업명') + 2][0], '홈페이지', '기업명 → 업종 → 홈페이지');
  const rows = many(250, '가담당', i => ({ web: `www.fake${i}.test` }));
  const { wb } = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS });
  const ws = wb.getWorksheet('입력');
  assert.strictEqual(ws.getCell(1, 8).value, '홈페이지');
  assert.strictEqual(ws.getCell(2, 8).value, 'www.fake0.test');
  /* 데이터 170줄(2~171) · «오늘 할당» 172 · «다음 날» 173 · 80줄(174~253) */
  assert.match(String(ws.getCell(172, 6).value), /오늘 할당\(170곳\)/);
  assert.match(String(ws.getCell(173, 6).value), /다음 날/);
  [172, 173].forEach(y => assert.ok(!ws.getCell(y, C.rid).value && !ws.getCell(y, C.mid).value && C.rc.every(c => !ws.getCell(y, c).value)));
  assert.strictEqual(ws.getCell(174, 4).value, 171);
  assert.strictEqual(ws.getCell(253, 4).value, 250);
  const ss = wb.getWorksheet('요약');
  let top = 0; ss.eachRow((r, y) => { if(r.getCell(1).value === '오늘 할당 곳 수') top = y; });
  assert.ok(top > 0); assert.strictEqual(ss.getCell(top, 2).value, 170);
  const y = top + 2;
  assert.strictEqual(ss.getCell(y, 1).value, '가담당');
  assert.strictEqual(ss.getCell(y, 2).value.formula, "COUNTA('입력'!$B$2:$B$171)");
  assert.strictEqual(ss.getCell(y, 3).value.formula, ['O', 'P', 'Q', 'R'].map(c => `COUNTIF('입력'!$${c}$2:$${c}$171,1)`).join('+'), '오늘 몫 범위 안 결과 4열 합계');
  assert.strictEqual(ss.getCell(y, 4).value.formula, `"오늘 할당 완료 "&C${y}&" / "&$B$${top}`, '170은 칸을 따른다');
  let hourLeft = false; ss.eachRow(r => r.eachCell(c => { if(/시간차|한 시간/.test(String(c.value?.formula || c.value || ''))) hourLeft = true; }));
  assert.ok(!hourLeft, '요약에 시간대 흔적 없음');
});

test('왕복 — 구분 줄 두 개는 건너뛰고, 홈페이지 열은 읽지 않는다', needLibs, async () => {
  const { buildTmWorkbook, planUpload, C } = await load();
  const rows = many(250, '나담당', i => ({ web: '1' }));   // 홈페이지에 «1»이 있어도 결과로 읽지 않음
  const { wb, protect } = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS });
  await protect();
  const ws = wb.getWorksheet('입력');
  [171, 174].forEach(y => { ws.getCell(y, C.rc[3]).value = 1; ws.getCell(y, C.who).value = '나담당'; ws.getCell(y, C.at).value = new Date(Date.UTC(2026, 11, 15, 10, 5)); ws.getCell(y, C.note).value = '번호 확인 필요'; });
  const x = L.XLSX.read(await wb.xlsx.writeBuffer(), { type: 'buffer' });
  const aoa = L.XLSX.utils.sheet_to_json(x.Sheets['입력'], { header: 1, raw: true, defval: '' });
  const ctx = { roundId: 'CR-1', members: new Map(rows.map(r => [r.mid, { id: r.mid, org_id: r.org, round_id: 'CR-1' }])),
    results: new Map(RESULTS.map(r => [r.label, r.key])), reps: new Set(REPS), existing: [] };
  const p = planUpload([{ name: 'q.xlsx', rows: aoa }], ctx);
  assert.strictEqual(p.errors.length, 0);
  assert.strictEqual(p.rows, 250, '구분 줄은 안 셈');
  assert.deepStrictEqual(p.ok.map(o => [o.member_id, o.reaction, o.note]), [[rows[169].mid, 'noanswer', '번호 확인 필요'], [rows[170].mid, 'noanswer', '번호 확인 필요']]);
});

/* ── 결과 4열(12-15 오너: 긍정·보류·부정·부재중, 해당 열에 1). H4 = 시간대 열이 있던 중간 양식(이미 받은 파일) — 판정 시험이 곧 중간 양식 호환 시험 ── */
const H4 = ['차수 id', '명단 줄 id', '기업 id', 'No', '시간대', '기업명', '대표 전화', '담당자', '연락처', '담당 영업', '1차 기록 요약', '긍정', '보류', '부정', '부재중', '통화한 사람', '통화일시', '메모', '다음 연락일'];
const row4 = (mid, org, marks, who, at, note = '') => ['CR-1', mid, org, 1, '1시간차(10:00-11:00)', '', '', '', '', '', '', ...marks, who, at, note, ''];

test('4열 — 열 순서·매핑(긍정=관심 상, 보류=관심 중, 부정, 부재중), 숨김 A~C 그대로', async () => {
  const { COLS, C, RESULT_COLS } = await load();
  assert.deepStrictEqual(COLS.map(c => c[0]), ['차수 id', '명단 줄 id', '기업 id', 'No', '할당', '기업명', '업종', '홈페이지', '대표 전화', '담당자', '연락처', '데이터 출처', '담당 영업',
    '1차 기록 요약', '긍정', '보류', '부정', '부재중', '통화한 사람', '통화일시', '메모', '다음 연락일']);
  assert.deepStrictEqual(RESULT_COLS, [['긍정', 'positive'], ['보류', 'hold'], ['부정', 'negative'], ['부재중', 'noanswer']]);
  assert.deepStrictEqual([C.rid, C.mid, C.org], [1, 2, 3]);
  assert.deepStrictEqual(C.rc, [15, 16, 17, 18]);
});

test('4열 판정 — 정상·1이 둘 이상·빈 값·1 아닌 값·번호 확인 필요(부재중+메모)', async () => {
  const { planUpload } = await load();
  const p = planUpload([{ name: 'f.xlsx', rows: [H4,
    row4('RM-1', 'O-1', [1, '', '', ''], '나담당', '2026-12-15 10:00', '자료 요청'),
    row4('RM-2', 'O-2', ['', '', '', '1'], '나담당', '2026-12-15 10:05', '번호 확인 필요'),
    row4('RM-3', 'O-3', ['', 1, '', 1], '가담당', '2026-12-15 10:10'),
    row4('RM-1', 'O-1', ['', '', '', ''], '', ''),
    row4('RM-2', 'O-2', ['', '', 'O', ''], '나담당', '2026-12-15 10:20'),
    row4('RM-3', 'O-3', [2, '', '', ''], '가담당', '2026-12-15 10:30'),
    row4('RM-3', 'O-3', ['', '', 1, ''], '가담당', '2026-12-15 10:40'),
    ['', '', '', '', '점심(12:00-13:20)', '— 점심 휴식 —', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ] }], ctxOf());
  assert.deepStrictEqual(p.ok.map(x => [x.member_id, x.reaction, x.note]), [['RM-1', 'positive', '자료 요청'], ['RM-2', 'noanswer', '번호 확인 필요'], ['RM-3', 'negative', '']]);
  assert.deepStrictEqual(p.errors.map(e => [e.row, e.why]), [[4, '결과 열에 1이 둘 이상'], [6, '결과 열에 1이 아닌 값'], [7, '결과 열에 1이 아닌 값']]);
  assert.deepStrictEqual(p.skipped.map(x => [x.row, x.why]), [[5, '결과 빔']]);
  assert.strictEqual(p.rows, 7, '구분줄은 안 셈');
});

test('옛 양식(결과 칸 하나) 파일도 그대로 올라간다', async () => {
  const { planUpload } = await load();
  const p = planUpload([{ name: 'old.xlsx', rows: [H, row('RM-1', 'O-1', '관심 중', '나담당', '2026-12-15 10:00'), row('RM-2', 'O-2', '부재중', '나담당', '2026-12-15 10:05', '번호 확인 필요')] }], ctxOf());
  assert.deepStrictEqual(p.ok.map(x => x.reaction), ['hold', 'noanswer']);
  assert.strictEqual(p.errors.length, 0);
  /* 결과 칸도 결과 열도 없는 파일은 오류 */
  const bad = planUpload([{ name: 'x.xlsx', rows: [H4.filter(h => h !== '부재중'), []] }], ctxOf());
  assert.strictEqual(bad.errors.length, 1);
});

test('4열 왕복 — 만들고 1 넣고 다시 읽어 판정(숫자 1)', needLibs, async () => {
  const { buildTmWorkbook, planUpload, C } = await load();
  const { wb, protect } = buildTmWorkbook(L.ExcelJS, { rows: ROWS, results: RESULTS, reps: REPS });
  await protect();
  const ws = wb.getWorksheet('입력');
  ws.getCell(2, C.rc[1]).value = 1; ws.getCell(2, C.who).value = '나담당'; ws.getCell(2, C.at).value = new Date(Date.UTC(2026, 11, 15, 10, 30));
  ws.getCell(3, C.rc[3]).value = 1; ws.getCell(3, C.who).value = '나담당'; ws.getCell(3, C.at).value = new Date(Date.UTC(2026, 11, 15, 10, 40)); ws.getCell(3, C.note).value = '번호 확인 필요';
  const x = L.XLSX.read(await wb.xlsx.writeBuffer(), { type: 'buffer' });
  const aoa = L.XLSX.utils.sheet_to_json(x.Sheets['입력'], { header: 1, raw: true, defval: '' });
  const p = planUpload([{ name: 'w.xlsx', rows: aoa }], ctxOf());
  assert.deepStrictEqual(p.ok.map(o => o.reaction), ['hold', 'noanswer']);
  assert.strictEqual(p.skipped.length, 1);
});

test('담당 줄이 떨어져 들어와도 담당끼리 모아 170 구분(리뷰 🟡①)·안내문 «비우거나 1만»(🟡②)', needLibs, async () => {
  const { buildTmWorkbook, C, RESULT_RULE } = await load();
  assert.match(RESULT_RULE, /결과 칸은 비우거나 1만 입력/);
  const a = many(200, '가담당'), b = many(5, '나담당');
  const rows = [...a.slice(0, 100), ...b, ...a.slice(100)];   // 가담당 사이에 나담당이 끼어 있음
  const { wb } = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS });
  const ws = wb.getWorksheet('입력');
  assert.strictEqual(ws.getCell(171, C.mid).value, a[169].mid, '가담당 170번째');
  assert.match(String(ws.getCell(172, 6).value), /오늘 할당\(170곳\)/);
  assert.match(String(ws.getCell(173, 6).value), /다음 날/);
  assert.strictEqual(ws.getCell(174, C.mid).value, a[170].mid);
  assert.strictEqual(ws.getCell(204, C.mid).value, b[0].mid, '나담당은 가담당 뒤에 모임');
});

/* ── 필터(12-15 오너 «OneDrive에서 필터가 안 먹힘») — 머리글 한 줄(D1:S1)에만 걸려 보호 시트에서 범위를 못 넓혔다 ── */
test('필터 — 머리글~마지막 줄 전체 열(A부터), 할당·업종·출처 칸, 구분 줄은 «구분», 보호 아래 거르기 허용', needLibs, async () => {
  const { buildTmWorkbook, C, COLS, planUpload } = await load();
  const rows = many(200, '가담당', i => ({ sector: i % 2 ? '바이오' : '', source: 'new DB' }));
  const { wb, protect, lastRow } = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS });
  await protect();
  const ws = wb.getWorksheet('입력');
  const col = (h) => COLS.findIndex(c => c[0] === h) + 1;
  assert.strictEqual(lastRow, 203, '200줄 + 구분 줄 둘 + 머리글');
  const buf = await wb.xlsx.writeBuffer();
  const sheet = L.XLSX.read(buf, { type: 'buffer' }).Sheets['입력'];
  assert.strictEqual(sheet['!autofilter']?.ref, 'A1:V203', '머리글~마지막 줄, 숨김 A~C부터 마지막 열까지');
  assert.ok(!ws.sheetProtection?.sheet, '«입력» 보호 없음 — 웹 Excel 거르기');
  assert.strictEqual(ws.getCell(2, col('할당')).value, '오늘');
  assert.strictEqual(ws.getCell(172, col('할당')).value, '구분');
  assert.strictEqual(ws.getCell(173, col('할당')).value, '구분');
  assert.strictEqual(ws.getCell(174, col('할당')).value, '다음 날');
  assert.strictEqual(ws.getCell(3, col('업종')).value, '바이오');
  assert.strictEqual(ws.getCell(2, col('업종')).value, null, '업종 없으면 빈칸');
  assert.strictEqual(ws.getCell(2, col('데이터 출처')).value, 'new DB');
  [172, 173].forEach(y => assert.ok(!ws.getCell(y, C.owner).value, '구분 줄에는 담당이 없다(요약 대상 수에 안 섞임)'));
  /* 구분 줄에 «구분» 값이 있어도 올리기는 건너뛴다 */
  const aoa = L.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
  const ctx = { roundId: 'CR-1', members: new Map(rows.map(r => [r.mid, { id: r.mid, org_id: r.org, round_id: 'CR-1' }])), results: new Map(), reps: new Set(REPS), existing: [] };
  const p = planUpload([{ name: 'f.xlsx', rows: aoa }], ctx);
  assert.deepStrictEqual([p.errors.length, p.rows, p.skipped.length], [0, 200, 200], '구분 줄 둘은 안 셈 — 기업 줄 200만(결과 빔)');
});

/* ── 열 배치(12-16 오너): 업종은 기업명 옆, 데이터 출처는 연락처 옆, 비고 없음. 비고·함께 줄 id가 끝에 붙은 12-16 배포 파일도 올라간다 ── */
test('열 배치 — 기업명→업종→홈페이지, 연락처→데이터 출처, 비고 없음 · 결과 4열·메모·숨김 A~C 그대로', needLibs, async () => {
  const { buildTmWorkbook, COLS, C } = await load();
  const H = COLS.map(c => c[0]);
  assert.strictEqual(H[H.indexOf('기업명') + 1], '업종');
  assert.strictEqual(H[H.indexOf('업종') + 1], '홈페이지');
  assert.strictEqual(H[H.indexOf('연락처') + 1], '데이터 출처');
  assert.ok(!H.includes('비고') && !H.includes('출처'), '비고·옛 이름 «출처» 없음');
  assert.deepStrictEqual([C.rid, C.mid, C.org], [1, 2, 3]);
  assert.deepStrictEqual(C.rc.map(c => H[c - 1]), ['긍정', '보류', '부정', '부재중']);
  assert.strictEqual(H[C.note - 1], '메모');
  const { wb } = buildTmWorkbook(L.ExcelJS, { rows: ROWS, results: RESULTS, reps: REPS });
  const ws = wb.getWorksheet('입력');
  assert.deepStrictEqual(H.map((h, i) => ws.getCell(1, i + 1).value), H, '머리글 = COLS 순서');
  assert.deepStrictEqual([1, 2, 3].map(c => ws.getColumn(c).hidden), [true, true, true]);
});

test('12-16 배포 파일(끝에 업종·데이터 출처·비고·함께 줄 id) — 비고는 메모로 안 읽힌다', async () => {
  const { planUpload } = await load();
  const H = ['차수 id', '명단 줄 id', '기업 id', 'No', '기업명', '홈페이지', '대표 전화', '담당자', '연락처', '담당 영업', '1차 기록 요약', '긍정', '보류', '부정', '부재중',
    '통화한 사람', '통화일시', '메모', '다음 연락일', '업종', '데이터 출처', '비고', '함께 줄 id'];
  const r = (mid, org, note, bigo) => ['CR-1', mid, org, 1, '', '', '', '', '', '', '', 1, '', '', '', '가담당', '2026-12-15 10:00', note, '', '바이오', 'new DB', bigo, ''];
  const ctx = { roundId: 'CR-1', members: new Map([['RM-1', { id: 'RM-1', org_id: 'O-1', round_id: 'CR-1' }], ['RM-2', { id: 'RM-2', org_id: 'O-2', round_id: 'CR-1' }]]),
    results: new Map(), reps: new Set(REPS), existing: [], maxDay: '2026-12-31' };
  const p = planUpload([{ name: 'd.xlsx', rows: [H, r('RM-1', 'O-1', '자료 요청', '이병연 몫'), r('RM-2', 'O-2', '', '○○에서 재배정')] }], ctx);
  assert.strictEqual(p.errors.length, 0);
  assert.deepStrictEqual(p.ok.map(o => [o.member_id, o.reaction, o.note]), [['RM-1', 'positive', '자료 요청'], ['RM-2', 'positive', '']]);
});

/* ── 대신 거는 사람 파일(12-16 결정 ②): 담당 영업 = 원래 담당, 통화한 사람 = 거는 사람, 요약 안내 ── */
test('callerDefault — 통화한 사람 미리 채움·요약 안내, 빼면 지금 그대로, 바꾸지 않고 올리면 막힘', needLibs, async () => {
  const { buildTmWorkbook, planUpload, C, CALLER_SWAP_RULE } = await load();
  assert.strictEqual(CALLER_SWAP_RULE, '올릴 때 통화한 사람을 담당 영업 칸의 이름으로 바꾸기');
  const rows = many(172, '가담당');
  const { wb } = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS, callerDefault: '대신이' });
  const ws = wb.getWorksheet('입력'), ss = wb.getWorksheet('요약');
  assert.strictEqual(ws.getCell(2, C.owner).value, '가담당', '담당 영업 = 원래 담당');
  assert.strictEqual(ws.getCell(2, C.who).value, '대신이', '통화한 사람 = 거는 사람');
  [172, 173].forEach(y => assert.ok(!ws.getCell(y, C.who).value, '구분 줄은 비움'));
  assert.strictEqual(ws.getCell(174, C.who).value, '대신이');
  assert.strictEqual(ss.getCell(1, 4).value, `※ ${CALLER_SWAP_RULE}`);
  let bigo = false; ss.eachRow(r => r.eachCell(c => { if(/비고/.test(String(c.value?.formula || c.value || ''))) bigo = true; }));
  assert.ok(!bigo, '요약에 비고 언급 없음');
  /* 기본(옵션 없음) — 통화한 사람 빈칸, 안내 없음 */
  const d = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS });
  assert.ok(!d.wb.getWorksheet('입력').getCell(2, C.who).value);
  assert.ok(!d.wb.getWorksheet('요약').getCell(1, 4).value);
  /* 올리기 — 그대로 올리면 «영업담당 목록에 없음», 담당 영업 이름으로 바꾸면 통과 */
  ws.getCell(2, C.rc[0]).value = 1; ws.getCell(2, C.at).value = new Date(Date.UTC(2026, 11, 15, 10, 0));
  ws.getCell(3, C.rc[1]).value = 1; ws.getCell(3, C.at).value = new Date(Date.UTC(2026, 11, 15, 10, 5)); ws.getCell(3, C.who).value = '가담당';
  const aoa = L.XLSX.utils.sheet_to_json(L.XLSX.read(await wb.xlsx.writeBuffer(), { type: 'buffer' }).Sheets['입력'], { header: 1, raw: true, defval: '' });
  const ctx = { roundId: 'CR-1', members: new Map(rows.map(r => [r.mid, { id: r.mid, org_id: r.org, round_id: 'CR-1' }])), results: new Map(), reps: new Set(REPS), existing: [], maxDay: '2026-12-31' };
  const p = planUpload([{ name: 'r.xlsx', rows: aoa }], ctx);
  assert.deepStrictEqual(p.errors.map(e => [e.row, e.why]), [[2, '통화한 사람이 영업담당 목록에 없음']]);
  assert.deepStrictEqual(p.ok.map(o => [o.row, o.by_name]), [[3, '가담당']]);
});

/* ── 12-16 오너 «OneDrive 웹에서 필터·행 삭제가 안 됨» — «입력» 보호를 뺀다(data/tm-excel/report-onedrive.md) ── */
const fill = (ws, C, y, k, who, h) => { ws.getCell(y, C.rc[k]).value = 1; ws.getCell(y, C.who).value = who; ws.getCell(y, C.at).value = new Date(Date.UTC(2026, 11, 16, h, 0)); };
const readBack = async (wb) => L.XLSX.utils.sheet_to_json(L.XLSX.read(await wb.xlsx.writeBuffer(), { type: 'buffer' }).Sheets['입력'], { header: 1, raw: true, defval: '' });
const ctxMany = (rows) => ({ roundId: 'CR-1', members: new Map(rows.map(r => [r.mid, { id: r.mid, org_id: r.org, round_id: 'CR-1' }])), results: new Map(), reps: new Set(REPS), existing: [] });

test('보호 — «입력» xml에 sheetProtection 없음, 필터 A1:V·숨김 A~C 그대로, «요약»·«목록»도 보호 없음', needLibs, async () => {
  const { buildTmWorkbook } = await load();
  const { wb, protect } = buildTmWorkbook(L.ExcelJS, { rows: many(5, '가담당'), results: RESULTS, reps: REPS });
  await protect();
  const book = L.XLSX.read(await wb.xlsx.writeBuffer(), { type: 'buffer', cellStyles: true });
  assert.ok(!book.Sheets['입력']['!protect'], '«입력» 보호 없음');
  assert.ok(!book.Sheets['요약']['!protect'] && !book.Sheets['목록']['!protect'], '«요약»·«목록»도 보호 없음');
  assert.match(book.Sheets['입력']['!autofilter'].ref, /^A1:V\d+$/);
  assert.deepStrictEqual(book.Sheets['입력']['!cols'].slice(0, 3).map(c => !!c.hidden), [true, true, true], '숨김 A~C 그대로');
});

test('행 삭제 — 기업 줄 몇 개·구분 줄 하나를 지운 파일도 미리보기 정상', needLibs, async () => {
  const { buildTmWorkbook, planUpload, C } = await load();
  const rows = many(175, '가담당');
  const { wb, protect } = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS });
  await protect();
  const ws = wb.getWorksheet('입력');
  fill(ws, C, 2, 0, '가담당', 9); fill(ws, C, 10, 3, '가담당', 10); fill(ws, C, 175, 1, '가담당', 11);   // 172·173 = 구분 줄, 175 = 다음 날 둘째 기업
  ws.getCell(10, C.note).value = '번호 확인 필요';
  ws.spliceRows(172, 1);   // 구분 줄 «오늘 할당 끝» 지움
  ws.spliceRows(20, 3);    // 기업 줄 셋 지움
  ws.spliceRows(5, 1);
  const p = planUpload([{ name: 'del.xlsx', rows: await readBack(wb) }], ctxMany(rows));
  assert.strictEqual(p.errors.length, 0, JSON.stringify(p.errors));
  assert.deepStrictEqual(p.ok.map(x => [x.member_id, x.reaction, x.note]), [['RM-가담당-0', 'positive', ''], ['RM-가담당-8', 'noanswer', '번호 확인 필요'], ['RM-가담당-171', 'hold', '']]);
  assert.strictEqual(p.rows, 171, '175곳 − 지운 4곳, 남은 구분 줄은 안 셈');
});

test('열쇠 고침 — 보호가 없어 A~C를 고쳐도 올리기 판정이 막는다(판정 로직 그대로)', needLibs, async () => {
  const { buildTmWorkbook, planUpload, C } = await load();
  const rows = many(6, '가담당');
  const { wb, protect } = buildTmWorkbook(L.ExcelJS, { rows, results: RESULTS, reps: REPS });
  await protect();
  const ws = wb.getWorksheet('입력');
  for(let y = 2; y <= 7; y++) fill(ws, C, y, 0, '가담당', 8 + y);
  ws.getCell(2, C.mid).value = 'RM-999';   // 없는 줄
  ws.getCell(3, C.mid).value = 'RM-가담당-4';     // 다른 기업 줄 id만 — 기업 id와 안 맞음
  ws.getCell(4, C.org).value = 'O-9';      // 기업 id만
  ws.getCell(5, C.rid).value = 'CR-2';     // 차수
  ws.getCell(6, C.mid).value = null; ws.getCell(6, C.org).value = null;   // 지움
  const p = planUpload([{ name: 'key.xlsx', rows: await readBack(wb) }], ctxMany(rows));
  assert.deepStrictEqual(p.errors.map(e => [e.row, e.why]), [[2, '지금 명단에 없는 줄'], [3, '기업 id가 명단과 다름'], [4, '기업 id가 명단과 다름'], [5, '다른 차수의 줄'], [6, '지금 명단에 없는 줄']]);
  assert.deepStrictEqual(p.ok.map(x => x.member_id), ['RM-가담당-5'], '고치지 않은 줄만 올라감');
});

/* «1차 기록 요약»(prevSummaryText, 12-16 오너 — 결과취합과 같은 규칙). 이름·메일·제목은 가짜다 */
test('1차 기록 요약 — 보냄·반송은 제목 빼고, 건 사람은 메일 대신 이름, 통화 메모는 그대로', async () => {
  const { prevSummaryText, callerName } = await load();
  const labelOf = (k) => SCREEN[k] || k;
  const callerOf = (a) => a.by_name || a.by_email || '(이름 없음)';
  const atts = [
    { at: '2026-12-11 09:00', reaction: 'bounce', by_name: '반송 자동 확인', note: '반송 — x@ex.com 주소를 찾을 수 없음 (보낸 메일: [가짜행사] 참가 안내 [첨부] 안내.pdf)' },
    { at: '2026-12-10 15:00', reaction: 'sent', by_email: 'kim.staff@ex.co.kr', note: '[가짜행사] 참가 안내 [첨부] 안내.pdf' },
    { at: '2026-12-09 10:30', reaction: 'hold', by_name: '가담당', note: '  담당자 부재 [내부] — 다음 주 다시  ' },
  ];
  const s = prevSummaryText(atts, { labelOf, callerOf, nameByEmail: new Map([['kim.staff@ex.co.kr', '김직원']]) });
  assert.strictEqual(s, ['12/11 반송(반송 자동 확인)', '12/10 보냄(김직원)', '12/09 관심 중(가담당) 담당자 부재 [내부] — 다음 주 다시'].join('\n'));
  assert.ok(!/참가 안내|첨부|@/.test(s), '메일 제목·첨부·주소가 남지 않는다');
  assert.ok(!/CRM에 있음|▶|다시 걸 차례/.test(s), '머리말 문구를 붙이지 않는다');
  assert.strictEqual(callerName('lee@ex.com'), '(이름 없음)');
  assert.strictEqual(callerName('나담당'), '나담당');
});

test('1차 기록 요약 — 최근 3건 + «… 외 N건», 기록 없으면 빈칸, 회신 메모는 그대로', async () => {
  const { prevSummaryText } = await load();
  const callerOf = (a) => a.by_name;
  const nameByEmail = new Map([['park@ex.com', '박담당']]);
  const atts = [1, 2, 3, 4, 5].map(i => ({ at: `2026-12-0${i} 10:00`, reaction: i === 1 ? 'reply' : 'noanswer', by_name: 'park@ex.com', note: i === 1 ? '자료 받음' : '' }));
  const s = prevSummaryText(atts, { labelOf: (k) => SCREEN[k], callerOf, nameByEmail });
  assert.strictEqual(s, ['12/01 회신(박담당) 자료 받음', '12/02 부재중(박담당)', '12/03 부재중(박담당)', '… 외 2건'].join('\n'));
  assert.strictEqual(prevSummaryText([], { callerOf }), '');
  assert.ok(!/\[[^\]]*\]/.test(s), '[..] 태그를 붙이지 않는다');
});

test('1차 기록 요약 — 화면(tm-sheet-io.js)은 규칙을 다시 쓰지 않고 prevSummaryText를 부른다', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js/features/contact/tm-sheet-io.js'), 'utf8');
  assert.ok(/prevSummaryText\(prev,/.test(src));
  assert.ok(/nameByEmail:\s*callerNames\(\)/.test(src), 'callerOf가 쓰는 메일 → 이름 표를 그대로 넘긴다');
  const rounds = fs.readFileSync(path.join(ROOT, 'js/domain/rounds.js'), 'utf8');
  assert.ok(/CS\.callerOf\(a, callerNames\(\), repLabel\)/.test(rounds), 'callerOf와 같은 표');
  assert.ok(!/CRM에 있음|▶ 다시 걸 차례/.test(src));
});

test('1차 기록 요약 — 건 사람이 «(이름 없음)»이면 괄호 한 겹(보냄·반송·통화·부재중), @가 섞인 이름은 자르지 않음', async () => {
  const { prevSummaryText, callerName } = await load();
  const callerOf = () => '(이름 없음)';
  const atts = ['sent', 'bounce', 'hold', 'noanswer'].map((r, i) => ({ at: `2026-12-0${9 - i} 10:00`, reaction: r, note: r === 'hold' ? '메모' : '' }));
  const s = prevSummaryText(atts, { labelOf: (k) => SCREEN[k], callerOf, max: 4 });
  assert.strictEqual(s, ['12/09 보냄(이름 없음)', '12/08 반송(이름 없음)', '12/07 관심 중(이름 없음) 메모', '12/06 부재중(이름 없음)'].join('\n'));
  assert.ok(!s.includes('(('), '괄호가 두 겹이 아니다');
  assert.strictEqual(callerName('가담당@본사 팀'), '가담당@본사 팀', '메일 주소 꼴이 아니면 그대로');
  assert.strictEqual(callerName('A@B'), 'A@B', '점 없는 도메인은 메일로 보지 않음');
  assert.strictEqual(callerName(' lee.k@ex.co.kr '), '(이름 없음)', '표 없이 메일 주소면 이름 없음 — 아이디를 남기지 않는다');
});

test('1차 기록 요약 — 건 사람이 메일 주소면 정본 메일→이름 표의 이름, 표에 없으면 «(이름 없음)»', async () => {
  const { prevSummaryText, callerName } = await load();
  const nameByEmail = new Map([['kim.a@ex.com', '김담당']]);   // contact-stats callerNameIndex 꼴(열쇠 = 소문자 메일)
  assert.strictEqual(callerName('Kim.A@Ex.com', nameByEmail), '김담당', '대소문자 무시');
  assert.strictEqual(callerName('nobody@ex.com', nameByEmail), '(이름 없음)', '표에 없는 메일');
  assert.strictEqual(callerName('이담당', nameByEmail), '이담당', '이름은 그대로');
  /* callerOf를 안 넘기면 정본 callerOf(contact-stats)가 by_name → by_email(표) 순으로 찾는다 */
  const atts = [
    { at: '2026-12-11 09:00', reaction: 'sent', by_name: '', by_email: 'kim.a@ex.com', note: '가짜 제목 [첨부] x.pdf' },
    { at: '2026-12-10 09:00', reaction: 'bounce', by_name: '', by_email: 'nobody@ex.com', note: '반송 — a@b.c' },
    { at: '2026-12-09 09:00', reaction: 'hold', by_name: 'kim.a@ex.com', note: '통화 메모 그대로' },
  ];
  const s = prevSummaryText(atts, { labelOf: (k) => SCREEN[k], nameByEmail });
  assert.strictEqual(s, ['12/11 보냄(김담당)', '12/10 반송(이름 없음)', '12/09 관심 중(김담당) 통화 메모 그대로'].join('\n'));
  assert.ok(!/@/.test(s), '메일 주소·아이디가 남지 않는다');
  /* 화면처럼 callerOf가 표를 이미 거쳐 못 찾은 메일을 돌려줘도 «(이름 없음)» */
  const s2 = prevSummaryText([atts[1]], { labelOf: (k) => SCREEN[k], callerOf: (a) => a.by_email });
  assert.strictEqual(s2, '12/10 반송(이름 없음)');
  /* by_name 칸에 메일이 적힌 기록 — 화면 callerOf는 by_name을 그대로 돌려주지만, 같은 표를 넘기면 이름이 나온다 */
  const s3 = prevSummaryText([atts[2]], { labelOf: (k) => SCREEN[k], callerOf: (a) => a.by_name || a.by_email, nameByEmail });
  assert.strictEqual(s3, '12/09 관심 중(김담당) 통화 메모 그대로');
});
