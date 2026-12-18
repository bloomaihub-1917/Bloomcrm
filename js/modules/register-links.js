/* ══════════════════════════════════════════════════════════════
   register-links.js — 바깥 등록 링크·엑셀 명단 창 (행사 화면 «🔗 등록 링크»)

   링크 하나 = 이 행사 + 참가 유형 하나. 셀러용·바이어용을 따로 만들어 보낸다.
   엑셀 양식을 내려받아 채워 올려도 된다(주최사가 명단을 모아 줄 때).

   링크로 온 신청도, 엑셀로 올린 줄도 마스터DB에 바로 가지 않는다 — 이 창의
   «신청 대기»에 쌓였다가 «확정»을 누르면 그때 연락처를 만들고(같은 이메일이면 그 사람에
   붙여 빈 칸만 채운다) 이 행사 참가 확정으로 넣는다. «버리기»는 마스터DB에 남지 않는다.
   «최근 확정»(30일)에서 확정을 취소하면 그 확정이 만든 참가 기록·새 연락처를 지우고 신청 대기로
   돌린다 — 잘못 올린 명단을 «모두 확정»했을 때(2026-11-17 71명) 스크립트 없이 되돌린다.
   서버는 routes/register.js.
══════════════════════════════════════════════════════════════ */
import { PART_TYPES, contacts, participations } from '../state.js';
import { loadRegisterLinks, createRegisterLink, setRegisterLink, setRegisterSheet, importRegisterRows, decideRegisterSub, loadRegisterDecided, shareUrl } from '../api/share-register.js';
import { escapeHtml, escAttr } from '../utils.js';
import { trackAction } from '../core/audit-log.js';
import { openRegisterFields } from './register-fields.js';

/* 양식의 열 — 서버 FIELDS와 같은 순서·이름. 머리줄 글자로 칸을 찾는다(국문·영문 둘 다 받는다) */
const COLS = [
  { k: 'name',    ko: '이름',          en: 'Name' },
  { k: 'org',     ko: '소속',          en: 'Organization' },
  { k: 'title',   ko: '직함',           en: 'Job title' },
  { k: 'email',   ko: '이메일',        en: 'Email' },
  { k: 'phone',   ko: '전화',           en: 'Phone' },
];
const VIA_ICON = { link: '🔗 링크', excel: '📄 엑셀', manual: '✍️ 직접' };
const norm = (s) => String(s || '').replace(/[\s*()·/]/g, '').toLowerCase();

let openEv = '';
let links = [];
let subs = [];
let decided = null;   // 최근 확정 — 펼칠 때 받아 온다(null = 아직 안 받음)
let decidedOpen = false;
let sheetTypes = [];     // 구글 시트 type·탭 목록(서버 lib/sheet-webhook.js)
let sheetReady = false;  // 서버에 웹훅 주소(SHEET_WEBHOOK_URL)가 있나

/* ── 신청 대기 — 행사 참여자 목록(event-tab.js)도 같은 것을 «타겟» 줄로 보여 준다.
   마스터DB에는 없는 사람이라 목록이 따로 받아 둔다. 확정은 어느 쪽에서 눌러도 acceptPending 하나로 */
const pending = new Map();   // evKey → 신청 줄 배열
const listeners = new Set();
export const pendingFor = (evKey) => pending.get(evKey) || [];
const linkMap = new Map();   // evKey → 등록 링크 목록(제목·역할) — 행사 DB «들어온 길»이 신청서 제목으로 쓴다
export const linksFor = (evKey) => linkMap.get(evKey) || [];
export const onPendingChange = (fn) => listeners.add(fn);
const changed = (evKey) => listeners.forEach(fn => { try { fn(evKey); } catch(e){ console.warn(e); } });
const loading = new Map();
const fetchedAt = new Map();   // evKey → 마지막으로 받아 온 때(ms) — refreshPending이 짧은 간격의 중복을 거른다
export function fetchPending(evKey, force){
  if(!force && (pending.has(evKey) || loading.has(evKey))) return loading.get(evKey) || Promise.resolve(pendingFor(evKey));
  const job = loadRegisterLinks(evKey).then(r => {
    if(loading.get(evKey) === job) loading.delete(evKey);
    if(!r.ok) return null;   // 못 받아 왔으면 null — 부른 쪽이 알린다
    fetchedAt.set(evKey, Date.now());
    /* 지금 들고 있는 것과 같으면 다시 그리지 않는다 — 탭을 열 때마다 받아 오니 검색칸 포커스·스크롤을 지킨다 */
    const same = pending.has(evKey)
      && JSON.stringify([pendingFor(evKey), linksFor(evKey)]) === JSON.stringify([r.submissions || [], r.links || []]);
    pending.set(evKey, r.submissions || []); linkMap.set(evKey, r.links || []);
    if(evKey === openEv){ links = r.links || []; subs = pendingFor(evKey); }
    if(!same) changed(evKey);
    return pendingFor(evKey);
  });
  loading.set(evKey, job);
  return job;
}

