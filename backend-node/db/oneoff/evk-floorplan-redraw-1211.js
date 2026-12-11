/* ══════════════════════════════════════════════════════════════
   evk-floorplan-redraw-1211.js — EVK 배치도를 새 도면(2026-12-11)대로 다시 그린다

   새 도면: «layout 1211-2전시장-fixed.pdf»·«layout 1211-3전시장-fixed.pdf»(바로 세운 것, 최신 정본).
   PDF는 글자 없는 선 도면이라 3×3 부스 칸(18.9pt 네모)을 좌표로 뽑아 아래 NEW에 적었다(1m = 6.3pt).
   도면 테두리 = 홀 안쪽 벽. 칸 좌표(m)는 그 테두리 왼쪽 위에서 잰 값이다.
     FP-EVK-H2  SETEC 2홀(제2전시실)  39 × 39.5m   64칸
     FP-EVK-H3  SETEC 3홀(제3전시실)  61 × 51m    122칸

   번호(오너: 번호가 바뀌어도 괜찮음) — 2홀 201~, 3홀 301~
     ① 벽 쪽 줄을 시계 방향으로: 위 줄(왼→오) → 오른쪽 줄(위→아래) → 아래 줄(오→왼) → 왼쪽 줄(아래→위)
     ② 가운데 섬: 위 줄 섬부터 왼→오, 섬 안은 줄마다 왼→오
     → 한 섬·한 줄의 칸은 번호가 이어진다(«404-409»처럼 범위로 적을 수 있다).

   배정 옮기기 — exhibitors.booth_no가 정본이다(배치도에 따로 적지 않는다). 칸 번호가 바뀌면 기업 번호도
   «새 도면의 같은 자리» 번호로 함께 바꾼다. 같은 자리 = 같은 섬(섬 줄·순서)의 같은 칸(칸 줄·순서),
   벽 쪽 줄이면 같은 벽의 같은 순번. 짝이 없거나 범위가 끊기면 멈추고 «손으로» 표시한다.
   칸의 상태(보류·주최측·배정불가)·메모도 같은 자리로 옮긴다.

   밑그림 — <DATA>/bg/FP-EVK-H2.png·FP-EVK-H3.png(도면 테두리대로 자른 PNG)를 floor_plan_images에 넣고
   bg_url을 건다. floor_plan_images 표가 없으면(마이그레이션 전) 칸만 하고 밑그림은 건너뛴다고 알린다.

     node db/oneoff/evk-floorplan-redraw-1211.js                       dry run — SELECT만. 계획을 <DATA>/plan.json에
     node db/oneoff/evk-floorplan-redraw-1211.js --apply --expect N    저장. N = 번호가 바뀌는 기업 수(dry run이 알려 줌).
                                                                       계획이 dry run과 하나라도 다르면 멈춤. 저장 직전 <DATA>/backup-*.json
     node db/oneoff/evk-floorplan-redraw-1211.js --rollback            되돌리기 미리 보기(ROLLBACK) — 가장 최근 백업
     node db/oneoff/evk-floorplan-redraw-1211.js --rollback --apply    되돌리기 저장
   DATA 기본값은 아래, 바꾸려면 EVK_FP_DATA=…  (백업·계획 JSON은 저장소 밖에 둔다)
══════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');

const EVENT = 'EVK';
const DATA = process.env.EVK_FP_DATA || 'C:/Users/cdaky/.orca/bots/crm-2/data/evk-layout-1211';
const BY = 'db/oneoff/evk-floorplan-redraw-1211.js';
const NOTE = '2026-12-11 새 도면(layout 1211, PDF 벡터에서 칸 좌표) — 테두리 = 홀 안쪽 벽';

/* 새 도면 — [x, y](m, 칸 왼쪽 위), 칸은 모두 3×3 */
const NEW = {
  'FP-EVK-H2': {
    width: 39, height: 39.5, start: 201,
    zones: [{ label: '세미나', x: 1.2, y: 1.3, w: 12.4, h: 12.4 }],
    cells: [[13.6,1.3],[16.6,1.3],[19.6,1.3],[22.6,1.3],[25.6,1.3],[28.6,1.3],[31.6,1.3],[34.6,5.7],[16.6,8.7],[19.6,8.7],[25.6,8.7],[28.6,8.7],[34.6,8.7],[16.6,11.7],[19.6,11.7],[25.6,11.7],[28.6,11.7],[34.6,11.7],[1.2,13.7],[34.6,14.7],[1.2,16.7],[7.6,17.6],[10.6,17.6],[16.6,17.7],[19.6,17.7],[25.6,17.7],[28.6,17.7],[34.6,17.7],[1.2,19.7],[7.6,20.6],[10.6,20.6],[16.6,20.7],[19.6,20.7],[25.6,20.7],[28.6,20.7],[34.6,20.7],[1.2,22.7],[34.6,23.7],[1.2,25.7],[7.6,26.6],[10.6,26.6],[16.6,26.6],[19.6,26.6],[25.6,26.6],[28.6,26.6],[34.6,26.7],[1.2,28.7],[7.6,29.6],[10.6,29.6],[16.6,29.6],[19.6,29.6],[25.6,29.6],[28.6,29.6],[1.2,31.7],[34.6,32.7],[1.2,34.7],[9.1,35.6],[12.1,35.6],[15.1,35.6],[18.1,35.6],[21.1,35.6],[24.1,35.6],[27.1,35.6],[34.6,35.7]],
  },
  'FP-EVK-H3': {
    width: 61, height: 51, start: 301,
    zones: [
      { label: '무대', x: 2.6, y: 4.0, w: 14.4, h: 4.8 },
      { label: '공연장', x: 2.6, y: 10.0, w: 14.4, h: 9.2 },
      { label: '용도 미정', x: 1.0, y: 20.4, w: 3, h: 9 },
      { label: '용도 미정', x: 5.0, y: 20.4, w: 9, h: 3 },
    ],
    cells: [[23.1,2.0],[26.1,2.0],[29.1,2.0],[32.1,2.0],[35.1,2.0],[38.1,2.0],[41.1,2.0],[44.1,2.0],[50.0,2.0],[53.0,2.0],[56.0,5.0],[22.1,8.0],[25.1,8.0],[31.1,8.0],[34.1,8.0],[37.1,8.0],[43.1,8.0],[46.1,8.0],[49.1,8.0],[56.0,8.0],[22.1,11.0],[25.1,11.0],[31.1,11.0],[34.1,11.0],[37.1,11.0],[43.1,11.0],[46.1,11.0],[49.1,11.0],[56.0,11.0],[56.0,14.0],[22.1,17.0],[25.1,17.0],[31.1,17.0],[34.1,17.0],[37.1,17.0],[43.1,17.0],[46.1,17.0],[49.1,17.0],[56.0,17.0],[22.1,20.0],[25.1,20.0],[31.1,20.0],[34.1,20.0],[37.1,20.0],[43.1,20.0],[46.1,20.0],[49.1,20.0],[56.0,20.0],[56.0,23.0],[56.0,26.0],[7.1,27.5],[10.1,27.5],[13.1,27.5],[19.1,27.5],[22.1,27.5],[25.1,27.5],[31.1,27.5],[34.1,27.5],[37.1,27.5],[43.1,27.5],[46.1,27.5],[49.1,27.5],[56.0,29.0],[7.1,30.5],[10.1,30.5],[13.1,30.5],[19.1,30.5],[22.1,30.5],[25.1,30.5],[31.1,30.5],[34.1,30.5],[37.1,30.5],[43.1,30.5],[46.1,30.5],[49.1,30.5],[56.0,32.0],[1.1,34.7],[56.0,35.0],[7.1,36.5],[10.1,36.5],[13.1,36.5],[19.1,36.5],[22.1,36.5],[25.1,36.5],[31.1,36.5],[34.1,36.5],[37.1,36.5],[43.1,36.5],[46.1,36.5],[49.1,36.5],[1.1,37.7],[56.0,38.0],[7.1,39.5],[10.1,39.5],[13.1,39.5],[19.1,39.5],[22.1,39.5],[25.1,39.5],[31.1,39.5],[34.1,39.5],[37.1,39.5],[43.1,39.5],[46.1,39.5],[49.1,39.5],[1.1,40.7],[56.0,41.0],[1.1,43.7],[56.0,44.0],[1.1,46.7],[4.1,46.7],[7.1,46.7],[10.1,46.7],[13.1,46.7],[19.1,46.7],[22.1,46.7],[25.1,46.7],[28.1,46.7],[31.1,46.7],[34.1,46.7],[37.1,46.7],[42.1,46.7],[56.0,47.0]],
  },
};
const EXPECT_CELLS = { 'FP-EVK-H2': 64, 'FP-EVK-H3': 122 };

