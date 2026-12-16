/* 참가기업 카테고리 — 신청서 참여분야 받기 타이밍(js/features/exhibition/exh-category.js exhCategoriesReady)
   부스 현황 엑셀(exportBoothStatus)은 받기가 끝날 때까지 기다렸다가 내보내고, 못 받았으면 안내 줄을 단다(리뷰 12-16).
   받기 전 / 받는 중 / 실패 / 테스트 로그인(offline). 서버 대신 fetch를 바꿔 끼운다. 기업 이름은 가짜다.
   node --test backend-node/test/exh-category-ready.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
/* 화면 코드는 로그인 도구(firebase)를 https로 불러온다 — 빈 모듈로 바꿔 끼운다(exh-removed.test.js와 같은 방법) */
require('node:module').registerHooks({
  resolve: (s, c, next) => (s.startsWith('https:') ? { url: s, format: 'module', shortCircuit: true } : next(s, c)),
  load: (u, c, next) => (u.startsWith('https:') ? { format: 'module', shortCircuit: true, source: STUB } : next(u, c)),
});
const STUB = ['initializeApp', 'getAuth', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword', 'sendPasswordResetEmail', 'signOut', 'onAuthStateChanged', 'setPersistence',
  'browserLocalPersistence', 'browserSessionPersistence'].map((n) => `export const ${n} = () => ({});`).join('\n');
const js = (p) => import(pathToFileURL(path.join(__dirname, '../../js', p)).href);

globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.sessionStorage ??= globalThis.localStorage;

/* 서버 응답을 손으로 푸는 fetch — calls: 부른 행사 경로, answer(path, body, status)로 응답 */
const calls = [], waiting = new Map();
globalThis.fetch = (url) => {
  const key = decodeURIComponent(String(url).replace(/.*\/api\/register\//, '').replace(/\/exh-categories$/, ''));
  calls.push(key);
  return new Promise((res) => waiting.set(key, res));
};
const answer = (key, body, status = 200) => waiting.get(key)({ ok: status < 400, status, json: async () => body });
const tick = () => new Promise((r) => setTimeout(r, 0));

let S, C, X;
test.before(async () => {
  S = await js('state.js');
  S.setApiBaseUrl('http://test.invalid'); S.setCurrentUser({ email: 'tester@example.com' });   // 서버 연결된 로그인처럼
  C = await js('features/exhibition/exh-category.js');
  X = await js('domain/booth-xlsx-cols.js');
});
const exh = (event_id) => ({ id: 'x1', event_id, company_name: '가나바이오' });   // org_id 없음 → 기업DB 섹터도 없음
const CATS = { ok: true, categories: [{ org: '가나바이오', category: '바이오의약품, CDMO' }] };

test('받기 전 — 기다리면 받기를 시작하고, 끝나면 신청서 분야가 들어간다', async () => {
  const before = calls.length;
  const p = C.exhCategoriesReady('EV-before');
  await tick();
  assert.equal(calls.length - before, 1);                     // 기다림이 받기를 시작했다
  answer('EV-before', CATS);
  const r = await p;
  assert.equal(r.error, '');
  assert.equal(X.boothCategoryFailNote(r), null);              // 받았으면 안내 줄 없음
  assert.deepEqual(C.exhCategory(exh('EV-before')).list, ['바이오의약품', 'CDMO']);
  assert.equal(X.boothCategoryCell(C.exhCategory(exh('EV-before')).list), '바이오의약품 | CDMO');
  await C.exhCategoriesReady('EV-before');                     // 다시 불러도 다시 받지 않는다
  assert.equal(calls.filter((k) => k === 'EV-before').length, 1);
});

test('받는 중 — 화면은 기다리지 않고(그동안 빈 값), 엑셀은 그 받기를 같이 기다린다(두 번 받지 않음)', async () => {
  assert.deepEqual(C.exhCategory(exh('EV-during')).list, []);  // 화면이 먼저 그림 — 받는 중이라 기업DB(여기선 없음)로
  await tick();
  assert.equal(calls.filter((k) => k === 'EV-during').length, 1);
  let done = false;
  const p = C.exhCategoriesReady('EV-during').then((r) => { done = true; return r; });
  await tick();
  assert.equal(done, false);                                   // 응답 오기 전에는 풀리지 않는다
  assert.equal(calls.filter((k) => k === 'EV-during').length, 1);
  answer('EV-during', CATS);
  const r = await p;
  assert.equal(r.error, '');
  assert.deepEqual(C.exhCategory(exh('EV-during')).list, ['바이오의약품', 'CDMO']);
});

test('실패 — 기다림은 풀리고 error가 남아 엑셀 안내 줄 «신청서 분야 확인 못 함 — 기업DB 섹터만 담김»이 붙는다', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    const p = C.exhCategoriesReady('EV-fail');
    await tick();
    answer('EV-fail', {}, 500);
    const r = await p;
    assert.equal(r.error, '실패 (500)');
    assert.equal(X.boothCategoryFailNote(r), '※ 신청서 분야 확인 못 함 — 기업DB 섹터만 담김 (실패 (500))');
    assert.deepEqual(C.exhCategory(exh('EV-fail')).list, []);  // 신청서 값 없이 기업DB만
    /* 서버가 { ok:false, error }로 답한 경우도 같다 */
    const q = C.exhCategoriesReady('EV-fail2');
    await tick();
    answer('EV-fail2', { ok: false, error: '권한 없음' }, 403);
    assert.equal(X.boothCategoryFailNote(await q), '※ 신청서 분야 확인 못 함 — 기업DB 섹터만 담김 (권한 없음)');
  } finally { console.warn = warn; }
});

test('테스트 로그인(서버 없음) — 원래 받지 않으므로 실패 안내 줄을 달지 않는다', async () => {
  S.setApiBaseUrl('');
  try {
    const before = calls.length;
    const r = await C.exhCategoriesReady('EV-offline');
    assert.equal(calls.length, before);                         // 서버에 묻지 않음
    assert.equal(r.error, '');
    assert.equal(X.boothCategoryFailNote(r), null);
  } finally { S.setApiBaseUrl('http://test.invalid'); }
});

test('행사 없음 — 바로 빈 값', async () => {
  const r = await C.exhCategoriesReady('');
  assert.equal(r.error, '');
  assert.equal(X.boothCategoryFailNote(undefined), null);
});