/* 탭을 열 때마다 신청 대기를 새로 받아 온다 — 처음 한 번만 받으면 그 뒤 들어온 신청(자문위원 수락서 등)이
   새로 고침 전까지 안 보였다(2026-12-08). 받는 중이면 그 요청을 같이 쓰고, 5초 안에 받아 온 게 있으면 다시 안 부른다 */
const FRESH_MS = 5000;
export function refreshPending(evKey){
  if(!evKey) return Promise.resolve(null);
  if(loading.has(evKey)) return loading.get(evKey);
  if(Date.now() - (fetchedAt.get(evKey) || 0) < FRESH_MS) return Promise.resolve(pendingFor(evKey));
  return fetchPending(evKey, true);
}

/* 확정 → 서버가 연락처·참가 확정을 만들고, 그 결과를 이 화면의 contacts·participations에 그대로 넣는다 */
/* 버리기 — 신청 대기에서만 지운다(마스터DB에는 처음부터 없다) */
export async function dropPending(evKey, id){
  const r = await decideRegisterSub(id, 'drop');
  if(!r.ok) return r;
  pending.set(evKey, pendingFor(evKey).filter(x => x.id !== id));
  if(evKey === openEv) subs = pendingFor(evKey);
  changed(evKey);
  return r;
}

export async function acceptPending(evKey, id){
  const r = await decideRegisterSub(id, 'accept');
  if(!r.ok) return r;
  const cid = +r.contactId, d = r.data || {};
  const ko = /[가-힣]/.test(d.name || ''), orgKo = /[가-힣]/.test(d.org || ''), tKo = /[가-힣]/.test(d.title || '');
  if(!contacts.some(c => c.id === cid)) contacts.push({
    id: cid, nameKo: ko ? d.name : '', nameEn: ko ? '' : d.name, orgKo: orgKo ? d.org : '', orgEn: orgKo ? '' : d.org,
    titleKo: tKo ? d.title : '', titleEn: tKo ? '' : d.title, deptKo: '', deptEn: '',
    country: d.country || '', cat: 'attendee', lang: ko ? 'ko' : 'en', source: r.source || '',
    date: (r.confirmedAt || '').slice(0, 10), status: 'new', email1: d.email || '', email2: '',
    phone1: d.phone || '', phone2: '', beat: '', products: '', tags: '',
  });
  const old = r.existingPart && participations.find(p => p.id === r.partId);
  if(old) old.confirmedAt = old.confirmedAt || r.confirmedAt;
  else participations.push({ id: r.partId, eventId: evKey, event: evKey, contactId: cid, contact: '',
    role: r.role, note: r.note || '', matched: r.matched || '', confirmedAt: r.confirmedAt });
  pending.set(evKey, pendingFor(evKey).filter(x => x.id !== id));
  if(evKey === openEv) subs = pendingFor(evKey);
  changed(evKey);
  /* 전시참가기업이면 전시 진행관리에도 넣는다(exh-add.js) */
  if(window.autoAddExhibitorsFor) await window.autoAddExhibitorsFor(evKey, [cid]);
  return r;
}

/* 확정 취소 → 서버가 참가 기록·새 연락처를 되돌리고 신청을 대기로 돌린다. 이 화면의 목록도 똑같이 */
export async function undoAccepted(evKey, id){
  const r = await decideRegisterSub(id, 'undo');
  if(!r.ok) return r;
  if(r.partDeleted){ const k = participations.findIndex(p => p.id === r.partId); if(k >= 0) participations.splice(k, 1); }
  if(r.partRestored){ const p = participations.find(x => x.id === r.partRestored.id); if(p){ p.note = r.partRestored.note; p.confirmedAt = r.partRestored.confirmedAt; } }
  if(r.contactDeleted){ const k = contacts.findIndex(c => String(c.id) === String(r.contactId)); if(k >= 0) contacts.splice(k, 1); }
  if(r.submission) pending.set(evKey, [...pendingFor(evKey).filter(x => x.id !== id), r.submission]);
  if(evKey === openEv) subs = pendingFor(evKey);
  changed(evKey);
  return r;
}

