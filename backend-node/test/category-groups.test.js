/* 참가 분야 묶기 정본(js/domain/category-groups.js) — node --test backend-node/test/category-groups.test.js
   화면 모듈(ESM)을 그대로 불러 본다. 신청서 «기타» → 그 기업의 기업DB 분야(오너 12-13) 경우를 함께 본다. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/category-groups.js')).href);

test('묶기 — 신청서 이름을 기업DB 섹터 이름으로, 띄어쓰기만 다른 것도 하나로', async () => {
  const { groupCategory, groupCategories } = await load();
  assert.strictEqual(groupCategory('판촉/굿즈'), '판촉(기념품,굿즈)');
  assert.strictEqual(groupCategory('LED/LCD디스플레이'), 'LED/LCD 디스플레이');
  assert.strictEqual(groupCategory('IT솔루션'), 'IT솔루션');
  assert.deepStrictEqual(groupCategories(['이벤트 부스', '부스/무대/구조물']), ['부스/무대/구조물']);
});

test('기타 → 기업DB 분야', async () => {
  const { resolveEtc } = await load();
  assert.deepStrictEqual(resolveEtc(['기타'], ['이벤트·MICE 기타']), { list: ['이벤트·MICE 기타'], etc: '이벤트·MICE 기타' });
  assert.deepStrictEqual(resolveEtc(['기타'], ['케이터링']), { list: ['케이터링'], etc: '케이터링' });
  // 기업DB 이름도 묶기 표를 거친다
  assert.deepStrictEqual(resolveEtc([' 기타 '], ['판촉/굿즈']), { list: ['판촉(기념품,굿즈)'], etc: '판촉(기념품,굿즈)' });
});

test('기타 + 기업DB 분야 없음 → 기타 그대로', async () => {
  const { resolveEtc } = await load();
  assert.deepStrictEqual(resolveEtc(['기타'], []), { list: ['기타'], etc: '' });
  assert.deepStrictEqual(resolveEtc(['기타'], undefined), { list: ['기타'], etc: '' });
  // 기업DB도 그냥 «기타»면 바꿀 것이 없다
  assert.deepStrictEqual(resolveEtc(['기타'], ['기타']), { list: ['기타'], etc: '' });
});

test('기타 아님 → 그대로(묶기만)', async () => {
  const { resolveEtc } = await load();
  assert.deepStrictEqual(resolveEtc(['대행사', 'IT솔루션'], ['케이터링']), { list: ['대행사', 'IT솔루션'], etc: '' });
  assert.deepStrictEqual(resolveEtc(['판촉/굿즈'], ['케이터링']), { list: ['판촉(기념품,굿즈)'], etc: '' });
  // «이벤트·MICE 기타»는 «기타»가 아니다
  assert.deepStrictEqual(resolveEtc(['이벤트·MICE 기타'], ['케이터링']), { list: ['이벤트·MICE 기타'], etc: '' });
});

test('기업DB 분야가 여럿 — 적힌 순서 첫 분야, 신청서에서 따로 고른 분야는 건너뜀', async () => {
  const { resolveEtc } = await load();
  assert.deepStrictEqual(resolveEtc(['기타'], ['케이터링', '인력/의전']), { list: ['케이터링'], etc: '케이터링' });
  assert.deepStrictEqual(resolveEtc(['대행사', '기타'], ['대행사', '케이터링']), { list: ['대행사', '케이터링'], etc: '케이터링' });
  // 모두 이미 고른 분야면 첫 분야 — 같은 이름이라 한 번만 남는다
  assert.deepStrictEqual(resolveEtc(['대행사', '기타'], ['대행사']), { list: ['대행사'], etc: '대행사' });
  // 기업DB의 «기타»는 건너뛰고 다음 분야
  assert.deepStrictEqual(resolveEtc(['기타'], ['기타', '케이터링']), { list: ['케이터링'], etc: '케이터링' });
});