/* ── 자리 읽기 — 옛 도면·새 도면에 같은 규칙을 써서 «같은 자리»를 짝짓는다 ── */
const WALL = 2.5;   // 벽에서 이만큼 안에 붙은 칸은 벽 쪽 줄
const TOL = 0.25;   // 칸이 붙어 있다고 볼 틈
const touch = (a, b) => {
  const sideBySide = Math.abs(a.y - b.y) < TOL && (Math.abs(a.x + a.w - b.x) < TOL || Math.abs(b.x + b.w - a.x) < TOL);
  const stacked = Math.abs(a.x - b.x) < TOL && (Math.abs(a.y + a.h - b.y) < TOL || Math.abs(b.y + b.h - a.y) < TOL);
  return sideBySide || stacked;
};
/* 값들을 TOL 안에서 묶어 차례를 매긴다(17.6과 17.7은 같은 줄) */
function bands(vals, tol){
  const s = [...new Set(vals)].sort((a, b) => a - b);
  const out = [];
  s.forEach((v) => { if (!out.length || v - out[out.length - 1][0] > tol) out.push([v]); else out[out.length - 1].push(v); });
  return (v) => out.findIndex((g) => g.some((u) => Math.abs(u - v) < 1e-9));
}

/* cells [{x,y,w,h,...}] → 같은 순서로 [{side, key, order}] — order는 번호 매길 차례 */
function readPlaces(cells, W, H){
  const out = cells.map((c) => ({ c }));
  out.forEach((o) => {
    const { x, y, w, h } = o.c;
    const d = { top: y, bottom: H - (y + h), right: W - (x + w), left: x };
    o.side = d.top < WALL ? 'top' : d.bottom < WALL ? 'bottom' : d.right < WALL ? 'right' : d.left < WALL ? 'left' : null;
    if (o.side === 'top') o.t = x;
    else if (o.side === 'right') o.t = W + y;
    else if (o.side === 'bottom') o.t = W + H + (W - x);
    else if (o.side === 'left') o.t = 2 * W + H + (H - y);
  });
  /* 벽 쪽 — 시계 방향 차례, 같은 벽 안 순번이 자리 열쇠 */
  const walls = out.filter((o) => o.side).sort((a, b) => a.t - b.t);
  const perSide = {};
  walls.forEach((o) => { perSide[o.side] = (perSide[o.side] || 0) + 1; o.key = `W:${o.side}:${perSide[o.side]}`; });
  /* 섬 — 붙은 칸끼리 묶고, 섬 줄(위 y)·섬 순서(왼 x)·칸 줄·칸 순서 */
  const rest = out.filter((o) => !o.side);
  const comp = new Map();
  let n = 0;
  rest.forEach((o) => {
    if (comp.has(o)) return;
    const id = n++; const st = [o]; comp.set(o, id);
    while (st.length) { const a = st.pop(); rest.forEach((b) => { if (!comp.has(b) && touch(a.c, b.c)) { comp.set(b, id); st.push(b); } }); }
  });
  const islands = [...Array(n)].map((_, i) => rest.filter((o) => comp.get(o) === i));
  const box = islands.map((g) => ({ g, y0: Math.min(...g.map((o) => o.c.y)), x0: Math.min(...g.map((o) => o.c.x)) }));
  const rowOf = bands(box.map((b) => b.y0), 3);
  box.forEach((b) => { b.r = rowOf(b.y0); });
  box.sort((a, b) => a.r - b.r || a.x0 - b.x0);
  const colIn = {};
  const islandOrder = [];
  box.forEach((b) => {
    const k = (colIn[b.r] = (colIn[b.r] || 0) + 1);
    const ry = bands(b.g.map((o) => o.c.y), TOL), rx = bands(b.g.map((o) => o.c.x), TOL);
    b.g.forEach((o) => { o.i = ry(o.c.y); o.j = rx(o.c.x); o.key = `I:${b.r + 1}:${k}:${o.i + 1}:${o.j + 1}`; });
    b.g.sort((p, q) => p.i - q.i || p.j - q.j).forEach((o) => islandOrder.push(o));
  });
  [...walls, ...islandOrder].forEach((o, k) => { o.order = k; });
  return out;
}

