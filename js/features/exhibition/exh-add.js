/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-add.js — 참가기업 직접 추가·불러오기
   (modules/exh-tab.js에서 떼어 냈다. 이 파일은 그 탭의 도우미를 쓰지만 탭은 이 파일을
    import하지 않는다 — 화면의 onclick(window)으로만 부른다. 그래서 고리가 생기지 않는다.
    window에 거는 것은 맨 아래, 이 파일을 읽는 것은 app.js.)
═══════════════════════════════════════════════════════════════ */

import { trackAction } from '../../core/audit-log.js';
import { normalizeCompanyKey } from '../../domain/org-names.js';
import { orgIdForName, reloadOrgs } from '../../domain/orgs.js';
import { openOrgAddModal, closeOrgAddModal, oaSubmit } from '../companies/org-add.js';   // 공용 «기업 추가» 창
import { EVENT_LIST, contacts, evPartDone, exhEvent, allExhibitorsForEvent, removedExhibitors, getOrgById, participations, setExhEvent } from '../../state.js';
import { REMOVED_LABEL, isRemoved } from '../../domain/exh-scope.js';
import { escapeHtml, td } from '../../utils.js';
import { EXH_ROLES, reloadExhibitors } from './exh-calc.js';
import { exhUi } from './exh-ui.js';
import { batchCreateExhibitors, buildExhEvList, exhEventOptions, exhLocked, exhNames, renderExh } from '../../modules/exh-tab.js';

/* ══════════════════════════════════════════
   참가기업 직접 추가

   불러오기는 기업DB에 이미 있는 기업만 데려온다. 행사 도중 새로 신청하는
   기업은 기업DB에도 없어서, 지금까지는 기업DB에서 먼저 만들고 연락처에
   전시참가기업 역할을 붙인 뒤 돌아와 불러와야 했다. 세 화면을 거치는 동안
   기업명 표기가 갈리기도 했다.

   그래서 한 자리에서 둘 다 만든다. 기업DB에 같은 이름이 이미 있으면 새로
   만들지 않고 그 기업에 잇는다 — 여기서 또 만들면 기업DB에 같은 회사가
   두 줄 생기고, 지난 행사 이력이 갈린다.
══════════════════════════════════════════ */
/* findOrgCandidates는 domain/orgs.js로 옮겼다 — 공용 «기업 추가» 창도 쓴다. 옛 경로로 가져가는 곳이 있어 다시 내보낸다 */
export { findOrgCandidates } from '../../domain/orgs.js';

/* 공용 «기업 추가» 창(features/companies/org-add.js)을 연다 — 기업명·담당자·기업DB 후보 잇기는 그 창이,
   이 입구는 «신청순» 칸과 «이 행사에 이미 있는지» 확인, 저장 뒤 전시 진행관리 줄 만들기만 한다. */
