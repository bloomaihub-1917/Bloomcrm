/* ══════════════════════════════════════════════════════════════
   features/settings/sales-reps.js — 설정 › 공통 목록 › 영업담당

   사람 추가 · 이름 바꾸기 · 쓰지 않음을 한 곳에서 한다. 정본은 code_lists(list_key='sales_rep') —
   저장은 선택 목록과 같은 saveCodeRow(code_lists upsertPartial) 하나뿐이다.
   이름 바꾸기는 보이는 이름(label)만 바꾼다. 명단·차수 줄에 적힌 글자(저장값 code)는 그대로라
   기존 줄이 어긋나지 않는다(domain/sales-reps.js). window에 거는 것은 맨 아래, 이 파일을 읽는 것은 app.js.
═══════════════════════════════════════════════════════════════ */

import { trackAction } from '../../core/audit-log.js';
import { CODE_LISTS } from '../../state.js';
import { escAttr, escapeHtml } from '../../utils.js';
import { REP_KEY, repRows, repActive, repUsage, unregisteredRepNames } from '../../domain/sales-reps.js';
import { saveCodeRow, clSlug } from './code-lists.js';

const usageText = (c) => {
  const u = repUsage(c.code);
  return [u.members ? `명단 ${u.members}곳` : '', u.rounds ? `차수 담당 ${u.rounds}` : ''].filter(Boolean).join(' · ') || '아직 맡은 곳 없음';
};
/* 같은 이름이 둘이면 고른 이름을 어느 줄로 적을지 모른다 — 저장값·보이는 이름 모두와 견준다 */
const taken = (name, exceptId) => repRows().some(c => c.id !== exceptId && (c.code === name || (c.label || c.code) === name));
/* 명단·차수에 적혀 있는데 목록에 없는 이름 — 이 이름으로 새 사람을 넣거나 이름을 바꾸면 다른 사람이 조용히 한 사람으로 묶인다.
   그 이름 그대로 올리는 것은 «＋ 이름» 단추(addSalesRep(name))로만 한다 */
const looseOf = (name) => unregisteredRepNames().find(x => x.name === name) || null;
const looseMsg = (x, how) => `«${x.name}»은(는) 이미 명단·차수 ${x.n}줄에 적혀 있는데 목록에는 없는 이름이에요.\n`
  + `같은 사람이면 아래 «＋ ${x.name}» 단추로 올리고, 다른 사람이면 구별되게 다른 이름으로 ${how}.`;

export function renderSalesReps(){
  const el = document.getElementById('salesrep-rows');
  if(!el) return;
  const rows = repRows();
  const loose = unregisteredRepNames();
  el.innerHTML = (rows.length ? rows.map(c => {
    const off = !repActive(c);
    const shown = c.label || c.code;
    return `<div class="clrow" style="padding:6px 0;border-bottom:1px solid var(--i7)${off ? ';opacity:.55' : ''}">
      <label class="clf clf-grow"><span class="clf-l">이름</span>
        <input class="fi" value="${escapeHtml(shown)}" placeholder="이름" style="min-width:120px"
          onchange="renameSalesRep('${escAttr(c.id)}',this.value)"></label>
      <span class="clf"><span class="clf-l">맡은 곳</span>
        <span style="font-size:var(--fs-11);color:var(--i4)">${escapeHtml(usageText(c))}${shown !== c.code
          ? ` · 줄에는 «${escapeHtml(c.code)}»로 적혀 있어요` : ''}${off ? ' · <b>쓰지 않음</b>' : ''}</span></span>
      <span class="clf"><span class="clf-l"></span>
        <button class="btn" onclick="toggleSalesRep('${escAttr(c.id)}')" style="height:32px;font-size:var(--fs-11)"
          title="${off ? '다시 새 담당으로 고를 수 있게 해요' : '새 담당 고르기 목록에서 빼요 — 이미 맡은 줄은 이름 그대로 보여요'}">${off ? '다시 쓰기' : '쓰지 않음'}</button></span>
    </div>`;
  }).join('') : '<div style="font-size:var(--fs-12);color:var(--i4)">아직 올린 사람이 없어요 — 지금은 명단에 적힌 이름이 그대로 담당 후보가 돼요.</div>')
    + (loose.length ? `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--i6)">
      <div class="mlbl">명단·차수에 적혀 있는데 목록에 없는 이름 — 누르면 그 이름 그대로 올려요</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${loose.map(x =>
        `<button class="btn bs" onclick="addSalesRep('${escAttr(x.name)}')" title="${x.n}줄에 적혀 있어요">＋ ${escapeHtml(x.name)} <span style="color:var(--i4)">${x.n}</span></button>`).join('')}</div>
    </div>` : '')
    + `<div style="display:flex;gap:8px;align-items:end;flex-wrap:wrap;margin-top:12px;padding-top:12px;border-top:1px solid var(--i6)">
      <div style="flex:1;min-width:160px"><div class="mlbl">새 영업담당 이름</div>
        <input class="fi" id="salesrep-new" placeholder="예: 홍길동" style="width:100%"
          onkeydown="if(event.key==='Enter')addSalesRep()"></div>
      <button class="btn bp" onclick="addSalesRep()" style="min-width:60px;height:36px">추가</button>
    </div>`;
}

