/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-floor-plan.js — 배치도 — 도면에 부스를 놓고 참가기업을 배정한다

   · 도면(floor_plans)은 행사마다 여러 장(1홀·2홀…). 한 장에 부스 칸 [{no,x,y,w,h}](m)을 둔다.
   · «어느 기업이 어느 부스»는 exhibitors.booth_no가 정본이다. 배치도에서 배정하면 그 칸을
     고치고(patchExh), 부스 현황·인보이스·메일이 같은 값을 쓴다. 배치도에 따로 적지 않는다.
     10-11처럼 범위로 적힌 기업은 10번·11번 칸 모두에 보인다.
   · 밑그림 — 홀 도면 그림(PNG·JPG, PDF는 첫 쪽을 PNG로)을 칸 뒤에 깐다. 자리는 floor_plans.bg_url 하나
     (그림은 서버 floor_plan_images, api/floor-plans.js). 그림은 도면 테두리 (0,0)~(가로,세로 m)에 맞춰 깐다 —
     올릴 때 홀 안쪽 벽을 가로:세로 비율 그대로 골라 자른다. 좌표를 m 단위로 두는 것도 그래서다
     (그림 크기와 상관없이 실제 치수로 맞춘다).

   탭(exh-tab.js)은 이 파일을 import하지 않는다 — window로만 부른다. 읽는 것은 app.js.
═══════════════════════════════════════════════════════════════ */

import { API_BASE_URL, currentUser, exhEvent, getOrgById } from '../../state.js';
import { parseSectors, sectorName } from '../../domain/sectors.js';
import { escAttr, escapeHtml, td } from '../../utils.js';
import { safeFetch } from '../../api.js';
import { saveFloorPlan, deleteFloorPlan } from '../../api/exh-save.js';
import { deletePlanBg, loadPlanBg, planBgError, planBgSrc, savePlanBg } from '../../api/floor-plans.js';
import { loadPdfjs } from '../../shared/pdfjs.js';
import { activeExhibitors, boothQtyInfo } from './exh-calc.js';
import { exhNames, exhLocked, isNoBooth, parseBooth, patchExh, boothSortKey, boothTypeText, saveExhibitor, refreshExhViews, logExhEdit, setExhLockEv, exhLockEv } from '../../modules/exh-tab.js';
import { renumberFollow } from '../../domain/booth-renum.js';
import { boothParts, boothCellNos, boothHasCell, composeBoothNo, boothDraftCells, boothOverlap, renumberBooth } from '../../domain/booth-no.js';

const GRID = 0.5;            // 끌어 놓을 때 맞추는 눈금(m)
const AISLE = 3;            // 이동 동선(통로) 폭(m) — 부스 줄 사이를 이만큼 띄운다
/* 부스 상태 — 색 하나에 뜻 하나.
   · 확정·미정은 기업 쪽 값(진행현황의 «부스 배정 확정» = booth_confirmed/booth_confirmed_at)에서 읽는다.
     배치도에서 바꾸면 진행현황 체크도 같이 바뀐다 — 따로 적지 않는다.
   · 빈 부스·보류·주최측·배정불가는 칸 쪽 값(booths[].state)이다. 기업이 없을 때의 쓰임새다. */
export const BOOTH_STATES = {
  confirmed: { label: '확정',     fill: 'var(--ad)', stroke: 'var(--a)',  note: '배정 확정 — 진행현황 «부스 배정 확정»이 켜진 기업' },
  pending:   { label: '미정',     fill: 'var(--yb)', stroke: 'var(--am)', note: '기업은 넣었지만 아직 확정 전' },
  empty:     { label: '빈 부스',  fill: 'var(--W)',  stroke: 'var(--i4)', note: '아무도 없는 칸', dash: true },
  hold:      { label: '보류',     fill: 'var(--pb)', stroke: 'var(--pu)', note: '협의 중인 기업·스폰서 몫으로 잡아 둔 칸 — 메모에 누구 몫인지', dash: true },
  org:       { label: '주최측',   fill: 'var(--i7)', stroke: 'var(--i3)', note: '사무국·홍보관·라운지처럼 주최측이 쓰는 칸' },
  blocked:   { label: '배정불가', fill: 'var(--rb)', stroke: 'var(--re)', note: '기둥·소화전·비상구 앞 등 배정할 수 없는 칸' },
};
const isConfirmed = (x) => x.booth_confirmed === 'yes' || !!x.booth_confirmed_at;
function boothState(b, ex){
  if(ex.length) return ex.every(isConfirmed) ? 'confirmed' : 'pending';
  return ['hold', 'org', 'blocked'].includes(b.state) ? b.state : 'empty';
}

const fp = {
  ev: null,                  // 지금 들고 있는 도면이 어느 행사 것인지
  plans: null,               // null = 불러오는 중
  cur: null,                 // 보고 있는 도면 id
  sel: -1,                   // 고른 부스 칸 번호(booths 배열 자리)
  selZ: -1,                  // 고른 구역 번호(zones 배열 자리) — 세미나·컨퍼런스·무대
  pick: null,                // 배정하려고 고른 기업 id — 이 동안 누르는 칸이 draft에 쌓인다
  draft: [],                 // 고르는 중인 칸 번호들(글자). 실제 부스 수만큼 차면 booth_no 하나로 저장
  co: null,                  // 오른쪽 위 기업 카드에 띄운 기업 id(고르기를 끝내도 남아 확정/미정을 마지막에 한 번 누른다)
  undo: null,                // 직전 배정 { id, prev, next } — «되돌리기»
  msg: '',                   // 기업 카드 안내 한 줄(저장했어요·다 찼어요 등)
  zoom: 1,                   // 1 = 화면에 맞춤(스크롤 없이 한눈에). 키우면 그만큼 커지고 스크롤된다
  all: false,                // 모든 홀을 나란히 한눈에
  bg: true,                  // 밑그림 보기(켬/끔) — 올린 그림은 그대로, 화면에서만
  bgPanel: false,            // 밑그림 줄(보기·바꾸기·지우기) 펼침
  q: '',
  alerts: [],                // 닫기 전까지 남는 알림 [{ id, ev, bad, lines }] — 칸 번호 바꾸기가 일부만 저장됐을 때(어느 기업이 어긋났는지).
                             // 그 행사(ev) 배치도에서만 보인다. 다른 행사로 옮겨도 지우지 않아 돌아오면 다시 보인다
  renum: null,               // 칸 번호 + 기업 번호 저장 중 { ev, ov, nv } — «저장하는 중…»도 그 행사에서만
  edit: false,               // «도면 수정» 중일 때만 부스·구역을 끌어 옮긴다. 배치도를 열 때마다 고정(false)으로 돌아간다
};
/* 끌어 옮길 수 있나 — 열람 전용이 아니고 «도면 수정» 중일 때만. 고정 상태에서도 눌러 고르기·배정은 된다 */
const canMove = () => !exhLocked() && fp.edit;
/* 도면 자체를 바꾸는 편집(도면 추가·설정·부스 줄·구역·밑그림·칸 번호/크기·복제·지우기)도 «도면 수정» 중에만(오너 12-24).
   고정 상태에서도 되는 것: 기업 배정·빼기·＋칸·확정, 칸 상태(보류·배정불가 등)·메모, 부스 상세 보기 */
const canEdit = canMove;
/* 테스트 로그인 — 서버 대신 testdata.js의 가짜 도면(api/load.js가 넣어 준다) */
let fixturePlans = null;
export function setFloorPlanFixtures(rows){ fixturePlans = rows || null; fp.ev = null; }

/* ── 불러오기 ── */
async function loadPlans(ev){
  fp.ev = ev; fp.plans = null; fp.sel = -1; fp.pick = null; fp.draft = []; fp.co = null; fp.undo = null; fp.msg = ''; fp.edit = false;
  let rows = [];
  if(fixturePlans) rows = fixturePlans.map(p => ({ ...p }));
  else if(API_BASE_URL && currentUser){
    const r = await safeFetch(API_BASE_URL + '/api/data?sheet=floor_plans', 'floor_plans');
    rows = Array.isArray(r) ? r : [];
  }
  if(fp.ev !== ev) return;   // 그 사이 다른 행사로 옮겼다
  fp.plans = rows.filter(p => p.event_id === ev).map(p => ({
    ...p, booths: parseArr(p.booths), zones: parseArr(p.zones),
  })).sort((a, b) => (+a.sort_order || 0) - (+b.sort_order || 0));
  if(!fp.plans.some(p => p.id === fp.cur)) fp.cur = fp.plans[0]?.id || null;
  fp.all = fp.plans.length > 1;   // 홀이 여럿이면 처음엔 한눈에
  redraw();
}

