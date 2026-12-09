/* ══════════════════════════════════════════════════════════════
   domain/rounds.js — 컨택 차수 조회 — 차수·명단·기록 찾기, 명단 줄의 기업과 담당자
   (modules/contact-tab.js에서 옮겼다 — 탭 화면 파일에 기대지 않게)
═══════════════════════════════════════════════════════════════ */

import { CONTACT_ROUNDS, ROUND_MEMBERS, CONTACT_ATTEMPTS, EVENT_LIST, CO_DB, COMPANY_SECTORS, contacts, participations, hasLeft, isWalkInOnly } from '../state.js';
import { td } from '../utils.js';

/* ══════════════════════════════════════════
   조회
══════════════════════════════════════════ */
export const roundById = (id) => CONTACT_ROUNDS.find(r => r.id === id) || null;
export const membersOf = (rid) => ROUND_MEMBERS.filter(m => m.round_id === rid);
/* 연락 기록을 최근 것부터 — at은 분까지라 같은 분에 여럿 누르면 순서가 뒤섞여 «마지막 기록»이 틀렸다(12-02 리뷰).
   같은 at이면 화면에서 만든 id(genId, CA-<ms>_)의 시각, 그것도 없으면 목록에 나중에 들어온 것을 최근으로 본다
   (뒤집은 뒤 안정 정렬) */
const idMs = (a) => +(/^CA-(\d{13})_/.exec(String(a.id || ''))?.[1] || 0);
export const newestFirst = (list) => list.slice().reverse()
  .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')) || idMs(b) - idMs(a));
