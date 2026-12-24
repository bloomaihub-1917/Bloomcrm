/* 배치도 «되돌리기»가 잠금 판정 행사를 잠깐 바꿨다가 원래 값으로 돌려놓는가.
   node --test backend-node/test/exh-lock-restore.test.js
   기업 창이 열려 있으면 그 기업의 행사로 잠금을 판정한다(setExhLockEv). 되돌리기가 끝나고 null로 지우면
   끝난 행사의 창 저장이 탭 행사 기준으로 통과해 버린다 — 되돌리기는 받아 둔 값으로 복원해야 한다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const js = (p) => import(pathToFileURL(path.join(__dirname, '../../js', p)).href);

test('part-lock — getLockEv는 창이 알려 둔 행사를 돌려주고, 바꿨다 되돌리면 잠금 판정도 돌아온다', async () => {
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.sessionStorage ??= globalThis.localStorage;
  globalThis.alert = () => {};
  const S = await js('state.js'), { makePartLock } = await js('core/part-lock.js');
  S.EXH_CFG.DONE = { parts: { exh: 'done' } };    // 창 기업의 행사 — 진행 완료
  S.EXH_CFG.LIVE = { parts: { exh: 'on' } };      // 되돌리기를 시작한 행사 — 진행 중
  const L = makePartLock({ part: 'exh', label: '행사', fallback: () => 'LIVE' });   // 탭은 진행 중 행사
  let sent = 0;
  const save = L.guard(async () => { sent++; return { ok: true }; });

  L.setLockEv('DONE');                            // 창을 열었다
  assert.equal(L.getLockEv(), 'DONE');
  assert.equal(L.locked(), true);

  /* revertBoothNo와 같은 순서 — 받아 두고, 시작 행사로 바꿔 부르고, finally에서 복원 */
  const was = L.getLockEv();
  L.setLockEv('LIVE');
  let pending;
  try { pending = save(); } finally { L.setLockEv(was); }
  assert.deepEqual(await pending, { ok: true });  // 되돌리기 자체는 진행 중 행사로 통과
  assert.equal(L.getLockEv(), 'DONE');            // 창 기업 행사로 돌아옴
  assert.deepEqual(await save(), { ok: false, locked: true });   // 끝난 행사의 창 저장은 계속 막힘
  assert.equal(sent, 1);

  /* 부르는 자리에서 예외가 나도(인자 만들기 등) 복원된다 */
  const boom = () => { throw new Error('boom'); };
  const was2 = L.getLockEv();
  L.setLockEv('LIVE');
  assert.throws(() => { try { boom(); } finally { L.setLockEv(was2); } }, /boom/);
  assert.equal(L.getLockEv(), 'DONE');
  assert.equal(L.locked(), true);

  /* 창이 없을 때(null)는 null로 돌아와 탭 행사로 판정 */
  L.setLockEv(null);
  const was3 = L.getLockEv();
  L.setLockEv('DONE');
  try { /* 부르기 */ } finally { L.setLockEv(was3); }
  assert.equal(L.getLockEv(), null);
  assert.equal(L.locked(), false);
});

test('revertBoothNo — 잠금 행사를 받아 둔 값(was)으로 복원하고 null로 지우지 않는다', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../js/features/exhibition/exh-floor-plan.js'), 'utf8');
  const body = src.slice(src.indexOf('async function revertBoothNo'), src.indexOf('async function revertBoothNo') + 1500);
  assert.match(body, /const was = exhLockEv\(\);\s*setExhLockEv\(ev\);/);
  assert.match(body, /finally \{ setExhLockEv\(was\); \}/);
  assert.doesNotMatch(body, /setExhLockEv\(null\)/);
  const tab = fs.readFileSync(path.join(__dirname, '../../js/modules/exh-tab.js'), 'utf8');
  assert.match(tab, /export function exhLockEv\(\)\{ return exhLock\(\)\.getLockEv\(\); \}/);
});