export async function openRegisterLinks(evKey){
  if(openEv !== evKey){ decided = null; decidedOpen = false; }
  openEv = evKey;
  let el = document.getElementById('reg-links');
  if(!el){
    el = document.createElement('div');
    el.id = 'reg-links';
    el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:1100;display:flex;align-items:center;justify-content:center;padding:12px';
    el.addEventListener('click', (e) => { if(e.target === el) el.remove(); });
    document.body.appendChild(el);
  }
  el.innerHTML = `<div style="background:var(--W);border-radius:12px;width:min(720px,100%);max-height:94vh;overflow:auto">
    <div style="padding:12px 16px;border-bottom:1px solid var(--i6);display:flex;align-items:center;gap:8px">
      <div style="font-size:14px;font-weight:700">🔗 등록 링크 · 엑셀 명단</div>
      <button class="drcls" style="margin-left:auto" onclick="document.getElementById('reg-links').remove()">✕</button></div>
    <div id="reg-links-bd" style="padding:14px 16px 18px;font-size:12px;color:var(--i4)">불러오는 중…</div></div>`;
  await reload();
}

async function reload(){
  const r = await loadRegisterLinks(openEv);
  const bd = document.getElementById('reg-links-bd');
  if(!r.ok){ if(bd) bd.innerHTML = `<span style="color:var(--re)">${escapeHtml(r.error || '불러오지 못했어요')}</span>`; return; }
  links = r.links || [];
  subs = r.submissions || [];
  sheetTypes = r.sheetTypes || [];
  sheetReady = !!r.sheetReady;
  pending.set(openEv, subs);
  changed(openEv);
  render();
}

function linkRow(l){
  const url = l.path ? shareUrl(l.path) : '';
  return `<div style="border:1px solid var(--i6);border-radius:9px;padding:10px 12px;margin-bottom:10px">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
      <span class="pill p-blue" style="font-size:10px">${escapeHtml(l.role)}</span>
      <div style="font-size:12.5px;font-weight:700;color:var(--i1)">${escapeHtml(l.title || '(제목 없음)')}</div>
      <span class="pill ${l.enabled ? 'p-green' : 'p-gray'}" style="font-size:10px">${l.enabled ? '받는 중' : '닫힘'}</span>
      <button class="btn" style="margin-left:auto;font-size:11px" onclick="editRegisterFields('${escAttr(l.token)}')"${l.token ? '' : ' disabled'} title="이 링크의 신청서에 받을 항목">✏️ 받을 항목 (${(l.items || []).filter(x => !x.hidden).length})</button>
      <button class="btn" style="font-size:11px" onclick="toggleRegisterLink('${escAttr(l.token)}',${!l.enabled})">${l.enabled ? '닫기' : '다시 열기'}</button>
    </div>
    ${l.enabled && url ? `<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
      <input class="fi" readonly value="${escapeHtml(url)}" style="flex:1;min-width:0;font-size:11.5px" onclick="this.select()">
      <button class="btn" style="font-size:11px" onclick="copyRegisterLink('${escAttr(url)}',this)">복사</button>
      <a class="btn" style="font-size:11px" href="${escapeHtml(url)}" target="_blank" rel="noopener">열기</a></div>` : ''}
    <div style="font-size:11px;color:var(--i4)">신청 ${l.submits}건${l.last_at ? ` · 마지막 ${escapeHtml(l.last_at)}` : ''} · 만든 날 ${escapeHtml(l.created_at)}${l.created_by ? ` · ${escapeHtml(l.created_by)}` : ''}</div>
    ${sheetHtml(l)}
  </div>`;
}

/* 구글 시트 — 접수할 때 서버가 Apps Script로도 보낸다(실패해도 접수는 됨, 실패는 활동 기록에).
   홈페이지 신청서가 아직 시트에 직접 보내는 링크를 켜면 시트에 두 줄씩 쌓인다 */
