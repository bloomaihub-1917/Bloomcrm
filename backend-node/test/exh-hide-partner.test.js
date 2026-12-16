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

/* ── 후속(오너 12-16 답 4건) ── */
test('숨긴 동안에도 답 안 한 문의·메일과 검색에는 협력사가 나온다 — 나머지 필터에서는 빠진다', async () => {
  const { bookDropped } = await load('features/exhibition/exh-ui.js');
  for (const filter of ['reply', 'inquiry']) assert.equal(bookDropped({ hide: true, list: true, filter }), false, filter);
  for (const filter of ['all', 'incomplete', 'ready', 'waiting', 'overdue', 'appopen', 'today', 'cancelled'])
    assert.equal(bookDropped({ hide: true, list: true, filter }), true, filter);
  assert.equal(bookDropped({ hide: true, list: true, searching: true }), false);
});

test('«보기»를 켜면 어디서도 빼지 않는다', async () => {
  const { bookDropped } = await load('features/exhibition/exh-ui.js');
  for (const filter of ['all', 'reply']) assert.equal(bookDropped({ hide: false, list: true, filter }), false);
});

test('다른 보기에서 손으로 숨긴 때는 전과 같이 늘 빠진다(예외 없음)', async () => {
  const { bookDropped } = await load('features/exhibition/exh-ui.js');
  for (const o of [{ filter: 'all' }, { filter: 'reply' }, { searching: true }])
    assert.equal(bookDropped({ hide: true, list: false, ...o }), true);
});
