/* ══════════════════════════════════════════════════════════════
   features/companies/org-add.js — «기업 추가» 창 하나 (2026-12-12)

   기업을 새로 넣는 입구(기업DB «+ 기업 추가» · 전시 «참가기업 추가» · 컨택 «기업DB에 없는 곳» ·
   CRM 타겟 «새 기업으로 넣기»)가 모두 이 창을 연다. 전에는 기업만 넣고 담당자는 나중에 따로
   넣어야 해서, 그 «나중»이 안 와 담당자 없는 기업이 쌓였다. 기업을 넣을 때 담당자 없이
   넣는 일은 없으니, 명함 한 장처럼 기업명 → 담당자를 한 화면에 받는다.

   - 담당자 1명 이상이 기본(이름 + 전화나 메일). 여러 명은 «+ 담당자 더».
   - 대표 전화·메일은 «기업 정보» 칸 — 담당자와 함께 넣을 수 있다(옛 기업 추가 창처럼).
     담당자를 모르면 «대표 연락처만 넣기»를 켠다 — 담당자 필수의 예외만 켜고, 그때는 대표 전화나 메일 중 하나가 필요하다
     (목록에 «대표만»으로 보이는 기업과 같은 규칙). 적어 둔 담당자가 있는데 켜면 저장되지 않는다고 알린다.
   - 같은 사람으로 판정된 연락처가 다른 기업 소속이면 이 기업 담당자로 붙지 않는다(contactUpserter는 빈 칸만 채움) —
     저장 뒤 그 사람을 담당자 수에서 빼고 «다른 기업(A) 소속이라…»를 창에 남긴다(같은 사람 기준은 그대로).
   - 저장 중에는 배경·✕·뒤로가기로 닫히지 않는다.
   - 기업DB에 같은·비슷한 이름이 있으면 거기에 잇는다(findOrgCandidates). 이미 담당자가 있는 기업이면 담당자는 더 넣을 사람만.
   - 담당자 저장은 연락처 한 길(api/contacts.js upsertContacts → 서버 contactUpserter):
     같은 사람(메일+이름 → 전화 끝 8자리+이름 → 이름+소속)이면 빈 칸만 채우고, 아니면 16자리 id로 넣고 org_id를 붙인다.

   입구가 정하는 것(openOrgAddModal opts):
     title, sub, name(미리 채울 기업명), kind(고정 종류) 또는 kindPick(종류 고르기),
     sectorHtml(분야·섹터 고르는 칸 — 기업DB 입구만), extraHtml(신청순 등 입구 고유 칸),
     notes(기업 메모 기본값), source(연락처 출처), saveLabel,
     validate(vals) → 막을 까닭(문자열) | '',
     onSaved({ orgId, org, existing, contactIds, created, linked, suspects, summary }) → 문자열이면 창에 오류로 띄우고 닫지 않는다
══════════════════════════════════════════════════════════════ */
import { ORG_KINDS, contacts, findOrgByName, getOrgById, orgName, hasLeft } from '../../state.js';
import { escapeHtml, escAttr } from '../../utils.js';
import { normalizeCompanyKey } from '../../domain/org-names.js';
import { findOrgCandidates } from '../../domain/orgs.js';
import { patchOrgFields } from '../../domain/org-save.js';
import { upsertContacts } from '../../api/contacts.js';
import { buildCoDB } from '../../domain/co-db.js';
/* createOrg(co-detail.js)는 window로 부른다 — co-detail이 기업 탭(company-tab.js)을 import하고 그 탭이 이 창을 import해 고리가 생긴다(company-tab도 같은 까닭으로 window로 부른다) */

const ID = 'org-add-modal';
let oa = null;   // { opts, rows, rep, more, picked, madeOrgId, busy }

const s = (v) => String(v ?? '').trim();
const val = (id) => s(document.getElementById(id)?.value);
const isMail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const hangul = (v) => /[가-힣]/.test(v);
/* 그 기업에 지금 있는 담당자(퇴사 빼고) */
const peopleOf = (orgId) => orgId ? contacts.filter((c) => String(c.org_id || '') === String(orgId) && !hasLeft(c) && !s(c.moved_to_id)) : [];