function sheetHtml(l){
  if(!sheetTypes.length || !l.token) return '';
  const cur = l.sheet ? l.sheet.type : '';
  const opts = [`<option value="">안 보냄</option>`, ...sheetTypes.map(s =>
    `<option value="${escAttr(s.type)}"${s.type === cur ? ' selected' : ''}>«${escapeHtml(s.tab)}» 탭 · ${escapeHtml(s.label)} (${escapeHtml(s.type)})</option>`)].join('');
  return `<div style="display:flex;gap:6px;align-items:center;margin-top:6px;font-size:11px;color:var(--i4)">
    <span>구글 시트</span>
    <select class="fi" style="font-size:11px;width:auto;max-width:100%" onchange="setRegisterSheetType('${escAttr(l.token)}',this.value,this)">${opts}</select>
    ${cur && !sheetReady ? '<span style="color:var(--re)">서버에 시트 주소가 없어 지금은 안 보내요</span>' : ''}</div>`;
}
export async function setRegisterSheetType(token, type, sel){
  if(sel) sel.disabled = true;
  const r = await setRegisterSheet(token, { type });
  if(!r.ok){ alert(r.error || '바꾸지 못했어요'); render(); return; }
  links = links.map(l => l.token === token ? r.link : l);
  render();
  trackAction('edit', '등록 링크', openEv, `${r.link.role} 링크 구글 시트 ${r.link.sheet ? `«${r.link.sheet.tab}» 탭으로 보냄` : '안 보냄'}`);
}

/* 홈페이지 신청서의 기본 칸 밖 항목 — 확정하면 참가 메모로 옮겨진다.
   링크에 저장한 받을 항목 목록이 있으면 key 대신 그 라벨(국문)로 보여 준다(숨긴 칸의 옛 응답도). 기본 칸 링크는 key 그대로 */
const extraHtml = (x, token) => {
  const e = Object.entries(x || {});
  const l = links.find(x => x.token && x.token === token);
  const items = l && l.custom ? l.items || [] : [];
  const lab = (k) => (items.find(i => i.k === k) || {}).ko || k;
  return e.length ? `<div style="color:var(--i4);font-size:11px;white-space:pre-line;max-width:320px">${e.map(([k, v]) => `${escapeHtml(lab(k))}: ${escapeHtml(v)}`).join('\n')}</div>` : '';
};

function subRow(s){
  const d = s.data || {};
  return `<tr>
    <td style="padding:6px 4px"><span class="pill p-blue" style="font-size:10px">${escapeHtml(s.role)}</span></td>
    <td style="padding:6px 4px"><b>${escapeHtml(d.name)}</b>${d.title ? `<div style="color:var(--i4)">${escapeHtml(d.title)}</div>` : ''}${extraHtml(d.extra, s.token)}</td>
    <td style="padding:6px 4px">${escapeHtml(d.org)}</td>
    <td style="padding:6px 4px">${escapeHtml(d.email)}${d.phone ? `<div style="color:var(--i4)">${escapeHtml(d.phone)}</div>` : ''}</td>
    <td style="padding:6px 4px;white-space:nowrap"><b style="font-weight:600;color:var(--i2)">${escapeHtml(s.created_at)}</b><div style="color:var(--i4)">${VIA_ICON[s.via] || '🔗 링크'}</div></td>
    <td style="padding:6px 4px;white-space:nowrap;text-align:right">
      <button class="btn bp" style="font-size:10.5px" onclick="decideRegister('${escAttr(s.id)}','accept',this)">확정</button>
      <button class="btn" style="font-size:10.5px;color:var(--re)" onclick="decideRegister('${escAttr(s.id)}','drop',this)">버리기</button></td>
  </tr>`;
}