/* 새 도면 칸 — 번호까지 매긴 [{no,x,y,w,h}]와 자리 열쇠 */
function buildNew(id){
  const def = NEW[id];
  const cells = def.cells.map(([x, y]) => ({ x, y, w: 3, h: 3 }));
  const places = readPlaces(cells, def.width, def.height);
  places.sort((a, b) => a.order - b.order).forEach((o, k) => { o.c.no = String(def.start + k); });
  const booths = places.map((o) => o.c);   // 번호 순 — 칸 상태·메모를 옮겨 붙일 수 있게 같은 객체
  return { id, ...def, booths, keyOf: new Map(places.map((o) => [o.key, o.c])), placeOf: new Map(places.map((o) => [o.c.no, o])) };
}

/* 기업 부스 번호 읽기 — 화면 parseBooth와 같은 꼴: 12 / 12-14 */
function boothNos(raw){
  const t = String(raw || '').trim();
  if (!t) return { kind: 'empty', nos: [] };
  if (/^\d+$/.test(t)) return { kind: 'single', nos: [t] };
  const m = t.match(/^(\d+)\s*[-~]\s*(\d+)$/);
  if (m && +m[2] >= +m[1] && +m[2] - +m[1] < 50) return { kind: 'range', nos: Array.from({ length: +m[2] - +m[1] + 1 }, (_, k) => String(+m[1] + k)) };
  return { kind: 'other', nos: [t] };
}
const parseArr = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