function parseArr(v){ try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
const curPlan = () => (fp.plans || []).find(p => p.id === fp.cur) || null;

let saveTimer = null;
function savePlan(p, now){
  clearTimeout(saveTimer);
  /* bg_url은 보내지 않는다 — 밑그림 올리기·지우기 때 서버가 고친다(옛 주소로 덮지 않게) */
  const go = () => saveFloorPlan({
    id: p.id, event_id: p.event_id, name: p.name, width: String(p.width), height: String(p.height),
    booths: JSON.stringify(p.booths), zones: JSON.stringify(p.zones || []), sort_order: +p.sort_order || 0,
    note: p.note || '', updated_at: td(), updated_by: currentUser?.email || '',
  });
  if(now) return go();
  saveTimer = setTimeout(go, 600);   // 끌어 옮길 때마다 보내지 않는다
}

/* ── 부스 칸 ↔ 기업 ── */
/* 이 칸 번호를 쓰는 기업들 — 같은 번호(공동 부스)거나 범위(10-11) 안에 든 기업, 쉼표로 떨어진 번호(359, 361) 중 하나인 기업.
   규칙은 domain/booth-no.js(boothHasCell) 한 곳 */
function exhOfBooth(no, all){
  const t = String(no || '').trim();
  if(!t) return [];
  return all.filter(x => boothHasCell(x.booth_no, t));
}
/* 모든 도면의 칸 번호 — 배치도에 없는 번호를 가진 기업을 알리려고 */
function allBoothNos(){
  const s = new Set();
  (fp.plans || []).forEach(p => p.booths.forEach(b => s.add(String(b.no).trim())));
  return s;
}
function onPlan(x, nos){
  return boothCellNos(x.booth_no).some(c => nos.has(c));
}

/* ── 그리기 ── */
export function renderFloorView(){
  /* 다른 보기·탭에서 배치도로 들어올 때는 늘 고정으로 — 배치도를 보던 중 다시 그리는 경우(#fp-root가 이미 있음)는 그대로 */
  if(!document.getElementById('fp-root')) fp.edit = false;
  if(fp.ev !== exhEvent){ loadPlans(exhEvent); }
  return `<div id="fp-root">${fpBody()}</div>`;
}
function redraw(){
  const el = document.getElementById('fp-root');
  if(el) el.innerHTML = fpBody();
}

function fpBody(){
  if(fp.plans === null) return `<div class="sec" style="color:var(--i4);font-size:var(--fs-12)">배치도를 불러오는 중…</div>`;
  const ro = exhLocked();
  const ed = canEdit();
  const tabs = fp.plans.map(p => `<button class="seg-b${p.id === fp.cur && !fp.all ? ' on' : ''}"
      onclick="fpSelPlan('${escAttr(p.id)}')">${escapeHtml(p.name || '도면')} <span style="color:var(--i4)">${p.booths.length}</span></button>`).join('');
  const bar = `<div class="sec sec-bar" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      ${fp.plans.length ? `<div class="seg">${fp.plans.length > 1 ? `<button class="seg-b${fp.all ? ' on' : ''}" onclick="fpAll()" title="모든 홀을 나란히 한눈에">전체</button>` : ''}${tabs}</div>` : ''}
      ${!ro && (ed || !fp.plans.length) ? `<button class="btn bs" onclick="fpAddPlan()">+ 도면 추가</button>` : ''}
      ${curPlan() && !ro && !fp.all ? (fp.edit
        ? `<span class="fp-mode">✎ 도면 수정 중 — 고친 것은 바로 저장돼요</span><button class="btn bs bp" onclick="fpEditMode(false)" title="끝내면 부스·구역이 다시 고정돼요">✓ 수정 완료</button>`
        : `<span class="fp-lock" title="부스·구역은 끌어도 움직이지 않고, 도면 추가·설정·부스 줄·구역·밑그림·칸 번호/크기는 숨겨져 있어요. 눌러서 고르기·배정·확정은 돼요">🔒 부스 고정</span><button class="btn bs" onclick="fpEditMode(true)" title="부스·구역을 옮기거나 도면 추가·설정, 부스 줄·구역 추가, 칸 번호·크기·복제·지우기를 하려면 눌러요">✎ 도면 수정</button>`) : ''}
      ${curPlan() && ed ? `<button class="btn bs" onclick="fpEditPlan()">도면 설정</button>
        <button class="btn bs bp" onclick="fpAddRow()">+ 부스 줄 추가</button>
        <button class="btn bs" onclick="fpAddZone()" title="세미나·컨퍼런스·무대·라운지처럼 부스가 아닌 공간">+ 구역 추가</button>` : ''}
      ${curPlan() && !fp.all ? bgButton(curPlan(), !ed) : ''}
      ${fp.plans.length ? `<button class="btn bs fp-xlsx" id="fp-xlsx-btn" onclick="fpExportXlsx()" title="모든 홀 도면(칸 병합·색)과 부스 목록을 엑셀 한 파일로 받아요 — 고정·수정 상태와 상관없이">⬇ 엑셀 다운로드</button>` : ''}
    </div>` + alertBox();
  if(!fp.plans.length){
    return bar + `<div class="sec" style="text-align:center;padding:40px 0;color:var(--i4);font-size:var(--fs-12_5)">
      아직 도면이 없어요. «+ 도면 추가»로 홀 크기(가로·세로 m)를 정하고 부스를 놓으세요.<br>
      <span style="font-size:var(--fs-11)">배정한 부스 번호는 기업의 부스 번호(부스 현황)에 그대로 들어갑니다.</span></div>`;
  }
  const p = curPlan();
  const all = activeExhibitors(exhEvent).filter(x => !isNoBooth(x));
  const bgRow = fp.bgPanel && p?.bg_url && !fp.all ? bgPanel(p, !ed) : '';
  if(fp.all) return bar + `<div class="sec fp-grid">
      <div>${allPlansSvg(all)}${legend(fp.plans, all)}</div>
      <div>${coCard(all, ro)}${companyLists(all, ro)}</div></div>`;
  return bar + bgRow + `<div class="sec fp-grid">
      <div>${planSvg(p, all)}${legend(p, all)}</div>
      <div>${sidePanel(p, all, ro)}</div>
    </div>`;
}

/* 닫기 전까지 남는 알림 — 칸 번호 바꾸기 결과(일부 실패·되돌림·어긋남), 저장 중 한 줄. 지금 보는 행사(fp.ev) 것만 */
function alertBox(){
  const busy = fp.renum && fp.renum.ev === fp.ev
    ? `<div class="sec"><div class="fp-alert">칸 번호 ${escapeHtml(fp.renum.ov)} → ${escapeHtml(fp.renum.nv)} — 기업 번호부터 저장하는 중…</div></div>` : '';
  return busy + fp.alerts.filter(a => a.ev === fp.ev).map(a => `<div class="sec"><div class="fp-alert${a.bad ? ' bad' : ''}" role="alert">
      <div>${a.lines.map(l => `<div>${escapeHtml(l)}</div>`).join('')}</div>
      <button class="btn bs" onclick="fpCloseAlert(${a.id})" title="알림 닫기">닫기</button></div></div>`).join('');
}

function legend(p, all){
  const cnt = {};
  [].concat(...(Array.isArray(p) ? p : [p]).map(q => q.booths))
    .forEach(b => { const k = boothState(b, exhOfBooth(b.no, all)); cnt[k] = (cnt[k] || 0) + 1; });
  return `<div style="display:flex;gap:10px;align-items:center;font-size:var(--fs-11);color:var(--i3);margin-top:6px;flex-wrap:wrap">
    ${Object.entries(BOOTH_STATES).map(([k, v]) => `<span title="${escAttr(v.note)}"><i style="display:inline-block;width:10px;height:10px;background:${v.fill};border:1px ${v.dash ? 'dashed' : 'solid'} ${v.stroke};vertical-align:-1px"></i> ${v.label} ${cnt[k] || 0}</span>`).join('')}
    <span title="같은 번호가 두 칸에 있어요"><i style="display:inline-block;width:10px;height:10px;border:1.5px dotted var(--re);vertical-align:-1px"></i> 번호 겹침</span>
    <span><i style="display:inline-block;width:10px;height:10px;background:var(--pb);border:1px solid var(--pu);vertical-align:-1px"></i> 구역</span>
    <span title="칸 오른쪽 위(자리가 없으면 아래) 알약 — 기업 부스 타입에 적힌 신청 크기(m). 주황은 도면 칸 크기와 다른 기업"><span class="fp-lg-size">3×3</span> 신청 크기 <span class="fp-lg-size diff">2×3</span> 칸 크기와 다름</span>
    <span style="color:var(--i4)">${canMove() ? '부스·구역을 끌어 옮기고, 눌러서 고르세요' : exhLocked() || fp.all ? '눌러서 고르세요' : '부스를 눌러 고르거나 배정하세요 · 옮기기·칸 추가·번호 고치기는 «도면 수정»'} · 눈금 ${GRID}m · 부스 줄 추가 시 통로 ${AISLE}m</span></div>`;
}

function planSvg(p, all){
  const W = +p.width || 60, H = +p.height || 40;
  /* 1(맞춤)이면 빈 화면 높이·폭에 맞춰 그린다 — 스크롤 없이 홀 전체가 보이게. 키우면 그때부터 스크롤 */
  const fit = fp.zoom <= 1;
  const bg = bgLayer(p, W, H);
  const px = 14 * fp.zoom;   // 키웠을 때 1m당 화면 픽셀
  const dupNo = dupNos(p);
  const grid = [];
  if(!bg) for(let x = 0; x <= W; x += 1) grid.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="var(--i7)" stroke-width="${x % 5 ? 0.03 : 0.07}"/>`);
  if(!bg) for(let y = 0; y <= H; y += 1) grid.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="var(--i7)" stroke-width="${y % 5 ? 0.03 : 0.07}"/>`);
  /* 여러 부스를 쓰는 기업(10-12)은 한 덩어리로 — 칸마다 이름을 찍지 않고 묶음 테두리 안에 한 번만 */
  const exOf = p.booths.map(b => exhOfBooth(b.no, all));
  const groups = boothGroups(p, exOf);
  const grpOf = new Set(); groups.forEach(idx => idx.forEach(i => grpOf.add(i)));
  const inGroup = (i) => grpOf.has(i);
  const booths = p.booths.map((b, i) => {
    const ex = exOf[i];
    const grp = inGroup(i);
    const dup = dupNo.has(String(b.no).trim());
    const sel = i === fp.sel;
    const st = BOOTH_STATES[boothState(b, ex)];
    const drafted = !!fp.pick && fp.draft.includes(String(b.no).trim());   // 고르는 중인 칸 — 파란 굵은 테두리
    const fill = drafted ? 'var(--ad)' : st.fill;
    const stroke = drafted ? 'var(--a)' : sel ? 'var(--ak)' : dup ? 'var(--re)' : grp ? st.fill : st.stroke;
    const name = ex.map(x => exhNames(x).ko).join(' / ');
    const fs = Math.min(b.w, b.h) * 0.22;
    const size = sizeOfCells(ex, [b]);
    return `<g data-i="${i}" class="fp-booth" style="cursor:${canMove() ? 'move' : 'pointer'}">
      <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${fill}"${bg ? ' fill-opacity=".6"' : ''} stroke="${stroke}"
        stroke-width="${drafted ? 0.26 : sel ? 0.18 : dup ? 0.14 : 0.08}" ${drafted ? '' : dup ? 'stroke-dasharray="0.15 0.15"' : st.dash ? 'stroke-dasharray="0.3 0.2"' : ''}/>
      ${!ex.length && b.state === 'blocked' ? `<path d="M${b.x} ${b.y}L${b.x + b.w} ${b.y + b.h}M${b.x + b.w} ${b.y}L${b.x} ${b.y + b.h}" stroke="var(--re)" stroke-width="0.06" opacity=".6"/>` : ''}
      ${!ex.length && b.memo ? `<text x="${b.x + b.w / 2}" y="${b.y + b.h / 2 + fs * 0.9}" font-size="${fs * 0.8}" text-anchor="middle" fill="var(--i3)">${escapeHtml(String(b.memo).slice(0, Math.max(3, Math.floor(b.w / (fs * 0.85)))))}</text>` : ''}
      ${grp ? '' : `<text x="${b.x + 0.2}" y="${b.y + fs + 0.15}" font-size="${fs}" font-weight="700" fill="var(--i2)">${escapeHtml(b.no)}</text>`}
      ${name && !grp ? nameLabel({ x: b.x, y: b.y, w: b.w, h: b.h }, String(b.no), fs, ex.map(x => shortCoName(exhNames(x).ko)).join(' / '), size, { bg: !!bg, max: fs * 1.05, weight: 400 }) : ''}
      <title>${escapeHtml(b.no)} · ${b.w}×${b.h}m · ${st.label}${name ? ' · ' + escapeHtml(name) : ''}${size ? ` · 신청 ${escapeHtml(size.text)}${size.diff ? ' (칸 크기와 다름)' : ''}` : ''}${ex.length ? ex.map(catOf).filter(Boolean).map(c => ' · ' + escapeHtml(c)).join('') : ''}${b.memo ? ' · ' + escapeHtml(b.memo) : ''}</title>
    </g>`;
  }).join('');
  /* 고정 상태에선 손가락으로 도면을 밀어 스크롤할 수 있게(touch-action 기본), 수정 중에만 끌기용으로 막는다 */
  const ta = canMove() ? 'none' : 'manipulation';
  const size = fit ? `width="100%" style="display:block;background:var(--W);touch-action:${ta};max-height:calc(100vh - 320px);margin:0 auto"`
    : `width="${W * px}" height="${H * px}" style="display:block;background:var(--W);touch-action:${ta}"`;
  return `<div class="fp-canvas${canMove() ? ' fp-editing' : ''}">${zoomBar()}<div class="fp-scroll" style="background:var(--i9)">
    <svg id="fp-svg" viewBox="0 0 ${W} ${H}" ${size} preserveAspectRatio="xMidYMin meet"
      onpointerdown="fpDown(event)">
      ${bg}${grid.join('')}
      <rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="var(--i3)" stroke-width="0.12"/>
      ${zonesSvg(p)}
      ${booths}
      ${[...groups].map(([k, idx]) => groupSvg(p, idx, exOf[idx[0]][0])).join('')}
    </svg></div></div>`;
}

/* 같은 번호가 두 칸 이상에 있는 번호들 — 화면(빨간 점선)과 엑셀이 같이 쓴다 */
function dupNos(p){
  const dup = new Set(), s = new Set();
  p.booths.forEach(b => { const k = String(b.no).trim(); if(s.has(k)) dup.add(k); s.add(k); });
  return dup;
}
/* 한 기업이 여러 칸을 쓰면 묶는다 — Map(열쇠 → 칸 자리들). exOf = 칸마다 exhOfBooth 결과. 화면(planSvg)과 엑셀이 같이 쓴다.
   쉼표로 떨어진 번호(359, 361)는 맞붙은 칸끼리만 묶는다 — 통째로 묶으면 사이 칸(360) 위에 이름이 찍힌다.
   쉼표 없는 번호(417-422)는 전처럼 한 덩어리 */
function boothGroups(p, exOf){
  const groups = new Map();   // 기업 id → 이 도면의 칸 자리들
  exOf.forEach((ex, i) => { if(ex.length === 1) { const k = ex[0].id; (groups.get(k) || groups.set(k, []).get(k)).push(i); } });
  for(const [k, idx] of [...groups]){
    const x = exOf[idx[0]][0];
    if(boothParts(x.booth_no).length < 2) continue;
    groups.delete(k);
    touchingSets(p.booths, idx).forEach((s, j) => groups.set(`${k}#${j}`, s));
  }
  for(const [k, idx] of [...groups]) if(idx.length < 2) groups.delete(k);
  return groups;
}
/* 묶음 칸들이 네모를 꽉 채우나 — groupSvg와 같은 기준 */
function groupIsRect(bs){
  const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y));
  const x1 = Math.max(...bs.map(b => b.x + b.w)), y1 = Math.max(...bs.map(b => b.y + b.h));
  return Math.abs(bs.reduce((a, b) => a + b.w * b.h, 0) - (x1 - x0) * (y1 - y0)) < 0.01;
}

/* ── 엑셀 내려받기(features/exhibition/exh-floor-xlsx.js)에 넘기는 값 — 화면 도면과 같은 함수로 만든 그대로 ──
   plans: 칸마다 상태(boothState)·기업명·번호 겹침, 묶음(boothGroups·groupNo), 범례 수(legend와 같게).
   placed / waiting: 오른쪽 목록 «배정된 기업»/«배정 안 된 기업»과 같은 나눔·순서. cellsOf: 기업이 쓰는 도면 칸 크기들.
   도면을 아직 못 읽었으면 null. 저장·변경은 하지 않는다 */
