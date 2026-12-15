/* 현황표 담당자 필터 — node --test backend-node/test/grid-filter.test.js (12-15 오너 «담당자별 필터가 잘 안 된다»)
   화면 모듈은 CDN을 읽어 node에서 못 부르므로 상태 규칙은 domain/grid-filter.js로, 이어 붙인 곳은 파일 글자로 본다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');
const F = () => import(pathToFileURL(path.join(ROOT, 'js/domain/grid-filter.js')).href);
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const OWN = ['가담당', '나담당'];

test('행사를 바꾸면 — 그 행사에 없는 담당자는 «전체»로, 누른 숫자도 푼다', async () => {
  const { emptyFilter, withOwner, withPick, syncFilter } = await F();
  let f = syncFilter(emptyFilter(), 'E1', OWN);
  f = withPick(withOwner(f, '나담당'), '부정', '나담당', 'R1');
  assert.strictEqual(syncFilter(f, 'E1', OWN), f, '같은 행사면 그대로');
  const g = syncFilter(f, 'E2', ['다담당']);
  assert.strictEqual(g.owner, ''); assert.strictEqual(g.pick.b, ''); assert.strictEqual(g.pick.part, '');
  assert.strictEqual(syncFilter(f, 'E2', ['나담당']).owner, '나담당', '그 행사에도 있는 담당자면 남긴다');
  assert.strictEqual(syncFilter(f, 'E2', ['나담당']).pick.part, '', '앞 행사 차수로는 거르지 않는다');
});

test('숫자를 눌러도 담당자 고르기는 그대로, 풀면 처음으로, 다시 눌러도 같은 조건', async () => {
  const { emptyFilter, withPick } = await F();
  const f = withPick(emptyFilter(), '부정', '가담당', 'R1');
  assert.strictEqual(f.owner, '');
  assert.deepStrictEqual(withPick(f, ''), emptyFilter());
  assert.deepStrictEqual(withPick(f, '부정', '가담당', 'R1'), f, '목록에서 돌아와 같은 숫자를 다시 눌러도 그 목록이 열린다');
  assert.deepStrictEqual(withPick(f, 'w:tm', '나담당', '', '2026-12-14').pick, { b: 'w:tm', owner: '나담당', part: '', week: '2026-12-14' });
});

test('담당자를 바꾸면 앞사람에게 걸어 둔 숫자 조건이 남지 않는다', async () => {
  const { emptyFilter, withOwner, withPick } = await F();
  assert.deepStrictEqual(withOwner(withPick(emptyFilter(), '부정', '가담당', 'R1'), '나담당').pick, { b: '', owner: '', part: '', week: '' });
});

test('이름 단추 — 맨 앞 «전체», 켜진 것은 하나뿐', async () => {
  const { emptyFilter, ownerChoices, withOwner } = await F();
  assert.deepStrictEqual(ownerChoices(emptyFilter(), OWN).map(o => [o.v, o.label, o.on]), [['', '전체', true], ['가담당', '가담당', false], ['나담당', '나담당', false]]);
  const f = withOwner(emptyFilter(), '나담당');
  assert.deepStrictEqual(ownerChoices(f, OWN).filter(o => o.on).map(o => o.v), ['나담당']);
  assert.deepStrictEqual(ownerChoices(withOwner(f, ''), OWN).filter(o => o.on).map(o => o.label), ['전체'], '«전체»를 누르면 풀린다');
});

test('담당자 칸은 화면에 하나 — 네 탭과 엑셀 둘이 같은 값', () => {
  const g = src('js/modules/contact-grid.js'), h = src('index.html');
  assert.ok(!h.includes('crm-xl-owner') && !g.includes('crm-xl-owner'), '엑셀 전용 담당자 칸 없음');
  assert.strictEqual(g.match(/id="grid-owner"/g).length, 1);
  assert.ok(!/<select id="grid-owner"|담당자 전체</.test(g), '고르는 칸(select)은 없앴다 — 이름 단추 줄만');
  assert.match(g, /onclick="setGridStaff\(/, '단추가 같은 상태를 바꾼다');
  assert.ok(g.indexOf('class="tbar cg-tabs"') < g.indexOf('${ownerBar(owners)}') && g.indexOf('${ownerBar(owners)}') < g.indexOf('<div class="cg-body"'), '탭 아래·본문 위');
  assert.match(g, /opts\.owner \?\? gF\.owner/, '엑셀로 내려받기');
  assert.match(g, /gF\.owner \? onlyOwner\(full, gF\.owner\) : full/, '파트별');
});

test('탭 — 오늘 TM 반응별 네 칸과 1차 참고를 남기고, 목록은 정본 함수로 고른다', () => {
  const g = src('js/modules/contact-grid.js');
  ['d관심 상', 'd관심 중·하', 'd부정', 'd미연결', 'prevTm', 'tmT', 'dmT'].forEach(k => assert.ok(g.includes(`['${k}',`), k));
  assert.match(g, /statOf\(x\.cs\.map\(y => y\.c\)\)\[k\]/, '기업 수 = orgStats');
  assert.match(g, /caller: \(a\) => orgOf\.get\(a\.member_id\)/, '건수 = callerCounts');
  assert.ok(!/contactShowMore|더보기/.test(g), 'PC에서 접지 않는다');
});