/* ── 계획 — SELECT만 ── */
async function buildPlan(client){
  const ids = Object.keys(NEW);
  const rows = (await client.query(`SELECT * FROM floor_plans WHERE id = ANY($1) ORDER BY id`, [ids])).rows;
  const problems = [];
  ids.forEach((id) => { if (!rows.find((r) => r.id === id)) problems.push(`${id} 도면이 없어요`); });
  rows.forEach((r) => { if (r.event_id !== EVENT) problems.push(`${r.id}의 행사가 ${r.event_id}예요(EVK 아님)`); });
  const imgTable = !!(await client.query(`SELECT to_regclass('floor_plan_images') t`)).rows[0].t;
  const bgFiles = Object.fromEntries(ids.map((id) => [id, path.join(DATA, 'bg', `${id}.png`)]));

  const plans = ids.map((id) => {
    const nw = buildNew(id);
    const old = rows.find((r) => r.id === id) || {};
    const oldBooths = parseArr(old.booths);
    const oldPlaces = readPlaces(oldBooths, +old.width || 0, +old.height || 0);
    const oldByNo = new Map(oldPlaces.map((o) => [String(o.c.no).trim(), o]));
    /* 칸 상태·메모 옮기기 */
    const carried = [];
    oldPlaces.filter((o) => o.c.state || o.c.memo).forEach((o) => {
      const to = nw.keyOf.get(o.key);
      if (to) { if (o.c.state) to.state = o.c.state; if (o.c.memo) to.memo = o.c.memo; }
      carried.push({ from: o.c.no, to: to ? to.no : null, state: o.c.state || '', memo: o.c.memo || '' });
    });
    if (nw.booths.length !== EXPECT_CELLS[id]) problems.push(`${id} 새 칸 ${nw.booths.length} ≠ ${EXPECT_CELLS[id]}`);
    const nos = new Set(); nw.booths.forEach((b) => { if (nos.has(b.no)) problems.push(`${id} 번호 겹침 ${b.no}`); nos.add(b.no); });
    const bgPath = bgFiles[id];
    const bg = fs.existsSync(bgPath) ? fs.readFileSync(bgPath) : null;
    return {
      id, name: old.name, oldCount: oldBooths.length, newCount: nw.booths.length,
      old: { width: old.width, height: old.height }, new: { width: nw.width, height: nw.height },
      booths: nw.booths.map(({ no, x, y, w, h, state, memo }) => ({ no, x, y, w, h, ...(state ? { state } : {}), ...(memo ? { memo } : {}) })),
      zones: nw.zones, carried,
      bg: bg ? { file: path.basename(bgPath), bytes: bg.length, sha: require('crypto').createHash('sha1').update(bg).digest('hex').slice(0, 12) } : null,
      oldByNo, newKeyOf: nw.keyOf, newPlaceOf: nw.placeOf,
    };
  });

  /* 기업 — EVK에서 부스 번호가 있는 곳 전부(상태 상관없이) */
  const exh = (await client.query(`SELECT id, company_name, status, booth_no, booth_floor, booth_qty, booth_confirmed, booth_confirmed_at
    FROM exhibitors WHERE event_id = $1 AND COALESCE(booth_no,'') <> '' ORDER BY booth_no`, [EVENT])).rows;
  const moves = exh.map((x) => {
    const p = boothNos(x.booth_no);
    const row = { id: x.id, company: x.company_name || '', status: x.status || '', confirmed: x.booth_confirmed === 'yes' || !!x.booth_confirmed_at,
      qty: x.booth_qty || '', floor: x.booth_floor || '', from: String(x.booth_no).trim() };
    const hits = p.nos.map((no) => { for (const pl of plans) { const o = pl.oldByNo.get(no); if (o) return { pl, o }; } return null; });
    if (p.kind === 'other' || hits.some((h) => !h)) {
      row.to = null; row.why = '옛 배치도에 없는 번호 — 그대로 둠';
      /* 옛 도면 밖 번호가 새 번호와 우연히 겹치면 새 칸에 엉뚱하게 붙는다 */
      if (p.nos.some((no) => plans.some((pl) => pl.booths.some((b) => b.no === no)))) row.warn = '새 도면에 같은 번호 칸이 생겨요 — 손으로 확인';
      return row;
    }
    const tos = hits.map(({ pl, o }) => ({ hall: pl.id, key: o.key, no: (pl.newKeyOf.get(o.key) || {}).no }));
    row.hall = [...new Set(tos.map((t) => t.hall))].join(',');
    row.keys = tos.map((t) => t.key);
    if (tos.some((t) => !t.no)) { row.to = null; row.why = `새 도면에 같은 자리가 없어요(${tos.filter((t) => !t.no).map((t) => t.key).join(', ')}) — 손으로`; return row; }
    const ns = tos.map((t) => +t.no).sort((a, b) => a - b);
    const run = ns.every((v, k) => k === 0 || v === ns[k - 1] + 1);
    if (!run) { row.to = null; row.why = `새 번호가 이어지지 않아요(${ns.join(',')}) — 손으로`; return row; }
    row.to = ns.length > 1 ? `${ns[0]}-${ns[ns.length - 1]}` : String(ns[0]);
    return row;
  });
  /* 새 번호가 둘 이상 기업에서 겹치는지(공동 부스가 아니었는데 겹치면 문제) */
  const taken = new Map();
  moves.forEach((m) => { if (m.to) boothNos(m.to).nos.forEach((n) => taken.set(n, [...(taken.get(n) || []), m.id])); });
  [...taken].filter(([, v]) => v.length > 1).forEach(([n, v]) => {
    const was = new Set(moves.filter((m) => v.includes(m.id)).map((m) => m.from));
    if (was.size > 1) problems.push(`새 번호 ${n}에 서로 다른 자리였던 기업 ${v.length}곳이 모여요`);
  });
  const change = moves.filter((m) => m.to && m.to !== m.from);
  const manual = moves.filter((m) => !m.to && !m.why.startsWith('옛 배치도에 없는'));
  if (manual.length) problems.push(`손으로 정할 기업 ${manual.length}곳 — 표를 보세요`);
  return { at: new Date().toISOString(), plans, moves, change: change.length, imgTable, problems };
}