export function floorPlanXlsxData(){
  if(fp.plans === null || fp.ev !== exhEvent) return null;
  const all = activeExhibitors(exhEvent).filter(x => !isNoBooth(x));
  const cnt = {};
  const plans = fp.plans.map(p => {
    const exOf = p.booths.map(b => exhOfBooth(b.no, all));
    const dup = dupNos(p);
    const booths = p.booths.map((b, i) => {
      const state = boothState(b, exOf[i]);
      cnt[state] = (cnt[state] || 0) + 1;
      return { no: String(b.no ?? ''), x: +b.x, y: +b.y, w: +b.w, h: +b.h, state,
        names: exOf[i].map(x => exhNames(x).ko), dup: dup.has(String(b.no).trim()) };
    });
    const groups = [...boothGroups(p, exOf).values()].map(idx => {
      const x = exOf[idx[0]][0], bs = idx.map(i => p.booths[i]);
      return { idx, no: groupNo(bs, x), name: exhNames(x).ko, state: isConfirmed(x) ? 'confirmed' : 'pending', rect: groupIsRect(bs) };
    });
    return { name: p.name || '도면', width: +p.width || 60, height: +p.height || 40, booths, groups,
      zones: (p.zones || []).map(z => ({ label: String(z.label || ''), x: +z.x, y: +z.y, w: +z.w, h: +z.h })) };
  });
  const nos = allBoothNos();
  const byName = (a, b) => exhNames(a).ko.localeCompare(exhNames(b).ko);
  const sort = (l) => l.sort((a, b) => boothSortKey(a) - boothSortKey(b) || byName(a, b));
  const cellsOf = (x) => fp.plans.flatMap(p => p.booths.filter(b => boothHasCell(x.booth_no, b.no)).map(b => ({ w: +b.w, h: +b.h })));
  return {
    plans,
    legend: Object.entries(BOOTH_STATES).map(([key, v]) => ({ key, label: v.label, n: cnt[key] || 0 })),
    placed: sort(all.filter(x => onPlan(x, nos))),
    waiting: sort(all.filter(x => !onPlan(x, nos))),
    cellsOf,
  };
}

/* 확대/축소 — 도면 박스 맨 위 여백 줄(.fp-zoom, components.css). 도면 위에 겹쳐 띄우지 않는다:
   오른쪽 위 모서리에도 부스가 있는 홀(SETEC 3홀 309~311)에서 칸을 가리지 않게. 스크롤하는 칸(.fp-scroll) 밖이라
   키우고 밀어도 늘 같은 자리. 가운데 «맞춤/150%»를 누르면 맞춤으로 돌아간다. 홀 보기·전체 보기가 같은 줄을 쓴다 */
function zoomBar(){
  /* 칸을 고르는 중이면 왼쪽에 «기업 · 2칸 중 1칸» — 모바일에서 카드가 도면 아래에 있어도 누르면서 보이게 */
  const x = fp.pick && activeExhibitors(exhEvent).find(e => e.id === fp.pick);
  const want = x ? wantOf(x) : null;
  const pick = x ? `<span class="fp-zoom-pick" title="${escAttr(exhNames(x).ko)}">${escapeHtml(exhNames(x).ko)} · <b>${want ? `${want}칸 중 ${fp.draft.length}칸` : `${fp.draft.length}칸 고름(수량 미입력)`}</b></span>` : '';
  return `<div class="fp-zoom">${pick}
      <button class="btn bs" onclick="fpZoom(-1)" title="작게"${fp.zoom <= 1 ? ' disabled' : ''}>−</button>
      <button class="fp-zoom-v" onclick="fpZoom(0)" title="화면에 맞춤">${fp.zoom <= 1 ? '맞춤' : Math.round(fp.zoom * 100) + '%'}</button>
      <button class="btn bs" onclick="fpZoom(1)" title="크게"${fp.zoom >= 4 ? ' disabled' : ''}>＋</button></div>`;
}

/* 한 기업이 쓰는 칸들을 테두리 하나로 묶고 «번호 범위 + 기업명»을 한 번 쓴다.
   칸들이 네모를 꽉 채우면 바깥 테두리 하나, 아니면(ㄱ자 등) 칸 테두리를 그대로 두고 첫 줄 가운데에 쓴다 */