export function openOrgAddModal(opts = {}){
  if(oa && oa.busy && document.getElementById(ID)) return;   // 저장 중인 창 위에 또 열지 않는다
  removeModal();
  oa = { opts: { saveLabel: '등록', source: '기업 추가', ...opts }, rows: 1, rep: false, more: false, picked: '', madeOrgId: '', busy: false, done: false };
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'mw on oa-mw';   // 다른 창(컨택 «명단 채우기», CRM «타겟 기업 추가») 위에서도 열리니 그보다 위에
  /* 배경을 눌러 닫되, 누르기 시작한 곳이 패널 안이면 닫지 않는다(글자를 드래그하다 밖에서 떼도 입력이 날아가지 않게) */
  let downOnBg = false;
  el.addEventListener('mousedown', (e) => { downOnBg = (e.target === el); });
  el.addEventListener('click', (e) => { if(e.target === el && downOnBg) closeOrgAddModal(); });
  const o = oa.opts;
  el.innerHTML = `<div class="modal oa-modal">
    <div class="mh"><div class="mt2">${escapeHtml(o.title || '기업 추가')}</div><button class="mc" onclick="closeOrgAddModal()">✕</button></div>
    <div class="mb">
      ${o.sub ? `<div class="oa-sub">${o.sub}</div>` : ''}
      <div class="fgr">
        <div class="fg"><label class="fl">기업명 (국문) *</label><input class="fi" id="oa-nameKo" placeholder="예: 스튜디오블룸" autocomplete="off" value="${escAttr(hangul(s(o.name)) ? s(o.name) : '')}"></div>
        <div class="fg"><label class="fl">기업명 (영문)</label><input class="fi" id="oa-nameEn" placeholder="예: Studio Bloom" autocomplete="off" value="${escAttr(s(o.name) && !hangul(s(o.name)) ? s(o.name) : '')}"></div>
      </div>
      <div id="oa-hits"></div>

      <div class="oa-h"><b>담당자</b><span id="oa-ppl-hint">이름 + 전화나 메일 — 첫 줄은 꼭 적어요</span></div>
      <div id="oa-people">${personRowHtml(0)}</div>
      <div class="oa-row-btns" id="oa-people-btns">
        <button type="button" class="btn bs" onclick="oaAddPerson()">+ 담당자 더</button>
      </div>
      <label class="oa-rep"><input type="checkbox" id="oa-rep" onchange="oaToggleRep(this.checked)">
        <span>담당자를 아직 몰라요 — <b>대표 연락처만 넣기</b> (아래 대표 전화·메일 중 하나는 적어요)</span></label>
      <div class="oa-warn" id="oa-rep-warn" hidden></div>

      <div class="oa-h"><b>기업 정보</b></div>
      <div class="fgr">
        <div class="fg"><label class="fl" id="oa-phone-l">대표 전화</label><input class="fi" id="oa-phone" type="tel" placeholder="02-000-0000"></div>
        <div class="fg"><label class="fl" id="oa-email-l">대표 메일</label><input class="fi" id="oa-email" type="email" placeholder="info@example.com"></div>
      </div>
      ${o.kindPick ? `<div class="fg"><label class="fl">종류</label>
        <select class="fi" id="oa-kind">${ORG_KINDS.map((k) =>
          `<option value="${escapeHtml(k.key)}"${k.key === (o.kind || '잠재고객사') ? ' selected' : ''}>${escapeHtml(k.label)}</option>`).join('')}</select></div>` : ''}
      ${o.sectorHtml || ''}
      ${o.extraHtml || ''}
      <button type="button" class="btn bs" id="oa-more-btn" onclick="oaToggleMore()">＋ 국가·웹사이트·사업자번호·메모</button>
      <div id="oa-more" hidden>
        <div class="fgr">
          <div class="fg"><label class="fl">국가</label><input class="fi" id="oa-country" placeholder="비우면 국내로 봅니다"></div>
          <div class="fg"><label class="fl">웹사이트</label><input class="fi" id="oa-website" placeholder="https://"></div>
          <div class="fg"><label class="fl">사업자등록번호</label><input class="fi" id="oa-bizNo" placeholder="000-00-00000"></div>
          <div class="fg"><label class="fl">취급 품목</label><input class="fi" id="oa-products" placeholder="예: LED, 렌탈, 포토"></div>
        </div>
        <div class="fg"><label class="fl">메모</label><textarea class="fi" id="oa-notes" rows="2">${escapeHtml(o.notes || '')}</textarea></div>
      </div>
      <div id="oa-msg" class="oa-msg"></div>
    </div>
    <div class="mf2">
      <button class="btn" id="oa-cancel" onclick="closeOrgAddModal()">취소</button>
      <button class="btn bp" id="oa-save" onclick="oaSubmit()">${escapeHtml(o.saveLabel)}</button>
    </div></div>`;
  document.body.appendChild(el);
  ['oa-nameKo', 'oa-nameEn'].forEach((id) => document.getElementById(id)?.addEventListener('input', renderHits));
  /* 고치기 시작하면 지난 오류 문구는 지운다 — 고친 뒤에도 빨간 글이 남아 있으면 아직 틀린 줄 안다 */
  el.addEventListener('input', () => { const m = document.getElementById('oa-msg'); if(m && m.classList.contains('bad')) say('', false); });
  renderHits();
  const first = s(o.name) ? 'oa-p0-name' : 'oa-nameKo';
  setTimeout(() => document.getElementById(first)?.focus(), 30);
}
/* 닫기 — 저장 중에는 닫지 않는다(배경 클릭·✕·취소·뒤로가기 모두 여기로 온다). 닫으면 저장이 끝나도 결과를 보여 줄 곳이 없다 */
export function closeOrgAddModal(){
  if(oa && oa.busy && document.getElementById(ID)){ say('저장 중이에요 — 끝나면 닫을 수 있어요.', false); return; }
  removeModal();
}
function removeModal(){ document.getElementById(ID)?.remove(); }

