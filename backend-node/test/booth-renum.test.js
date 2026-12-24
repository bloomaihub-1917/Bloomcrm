/* 배치도 칸 번호 바꾸기 — 기업 번호를 먼저, 모두 되면 도면(js/domain/booth-renum.js)
   node --test backend-node/test/booth-renum.test.js
   두 기업(A·B)이 같이 쓰는 칸 359 → 360. 화면(exh-floor-plan.js)이 넘기는 것과 같은 모양의 가짜 저장을 쓴다 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
let renumberFollow;
test.before(async () => {
  ({ renumberFollow } = await import(pathToFileURL(path.join(__dirname, '../../js/domain/booth-renum.js')).href));
});

/* 가짜 서버 + 화면. fail: 앞으로 저장 못 할 기업, conflictFwd: 저장 때 남이 바꿔 둔 값, planFail, revertFail, revertConflict */
function world(opt = {}){
  const server = { A: '359', B: '359, 361' };
  const local = { ...server };
  const plan = { no: '359', saved: '359' };
  const order = [];
  const deps = {
    follow: [
      { id: 'A', name: 'A사', prev: '359', next: '360' },
      { id: 'B', name: 'B사', prev: '359, 361', next: '360, 361' },
    ],
    current: (id) => local[id],
    /* patchExh처럼 — 실패·충돌이면 화면을 옛 값(충돌이면 남의 값)으로 돌린다 */
    apply: async (h) => {
      order.push(`apply ${h.id}`);
      if(opt.conflictFwd && opt.conflictFwd[h.id] !== undefined){
        server[h.id] = opt.conflictFwd[h.id]; local[h.id] = server[h.id];
        return { conflict: true, current: { booth_no: server[h.id] } };
      }
      if((opt.fail || []).includes(h.id)) return { ok: false };
      server[h.id] = h.next; local[h.id] = h.next;
      return { ok: true };
    },
    savePlan: async () => {
      order.push('plan');
      plan.no = '360';
      if(opt.planFail){ plan.no = plan.saved; return { ok: false, r: { ok: false } }; }
      plan.saved = '360';
      return { ok: true };
    },
    /* revertBoothNo처럼 — 내가 넣은 값(next)을 본 값으로 보낸다 */
    revert: async (h) => {
      order.push(`revert ${h.id}`);
      if(opt.othersEdit && opt.othersEdit[h.id] !== undefined) server[h.id] = opt.othersEdit[h.id];
      if(local[h.id] !== h.next) return { changed: local[h.id] };
      if(server[h.id] !== h.next){ local[h.id] = server[h.id]; return { changed: server[h.id] }; }
      if((opt.revertFail || []).includes(h.id)) return { fail: { ok: false } };
      server[h.id] = h.prev; local[h.id] = h.prev;
      return 'ok';
    },
  };
  return { server, local, plan, order, deps };
}
/* 도면 칸 번호와 기업 번호가 맞는가 — 기업 번호 안에 도면 번호가 조각으로 있어야 한다 */
const fits = (plan, no) => no.split(/\s*,\s*/).includes(plan.saved);

test('둘 다 성공 — 기업 먼저, 그다음 도면. 도면·기업 모두 새 번호', async () => {
  const w = world();
  const out = await renumberFollow(w.deps);
  assert.equal(out.ok, true);
  assert.deepEqual(w.order, ['apply A', 'apply B', 'plan']);
  assert.equal(w.plan.saved, '360');
  assert.deepEqual(w.server, { A: '360', B: '360, 361' });
  assert.ok(fits(w.plan, w.server.A) && fits(w.plan, w.server.B));
});

test('한 곳 실패 — 도면은 저장하지 않고, 성공한 기업을 옛 번호로 되돌린다', async () => {
  const w = world({ fail: ['B'] });
  const out = await renumberFollow(w.deps);
  assert.equal(out.ok, false);
  assert.ok(!w.order.includes('plan'));
  assert.deepEqual(out.failed.map(f => f.h.id), ['B']);
  assert.deepEqual(out.reverted.map(h => h.id), ['A']);
  assert.equal(out.stuck.length, 0);
  assert.equal(w.plan.saved, '359');
  assert.deepEqual(w.server, { A: '359', B: '359, 361' });
  assert.ok(fits(w.plan, w.server.A) && fits(w.plan, w.server.B));
});

test('충돌(저장 때 남이 이미 바꿈) — 실패로 보고 도면 그대로, 남의 값은 그대로, A는 되돌림', async () => {
  const w = world({ conflictFwd: { B: '359, 362' } });
  const out = await renumberFollow(w.deps);
  assert.equal(out.ok, false);
  assert.equal(out.failed[0].now, '359, 362');
  assert.deepEqual(w.server, { A: '359', B: '359, 362' });
  assert.equal(w.plan.saved, '359');
});

test('충돌 창에서 «덮어쓰기»를 골라 새 번호가 들어갔으면 성공으로 본다', async () => {
  const w = world();
  const apply = w.deps.apply;
  w.deps.apply = async (h) => { const r = await apply(h); return h.id === 'A' ? { conflict: true } : r; };
  const out = await renumberFollow(w.deps);
  assert.equal(out.ok, true);
  assert.equal(w.plan.saved, '360');
});

test('되돌리는 사이 남이 바꾼 기업은 덮지 않는다(changed)', async () => {
  const w = world({ fail: ['B'], othersEdit: { A: '365' } });
  const out = await renumberFollow(w.deps);
  assert.deepEqual(out.changed.map(c => [c.h.id, c.now]), [['A', '365']]);
  assert.equal(w.server.A, '365');
  assert.equal(out.reverted.length, 0);
});

test('되돌리기도 실패 — stuck에 어느 기업이 어긋났는지 남는다', async () => {
  const w = world({ fail: ['B'], revertFail: ['A'] });
  const out = await renumberFollow(w.deps);
  assert.equal(out.ok, false);
  assert.deepEqual(out.stuck.map(s => [s.h.id, s.now]), [['A', '360']]);
  assert.equal(w.plan.saved, '359');
  assert.ok(!fits(w.plan, w.server.A));   // 실제로 어긋남 — 그래서 알림으로 남긴다
});

test('도면 저장 실패 — 기업 둘 다 옛 번호로 되돌린다', async () => {
  const w = world({ planFail: true });
  const out = await renumberFollow(w.deps);
  assert.equal(out.ok, false);
  assert.deepEqual(w.order, ['apply A', 'apply B', 'plan', 'revert A', 'revert B']);
  assert.deepEqual(out.reverted.map(h => h.id), ['A', 'B']);
  assert.equal(w.plan.no, '359');
  assert.deepEqual(w.server, { A: '359', B: '359, 361' });
});

test('도면 저장 실패 + 되돌리기 실패 — 그 기업이 stuck', async () => {
  const w = world({ planFail: true, revertFail: ['B'] });
  const out = await renumberFollow(w.deps);
  assert.deepEqual(out.reverted.map(h => h.id), ['A']);
  assert.deepEqual(out.stuck.map(s => s.h.id), ['B']);
});

test('저장 함수가 던져도 실패로 받아 되돌린다', async () => {
  const w = world();
  w.deps.savePlan = async () => { throw new Error('net'); };
  const out = await renumberFollow(w.deps);
  assert.equal(out.ok, false);
  assert.deepEqual(out.reverted.map(h => h.id), ['A', 'B']);
});