function groupSvg(p, idx, x){
  const bs = idx.map(i => p.booths[i]);
  const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y));
  const x1 = Math.max(...bs.map(b => b.x + b.w)), y1 = Math.max(...bs.map(b => b.y + b.h));
  const area = bs.reduce((a, b) => a + b.w * b.h, 0);
  const rect = Math.abs(area - (x1 - x0) * (y1 - y0)) < 0.01;
  const row = rect ? bs : bs.filter(b => b.y === y0);
  const lx0 = Math.min(...row.map(b => b.x)), lx1 = Math.max(...row.map(b => b.x + b.w));
  const ly1 = rect ? y1 : Math.max(...row.map(b => b.y + b.h));
  const fs = Math.min(...bs.map(b => Math.min(b.w, b.h))) * 0.22;
  const sel = idx.includes(fp.sel);
  const sc = isConfirmed(x) ? BOOTH_STATES.confirmed.stroke : BOOTH_STATES.pending.stroke;
  const outline = rect
    ? `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="none" stroke="${sel ? 'var(--ak)' : sc}" stroke-width="${sel ? 0.18 : 0.12}"/>`
    : bs.map(b => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="none" stroke="${sc}" stroke-width="0.1"/>`).join('');
  const no = groupNo(bs, x);
  return `<g style="pointer-events:none">${outline}
    <text x="${x0 + 0.2}" y="${y0 + fs + 0.15}" font-size="${fs}" font-weight="700" fill="var(--i2)">${escapeHtml(no)}</text>
    ${nameLabel({ x: lx0, y: y0, w: lx1 - lx0, h: ly1 - y0 }, no, fs, shortCoName(exhNames(x).ko), sizeOfCells([x], bs), { bg: bgOn(p), max: fs * 1.3, weight: 700 })}
  </g>`;
}

/* ── 도면 위 기업명·신청 크기(오너 12-30 «글자가 다 안 보여», «3x2로 신청했는지 2x2인지 안 보여») ──
   · 기업명은 잘라 «…»로 두지 않는다. 칸(묶음) 안 번호 줄 아래 자리에 맞춰 줄을 나누고(띄어쓰기에서 먼저, 안 되면 글자 사이),
     그래도 안 들어가면 글자를 줄인다 — NAME_MIN(m)까지. 그 크기로도 안 들어가는 이름만 마지막 줄 끝을 «…»로(전체 이름은 칸 툴팁).
   · (주)·㈜·주식회사 같은 법인격은 도면 글자에서만 뺀다 — 기업명 값·목록·툴팁은 그대로.
   · 신청 크기는 기업의 부스 타입(exhibitors.booth_type — «조립부스 (2*3)», «친환경 특별관 6㎡»)에 적힌 크기 그대로다.
     도면 칸 크기(b.w×b.h m)와 다르면 주황 알약으로 — 칸은 3×3인데 2×3·2×2로 신청한 기업이 한눈에 보이게. 새로 적는 칸은 없다.
   · 밑그림이 깔려 있으면 글자 뒤에 반투명 흰 바탕을 깐다 */
const NAME_MIN = 0.5;   // 기업명 최소 글자 크기(m) — 3m 칸 번호 글자(0.66m)의 3/4쯤. 이보다 작게는 줄이지 않는다
const LINE_H = 1.15;    // 기업명 줄 간격(글자 크기 배)
/* 도면에 쓰는 짧은 이름 — 법인격만 뺀다. 빼고 나서 비면 원래 이름 */
function shortCoName(name){
  const s = String(name || '').trim();
  const t = s.replace(/\(주\)|㈜|\(유\)|\(사\)|\(재\)/g, ' ')
    .replace(/(^|\s)(주식회사|유한회사|사단법인|재단법인)(?=\s|$)/g, ' ')
    .replace(/^(주식회사|유한회사)|(주식회사|유한회사)$/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return t || s;
}
/* 부스 타입 이름에 적힌 크기 — «(2*3)»·«2x3»·«2×3» → { w:2, h:3 }, «6㎡»·«6sqm» → { area:6 }. 크기가 안 적힌 타입(Self-Construction 등)은 null */
function boothTypeSize(t){
  const s = String(t || '');
  let m = s.match(/(\d+(?:\.\d+)?)\s*m?\s*[*xX×]\s*(\d+(?:\.\d+)?)/);
  if(m) return { w: +m[1], h: +m[2], area: m[1] * m[2], text: `${m[1]}×${m[2]}` };
  m = s.match(/(\d+(?:\.\d+)?)\s*(㎡|m²|m2|sqm)/i);
  return m ? { area: +m[1], text: `${m[1]}㎡` } : null;
}
/* 칸 하나와 신청 크기가 다른가 — 가로·세로는 돌려 놓은 것도 같다고 본다. 넓이만 적힌 타입은 넓이로 */
function sizeDiffers(sz, b){
  if(sz.w) return !((sz.w === +b.w && sz.h === +b.h) || (sz.w === +b.h && sz.h === +b.w));
  return Math.abs(sz.area - b.w * b.h) > 0.01;
}
/* 이 칸(들)에 든 기업들의 신청 크기 — 글자 «2×3»(기업마다 다르면 «2×3/3×3»)와 칸 크기와 다른지. 아무도 크기가 없으면 null */
function sizeOfCells(ex, cells){
  const szs = ex.map(x => boothTypeSize(x.booth_type)).filter(Boolean);
  if(!szs.length) return null;
  return { text: [...new Set(szs.map(s => s.text))].join('/'), diff: szs.some(s => cells.some(b => sizeDiffers(s, b))) };
}
/* 글자 폭(m) — 화면 글꼴로 캔버스에서 잰다 */
let measureCtx = null, measureFam = '';
function textW(s, fs, weight){
  if(!measureCtx){
    measureCtx = document.createElement('canvas').getContext('2d');
    measureFam = getComputedStyle(document.body).fontFamily || 'sans-serif';
  }
  measureCtx.font = `${weight} 100px ${measureFam}`;
  return measureCtx.measureText(s).width / 100 * fs * 1.04;   // 4%는 렌더링 차이 여유
}
/* 줄 나누기 — 넓이 maxW 안에 maxLines줄로 들어가면 줄 배열, 아니면 null.
   keep = 띄어쓰기에서만 나눈다(한 낱말이 넓이를 넘으면 null). 아니면 글자 사이 어디서나 */
function wrapLines(s, maxW, fs, weight, maxLines, keep){
  const toks = keep ? s.split(' ') : Array.from(s);
  const lines = []; let cur = '';
  for(const tk of toks){
    const cand = cur ? (keep ? `${cur} ${tk}` : cur + tk) : tk.trimStart();
    if(!cand) continue;
    if(textW(cand, fs, weight) <= maxW){ cur = cand; continue; }
    if(!cur || textW(tk.trim(), fs, weight) > maxW) return null;
    lines.push(cur.trim()); cur = tk.trim();
    if(lines.length >= maxLines) return null;
  }
  if(cur.trim()) lines.push(cur.trim());
  return lines.length <= maxLines ? lines : null;
}
/* 이름을 넓이 w·높이 h 자리에 맞춘다 → { fs, lines, cut }. 큰 글자부터 NAME_MIN까지 내려가며 처음 맞는 크기 */
function fitName(s, w, h, max, weight){
  const sizes = [];
  for(let fs = Math.max(NAME_MIN, max); fs > NAME_MIN + 1e-9; fs -= 0.05) sizes.push(fs);
  sizes.push(NAME_MIN);
  /* 차례: ① 낱말을 자르지 않고 큰 글자(최대의 85%까지) ② 글자 사이에서 나누되 마지막 줄에 한 글자만 남기지 않고(«티케이/티» 안 함)
     ③ 그래도 없으면 낱말 그대로 최소 크기까지 ④ 글자 사이 아무 데서나. 짧은 이름이 낱말을 지키느라 최소 크기로 작아지지 않게 */
  const orphan = (ls) => ls.length > 1 && Array.from(ls[ls.length - 1]).length < 2;
  const passes = [[true, sizes.filter(fs => fs >= max * 0.85 - 1e-9), false], [false, sizes, true], [true, sizes, false], [false, sizes, false]];
  for(const [keep, list, noOrphan] of passes) for(const fs of list){
    const n = Math.max(1, Math.floor(h / (fs * LINE_H)));
    const lines = wrapLines(s, w, fs, weight, n, keep);
    if(lines && !(noOrphan && orphan(lines))) return { fs, lines, cut: false };
  }
  /* 최소 크기로도 안 들어간다 — 들어가는 줄까지만, 마지막 줄 끝을 «…» */
  const n = Math.max(1, Math.floor(h / (NAME_MIN * LINE_H)));
  const lines = []; let rest = Array.from(s);
  while(rest.length && lines.length < n){
    let k = 1;
    while(k < rest.length && textW(rest.slice(0, k + 1).join(''), NAME_MIN, weight) <= w) k++;
    lines.push(rest.slice(0, k).join('').trim()); rest = rest.slice(k);
  }
  if(rest.length){
    let last = lines[lines.length - 1];
    while(last.length > 1 && textW(last + '…', NAME_MIN, weight) > w) last = last.slice(0, -1);
    lines[lines.length - 1] = last + '…';
  }
  return { fs: NAME_MIN, lines, cut: true };
}
/* 칸(또는 묶음) 네모 r 안에 «신청 크기 알약 + 기업명 여러 줄»을 그린다. 번호는 부르는 쪽이 왼쪽 위에 이미 쓴다(no·nfs는 자리 재기용).
   크기 알약은 번호 오른쪽에 자리가 있으면 같은 줄 오른쪽 끝, 없으면 맨 아래 가운데. 이름은 번호 줄과 알약 사이 가운데 */
function nameLabel(r, no, nfs, name, size, { bg, max, weight }){
  const PAD = 0.15, rowH = nfs + 0.25;
  let tag = '', bottom = 0;
  if(size){
    const sfs = nfs * 0.7, sw = textW(size.text, sfs, 700) + 0.24, sh = sfs + 0.16;
    const right = 0.2 + textW(no, nfs, 700) + 0.15 + sw <= r.w - PAD;
    const tx = right ? r.x + r.w - PAD - sw : r.x + (r.w - sw) / 2;
    const ty = right ? r.y + 0.12 : r.y + r.h - PAD - sh;
    if(!right) bottom = sh + 0.05;
    tag = `<rect class="fp-size-bg" x="${tx}" y="${ty}" width="${sw}" height="${sh}" rx="${sh / 2}" fill="${size.diff ? 'var(--am)' : bg ? 'var(--W)' : 'none'}"${size.diff ? '' : ' stroke="var(--i4)" stroke-width="0.04"'}/>
      <text class="fp-size" x="${tx + sw / 2}" y="${ty + sh / 2 + sfs * 0.36}" font-size="${sfs}" font-weight="700" text-anchor="middle" fill="${size.diff ? 'var(--W)' : 'var(--i3)'}">${escapeHtml(size.text)}</text>`;
  }
  const aw = r.w - PAD * 2, ah = r.h - rowH - PAD - bottom;
  const f = fitName(name, aw, ah, max, weight);
  const lh = f.fs * LINE_H, cx = r.x + r.w / 2;
  const top = r.y + rowH + (ah - lh * f.lines.length) / 2;
  const back = bg ? (() => {
    const lw = Math.max(...f.lines.map(l => textW(l, f.fs, weight)));
    return `<rect class="fp-name-bg" x="${cx - lw / 2 - 0.12}" y="${top - 0.04}" width="${lw + 0.24}" height="${lh * f.lines.length + 0.08}" rx="0.12" fill="var(--W)" fill-opacity=".85"/>`;
  })() : '';
  const tsp = f.lines.map((l, k) => `<tspan x="${cx}" y="${top + lh * k + f.fs * 0.92}">${escapeHtml(l)}</tspan>`).join('');
  return `${tag}${back}<text class="fp-name" font-size="${f.fs}"${weight === 700 ? ' font-weight="700"' : ''} text-anchor="middle" fill="var(--ak)">${tsp}</text>`;
}

/* 묶음 위에 쓰는 번호 — 쉼표 없는 번호는 적힌 그대로(417-422), 떨어진 번호는 이 묶음 칸들만(359, 415-416 중 «415-416») */
function groupNo(bs, x){
  if(boothParts(x.booth_no).length < 2) return x.booth_no;
  const ns = bs.map(b => String(b.no).trim());
  const nums = ns.map(Number).sort((a, b) => a - b);
  const run = ns.every(v => /^\d+$/.test(v)) && nums.every((v, i) => i === 0 || v === nums[i - 1] + 1);
  return run ? `${nums[0]}-${nums[nums.length - 1]}` : ns.join(', ');
}
/* 칸 자리(idx)들을 변이 맞닿은 것끼리 나눈다 */
function touchingSets(booths, idx){
  const E = 0.01;
  const touch = (a, b) => {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return (ox > E && Math.abs(oy) <= E) || (oy > E && Math.abs(ox) <= E);
  };
  const left = new Set(idx), out = [];
  while(left.size){
    const [s] = left; left.delete(s);
    const set = [s];
    for(let q = 0; q < set.length; q++)
      for(const j of [...left]) if(touch(booths[set[q]], booths[j])){ left.delete(j); set.push(j); }
    out.push(set.sort((a, b) => a - b));
  }
  return out;
}

/* 모든 홀을 한 장에 나란히 — 실제 크기 비율 그대로, 화면 폭에 맞춰. 부스를 누르면 그 홀로 들어간다.
   확대하면 맞춤 폭의 배수(150%·200%…)로 키우고 박스 안에서 스크롤 — 홀 보기와 같은 확대 줄(zoomBar) */
function allPlansSvg(all){
  const GAP = 6;
  let ox = 0; const parts = []; let H = 0;
  fp.plans.forEach(p => {
    const W = +p.width || 60, h = +p.height || 40;
    const keep = { sel: fp.sel, selZ: fp.selZ }; fp.sel = -1; fp.selZ = -1;
    const inner = planSvg(p, all).match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1];
    Object.assign(fp, keep);
    parts.push(`<g transform="translate(${ox} 4)" onclick="fpSelPlan('${escAttr(p.id)}')" style="cursor:pointer">
      <text x="0" y="-1.2" font-size="2.2" font-weight="700" fill="var(--i1)">${escapeHtml(p.name)}</text>${inner}</g>`);
    ox += W + GAP; H = Math.max(H, h);
  });
  const size = fp.zoom <= 1 ? `width="100%" style="display:block;max-height:calc(100vh - 320px);margin:0 auto"`
    : `style="display:block;width:${Math.round(fp.zoom * 100)}%;height:auto"`;
  return `<div class="fp-canvas">${zoomBar()}<div class="fp-scroll" style="background:var(--W)">
    <svg id="fp-all-svg" viewBox="-1 0 ${ox - GAP + 2} ${H + 5}" ${size} preserveAspectRatio="xMidYMin meet">
      ${parts.join('')}</svg></div></div>
    <div style="font-size:var(--fs-11);color:var(--i4);margin-top:4px">홀을 누르면 그 홀에서 배정·편집합니다</div>`;
}
function fpAll(){ fp.all = !fp.all; fp.edit = false; fp.sel = -1; fp.selZ = -1; redraw(); }

function zonesSvg(p){
  return (p.zones || []).map((z, i) => {
    const sel = i === fp.selZ;
    const fs = Math.max(0.8, Math.min(z.w / Math.max(2, z.label.length) * 0.9, z.h * 0.25, 2.2));
    return `<g data-z="${i}" class="fp-zone" style="cursor:${canMove() ? 'move' : 'pointer'}">
      <rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" fill="var(--pb)"${bgOn(p) ? ' fill-opacity=".45"' : ''} stroke="var(--pu)"
        stroke-width="${sel ? 0.2 : 0.08}" ${sel ? '' : 'stroke-dasharray="0.5 0.3"'}/>
      ${bgOn(p) ? '' : `<text x="${z.x + z.w / 2}" y="${z.y + z.h / 2 + fs * 0.35}" font-size="${fs}" text-anchor="middle" font-weight="700" fill="var(--pu)">${escapeHtml(z.label)}</text>`}
      <title>${escapeHtml(z.label)} · ${z.w}×${z.h}m</title></g>`;
  }).join('');
}

function zonePanel(z, ro){
  return `<div class="uc" style="padding:10px 12px;margin-bottom:10px">
    <div style="font-weight:700;font-size:var(--fs-13);margin-bottom:6px;color:var(--pu)">구역 · ${escapeHtml(z.label)}</div>
    ${ro ? `<div style="font-size:var(--fs-11_5)">${z.w}×${z.h}m</div>` : `<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center;font-size:var(--fs-11_5)">
      <span>이름</span><input class="fi" value="${escAttr(z.label)}" onchange="fpSetZone('label', this.value)">
      <span>가로 m</span><input class="fi" type="number" step="0.5" min="1" value="${z.w}" onchange="fpSetZone('w', this.value)">
      <span>세로 m</span><input class="fi" type="number" step="0.5" min="1" value="${z.h}" onchange="fpSetZone('h', this.value)">
    </div>
    <div style="display:flex;gap:6px;margin-top:8px">
      <button class="btn bs" style="color:var(--re)" onclick="fpDelZone()">구역 지우기</button></div>`}
  </div>`;
}

function sidePanel(p, all, ro){
  const b = p.booths[fp.sel];
  const z = (p.zones || [])[fp.selZ];
  const ed = canEdit();   // 칸 번호·크기·복제·지우기는 «도면 수정» 중에만 — 배정·확정·상태·메모는 고정 상태에서도
  let top = z ? zonePanel(z, !ed) : '';
  if(b){
    const ex = exhOfBooth(b.no, all);
    top = `<div class="uc" style="padding:10px 12px;margin-bottom:10px">
      <div style="font-weight:700;font-size:var(--fs-13);margin-bottom:6px">부스 ${escapeHtml(b.no)}</div>
      ${ed ? `<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center;font-size:var(--fs-11_5)">
        <span>번호</span><input class="fi" value="${escAttr(b.no)}" onchange="fpSetBooth('no', this.value)">
        <span>가로 m</span><input class="fi" type="number" step="0.5" min="1" value="${b.w}" onchange="fpSetBooth('w', this.value)">
        <span>세로 m</span><input class="fi" type="number" step="0.5" min="1" value="${b.h}" onchange="fpSetBooth('h', this.value)">
      </div>` : `<div style="font-size:var(--fs-11_5);color:var(--i4)">${+b.w}×${+b.h}m${ro ? '' : ' · 번호·크기는 «도면 수정»에서'}</div>`}
      <div style="margin-top:8px;font-size:var(--fs-11_5)">
        ${ex.length ? ex.map(x => `<div class="fp-row" onclick="fpShowCo('${escAttr(x.id)}')" title="${escAttr(exhNames(x).ko + ' · ' + x.booth_no + ' · ' + qtyText(x))} — 눌러서 이 기업 카드 열기">
            <span class="fp-r-no">${escapeHtml(x.booth_no)}</span>
            <span class="fp-r-name">${escapeHtml(exhNames(x).ko)}</span>
            <span class="fp-r-qty">${escapeHtml(qtyText(x))}</span>
            <span class="pill ${isConfirmed(x) ? 'p-blue' : 'p-amber'}" style="font-size:var(--fs-10)">${isConfirmed(x) ? '확정' : '미정'}</span>
          </div>`).join('')
          : `<div style="color:var(--i4);margin-bottom:6px">${b.state === 'blocked' ? '배정할 수 없는 칸이에요.' : '목록에서 기업을 고른 뒤 이 칸을 누르면 배정돼요.'}</div>
            ${ro ? `<span class="pill">${BOOTH_STATES[boothState(b, ex)].label}</span>` : `<div class="seg" style="flex-wrap:wrap">
              ${['empty', 'hold', 'org', 'blocked'].map(k => `<button class="seg-b${boothState(b, ex) === k ? ' on' : ''}" title="${escAttr(BOOTH_STATES[k].note)}"
                onclick="fpSetBooth('state', '${k}')">${BOOTH_STATES[k].label}</button>`).join('')}</div>
            <input class="fi" style="width:100%;margin-top:6px" placeholder="메모 (예: A사 협의 중, 기둥)" value="${escAttr(b.memo || '')}" onchange="fpSetBooth('memo', this.value)">`}`}
      </div>
      ${ed ? `<div style="display:flex;gap:6px;margin-top:8px">
        <button class="btn bs" onclick="fpDupBooth()">복제</button>
        <button class="btn bs" style="color:var(--re)" onclick="fpDelBooth()">부스 지우기</button></div>` : ''}
    </div>`;
  }
  const co = coCard(all, ro);
  if(co) top = co;
  return top + companyLists(all, ro);
}

/* 기업 카테고리 — 기업DB의 분야(sectors). 여럿이면 «·»로 */
function catOf(x){
  const o = x.org_id ? getOrgById(x.org_id) : null;
  return o && o.sectors ? parseSectors(o.sectors).map(sectorName).filter(Boolean).join(' · ') : '';
}
/* 신청한 부스 — 수량·타입. 수량이 비어 있으면 «수량 미정»(1로 지어내지 않는다) */
const qtyText = (x) => {
  const q = String(x.booth_qty || '').trim();
  return [q ? `${q}부스` : '수량 미정', x.booth_type ? boothTypeText(x.booth_type) : ''].filter(Boolean).join(' · ');
};

/* 오른쪽 목록 — 한 기업 한 줄 «번호 | 기업명 | 부스 수·타입 | 확정/미정»(오너 12-24). 기업명은 한 줄, 길면 «…»(마우스 올리면 전체).
   «배정 안 된 기업»(할 일)과 «배정된 기업»(한 일, 번호순)을 위아래 두 칸으로. 줄을 누르면 그 기업을 골라 칸 고르기를 시작한다 */
function companyLists(all, ro){
  const nos = allBoothNos();
  const q = fp.q.trim().toLowerCase();
  const hit = (x) => !q || (exhNames(x).ko + ' ' + exhNames(x).en + ' ' + (x.booth_no || '')).toLowerCase().includes(q);
  const byName = (a, b) => exhNames(a).ko.localeCompare(exhNames(b).ko);
  const waiting = all.filter(x => !onPlan(x, nos)).filter(hit)
    .sort((a, b) => boothSortKey(a) - boothSortKey(b) || byName(a, b));
  const placed = all.filter(x => onPlan(x, nos)).filter(hit)
    .sort((a, b) => boothSortKey(a) - boothSortKey(b) || byName(a, b));
  const nConf = placed.filter(isConfirmed).length;
  const row = (x, off) => {
    const on = fp.pick === x.id || (!fp.pick && fp.co === x.id);
    const no = String(x.booth_no || '').trim();
    return `<div class="fp-row${on ? ' on' : ''}" onclick="fpPick('${escAttr(x.id)}')"
        title="${escAttr([exhNames(x).ko, exhNames(x).en, no || '번호 없음', qtyText(x)].filter(Boolean).join(' · '))}${off && no ? ' — 이 번호는 도면에 없어요' : ''}">
      <span class="fp-r-no${off && no ? ' off' : ''}">${no ? escapeHtml(no) : '—'}</span>
      <span class="fp-r-name">${escapeHtml(exhNames(x).ko)}</span>
      <span class="fp-r-qty">${escapeHtml(qtyText(x))}</span>
      <span class="pill ${isConfirmed(x) ? 'p-blue' : 'p-amber'}" style="font-size:var(--fs-10)">${isConfirmed(x) ? '확정' : '미정'}</span></div>`;
  };
  const u = fp.undo && all.find(e => e.id === fp.undo.id);
  const undoBar = !ro && u ? `<div class="fp-undo"><button class="btn bs" onclick="fpUndo()" title="직전 배정을 취소하고 전 번호로 돌립니다">↶ 되돌리기</button>
      <span>${escapeHtml(exhNames(u).ko)} ${escapeHtml(fp.undo.next || '빈 번호')} → ${escapeHtml(fp.undo.prev || '빈 번호')}</span></div>` : '';
  return `${undoBar}<div class="uc fp-list">
    <input class="fi" placeholder="기업 찾기" value="${escAttr(fp.q)}" oninput="fpSearch(this.value)" style="width:100%;margin-bottom:8px">
    <div class="fp-list-h">배정 안 된 기업 <span style="color:var(--re)">${waiting.length}</span>
      <span class="fp-list-sub">${ro ? '' : '줄을 누른 뒤 도면에서 칸을 차례로 누르세요'}</span></div>
    <div class="fp-list-rows">${waiting.map(x => row(x, true)).join('') || '<div class="fp-list-empty">모두 배정됐어요</div>'}</div>
  </div>
  <div class="uc fp-list">
    <div class="fp-list-h">배정된 기업 ${placed.length}
      <span class="fp-list-sub">확정 ${nConf} · 미정 ${placed.length - nConf}</span></div>
    <div class="fp-list-rows">${placed.map(x => row(x, false)).join('') || '<div class="fp-list-empty">아직 없어요</div>'}</div>
  </div>`;
}

/* ── 기업 카드 — 칸 고르기·직접 입력·되돌리기·확정 ──
   고르는 동안 «2칸 중 1칸»을 보이고, 실제 부스 수(boothQtyInfo().actual)만큼 차면 저장한다. 수량이 빈 곳은 «완료»로만 저장.
   확정/미정은 번호가 정해진 뒤 카드 맨 아래에서 한 번만 */
const wantOf = (x) => boothQtyInfo(x).actual;   // null = 수량 미입력
function coCard(all, ro){
  const id = fp.pick || fp.co;
  const x = id && activeExhibitors(exhEvent).find(e => e.id === id);
  if(!x) return '';
  const no = String(x.booth_no || '').trim();
  const want = wantOf(x);
  const picking = fp.pick === x.id && !ro;
  const k = fp.draft.length;
  const chips = fp.draft.map(c => `<button class="fp-chip" onclick="fpDraftDel('${escAttr(c)}')" title="눌러서 빼기">${escapeHtml(c)} ×</button>`).join('');
  const prog = picking ? `<div class="fp-prog">
      <b>${want ? `${want}칸 중 ${k}칸` : `수량 미입력 · ${k}칸 고름`}</b>${k ? ` → ${escapeHtml(composeBoothNo(fp.draft))}` : ''}
      <div class="fp-chips">${chips}</div>
      <div class="fp-hint">${want ? `도면에서 칸을 차례로 누르세요 — 다시 누르면 빠져요. ${want}칸이 차면 저장돼요.` : '부스 수량이 비어 있어 자동 저장하지 않아요 — 다 고른 뒤 «완료»를 누르세요.'}</div>
      <div class="fp-acts"><button class="btn bs bp" onclick="fpDraftSave()"${k || no ? '' : ' disabled'}>완료</button><button class="btn bs" onclick="fpPick(null)">취소</button></div>
    </div>` : '';
  return `<div class="uc fp-co">
    <div class="fp-co-h"><span class="fp-co-name" title="${escAttr(exhNames(x).en || '')}">${escapeHtml(exhNames(x).ko)}</span>
      <button class="btn bs" onclick="fpShowCo(null)" title="카드 닫기">✕</button></div>
    <div class="fp-co-sub">${escapeHtml(qtyText(x))} · 번호 <b>${no ? escapeHtml(no) : '없음'}</b>${no ? ` (${parseBooth(no).count}칸)` : ''}
      <span style="cursor:pointer;color:var(--ak)" onclick="openExhDr('${escAttr(x.id)}','progress')">진행 탭 ›</span></div>
    ${prog}
    ${ro ? '' : `${picking ? '' : `<div class="fp-acts"><button class="btn bs bp" onclick="fpPick('${escAttr(x.id)}')">도면에서 칸 고르기</button></div>`}
    <div class="fp-type"><input class="fi" id="fp-type-no" placeholder="번호 직접 입력 (예: 359, 361)" value="${escAttr(picking && k ? composeBoothNo(fp.draft) : no)}"
        onkeydown="if(event.key==='Enter')fpTypeNo(this.value)"><button class="btn bs" onclick="fpTypeNo(document.getElementById('fp-type-no').value)">적용</button></div>`}
    ${fp.msg ? `<div class="fp-msg">${escapeHtml(fp.msg)}</div>` : ''}
    ${no ? `<div class="fp-acts fp-last">${ro ? `<span class="pill ${isConfirmed(x) ? 'p-blue' : 'p-amber'}">${isConfirmed(x) ? '확정' : '미정'}</span>`
      : `<div class="seg" title="진행현황의 «부스 배정 확정»과 같은 값이에요 — 번호를 다 정한 뒤 한 번만">
          <button class="seg-b${isConfirmed(x) ? '' : ' on'}" onclick="fpConfirm('${escAttr(x.id)}', false)">미정</button>
          <button class="seg-b${isConfirmed(x) ? ' on' : ''}" onclick="fpConfirm('${escAttr(x.id)}', true)">확정</button></div>
        <button class="btn bs" onclick="fpUnassign('${escAttr(x.id)}')" title="이 기업의 부스 번호를 비웁니다">번호 비우기</button>`}</div>` : ''}
  </div>`;
}

/* 모든 도면에서 이 번호 칸이 몇 개인가 — 겹친 번호(같은 번호 두 칸)를 알리려고 */
function cellCount(no){
  const t = String(no).trim();
  return (fp.plans || []).reduce((a, p) => a + p.booths.filter(b => String(b.no).trim() === t).length, 0);
}
/* 이 기업의 지금 번호가 덮는 도면 칸들 — 고르기를 시작할 때 초안으로. 조각과 똑같은 칸이 있으면 그 칸만(39-1 기업에 39가 섞이지 않게) */
function cellsOf(x){
  return boothDraftCells(x.booth_no, allBoothNos());
}
/* patchExh 결과 → 못 했을 때의 까닭 한 줄(리뷰 12-24). patchExh가 실패·충돌이면 이미 옛 값으로 되돌려 놓는다 */
function failWhy(r){
  if(r && r.locked) return '진행 완료된 행사라 잠겨 있어요(열람만). 설정 › 행사 관리 › 진행 파트에서 «진행 중»으로 되돌리면 고칠 수 있어요.';
  if(r && r.conflict) return '그 사이 다른 사람이 이 기업을 고쳤어요 — 지금 값으로 다시 확인해 주세요.';
  return '서버에 저장되지 않았어요 — 네트워크를 확인하고 다시 해 주세요.';
}
/* 칸 하나 넣기/빼기 */
function toggleCell(b){
  const x = activeExhibitors(exhEvent).find(e => e.id === fp.pick);
  if(!x){ fp.pick = null; return redraw(); }
  const no = String(b.no).trim();
  fp.msg = '';
  if(fp.draft.includes(no)){ fp.draft = fp.draft.filter(c => c !== no); return redraw(); }
  const want = wantOf(x);
  if(want && fp.draft.length >= want){ fp.msg = `이미 ${want}칸이 다 찼어요 — 뺄 칸을 먼저 누르세요.`; return redraw(); }
  if(b.state === 'blocked' && !exhOfBooth(no, activeExhibitors(exhEvent)).length){
    fp.msg = `부스 ${no}은(는) 배정불가 칸이에요${b.memo ? ` (${b.memo})` : ''}.`; return redraw();
  }
  if(b.state === 'hold' && !confirm(`부스 ${no}은(는) 보류 칸이에요${b.memo ? ` (${b.memo})` : ''}. 그래도 넣을까요?`)) return redraw();
  if(cellCount(no) > 1 && !confirm(`번호 ${no}이(가) 도면에 ${cellCount(no)}칸 있어요(번호 겹침). 그래도 넣을까요?`)) return redraw();
  const taken = exhOfBooth(no, activeExhibitors(exhEvent)).filter(e => e.id !== x.id);
  if(taken.length && !confirm(`부스 ${no}에는 이미 ${taken.map(e => exhNames(e).ko).join(', ')}이(가) 있어요. 같이 쓰는 칸으로 넣을까요?\n(그 기업의 번호는 바뀌지 않아요)`)) return redraw();
  fp.draft = [...fp.draft, no];
  if(want && fp.draft.length === want) return saveNo(x, composeBoothNo(fp.draft));
  redraw();
}
function fpDraftDel(no){ fp.draft = fp.draft.filter(c => c !== no); fp.msg = ''; redraw(); }
function fpDraftSave(){
  const x = activeExhibitors(exhEvent).find(e => e.id === fp.pick);
  if(!x) return;
  if(!fp.draft.length) return fpUnassign(x.id);
  saveNo(x, composeBoothNo(fp.draft));
}
/* 번호 저장 — 진행 탭과 같은 booth_no 칸 하나에만, 기존 patchExh로. 부스 수·청구 수·금액은 건드리지 않는다(오너 12-11) */
async function saveNo(x, newNo, why = '배치도 배정'){
  const old = String(x.booth_no || '').trim();
  /* 지금 번호 가운데 도면에 없는 것은 칸으로 고를 수 없어 저장하면 빠진다 — 알리고 묻는다 */
  if(why === '배치도 배정' && old){
    const nos = allBoothNos();
    const lost = boothParts(old).filter(part => !boothCellNos(part).some(c => nos.has(c)));
    if(lost.length && !confirm(`${exhNames(x).ko}의 지금 번호 가운데 ${lost.join(', ')}은(는) 도면에 없어 저장하면 빠져요.\n${old} → ${newNo}(으)로 바꿀까요?`)) return redraw();
  }
  const pick = fp.pick, draft = fp.draft;   // 못 하면 고르던 칸으로 돌아가 다시 고를 수 있게
  fp.pick = null; fp.draft = []; fp.co = x.id;
  if(newNo === old){ fp.msg = '번호가 그대로예요.'; return redraw(); }
  /* 결과를 보고 나서 «저장했어요»를 적는다(리뷰 12-24) — 실패·충돌·잠금이면 patchExh가 옛 번호로 되돌려 놓고, 여기서 까닭을 적는다 */
  fp.msg = '저장 중…';
  const r = await patchExh(x.id, { booth_no: newNo }, why);
  if(!r || !r.ok){
    fp.pick = pick; fp.draft = draft; fp.co = x.id;
    fp.msg = `저장하지 못했어요: ${failWhy(r)} 번호는 ${String(x.booth_no || '').trim() || '빈 번호'} 그대로예요.`;
    return redraw();
  }
  fp.undo = { id: x.id, prev: old, next: newNo };
  const want = wantOf(x), cnt = parseBooth(newNo).count;
  fp.msg = `저장했어요: ${newNo || '빈 번호'}` + (newNo && want && cnt !== want ? ` — 배치도 ${cnt}칸 / 부스 수 ${want}. 부스 수(청구)는 진행 탭에서 맞춰 주세요.` : '');
  redraw();
}
/* 같은 자리에서 «359, 361» 직접 입력 — 도면에 없는 번호·겹친 번호·다른 기업 칸은 먼저 묻는다 */
function fpTypeNo(v){
  const x = activeExhibitors(exhEvent).find(e => e.id === (fp.pick || fp.co));
  if(!x) return;
  const t = String(v || '').trim();
  if(!t) return fpUnassign(x.id);
  const nos = allBoothNos();
  const notOn = [], dup = new Set(), taken = new Set();
  for(const part of boothParts(t)){
    const p = parseBooth(part);
    const cells = p.kind === 'range' ? Array.from({ length: p.last - p.first + 1 }, (_, k) => String(p.first + k)) : [part];
    for(const c of cells){
      const hitNo = nos.has(c) ? c : (p.kind === 'split' && nos.has(String(p.first)) ? String(p.first) : null);
      if(!hitNo){ notOn.push(c); continue; }
      if(cellCount(hitNo) > 1) dup.add(hitNo);
      exhOfBooth(hitNo, activeExhibitors(exhEvent)).filter(e => e.id !== x.id).forEach(e => taken.add(`${hitNo} ${exhNames(e).ko}`));
    }
  }
  const over = boothOverlap(t);   // «359, 359-360»처럼 같은 칸을 두 번 적음 — 한 번만 센다
  const warn = [over.length && `두 번 적힌 칸: ${over.join(', ')} (한 칸으로 셉니다)`, notOn.length && `도면에 없는 번호: ${notOn.join(', ')}`, dup.size && `도면에 두 칸 이상인 번호: ${[...dup].join(', ')}`,
    taken.size && `다른 기업이 있는 칸: ${[...taken].join(', ')} (그 기업 번호는 그대로)`].filter(Boolean);
  if(warn.length && !confirm(`${warn.join('\n')}\n\n${exhNames(x).ko}의 번호를 «${t}»(으)로 저장할까요?`)) return redraw();
  saveNo(x, t, '배치도 번호 입력');
}
async function fpUndo(){
  const u = fp.undo; if(!u) return;
  const x = activeExhibitors(exhEvent).find(e => e.id === u.id);
  if(!x){ fp.undo = null; return redraw(); }
  if(String(x.booth_no || '').trim() !== u.next){ fp.undo = null; fp.msg = '그 뒤에 번호가 바뀌어 되돌리지 않았어요.'; return redraw(); }
  fp.undo = null; fp.pick = null; fp.draft = []; fp.co = x.id; fp.msg = '되돌리는 중…';
  const r = await patchExh(x.id, { booth_no: u.prev }, '배치도 배정 되돌리기');
  if(!r || !r.ok){
    fp.undo = u;   // 되돌리기 줄을 남겨 다시 누를 수 있게
    fp.msg = `되돌리지 못했어요: ${failWhy(r)} 번호는 ${String(x.booth_no || '').trim() || '빈 번호'} 그대로예요.`;
    return redraw();
  }
  fp.msg = `되돌렸어요: ${u.prev || '빈 번호'}`;
  redraw();
}
function fpShowCo(id){ fp.co = id; if(!id){ fp.pick = null; fp.draft = []; } fp.msg = ''; redraw(); }

/* 배정된 기업을 누르면 그 부스가 있는 도면으로 가서 고른다 */
function fpGoBooth(exhId){
  const x = activeExhibitors(exhEvent).find(e => e.id === exhId);
  if(!x) return;
  for(const p of fp.plans || []){
    const i = p.booths.findIndex(b => exhOfBooth(b.no, [x]).length);
    if(i >= 0){ fp.all = false; fp.cur = p.id; fp.sel = i; fp.selZ = -1; fp.pick = null; fp.draft = []; return redraw(); }
  }
}

/* ── 끌어 옮기기 / 누르기 ── */
let drag = null;
function svgPoint(e){
  const svg = document.getElementById('fp-svg');
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
const snap = (v) => Math.round(v / GRID) * GRID;

/* 고정 상태에서 손가락으로 누르면 바로 고르지 않고, 떼었을 때 거의 안 움직였으면 그때 고른다.
   밀어서 스크롤하는 중에 부스가 골라지거나(기업을 고른 채면) 배정되는 일이 없게. 브라우저가 스크롤로 가져가면 pointercancel이 온다 */
function fpDown(e){
  if(e.pointerType === 'touch' && !canMove() && !e.fpTap){
    const x0 = e.clientX, y0 = e.clientY, target = e.target;
    const up = (u) => { off(); if(Math.hypot(u.clientX - x0, u.clientY - y0) < 10) fpDown({ target, clientX: x0, clientY: y0, pointerType: 'touch', fpTap: true, preventDefault(){} }); };
    const off = () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', off); };
    window.addEventListener('pointerup', up, { once: true });
    window.addEventListener('pointercancel', off, { once: true });
    return;
  }
  const g = e.target.closest('.fp-booth');
  const p = curPlan();
  const gz = !g && e.target.closest('.fp-zone');
  if(gz){
    const zi = +gz.dataset.z, z = p.zones[zi];
    fp.sel = -1;
    if(!canMove()){ fp.selZ = zi; redraw(); return; }
    const s = svgPoint(e);
    drag = { z: true, i: zi, dx: s.x - z.x, dy: s.y - z.y, moved: false, x0: z.x, y0: z.y };
    e.preventDefault();
    window.addEventListener('pointermove', fpMove);
    window.addEventListener('pointerup', fpUp, { once: true });
    return;
  }
  if(!g){ if(!fp.pick && (fp.sel !== -1 || fp.selZ !== -1)){ fp.sel = -1; fp.selZ = -1; redraw(); } return; }
  fp.selZ = -1;
  const i = +g.dataset.i;
  const b = p.booths[i];
  /* 기업을 고른 채로 칸을 누르면 그 칸을 넣거나(다시 누르면) 뺀다 — 끌기보다 먼저. 고정 상태에서도 된다(칸 위치는 안 바뀜) */
  if(fp.pick){ toggleCell(b); return; }
  if(!canMove()){ fp.sel = i; fp.co = null; redraw(); return; }
  const s = svgPoint(e);
  drag = { i, dx: s.x - b.x, dy: s.y - b.y, moved: false, x0: b.x, y0: b.y };
  e.preventDefault();
  window.addEventListener('pointermove', fpMove);
  window.addEventListener('pointerup', fpUp, { once: true });
}
function fpMove(e){
  if(!drag) return;
  const p = curPlan(); const b = drag.z ? p.zones[drag.i] : p.booths[drag.i];
  const s = svgPoint(e);
  const nx = Math.max(0, Math.min((+p.width) - b.w, snap(s.x - drag.dx)));
  const ny = Math.max(0, Math.min((+p.height) - b.h, snap(s.y - drag.dy)));
  if(nx === b.x && ny === b.y) return;
  b.x = nx; b.y = ny; drag.moved = true;
  const g = document.querySelector(drag.z ? `#fp-svg .fp-zone[data-z="${drag.i}"]` : `#fp-svg .fp-booth[data-i="${drag.i}"]`);
  if(g) g.setAttribute('transform', `translate(${nx - drag.x0} ${ny - drag.y0})`);
}
function fpUp(){
  window.removeEventListener('pointermove', fpMove);
  const d = drag; drag = null;
  if(!d) return;
  if(d.z) fp.selZ = d.i; else fp.sel = d.i;
  if(d.moved) savePlan(curPlan());
  redraw();
}