/* plan.json에 남기는 꼴(비교용) — Map은 빼고, 기업은 id·번호만(이름은 화면 표에만) */
const planDigest = (plan) => ({
  plans: plan.plans.map((p) => ({ id: p.id, newCount: p.newCount, booths: p.booths, zones: p.zones, bg: p.bg, carried: p.carried, new: p.new })),
  moves: plan.moves.map((m) => ({ id: m.id, from: m.from, to: m.to })), change: plan.change, imgTable: plan.imgTable,
});

function printPlan(plan){
  console.log('\n── 도면 ──');
  plan.plans.forEach((p) => {
    console.log(`  ${p.id} ${p.name || ''}: ${p.old.width}×${p.old.height}m ${p.oldCount}칸 → ${p.new.width}×${p.new.height}m ${p.newCount}칸 (${p.booths[0].no}~${p.booths[p.booths.length - 1].no})`
      + ` · 구역 ${p.zones.map((z) => z.label).join('·')} · 밑그림 ${p.bg ? `${p.bg.file} ${(p.bg.bytes / 1024).toFixed(0)}KB` : '파일 없음'}`);
    p.carried.forEach((c) => console.log(`    칸 상태·메모 옮김 ${c.from} → ${c.to || '(자리 없음)'} ${c.state} ${c.memo}`));
  });
  console.log(`  밑그림 표(floor_plan_images): ${plan.imgTable ? '있음 — 함께 넣음' : '없음 — 마이그레이션 전이라 밑그림은 건너뜀(칸만)'}`);
  console.log('\n── 기업 부스 번호 (EVK, 번호 있는 곳 전부) ──');
  console.log('  기업 | 상태 | 확정 | 수량 | 지금 번호 | 새 번호 | 자리');
  plan.moves.forEach((m) => console.log(`  ${m.company} | ${m.status} | ${m.confirmed ? '확정' : '미정'} | ${m.qty} | ${m.from} | ${m.to || '—'} | ${(m.keys || []).join(' ')}${m.why ? ' · ' + m.why : ''}${m.warn ? ' · ⚠ ' + m.warn : ''}`));
  console.log(`  → 번호가 바뀌는 기업 ${plan.change}곳`);
  if (plan.problems.length) console.log(`\n⚠ 문제:\n  ${plan.problems.join('\n  ')}`);
}

