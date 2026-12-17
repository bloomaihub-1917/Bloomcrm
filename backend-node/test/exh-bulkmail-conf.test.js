/* 여러 기업에 메일 — 부스 참여/신청 중/협력사/기타 판정과 안내 한 줄(오너 12-16·12-17). node --test backend-node/test/exh-bulkmail-conf.test.js */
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

const n = { booth: 5, pre: 2, book: 3, etc: 0, all: 10 };

test('판정 — 협력사가 먼저, 부스 진행 안함·공동부스 손님은 기타, 나머지는 부스 번호 또는 배정 확정이면 부스 참여', async () => {
  const { confKind } = await load('exh-tab.js');
  const ok = { booth_confirmed: 'yes' };
  assert.equal(confKind({ scope: 'book' }), 'book'); assert.equal(confKind({ scope: 'book', booth_no: '1', ...ok }), 'book');
  for (const x of [{ booth_type: 'No Booth' }, { booth_shared: 'yes', booth_no: '39' }]) {
    assert.equal(confKind(x), 'etc'); assert.equal(confKind({ ...x, ...ok }), 'etc');
  }
  assert.equal(confKind(ok), 'booth');                                  // 번호 없이 확정
  assert.equal(confKind({ booth_confirmed_at: '2026-12-01' }), 'booth');
  assert.equal(confKind({ booth_no: 'A-1' }), 'booth');                 // 번호가 있으면 배정된 것(12-17)
  assert.equal(confKind({ app_received: 'yes' }), 'pre');               // 신청서만 받은 곳은 신청 중
  assert.equal(confKind({ grade: '자문위원' }), 'pre');                 // 등급만으로는 부스가 없다고 보지 않는다
  assert.equal(confKind({ host_key: 'parent', ...ok }), 'booth');       // 모기업만 적힌 예하 기업은 제 부스가 있을 수 있다
  assert.equal(confKind({ status: '취소', booth_no: '1' }), 'off');
  assert.equal(confKind({ status: '제외', booth_no: '1' }), 'off');
});
test('«부스 참여»에서 열면 뺀 쪽 수와, 다른 보기에서는 달라진다는 말', async () => {
  const r = await notice({ conf: 'booth', cut: 'booth', fromConf: true, n });
  assert.equal(r.text, '부스 참여 5곳만(신청 중(부스 전) 2곳·협력사 3곳 제외)');
  assert.match(r.why, /다른 보기에서 열면 신청 중\(부스 전\)·협력사도 받아요/);
});
test('«신청 중»·«협력사»에서 열었을 때', async () => {
  assert.equal((await notice({ conf: 'pre', cut: 'pre', fromConf: true, n })).text, '신청 중(부스 전) 2곳만(부스 참여 5곳·협력사 3곳 제외)');
  assert.equal((await notice({ conf: 'book', cut: 'book', fromConf: true, n })).text, '협력사 3곳만(부스 참여 5곳·신청 중(부스 전) 2곳 제외)');
});
test('다른 보기에서 열면 모두 받는다고 적는다', async () => {
  const r = await notice({ conf: 'all', cut: 'booth', fromConf: false, n });
  assert.equal(r.text, '부스 참여 5곳·신청 중(부스 전) 2곳·협력사 3곳 모두');
  assert.match(r.why, /기업리스트에서 «부스 참여»만 보던 중에 열면 그쪽만 받아요/);
});
test('뺄 곳이 없으면 안내도 없고, 0곳인 쪽은 적지 않으며, 부스 참여가 0곳이면 안내가 남는다', async () => {
  const z = { booth: 0, pre: 0, book: 0, etc: 0 };
  assert.equal(await notice({ conf: 'booth', cut: 'booth', fromConf: true, n: { ...z, booth: 5 } }), null);
  assert.equal((await notice({ conf: 'booth', cut: 'booth', fromConf: true, n: { ...z, booth: 5, pre: 2 } })).text, '부스 참여 5곳만(신청 중(부스 전) 2곳 제외)');
  assert.equal((await notice({ conf: 'booth', cut: 'booth', fromConf: true, n: { ...z, pre: 2 } })).text, '부스 참여 0곳만(신청 중(부스 전) 2곳 제외)');
});
test('메일 창 협력사 기본값 — 필터·검색으로 좁혀 저절로 «전체»가 되면 빼고, «협력사»를 직접 눌렀을 때만 넣는다', async () => {
  const T = await load('exh-tab.js');
  const { exhUi } = await load('../features/exhibition/exh-ui.js');
  const keep = { exhView: exhUi.exhView, exhFilter: exhUi.exhFilter, confPick: exhUi.confPick };
  try {
    exhUi.exhView = 'list'; exhUi.exhFilter = 'incomplete'; exhUi.confPick = null;   // 좁힌 상태 — 기본 보기가 «전체»
    assert.equal(T.confCut(), null);                       // 명단은 «전체»
    assert.equal(T.mailWithBook(), false);                 // 그래도 협력사는 빼고 시작(전 동작)
    for (const v of ['all', 'booth', 'pre', 'etc']) {
      try { T.setExhConf(v); } catch { /* 그리기는 화면이 없어 실패해도 된다 — 고른 값은 먼저 들어간다 */ }
      assert.equal(T.mailWithBook(), false, v);
    }
    try { T.setExhConf('book'); } catch { /* 위와 같음 */ }
    assert.equal(T.mailWithBook(), true);                  // «협력사»를 직접 누른 때만
  } finally { Object.assign(exhUi, keep); }
});