function render(){
  const bd = document.getElementById('reg-links-bd');
  if(!bd) return;
  bd.style.color = '';
  const keep = document.getElementById('reg-new-role')?.value;
  const opts = PART_TYPES.map(t => `<option value="${escapeHtml(t.key)}"${t.key === keep ? ' selected' : ''}>${escapeHtml(t.label || t.key)}</option>`).join('');
  bd.innerHTML = `<div style="font-size:11.5px;color:var(--i4);line-height:1.55;margin-bottom:12px">
      링크로 받은 신청과 엑셀로 올린 명단은 <b>마스터DB에 바로 들어가지 않아요</b>. 참여자 목록에는 «타겟»으로 보이고,
      여기 «확정»이나 참여자 목록의 «참가 확정»을 누르면 그때 마스터DB로 옮겨 참가 확정으로 넣어요. 같은 이메일이 이미 있으면 그 사람에 붙여요.</div>

    <div style="font-size:13px;font-weight:700;color:var(--i1);margin:4px 0 8px;display:flex;align-items:center;gap:8px">
      신청 대기 ${subs.length}건
      ${subs.length > 1 ? `<button class="btn" style="margin-left:auto;font-size:11px" onclick="acceptAllRegister(this)">모두 확정</button>` : ''}</div>
    ${subs.length ? `<div style="overflow-x:auto;margin-bottom:16px"><table style="width:100%;border-collapse:collapse;font-size:11.5px;color:var(--i2)">
      <thead><tr style="color:var(--i4);text-align:left;font-size:11px">
        <th style="padding:4px">유형</th><th style="padding:4px">이름</th><th style="padding:4px">소속</th>
        <th style="padding:4px">연락처</th><th style="padding:4px;white-space:nowrap">신청 일시 ↓</th><th></th></tr></thead>
      ${[...subs].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(subRow).join('')}</table></div>`
      : '<div style="font-size:12px;color:var(--i4);margin-bottom:16px">대기 중인 신청이 없어요.</div>'}

    ${decidedHtml()}
    <div style="font-size:13px;font-weight:700;color:var(--i1);margin:4px 0 8px">신청 링크</div>
    ${links.length ? links.map(linkRow).join('') : '<div style="font-size:12px;color:var(--i4);margin-bottom:10px">아직 만든 링크가 없어요.</div>'}

    <div style="border-top:1px solid var(--i6);padding-top:12px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      <select id="reg-new-role" class="fi" style="font-size:12px;width:auto" title="새 링크·엑셀 명단의 참가 유형">${opts}</select>
      <input id="reg-new-title" class="fi" placeholder="신청서 제목 (예: 바이어 사전 신청)" style="flex:1;min-width:160px;font-size:12px">
      <button class="btn bp" style="font-size:11px" onclick="makeRegisterLink()">새 링크 만들기</button>
    </div>
    <div style="margin-top:8px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      <span style="font-size:11.5px;color:var(--i4)">엑셀로 받기 — 위에서 고른 참가 유형으로 들어가요</span>
      <div style="flex:1"></div>
      <button class="btn" style="font-size:11px" onclick="downloadRegisterTemplate()">📥 엑셀 양식 내려받기</button>
      <button class="btn" style="font-size:11px" onclick="document.getElementById('reg-file').click()">📤 엑셀 올리기</button>
      <input type="file" id="reg-file" accept=".xlsx,.xls,.csv" style="display:none" onchange="uploadRegisterExcel(event)">
    </div>
    <div style="margin-top:12px;border-top:1px solid var(--i6);padding-top:12px">
      <div style="font-size:11.5px;color:var(--i4);margin-bottom:6px">한 명씩 직접 넣기 — 위에서 고른 참가 유형으로 신청 대기에 들어가요</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${COLS.map(c => `<input id="reg-one-${c.k}" class="fi" placeholder="${escAttr(c.ko)}" style="flex:1;min-width:110px;font-size:12px"${c.k === 'email' ? ' type="email"' : ''} onkeydown="if(event.key==='Enter')addRegisterOne()">`).join('')}
        <button class="btn bp" style="font-size:11px" onclick="addRegisterOne(this)">＋ 신청자 추가</button>
      </div>
    </div>
    <div id="reg-upload-msg" style="font-size:11.5px;margin-top:6px"></div>`;
}

export async function makeRegisterLink(){
  const role = document.getElementById('reg-new-role')?.value || '';
  const title = document.getElementById('reg-new-title')?.value.trim() || '';
  const r = await createRegisterLink(openEv, { role, title });
  if(!r.ok){ alert(r.error || '만들지 못했어요'); return; }
  links.push(r.link);
  render();
  trackAction('create', '등록 링크', openEv, `${role}${title ? ` · ${title}` : ''} 링크 만듦`);
}
export async function toggleRegisterLink(token, on){
  const r = await setRegisterLink(token, { enabled: on });
  if(!r.ok){ alert(r.error || '바꾸지 못했어요'); return; }
  links = links.map(l => l.token === token ? r.link : l);
  render();
  trackAction('edit', '등록 링크', openEv, `${r.link.role} 링크 ${on ? '다시 엶' : '닫음'}`);
}
/* 받을 항목 편집 창(register-fields.js) — 저장하면 이 링크 줄의 칸 수·신청 대기 라벨이 바뀐다 */
export function editRegisterFields(token){
  const l = links.find(x => x.token === token);
  return openRegisterFields(l, openEv, (link) => {
    links = links.map(x => x.token === token ? link : x);
    linkMap.set(openEv, links);
    render();
  });
}
export async function copyRegisterLink(url, btn){
  try { await navigator.clipboard.writeText(url); if(btn){ btn.textContent = '복사됨'; setTimeout(() => { btn.textContent = '복사'; }, 1500); } }
  catch(e){ prompt('링크를 복사하세요', url); }
}