/* ── 쓰기 — 한 트랜잭션 안. 바꾸기 전 값을 backup으로 돌려준다 ── */
async function write(client, plan){
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const backup = { at: new Date().toISOString(), by: BY, plans: [], images: [], exhibitors: [] };
  for (const p of plan.plans) {
    const old = (await client.query(`SELECT * FROM floor_plans WHERE id = $1 FOR UPDATE`, [p.id])).rows[0];
    backup.plans.push(old);
    let bgUrl = old.bg_url || '';
    if (plan.imgTable && p.bg) {
      const prev = (await client.query(`SELECT * FROM floor_plan_images WHERE plan_id = $1`, [p.id])).rows[0];
      backup.images.push({ plan_id: p.id, prev: prev || null });
      const data = fs.readFileSync(path.join(DATA, 'bg', p.bg.file)).toString('base64');
      const at = new Date().toISOString();
      await client.query(`INSERT INTO floor_plan_images (plan_id, event_id, file, content_type, data, size, px_w, px_h, updated_at, author_email)
        VALUES ($1,$2,$3,'image/png',$4,$5,$6,$7,$8,$9)
        ON CONFLICT (plan_id) DO UPDATE SET event_id=$2, file=$3, content_type='image/png', data=$4, size=$5, px_w=$6, px_h=$7, updated_at=$8, author_email=$9`,
        [p.id, EVENT, `layout 1211 (${p.id}) → PNG`, data, p.bg.bytes, Math.round(p.new.width * 24), Math.round(p.new.height * 24), at, BY]);
      bgUrl = `/api/floor-plans/${encodeURIComponent(p.id)}/bg?v=${Date.parse(at)}`;
    }
    const r = await client.query(`UPDATE floor_plans SET width=$2, height=$3, booths=$4, zones=$5, bg_url=$6, note=$7, updated_at=$8, updated_by=$9
      WHERE id = $1 AND event_id = $10`,
      [p.id, String(p.new.width), String(p.new.height), JSON.stringify(p.booths), JSON.stringify(p.zones), bgUrl, NOTE, today, BY, EVENT]);
    if (r.rowCount !== 1) throw new Error(`${p.id} 도면을 못 고쳤어요(${r.rowCount}줄)`);
  }
  for (const m of plan.moves.filter((x) => x.to && x.to !== x.from)) {
    const was = (await client.query(`SELECT updated_at FROM exhibitors WHERE id = $1`, [m.id])).rows[0] || {};
    const r = await client.query(`UPDATE exhibitors SET booth_no = $3, updated_at = $4 WHERE id = $1 AND event_id = $5 AND booth_no = $2`,
      [m.id, m.from, m.to, today, EVENT]);
    if (r.rowCount !== 1) throw new Error(`${m.id}: 부스 번호가 dry run 뒤에 바뀌었어요(${m.from}) — 멈춥니다`);
    backup.exhibitors.push({ id: m.id, from: m.from, to: m.to, updated_at: was.updated_at ?? null });
  }
  return backup;
}