function personRowHtml(i){
  const f = (k, ph, type = 'text') => `<input class="fi" id="oa-p${i}-${k}" type="${type}" placeholder="${ph}" autocomplete="off">`;
  return `<div class="oa-person" id="oa-p${i}">
    ${f('name', i ? '이름' : '이름 *')}${f('title', '직함')}${f('phone', '전화', 'tel')}${f('email', '메일', 'email')}
    ${i ? `<button type="button" class="btn bs oa-x" onclick="oaRemovePerson(${i})" aria-label="이 담당자 빼기">✕</button>` : '<span class="oa-x"></span>'}
  </div>`;
}
export function oaAddPerson(){
  if(!oa) return;
  const box = document.getElementById('oa-people');
  box?.insertAdjacentHTML('beforeend', personRowHtml(oa.rows));
  document.getElementById(`oa-p${oa.rows}-name`)?.focus();
  oa.rows++;
}
export function oaRemovePerson(i){ document.getElementById(`oa-p${i}`)?.remove(); }

/* 대표 연락처만 넣기 — 담당자 필수의 예외만 켠다. 담당자 줄은 접고(저장하지 않음), 대표 전화·메일 칸에 «*»를 단다.
   이미 적어 둔 담당자가 있으면 그 사람들은 저장되지 않는다고 바로 알린다 — 끄면 적은 그대로 다시 보인다. */
export function oaToggleRep(on){
  if(!oa) return;
  oa.rep = !!on;
  ['oa-people', 'oa-people-btns'].forEach((id) => { const e = document.getElementById(id); if(e) e.hidden = oa.rep; });
  const filled = filledPeople();
  const w = document.getElementById('oa-rep-warn');
  if(w){
    w.hidden = !(oa.rep && filled);
    w.textContent = oa.rep && filled ? `적어 둔 담당자 ${filled}명은 저장되지 않아요 — 담당자와 대표 연락처를 함께 넣으려면 체크를 풀고 아래 대표 전화·메일을 적으세요.` : '';
  }
  ['oa-phone-l', 'oa-email-l'].forEach((id, k) => { const e = document.getElementById(id); if(e) e.textContent = (k ? '대표 메일' : '대표 전화') + (oa.rep ? ' *' : ''); });
  pplHint();
  if(oa.rep) document.getElementById('oa-phone')?.focus();
}
/* 칸 하나라도 적은 담당자 줄 수 */
function filledPeople(){
  return [...document.querySelectorAll('#oa-people .oa-person')]
    .filter((row) => [...row.querySelectorAll('input')].some((i) => s(i.value))).length;
}
export function oaToggleMore(){
  if(!oa) return;
  oa.more = !oa.more;
  const m = document.getElementById('oa-more'); if(m) m.hidden = !oa.more;
  const b = document.getElementById('oa-more-btn'); if(b) b.textContent = oa.more ? '접기' : '＋ 국가·웹사이트·사업자번호·메모';
}