/* ── 배정 ── 칸 고르기·저장은 위 «기업 카드»(toggleCell·saveNo·fpTypeNo) */
/* 진행현황 «부스 배정 확정»과 같은 칸을 켜고 끈다 — 켤 때 오늘 날짜를 함께 찍는다(toggleExhFlag와 같은 규칙) */
async function fpConfirm(exhId, on){
  const x = activeExhibitors(exhEvent).find(e => e.id === exhId);
  if(!x || isConfirmed(x) === on) return;
  const r = await patchExh(exhId, on ? { booth_confirmed: 'yes', booth_confirmed_at: td() } : { booth_confirmed: '', booth_confirmed_at: '' },
    on ? '부스 배정 확정' : '부스 배정 미정');
  /* 성공은 버튼이 바뀌어 보인다. 못 했으면 patchExh가 되돌려 놓으니 까닭만 카드에 */
  if(!r || !r.ok){ fp.co = x.id; fp.msg = `${on ? '확정' : '미정'}으로 바꾸지 못했어요: ${failWhy(r)}`; redraw(); }
}
function fpUnassign(exhId){
  const x = activeExhibitors(exhEvent).find(e => e.id === exhId);
  if(!x || !String(x.booth_no || '').trim()) return;
  if(!confirm(`${exhNames(x).ko}의 부스 번호(${x.booth_no})를 비울까요?`)) return;
  saveNo(x, '', '배치도 배정 해제');
}

