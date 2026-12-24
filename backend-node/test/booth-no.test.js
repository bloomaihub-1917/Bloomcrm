/* 부스 번호 읽기(js/domain/booth-no.js) — node --test backend-node/test/booth-no.test.js
   배치도(exh-floor-plan.js)가 칸을 칠할 때 쓰는 boothHasCell·boothCellNos, 부스 수·정렬이 쓰는 parseBooth */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/booth-no.js')).href);
let M;
test.before(async () => { M = await load(); });

const covers = (no, cells) => cells.filter(c => M.boothHasCell(no, c));
const HALL = ['358', '359', '360', '361', '362', '414', '415', '416', '417', '418', '421', '422', '423', '39', '40'];

test('쉼표로 떨어진 번호 — 각 칸 모두', () => {
  assert.deepEqual(covers('359, 361', HALL), ['359', '361']);
  assert.deepEqual(covers('359,361', HALL), ['359', '361']);
  assert.deepEqual(covers(' 359 ,  361 ', HALL), ['359', '361']);
  assert.deepEqual(covers('359 361', HALL), ['359', '361']);
  assert.deepEqual(covers('359，361', HALL), ['359', '361']);
});

test('쉼표·범위·단일이 섞여도', () => {
  assert.deepEqual(covers('359, 415-416', HALL), ['359', '415', '416']);
  assert.deepEqual(covers('415 - 416, 359', HALL), ['359', '415', '416']);
  assert.deepEqual(covers('39-1, 359', HALL), ['359', '39']);
});

test('기존 번호는 전과 같다', () => {
  assert.deepEqual(covers('417-422', HALL), ['417', '418', '421', '422']);
  assert.deepEqual(covers('359', HALL), ['359']);
  assert.deepEqual(covers('39-1', HALL), ['39']);      // 분할 번호는 앞 번호 칸
  assert.deepEqual(covers('', HALL), []);
  assert.equal(M.boothHasCell('A12', 'A12'), true);
  assert.equal(M.boothHasCell('A12', '12'), false);       // 글자 섞인 번호는 같은 글자일 때만
  assert.equal(M.boothHasCell('A 12', '12'), false);
  assert.deepEqual(M.boothCellNos('322-325'), ['322-325', '322', '323', '324', '325']);
});

test('boothParts', () => {
  assert.deepEqual(M.boothParts('359, 415-416'), ['359', '415-416']);
  assert.deepEqual(M.boothParts('417-422'), ['417-422']);
  assert.deepEqual(M.boothParts('A 12'), ['A 12']);
  assert.deepEqual(M.boothParts(''), []);
  assert.deepEqual(M.boothCellNos('359, 361'), ['359, 361', '359', '361']);
});

test('parseBooth — 쉼표 없는 번호는 전과 같다', () => {
  assert.deepEqual(M.parseBooth('417-422'), { first: 417, last: 422, sub: 0, count: 6, kind: 'range' });
  assert.deepEqual(M.parseBooth('39-1'), { first: 39, last: 39, sub: 1, count: 1, kind: 'split' });
  assert.deepEqual(M.parseBooth('359'), { first: 359, last: 359, sub: 0, count: 1, kind: 'single' });
  assert.deepEqual(M.parseBooth(''), { first: Infinity, last: Infinity, sub: 0, count: 0, kind: 'none' });
  assert.deepEqual(M.parseBooth(null), { first: Infinity, last: Infinity, sub: 0, count: 0, kind: 'none' });
  assert.deepEqual(M.parseBooth('A12'), { first: 12, last: 12, sub: 0, count: 1, kind: 'single' });
  assert.deepEqual(M.parseBooth('A 12'), { first: 12, last: 12, sub: 0, count: 1, kind: 'single' });
  assert.deepEqual(M.parseBooth('10 ~ 11'), { first: 10, last: 11, sub: 0, count: 2, kind: 'range' });
  assert.deepEqual(M.parseBooth('359,'), { first: 359, last: 359, sub: 0, count: 1, kind: 'single' });   // 조각이 하나뿐이면 쉼표 목록 아님
});

test('parseBooth — 쉼표 번호는 칸 수대로 센다(12-24)', () => {
  const c = (no) => M.parseBooth(no).count;
  assert.equal(c('359, 361'), 2);
  assert.equal(c('359,361'), 2);
  assert.equal(c('359，361'), 2);
  assert.equal(c('359 361'), 2);
  assert.equal(c('359, 415-416'), 3);
  assert.equal(c('415-416, 359'), 3);
  assert.equal(c('39-1, 359'), 2);
  assert.equal(c('359, 361, 363-365'), 5);
  assert.equal(c('359, 이벤트'), 1);   // 숫자 없는 조각은 0칸
  assert.deepEqual(M.parseBooth('359, 415-416'), { first: 359, last: 359, sub: 0, count: 3, kind: 'multi' });
});