export function openExhAdd(){
  closeExhAdd();
  if(exhLocked()){
    alert('진행 완료된 행사예요.\n설정 › 행사 관리 › 진행 파트에서 "진행 중"으로 되돌리세요.');
    return;
  }
  /* 신청순은 비워 두면 서버가 다음 번호를 붙인다(backend-node/db/apply-order.js) — 여기서 미리 계산해 보내면
     두 사람이 함께 추가할 때 같은 번호가 된다. 칸을 열어 두는 건 한 건으로 신청한 두 기업이 번호를 함께 쓰는 일이 있어서다. */
  const ev = exhEvent;
  openOrgAddModal({
    title: '참가기업 추가', saveLabel: '추가', kind: '전시참가기업',
    sub: '기업DB에 없는 기업도 여기서 바로 등록해요 — 기업DB에도 함께 만들어지고, 담당자는 Master DB에 들어가요',
    source: `${ev} 전시 참가기업 추가`, notes: `${ev} 전시 참가기업으로 등록`,
    extraHtml: `<div class="fg"><label class="fl">신청순</label><input class="fi" id="exh-add-order" placeholder="비워 두면 다음 번호가 자동으로 붙어요" inputmode="numeric"></div>`,
    validate: ({ nameKo, nameEn, existing }) => {
      const key = normalizeCompanyKey(existing ? (existing.name_ko || existing.name_en) : (nameKo || nameEn));
      const dup = allExhibitorsForEvent(ev).find(x => x.company_key === key || (existing && String(x.org_id || '') === String(existing.id)));
      return isRemoved(dup) ? `리스트에서 뺀 기업이에요 — 기업리스트 › 필터 › «리스트에서 뺌»에서 되돌려 주세요: ${exhNames(dup).ko}`
        : dup ? `이미 이 행사에 등록된 기업이에요 — ${exhNames(dup).ko}` : '';
    },
    onSaved: async ({ orgId, org, existing, summary, vals }) => {
      /* 전시 참가기업 — 이름은 기업DB에 넣은 그대로 쓴다. 여기서 다르게 적으면 같은 회사가 화면마다 다른 이름으로 보인다. */
      const name = (org && (org.name_ko || org.name_en)) || vals.nameKo || vals.nameEn;
      const rec = {
        event_id: ev, org_id: String(orgId || ''),
        company_key: normalizeCompanyKey(name), company_name: name,
        status: '준비중', apply_order: vals.get('exh-add-order'), updated_at: td(),
      };
      const res = await batchCreateExhibitors([rec]);
      if(!res.ok) return '전시 등록에 실패했어요. 네트워크 확인 후 다시 시도해주세요. (기업·담당자는 저장됐어요)';
      await reloadExhibitors();
      await reloadOrgs();
      buildExhEvList();
      renderExh();
      trackAction('add', '전시 참가기업 추가', name,
        `<b>${escapeHtml(name)}</b>를 ${escapeHtml(ev)} 참가기업으로 추가${
          existing ? ' (기업DB의 기존 기업에 연결)' : ' — 기업DB에도 새로 등록'} · ${escapeHtml(summary)}`);
    },
  });
}

export function closeExhAdd(){ exhUi.exhAddPickedOrg = ''; closeOrgAddModal(); }
/* 예전 «추가» 단추 이름 — 공용 창의 저장을 부른다 */
export async function confirmExhAdd(){ return oaSubmit(); }

/* ══════════════════════════════════════════
   참가기업 불러오기 — 트래킹 대상 확보

   participations에서 이 행사의 "전시참가기업" 역할을 뽑아 기업 단위로 묶는다.
   (CO_DB[].events는 eventId를 안 들고 있어 행사별로 되짚을 수 없다.)
══════════════════════════════════════════ */
export function exhibitorCandidates(evKey){
  const map = new Map();
  participations
    .filter(p => p.eventId === evKey && EXH_ROLES.includes(String(p.role || '').trim()))
    .forEach(p => {
      const c = contacts.find(x => String(x.id) === String(p.contactId));
      if(!c) return;
      const raw = c.orgKo || c.orgEn || '';
      if(!raw) return;
      /* 기업DB 연결 — 연락처에 붙은 org_id가 먼저, 없으면 이름(표기 차이 무시)으로 찾는다.
         CO_DB.key는 org id라 이름 키로는 늘 못 찾았고, org_id 없이 들어가 기업DB·지난 참가와 끊겼다 */
      const orgId = String(c.org_id || '') || orgIdForName(raw);
      const org = orgId ? getOrgById(orgId) : null;
      const key = orgId ? 'org:' + orgId : normalizeCompanyKey(raw);
      if(!map.has(key)){
        map.set(key, { company_key: normalizeCompanyKey((org && (org.name_ko || org.name_en)) || raw), org_id: orgId,
          company_name: (org && (org.name_ko || org.name_en)) || raw, people: [] });
      }
      const nm = c.nameKo || c.nameEn || '';
      if(nm && !map.get(key).people.includes(nm)) map.get(key).people.push(nm);
    });
  return [...map.values()].sort((a, b) => a.company_name.localeCompare(b.company_name, 'ko'));
}

