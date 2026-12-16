/* ══════════════════════════════════════════════════════════════
   db/apply-order.js — 전시 참가기업 «신청순»(exhibitors.apply_order) 매기기 정본

   전에는 화면 «참가기업 추가» 창만 번호를 붙여, 불러오기·참가 확정·컨택 목표 달성으로 들어온 기업은 번호가 없었다.
   이제 번호는 여기서만 붙인다(오너 12-16 B안) — /api/data 저장(routes/data.js)이 부르고,
   exhibitors에 직접 INSERT하는 스크립트는 넣은 뒤 같은 트랜잭션에서 settleApplyOrders(client, new Map(), ids)를 부른다.

   - 협력사(scope='book')·취소·리스트에서 뺀 기업은 번호를 받지 않는다. 그렇게 바뀌면 비운다.
   - 되돌아오면 비우기 전 번호를 돌려준다. 그 사이 같은 행사의 다른 기업이 쓰고 있으면 다음 번호를 준다.
     비우기 전 번호는 작업 기록(activity_log.link의 before.apply_order)에서 찾는다 — 화면이 비울 때마다 남긴다(새 칸 없음).
   - 다음 번호 = 그 행사에서 쓰인 가장 큰 번호 + 1. 빠진 번호를 당겨 채우지 않는다(이미 있는 번호는 바뀌지 않는다).
   - 새로 들어오거나 «대상↔비대상»이 실제로 바뀐 줄만 손댄다 — 옛 행사의 번호 없는 줄은 다른 칸을 고쳐도 그대로다.
══════════════════════════════════════════════════════════════ */
const OFF = ['취소', '제외'];   // '제외' = 전시 기업 리스트에서 뺌(js/domain/exh-scope.js REMOVED)
const takesOrder = (x) => !OFF.includes(String(x.status || '').trim()) && String(x.scope || '').trim() !== 'book';
const blank = (v) => !String(v ?? '').trim();

async function readOrders(client, ids) {
  const list = ids.filter(Boolean);
  if (!list.length) return new Map();
  const { rows } = await client.query('SELECT id, event_id, status, scope, apply_order FROM exhibitors WHERE id = ANY($1::text[])', [list]);
  return new Map(rows.map((r) => [r.id, r]));
}

/* 취소·빼기·협력사로 바꾸며 비워진 마지막 번호. 사람이 번호 칸만 지운 기록은 세지 않는다 */
async function lastOrder(client, id) {
  const { rows } = await client.query(
    "SELECT link FROM activity_log WHERE strpos(link, $1) > 0 AND strpos(link, '\"apply_order\"') > 0 ORDER BY ts DESC", [JSON.stringify(String(id))]);
  for (const r of rows) {
    let x;
    try { x = JSON.parse(r.link); } catch (e) { continue; }   // 잘린 옛 기록 — 읽을 값이 없으니 다음 기록을 본다
    const b = x.before || {}, a = x.after || {};
    if (x.table === 'exhibitors' && String(x.id) === String(id) && ('status' in a || 'scope' in a) && blank(a.apply_order) && !blank(b.apply_order)) return String(b.apply_order).trim();
  }
  return '';
}

/* before = 저장하기 전에 읽은 readOrders. 돌려주는 값 { id: 새 번호 또는 '' } — 바뀐 줄만 */
async function settleApplyOrders(client, before, ids) {
  const now = await readOrders(client, ids);
  const give = [], out = {};
  for (const id of ids) {
    const x = now.get(id);
    if (!x) continue;
    const was = before.get(id);
    if (was && takesOrder(was) === takesOrder(x)) continue;
    if (!takesOrder(x)) { if (!blank(x.apply_order)) out[id] = ''; } else if (blank(x.apply_order)) give.push(x);
  }
  for (const ev of [...new Set(give.map((x) => x.event_id || ''))].sort()) {
    // 같은 행사에 두 사람이 동시에 넣어도 같은 번호를 받지 않게 — 트랜잭션이 끝날 때까지 줄을 세운다
    await client.query("SELECT pg_advisory_xact_lock(hashtext('exhibitors.apply_order:' || $1))", [ev]);
    const { rows } = await client.query(
      "SELECT apply_order FROM exhibitors WHERE COALESCE(event_id, '') = $1 AND COALESCE(apply_order, '') <> ''", [ev]);
    const used = new Set(rows.map((r) => String(r.apply_order).trim()));
    const mine = give.filter((x) => (x.event_id || '') === ev);
    for (const x of mine.filter((r) => before.has(r.id))) {   // 새로 넣은 줄은 돌려줄 번호가 없다
      const was = await lastOrder(client, x.id);
      if (was && !used.has(was)) { out[x.id] = was; used.add(was); }
    }
    let n = Math.max(0, ...[...used].filter((v) => /^[0-9]{1,6}$/.test(v)).map(Number));
    mine.filter((x) => !(x.id in out)).forEach((x) => { out[x.id] = String(++n); });
  }
  for (const [id, no] of Object.entries(out)) await client.query('UPDATE exhibitors SET apply_order = $1 WHERE id = $2', [no, id]);
  return out;
}

module.exports = { takesOrder, readOrders, settleApplyOrders };
