/* ══════════════════════════════════════════════════════════════
   contact-mail.js — 컨택 DM: 차수 명단에 메일 보내기

   «주선신청 안내 메일 돌리기»는 명단 수백 곳에 같은 안내를 보내는 일이다. 한 통에
   모두를 넣으면 서로의 주소가 보이고 기록도 기업마다 남지 않는다. 그래서 전시의
   «여러 기업에 메일»(exh-bulkmail.js)처럼 기업마다 한 통씩 따로 보낸다.
   보낸 것은 서버가 그 기업의 컨택 기록에 «DM · 보냄»으로 남긴다(routes/mail.js).

   - 받는 곳: 이 차수 명단 중 고른 곳. 처음엔 «보낼 차례»(걸 차례·다시 걸 차례)인 곳이 골라져 있다
   - 전시표에 올렸지만 배정 확정 전인 곳은 목록에서 빼 둔다 — 이미 등록한 곳에 신규 영업 메일이 가지 않게(12-16). 창의 한 줄로 넣고 뺀다
   - 받는 사람: 한 명(최근 연락한 사람, 없으면 메일 있는 첫 사람) / 메일 있는 담당자 모두
   - 언어: 기업별 자동(기업DB 국가가 한국이 아니면 영문) / 모두 국문 / 모두 영문
   - 문구: 차수에 저장한 양식(contact_rounds.mail_*). {기업}·{담당자}·{행사}는 기업마다 채운다
   - 보낸 뒤 다음 연락일은 «보냄»과 같이 +3일
══════════════════════════════════════════════════════════════ */
import { CONTACT_ATTEMPTS, EVENT_LIST, currentUser } from '../state.js';
import { saveRound, saveAttempt, saveRoundMember } from '../api/exh-save.js';
import { sendMail, eventMailFrom } from '../api/mail-send.js';
import { pendingMarkMsg } from '../shared/mail/pending-mark.js';
import { escapeHtml, escAttr, nowStamp } from '../utils.js';
import { trackAction } from '../core/audit-log.js';
import { varPattern, eventVarValues, senderVarValues, unknownVars } from '../shared/mail/mail-vars.js';
import { varChipsHtml } from '../shared/mail/var-chips.js';
import { libItems, libItem } from '../shared/mail/mail-templates.js';
import { looksHtml, cleanHtml, htmlToText } from '../shared/mail/html-body.js';
import { exhMailSteps, dropEmptyTitle } from './exh-mail.js';
import { memberState, renderRoundNav, pickedPersonId, isExhPending } from './contact-tab.js';
import { roundById, membersOf, attemptsOf, memberName, peopleOf, coOf, evLabel, mailOfPerson, repMails } from '../domain/rounds.js';

const NEXT_DAYS = 3;
const KO = /^(한국|대한민국|korea|republic of korea|south korea|kr)$/i;
let cm = null;   // { rid, withPend(전시 등록·확정 전도 넣나), pre(넘겨받은 줄), ids:Set, who, lang, tpl, sending }

const isEn = (m) => { const c = coOf(m.org_id)?.country; return !!c && !KO.test(String(c).trim()); };
const enOf = (m) => (cm.lang === 'en' ? true : cm.lang === 'ko' ? false : isEn(m));
/* ── 받는 곳 ──
   받는 곳 하나 = { id, name, nameEn, emails[], rep }. 담당자는 연락처 id, 대표 메일은 REP.

   1) 담당자 메일이 있으면 담당자에게 — 한 명(최근 연락한 사람 먼저) 또는 «모두»
   2) 메일 있는 담당자가 없으면 기업DB «대표 메일»로 — 담당자 이름을 몰라 {담당자}는
      기업명으로 채워지고(기업명도 없으면 «담당자»·영문 Sir/Madam), 기록에는 «대표 메일»로 남는다(contact_id 없음)
   3) 둘 다 없으면 못 보낸다
   대표 메일은 담당자가 있을 때 덧붙이지 않는다 — 같은 회사에 두 통이 간다. 꼭 같이 보내야 하면
   «이 기업에 메일»(한 기업) 창에서 대표 메일을 함께 체크한다.
   담당자 메일은 메일1이 없으면 메일2를 쓴다. */
export const REP = 'co';
/* 담당자 메일(mailOfPerson)·대표 메일(repMails) 판정은 domain/rounds.js — 컨택 엑셀과 같이 쓴다 */
export { repMails };
const personRcpt = (p) => ({ id: String(p.id), name: p.nameKo || p.nameEn || '', nameEn: p.nameEn || p.nameKo || '',
  title: p.titleKo || p.titleEn || '', titleEn: p.titleEn || p.titleKo || '', emails: [mailOfPerson(p)], rep: false });