export const attemptsOf = (mid) => newestFirst(CONTACT_ATTEMPTS.filter(a => a.member_id === mid));
export const evOf = (key) => EVENT_LIST.find(e => e.key === key) || null;
export const evLabel = (key) => { const e = evOf(key); return e ? (e.short || e.name || e.key) : (key || '행사 없음'); };
export const today = () => td();
export function addDays(n){
  const d = new Date(); d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const genId = (prefix, i = 0) => `${prefix}${Date.now()}_${i}`;

/* 기업 목록 — 기업DB(CO_DB)가 정본이다. 비어 있으면(시험 모드) 연락처의 소속으로 묶는다. */
let fbCache = null, fbSig = '';
export function coList(){
  if(CO_DB.length) return CO_DB;
  // 카드마다 부르므로 연락처·참가 기록이 그대로면 다시 묶지 않는다
  const sig = `${contacts.length}|${participations.length}`;
  if(fbCache && fbSig === sig) return fbCache;
  const map = new Map();
  contacts.forEach(c => {
    const nm = String(c.orgKo || c.orgEn || '').trim();
    if(!nm) return;
    const key = 'name:' + nm;
    if(!map.has(key)) map.set(key, { key, nameKo: c.orgKo || '', nameEn: c.orgEn || '', contacts: [], events: [], country: c.country || '' });
    map.get(key).contacts.push(c);
  });
  // 행사 이력도 같은 모양(events[].key·roles)으로 — 명단 채우기가 이걸 본다
  const byCid = new Map(); map.forEach(co => co.contacts.forEach(c => byCid.set(c.id, co)));
  participations.forEach(p => {
    const co = byCid.get(p.contactId);
    if(!co) return;
    let e = co.events.find(x => x.key === p.eventId);
    if(!e) co.events.push(e = { key: p.eventId, roles: [] });
    if(p.role && !e.roles.includes(p.role)) e.roles.push(p.role);
  });
  fbSig = sig;
  return (fbCache = [...map.values()]);
}
export const coOf = (orgId) => coList().find(c => c.key === orgId) || null;
export const coName = (co) => (co ? (co.nameKo || co.nameEn || '') : '');
export const memberName = (m) => coName(coOf(m.org_id)) || m.org_name || '(이름 없음)';
/* 기업에 딸린 담당자 — 원본 연락처로 돌려준다.
   기업DB(CO_DB)의 contacts는 화면용으로 줄인 사본이라(name·email·phone, 휴대폰·부서·
   두 번째 메일 없음) 그대로 쓰면 메일이 있는 사람도 «메일 없음»으로 보였다. */
let cById = null, cByIdN = -1;
export function contactOf(id){
  if(!cById || cByIdN !== contacts.length){ cById = new Map(contacts.map(c => [String(c.id), c])); cByIdN = contacts.length; }
  return cById.get(String(id)) || null;
}
export function fullContacts(co){
  return (co ? co.contacts : []).map(p => contactOf(p.id) || p);
}
/* 사람마다 온 행사 — [{ key, label, date, roles }] 최근 행사부터.
   한 기업이라도 행사마다 온 사람이 달라서, 누구에게 연락할지 고를 때 본다(11-27) */
let pevSig = '', pevMap = null;
export function eventsOfPerson(cid){
  const sig = `${participations.length}|${EVENT_LIST.length}`;
  if(pevSig !== sig){
    pevMap = new Map();
    participations.forEach(p => {
      const k = String(p.contactId);
      if(!pevMap.has(k)) pevMap.set(k, []);
      const list = pevMap.get(k);
      let e = list.find(x => x.key === p.eventId);
      if(!e){ const ev = evOf(p.eventId); list.push(e = { key: p.eventId, label: evLabel(p.eventId), date: String(ev?.date || ''), roles: [] }); }
      if(p.role && !e.roles.includes(p.role)) e.roles.push(p.role);
    });
    pevMap.forEach(list => list.sort((a, b) => b.date.localeCompare(a.date)));
    pevSig = sig;
  }
  return pevMap.get(String(cid)) || [];
}
/* 담당자 순서 — 이 차수 행사에 왔던 사람 › 최근 행사에 온 사람 › 행사 이력 없는 사람, 같으면 번호 있는 사람 먼저 */
export function peopleOf(m){
  /* 현장 등록·연락처 없음(state.js isWalkInOnly)은 걸 곳이 없다 — 컨택 담당자에서 뺀다 */
  const evKey = roundById(m.round_id)?.event_id || '';
  const rank = (c) => { const evs = eventsOfPerson(c.id); return [evs.some(e => e.key === evKey) ? 1 : 0, evs[0]?.date || '']; };
  return fullContacts(coOf(m.org_id)).filter(c => !hasLeft(c) && !isWalkInOnly(c))
    .map(c => ({ c, k: rank(c) }))
    .sort((a, b) => b.k[0] - a.k[0] || b.k[1].localeCompare(a.k[1])
      || (!!(b.c.phone1 || b.c.phone2) - !!(a.c.phone1 || a.c.phone2)))
    .map(x => x.c);
}

/* ── 메일 주소 — 담당자 메일·기업DB «대표 메일» (modules/contact-mail.js에서 옮겼다 — 컨택 엑셀도 같은 판정을 쓴다) ── */
export const isMail = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
/* 담당자 메일은 메일1이 없으면 메일2 */
export const mailOfPerson = (p) => [p.email1, p.email2].map(e => String(e || '').trim()).find(isMail) || '';
/* 기업DB «대표 메일» — 쉼표·세미콜론으로 여러 개 적힌 곳도 있다 */
export const repMails = (m) => [...new Set(String(coOf(m.org_id)?.email || '').split(/[,;\s]+/).map(e => e.trim()).filter(isMail))];

/* ══════════════════════════════════════════
   차수 분류 — 차수가 기업DB 어느 섹터를 맡나(카드 «분류 바꾸기»)
   - sector 칸이 있으면 그 값, 없으면 이름 «[바이어] - X»의 X를 섹터 목록에서 찾는다
   - 목록형 차수(코엑스·킨텍스 등록업체·전시 주최자·자문위원 …)는 분류 없음(null)
   섹터 이름은 가운데 점·띄어쓰기·대소문자를 무시하고 견준다 — 차수는 «협단체», 섹터 정본은 «협∙단체».
   서버 짝: backend-node/lib/round-category.js — 한쪽을 바꾸면 다른 쪽도 바꾼다.
══════════════════════════════════════════ */
const BUYER_RE = /^\s*\[바이어\]\s*-\s*(.+?)\s*$/;
export const catKey = (s) => String(s || '').replace(/[\s∙·•ㆍ・]/g, '').toLowerCase();
const sectorList = () => COMPANY_SECTORS.filter(s => s && s.name);
/* 섹터 정본 표기 — 목록에 없으면 null */
export function canonicalSector(name){
  const k = catKey(name);
  return k ? (sectorList().find(s => catKey(s.name) === k)?.name || null) : null;
}
export const isBuyerRound = (r) => BUYER_RE.test(String(r?.name || ''));
export function roundCategory(r){
  if(!r) return null;
  const sec = String(r.sector || '').trim();
  if(sec) return canonicalSector(sec) || sec;
  const m = BUYER_RE.exec(String(r.name || ''));
  return m ? canonicalSector(m[1]) : null;
}
const isOpen = (r) => !['끝남', 'closed'].includes(String(r?.status || ''));
/* 그 행사에서 이 분류를 맡은 열린 차수 — 둘 이상이면(예: «대행사»와 «[바이어] - 대행사») 같은 쪽(바이어/셀러) 차수,
   그다음 sector 칸이 채워진 차수, 그다음 명단이 많은 차수 */
export function roundForSector(eventId, sector, { buyer = null } = {}){
  const k = catKey(sector);
  if(!k) return null;
  const list = CONTACT_ROUNDS.filter(r => r.event_id === eventId && isOpen(r) && catKey(roundCategory(r)) === k);
  if(list.length < 2) return list[0] || null;
  const score = (r) => [buyer == null ? 0 : +(isBuyerRound(r) === buyer), +!!String(r.sector || '').trim(), membersOf(r.id).length];
  return list.slice().sort((a, b) => { const x = score(a), y = score(b); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; })[0];
}
/* 기업 섹터에서 «지금 차수 분류(from)»만 새 분류(to)로 갈아끼운다 — 다른 섹터는 그대로.
   from이 기업 섹터에 없으면 to만 덧붙인다(서버 replaceSector와 같은 규칙) */
export function replaceSector(list, from, to){
  const out = (list || []).slice();
  const fk = catKey(from), tk = catKey(to);
  if(!tk) return out;
  const at = fk ? out.findIndex(s => catKey(s) === fk) : -1;
  if(at >= 0 && fk !== tk) out[at] = to;
  else if(!out.some(s => catKey(s) === tk)) out.push(to);
  const seen = new Set();
  return out.filter(s => { const kk = catKey(s); if(seen.has(kk)) return false; seen.add(kk); return true; });
}
/* 분류 바꾸기 목록 — { rounds: 이 행사의 분류 차수(같은 쪽 먼저, 섹터 순서), loose: 같은 분야인데 차수 없는 섹터 }
   rounds 줄: { r, cat, group, n, here(지금 차수), dup(그 차수에 이미 같은 기업 줄) } */
export function reclassifyChoices(m){
  const cur = roundById(m.round_id);
  if(!cur) return { rounds: [], loose: [] };
  const buyer = isBuyerRound(cur);
  const secOf = (name) => sectorList().find(s => catKey(s.name) === catKey(name)) || null;
  const order = (name) => { const i = sectorList().findIndex(s => catKey(s.name) === catKey(name)); return i < 0 ? 1e9 : i; };
  const rounds = CONTACT_ROUNDS.filter(r => r.event_id === cur.event_id && isOpen(r) && roundCategory(r))
    .map(r => { const cat = roundCategory(r); return { r, cat, side: isBuyerRound(r), group: secOf(cat)?.group || '',
      n: membersOf(r.id).length, here: r.id === cur.id,
      dup: r.id !== cur.id && membersOf(r.id).some(x => String(x.org_id) === String(m.org_id)) }; })
    .sort((a, b) => (b.side === buyer) - (a.side === buyer) || order(a.cat) - order(b.cat));
  /* 차수 없는 섹터 — 지금 분류와 같은 분야(domain)만. 분류가 없으면(갈래 안 나눈 바이어 차수) 다른 차수 분류의 분야 */
  const has = new Set(rounds.map(x => catKey(x.cat)));
  const domOf = (name) => String(secOf(name)?.domain || '').split('|').filter(Boolean);
  const doms = new Set((roundCategory(cur) ? [roundCategory(cur)] : rounds.filter(x => x.side === buyer).map(x => x.cat)).flatMap(domOf));
  const loose = sectorList().filter(s => !s.parent && !has.has(catKey(s.name)) && domOf(s.name).some(d => doms.has(d))).map(s => s.name);
  return { rounds, loose };
}