/* ── 밑그림 ──
   한 도면에 그림 한 장. 테두리(0,0)~(가로,세로 m)에 꼭 맞게 깐다 — 올릴 때 홀 안쪽을 비율 그대로 골라 자르므로
   늘어나지 않는다. 보기 끄기는 이 화면에서만(그림은 그대로). */
const BG_LONG = 2400;                 // 올리는 그림 긴 변(px) — 3×3m 칸 선이 또렷한 정도
const BG_MAX = 3 * 1024 * 1024;       // 서버 한도와 같게(routes/floor-plans.js)
const bgOn = (p) => fp.bg && !!p.bg_url && !!planBgSrc(p.bg_url);
function bgLayer(p, W, H){
  if(!fp.bg || !p.bg_url) return '';
  const src = planBgSrc(p.bg_url);
  if(!src){ if(!planBgError(p.bg_url)) loadPlanBg(p.bg_url).then(redraw); return ''; }
  return `<image href="${src}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none" style="pointer-events:none"/>`;
}
function bgButton(p, ro){
  if(!p.bg_url) return ro ? '' : `<button class="btn bs" onclick="fpBgPick()" title="홀 도면(PNG·JPG·PDF)을 부스 칸 뒤에 깝니다">밑그림 올리기</button>`;
  const err = planBgError(p.bg_url);
  return `<button class="btn bs" onclick="fpBgPanel()" title="${escAttr(err || '밑그림 보기·바꾸기·지우기')}"
    style="${err ? 'color:var(--re)' : ''}">밑그림${fp.bg ? '' : ' (숨김)'} ${fp.bgPanel ? '▴' : '▾'}</button>`;
}
function bgPanel(p, ro){
  const err = planBgError(p.bg_url);
  return `<div class="sec sec-bar" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:var(--fs-11_5)">
    <div class="seg"><button class="seg-b${fp.bg ? ' on' : ''}" onclick="fpBgShow(true)">보기</button><button class="seg-b${fp.bg ? '' : ' on'}" onclick="fpBgShow(false)">숨기기</button></div>
    ${ro ? '' : `<button class="btn bs" onclick="fpBgPick()">바꾸기…</button>
      <button class="btn bs" style="color:var(--re)" onclick="fpBgDel()">지우기</button>`}
    <span style="color:${err ? 'var(--re)' : 'var(--i4)'}">${err ? escapeHtml(err) : `그림은 도면 테두리(${+p.width}×${+p.height}m)에 맞춰 깔려요 — 칸이 그림과 어긋나면 «도면 설정»의 가로·세로나 칸 위치를 맞추세요`}</span>
  </div>`;
}
function fpBgPanel(){ fp.bgPanel = !fp.bgPanel; redraw(); }
function fpBgShow(on){ fp.bg = !!on; redraw(); }
async function fpBgDel(){
  const p = curPlan(); if(!p?.bg_url || !canEdit()) return;
  if(!confirm(`«${p.name}» 밑그림을 지울까요? 부스 칸·배정은 그대로예요.`)) return;
  const r = await deletePlanBg(p.id);
  if(!r.ok) return alert(r.error);
  p.bg_url = ''; fp.bgPanel = false; redraw();
}