const repRcpt = (m) => { const e = repMails(m); return e.length ? { id: REP, name: '', nameEn: '', emails: e, rep: true } : null; };
const mailable = (m) => peopleOf(m).filter(mailOfPerson).map(personRcpt);
/* 이 기업에 보낼 수 있는 곳 전부 — 한 기업 창의 체크 목록 */
const allRcpts = (m) => [...mailable(m), repRcpt(m)].filter(Boolean);
function peopleTo(m, who){
  // 한 기업만 보낼 때는 창에서 체크한 곳들(담당자·대표 메일)
  if(cm && cm.only === m.id) return allRcpts(m).filter(r => cm.toIds.has(r.id));
  const ppl = mailable(m);
  if(!ppl.length){ const r = repRcpt(m); return r ? [r] : []; }
  if(who === 'all') return ppl;
  // 카드에서 고른(저장된) 받을 사람 › 지난번 연락한 사람 › 이 행사·최근 행사에 온 사람 — pickedPersonId와 같은 순서
  const pid = String(pickedPersonId(m));
  return [ppl.find(p => p.id === pid) || ppl[0]];
}
const toOf = (rs) => [...new Set(rs.flatMap(r => r.emails))];
const rcptLabel = (rs) => rs.map(r => r.rep ? `대표 메일 ${r.emails.join(', ')}` : r.emails.join(', ')).join(', ');
const isTurn = (m) => ['todo', 'again'].includes(memberState(m));
/* 막는 줄 = 끝냄(closed_at)·목표 달성(goal_at). 메일 창에서 어떤 방법으로도 고르지도 보내지도 않고 서버(routes/mail.js)도 한 번 더 막는다.
   전시 참가 신청으로 «끝남»이 된 기업(memberState 'done'이지만 goal_exh)은 신청서·인보이스를 보내야 해서 막지 않는다 */