export function openExhImport(){
  closeExhImport();
  const evKey = exhEvent || (EVENT_LIST[0] && EVENT_LIST[0].key) || '';
  const pop = document.createElement('div');
  pop.id = 'exh-import-modal';
  pop.className = 'mw on';
  /* 위 modalShell과 같은 이유 — 드래그 선택이 배경에서 끝나도 닫지 않는다 */
  let popDownOnBg = false;
  pop.addEventListener('mousedown', (e) => { popDownOnBg = (e.target === pop); });
  pop.addEventListener('click', (e) => { if(e.target === pop && popDownOnBg) closeExhImport(); });
  pop.innerHTML = `<div class="modal" style="max-width:560px">
    <div class="mh"><div class="mt2">참가기업 불러오기</div>
      <div class="mc">기업DB에 "전시참가기업"으로 기록된 기업을 골라 진행관리에 등록해요</div></div>
    <div class="mb">
      <div class="fg"><label class="fl">행사</label>
        <select class="fi" id="exh-imp-ev" onchange="renderExhImportList()">
          ${exhEventOptions().map(e => `<option value="${escapeHtml(e.key)}"${e.key === evKey ? ' selected' : ''}>${escapeHtml(e.name || e.key)}</option>`).join('')}
        </select></div>
      <div class="fg"><label class="fl">대상 기업</label>
        <div id="exh-imp-list" style="max-height:300px;overflow-y:auto;border:1px solid var(--i7);border-radius:var(--r);padding:6px"></div></div>
    </div>
    <div class="mf2">
      <button class="btn" onclick="closeExhImport()">취소</button>
      <button class="btn bp" onclick="confirmExhImport()" id="exh-imp-btn">등록</button>
    </div></div>`;
  document.body.appendChild(pop);
  renderExhImportList();
}
export function closeExhImport(){ document.getElementById('exh-import-modal')?.remove(); }

export function renderExhImportList(){
  const el = document.getElementById('exh-imp-list');
  if(!el) return;
  const evKey = document.getElementById('exh-imp-ev').value;
  const cands = exhibitorCandidates(evKey);
  const already = new Set(allExhibitorsForEvent(evKey).map(x => x.company_key));
  const alreadyOrg = new Set(allExhibitorsForEvent(evKey).map(x => String(x.org_id || '')).filter(Boolean));

  if(!cands.length){
    el.innerHTML = `<div style="font-size:var(--fs-12);color:var(--i4);padding:14px;text-align:center">
      이 행사에 "전시참가기업" 역할로 기록된 기업이 없어요.<br>
      업로드 시 참가 역할을 전시참가기업으로 지정했는지 확인해주세요.</div>`;
    return;
  }
  el.innerHTML = cands.map((c, i) => {
    const gone = removedExhibitors(evKey).some(x => x.company_key === c.company_key || (c.org_id && String(x.org_id || '') === String(c.org_id)));
    const dup = already.has(c.company_key) || (!!c.org_id && alreadyOrg.has(String(c.org_id)));
    return `<label style="display:flex;align-items:center;gap:9px;padding:6px 7px;border-radius:var(--rd-6);cursor:${dup ? 'default' : 'pointer'};opacity:${dup ? .45 : 1}">
      <input type="checkbox" class="exh-imp-cb" data-i="${i}" ${dup ? 'disabled' : 'checked'}>
      <span style="font-weight:600;font-size:var(--fs-12);flex:1">${escapeHtml(c.company_name)}</span>
      ${c.people.length ? `<span style="font-size:var(--fs-10);color:var(--i4)">${escapeHtml(c.people.slice(0,2).join(', '))}${c.people.length > 2 ? ` 외 ${c.people.length - 2}` : ''}</span>` : ''}
      ${dup ? `<span class="pill p-gray">${gone ? REMOVED_LABEL : '등록됨'}</span>` : ''}
    </label>`;
  }).join('');
  el._cands = cands;
}