/* 추가 — name을 주면(목록에 없는 이름 단추) 그 이름, 없으면 입력칸 */
export async function addSalesRep(name){
  const inp = document.getElementById('salesrep-new');
  const n = String(name ?? inp?.value ?? '').trim();
  if(!n){ inp?.focus(); return; }
  if(taken(n)){ alert('이미 목록에 있는 이름이에요.'); return; }
  const loose = name === undefined && looseOf(n);
  if(loose){ alert(looseMsg(loose, '적어 주세요')); inp?.focus(); return; }
  const rows = repRows();
  const row = {
    id: `CD-${REP_KEY}-${clSlug(n)}-${Math.random().toString(36).slice(2, 6)}`,
    list_key: REP_KEY, event_id: '', code: n, label: n, cls: '', note: '', active: '',
    sort_order: String((Number(rows[rows.length - 1]?.sort_order) || rows.length * 10) + 10),
  };
  CODE_LISTS.push(row);
  const r = await saveCodeRow(row, '영업담당 추가');
  if(!r.ok){ CODE_LISTS.splice(CODE_LISTS.indexOf(row), 1); renderSalesReps(); return; }
  trackAction('edit', '영업담당 추가', n, `영업담당 «${escapeHtml(n)}» 추가`);
  if(inp && name === undefined) inp.value = '';
  renderSalesReps();
}

/* 이름 바꾸기 — 보이는 이름(label)만. 줄에 적힌 저장값(code)은 그대로라 이미 맡긴 곳이 그대로 이어진다 */
export async function renameSalesRep(id, value){
  const c = CODE_LISTS.find(x => x.id === id);
  if(!c) return;
  const prev = c.label || c.code;
  const v = String(value ?? '').trim();
  if(!v || v === prev){ renderSalesReps(); return; }
  if(taken(v, id)){ alert(`«${v}»은(는) 이미 목록에 있는 이름이에요.`); renderSalesReps(); return; }
  const loose = looseOf(v);
  if(loose){ alert(looseMsg(loose, '바꿔 주세요')); renderSalesReps(); return; }
  c.label = v;
  const r = await saveCodeRow({ id, label: v }, '영업담당 이름 바꾸기');
  if(!r.ok){ c.label = prev; renderSalesReps(); return; }
  const u = repUsage(c.code);
  trackAction('edit', '영업담당 이름 바꿈', v, `영업담당 «${escapeHtml(prev)}» → «${escapeHtml(v)}» (명단 ${u.members}곳·차수 ${u.rounds} 그대로 이어짐)`);
  renderSalesReps();
}

/* 쓰지 않음 / 다시 쓰기 — 새로 고르는 목록에서만 빠진다 */
export async function toggleSalesRep(id){
  const c = CODE_LISTS.find(x => x.id === id);
  if(!c) return;
  const off = !repActive(c);
  const name = c.label || c.code;
  if(!off && !confirm(`«${name}»을(를) 쓰지 않음으로 둘까요?\n새 담당 고르기 목록에서 빠져요. 이미 맡은 곳(${usageText(c)})은 이름 그대로 남아요.`)) return;
  const prev = c.active || '';
  c.active = off ? '' : 'no';
  const r = await saveCodeRow({ id, active: c.active }, off ? '영업담당 다시 쓰기' : '영업담당 쓰지 않음');
  if(!r.ok){ c.active = prev; renderSalesReps(); return; }
  trackAction('edit', off ? '영업담당 다시 씀' : '영업담당 쓰지 않음', name, `영업담당 «${escapeHtml(name)}» ${off ? '다시 씀' : '쓰지 않음'}`);
  renderSalesReps();
}

window.renderSalesReps = renderSalesReps;
window.addSalesRep     = addSalesRep;
window.renameSalesRep  = renameSalesRep;
window.toggleSalesRep  = toggleSalesRep;