/* 담당자 칸 안내 — 이어 붙일 기업에 이미 담당자가 있으면 첫 줄도 비워도 된다 */
function pplHint(){
  const el = document.getElementById('oa-ppl-hint');
  if(!el || !oa) return;
  const ex = linkTarget();
  const n = ex ? peopleOf(ex.id).length : 0;
  el.textContent = oa.rep ? '담당자 없이 — 아래 대표 전화나 메일 중 하나는 적어요'
    : n ? `이미 담당자 ${n}명 — 더 넣을 사람만 적어요` : '이름 + 전화나 메일 — 첫 줄은 꼭 적어요';
}

/* 이어 붙일 기업 — 고른 것 → 이름이 똑같은 것 */
function linkTarget(){
  if(!oa) return null;
  const id = oa.madeOrgId || oa.picked;
  if(id) return getOrgById(id) || null;
  return findOrgByName(val('oa-nameKo'), normalizeCompanyKey) || findOrgByName(val('oa-nameEn'), normalizeCompanyKey) || null;
}

function renderHits(){
  const box = document.getElementById('oa-hits');
  if(!box || !oa) return;
  pplHint();
  if(oa.picked){
    const o = getOrgById(oa.picked);
    if(o){
      const n = peopleOf(o.id).length;
      box.innerHTML = `<div class="oa-link">기업DB의 <b>${escapeHtml(orgName(o))}</b>에 잇습니다${n ? ` · 담당자 ${n}명` : ' · 담당자 없음'}
        <button type="button" class="btn bs" onclick="oaUnpick()">해제</button></div>`;
      return;
    }
    oa.picked = '';
  }
  const seen = new Set();
  const hits = [...findOrgCandidates(val('oa-nameKo')), ...findOrgCandidates(val('oa-nameEn'))]
    .filter((h) => !seen.has(h.org.id) && seen.add(h.org.id))
    .sort((a, b) => b.score - a.score).slice(0, 5);
  if(!hits.length){ box.innerHTML = ''; return; }
  box.innerHTML = `<div class="oa-hits-h">기업DB에 비슷한 이름이 있어요 — 같은 곳이면 눌러서 이으세요</div>
    <div class="oa-hits">${hits.map(({ org: o, score }) => {
      const n = peopleOf(o.id).length;
      return `<button type="button" class="btn" onclick="oaPick('${escAttr(o.id)}')">
        <b>${escapeHtml(o.name_ko || o.name_en || '')}</b>${o.name_ko && o.name_en ? ` <span>${escapeHtml(o.name_en)}</span>` : ''}
        <span class="oa-hit-r">${n ? `담당자 ${n}명 · ` : ''}${score >= 1 ? '같은 이름' : `${Math.round(score * 100)}%`}</span></button>`; }).join('')}</div>`;
}
export function oaPick(id){
  if(!oa) return;
  const o = getOrgById(id);
  if(!o) return;
  oa.picked = o.id;
  const ko = document.getElementById('oa-nameKo'), en = document.getElementById('oa-nameEn');
  if(ko && o.name_ko) ko.value = o.name_ko;
  if(en && o.name_en) en.value = o.name_en;
  renderHits();
}
export function oaUnpick(){ if(oa){ oa.picked = ''; renderHits(); } }

/* 적은 담당자 — 칸 하나라도 적은 줄만. 줄마다 이름 + 전화나 메일이 있어야 한다 */
function readPeople(){
  const out = [], bad = [];
  document.querySelectorAll('#oa-people .oa-person').forEach((row, k) => {
    const i = row.id.slice(4);
    const p = { name: val(`oa-p${i}-name`), title: val(`oa-p${i}-title`), phone: val(`oa-p${i}-phone`), email: val(`oa-p${i}-email`) };
    if(!p.name && !p.title && !p.phone && !p.email) return;
    if(!p.name) bad.push(`${k + 1}번째 담당자 이름을 적어 주세요.`);
    else if(!p.phone && !p.email) bad.push(`«${p.name}» 전화나 메일 중 하나는 적어 주세요.`);
    else if(p.email && !isMail(p.email)) bad.push(`«${p.email}»은(는) 메일 주소 모양이 아니에요.`);
    out.push(p);
  });
  return { people: out, bad };
}

function say(t, bad = true){
  const m = document.getElementById('oa-msg');
  if(!m) return;
  m.textContent = t;
  m.classList.toggle('bad', bad === true);
  m.classList.toggle('warn', bad === 'warn');
}
function busy(st, on){
  st.busy = on;
  const b = document.getElementById('oa-save');
  if(b){ b.disabled = on; b.textContent = on ? '저장 중…' : st.done ? '닫기' : st.opts.saveLabel; }
}