/* 백업대로 되돌린다 */
async function undo(client, b){
  for (const x of b.exhibitors) {
    const r = await client.query(`UPDATE exhibitors SET booth_no = $2, updated_at = $4 WHERE id = $1 AND booth_no = $3`, [x.id, x.from, x.to, x.updated_at]);
    console.log(`  기업 ${x.id}: ${x.to} → ${x.from}${r.rowCount ? '' : ' (그새 번호가 또 바뀌어 건너뜀 — 손으로 확인)'}`);
  }
  for (const im of b.images) {
    if (im.prev) {
      const v = im.prev;
      await client.query(`UPDATE floor_plan_images SET event_id=$2, file=$3, content_type=$4, data=$5, size=$6, px_w=$7, px_h=$8, updated_at=$9, author_email=$10 WHERE plan_id=$1`,
        [v.plan_id, v.event_id, v.file, v.content_type, v.data, v.size, v.px_w, v.px_h, v.updated_at, v.author_email]);
    } else await client.query(`DELETE FROM floor_plan_images WHERE plan_id = $1`, [im.plan_id]);
    console.log(`  밑그림 ${im.plan_id}: ${im.prev ? '예전 그림으로' : '지움'}`);
  }
  for (const o of b.plans) {
    await client.query(`UPDATE floor_plans SET width=$2, height=$3, booths=$4, zones=$5, bg_url=$6, note=$7, updated_at=$8, updated_by=$9 WHERE id=$1`,
      [o.id, o.width, o.height, o.booths, o.zones, o.bg_url, o.note, o.updated_at, o.updated_by]);
    console.log(`  도면 ${o.id}: 예전 칸 ${parseArr(o.booths).length}개로`);
  }
}

