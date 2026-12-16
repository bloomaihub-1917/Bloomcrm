/* 여러 기업에 메일 — 확정/미정/해당 없음 판정과 안내 한 줄(오너 12-16). node --test backend-node/test/exh-bulkmail-conf.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
/* 화면 코드는 로그인 도구(firebase)를 https로 불러온다 — 빈 모듈로 바꿔 끼운다 */
const STUB = ['initializeApp', 'getAuth', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword', 'sendPasswordResetEmail', 'signOut', 'onAuthStateChanged', 'setPersistence',
  'browserLocalPersistence', 'browserSessionPersistence'].map((n) => `export const ${n} = () => ({});`).join('\n');
require('node:module').registerHooks({
  resolve: (s, c, next) => (s.startsWith('https:') ? { url: s, format: 'module', shortCircuit: true } : next(s, c)),
  load: (u, c, next) => (u.startsWith('https:') ? { format: 'module', shortCircuit: true, source: STUB } : next(u, c)),
});
async function load(f){
  const el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][k].bind([]) : el), apply: () => el });
  globalThis.window ??= globalThis; globalThis.document ??= el; globalThis.addEventListener ??= () => {};
  globalThis.MutationObserver ??= class { observe(){} disconnect(){} };
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }; globalThis.sessionStorage ??= globalThis.localStorage;
  return import(pathToFileURL(path.join(__dirname, '../../js/modules', f)).href);
}
const notice = async (o) => (await load('exh-bulkmail.js')).confNotice(o);

const n = { yes: 5, no: 2, na: 3, all: 10 };

test('판정 — 부스 진행 안함·공동부스 손님·협력사는 확정을 눌렀어도 해당 없음, 나머지는 배정 확정으로 가른다', async () => {
  const { confKind } = await load('exh-tab.js');
  const ok = { booth_confirmed: 'yes' };
  for (const x of [{ booth_type: 'No Booth' }, { booth_shared: 'yes', booth_no: '39' }, { scope: 'book' }]) {
    assert.equal(confKind(x), 'na'); assert.equal(confKind({ ...x, ...ok }), 'na');
  }
  assert.equal(confKind(ok), 'yes');                                    // 번호 없이 확정
  assert.equal(confKind({ booth_confirmed_at: '2026-12-01' }), 'yes');
  assert.equal(confKind({ booth_no: 'A-1' }), 'no');                    // 번호만 있으면 미정
  assert.equal(confKind({ grade: '자문위원' }), 'no');                  // 등급만으로는 부스가 없다고 보지 않는다
  assert.equal(confKind({ host_key: 'parent', ...ok }), 'yes');         // 모기업만 적힌 예하 기업은 제 부스가 있을 수 있다
});
test('«확정»에서 열면 뺀 미정·해당 없음 수와, 다른 보기에서는 달라진다는 말', async () => {
  const r = await notice({ conf: 'yes', cut: 'yes', fromConf: true, n });
  assert.equal(r.text, '확정 5곳만(미정 2곳·해당 없음 3곳 제외)');
  assert.match(r.why, /다른 보기에서 열면 미정·해당 없음도 받아요/);
});
test('«미정»·«해당 없음»에서 열었을 때', async () => {
  assert.equal((await notice({ conf: 'no', cut: 'no', fromConf: true, n })).text, '미정 2곳만(확정 5곳·해당 없음 3곳 제외)');
  assert.equal((await notice({ conf: 'na', cut: 'na', fromConf: true, n })).text, '해당 없음 3곳만(확정 5곳·미정 2곳 제외)');
});
test('다른 보기에서 열면 모두 받는다고 적는다', async () => {
  const r = await notice({ conf: 'all', cut: 'yes', fromConf: false, n });
  assert.equal(r.text, '확정 5곳·미정 2곳·해당 없음 3곳 모두');
  assert.match(r.why, /«진행 단계»에서 «확정»만 보던 중에 열면 확정만 받아요/);
});
test('뺄 곳이 없으면 안내도 없고, 0곳인 쪽은 적지 않으며, 확정이 0곳이면 안내가 남는다', async () => {
  assert.equal(await notice({ conf: 'yes', cut: 'yes', fromConf: true, n: { yes: 5, no: 0, na: 0 } }), null);
  assert.equal((await notice({ conf: 'yes', cut: 'yes', fromConf: true, n: { yes: 5, no: 2, na: 0 } })).text, '확정 5곳만(미정 2곳 제외)');
  assert.equal((await notice({ conf: 'yes', cut: 'yes', fromConf: true, n: { yes: 0, no: 2, na: 0 } })).text, '확정 0곳만(미정 2곳 제외)');
});
