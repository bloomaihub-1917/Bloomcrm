/* 인보이스 재발행 «차액만»/«전체» 계산(exh-calc reissuePlan·diffItems) — node --test backend-node/test/reissue.test.js */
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

async function setup(){
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.sessionStorage ??= globalThis.localStorage;
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js');
  [S.EXH_ITEMS, S.EXH_APPS, S.EXH_INVOICES, S.EXH_PAYMENTS].forEach((a) => { a.length = 0; });
  let n = 0;
  return { S, C,
    item: (amount, o = {}) => S.EXH_ITEMS.push({ id: `I${++n}`, exhibitor_id: 'X', category: 'equip', name: `품목${n}`, amount: String(amount), currency: 'KRW', ...o }),
    inv: (amount, o = {}) => { const v = { id: `V${++n}`, exhibitor_id: 'X', title: `EX-01-0${n} 부스`, created_at: '2026-12-01T10:00:00', amount: String(amount), currency: 'KRW', ...o }; S.EXH_INVOICES.push(v); return v; } };
}
const diffs = (p) => p.rows.map((r) => [r.cur, r.diff]);

test('첫 발행은 재발행이 아니다 · 금액이 같으면 «차액만»을 못 고른다', async () => {
  const { C, item, inv } = await setup();
  item(1000); assert.equal(C.reissuePlan('X'), null);
  inv(1000); const p = C.reissuePlan('X');
  assert.deepEqual(diffs(p), [['KRW', 0]]); assert.match(p.why, /같아요/);
});

test('늘면 차액만, 줄면 전체만 · 엑스렌탈 몫은 빠진다 · 무효 인보이스는 안 센다', async () => {
  const { S, C, item, inv } = await setup();
  S.EXH_APPS.push({ id: 'A0', exhibitor_id: 'X', kind: '최초', channel: '신청서', received_at: '2026-11-20' },
    { id: 'A2', exhibitor_id: 'X', kind: '변경', channel: '메일', received_at: '2026-12-05' }, { id: 'AX', exhibitor_id: 'X', kind: '변경', channel: '엑스렌탈', received_at: '2026-12-06' });
  item(1000, { app_id: 'A0' }); inv(1000); inv(9999, { status: 'void' });
  item(300, { app_id: 'A2' }); item(700, { app_id: 'AX' });
  let p = C.reissuePlan('X');
  assert.equal(p.why, ''); assert.deepEqual(diffs(p), [['KRW', 300]]);
  assert.deepEqual(C.diffItems('X', 'KRW', 300).map((i) => i.amount), ['300']);
  item(50);   // 어느 접수에도 안 달린 줄 — 합이 안 맞으면 품목을 지어내지 않는다
  assert.deepEqual(C.diffItems('X', 'KRW', 350), []);
  S.EXH_ITEMS[0].amount = '100'; p = C.reissuePlan('X');
  assert.match(p.why, /전체/);
});

test('«차액만»을 낸 뒤에는 차액이 0 · 그 장을 다시 뽑아도 같은 품목', async () => {
  const { S, C, item, inv } = await setup();
  S.EXH_APPS.push({ id: 'A2', exhibitor_id: 'X', kind: '변경', channel: '메일', received_at: '2026-12-05' });
  item(1000); inv(1000); item(300, { app_id: 'A2' });
  const v = inv(300, { title: 'EX-01-02 차액 재발행', created_at: '2026-12-10T09:00:00' });
  assert.equal(C.reissueKind(v), 'diff'); assert.equal(C.invoiceGap('X'), null);
  assert.deepEqual(diffs(C.reissuePlan('X')), [['KRW', 0]]);
  assert.equal(C.diffItems('X', 'KRW', 300, v.id).length, 1);
});

test('통화가 다르면 통화마다 · 금액 빈 인보이스가 있으면 «차액만»을 막는다', async () => {
  const { C, item, inv } = await setup();
  item(1000); item(0.3, { currency: 'USD' }); inv(1000);
  const p = C.reissuePlan('X');
  assert.deepEqual(diffs(p), [['KRW', 0], ['USD', 0.3]]); assert.deepEqual(p.more.map((r) => r.cur), ['USD']);
  inv(''); assert.match(C.reissuePlan('X').why, /비어/);
});

