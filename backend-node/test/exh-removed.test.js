/* 전시 «리스트에서 빼기»(status='제외') — 목록·집계 정본이 함께 빠지는지. node --test backend-node/test/exh-removed.test.js */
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

test('뺀 기업은 목록·활성·취소 어디에도 없고, 뺀 목록과 중복 확인에만 나온다', async () => {
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.sessionStorage ??= globalThis.localStorage;
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js'), D = await js('domain/exh-scope.js');
  const ids = (l) => l.map((x) => x.id).join('');
  S.EXHIBITORS.push({ id: 'a', event_id: 'E', status: '준비중' }, { id: 'b', event_id: 'E', status: '취소' },
    { id: 'c', event_id: 'E', status: D.REMOVED }, { id: 'd', event_id: 'F', status: D.REMOVED });
  assert.equal(ids(S.exhibitorsForEvent('E')), 'ab');
  assert.equal(ids(C.activeExhibitors('E')), 'a');
  assert.equal(ids(S.removedExhibitors('E')), 'c');
  assert.equal(ids(S.allExhibitorsForEvent('E')), 'abc');
  assert.equal(C.offLabel(S.getExhibitorById('c')), D.REMOVED_LABEL);
  assert.equal(C.offLabel(S.getExhibitorById('b')), '참가 취소');
  assert.equal(C.refundDue(S.getExhibitorById('c')), null);   // 환불 확인 대상은 취소뿐
});

test('뺀 기업의 받은 메일 — 처리 안 한 것만 받은메일에 표시를 달고 남는다(아무도 못 보는 메일이 없게)', async () => {
  const el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][k].bind([]) : el), apply: () => el });
  globalThis.document ??= el; globalThis.addEventListener ??= () => {};
  const S = await js('state.js'), { exhMailRows } = await js('shared/mail/mail-mark.js');
  S.EXHIBITORS.length = 0; S.EXH_LOGS.length = 0;
  S.EXHIBITORS.push({ id: 'a', event_id: 'E', status: '준비중', company_name: '가' }, { id: 'c', event_id: 'E', status: '제외', company_name: '다' }, { id: 'd', event_id: 'F', status: '제외', company_name: '라' });
  const log = (id, exhibitor_id, o = {}) => S.EXH_LOGS.push({ id, exhibitor_id, direction: 'in', status: 'open', ...o });
  log('1', 'a'); log('2', 'a', { status: 'done' }); log('3', 'c'); log('4', 'c', { status: 'done' }); log('5', 'c', { direction: 'out' }); log('6', 'd');
  assert.deepEqual(exhMailRows('E').map((r) => [r.l.id, r.who, r.off]), [['1', '가', false], ['2', '가', false], ['3', '다', true]]);
});