/* 파일 고르기 → (PDF면 첫 쪽을 그림으로) → 홀 안쪽 고르기(가로:세로 = 도면 비율) → 잘라서 올리기 */
function fpBgPick(){
  const p = curPlan(); if(!p || !canEdit()) return;
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,application/pdf,.pdf';
  inp.onchange = async () => {
    const f = inp.files[0]; if(!f) return;
    try { openCrop(p, await fileToCanvas(f), f.name); }
    catch(e){ alert(e.message); }
  };
  inp.click();
}
async function fileToCanvas(file){
  const cv = document.createElement('canvas');
  const paint = (w, h) => { cv.width = w; cv.height = h; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); return g; };
  if(/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)){
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await doc.getPage(1);   // 도면은 첫 쪽 — 쪽마다 홀이 다르면 홀마다 따로 올린다
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(6, 4000 / Math.max(base.width, base.height)) });   // 넉넉히 그려 두고 자른다
    await page.render({ canvasContext: paint(Math.round(vp.width), Math.round(vp.height)), viewport: vp }).promise;
    return cv;
  }
  if(!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('PNG·JPG·WEBP 그림이나 PDF만 올릴 수 있어요');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('그림을 읽지 못했어요')); i.src = url; });
    const k = Math.min(1, 6000 / Math.max(img.naturalWidth, img.naturalHeight));
    paint(Math.round(img.naturalWidth * k), Math.round(img.naturalHeight * k)).drawImage(img, 0, 0, cv.width, cv.height);
    return cv;
  } finally { URL.revokeObjectURL(url); }
}

let crop = null;   // { p, cv, name, r: 세로/가로, s: {x, y, w}(그림 px) }
function fitSel(cv, r){   // 그림 안에 들어가는 가장 큰 «가로:세로 = 1:r» 네모, 가운데
  const w = Math.min(cv.width, cv.height / r);
  return { x: (cv.width - w) / 2, y: (cv.height - w * r) / 2, w };
}
function openCrop(p, cv, name){
  crop = { p, cv, name, r: (+p.height || 1) / (+p.width || 1) };
  crop.s = fitSel(cv, crop.r);
  document.getElementById('fp-crop')?.remove();
  const el = document.createElement('div');
  el.id = 'fp-crop'; el.className = 'mw on';
  el.innerHTML = `<div class="modal" style="width:min(1100px,94vw);max-width:none">
    <div class="mh"><div class="mt2">밑그림 — ${escapeHtml(p.name || '도면')} (${+p.width}×${+p.height}m)</div>
      <button class="mc" onclick="document.getElementById('fp-crop')?.remove()">✕</button></div>
    <div class="mb">
      <div style="font-size:var(--fs-11_5);color:var(--i3);margin-bottom:8px;line-height:1.6">
        홀 <b>안쪽 벽</b>의 왼쪽 위에서 오른쪽 벽까지 끌어 고르세요. 세로는 도면 비율(${+p.width}:${+p.height})대로 따라옵니다.
        고른 네모가 도면 테두리가 돼요. 이미 홀 크기로 잘라 둔 그림이면 «그림 전체».</div>
      <div id="fp-crop-box" style="position:relative;display:inline-block;max-width:100%;cursor:crosshair;touch-action:none;user-select:none">
        <img src="${cv.toDataURL('image/png')}" style="display:block;max-width:100%;max-height:64vh" draggable="false">
        <div id="fp-crop-sel" style="position:absolute;border:2px solid var(--a);box-shadow:0 0 0 9999px rgba(0,0,0,.35);pointer-events:none"></div>
      </div>
      <div id="fp-crop-msg" style="font-size:var(--fs-11);color:var(--i4);margin-top:6px"></div>
    </div>
    <div class="mf2"><button class="btn bs" onclick="fpCropAll()">그림 전체</button>
      <button class="btn bs bp" id="fp-crop-ok" onclick="fpCropOk()">이 네모로 올리기</button></div></div>`;
  document.body.appendChild(el);
  el.querySelector('#fp-crop-box').addEventListener('pointerdown', cropDown);
  drawSel();
}
function drawSel(){
  const sel = document.getElementById('fp-crop-sel'); if(!sel || !crop) return;
  const { cv, s, r } = crop;
  Object.assign(sel.style, { left: `${s.x / cv.width * 100}%`, top: `${s.y / cv.height * 100}%`,
    width: `${s.w / cv.width * 100}%`, height: `${s.w * r / cv.height * 100}%` });
  const m = document.getElementById('fp-crop-msg');
  if(m) m.textContent = `고른 곳 ${Math.round(s.w)}×${Math.round(s.w * r)}px (그림 ${cv.width}×${cv.height}px) · 1m ≈ ${(s.w / (+crop.p.width || 1)).toFixed(1)}px`;
}
function cropAt(e){
  const img = document.querySelector('#fp-crop-box img').getBoundingClientRect();
  return { x: (e.clientX - img.left) / img.width * crop.cv.width, y: (e.clientY - img.top) / img.height * crop.cv.height };
}
function cropDown(e){
  if(!crop) return;
  e.preventDefault();
  const a = cropAt(e);
  const move = (ev) => {
    const b = cropAt(ev), { cv, r } = crop;
    const sx = Math.sign(b.x - a.x) || 1, sy = Math.sign(b.y - a.y) || 1;
    /* 가로·세로 중 더 많이 끈 쪽에 맞추고, 그림 밖으로는 못 나가게 */
    let w = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y) / r);
    w = Math.min(w, sx > 0 ? cv.width - a.x : a.x, (sy > 0 ? cv.height - a.y : a.y) / r);
    if(w < 8) return;
    crop.s = { x: sx > 0 ? a.x : a.x - w, y: sy > 0 ? a.y : a.y - w * r, w };
    drawSel();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
}
function fpCropAll(){ if(crop){ crop.s = fitSel(crop.cv, crop.r); drawSel(); } }
async function fpCropOk(){
  if(!crop) return;
  const { p, cv, s, r, name } = crop;
  const k = Math.min(1, BG_LONG / Math.max(s.w, s.w * r));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(s.w * k)); out.height = Math.max(1, Math.round(s.w * r * k));
  out.getContext('2d').drawImage(cv, s.x, s.y, s.w, s.w * r, 0, 0, out.width, out.height);
  /* 선 도면은 PNG가 작고 또렷하다. 사진처럼 커지면 JPEG로 */
  let type = 'image/png', data = out.toDataURL(type).split(',')[1];
  if(data.length * 3 / 4 > BG_MAX * 0.9){ type = 'image/jpeg'; data = out.toDataURL(type, 0.85).split(',')[1]; }
  if(data.length * 3 / 4 > BG_MAX) return alert('그림이 너무 커요(3MB까지) — 더 작은 그림으로 올려 주세요');
  const btn = document.getElementById('fp-crop-ok'); if(btn){ btn.disabled = true; btn.textContent = '올리는 중…'; }
  const res = await savePlanBg(p.id, { file: /\.pdf$/i.test(name) ? `${name} → PNG` : name, content_type: type, data, px_w: out.width, px_h: out.height });
  if(!res.ok){ if(btn){ btn.disabled = false; btn.textContent = '이 네모로 올리기'; } return alert(res.error); }
  p.bg_url = res.bg_url; fp.bg = true;
  document.getElementById('fp-crop')?.remove(); crop = null;
  redraw();
}