export async function oaSubmit(){
  const st = oa;   // 저장 중에 다른 창이 열려 oa가 바뀌어도 이 창 것만 쓴다
  if(!st || st.busy) return;
  if(st.done){ removeModal(); if(oa === st) oa = null; return; }   // 다른 기업 소속 경고를 본 뒤 «닫기»
  const o = st.opts;
  const vals = {
    nameKo: val('oa-nameKo'), nameEn: val('oa-nameEn'),
    kind: o.kindPick ? val('oa-kind') : (o.kind || '잠재고객사'),
    sector: val('ao-sector'),
    country: val('oa-country'), website: val('oa-website'), bizNo: val('oa-bizNo'),
    products: val('oa-products'), notes: val('oa-notes'),
    phone: val('oa-phone'), email: val('oa-email'),   // 대표 연락처 — 담당자와 함께 넣을 수 있다
    get: val,   // 입구 고유 칸(신청순 등)을 읽을 때
  };
  const name = vals.nameKo || vals.nameEn;
  if(!name) return say('기업명을 적어 주세요.');

  const ex = linkTarget();
  const { people, bad } = st.rep ? { people: [], bad: [] } : readPeople();
  if(bad.length) return say(bad[0]);
  if(vals.email && !isMail(vals.email)) return say('대표 메일 주소 모양이 아니에요.');
  if(st.rep){
    if(!vals.phone && !vals.email) return say('대표 전화나 대표 메일 중 하나는 적어 주세요.');
  } else if(!people.length && !(ex && peopleOf(ex.id).length)){
    return say('담당자를 한 명 이상 적어 주세요(이름 + 전화나 메일). 담당자를 모르면 «대표 연락처만 넣기»를 켜세요.');
  }
  const stop = o.validate ? o.validate({ ...vals, existing: ex }) : '';
  if(stop) return say(stop);

  /* 이름이 똑같지는 않지만 비슷한 기업이 있으면 한 번 묻는다 — 오타 하나로 기업DB가 갈리면 이력이 두 줄로 흩어진다 */
  if(!ex){
    const near = [...findOrgCandidates(vals.nameKo), ...findOrgCandidates(vals.nameEn)].filter((h) => h.score < 1).slice(0, 3);
    if(near.length && !confirm(`기업DB에 비슷한 이름이 있어요:\n${near.map((h) => `· ${orgName(h.org)}`).join('\n')}\n\n같은 곳이면 취소하고 위 목록에서 골라 이으세요.\n정말 새 기업으로 만들까요?`))
      return say('기업DB의 후보 중에서 골라 주세요.', false);
  }

  busy(st, true);
  /* 무엇이 던져지든 저장 단추는 다시 살린다 — 에러는 삼키지 않고 그대로 올려 보낸다 */
  try {
    /* ① 기업 — 있으면 잇고, 없으면 만든다 */
    let org = ex, existing = !!ex && !st.madeOrgId;
    if(!org){
      const r = await window.createOrg({
        nameKo: vals.nameKo, nameEn: vals.nameEn, kind: vals.kind, sectors: vals.sector ? [vals.sector] : [],
        country: vals.country, website: vals.website, bizNo: vals.bizNo, products: vals.products,
        phone: vals.phone, email: vals.email, notes: vals.notes,
      });
      if(!r.ok && !r.org) return say(r.error || '기업DB에 넣지 못했어요.');
      org = r.ok ? getOrgById(r.id) : r.org;
      existing = !r.ok;
      if(r.ok) st.madeOrgId = r.id;   // 담당자 저장이 실패해 다시 눌러도 기업을 또 만들지 않게
    }
    if(!org) return say('기업DB에서 기업을 찾지 못했어요. 새로고침 뒤 다시 해 주세요.');
    if(existing){
      /* 있는 기업에 대표 연락처 — 비어 있는 칸만 채운다(손으로 적어 둔 값을 덮지 않게) */
      const cols = {};
      if(vals.phone && !s(org.phone)) cols.phone = vals.phone;
      if(vals.email && !s(org.email)) cols.email = vals.email;
      if(Object.keys(cols).length){
        const r = await patchOrgFields(org.id, cols);
        if(r && r.ok === false) return say('대표 연락처를 저장하지 못했어요. 다시 눌러 주세요.');
      }
    }

    /* ② 담당자 — 연락처 한 길(contactUpserter): 같은 사람이면 빈 칸만 채우고, 아니면 새로 넣고 기업DB에 잇는다 */
    let results = [];
    if(people.length){
      const orgKo = s(org.name_ko) || (hangul(name) ? name : ''), orgEn = s(org.name_en) || (hangul(name) ? '' : name);
      const list = people.map((p) => {
        const ko = hangul(p.name);
        return { nameKo: ko ? p.name : '', nameEn: ko ? '' : p.name, titleKo: ko ? p.title : '', titleEn: ko ? '' : p.title,
          phone1: p.phone, email1: p.email, orgKo, orgEn, org_id: String(org.id), country: vals.country || s(org.country),
          lang: ko ? 'KO' : 'EN', cat: 'attendee', status: 'new' };
      });
      const u = await upsertContacts(list, { source: o.source });
      if(!u.ok) return say(`기업은 ${existing ? '이었' : '넣었'}지만 담당자를 저장하지 못했어요 — ${u.error || '다시 눌러 주세요'}`);
      results = u.results;
      const err = results.find((r) => r.error);
      if(err) return say(`담당자 저장 중 문제가 있었어요 — ${err.error}`);
    }
    /* 기업 목록의 담당자 수·대표 연락처(CO_DB)를 다시 센다 — 안 하면 방금 넣은 기업이 «담당자 없음»으로 보인다 */
    if(people.length || vals.phone || vals.email) buildCoDB();

    /* 같은 사람으로 판정됐지만 다른 기업 소속인 연락처 — contactUpserter는 빈 칸만 채우니 소속이 그대로다.
       이 기업 담당자로 붙지 않았으니 수에서 빼고 알린다(같은 사람 기준은 건드리지 않는다) */
    const otherOrg = (r) => { const c = r.contact; return !!(r.id && !r.created && c && s(c.org_id) && String(c.org_id) !== String(org.id)); };
    const others = results.filter(otherOrg);
    const mine = results.filter((r) => r.id && !otherOrg(r));
    const created = mine.filter((r) => r.created).length;
    const linked = mine.filter((r) => !r.created).length;
    const suspects = results.filter((r) => r.suspect).map((r) => r.suspect);
    const summary = [
      `${existing ? '기업DB의 기존' : '새'} 기업 «${orgName(org)}»`,
      created ? `담당자 새로 ${created}명` : '',
      linked ? `이미 있던 연락처에 붙임 ${linked}명` : '',
      others.length ? `다른 기업 소속 ${others.length}명은 붙지 않음` : '',
      vals.phone || vals.email ? '대표 연락처 넣음' : '',
      suspects.length ? `닮은 사람 ${suspects.length}명 — Master DB에서 확인해 주세요` : '',
    ].filter(Boolean).join(' · ');

    const done = o.onSaved ? await o.onSaved({ orgId: String(org.id), org, existing, contactIds: mine.map((r) => r.id),
      created, linked, others: others.map((r) => r.contact), suspects, summary, vals }) : true;
    if(typeof done === 'string') return say(done);

    if(others.length){
      /* 창을 닫지 않고 남긴다 — 닫으면 경고가 사라진다. 저장은 끝났으니 단추는 «닫기» */
      st.done = true;
      const who = others.map((r) => {
        const c = r.contact, other = getOrgById(c.org_id);
        return `«${s(c.nameKo) || s(c.nameEn)}»은(는) 다른 기업(${other ? orgName(other) : (s(c.orgKo) || s(c.orgEn) || c.org_id)}) 소속이라 이 기업 담당자로 붙지 않았어요.`;
      }).join(' ');
      say(`저장했어요 — ${who} 이 기업 담당자는 ${peopleOf(org.id).length}명이에요. 옮겨야 하면 Master DB에서 그 사람의 소속을 고쳐 주세요.`, 'warn');
      /* 저장은 끝났다 — «취소»는 숨기고(되돌릴 게 없다) 경고가 화면 안에 오게 한다(휴대폰에선 창 맨 아래라 안 보였다) */
      const cancel = document.getElementById('oa-cancel'); if(cancel) cancel.hidden = true;
      document.getElementById('oa-msg')?.scrollIntoView({ block: 'center' });
      return;
    }
    removeModal();
    if(oa === st) oa = null;
  } finally {
    if(document.getElementById(ID)) busy(st, false); else st.busy = false;
  }
}

/* 화면의 onclick이 부르는 것 */
Object.assign(window, { openOrgAddModal, closeOrgAddModal, oaAddPerson, oaRemovePerson, oaToggleRep, oaToggleMore, oaPick, oaUnpick, oaSubmit });
