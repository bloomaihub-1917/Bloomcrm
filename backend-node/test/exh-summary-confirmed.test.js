/* 요약 탭 «부스 참여» 기준과 부스 숫자(오너 12-17) — node --test backend-node/test/exh-summary-confirmed.test.js */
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

test('부스 참여 = 부스 번호 또는 배정 확정 — 신청서만 받은 곳은 신청 중, 협력사·부스 진행 안함·공동 부스·취소·뺌은 빠진다', async () => {
  const { exhParticipation, boothParticipant, appReceived, boothAssigned } = await js('domain/exh-done.js');
  assert.equal(exhParticipation({ booth_confirmed: 'yes' }), 'booth');
  assert.equal(exhParticipation({ booth_confirmed_at: '2026-12-02' }), 'booth');
  assert.equal(exhParticipation({ booth_no: 'A-1' }), 'booth');
  assert.equal(exhParticipation({ app_received_at: '2026-12-01' }), 'pre');   // 949005d에서는 확정이었다
  assert.equal(exhParticipation({ app_received: 'yes' }), 'pre');
  assert.equal(exhParticipation({}), 'pre');
  assert.equal(exhParticipation({ app_received: 'no', booth_no: '  ', booth_confirmed: '' }), 'pre');
  assert.equal(exhParticipation({ scope: 'book', booth_no: '1' }), 'book');
  assert.equal(exhParticipation({ booth_type: 'No Booth', booth_confirmed: 'yes' }), 'etc');
  assert.equal(exhParticipation({ booth_shared: 'yes', booth_no: '1' }), 'etc');
  assert.equal(exhParticipation({ status: '취소', booth_no: '1' }), 'off');
  assert.equal(exhParticipation({ status: '제외', booth_no: '1' }), 'off');
  assert.equal(boothParticipant({ booth_no: '1' }), true);
  assert.equal(boothParticipant({ app_received: 'yes' }), false);
  assert.equal(appReceived({ app_received_at: ' ' }), false);
  assert.equal(boothAssigned({ booth_confirmed_at: null }), false);
});

test('요약 명단 — 부스 참여만 list, 신청 중은 pending, 협력사는 book(번호가 있어도), 부스 진행 안함·공동 부스는 etc, 취소·뺌은 어디에도 없다', async () => {
  browserish();
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js');
  S.EXHIBITORS.length = 0;
  S.EXHIBITORS.push(
    { id: 'a', event_id: 'E', status: '준비중', app_received_at: '2026-12-01' },
    { id: 'b', event_id: 'E', status: '준비중', booth_confirmed: 'yes' },
    { id: 'c', event_id: 'E', status: '준비중' },
    { id: 'd', event_id: 'E', status: '준비중', scope: 'book', booth_no: '1' },
    { id: 'e', event_id: 'E', status: '취소', booth_no: '2' },
    { id: 'f', event_id: 'E', status: '제외', booth_no: '3' },
    { id: 'g', event_id: 'E', status: '준비중', booth_no: '4' },
    { id: 'h', event_id: 'E', status: '준비중', booth_type: 'No Booth', booth_confirmed: 'yes' },
    { id: 'i', event_id: 'E', status: '준비중', booth_shared: 'yes', booth_no: '4' },
  );
  const s = C.summaryExhibitors('E');
  assert.equal(ids(s.list), 'b,g');
  assert.equal(ids(s.pending), 'a,c');
  assert.equal(ids(s.book), 'd');
  assert.equal(ids(s.etc), 'h,i');
});

test('부스 숫자 — 한 기업 부스 수는 boothQtyInfo 하나, 타입 칩 + 타입 미지정 = 부스 합, 미배정 수는 두지 않음', async () => {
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
  /* 요약 부스 숫자는 «실제»(boothQtyInfo().actual) 기준(오너 12-24) — 수량을 모르는 b·f는 0으로 넣고 «수량 미입력»으로 따로 센다.
     전에는 boothQty(모르면 1부스)로 세어 7·{조립 3, 독립 1}이었다. 기업 한 곳의 boothQty(위)는 그대로 */
  assert.equal(s.booth.total, 5);
  assert.equal(s.qty.total.noActual, 2);
  assert.deepEqual(s.type, { 조립: 2 });               // 0부스뿐인 칩(독립 f — 수량 미입력)·No Booth는 없다
  assert.equal(s.typeNone, 3);
  assert.equal(Object.values(s.type).reduce((a, b) => a + b, 0) + s.typeNone, s.booth.total);
  assert.equal(s.noBooth, undefined);                  // 미배정 기업 수는 두지 않는다 — 요약에는 부스 참여 기업만 와서 늘 0이었다(배정 전은 pending)
  assert.equal(s.shared, 1);
});