async function main(){
  require('dotenv').config();
  const pool = require('../pool');
  const argv = process.argv.slice(2);
  const has = (f) => argv.includes(f);
  const argOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const MODE = has('--rollback') ? 'rollback' : has('--apply') ? 'apply' : 'dry';
  const PLAN_FILE = path.join(DATA, 'plan.json');
  if (!fs.existsSync(DATA)) fs.mkdirSync(DATA, { recursive: true });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (MODE === 'rollback') {
      const given = argv.find((a) => a.endsWith('.json'));
      const file = given || fs.readdirSync(DATA).filter((f) => /^backup-\d+\.json$/.test(f)).sort().map((f) => path.join(DATA, f)).pop();
      if (!file) throw new Error('백업 파일이 없어요 — 저장(--apply)한 적이 없으면 되돌릴 것도 없어요');
      console.log(`되돌리기 — ${file}`);
      await undo(client, JSON.parse(fs.readFileSync(file, 'utf8')));
      await client.query(has('--apply') ? 'COMMIT' : 'ROLLBACK');
      console.log(has('--apply') ? '✅ 되돌렸어요' : '되돌리기 미리 보기 — 저장 안 함. 저장하려면 --rollback --apply');
      return;
    }
    const plan = await buildPlan(client);
    printPlan(plan);
    if (plan.problems.length) throw new Error('문제가 있어 멈춥니다(위 ⚠)');
    if (MODE === 'dry') {
      await client.query('ROLLBACK');
      fs.writeFileSync(PLAN_FILE, JSON.stringify({ at: plan.at, ...planDigest(plan) }, null, 2));
      console.log(`\ndry run — 아무것도 쓰지 않았어요. 계획: ${PLAN_FILE}`);
      console.log(`다음: ${plan.imgTable ? '' : '(밑그림까지 하려면 node db/migrations/add-floor-plan-images.js 먼저) → '}--apply --expect ${plan.change}`);
      return;
    }
    const expect = Number(argOf('--expect'));
    if (!Number.isInteger(expect)) throw new Error('--apply에는 --expect N(dry run의 «번호가 바뀌는 기업» 수)이 필요해요');
    if (!fs.existsSync(PLAN_FILE)) throw new Error('dry run 계획(plan.json)이 없어요 — 먼저 dry run');
    const saved = JSON.parse(fs.readFileSync(PLAN_FILE, 'utf8')); delete saved.at;
    if (JSON.stringify(saved) !== JSON.stringify(planDigest(plan))) throw new Error('계획이 dry run과 달라요(칸·기업 번호·밑그림 파일·표 유무) — dry run부터 다시');
    if (plan.change !== expect) throw new Error(`번호가 바뀌는 기업 ${plan.change} ≠ --expect ${expect}`);
    const backup = await write(client, plan);
    const file = path.join(DATA, `backup-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(backup, null, 2));
    await client.query('COMMIT');
    console.log(`✅ 저장했어요. 되돌리기용 백업: ${file}`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('\n❌ 멈춤(아무것도 바뀌지 않음):', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

if (require.main === module) main();
module.exports = { NEW, buildNew, readPlaces, boothNos, buildPlan, write, undo, planDigest };
