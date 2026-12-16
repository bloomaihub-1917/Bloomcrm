/* 기업리스트 협력사 기본 숨김(오너 12-16) — node --test backend-node/test/exh-hide-partner.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = (f) => import(pathToFileURL(path.join(__dirname, '../../js', f)).href);

test('기업리스트는 기본 숨김, 다른 보기는 기본 보임', async () => {
  const { exhUi, hideBookKey } = await load('features/exhibition/exh-ui.js');
  assert.equal(exhUi[hideBookKey('list')], true);
  for (const v of ['dash', 'booth', 'money', 'equip', 'graphic', 'base', 'book', 'floor', 'onsite', 'watch'])
    assert.equal(exhUi[hideBookKey(v)], false, v);
});

test('요약·파일 감시에서 검색하면 명단이 대신 뜨므로 기업리스트 값을 따른다 — 다른 보기는 검색해도 제 값', async () => {
  const { hideBookKey } = await load('features/exhibition/exh-ui.js');
  for (const v of ['dash', 'watch', 'list']) assert.equal(hideBookKey(v, true), 'hideBookList', v);
  for (const v of ['booth', 'money', 'book']) assert.equal(hideBookKey(v, true), 'hideBook', v);
});

test('«협력사» 배지 기업만 빠진다 — 자문위원·Sponsor·부스 미정 등록 기업은 남는다', async () => {
  const { withoutBookOnly } = await load('domain/exh-scope.js');
  const list = [{ id: '협력사', scope: 'book', booth_type: 'No Booth' }, { id: '부스 미정', scope: '', booth_no: '', booth_type: '' },
    { id: 'No Booth', scope: '', booth_type: 'No Booth' }, { id: '자문위원', grade: '자문위원' }, { id: 'Sponsor', grade: 'Sponsor', scope: null }];
  assert.deepEqual(withoutBookOnly(list, true).map((x) => x.id), ['부스 미정', 'No Booth', '자문위원', 'Sponsor']);
});