/* 확정·버리기 — 확정한 사람은 마스터DB에 생겼으니, 화면 목록은 새로고침해야 보인다 */
let accepted = 0;
export async function decideRegister(id, act, btn){
  if(act === 'drop' && !confirm('이 신청을 버릴까요? 마스터DB에 남지 않아요.')) return;
  if(btn) btn.disabled = true;
  const s = subs.find(x => x.id === id);
  const r = act === 'accept' ? await acceptPending(openEv, id) : await decideRegisterSub(id, act);
  if(!r.ok){ alert(r.error || '처리하지 못했어요'); if(btn) btn.disabled = false; await reload(); return; }
  if(act === 'drop'){ subs = subs.filter(x => x.id !== id); pending.set(openEv, subs); changed(openEv); }
  if(act === 'accept'){ accepted++; staleDecided(); }
  render();
  if(accepted) showMsg(`${accepted}명을 참가 확정해 마스터DB로 옮겼어요.`);
  trackAction(act === 'accept' ? 'create' : 'delete', '등록 신청', openEv,
    `${s?.data?.name || ''} (${s?.data?.org || ''}) ${act === 'accept' ? '확정 → 마스터DB' : '버림'}`);
}
/* ── 최근 확정 — 확정 시각(분)·처리한 사람으로 묶는다. «모두 확정»한 묶음을 통째로 취소할 수 있게 ── */
function decidedGroups(){
  const g = new Map();
  (decided || []).forEach(s => {
    const k = `${String(s.decided_at).slice(0, 16)}|${s.decided_by || ''}`;
    if(!g.has(k)) g.set(k, { at: String(s.decided_at).slice(0, 16), by: s.decided_by || '', rows: [] });
    g.get(k).rows.push(s);
  });
  return [...g.values()];
}
function decidedHtml(){
  const head = `<div style="font-size:13px;font-weight:700;color:var(--i1);margin:4px 0 8px;display:flex;align-items:center;gap:8px">
    <a href="javascript:void(0)" style="color:var(--i1);text-decoration:none" onclick="toggleRegisterDecided()">${decidedOpen ? '▾' : '▸'} 최근 확정${decided ? ` ${decided.length}건` : ''}</a>
    <span style="font-size:11px;font-weight:400;color:var(--i4)">30일 · 잘못 확정했으면 취소해 신청 대기로 돌려요</span></div>`;
  if(!decidedOpen) return head;
  if(decided === null) return head + '<div style="font-size:12px;color:var(--i4);margin-bottom:16px">불러오는 중…</div>';
  if(!decided.length) return head + '<div style="font-size:12px;color:var(--i4);margin-bottom:16px">최근 30일에 확정한 신청이 없어요.</div>';
  return head + `<div style="margin-bottom:16px">${decidedGroups().map(g => `
    <div style="border:1px solid var(--i6);border-radius:9px;margin-bottom:8px">
      <div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--i7);font-size:12px">
        <b>${escapeHtml(g.at)}</b><span style="color:var(--i4)">${escapeHtml(g.by || '-')} · ${g.rows.length}건</span>
        ${g.rows.length > 1 ? `<button class="btn" style="margin-left:auto;font-size:11px;color:var(--re)" onclick="undoRegisterGroup('${escAttr(g.at)}','${escAttr(g.by)}',this)">이 묶음 모두 확정 취소</button>` : ''}</div>
      <table style="width:100%;border-collapse:collapse;font-size:11.5px;color:var(--i2)">${g.rows.map(s => { const d = s.data || {}; return `<tr>
        <td style="padding:5px 10px"><span class="pill p-blue" style="font-size:10px">${escapeHtml(s.role)}</span></td>
        <td style="padding:5px 4px"><b>${escapeHtml(d.name)}</b></td><td style="padding:5px 4px">${escapeHtml(d.org)}</td>
        <td style="padding:5px 4px;color:var(--i4)">${escapeHtml(d.email)}</td>
        <td style="padding:5px 10px;text-align:right"><button class="btn" style="font-size:10.5px" onclick="undoRegister('${escAttr(s.id)}',this)">확정 취소</button></td></tr>`; }).join('')}</table>
    </div>`).join('')}</div>`;
}
/* 새로 확정하면 «최근 확정»을 다시 받는다 */
function staleDecided(){ decided = null; if(decidedOpen) reloadDecided(); }
export async function toggleRegisterDecided(){
  decidedOpen = !decidedOpen;
  render();
  if(decidedOpen && decided === null) await reloadDecided();
}
async function reloadDecided(){
  const r = await loadRegisterDecided(openEv);
  decided = r.ok ? (r.decided || []) : [];
  if(!r.ok) showMsg(r.error || '최근 확정을 불러오지 못했어요', true);
  render();
}
const undoNote = (r) => [r.partDeleted ? '참가 기록 지움' : r.partRestored ? '참가 기록 되돌림' : '', r.contactDeleted ? '새 연락처 지움' : '', r.contactKept || ''].filter(Boolean).join(' · ');
export async function undoRegister(id, btn){
  const s = (decided || []).find(x => x.id === id);
  if(!confirm(`${s?.data?.name || '이 신청'}의 확정을 취소할까요?\n확정 때 만든 참가 기록을 지우고(이미 있던 줄이면 그 전으로), 그때 새로 만든 연락처는 다른 곳에 안 쓰였으면 지워요. 신청은 대기로 돌아가요.`)) return;
  if(btn) btn.disabled = true;
  const r = await undoAccepted(openEv, id);
  if(!r.ok){ alert(r.error || '취소하지 못했어요'); if(btn) btn.disabled = false; return; }
  decided = (decided || []).filter(x => x.id !== id);
  render();
  showMsg(`${s?.data?.name || ''} 확정을 취소해 신청 대기로 돌렸어요 — ${undoNote(r)}`);
  window.invalidateEvRows?.(); window.renderEvDb?.();
}
export async function undoRegisterGroup(at, by, btn){
  const rows = (decided || []).filter(s => String(s.decided_at).slice(0, 16) === at && (s.decided_by || '') === by);
  if(!rows.length) return;
  if(!confirm(`${at} ${by || ''}이(가) 확정한 ${rows.length}건을 모두 취소할까요?\n확정 때 만든 참가 기록과, 다른 곳에 안 쓰인 새 연락처를 지우고 모두 신청 대기로 돌려요.`)) return;
  if(btn){ btn.disabled = true; btn.textContent = '취소 중…'; }
  let done = 0, fail = 0, delC = 0, keptC = 0;
  for(const s of rows){
    const r = await undoAccepted(openEv, s.id);
    if(r.ok){ done++; if(r.contactDeleted) delC++; if(r.contactKept) keptC++; decided = decided.filter(x => x.id !== s.id); }
    else fail++;
  }
  render();
  showMsg(`${done}건 확정을 취소해 신청 대기로 돌렸어요 · 새 연락처 ${delC}명 지움${keptC ? ` · ${keptC}명은 다른 기록이 있어 남김` : ''}${fail ? ` · ${fail}건 실패` : ''}`, !!fail);
  trackAction('delete', '등록 확정 취소', openEv, `${at} ${by} 확정 ${rows.length}건 중 ${done}건 취소${fail ? ` (실패 ${fail})` : ''}`);
  window.invalidateEvRows?.(); window.renderEvDb?.();
}