test('환불: 보통은 발행액에서 빼고, 줄어든 «전체 재발행» 뒤에는 또 빼지 않는다', async () => {
  const { S, C, item, inv } = await setup();
  item(700); const a = inv(1000);
  S.EXH_PAYMENTS.push({ id: 'P1', exhibitor_id: 'X', kind: 'deposit', amount: '1000', currency: 'KRW' });
  const r = { id: 'P2', exhibitor_id: 'X', kind: 'refund', amount: '300', currency: 'KRW', status: 'done', paid_at: '2026-12-09' };
  S.EXH_PAYMENTS.push(r);
  assert.ok(C.isDoneRefund(r), '환불 완료로 읽혀야 한다');
  assert.equal(C.invoiceGap('X'), null); assert.deepEqual(diffs(C.reissuePlan('X')), [['KRW', 0]]);
  a.status = 'void'; inv(700, { title: 'EX-01-02 전체 재발행 · 부스', created_at: '2026-12-10' });   // 환불(12-09) 뒤에 다시 냈다
  assert.equal(C.invoiceGap('X'), null); assert.deepEqual(diffs(C.reissuePlan('X')), [['KRW', 0]]);
});

test('환불 시각으로 가른다: 전체 재발행 전(같은 날 포함)은 안 빼고, 뒤의 환불은 뺀다', async () => {
  const { S, C, item, inv } = await setup();
  const refund = (amount, o) => S.EXH_PAYMENTS.push({ id: `R${S.EXH_PAYMENTS.length}`, exhibitor_id: 'X', kind: 'refund', amount: String(amount), currency: 'KRW', status: 'done', ...o });
  const it = { amount: '700' }; item(700); Object.assign(it, { row: S.EXH_ITEMS[0] });
  inv(700, { title: 'EX-01-02 전체 재발행 · 부스', created_at: '2026-12-10' });
  refund(300, { requested_at: '2026-12-08', paid_at: '2026-12-15' });   // 먼저 요청하고 다시 낸 뒤 송금
  refund(50, { paid_at: '2026-12-10' });                                // 같은 날
  assert.equal(C.invoiceGap('X'), null);
  it.row.amount = '500'; refund(200, { requested_at: '2026-12-12', paid_at: '2026-12-12' });
  assert.equal(C.invoiceGap('X'), null); assert.deepEqual(diffs(C.reissuePlan('X')), [['KRW', 0]]);
  /* 금액 크기로 고르던 때는 «안 뺀 쪽»이 더 가까워 보여 놓쳤다 — 뒤의 환불은 크기와 상관없이 뺀다 */
  it.row.amount = '650';
  assert.deepEqual(diffs(C.reissuePlan('X')), [['KRW', 150]]);
});

test('차액 장을 낸 뒤 앞 장을 다시 뽑아도 품목 합 = 장 금액 (처음 장·전체 재발행 장·무효된 장)', async () => {
  const { S, item, inv } = await setup();
  /* 화면 파일이라 불러올 때 document를 만진다 — 무엇을 불러도 빈 것을 주는 가짜 */
  const el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][k].bind([]) : el), apply: () => el });
  globalThis.document ??= el; globalThis.addEventListener ??= () => {};
  globalThis.MutationObserver ??= class { observe() {} };
  const { invoiceDoc, ISSUED_LINE } = await js('modules/exh-invoice.js');
  const { DISCOUNT_ORIGIN } = await js('features/exhibition/exh-discount.js');
  S.EXHIBITORS.length = 0; S.EXHIBITORS.push({ id: 'X', event_id: 'E', booth_no: '1', company_name: '가나다' });
  S.EXH_APPS.push({ id: 'A2', exhibitor_id: 'X', kind: '변경', channel: '메일', received_at: '2026-12-05' });
  const ok = (v, names) => { const d = invoiceDoc(v); assert.equal(d.itemSum, Number(v.amount)); assert.equal(d.rows.length, names.length); names.forEach((n, i) => assert.equal(d.rows[i].item.name, n)); return d; };
  item(1000, { name: '부스' }); item(-100, { name: '특별할인', origin: DISCOUNT_ORIGIN });
  const first = inv(900);
  ok(first, ['부스']);
  item(300, { name: '의자', app_id: 'A2' });
  assert.equal(invoiceDoc(first).itemSum, 1200);   // 차액 장이 없으면 지금 신청 내역 그대로(예전과 같다)
  const diff = inv(300, { title: 'EX-01-02 차액 재발행', created_at: '2026-12-10' });
  assert.equal(ok(first, ['부스']).discount, 100); ok(diff, ['의자']);
  first.title = 'EX-01-01 전체 재발행 · 부스'; ok(first, ['부스']);
  first.status = diff.status = 'void'; ok(first, ['부스']); first.status = diff.status = '';
  S.EXH_ITEMS[0].amount = '1050';   // 수량·단가를 고친 줄 — 되짚을 수 없으면 그 장 금액 한 줄
  ok(first, [ISSUED_LINE.name]); ok(diff, ['의자']);
  S.EXH_ITEMS[0].amount = '1000'; item(0.5, { name: '달러', currency: 'USD' });
  assert.equal(ok(first, ['부스']).otherCur, 1);
  ok(inv(0.5, { currency: 'USD' }), ['달러']);
});