test('정렬 — 첫 조각(처음 적힌 번호) 기준', () => {
  const key = (no) => { const b = M.parseBooth(no); return b.first === Infinity ? Infinity : b.first * 100 + b.sub; };
  const list = ['415-416, 359', '360', '359, 361', '39-2', '39-1', '', '358', '10-11', '2'];
  const sorted = [...list].sort((a, b) => key(a) - key(b));
  assert.deepEqual(sorted, ['2', '10-11', '39-1', '39-2', '358', '359, 361', '360', '415-416, 359', '']);
  assert.equal(M.parseBooth('39-1, 359').sub, 1);   // 첫 조각이 분할 번호면 분할 순서도 따른다
});

test('composeBoothNo — 고른 칸 → 부스 번호(12-24 배정 단순화)', () => {
  const c = M.composeBoothNo;
  assert.equal(c(['359']), '359');
  assert.equal(c(['361', '359']), '359, 361');                  // 떨어진 칸
  assert.equal(c(['360', '359']), '359-360');                   // 이어진 칸
  assert.equal(c(['416', '359', '415']), '359, 415-416');
  assert.equal(c(['417', '418', '421', '422']), '417-418, 421-422');   // 도면 번호가 비면 묶지 않는다
  assert.equal(c(['A12', '359', 'A2']), '359, A2, A12');        // 글자 칸은 뒤에
  assert.equal(c(['39-1', '40']), '40, 39-1');
  assert.equal(c(['359', ' 359 ', '']), '359');
  assert.equal(c(['007', '8']), '8, 007');                      // 앞자리 0은 글자로
  assert.equal(c([]), '');
  for(const cells of [['359', '361'], ['359', '415', '416'], ['417', '418', '421', '422'], ['5']])
    assert.equal(M.parseBooth(c(cells)).count, cells.length);  // 칸 수 = 부스 수
});

test('겹친 칸은 한 번만 센다(리뷰 12-24) — 쉼표 없는 번호는 전과 같다', () => {
  const c = (no) => M.parseBooth(no).count;
  assert.equal(c('359, 359'), 1);
  assert.equal(c('359, 359-360'), 2);
  assert.equal(c('359-361, 360'), 3);
  assert.equal(c('39, 39-1'), 2);          // 분할 39-1은 39와 다른 칸
  assert.equal(c('039, 39'), 1);           // 앞 0은 같은 번호
  assert.equal(c('A12, B12'), 2);          // 글자 섞인 번호는 글자 그대로
  assert.deepEqual(M.boothOverlap('359, 359-360'), ['359']);
  assert.deepEqual(M.boothOverlap('359, 359'), ['359']);
  assert.deepEqual(M.boothOverlap('359, 361'), []);
  assert.deepEqual(M.boothOverlap('417-422'), []);
  for(const [no, n] of [['417-422', 6], ['39-1', 1], ['359', 1], ['', 0], ['10 ~ 11', 2], ['A12', 1]]) assert.equal(c(no), n, no);
});

test('초안 칸 — 도면에 39와 39-1이 같이 있으면 39-1 기업에 39가 섞이지 않는다(리뷰 12-24)', () => {
  const both = new Set(['39', '39-1', '359', '361', '415', '416']);
  assert.deepEqual(M.boothDraftCells('39-1', both), ['39-1']);
  assert.deepEqual(M.boothDraftCells('39-1', new Set(['39'])), ['39']);           // 39-1 칸이 없으면 앞 번호 칸
  assert.deepEqual(M.boothDraftCells('39-1, 359', both), ['39-1', '359']);
  assert.deepEqual(M.boothDraftCells('359, 361', both), ['359', '361']);
  assert.deepEqual(M.boothDraftCells('415-416', both), ['415', '416']);
  assert.deepEqual(M.boothDraftCells('415-416', new Set(['415-416', '415'])), ['415-416']);   // 통째 칸이 있으면 그 칸
  assert.deepEqual(M.boothDraftCells('39', both), ['39']);
  assert.deepEqual(M.boothDraftCells('', both), []);
});

test('칸 번호 바꾸기 — 쉼표 조각만 따라가고, 범위·분할은 어긋남으로 알린다(리뷰 12-24)', () => {
  assert.deepEqual(M.renumberBooth('361', '361', '362'), { next: '362' });
  assert.deepEqual(M.renumberBooth('359, 361', '361', '362'), { next: '359, 362' });
  assert.deepEqual(M.renumberBooth('361, 415-416', '361', '360'), { next: '360, 415-416' });
  assert.deepEqual(M.renumberBooth('415-416', '415', '420'), { stuck: true });
  assert.deepEqual(M.renumberBooth('359, 415-416', '416', '417'), { stuck: true });
  assert.deepEqual(M.renumberBooth('39-1', '39', '40'), { stuck: true });
  assert.equal(M.renumberBooth('359, 361', '360', '362'), null);   // 이 칸을 안 쓴다
  assert.equal(M.renumberBooth('', '360', '362'), null);
});
