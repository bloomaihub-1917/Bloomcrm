/* ══════════════════════════════════════════════════════════════
   domain/booth-renum.js — 배치도 칸 번호를 바꿀 때 그 칸을 쓰는 기업 번호를 따라 바꾸는 순서
   (exh-floor-plan.js fpSetBooth가 쓴다. 저장·되돌리기는 부르는 쪽이 넘겨 준다 — 화면 없이 node로 시험하려고)

   도면과 기업 번호가 어긋나지 않게(리뷰 2차 12-24):
     1) 기업 번호를 먼저 모두 저장한다.
     2) 모두 새 번호가 됐을 때만 도면 번호를 저장한다.
     3) 한 곳이라도 못 했거나 도면 저장이 실패하면, 새 번호가 된 기업을 옛 번호로 되돌린다.
        그 사이 다른 사람이 그 기업 번호를 바꿨으면 덮지 않는다(changed).
     4) 되돌리기도 못 한 기업은 stuck — 부르는 쪽이 닫기 전까지 남는 알림으로 보인다.

   follow: [{ id, prev, next, ... }]
   apply(h)     → 기업 번호를 h.next로 저장(결과 r). 성공 여부는 current로 다시 읽어 판단한다
                  (충돌 창에서 «덮어쓰기»를 고르면 r은 충돌이어도 새 번호가 들어가 있다)
   current(id)  → 그 기업의 지금 번호(화면 값)
   savePlan()   → 도면에 새 번호 저장 → { ok, r? }
   revert(h)    → 옛 번호로 되돌리기 → 'ok' | 'changed' | { fail: r } (changed는 { changed: 지금 번호 }도 된다)
═══════════════════════════════════════════════════════════════ */
const norm = (v) => String(v ?? '').trim();

export async function renumberFollow({ follow, apply, current, savePlan, revert }){
  const res = await Promise.all(follow.map(async (h) => {
    let r;
    try { r = await apply(h); } catch(e){ r = { ok: false, error: String(e && e.message || e) }; }
    return { h, r, done: norm(current(h.id)) === norm(h.next) };
  }));
  const failed = res.filter(x => !x.done).map(({ h, r }) => ({ h, r, now: norm(current(h.id)) }));
  const saved = res.filter(x => x.done).map(x => x.h);

  let plan = null;
  if(!failed.length){
    try { plan = await savePlan(); } catch(e){ plan = { ok: false, r: { error: String(e && e.message || e) } }; }
    if(plan && plan.ok) return { ok: true, saved, failed: [], plan, reverted: [], changed: [], stuck: [] };
  }

  /* 되돌리기 — 하나씩(같은 기업을 두 번 보내지 않게). 남이 바꾼 값은 덮지 않는다 */
  const reverted = [], changed = [], stuck = [];
  for(const h of saved){
    let v;
    try { v = await revert(h); } catch(e){ v = { fail: { error: String(e && e.message || e) } }; }
    if(v === 'ok') reverted.push(h);
    else if(v === 'changed' || (v && 'changed' in v)) changed.push({ h, now: norm(v && v.changed !== undefined ? v.changed : current(h.id)) });
    else stuck.push({ h, r: v && v.fail, now: norm(current(h.id)) });
  }
  return { ok: false, saved, failed, plan, reverted, changed, stuck };
}
