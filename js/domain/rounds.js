/* ══════════════════════════════════════════════════════════════
   domain/rounds.js — 컨택 차수 조회 — 차수·명단·기록 찾기, 명단 줄의 기업과 담당자
   (modules/contact-tab.js에서 옮겼다 — 탭 화면 파일에 기대지 않게)
═══════════════════════════════════════════════════════════════ */

import { CONTACT_ROUNDS, ROUND_MEMBERS, CONTACT_ATTEMPTS, EVENT_LIST, CO_DB, COMPANY_SECTORS, contacts, participations, hasLeft, isWalkInOnly, STAFF_EXT } from '../state.js';
import { td } from '../utils.js';
import { repLabel } from './sales-reps.js';
import * as CS from './contact-stats.js';

/* ══════════════════════════════════════════
   조회
══════════════════════════════════════════ */
export const roundById = (id) => CONTACT_ROUNDS.find(r => r.id === id) || null;
export const membersOf = (rid) => ROUND_MEMBERS.filter(m => m.round_id === rid);
/* 차수에 든 기업 수 — 같은 기업(org_id)이 여러 줄이어도 1곳, 차수를 여럿 주면 두 차수에 함께 든 기업도 1곳.
   끝냄·«명단에서 뺌»(closed_at으로 닫고 줄은 남김)·연락 안 함 줄도 센다 — 현황표 gridData가 기업마다 한 줄로 묶어
   roundStats.members(명단)·«행사 전체» 줄 수로 세는 것, 차수 머리 «전체» 칩이 닫힌 줄까지 세는 것과 같은 기준.
   컨택 사이드바 차수·«행사 전체 컨택» 숫자와 행사 전체 컨택 머리 «기업 N곳»이 이 하나를 쓴다(오너 12-14 «컨택 수가 아닌 기업 수로») */
export const orgCountOf = (rids) => {
  const s = new Set(rids);
  return new Set(ROUND_MEMBERS.filter(m => s.has(m.round_id)).map(m => m.org_id)).size;
};
/* 연락 기록을 최근 것부터 — at은 분까지라 같은 분에 여럿 누르면 순서가 뒤섞여 «마지막 기록»이 틀렸다(12-02 리뷰).
   같은 at이면 화면에서 만든 id(genId, CA-<ms>_)의 시각, 그것도 없으면 목록에 나중에 들어온 것을 최근으로 본다
   (뒤집은 뒤 안정 정렬) */
const idMs = (a) => +(/^CA-(\d{13})_/.exec(String(a.id || ''))?.[1] || 0);
export const newestFirst = (list) => list.slice().reverse()
  .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')) || idMs(b) - idMs(a));
export const attemptsOf = (mid) => newestFirst(CONTACT_ATTEMPTS.filter(a => a.member_id === mid));

/* ── 2차 TM — 1차에 건 명단 줄을 새 담당에게 다시 나눴다(12-14, round_members.tags «2차 TM»).
   이 줄의 카드 색·결과 배지·처음/다시 걸 곳·결과 칩은 2차 시작 뒤 기록만으로 정한다 —
   새 담당이 처음 거는 것처럼 묻게(오너 12-14 «1차 TM 때 한 내용을 안 보이게»).
   2차 시작 = 그 줄에 «2차 TM»이 붙은 시각인데 줄마다 남아 있지 않다(tags에는 시각이 없다) → 붙인 날 2026-12-14.
   그날 붙이기 전 통화 기록은 0건이었다(운영 적용 보고 12-14). 1차 기록은 지우지 않는다 —
   카드에서 «1차 기록 N건»으로 접어 두고, 담당 몫 숫자(담당자 비교 요약·현황표·보고·엑셀)도 2차 기록만 센다
   (12-14 오너 «진행해» — 정본 domain/contact-stats.js, 1차는 «1차 참고»로 따로). ── */
export const TM2 = '2차 TM';
export const TM2_START = '2026-12-14';   // 다른 차수에 2차 TM을 붙일 때는 줄마다 붙인 시각이 필요
export const isTm2 = (m) => String(m?.tags || '').split(',').map(s => s.trim()).includes(TM2);
/* 기록을 2차(cur)와 1차(prev)로 나눈다 — 둘 다 최근 것부터. «2차 TM»이 아닌 줄은 모두 cur(예전 그대로) */
export function phaseAttempts(m, atts = attemptsOf(m.id)){
  if(!isTm2(m)) return { cur: atts, prev: [] };
  const cur = [], prev = [];
  atts.forEach(a => (String(a.at || '') >= TM2_START ? cur : prev).push(a));
  return { cur, prev };
}