export async function confirmExhImport(){
  const el = document.getElementById('exh-imp-list');
  const evKey = document.getElementById('exh-imp-ev').value;
  const cands = el._cands || [];
  const picked = [...document.querySelectorAll('.exh-imp-cb')]
    .filter(cb => cb.checked && !cb.disabled)
    .map(cb => cands[+cb.dataset.i]).filter(Boolean);

  if(!picked.length){ alert('등록할 기업을 선택해주세요.'); return; }
  // 여기서는 고른 행사가 지금 보고 있는 행사와 다를 수 있어 따로 본다
  if(evPartDone(evKey, 'exh')){
    alert('진행 완료된 행사에는 참가기업을 넣을 수 없어요.\n설정 › 행사 관리 › 진행 파트에서 "진행 중"으로 되돌리세요.');
    return;
  }
  const btn = document.getElementById('exh-imp-btn');
  if(btn){ btn.disabled = true; btn.textContent = '등록 중…'; }

  const rows = picked.map(c => ({
    event_id: evKey, org_id: String(c.org_id || ''), company_key: c.company_key, company_name: c.company_name,
    status: '준비중', updated_at: td(),
  }));

  const r = await batchCreateExhibitors(rows);
  if(!r.ok){
    if(btn){ btn.disabled = false; btn.textContent = '등록'; }
    alert('등록에 실패했어요. 네트워크 확인 후 다시 시도해주세요.');
    return;
  }
  // 서버가 id를 만들어 주므로, 로컬 반영은 저장 직후 재조회로 맞춘다
  await reloadExhibitors();
  setExhEvent(evKey);
  closeExhImport();
  buildExhEvList();
  renderExh();
  trackAction('add', '전시 참가기업 등록', `${picked.length}개사`,
    `<b>${escapeHtml(picked.length + '개사')}</b>를 전시 진행관리에 등록했어요`);
}


/* 참가 확정하면 전시 진행관리에 바로 — 행사 DB·등록 링크에서 «전시참가기업»을 확정하면
   그 기업을 진행관리에 넣는다(이미 있는 기업은 건너뜀). 부스 타입·수는 채우지 않는다 —
   진행 탭 › 부스 배정 한 곳에서 정한다(오너 12-11). 신청서의 부스형태·부스수는 참가 기록 메모에
   그대로 남아 있어 진행 탭에서 보고 적으면 된다. 실패해도 확정은 그대로 둔다 —
   «참가기업 불러오기»로 언제든 다시 넣을 수 있다. */
export async function autoAddExhibitorsFor(evKey, contactIds){
  try{
    if(!evKey || evPartDone(evKey, 'exh')) return 0;
    const ids = new Set([...contactIds].map(String));
    const parts = participations.filter(p => p.eventId === evKey && ids.has(String(p.contactId))
      && p.confirmedAt && EXH_ROLES.includes(String(p.role || '').trim()));
    if(!parts.length) return 0;
    await reloadOrgs().catch(() => {});   // 확정하며 서버가 새로 만든 기업을 알아보게
    const have = allExhibitorsForEvent(evKey);   // 일부러 뺀 기업을 참가 확정이 다시 넣지 않게
    const haveKey = new Set(have.map(x => x.company_key));
    const haveOrg = new Set(have.map(x => String(x.org_id || '')).filter(Boolean));
    const rows = new Map();
    parts.forEach(p => {
      const c = contacts.find(x => String(x.id) === String(p.contactId));
      const raw = c ? (c.orgKo || c.orgEn || '') : '';
      if(!raw) return;
      const orgId = String((c && c.org_id) || '') || orgIdForName(raw) || '';
      const org = orgId ? getOrgById(orgId) : null;
      const name = (org && (org.name_ko || org.name_en)) || raw;
      const key = normalizeCompanyKey(name);
      if(haveKey.has(key) || (orgId && haveOrg.has(orgId)) || rows.has(key)) return;
      rows.set(key, { event_id: evKey, org_id: orgId, company_key: key, company_name: name, status: '준비중',
        updated_at: td() });
    });
    if(!rows.size) return 0;
    const r = await batchCreateExhibitors([...rows.values()]);
    if(!r.ok) return 0;
    await reloadExhibitors();
    trackAction('add', '전시 참가기업 등록', `${rows.size}개사`,
      `참가 확정한 <b>${escapeHtml(rows.size + '개사')}</b>를 전시 진행관리에 넣었어요`);
    return rows.size;
  }catch(e){ console.warn('[전시 진행관리 자동 추가]', e); return 0; }
}

/* 화면의 onclick이 부르는 것 */
window.autoAddExhibitorsFor = autoAddExhibitorsFor;
window.openExhAdd = openExhAdd;
window.closeExhAdd = closeExhAdd;
window.confirmExhAdd = confirmExhAdd;
window.openExhImport = openExhImport;
window.closeExhImport = closeExhImport;
window.renderExhImportList = renderExhImportList;
window.confirmExhImport = confirmExhImport;
window.exhibitorCandidates = exhibitorCandidates;   // 탭(exh-tab.js)이 window로 부른다