export async function acceptAllRegister(btn){
  if(!confirm(`대기 중인 ${subs.length}건을 모두 확정해 마스터DB로 옮길까요?`)) return;
  if(btn) btn.disabled = true;
  let fail = 0;
  for(const s of subs.slice()){
    const r = await acceptPending(openEv, s.id);
    if(r.ok) accepted++; else fail++;
  }
  staleDecided();
  await reload();
  showMsg(`${accepted}명을 참가 확정해 마스터DB로 옮겼어요${fail ? ` · ${fail}건은 못 옮겼어요` : ''}.`, !!fail);
  trackAction('create', '등록 신청', openEv, `모두 확정 → 마스터DB${fail ? ` (실패 ${fail})` : ''}`);
}
function showMsg(text, warn){
  const m = document.getElementById('reg-upload-msg');
  if(m){ m.style.color = warn ? 'var(--re)' : 'var(--gr, #15803d)'; m.textContent = text; }
}

/* ── 엑셀 양식 ── */
export function downloadRegisterTemplate(){
  const role = document.getElementById('reg-new-role')?.value || '';
  const ws = XLSX.utils.aoa_to_sheet([
    COLS.map(c => c.ko),
    ['(예시) 홍길동', '블룸바이오', '팀장', 'gildong@example.com', '010-1234-5678'],
  ]);
  ws['!cols'] = COLS.map(c => ({ wch: c.k === 'email' ? 28 : 16 }));
  const guide = XLSX.utils.aoa_to_sheet([
    ['작성 안내'], [''],
    ['• 한 줄에 한 사람씩 적어 주세요. 머리줄(첫 줄)은 지우거나 바꾸지 마세요.'],
    ['• 아는 칸만 채우면 돼요. 이메일을 적으면 같은 이메일의 기존 연락처에 붙여요.'],
    ['• 영문 머리줄(Name, Organization, Job title, Email, Phone)도 받아요.'],
    ['• 첫째 줄의 (예시) 줄은 지우고 쓰세요. 남겨 두어도 올릴 때 빠져요.'],
    [`• 참가 유형: ${role || '(올릴 때 고른 유형)'}`],
  ]);
  guide['!cols'] = [{ wch: 90 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '명단');
  XLSX.utils.book_append_sheet(wb, guide, '안내');
  XLSX.writeFile(wb, `${openEv}_${role || '참가'}_등록양식.xlsx`);
}

export async function uploadRegisterExcel(e){
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if(!file) return;
  const role = document.getElementById('reg-new-role')?.value || '';
  let rows;
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellText: true });
    const ws = wb.Sheets['명단'] || wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    const head = (aoa[0] || []).map(norm);
    const at = {};
    COLS.forEach(c => { const i = head.findIndex(h => h && (h === norm(c.ko) || h === norm(c.en))); if(i >= 0) at[c.k] = i; });
    if(!Object.keys(at).length){
      showMsg('머리줄(이름·소속·직함·이메일·전화)을 못 찾았어요 — 내려받은 양식을 써 주세요.', true);
      return;
    }
    rows = aoa.slice(1).map((r, i) => {
      const o = { line: i + 2 };
      COLS.forEach(c => { o[c.k] = c.k in at ? String(r[at[c.k]] ?? '').trim() : ''; });
      return o;
    }).filter(o => COLS.some(c => o[c.k]) && !/^\(예시\)/.test(o.name));
  } catch(err){ showMsg('엑셀을 읽지 못했어요: ' + err.message, true); return; }
  if(!rows.length){ showMsg('올릴 줄이 없어요.', true); return; }
  if(!confirm(`${rows.length}줄을 «${role}»로 신청 대기에 올릴까요? (마스터DB에는 확정할 때 들어가요)`)) return;
  const r = await importRegisterRows(openEv, { role, rows });
  if(!r.ok){ showMsg(r.error || '올리지 못했어요', true); return; }
  await reload();
  showMsg(`${r.added}줄을 신청 대기에 올렸어요${r.bad.length ? ` · ${r.bad.length}줄은 빈 줄이거나 이메일이 틀려 뺐어요(${r.bad.slice(0, 15).join(', ')}${r.bad.length > 15 ? ' …' : ''}행)` : ''}.`, !!r.bad.length);
  trackAction('create', '등록 신청', openEv, `엑셀 ${r.added}줄 올림 (${role})`);
}