const isDone = (m) => !!(m.closed_at || m.goal_at);
/* 전시 등록·확정 전 — 기본으로 빼는 곳(끝난 줄은 어차피 막혀 여기서 세지 않는다). 한 기업 메일(cm.only)은 사람이 골라 연 것이라 그대로 */
const isHeld = (m) => !isDone(m) && isExhPending(m);
const PEND = '전시 등록·확정 전';
/* 이 창에서 고를 수 있는 줄 — 목록·단추·발송이 모두 이것만 본다 */
const pool = () => membersOf(cm.rid).filter(m => cm.withPend || !isHeld(m));
/* 넣기·빼기 — 전시 «협력사 N곳 뺌»과 같다: 넣으면 보낼 차례인 곳만 더 고르고(넘겨받은 줄이 있으면 그 안에서만), 빼면 체크도 지운다 */
export function rmPend(){
  if(!cm || cm.sending) return;
  cm.withPend = !cm.withPend;
  membersOf(cm.rid).filter(isHeld).forEach(m => {
    if(!cm.withPend) cm.ids.delete(m.id);
    else if((cm.pre ? cm.pre.has(m.id) : isTurn(m)) && peopleTo(m, cm.who).length) cm.ids.add(m.id);
  });
  render();
}
function pendBarHtml(){
  const n = membersOf(cm.rid).filter(isHeld).length;
  return n ? `<button type="button" class="btn bs" id="rm-pend" aria-pressed="${!!cm.withPend}" onclick="rmPend()" ${cm.sending ? 'disabled' : ''} style="margin-bottom:4px"
    title="전시 기업리스트에 이미 올린 곳이에요 — 신규 영업 메일이 가지 않게 기본으로 빼요">${PEND} ${n}곳 ${cm.withPend ? '포함 · <b>빼기</b>' : '제외 · <b>보기</b>'}</button>` : '';
}
const onlyDone = () => !!(cm && cm.only && membersOf(cm.rid).some(x => x.id === cm.only && isDone(x)));
function addDays(n){
  const d = new Date(); d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/* html이면 채우는 값도 HTML 글자로 바꾼다 — 기업명의 & < 가 태그로 읽히지 않게 */
function fill(t, m, person, en, html){
  const ev = EVENT_LIST.find(e => e.key === roundById(cm.rid)?.event_id) || {};
  // 받는 사람 이름이 없으면(대표 메일·이름 없는 연락처) {담당자}는 기업명만 나간다 — «담당자»/Sir/Madam은 기업명도 없을 때만
  const nm = person ? (en ? person.nameEn : person.name) : '';
  const co = coOf(m.org_id);
  const corp = en ? (co?.nameEn || memberName(m)) : memberName(m);
  const vars = {
    ...eventVarValues(ev.key, en),   // {행사일}·{장소}·{주최}… 행사 칸(mail-vars.js)
    ...senderVarValues(en),          // {보내는사람}·{보내는사람전화} — 내 계정(mail-vars.js)
    기업: corp,
    담당자: nm || corp || (en ? 'Sir/Madam' : '담당자'),
    직함: nm ? ((en ? person.titleEn : person.title) || '') : '',
    행사: (en ? (ev.name_en || ev.name) : ev.name) || evLabel(ev.key),
  };
  // 이름이 없어 {담당자}가 기업명으로 채워지면 «{기업} {담당자}님»이 «기업 기업님»이 된다 — 같은 값이면 한 번만
  const src = String(t || '').replace(/\{기업\}[ \t]+\{담당자\}/g, (x) => vars.기업 && vars.기업 === vars.담당자 ? '{담당자}' : x);
  return dropEmptyTitle(src, vars.직함).replace(varPattern('contact'), (_, k) => html ? escapeHtml(vars[k] ?? '') : (vars[k] ?? ''));
}
/* 본문 — 문구가 태그로 시작하면 HTML로 보낸다(docs/html-mail-guide.md). text는 HTML을 못 보는 프로그램용 */
function bodyOf(m, person, en){
  const t = cm.tpl[en ? 'body_en' : 'body_ko'];
  if(!looksHtml(t)) return { text: fill(t, m, person, en) };
  const src = fill(t, m, person, en, true);
  return { text: htmlToText(src),
    html: `<div style="font-family:'Malgun Gothic',Arial,sans-serif;font-size:14px;line-height:1.6;color:#222">${cleanHtml(src)}</div>` };
}

/* mid를 주면 그 기업 한 곳만 — 카드의 «✉ 이 기업에 메일». 받는 사람은 카드에서
   고른 사람이 먼저 체크돼 있고, 창에서 담당자를 더하거나 뺀다 */
export function openRoundMail(rid, mid, preIds){
  const r = roundById(rid);
  if(!r) return;
  cm = { rid, ids: new Set(), who: 'one', lang: 'auto', sending: false, withPend: false, pre: null, only: null, toIds: new Set(),
    open: { ko: false, en: false },
    tpl: { subject_ko: r.mail_subject_ko || '', body_ko: r.mail_body_ko || '', subject_en: r.mail_subject_en || '', body_en: r.mail_body_en || '' } };
  const m = mid && membersOf(rid).find(x => x.id === mid);
  if(m){
    cm.only = m.id;
    cm.ids = new Set(isDone(m) ? [] : [m.id]);
    const ppl = mailable(m);
    const pid = pickedPersonId(m);
    // 카드에서 고른 담당자 — 메일 있는 담당자가 없으면 대표 메일
    const first = ppl.find(p => p.id === String(pid)) || ppl[0] || repRcpt(m);
    cm.toIds = new Set(first && !isDone(m) ? [first.id] : []);
  } else if(Array.isArray(preIds) && preIds.length){
    // 오늘 할 컨택에서 «미연결 n번 이상» 곳을 넘겨받았다 — 그 곳만 골라 둔다
    cm.pre = new Set(preIds);
    cm.ids = new Set(preIds.filter(id => { const x = pool().find(y => y.id === id); return x && !isDone(x) && peopleTo(x, cm.who).length; }));
  } else pickTurn();
  render();
}
export function rmTo(id, on){ if(!cm || onlyDone()) return; on ? cm.toIds.add(String(id)) : cm.toIds.delete(String(id)); render(); }
const close = () => { document.getElementById('round-mail')?.remove(); cm = null; };
function pickTurn(){
  cm.ids = new Set(pool().filter(m => isTurn(m) && peopleTo(m, cm.who).length).map(m => m.id));
}

/* 오른쪽 미리보기 — 문구를 고치는 동안에도 이 칸만 다시 그린다(왼쪽 입력칸은 그대로) */
function pvHtml(){
  const r = roundById(cm.rid);
  const list = cm.only ? membersOf(cm.rid).filter(m => m.id === cm.only)
    : pool().sort((a, b) => isTurn(b) - isTurn(a) || memberName(a).localeCompare(memberName(b), 'ko'));
  const sample = list.filter(m => cm.ids.has(m.id))[0];
  const sp = sample && peopleTo(sample, cm.who)[0];
  const prev = sample ? { s: fill(cm.tpl[enOf(sample) ? 'subject_en' : 'subject_ko'], sample, sp, enOf(sample)),
    b: bodyOf(sample, sp, enOf(sample)) } : null;
  return prev ? `<div class="rm-pv"><div style="font-size:var(--fs-10);color:var(--i4);margin-bottom:4px">미리보기 — ${escapeHtml(memberName(sample))}</div><b>${escapeHtml(prev.s)}</b>${prev.b.html ? `<div class="rm-pvhtml" style="white-space:normal;background:#fff;padding:6px;margin-top:8px;overflow:hidden;border-radius:var(--rs)"><div style="font-size:var(--fs-10);color:var(--i4);margin-bottom:4px">HTML로 보냄</div><iframe class="rm-pvframe" title="HTML 메일 미리보기" style="display:block;border:0;background:#fff;transform-origin:0 0" srcdoc="${escapeHtml(`<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:#fff}</style>${prev.b.html}`)}"></iframe></div>` : `

${escapeHtml(prev.b.text)}`}</div>` : '';
}
/* HTML 메일은 iframe 안에 그린다 — 화면 안에 바로 넣으면 CRM의 표·칸 스타일이 덮어써 칸이 늘어나고 줄이 생긴다.
   본문 표 폭(보통 1000px)으로 그린 뒤 칸 너비에 맞춰 줄인다 */
function bindPvFrame(el){
  const fr = el.querySelector('.rm-pvframe');
  if (fr) fr.addEventListener('load', () => {
    const d = fr.contentDocument; if(!d) return;
    const box = fr.parentElement.clientWidth - 12;
    const fixed = Math.max(0, ...[...d.querySelectorAll('table[width], td[width]')].map(t => /%/.test(t.getAttribute('width')) ? 0 : parseInt(t.getAttribute('width'), 10) || 0));
    const w = Math.max(box, fixed), k = w > box ? box / w : 1;
    fr.style.width = w + 'px';
    const fit = () => {
      const h = d.documentElement.scrollHeight;
      fr.style.height = h + 'px';
      fr.style.transform = k < 1 ? `scale(${k})` : '';
      fr.style.marginBottom = k < 1 ? `${-h * (1 - k)}px` : '';
    };
    fit();
    d.querySelectorAll('img').forEach(im => { if(!im.complete) im.addEventListener('load', fit); });
  });
}
let pvTimer = null;
function refreshPv(){
  const box = document.querySelector('#round-mail .rm-right');
  if(!cm || !box) return;
  const top = box.firstElementChild?.scrollTop || 0;
  box.innerHTML = pvHtml();
  if(box.firstElementChild) box.firstElementChild.scrollTop = top;
  bindPvFrame(box);
}

function render(){
  if(!cm) return;
  const r = roundById(cm.rid);
  const list = cm.only ? membersOf(cm.rid).filter(m => m.id === cm.only)
    : pool().sort((a, b) => isTurn(b) - isTurn(a) || memberName(a).localeCompare(memberName(b), 'ko'));
  const picked = list.filter(m => cm.ids.has(m.id));
  const doneN = list.filter(isDone).length;   // 끝난 곳 — 고를 수 없다
  const opt = (v, cur, l) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`;
  const ST = { todo: '보낼 차례', again: '다시 보낼 차례', wait: '기다림', done: '끝남' };
  let el = document.getElementById('round-mail');
  if(!el){
    el = document.createElement('div');
    el.id = 'round-mail';
    el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px';
    document.body.appendChild(el);
  }
  el.innerHTML = `<div class="rm-win">
    <div class="rm-h">
      <div style="font-size:var(--fs-14);font-weight:700">메일 보내기 — ${cm.only && list[0] ? `${escapeHtml(memberName(list[0]))} <span style="font-weight:400;color:var(--i4)">· ${escapeHtml(r.name)}</span>` : escapeHtml(r.name)}</div>
      <span style="font-size:var(--fs-11);color:var(--i4)">${cm.only ? '이 기업에 한 통 — 컨택 기록에 «DM · 보냄»으로 남깁니다' : '기업마다 한 통씩 따로 보내고 그 기업 컨택 기록에 «DM · 보냄»으로 남깁니다'}</span>
      <button class="drcls" style="margin-left:auto" onclick="closeRoundMail()">✕</button>
    </div>
    <div class="rm-opts">
      <div><div class="mlbl">언어</div><select class="fi" onchange="rmSet('lang',this.value)">${opt('auto', cm.lang, '기업별 자동 (해외는 영문)')}${opt('ko', cm.lang, '모두 국문')}${opt('en', cm.lang, '모두 영문')}</select></div>
      ${cm.only ? '<div></div>' : `<div><div class="mlbl">받는 사람</div><select class="fi" onchange="rmSet('who',this.value)">${opt('one', cm.who, '한 명 (카드에서 고른 받을 사람)')}${opt('all', cm.who, '메일 있는 담당자 모두')}</select></div>`}
    </div>
    <div class="rm-main">
      <div class="rm-left">
      ${cm.only && list[0] ? `<div>
        ${onlyDone() ? `<div style="padding:6px 8px;margin-bottom:6px;border-radius:var(--r);background:var(--i8);font-size:var(--fs-11_5);color:var(--re)">${list[0].closed_at ? '끝낸 곳이라 보낼 수 없어요 — 차수 명단에서 «다시 열기»로 풀 수 있어요' : '목표를 달성한 곳이라 보낼 수 없어요'}</div>` : ''}
        <div class="mlbl" style="margin:0 0 4px">받는 사람 — 체크한 사람 모두가 한 통의 받는 사람이 돼요</div>
        <div style="border:1px solid var(--i6);border-radius:var(--r);max-height:30vh;overflow:auto">
          ${peopleOf(list[0]).map(p => { const mail = mailOfPerson(p), has = !!mail; return `<label style="display:flex;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--i8);font-size:var(--fs-11_5);opacity:${has ? 1 : .5}">
            <input type="checkbox" ${cm.toIds.has(String(p.id)) ? 'checked' : ''} ${has && !onlyDone() ? '' : 'disabled'} onchange="rmTo('${escAttr(String(p.id))}',this.checked)">
            <b>${escapeHtml(p.nameKo || p.nameEn || '')}</b><span style="color:var(--i4)">${escapeHtml([p.deptKo, p.titleKo].filter(Boolean).join(' '))}</span>
            <span style="color:var(--i3);margin-left:auto">${has ? escapeHtml(mail) : '메일 없음'}</span></label>`; }).join('')}
          ${(() => { const rp = repRcpt(list[0]); return rp ? `<label style="display:flex;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--i8);font-size:var(--fs-11_5)">
            <input type="checkbox" ${cm.toIds.has(REP) ? 'checked' : ''} ${onlyDone() ? 'disabled' : ''} onchange="rmTo('${REP}',this.checked)">
            <span class="pill p-gray" style="font-size:var(--fs-9_5)">대표 메일</span><span style="color:var(--i4)">기업DB</span>
            <span style="color:var(--i3);margin-left:auto">${escapeHtml(rp.emails.join(', '))}</span></label>`
            : `<div style="padding:6px 8px;font-size:var(--fs-11);color:var(--i4)">기업DB에 대표 메일이 없어요</div>`; })()}
        </div>
      </div>` : `<div>
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
          <div class="mlbl" style="margin:0">받는 곳 ${picked.length}/${list.length}</div>${doneN ? `<span class="pill p-gray" style="font-size:var(--fs-9_5)" title="끝낸 곳·목표 달성한 곳은 메일을 보내지 않아요">끝난 곳 ${doneN}곳은 제외됨</span>` : ''}
          <button class="btn" style="font-size:var(--fs-10);margin-left:auto" onclick="rmAll('turn')" title="걸 차례·다시 걸 차례인 곳만">보낼 차례만</button>
          <button class="btn" style="font-size:var(--fs-10)" onclick="rmAll('miss')" title="부재중·번호 오류·반송이 차수에 정한 횟수 이상 이어진 곳 — 전화로 안 닿는 곳">미연결만</button>
          <button class="btn" style="font-size:var(--fs-10)" onclick="rmAll(true)">전체</button>
          <button class="btn" style="font-size:var(--fs-10)" onclick="rmAll(false)">해제</button>
        </div>
        ${pendBarHtml()}
        <div style="border:1px solid var(--i6);border-radius:var(--r);max-height:30vh;overflow:auto">
          ${list.map(m => { const ps = peopleTo(m, cm.who); const st = memberState(m); return `<label style="display:flex;gap:6px;align-items:center;padding:5px 8px;border-bottom:1px solid var(--i8);font-size:var(--fs-11_5);opacity:${ps.length && !isDone(m) ? 1 : .5}">
            <input type="checkbox" ${cm.ids.has(m.id) ? 'checked' : ''} ${ps.length && !isDone(m) ? '' : 'disabled'} onchange="rmPick('${escAttr(m.id)}',this.checked)">
            <b style="flex:0 0 auto">${escapeHtml(memberName(m))}</b>
            <span class="pill p-gray" style="font-size:var(--fs-9_5)">${enOf(m) ? 'EN' : 'KO'}</span>
            <span class="pill ${isTurn(m) ? 'p-blue' : 'p-gray'}" style="font-size:var(--fs-9_5)">${ST[st]}</span>
            ${cm.withPend && isHeld(m) ? `<span class="pill p-amber" style="font-size:var(--fs-9_5)">${PEND}</span>` : ''}
            ${ps[0]?.rep ? '<span class="pill p-gray" style="font-size:var(--fs-9_5)" title="메일 있는 담당자가 없어 기업DB 대표 메일로 보내요">대표 메일</span>' : ''}
            <span style="color:var(--i4);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${isDone(m) ? (m.closed_at ? '끝낸 곳 — 보내지 않아요' : '목표 달성한 곳 — 보내지 않아요') : ps.length ? escapeHtml(toOf(ps).join(', ')) : '메일 없음 — 담당자·대표 메일 모두 없어요'}</span>
          </label>`; }).join('') || `<div style="padding:12px;font-size:var(--fs-11_5);color:var(--i4)">${membersOf(cm.rid).length ? `${PEND}인 곳만 있어요` : '명단이 비어 있어요'}</div>`}
        </div>
      </div>`}
      <div>
        ${(() => { const mine = libItems('contact', r.event_id), mineNames = new Set(mine.map(it => it.name));
          // 전시(part=exh) 양식도 같은 보관함 — 같은 이름은 컨택 양식 우선. 부스·청구액 같은 전시 칸은 불러올 때 알린다(rmLib)
          const libs = [...mine, ...libItems('exh', r.event_id).filter(it => !mineNames.has(it.name))];
          // 같은 행사의 전시 메일 단계(설정 › 전시 메일 단계)도 불러올 수 있게
          const steps = r.event_id ? exhMailSteps(r.event_id).filter(s => (s.subject_ko || s.body_ko || s.subject_en || s.body_en)) : [];
          return `<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
          <select class="fi" style="font-size:var(--fs-11_5);flex:1" onchange="rmLib(this.value);this.value=''">
            <option value="">📚 양식 불러오기${libs.length || steps.length ? '' : ' — 아직 없어요'}</option>
            ${libs.length ? `<optgroup label="양식 보관함">${libs.map(it => `<option value="${escapeHtml(it.id)}">${escapeHtml(it.name)}${it.scope === 'all' ? ' · 공통' : ''}</option>`).join('')}</optgroup>` : ''}
            ${steps.length ? `<optgroup label="전시 메일 단계 — 이 행사">${steps.map(st => `<option value="exh:${escapeHtml(st.key)}">${escapeHtml(st.label || st.key)}</option>`).join('')}</optgroup>` : ''}</select>
          <button class="btn" style="font-size:var(--fs-10_5)" title="컨택 메일 양식을 더하고 고칩니다 — 이 행사만 또는 모든 행사 공통"
            onclick="openMailTemplates('contact','${escAttr(r.event_id || '')}')">양식 보관함</button></div>`; })()}
        <details${cm.lang !== 'en' ? ' open' : ''}><summary style="cursor:pointer;font-size:var(--fs-11_5);font-weight:700;margin-bottom:4px">국문 문구</summary>
          <input class="fi" style="font-size:var(--fs-11_5);margin-bottom:4px" placeholder="[{행사}] 비즈니스 상담회 주선신청 안내" value="${escapeHtml(cm.tpl.subject_ko)}" oninput="rmTpl('subject_ko',this.value)">
          ${tplBar('ko')}<textarea class="fi rm-ta${cm.open.ko ? ' rm-ta-open' : ''}" data-k="ko" onfocus="rmEdit('ko',true)" placeholder="{기업} {담당자}님, 안녕하세요." oninput="rmTpl('body_ko',this.value)">${escapeHtml(cm.tpl.body_ko)}</textarea></details>
        <details${cm.lang === 'en' ? ' open' : ''} style="margin-top:6px"><summary style="cursor:pointer;font-size:var(--fs-11_5);font-weight:700;margin-bottom:4px">영문 문구</summary>
          <input class="fi" style="font-size:var(--fs-11_5);margin-bottom:4px" value="${escapeHtml(cm.tpl.subject_en)}" oninput="rmTpl('subject_en',this.value)">
          ${tplBar('en')}<textarea class="fi rm-ta${cm.open.en ? ' rm-ta-open' : ''}" data-k="en" onfocus="rmEdit('en',true)" placeholder="Dear {담당자}," oninput="rmTpl('body_en',this.value)">${escapeHtml(cm.tpl.body_en)}</textarea></details>
        ${varChipsHtml('contact', { ev: r.event_id })}
        <div style="font-size:var(--fs-10_5);color:var(--i4);margin-top:4px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span>칸은 기업마다 채워집니다. 본문을 &lt;table&gt; 같은 태그로 시작하면 HTML로 보내요(<a href="https://github.com/bloomaihub-1917/Bloomcrm/blob/master/docs/html-mail-guide.md" target="_blank" rel="noopener" style="color:var(--a)">작성 가이드</a>).</span>
          <a href="javascript:void(0)" onclick="saveRoundMailTpl()" style="color:var(--a)">이 문구를 차수 양식으로 저장</a>
          <span id="rm-saved" style="color:var(--g)"></span></div>
      </div>
      </div>
      <div class="rm-right">
        ${pvHtml()}
      </div>
    </div>
    <div class="rm-f">
      <button class="btn bp" onclick="sendRoundMail()" ${picked.length && !cm.sending ? '' : 'disabled'}>${cm.only ? '보내기' : `${picked.length}곳에 보내기`}</button>
      <span id="rm-msg" style="font-size:var(--fs-11);color:var(--i4)"></span>
    </div>
  </div>`;
  bindPvFrame(el);
}

export function rmSet(k, v){
  if(!cm || cm.sending) return;
  cm[k] = v;
  if(k === 'who') membersOf(cm.rid).forEach(m => { if(!peopleTo(m, v).length) cm.ids.delete(m.id); });
  render();
}
export function rmPick(id, on){ if(!cm) return; if(on && membersOf(cm.rid).some(x => x.id === id && isDone(x))) return; on ? cm.ids.add(id) : cm.ids.delete(id); render(); }
export function rmAll(on){
  if(!cm) return;
  if(on === 'turn') pickTurn();
  else if(on === 'miss'){
    const r = roundById(cm.rid);
    const lim = +r?.noanswer_limit || 4;
    const streak = (m) => { let n = 0; for(const a of attemptsOf(m.id)){ if(['noanswer', 'wrongnum', 'bounce'].includes(a.reaction)) n++; else break; } return n; };
    cm.ids = new Set(pool().filter(m => memberState(m) !== 'done' && streak(m) >= lim && peopleTo(m, cm.who).length).map(m => m.id));
  }
  else cm.ids = new Set(on ? pool().filter(m => !isDone(m) && peopleTo(m, cm.who).length).map(m => m.id) : []);
  render();
}
// 문구는 다시 그리지 않고 담아만 둔다 — 그리면 입력 중인 칸이 초기화된다
export function rmTpl(k, v){
  if(!cm) return;
  cm.tpl[k] = v;
  const lg = k.slice(-2);
  const c = document.querySelector(`#round-mail .rm-cnt[data-k="${lg}"]`);
  if(c && k.startsWith('body')) c.textContent = cntText(v);
  clearTimeout(pvTimer);
  pvTimer = setTimeout(refreshPv, 250);   // 고치는 동안 오른쪽 미리보기만 따라간다
}
/* 긴 문구(뉴스레터)는 평소 앞 3줄만 보이게 접어 두고, 칸을 누르거나 «펼쳐서 고치기»를 누르면 커진다.
   칸은 접어도 화면에 그대로 있어 칸 넣기·알림·발송 본문은 그대로다 */
const cntText = (v) => `${looksHtml(v) ? 'HTML 뉴스레터 · ' : ''}${String(v || '').length.toLocaleString()}자 — 확인은 오른쪽 미리보기`;
const tplBar = (lg) => `<div class="rm-tplbar"><span class="rm-cnt" data-k="${lg}">${cntText(cm.tpl['body_' + lg])}</span>
  <button type="button" class="btn bs" data-k="${lg}" onclick="rmEdit('${lg}')">${cm.open[lg] ? '▴ 접기' : '✎ 펼쳐서 고치기'}</button></div>`;
export function rmEdit(lg, on){
  if(!cm) return;
  const open = on === undefined ? !cm.open[lg] : !!on;
  cm.open[lg] = open;
  const ta = document.querySelector(`#round-mail .rm-ta[data-k="${lg}"]`);
  const b = document.querySelector(`#round-mail .rm-tplbar .btn[data-k="${lg}"]`);
  if(b) b.textContent = open ? '▴ 접기' : '✎ 펼쳐서 고치기';
  if(!ta) return;
  ta.classList.toggle('rm-ta-open', open);
  if(open && on === undefined) ta.focus();
  if(!open){ ta.scrollTop = 0; ta.blur(); }
}

/* 양식 보관함에서 불러오기 — 이번 창의 문구만 바꾼다. 차수 양식으로 남기려면 «차수 양식으로 저장» */
export function rmLib(id){
  const ev = cm && roundById(cm.rid)?.event_id;
  const it = cm && id && (id.startsWith('exh:')
    ? (() => { const st = exhMailSteps(ev).find(s => s.key === id.slice(4)); return st && { ...st, name: st.label || st.key }; })()
    : libItem(id));
  if(!it) return;
  const has = Object.values(cm.tpl).some(v => String(v || '').trim());
  if(has && !confirm(`지금 문구를 «${it.name}» 양식으로 바꿀까요?`)) return;
  cm.tpl = { subject_ko: it.subject_ko || '', body_ko: it.body_ko || '', subject_en: it.subject_en || '', body_en: it.body_en || '' };
  render();
  // 전시 단계의 {부스}·{보내는사람} 같은 칸은 컨택에서 못 채운다 — 글자 그대로 나가니 알린다
  const unk = unknownVars(Object.values(cm.tpl).join('\n'), 'contact');
  if(unk.length) alert(`컨택 메일에서 채우지 못하는 칸이 있어요: ${unk.join(' ')}\n\n그대로 두면 글자 그대로 나가요. 문구에서 고쳐 주세요.`);
}
/* 양식 보관함을 고치면(mail-templates.js refreshAll) 불러오기 목록을 다시 그린다 — 문구는 cm.tpl에 담겨 있어 그대로 */
export function refreshRoundMail(){ if(cm && document.getElementById('round-mail')) render(); }

export async function saveRoundMailTpl(){
  const r = cm && roundById(cm.rid);
  if(!r) return;
  const data = { mail_subject_ko: cm.tpl.subject_ko, mail_body_ko: cm.tpl.body_ko, mail_subject_en: cm.tpl.subject_en, mail_body_en: cm.tpl.body_en };
  const before = Object.fromEntries(Object.keys(data).map(k => [k, r[k] || '']));
  Object.assign(r, data);
  const res = await saveRound({ id: r.id, ...data });
  if(!res.ok){ Object.assign(r, before); return; }
  const s = document.getElementById('rm-saved'); if(s) s.textContent = '저장했어요';
  trackAction('edit', '컨택 DM 양식', r.name, `차수 «${escapeHtml(r.name)}»의 메일 양식을 고침`);
}

export async function sendRoundMail(){
  if(!cm || cm.sending) return;
  const r = roundById(cm.rid);
  const msg = (t, ok) => { const m = document.getElementById('rm-msg'); if(m){ m.style.color = ok ? 'var(--g)' : 'var(--re)'; m.textContent = t; } };
  const list = (cm.only ? membersOf(cm.rid) : pool()).filter(m => cm.ids.has(m.id) && !isDone(m));   // 끝난 줄은 어떤 경로로 들어와도 뺀다
  if(!list.length){ msg(onlyDone() ? '끝난 곳이라 보낼 수 없어요.' : '받을 곳을 골라주세요.'); return; }
  const needEn = list.some(m => enOf(m)), needKo = list.some(m => !enOf(m));
  // 양식 초안의 «[확인 필요]»가 남았으면 보내지 않는다 — 실제로 나가는 언어 문구만 본다(확인창이 아니라 막기)
  const pend = pendingMarkMsg([...(needKo ? [['국문 제목', cm.tpl.subject_ko], ['국문 본문', cm.tpl.body_ko]] : []), ...(needEn ? [['영문 제목', cm.tpl.subject_en], ['영문 본문', cm.tpl.body_en]] : [])]);
  if(pend){ msg(pend); return; }
  if((needKo && !cm.tpl.subject_ko.trim() && !cm.tpl.body_ko.trim()) || (needEn && !cm.tpl.subject_en.trim() && !cm.tpl.body_en.trim())){
    msg(`${needKo && needEn ? '국문·영문' : needEn ? '영문' : '국문'} 문구를 채워주세요.`); return;
  }
  const from = await eventMailFrom(r.event_id);
  if(!from.ok){ msg(from.text); return; }
  if(cm.only){
    const rs = peopleTo(list[0]);
    const to = toOf(rs);
    if(!to.length){ msg('받는 사람을 체크해 주세요.'); return; }
    if(!confirm(`«${memberName(list[0])}»에 «${r.name}» 메일을 보낼까요?

받는 사람: ${rcptLabel(rs)}
발신 ${from.text}`)) return;
  }
  const notTurn = list.filter(m => !isTurn(m)).length;
  const heldN = list.filter(isHeld).length;
  const viaRep = cm.only ? 0 : list.filter(m => peopleTo(m, cm.who)[0]?.rep).length;
  // 밖으로 나가는 일 — 한 번 묻는다
  if(!cm.only && !confirm(`${list.length}곳에 «${r.name}» 메일을 보낼까요?${notTurn ? `\n\n이 중 ${notTurn}곳은 보낼 차례가 아니에요(기다림·끝남).` : ''}${heldN ? `\n\n이 중 ${heldN}곳은 ${PEND}이에요(이미 등록한 곳).` : ''}\n\n발신 ${from.text}\n받는 사람: ${cm.who === 'all' ? '메일 있는 담당자 모두' : '한 명'}${viaRep ? `\n이 중 ${viaRep}곳은 메일 있는 담당자가 없어 기업 대표 메일로 갑니다.` : ''}\n기업마다 한 통씩 따로 나갑니다.`)) return;

  cm.sending = true;
  render();
  let ok = 0;
  const fails = [];
  const next = addDays(NEXT_DAYS);
  for(const [i, m] of list.entries()){
    msg(`보내는 중… ${i + 1}/${list.length} ${memberName(m)}`, true);
    const ppl = peopleTo(m, cm.who);
    const p = ppl.find(x => !x.rep) || ppl[0];   // {담당자}는 사람 이름 먼저
    const en = enOf(m);
    const subject = fill(cm.tpl[en ? 'subject_en' : 'subject_ko'], m, p, en);
    const { text, html } = bodyOf(m, p, en);
    const to = toOf(ppl);
    if(!to.length){ fails.push(`${memberName(m)}: 받는 메일 없음`); continue; }
    // 대표 메일만 받는 곳은 사람이 아니다 — 기록에 «대표 메일»로 남기고 contact_id는 비운다
    const person = ppl.find(x => !x.rep);
    const contact_name = person ? person.name : '대표 메일';
    const res = await sendMail({ to, subject, text, html, round_member_id: m.id, event_id: r.event_id,
      contact_id: person ? person.id : '', contact_name, category: r.name, kind: 'contact-dm' });
    if(!res.ok){ fails.push(`${memberName(m)}: ${res.error || '실패'}`); continue; }
    ok++;
    const a = { id: res.logId || `CA-${Date.now()}_${i}`, round_id: r.id, member_id: m.id, org_id: m.org_id,
      contact_id: person ? person.id : '', contact_name, phone: to.join(', '), channel: 'DM', at: nowStamp(),
      by_email: currentUser?.email || '', by_name: currentUser?.name || '', reaction: 'sent', note: subject };
    CONTACT_ATTEMPTS.push(a);
    // 서버가 기록을 못 남겼으면(예전 서버) 여기서 남긴다 — 메일은 이미 나갔다
    if(!res.logged) await saveAttempt(a);
    if(!m.closed_at && !m.goal_at){ m.next_at = next; await saveRoundMember({ id: m.id, next_at: next }); }
  }
  trackAction('add', '컨택 DM 보냄', r.name, `«${escapeHtml(r.name)}» ${ok}곳 보냄${fails.length ? ` · 실패 ${fails.length}곳` : ''}`);
  cm.sending = false;
  if(!cm.only) pickTurn();   // 보낸 곳은 «기다림»으로 넘어가 빠진다
  render();
  msg(`${ok}곳에 보냈어요${fails.length ? ` — 실패 ${fails.length}곳: ${fails.slice(0, 5).join(' / ')}${fails.length > 5 ? ' …' : ''}` : ''}`, !fails.length);
  window.renderCrm?.(); renderRoundNav();
}

Object.assign(window, { openRoundMail, rmLib, refreshRoundMail, rmTo, closeRoundMail: close, rmSet, rmPick, rmPend, rmAll, rmTpl, rmEdit, saveRoundMailTpl, sendRoundMail });
