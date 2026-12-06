/* ══════════════════════════════════════════════════════════════
   shared/filter-fold.js — 필터를 «필터 ▾» 단추 하나로 접고, 고른 것만 칩으로 보인다
   (레이아웃 2단계, 2026-12-06 — 기획안 안 A)

   화면마다 필터 모양이 달랐다 — DB는 네 줄(254px, 휴대폰 388px로 화면 절반), 행사 참가자는 칩 네 줄,
   연사·전시는 진행 칩 한 줄, 활동 로그는 사이드와 본문에 같은 칩 두 벌. 그래서 한 모양으로 맞춘다:

     [필터 ▾ n] [고른 필터 ✕] [고른 필터 ✕] … 모두 풀기

   - 필터 판(.ff-panel)은 데스크톱에서는 단추 아래로 펼치는 판, 휴대폰(768px 이하)에서는 아래에서 올라오는 시트.
   - 판 안에는 화면이 원래 그리던 필터 칸을 «그대로» 옮겨 둔다 — 같은 id·같은 onclick·같은 상태 변수라
     거르는 조건과 결과는 전과 같다. 이 파일은 거르기를 하지 않는다. 열고 닫기와 칩만 맡는다.
   - 칩은 화면이 «지금 걸린 것»을 [{ label, title?, clear }]로 넘긴다. clear는 그 화면의 원래 함수를 부른다.
   - 화면을 통째로 다시 그리는 탭(행사·연사·전시)도 판이 열린 채로 남도록, 열린 판 id를 여기서 기억한다.
     판 안 칩을 누를 때마다 닫히면 두 가지를 고르는 데 판을 두 번 열어야 한다.
═══════════════════════════════════════════════════════════════ */
import { escapeHtml } from '../utils.js';

let openId = '';            // 지금 열린 판 — 화면이 다시 그려도 열린 채로 둔다
const chipFns = {};         // 판 id → [풀기 함수] — onclick 문자열에 함수를 넣지 않으려고 번호로 부른다

export const ffIsOpen = (id) => openId === id;

/* 단추 — 고른 필터 수(n)를 단추 안에 적는다 */
export function ffButtonHtml(id, n = 0){
  const on = openId === id;
  return `<button type="button" class="btn bs ff-btn${on ? ' on' : ''}${n ? ' has' : ''}" id="${id}-ff-btn"
    aria-expanded="${on}" aria-controls="${id}-ff-panel" onclick="toggleFilterFold('${id}')"
    title="필터 열기·닫기">필터<span class="ff-n" id="${id}-ff-n">${n || ''}</span><span class="ff-caret" aria-hidden="true">▾</span></button>`;
}

/* 판 — 머리(제목·닫기) + 묶음들. 닫혀 있으면 hidden */
export function ffPanelHtml(id, inner){
  return `<div class="ff-panel" id="${id}-ff-panel" role="dialog" aria-label="필터"${openId === id ? '' : ' hidden'}>
    <div class="ff-head"><b>필터</b><button type="button" class="btn bs" onclick="toggleFilterFold('${id}',false)">닫기</button></div>
    ${inner}</div>`;
}

/* 판 안 한 묶음 — 왼쪽 이름표 + 원래 칩·선택 */
export const ffGroup = (label, inner, cls = '') => inner
  ? `<div class="ff-grp${cls ? ' ' + cls : ''}"><div class="ff-lbl">${label}</div><div class="ff-body">${inner}</div></div>` : '';

/* 고른 필터 칩 — 누르면 그 필터만 푼다. 두 개 이상이면 «모두 풀기» */
export function ffChipsHtml(id, chips){
  const list = (chips || []).filter(c => c && c.label);
  chipFns[id] = list.map(c => c.clear);
  return list.map((c, i) => `<button type="button" class="ff-chip" onclick="ffClear('${id}',${i})"
      title="${escapeHtml(c.title || '눌러서 이 필터 풀기')}">${escapeHtml(c.label)}<span class="ff-x" aria-hidden="true">✕</span></button>`).join('')
    + (list.length > 1 ? `<button type="button" class="ff-clear-all" onclick="ffClearAll('${id}')">모두 풀기</button>` : '');
}

/* 칩 줄 + 단추 숫자를 그 자리에서 바꾼다 — 줄이 index.html에 박혀 있는 화면(DB·기업DB·활동 로그)용 */
export function setFilterChips(id, chips){
  const box = document.getElementById(id + '-ff-chips');
  const html = ffChipsHtml(id, chips);
  if(box) box.innerHTML = html;
  const n = (chipFns[id] || []).length;
  const num = document.getElementById(id + '-ff-n');
  if(num) num.textContent = n || '';
  document.getElementById(id + '-ff-btn')?.classList.toggle('has', !!n);
}

export function toggleFilterFold(id, force){
  const open = typeof force === 'boolean' ? force : openId !== id;
  if(openId && openId !== id) setOpen(openId, false);
  setOpen(id, open);
}
function setOpen(id, open){
  openId = open ? id : (openId === id ? '' : openId);
  const p = document.getElementById(id + '-ff-panel');
  if(p){
    p.hidden = !open;
    /* 휴대폰 시트는 아래 탭 위에 붙인다(CSS). 아래 탭이 화면 아래에 없는 화면(활동 로그 — 탭이 위에 그려진다)에서는
       그 높이만큼 빈틈이 생기니 바닥에 붙인다 */
    const nav = document.querySelector('.mob-nav');
    const r = nav && nav.getBoundingClientRect();
    p.style.bottom = open && r && r.height && r.top < innerHeight / 2 ? '0px' : '';
  }
  const b = document.getElementById(id + '-ff-btn');
  if(b){ b.classList.toggle('on', open); b.setAttribute('aria-expanded', String(open)); }
  document.body.classList.toggle('ff-sheet-open', !!openId);
}
export function ffClear(id, i){ const f = (chipFns[id] || [])[i]; if(f) f(); }
/* 모두 풀기 — 칩을 그린 그때의 풀기 함수를 차례로 부른다(풀다가 칩이 다시 그려져도 목록은 그대로) */
export function ffClearAll(id){ [...(chipFns[id] || [])].forEach(f => { try { f(); } catch(e){ console.warn('[filter-fold]', e); } }); }

/* 판 밖을 누르면 닫는다. 판 안 칩을 누르면 화면이 판 안을 다시 그려 누른 요소가 문서에서 빠지므로,
   «지금 문서 안에 있나» 대신 눌렀을 때의 경로(composedPath)로 판 안이었는지를 본다 */
const INSIDE = ['ff-panel', 'ff-btn', 'ff-chip', 'ff-clear-all'];
document.addEventListener('click', (e) => {
  if(!openId) return;
  const path = e.composedPath ? e.composedPath() : [];
  if(path.some(el => el && el.classList && INSIDE.some(c => el.classList.contains(c)))) return;
  toggleFilterFold(openId, false);
});
document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape' && openId) toggleFilterFold(openId, false);
});

window.toggleFilterFold = toggleFilterFold;
window.ffClear = ffClear;
window.ffClearAll = ffClearAll;