/* ── 담당·건 사람·채널 정본 (domain/contact-stats.js를 화면 데이터에 잇는다) ──
   ownerOf(m)    담당 = 줄 담당 배정, 없으면 차수 담당 — 보이는 이름(repLabel), 둘 다 없으면 «(담당 없음)»
   callerOf(a)   건 사람 = by_name, 비면 by_email로 이름을 찾는다(같은 메일의 다른 기록 · 직원 자리 번호 표)
   isDmAtt(a, r) DM 기록인가(채널 DM 또는 메일 발송 결과) / isTmAtt(a, r) TM(전화) 기록인가 — 문자는 둘 다 아니다 */
export { orgStats, callerCounts, NO_OWNER } from './contact-stats.js';
export const ownerOf = (m) => CS.ownerOf(m, roundById(m?.round_id), repLabel);
let nameIdx = null, nameSig = '';
/* callerNames() = callerOf가 쓰는 메일 → 이름 표 그대로(Map, 열쇠 = 소문자 메일) — 1차 기록 요약(tm-sheet.js)에 넘긴다 */
export function callerNames(){
  const sig = `${CONTACT_ATTEMPTS.length}|${Object.keys(STAFF_EXT).length}`;
  if(!nameIdx || sig !== nameSig){ nameIdx = CS.callerNameIndex(CONTACT_ATTEMPTS, STAFF_EXT); nameSig = sig; }
  return nameIdx;
}
export function callerOf(a){
  return CS.callerOf(a, callerNames(), repLabel);
}
const chOfRound = (a, r) => r?.channel || roundById(a?.round_id)?.channel || '';
export const isDmAtt = (a, r) => CS.isDmAtt(a, chOfRound(a, r));
export const isTmAtt = (a, r) => CS.isTmAtt(a, chOfRound(a, r));
export const chKey = (a, r) => CS.chKeyOf(a, chOfRound(a, r));   // TM·DM·문자 중 하나 — 보고 탭 채널 거르기
export { CHANNEL_KEYS } from './contact-stats.js';
/* 명단 줄 하나를 숫자 세기 꼴로 — cur(이번 차수 기록)·prev(1차)·all, 모두 최근 것부터 */
export function statCell(m, atts = attemptsOf(m.id)){
  const { cur, prev } = phaseAttempts(m, atts);
  return { org: m.org_id, m, ch: roundById(m.round_id)?.channel || '', cur, prev, all: atts };
}
export const evOf = (key) => EVENT_LIST.find(e => e.key === key) || null;
export const evLabel = (key) => { const e = evOf(key); return e ? (e.short || e.name || e.key) : (key || '행사 없음'); };
export const today = () => td();
export function addDays(n){
  const d = new Date(); d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const genId = (prefix, i = 0) => `${prefix}${Date.now()}_${i}`;

/* ══════════════════════════════════════════
   상담 중 — 이야기가 잘된 곳을 명단 줄(round_members)에서 이어 적는다(12-13 오너 «B안대로»)
   표시는 tags의 «상담 중» 한 단어(«특별관 후보»와 같은 길). 자세히 적는 칸은 글 칸 4개 —
   희망 부스는 희망만(확정 부스는 전시 진행 탭이 정본), 결정권자는 글(연락처 id 칸 아님).
   다음 할 일의 날짜는 next_at(다음 연락일)을 그대로 쓴다. 참가 확정 뒤 진행 탭은 이 값을 읽기만 한다.
══════════════════════════════════════════ */
export const DEAL = '상담 중';
export const isDeal = (m) => String(m?.tags || '').split(',').map(s => s.trim()).includes(DEAL);
export const DEAL_FIELDS = [
  ['want_booth', '희망 부스', '조립 2부스 · 전기 2kW 추가'],
  ['budget', '예산', '다음 주 결재'],
  ['decider', '결정권자', '대표 결재'],
  ['next_todo', '다음 할 일', '결재 결과 듣고 신청서 보내기'],
];
export const hasDealNote = (m) => DEAL_FIELDS.some(([k]) => String(m?.[k] || '').trim());
/* 한 행사·한 기업의 상담 줄 — 진행 탭 읽기 상자(exh-dr-progress.js). «상담 중»이거나 상담 칸이 적힌 줄, 최근 차수 먼저 */
export function dealMembersFor(eventId, orgId){
  if(!eventId || !orgId) return [];
  const rids = new Set(CONTACT_ROUNDS.filter(r => r.event_id === eventId).map(r => r.id));
  return ROUND_MEMBERS.filter(m => rids.has(m.round_id) && String(m.org_id) === String(orgId) && (isDeal(m) || hasDealNote(m)))
    .sort((a, b) => String(roundById(b.round_id)?.date_from || b.created_at || '').localeCompare(String(roundById(a.round_id)?.date_from || a.created_at || '')));
}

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

/* ── 컨택 엑셀 «대표 전화·대표 메일»·«메일 명단» (12-09 오너 «컨택에서 엑셀로 추출할 때는 대표 메일·연락처도 다 추출돼야 함») ──
   대표 값은 기업DB 기업 자체 칸만(co.phone·co.email) — 담당자에게서 빌린 값(fbPhone·fbEmail)은 쓰지 않는다. 읽기만 한다 */
export const repOf = (orgId) => { const co = coOf(orgId); return { phone: String(co?.phone || '').trim(), email: String(co?.email || '').trim() }; };
const mailsIn = (s) => String(s || '').split(/[,;\s]+/).map(e => e.trim()).filter(isMail);
/* 한 기업의 메일 받을 줄 — 12-09 메일링 엑셀과 같은 규칙
   1) 메일 있는 담당자마다 한 줄. 그 사람 메일이 대표 메일과 같으면 비고 «대표 메일과 같음»(대표 메일 줄을 따로 두지 않고 합침)
   2) 담당자 메일과 겹치지 않는 대표 메일은 «대표 메일» 줄 — 담당자 칸에 «대표 메일», 전화는 대표 전화
      → 담당자가 없거나 담당자 메일이 없는 기업도 대표 메일이 있으면 빠지지 않는다
   3) 둘 다 없으면 «메일 없음» 한 줄(기업이 목록에서 사라지지 않게) — 담당자가 있으면 첫 담당자 이름·전화
   줄 = { kind: 'person'|'rep'|'none', name, title, email, phone, mobile, note } */
export function mailListRows(m){
  const reps = repMails(m), repSet = new Set(reps.map(e => e.toLowerCase()));
  const repPhone = repOf(m.org_id).phone;
  const people = peopleOf(m);
  const seen = new Set(), out = [];
  people.forEach(p => {
    const all = [...new Set([mailOfPerson(p), ...mailsIn(p.email1), ...mailsIn(p.email2)].filter(Boolean))];
    if(!all.length) return;
    const [mail, ...rest] = all;
    const note = [];
    if(all.some(e => repSet.has(e.toLowerCase()))) note.push('대표 메일과 같음');
    if(seen.has(mail.toLowerCase())) note.push('앞 담당자와 같은 메일');
    if(rest.length) note.push(`다른 주소: ${rest.join(', ')}`);
    all.forEach(e => seen.add(e.toLowerCase()));
    out.push({ kind: 'person', name: p.nameKo || p.nameEn || '', title: [p.deptKo, p.titleKo || p.titleEn].filter(Boolean).join(' '),
      email: mail, phone: p.phone1 || '', mobile: p.phone2 || '', note: note.join(' / ') });
  });
  reps.filter(e => !seen.has(e.toLowerCase())).forEach(e => out.push({ kind: 'rep', name: '대표 메일', title: '', email: e, phone: repPhone, mobile: '', note: '' }));
  if(!out.length){
    const p = people[0];
    out.push({ kind: 'none', name: p ? (p.nameKo || p.nameEn || '') : '', title: '', email: '', phone: p ? (p.phone1 || '') : repPhone, mobile: p ? (p.phone2 || '') : '',
      note: people.length ? '메일 없음 — 담당자 메일·대표 메일 모두 없음' : '메일 없음 — 담당자 없음·대표 메일 없음' });
  }
  return out;
}
/* «메일 명단» 시트 — items = [{ m, source, owner }] (기업 하나에 하나). 머리 + 줄 배열(aoa)
   이메일은 B열(No 바로 다음) — 12-10 오너 «이메일은 B열에 넣어줘». 나머지 칸 순서는 그대로 */
export const MAIL_LIST_COLS = [['No', 5], ['이메일', 26], ['명단(출처)', 14], ['국가', 9], ['기업명', 24], ['구분', 9], ['담당자', 12], ['부서·직위', 14],
  ['전화', 14], ['휴대폰', 14], ['대표 전화', 14], ['담당(우리)', 10], ['비고', 30]];
const MAIL_KIND = { person: '담당자', rep: '대표 메일', none: '메일 없음' };
export function mailListAoa(items){
  const rows = [MAIL_LIST_COLS.map(c => c[0])];
  items.forEach(({ m, source, owner }) => {
    const co = coOf(m.org_id), rep = repOf(m.org_id);
    mailListRows(m).forEach(x => rows.push([rows.length, x.email, source || '', co?.country || '', memberName(m), MAIL_KIND[x.kind], x.name, x.title,
      x.phone, x.mobile, rep.phone, owner || '', x.note]));
  });
  return rows;
}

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
