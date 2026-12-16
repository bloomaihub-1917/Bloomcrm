/* 인보이스 «담길 내용» 미리보기 = 실제 발행 금액(exh-calc issueAmounts) — node --test backend-node/test/issue-amounts.test.js */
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

test('엑스렌탈 몫·청구 제외·취소 줄은 빠지고, 통화별로 나뉘고, 센트에서 끊긴다', async () => {
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.sessionStorage ??= globalThis.localStorage;
  const { EXH_ITEMS, EXH_APPS } = await js('state.js');
  const { issueAmounts } = await js('features/exhibition/exh-calc.js');
  EXH_APPS.push({ id: 'A1', exhibitor_id: 'X', channel: '신청서' }, { id: 'A2', exhibitor_id: 'X', channel: '엑스렌탈' });
  const it = (id, amount, o = {}) => EXH_ITEMS.push({ id, exhibitor_id: 'X', category: 'equip', amount, currency: 'KRW', ...o });
  it('1', '1300000'); it('2', '220000', { app_id: 'A1' });
  it('3', '330000', { app_id: 'A2' });                 // 엑스렌탈이 직접 청구
  it('4', '99000', { billable: 'no' }); it('5', '77000', { voided_at: '2026-12-01' });
  it('6', '-20000', { origin: 'discount' });
  it('7', '0.1', { currency: 'USD' }); it('8', '0.2', { currency: 'USD' });
  assert.deepEqual(issueAmounts('X').map((a) => [a.cur, a.sum, a.items.length]), [['KRW', 1500000, 3], ['USD', 0.3, 2]]);
  assert.deepEqual(issueAmounts('없음'), []);
});
