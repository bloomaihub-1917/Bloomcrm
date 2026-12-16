/* 차수 메모에 «[현황 제외]»를 적은 차수는 현황·보고에서 뺀다 — node --test backend-node/test/round-status.test.js (오너 12-16 확정)
   판정은 js/domain/round-status.js 한 곳. 종료/열림(status)과는 상관없다.
   현황표·현황 엑셀·컨택 보고는 차수를 모을 때 statusRounds만 쓴다 —
   화면 모듈은 CDN을 읽어 node에서 못 부르므로 이어 붙인 곳은 파일 글자로 본다. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');
const F = () => import(pathToFileURL(path.join(ROOT, 'js/domain/round-status.js')).href);
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const R = [
  { id: 'A', event_id: 'EVK', status: 'open', note: '' },
  { id: 'B', event_id: 'EVK', status: 'closed', note: '위촉식 확인용 [현황 제외]' },   // 종료 + 표식 → 빠짐
  { id: 'C', event_id: 'EVK', status: 'closed', note: '지난 안내' },                   // 종료지만 표식 없음 → 남음
  { id: 'D', event_id: 'KIC', status: 'open', note: '[현황제외] 시험' },               // 열림 + 표식(띄어쓰기 없이) → 빠짐
  { id: 'E', event_id: 'KIC', status: '끝남' },                                        // 옛 종료 값, 메모 없음 → 남음
  { id: 'F', event_id: 'KIC', status: 'open', note: '현황 제외' },                     // 대괄호 없음 → 표식 아님
];

test('현황 제외 판정 — 메모의 «[현황 제외]»만 본다(종료/열림과 상관없음)', async () => {
  const { isStatusExcluded, STATUS_EXCLUDE_MARK } = await F();
  assert.deepStrictEqual(R.map(isStatusExcluded), [false, true, false, true, false, false]);
  assert.strictEqual(isStatusExcluded(null), false);
  assert.strictEqual(isStatusExcluded({ note: STATUS_EXCLUDE_MARK }), true, '도움말에 보이는 표식 그대로 적으면 빠진다');
});

test('현황 차수 — 행사를 주면 그 행사 것만, 안 주면 모든 행사. 빠진 차수 목록은 그 나머지', async () => {
  const { statusRounds, excludedRounds } = await F();
  assert.deepStrictEqual(statusRounds(R, 'EVK').map(r => r.id), ['A', 'C']);
  assert.deepStrictEqual(statusRounds(R, 'KIC').map(r => r.id), ['E', 'F']);
  assert.deepStrictEqual(statusRounds(R).map(r => r.id), ['A', 'C', 'E', 'F']);
  assert.deepStrictEqual(excludedRounds(R, 'EVK').map(r => r.id), ['B']);
  assert.deepStrictEqual(excludedRounds(R).map(r => r.id), ['B', 'D']);
  assert.strictEqual(R.length, 6, '원본 목록은 그대로(지우지 않는다)');
});

test('이중 판정 없음 — 화면은 CONTACT_ROUNDS를 직접 거르지 않고, 메모 글자·차수 id를 보지 않는다', () => {
  for (const f of ['js/modules/contact-grid.js', 'js/modules/contact-report.js']) {
    const s = src(f);
    assert.ok(s.includes("from '../domain/round-status.js'"), `${f} — 정본을 읽는다`);
    assert.ok(!/CONTACT_ROUNDS\.(filter|find|some|forEach|map)\(/.test(s), `${f} — CONTACT_ROUNDS를 따로 거르는 줄이 없다`);
  }
  for (const f of ['js/modules/contact-grid.js', 'js/modules/contact-report.js', 'js/modules/contact-tab.js']) {
    const s = src(f);
    assert.ok(!/\.note\b[^;\n]{0,80}현황\s*\\?s?\*?\s*제외/.test(s), `${f} — 메모에서 표식을 직접 찾지 않는다`);
    assert.ok(!/\/\\\[현황/.test(s), `${f} — 표식 정규식을 따로 두지 않는다`);
    assert.ok(!/CR-\d{6,}/.test(s), `${f} — 차수 id를 코드에 넣지 않는다`);
  }
  assert.ok(!src('js/domain/round-status.js').match(/CR-\d{6,}/), '정본에도 차수 id가 없다');
  assert.ok(!src('js/domain/rounds.js').includes('round-status'), 'rounds.js의 열린 차수(isOpen)는 master 그대로 — 현황 제외와 별개');
});

test('보고 — 현황 제외 차수를 고르면 숫자 대신 안내, 복사도 막는다. 주간·기업별은 빠진 차수 한 줄', () => {
  const s = src('js/modules/contact-report.js');
  assert.ok(/if\(isStatusExcluded\(r\)\)\{[\s\S]{0,400}현황·보고에서 빼 둔 차수예요/.test(s));
  assert.ok(s.includes('if(!r || isStatusExcluded(r)) return;'), '복사도 막는다');
  assert.ok(/excludedRounds\(CONTACT_ROUNDS, exScope\)/.test(s) && s.includes('현황 제외 차수 ${exList.length}개'), '주간·기업별 안내 줄');
  assert.ok(/repKind === 'weekly'[^\n]*repKind === 'company'[^\n]*: null/.test(s), '일일보고에는 안내 줄이 없다(일일은 차수 하나)');
});

test('현황표에는 안내 줄을 두지 않는다(오너 12-16 — 보고에만)', () => {
  const s = src('js/modules/contact-grid.js');
  assert.ok(!s.includes('excludedRounds'), '현황표는 빠진 차수 목록을 쓰지 않는다');
});

test('차수 편집 — 메모 칸 아래 표식 도움말', () => {
  const s = src('js/modules/contact-tab.js');
  assert.ok(/fld\('re-note'[^\n]*\n[^\n]*STATUS_EXCLUDE_MARK[^\n]*를 적으면 현황·보고에서 빠져요/.test(s));
});