/* ── 한 명씩 직접 입력 — 엑셀과 같은 길(import)로 한 줄만 보낸다 ── */
export async function addRegisterOne(btn){
  const role = document.getElementById('reg-new-role')?.value || '';
  const row = { line: 1 };
  COLS.forEach(c => { row[c.k] = (document.getElementById('reg-one-' + c.k)?.value || '').trim(); });
  if(!COLS.some(c => row[c.k])){ showMsg('한 칸이라도 채워 주세요.', true); return; }
  if(row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)){ showMsg('이메일 형식을 확인해 주세요.', true); return; }
  if(btn) btn.disabled = true;
  const r = await importRegisterRows(openEv, { role, rows: [row], via: 'manual' });
  if(btn) btn.disabled = false;
  if(!r.ok || !r.added){ showMsg(r.error || '넣지 못했어요 — 이메일 형식을 확인해 주세요.', true); return; }
  await reload();
  showMsg(`${row.name || row.email || row.org}님을 «${role}» 신청 대기에 넣었어요. 확정하면 마스터DB로 옮겨요.`);
  trackAction('create', '등록 신청', openEv, `직접 입력 ${row.name} (${role})`);
}

window.addRegisterOne = addRegisterOne;
window.openRegisterLinks = openRegisterLinks;
window.makeRegisterLink = makeRegisterLink;
window.toggleRegisterLink = toggleRegisterLink;
window.setRegisterSheetType = setRegisterSheetType;
window.editRegisterFields = editRegisterFields;
window.copyRegisterLink = copyRegisterLink;
window.decideRegister = decideRegister;
window.acceptAllRegister = acceptAllRegister;
window.toggleRegisterDecided = toggleRegisterDecided;
window.undoRegister = undoRegister;
window.undoRegisterGroup = undoRegisterGroup;
window.downloadRegisterTemplate = downloadRegisterTemplate;
window.uploadRegisterExcel = uploadRegisterExcel;