/* ── 도면·부스 고치기 ── */
function askNum(msg, def){
  const v = prompt(msg, def);
  if(v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : NaN;
}
function fpAddPlan(){
  if(!fp.plans || exhLocked() || (fp.plans.length && !fp.edit)) return;   // 첫 도면은 고정 상태에서도 — 고칠 도면이 아직 없다
  const name = prompt('도면 이름 (예: 1홀, 3층 그랜드볼룸)', `${(fp.plans.length + 1)}홀`);
  if(!name) return;
  const w = askNum('홀 가로 길이(m)', '60'); if(!w) return;
  const h = askNum('홀 세로 길이(m)', '40'); if(!h) return;
  const p = { id: 'FP-' + Date.now(), event_id: exhEvent, name: name.trim(), width: w, height: h,
    booths: [], zones: [], bg_url: '', sort_order: fp.plans.length, note: '' };
  fp.plans.push(p); fp.cur = p.id; fp.sel = -1; fp.all = false;
  fp.edit = true;   // 새 도면에는 이어서 부스 줄·구역을 놓으니 수정 모드로 연다
  savePlan(p, true); redraw();
}
function fpEditPlan(){
  const p = curPlan(); if(!p || !canEdit()) return;
  const name = prompt('도면 이름 — 비우면 이 도면을 지웁니다', p.name);
  if(name === null) return;
  if(!name.trim()){
    if(!confirm(`«${p.name}» 도면과 부스 칸 ${p.booths.length}개를 지울까요?\n기업의 부스 번호는 그대로 남습니다.`)) return;
    fp.plans = fp.plans.filter(q => q.id !== p.id); fp.cur = fp.plans[0]?.id || null; fp.sel = -1;
    if(p.bg_url) deletePlanBg(p.id);   // 그림이 주인 없이 남지 않게
    deleteFloorPlan(p.id); redraw(); return;
  }
  const w = askNum('홀 가로 길이(m)', p.width); if(!w) return;
  const h = askNum('홀 세로 길이(m)', p.height); if(!h) return;
  Object.assign(p, { name: name.trim(), width: w, height: h });
  savePlan(p, true); redraw();
}
/* 부스 한 줄을 한 번에 — 번호를 이어 매기고 빈 자리 맨 아래(통로 2m 띄워)에 놓는다 */
function fpAddRow(){
  const p = curPlan(); if(!p || !canEdit()) return;
  const nums = p.booths.map(b => parseInt(b.no, 10)).filter(Number.isFinite);
  const start = prompt('첫 부스 번호', String(nums.length ? Math.max(...nums) + 1 : 1));
  if(!start) return;
  const n = askNum('몇 칸?', '10'); if(!n) return;
  const w = askNum('부스 가로(m)', '3'); if(!w) return;
  const h = askNum('부스 세로(m)', '3'); if(!h) return;
  const bottom = p.booths.reduce((a, b) => Math.max(a, b.y + b.h), 0);
  let y = p.booths.length ? bottom + AISLE : AISLE;
  if(y + h > +p.height) y = Math.max(0, +p.height - h);
  const prefix = start.replace(/\d+$/, ''), s0 = parseInt(start.match(/\d+$/)?.[0] || '1', 10);
  for(let k = 0; k < n; k++){
    const x = Math.min(AISLE + k * w, Math.max(0, +p.width - w));
    p.booths.push({ no: prefix + (s0 + k), x, y, w, h });
  }
  fp.sel = -1; savePlan(p, true); redraw();
}
function fpSetBooth(k, v){
  const p = curPlan(); const b = p?.booths[fp.sel]; if(!b) return;
  if(!['state', 'memo'].includes(k) && !canEdit()) return redraw();   // 번호·크기는 «도면 수정» 중에만
  if(k === 'state'){ b.state = v === 'empty' ? '' : v; savePlan(p, true); return redraw(); }
  if(k === 'memo'){ b.memo = String(v).trim(); savePlan(p); return redraw(); }
  if(k === 'no'){
    const nv = String(v).trim(), ov = String(b.no).trim(); if(!nv || nv === ov) return redraw();
    /* 이 칸을 쓰는 기업 — 초안 칸(boothDraftCells)과 같은 기준. 쉼표 번호(«359, 361»)는 그 조각만 따라 바꾼다(리뷰 12-24).
       범위(415-416) 안·분할(39-1)의 앞 번호는 글자로 따라 바꿀 수 없어 저장 전에 누구 번호가 어긋나는지 알리고 묻는다 */
    const nos = allBoothNos();
    const hit = activeExhibitors(exhEvent).filter(x => boothDraftCells(x.booth_no, nos).includes(ov))
      .map(x => ({ x, r: renumberBooth(x.booth_no, ov, nv) })).filter(h => h.r);
    const stuck = hit.filter(h => h.r.stuck), follow = hit.filter(h => h.r.next);
    if(stuck.length && !confirm(`칸 번호 ${ov} → ${nv}\n${stuck.map(h => `${exhNames(h.x).ko} (${String(h.x.booth_no).trim()})`).join(', ')}의 번호는 범위·분할 번호라 따라 바꿀 수 없어요 — 바꾸면 이 기업 번호가 도면과 어긋나요.\n그래도 칸 번호를 바꿀까요? (그 기업 번호는 진행 탭이나 «번호 직접 입력»으로 맞춰 주세요)`)) return redraw();
    /* 칸 번호를 바꾸면 그 번호로 배정된 기업도 따라간다 — 안 그러면 기업이 배치 밖으로 떨어진다.
       기업 번호를 먼저 모두 저장하고, 다 됐을 때만 도면 번호를 저장한다(리뷰 2차 12-24 — 일부만 실패하면 도면만 새 번호로 남았다) */
    if(follow.length && confirm(`이 부스에 배정된 ${follow.map(h => `${exhNames(h.x).ko} (${String(h.x.booth_no).trim()} → ${h.r.next})`).join(', ')}의 부스 번호도 바꿀까요?`)){
      return renumberWithCompanies(p, b, ov, nv, follow);
    }
    b.no = nv;
  } else {
    const n = Number(v); if(!(n > 0)) return redraw();
    b[k] = n;
  }
  savePlan(p); redraw();
}
/* 칸 번호 + 기업 번호 함께 바꾸기 — 순서는 domain/booth-renum.js. 도면 번호는 기업이 모두 새 번호가 된 뒤에만 바꾼다.
   못 하면 새 번호가 된 기업을 옛 번호로 되돌리고(그 사이 남이 바꾼 값은 덮지 않음), 되돌리지도 못하면 닫기 전까지 남는 알림(fp.alerts — 시작한 행사 배치도에서만 보임) */
async function renumberWithCompanies(p, b, ov, nv, follow){
  if(fp.renum){
    fp.msg = fp.renum.ev === fp.ev ? '앞선 칸 번호 바꾸기를 저장하는 중이에요 — 끝난 뒤 다시 해 주세요.'
      : '다른 행사 배치도에서 칸 번호 바꾸기를 저장하는 중이에요 — 끝난 뒤 다시 해 주세요.';
    return redraw();
  }
  /* 시작한 행사를 붙들어 둔다 — 저장하는 사이 다른 행사로 옮겨도 기업 찾기·되돌리기·알림은 이 행사 것으로 */
  const ev = p.event_id || fp.ev;
  const list = follow.map(h => ({ id: h.x.id, name: exhNames(h.x).ko, prev: String(h.x.booth_no || '').trim(), next: h.r.next }));
  fp.renum = { ev, ov, nv }; redraw();
  const cur = (id) => String(activeExhibitors(ev).find(e => e.id === id)?.booth_no ?? '').trim();
  const out = await renumberFollow({
    follow: list,
    current: cur,
    apply: (h) => patchExh(h.id, { booth_no: h.next }, '배치도 번호 변경'),
    savePlan: async () => {
      /* 기다리는 동안 이 칸이 지워졌거나 번호가 바뀌었으면 도면을 고치지 않는다(못 한 것으로 보고 기업을 되돌린다) */
      if(!p.booths.includes(b) || String(b.no).trim() !== ov) return { ok: false, r: { gone: true } };
      b.no = nv;
      const r = await savePlan(p, true);
      if(r && r.ok) return { ok: true, r };
      if(String(b.no).trim() === nv) b.no = ov;   // 도면도 옛 번호 그대로 — 화면을 서버와 맞춘다
      return { ok: false, r };
    },
    revert: (h) => revertBoothNo(h, ev),
  });
  fp.renum = null;
  if(out.ok){ if(fp.ev === ev) fp.msg = ''; return redraw(); }
  fp.alerts.push({ id: ++alertSeq, ev, ...renumAlert(ov, nv, out) });
  redraw();
}
let alertSeq = 0;
/* 되돌리기 — patchExh는 충돌하면 «덮어쓰기» 창을 띄우므로 쓰지 않고, 내가 넣은 번호(next)를 본 값으로 보낸다.
   그 사이 남이 바꿨으면 서버가 거절 → 그 값을 화면에 받아 두고 덮지 않는다 */
async function revertBoothNo(h, ev){
  const x = activeExhibitors(ev).find(e => e.id === h.id);
  if(!x) return { fail: null };
  const now = String(x.booth_no || '').trim();
  if(now !== h.next) return { changed: now };
  /* 잠금(진행 완료) 판정은 시작한 행사(ev)로 — 그 사이 진행 완료된 다른 행사로 옮겨도 되돌리기가 막히지 않게.
     guardWrite는 부를 때 바로 판정하므로 부르는 순간에만 잡고 곧 푼다(기다리는 동안 다른 저장에 번지지 않음).
     풀 때는 null이 아니라 원래 값으로 — 기업 창이 열려 있으면 그 값이 창 기업의 행사라, 지우면 끝난 행사의 창 저장이 통과한다 */
  const was = exhLockEv();
  setExhLockEv(ev);
  let pending;
  try { pending = saveExhibitor({ id: h.id, booth_no: h.prev, updated_at: td() }, { booth_no: x.booth_no }); }
  finally { setExhLockEv(was); }
  const r = await pending;
  if(r && r.conflict){
    if(r.current) Object.assign(x, r.current);
    refreshExhViews();
    return { changed: String(x.booth_no || '').trim() };
  }
  if(!r || !r.ok) return { fail: r };
  const before = { booth_no: x.booth_no };
  x.booth_no = h.prev; x.updated_at = td();
  refreshExhViews();
  logExhEdit(x, { booth_no: h.prev }, before, '배치도 번호 변경 되돌리기');
  return 'ok';
}
function renumAlert(ov, nv, out){
  const why = out.failed.length ? failWhy(out.failed[0].r)
    : out.plan?.r?.gone ? '저장하는 사이 이 칸이 지워졌거나 번호가 바뀌었어요.'
    : out.plan?.r?.locked ? failWhy(out.plan.r) : '도면을 서버에 저장하지 못했어요 — 네트워크를 확인하고 다시 해 주세요.';
  const lines = [`칸 번호 바꾸기(${ov} → ${nv})를 하지 않았어요. 도면 번호는 ${ov} 그대로예요. ${why}`];
  if(out.failed.length) lines.push(`번호를 바꾸지 못한 기업: ${out.failed.map(({ h, now }) => `${h.name} (${now || '빈 번호'})`).join(', ')}`);
  if(out.reverted.length) lines.push(`옛 번호로 되돌린 기업: ${out.reverted.map(h => `${h.name} (${h.prev})`).join(', ')}`);
  if(out.changed.length) lines.push(`그 사이 다른 사람이 바꿔 그대로 둔 기업: ${out.changed.map(({ h, now }) => `${h.name} (지금 ${now || '빈 번호'})`).join(', ')} — 도면 번호(${ov})와 맞는지 확인해 주세요.`);
  const bad = out.stuck.length > 0;
  if(bad) lines.push(`⚠ 도면과 어긋남 — 되돌리지 못한 기업: ${out.stuck.map(({ h, now }) => `${h.name} (지금 ${now || '빈 번호'}, 도면 ${ov})`).join(', ')}. 진행 탭이나 «번호 직접 입력»으로 ${ov}에 맞춰 주세요.`);
  return { bad, lines };
}
function fpCloseAlert(id){ fp.alerts = fp.alerts.filter(a => a.id !== id); redraw(); }
function fpDupBooth(){
  const p = curPlan(); const b = p?.booths[fp.sel]; if(!b || !canEdit()) return;
  const m = String(b.no).match(/^(.*?)(\d+)$/);
  const no = m ? m[1] + (+m[2] + 1) : b.no + "'";
  p.booths.push({ ...b, no, x: Math.min(b.x + b.w, +p.width - b.w) });
  fp.sel = p.booths.length - 1; savePlan(p); redraw();
}
function fpDelBooth(){
  const p = curPlan(); const b = p?.booths[fp.sel]; if(!b || !canEdit()) return;
  if(!confirm(`부스 칸 ${b.no}을(를) 도면에서 지울까요? 기업의 부스 번호는 그대로 남습니다.`)) return;
  p.booths.splice(fp.sel, 1); fp.sel = -1; savePlan(p); redraw();
}
/* 구역 — 세미나·컨퍼런스·무대·라운지. 부스 번호가 없고 기업을 배정하지 않는다 */
function fpAddZone(){
  const p = curPlan(); if(!p || !canEdit()) return;
  const label = prompt('구역 이름 (예: 세미나, 컨퍼런스룸, 무대, 라운지)', '세미나');
  if(!label || !label.trim()) return;
  const w = askNum('가로(m)', '12'); if(!w) return;
  const h = askNum('세로(m)', '9'); if(!h) return;
  p.zones = p.zones || [];
  p.zones.push({ label: label.trim(), x: Math.max(0, Math.min(AISLE, +p.width - w)), y: Math.max(0, Math.min(AISLE, +p.height - h)), w, h });
  fp.sel = -1; fp.selZ = p.zones.length - 1; savePlan(p, true); redraw();
}
function fpSetZone(k, v){
  const p = curPlan(); const z = p?.zones?.[fp.selZ]; if(!z || !canEdit()) return;
  if(k === 'label'){ if(!String(v).trim()) return redraw(); z.label = String(v).trim(); }
  else { const n = Number(v); if(!(n > 0)) return redraw(); z[k] = n; }
  savePlan(p); redraw();
}
function fpDelZone(){
  const p = curPlan(); const z = p?.zones?.[fp.selZ]; if(!z || !canEdit()) return;
  if(!confirm(`구역 «${z.label}»을(를) 지울까요?`)) return;
  p.zones.splice(fp.selZ, 1); fp.selZ = -1; savePlan(p); redraw();
}
/* 도면을 바꿔도 고르던 칸은 그대로 — 다른 홀 칸과 섞어 고를 수 있다 */
function fpSelPlan(id){ fp.all = false; fp.cur = id; fp.sel = -1; fp.selZ = -1; redraw(); }
/* 기업 고르기 — 지금 번호의 칸들로 시작한다(359를 가진 2부스 기업은 361만 누르면 «359, 361»로 저장). 같은 줄을 다시 누르거나 null이면 그만 */
function fpPick(id){
  fp.msg = '';
  if(!id || fp.pick === id){ fp.pick = null; fp.draft = []; return redraw(); }
  const x = activeExhibitors(exhEvent).find(e => e.id === id);
  if(!x) return;
  fp.co = id; fp.sel = -1; fp.selZ = -1;
  if(exhLocked()){ fp.pick = null; return redraw(); }   // 열람 전용 — 카드만 보인다
  fp.pick = id; fp.draft = cellsOf(x);
  /* 칸이 있는 도면으로 — 지금 보는 도면에 이 기업 칸이 없을 때만 */
  const cur = curPlan();
  if(fp.draft.length && !(cur && cur.booths.some(b => fp.draft.includes(String(b.no).trim())))){
    const p = (fp.plans || []).find(q => q.booths.some(b => fp.draft.includes(String(b.no).trim())));
    if(p){ fp.all = false; fp.cur = p.id; }
  }
  redraw();
}
function fpEditMode(on){ fp.edit = !!on && !exhLocked(); redraw(); }
/* d = -1 작게 / +1 크게 / 0 맞춤 */
function fpZoom(d){ fp.zoom = d === 0 ? 1 : Math.max(1, Math.min(4, +(fp.zoom + d * 0.5).toFixed(1))); redraw(); }
let qTimer = null;
function fpSearch(v){
  fp.q = v; clearTimeout(qTimer);
  qTimer = setTimeout(() => {
    redraw();
    const el = document.querySelector('#fp-root input[placeholder="기업 찾기"]');
    if(el){ el.focus(); el.setSelectionRange(v.length, v.length); }
  }, 200);
}

Object.assign(window, { renderFloorView, fpDown, fpAddPlan, fpEditPlan, fpAddRow, fpSetBooth, fpCloseAlert, fpDupBooth,
  fpDelBooth, fpAddZone, fpSetZone, fpDelZone, fpSelPlan, fpGoBooth, fpConfirm, fpAll, fpPick, fpZoom, fpSearch, fpUnassign,
  fpDraftDel, fpDraftSave, fpTypeNo, fpUndo, fpShowCo,
  fpBgPanel, fpBgShow, fpBgPick, fpBgDel, fpCropAll, fpCropOk, fpEditMode });
