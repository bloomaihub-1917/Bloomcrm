/* 요약 탭 «확정 기업» 기준과 부스 숫자(오너 12-17) — node --test backend-node/test/exh-summary-confirmed.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
/* 화면 코드는 로그인 도구(firebase)를 https로 불러온다 — 계산만 시험하므로 빈 모듈로 바꿔 끼운다 */
require('node:module').registerHooks({
  resolve: (s, c, next) => (s.startsWith('https:') ? { url: s, format: 'module', shortCircuit: true } : next(s, c)),
  load: (u, c, next) => (u.startsWith('https:') ? { format: 'module', shortCircuit: true, source: STUB } : next(u, c)),
});
const STUB = ['initializeApp', 'getAuth', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword', 'sendPasswordResetEmail', 'signOut', 'onAuthStateChanged', 'setPersistence',
  'browserLocalPersistence', 'browserSessionPersistence'].map((n) => `export const ${n} = () => ({});`).join('\n');
const js = (p) => import(pathToFileURL(path.join(__dirname, '../../js', p)).href);
const ids = (l) => l.map((x) => x.id).join(',');

function browserish(){
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.sessionStorage ??= globalThis.localStorage;
  const el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][k].bind([]) : el), apply: () => el });
  globalThis.document ??= el; globalThis.addEventListener ??= () => {};
}

test('확정 = 신청서 받음 또는 부스 배정(배정 확정·부스 번호) — 둘 다 없으면 확정 전', async () => {
  const { exhConfirmed, appReceived, boothAssigned } = await js('domain/exh-done.js');
  assert.equal(exhConfirmed({ app_received_at: '2026-12-01' }), true);
  assert.equal(exhConfirmed({ app_received: 'yes' }), true);
  assert.equal(exhConfirmed({ booth_confirmed: 'yes' }), true);
  assert.equal(exhConfirmed({ booth_confirmed_at: '2026-12-02' }), true);
  assert.equal(exhConfirmed({ booth_no: 'A-1' }), true);
  assert.equal(exhConfirmed({}), false);
  assert.equal(exhConfirmed({ app_received: 'no', booth_no: '  ', booth_confirmed: '' }), false);
  assert.equal(appReceived({ app_received_at: ' ' }), false);
  assert.equal(boothAssigned({ booth_confirmed_at: null }), false);
});

test('요약 명단 — 확정만 list, 확정 전은 pending, 협력사는 book(확정이어도), 취소·뺌은 어디에도 없다', async () => {
  browserish();
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js');
  S.EXHIBITORS.length = 0;
  S.EXHIBITORS.push(
    { id: 'a', event_id: 'E', status: '준비중', app_received_at: '2026-12-01' },
    { id: 'b', event_id: 'E', status: '준비중', booth_confirmed: 'yes' },
    { id: 'c', event_id: 'E', status: '준비중' },
    { id: 'd', event_id: 'E', status: '준비중', scope: 'book', booth_no: '1' },
    { id: 'e', event_id: 'E', status: '취소', app_received: 'yes' },
    { id: 'f', event_id: 'E', status: '제외', app_received: 'yes' },
  );
  const s = C.summaryExhibitors('E');
  assert.equal(ids(s.list), 'a,b');
  assert.equal(ids(s.pending), 'c');
  assert.equal(ids(s.book), 'd');
});

test('부스 숫자 — 한 기업 부스 수는 boothQtyInfo 하나, 타입 칩 + 타입 미지정 = 부스 합, 미배정은 기업 수(공동 부스 뺌)', async () => {
  browserish();
  const S = await js('state.js'), T = await js('modules/exh-tab.js');
  S.EXHIBITORS.length = 0; S.EXH_ITEMS.length = 0;
  const x = (id, o) => ({ id, event_id: 'E', status: '준비중', app_received: 'yes', ...o });
  const L = [
    x('a', { booth_type: '조립', booth_qty: '2', booth_no: '1' }),
    x('b', { booth_type: '조립' }),                                   // 미배정
    x('c', { booth_type: '조립', booth_shared: 'yes' }),              // 공동 부스 — 0부스, 미배정 아님
    x('d', { booth_type: 'No Booth' }),                               // 부스 진행 안함 — 0부스, 미배정 아님
    x('e', {}),                                                       // 타입 없음, 칸 비고 정산 줄 3부스 → 3, 미배정
    x('f', { booth_type: '독립', booth_confirmed: 'yes' }),
  ];
  S.EXHIBITORS.push(...L);
  S.EXH_ITEMS.push({ id: 'i1', exhibitor_id: 'e', category: 'booth', qty: '3', unit_price: '100', amount: '300' });
  assert.deepEqual(L.map(T.boothQty), [2, 1, 0, 0, 3, 1]);
  const s = T.exhSummary(L);
  assert.equal(s.booth.total, 7);
  assert.deepEqual(s.type, { 조립: 3, 독립: 1 });     // 0부스뿐인 칩·No Booth는 없다
  assert.equal(s.typeNone, 3);
  assert.equal(Object.values(s.type).reduce((a, b) => a + b, 0) + s.typeNone, s.booth.total);
  assert.equal(s.noBooth, 2);                          // b, e — 기업 수
  assert.equal(s.shared, 1);
});
