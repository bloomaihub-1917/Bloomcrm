/* ══════════════════════════════════════════════════════════════
   contact-tab.js — 컨택 › 오늘 할 컨택 (TM/DM 차수)

   전시 참가 독려·주선신청 안내처럼 수백 곳에 차수를 정해 전화·메일을 돌리는
   일을 한 화면에서 한다. 엑셀에서 하던 방식을 그대로 옮겼다:
     - 차수(«2차 TM · 주선신청 안내»)마다 명단이 있고
     - 한 기업에 여러 번 연락하며, 한 번 한 번을 «누가·언제·누구에게·반응»으로 남긴다
       (엑셀은 «계인_부재중 1106»을 손으로 쳤다 — 여기선 반응 단추 하나)
     - 반응은 긍정·보류·부정·미연결(부재중·번호 오류·반송)

   기업마다 지금 무엇을 할 차례인지 보인다(전시·연사 화면의 «보낼 차례»와 같은 말투):
     걸 차례       이 차수에서 아직 한 번도 연락하지 않음
     다시 걸 차례  연락했지만 안 끝났고 다음 연락일이 됐음(비었으면 곧바로)
     기다림        다음 연락일·연락 자제일이 아직 안 됨
     끝남          목표 달성, 또는 부정·대상 아님으로 끝냄

   협의 보드(crm-tab.js의 칸반)와는 따로다 — 그쪽은 몇 번 만나 결정되는 소수의 건이다.
   데이터: contact_rounds · round_members · contact_attempts (schema.sql 참고)
══════════════════════════════════════════════════════════════ */
import { STATUS_EXCLUDE_MARK } from '../domain/round-status.js';   // 메모 표식 «[현황 제외]» — 판정은 round-status.js 한 곳
import {
  EVENT_LIST, CO_DB, contacts, participations, currentUser, hasLeft, isWalkInOnly, crmV, curApp,
  CONTACT_ROUNDS, ROUND_MEMBERS, CONTACT_ATTEMPTS, COMPANY_SECTORS,
  exhibitorsForEvent, removedExhibitors, EXHIBITORS, EXH_LOGS, getOrgById,
} from '../state.js';
import { ensureLogs, logsLoaded } from '../api/lazy-logs.js';
import { anyOverlayOpen } from '../overlay-nav.js';
import { batchCreateExhibitors } from '../api/exh-save.js';
import { isRemoved } from '../domain/exh-scope.js';
import { reloadExhibitors } from '../features/exhibition/exh-calc.js';
import { normalizeCompanyKey } from '../domain/org-names.js';
import { repLabel, repCode, repChoices, isMeRep } from '../domain/sales-reps.js';   // 담당 이름 — 보일 때 repLabel, 적을 때 repCode
import { saveRound, deleteRound, saveRoundMember, deleteRoundMembers, addRoundMembers, saveAttempt, deleteAttempt, addAttempts, reclassifyRoundMember } from '../api/exh-save.js';
import { applyOrgLocal } from '../domain/org-save.js';
import { isAbroadCountry } from '../domain/country.js';   // 국내·해외 판정 정본
import { escapeHtml, escAttr, td, nowStamp, sectorKey } from '../utils.js';
import { trackAction } from '../core/audit-log.js';
import { postToSheet } from '../api.js';
import { reloadContactData } from '../api/exh-save.js';
import { buildCoDB } from '../domain/co-db.js';
import { markSalesTargets } from '../domain/sales-targets.js';
import { openOrgAddModal } from '../features/companies/org-add.js';   // 공용 «기업 추가» 창
import { aiContactPitch } from '../api/ai.js';
import { upsertContact, otherOrgContact, otherOrgNote } from '../api/contacts.js';
import { buildOrgRows, pickLine, orderRows, orgHit, emptyOrgFilter, attemptOrgKey, lineGoal, lineGoalDay, pickExh, exhPending } from '../domain/contact-org-rows.js';   // 행사 전체 «전체 기업» 묶기·상태·정렬
/* 카드 «✨ AI에게 묻기»·«결과 고르기 도움»(TM 결과 규칙표) — 그 파일은 이 탭을 import하지 않는다(카드 상태는 setAiAskContext로 넘김) */
import { aiAskHtml, ruleHintHtml, updateRuleHint, setAiAskContext, aiFillOf, clearAiFill } from '../features/contact/contact-ai-ask.js';   // 연락처 한 길(서버 contactUpserter) — «담당자로 바꾸기»·«담당자 추가»

/* ── 반응 — 채널마다 누를 수 있는 것이 다르다. next: 다음 연락까지 며칠(0=곧바로),
   close: 이 반응이면 끝낸다. more: 카드에 크게 두지 않고 «⋯» 메뉴에 둔다(드문 반응).
   pickNext: 누르면 그 자리에 다음 연락일 칩을 띄우고(기본 = next일 뒤), 칩을 고르면 반응과 함께 저장한다.
   값은 여기 한 곳에만 둔다. ── */
export const REACTIONS = {
  /* TM은 관심 상·중·하로 남긴다(이벤트코리아 TM 계획) — 보고도 관심 상 / 관심 중·하로 묶는다(contact-grid.js BUCKET) */
  positive: { label: '관심 상',  cls: 'p-green', next: 2, pickNext: true },
  hold:     { label: '관심 중',  cls: 'p-amber', next: 3, pickNext: true },
  low:      { label: '관심 하',  cls: 'p-gray',  next: 14, pickNext: true },
  negative: { label: '부정',     cls: 'p-red',   close: true },
  noanswer: { label: '부재중',   cls: 'p-gray',  next: 0, miss: true, retry: true },
  wrongnum: { label: '번호 오류', cls: 'p-red',   next: 0, miss: true, more: true },
  sent:     { label: '보냄',     cls: 'p-blue',  next: 3, pickNext: true },
  bounce:   { label: '반송',     cls: 'p-red',   next: 0, miss: true },
  reply:    { label: '회신',     cls: 'p-green', next: 2 },
};
/* 배열 순서 = 카드 단추 순서 = 단축키 1·2·3… 순서(more 반응은 빼고 센다).
   하루 100건 중 가장 많은 부재중을 1로 둔다(12-02) */
const CH_REACTIONS = {
  TM:   ['noanswer', 'positive', 'hold', 'low', 'negative', 'wrongnum'],
  DM:   ['sent', 'reply', 'bounce', 'negative'],
  문자: ['sent', 'reply', 'negative'],
};
const CHANNELS = Object.keys(CH_REACTIONS);
const mainReactions = (ch) => CH_REACTIONS[ch].filter(k => !REACTIONS[k].more);   // 카드에 크게 — 단축키 1~5
const moreReactions = (ch) => CH_REACTIONS[ch].filter(k => REACTIONS[k].more);    // «⋯» 메뉴로
/* 다음 연락일 칩 — 날짜만(next_at은 YYYY-MM-DD). 반응의 기본 일수(REACTIONS.next)가 여기 없으면 그 칩을 더한다.
   «오늘 오후»는 날짜만 남으므로 오늘 = 곧바로 «다시 걸 차례» */
const NEXT_CHIPS = [['오늘 오후', 0], ['내일', 1], ['3일 뒤', 3], ['다음 주 월', 'mon']];
const chipDate = (v) => (v === 'mon' ? addDays(((8 - new Date().getDay()) % 7) || 7) : addDays(v));
const dayLabel = (d) => (String(d).slice(0, 4) === today().slice(0, 4) ? String(d).slice(5) : String(d));   // 올해면 MM-DD, 아니면 연도까지
const pendingReact = {};           // 줄마다 날짜 칩을 띄운 반응 — 칩을 고르면 기록한다
const STATES = {
  todo:  { label: (v) => `${v} 차례`,     cls: 'p-blue' },
  again: { label: (v) => `다시 ${v} 차례`, cls: 'p-amber' },
  wait:  { label: () => '기다림',          cls: 'p-gray' },
  done:  { label: () => '끝남',            cls: 'p-green' },
};
const verbOf = (ch) => (ch === 'TM' ? '걸' : '보낼');
const DEFAULT_NOANSWER_LIMIT = 4;
const DEFAULT_RETRY_HOURS = 2;
/* 부재중이면 몇 시간 뒤에 다시 «다시 걸 차례» — 바로 다시 서면 방금 안 받은 곳을 맨 위에서
   또 잡게 된다(엑셀에서도 «부재중 1106, 1725»처럼 몇 시간 뒤에 다시 걸었다).
   차수마다 정한다(contact_rounds.retry_hours). 비면 2시간 */
function retryAt(m, atts){
  const a = atts[0];
  if(!a || !REACTIONS[a.reaction]?.retry) return '';
  const r = roundById(m.round_id);
  const h = r && r.retry_hours !== '' && r.retry_hours != null && !isNaN(+r.retry_hours) ? +r.retry_hours : DEFAULT_RETRY_HOURS;
  if(!h) return '';
  const d = new Date(String(a.at).replace(' ', 'T'));
  if(isNaN(d)) return '';
  d.setMinutes(d.getMinutes() + Math.round(h * 60));
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ── 화면 상태 ── */
const LS_ROUND = 'contact_round';
let curRoundId = (() => { try { return localStorage.getItem(LS_ROUND) || null; } catch(e){ return null; } })();
let stFil = 'now';                 // now(걸 차례+다시 걸 차례) | todo | again | wait | done | goal | contacted | all
const aiPitch = {};               // 명단 줄 id → AI 영업 방향 답 { loading | error | 답 }
const histOpen = new Set();        // 기록을 펼친 명단 줄
const prevOpen = new Set();        // «1차 기록 N건»을 펼친 명단 줄(«2차 TM» 줄)
const personForm = {};             // 줄마다 열어 둔 담당자 칸 — { mid: 'new' | 연락처 id }
const editOpen = new Set();        // 주의사항 등을 고치는 중인 줄
const pickedContact = {};          // 줄마다 고른 사람 — 반응 단추를 누르면 이 사람으로 기록된다
const personNote = {};             // 줄마다 «담당자 추가» 뒤 알림 — { mid: { text, warn } } (같은 사람에 이음·다른 기업 소속·닮은 사람)
/* 고른 사람 — 저장해 둔 받을 사람(round_members.contact_id) › 지난번에 연락한 사람 › 맨 위 사람(이 행사·최근 행사에 온 사람).
   한꺼번에 메일 보내기도 이 사람에게 간다(contact-mail.js) */
export function pickedPersonId(m, people = peopleOf(m)){
  if(pickedContact[m.id] !== undefined) return pickedContact[m.id];
  if(m.contact_id && people.some(p => String(p.id) === String(m.contact_id))) return String(m.contact_id);
  const lastCid = attemptsOf(m.id)[0]?.contact_id;
  return people.some(p => String(p.id) === String(lastCid)) ? String(lastCid) : String(people[0]?.id ?? '');
}
const pickedChannel = {};          // 줄마다 고른 채널
let showLimit = 150;
let srcFil = '';                   // 명단 거르기 — 명단을 나눠 맡을 때
let ownFil = (() => { try { return localStorage.getItem('contact_owner') || ''; } catch(e){ return ''; } })();   // '' 전체 | '__me' 내 담당 | '__none' 담당 없음 | 이름
let intFil = '';                   // 관심도 거르기 — '' 전체 | positive | hold | low | negative | none | noanswer(마지막 기록이 부재중)
let notTodayFil = false;           // 오늘 아직 아무도 연락 안 한 곳만(끝난 곳 빼고)
let missFil = false;               // 미연결이 정한 횟수 넘게 이어진 곳만
let dealFil = false;               // «상담 중»인 곳만(상태와 상관없이)
const dealDraft = {};              // 줄마다 치던 상담 메모 — { mid: { 칸: 값 } }. 저장하거나 «버리고 닫기»를 누를 때만 지운다(다시 그려도 남는다)
const dealEdit = new Set();        // [수정]으로 상담 칸 4개를 연 줄 — 저장하거나 닫으면 뺀다
const dealBase = {};               // 초안을 치기 시작할 때 본 서버 값 — { mid: { 칸: 값 } }. 팀원이 그사이 바꿨는지 견준다(dealConflict)
const memoDraft = {};              // 줄마다 치던 메모 — 화면을 다시 그려도 남게
/* ── 메모 «적고 → 저장 → 읽기 · 수정» (오너 12-14 «메모를 적고 저장 버튼을 누르거나 수정을 눌러서 적용») ──
   저장 길은 그대로다: 카드 메모 = 결과 단추(recordContact → contact_attempts.note), 저장한 메모 고치기 = contactAttemptMemo,
   상담 메모 = saveContactDeal, 담당·표시·주의사항 = saveContactMemberEdit, 차수 = saveRoundEditor.
   여기 있는 것은 화면 상태뿐 — 저장 안 한 글을 붙잡아 두고, 닫으려 하면 카드 안에 «저장 / 버리고 닫기 / 계속 쓰기»를 띄운다(브라우저 창 대신) */
const savedEdit = {};              // 저장한 메모를 [수정]으로 연 줄 — { mid: 기록 id }
const savedDraft = {};             // 그 칸에 치던 글 — { 기록 id: 글 }
const savedAt = {};                // 이 화면에서 저장한 시각(HH:MM) — 기록 메모 { 기록 id: 시각 }
const dealSavedAt = {};            //   상담 메모 { mid: 시각 }
const editSavedAt = {};            //   담당·표시·주의사항 { mid: 시각 }
const editDraft = {};              // 담당·표시·주의사항 칸에 치던 값 — { mid: { 칸: 값 } }(다시 그려도 남게)
const asking = {};                 // 닫으려다 붙잡힌 칸 — { 'deal:mid' | 'edit:mid' | 'sv:기록 id': 'close' | 'off' }
const hhmm = () => nowStamp().slice(11, 16);
/* 상태 표시 한 가지 — 저장 전 «● 저장 안 됨»(주황), 저장 뒤 «✓ 저장됨 14:32»(초록) */
const memoState = (dirty, at = '', hint = '') => dirty
  ? `<span class="ct-st ct-st-dirty">● 저장 안 됨</span>${hint ? ` <span class="ct-st-hint">${hint}</span>` : ''}`
  : at ? `<span class="ct-st ct-st-ok">✓ 저장됨 ${escapeHtml(at)}</span>` : '';
const setState = (id, html) => { const el = document.getElementById(id); if(el) el.innerHTML = html; };
/* 닫으려는데 저장 안 한 글이 있을 때 — 카드 안 안내 줄(브라우저 confirm 대신) */
const askBar = (save, drop, keep, dropLabel = '버리고 닫기') => `<div class="ct-ask" role="alert">
    <span>저장 안 한 글이 있어요 — 닫으면 사라져요</span>
    <button type="button" class="btn bs bp" onclick="${save}">저장</button>
    <button type="button" class="btn bs ct-ask-drop" onclick="${drop}">${dropLabel}</button>
    <button type="button" class="btn bs" onclick="${keep}">계속 쓰기</button>
  </div>`;
let busy = 0;                      // 저장 중인 일 — 이 동안 받아 온 것은 덮어쓰지 않는다
let lastSync = '';

/* ── 거는 중 ── 전화번호를 누르거나 «거는 중»을 누르면 찍힌다. 10분 지나면 없는 것으로 본다 */
const CALL_MIN = 10;
const myName = () => currentUser?.name || currentUser?.email || '';
function callingOf(m){
  if(!m.calling_by || !m.calling_at) return null;
  const mins = (Date.now() - new Date(String(m.calling_at).replace(' ', 'T')).getTime()) / 60000;
  return mins >= -1 && mins < CALL_MIN ? { by: m.calling_by, mins: Math.max(0, Math.floor(mins)), me: m.calling_by === myName() } : null;
}
const othersCalling = (m) => { const c = callingOf(m); return c && !c.me ? 1 : 0; };

/* ── 담당·표시 — 분야별로 나눠 맡고(assignee), 특별관 후보·소개서 등급을 표시한다(tags) ── */
export const tagsOf = (m) => String(m.tags || '').split(',').map(s => s.trim()).filter(Boolean);
/* ── 관심도 · 연락 안 함 ──
   관심도 = 마지막으로 남긴 관심 반응(관심 상·중·하·부정, DM 회신은 관심 상). 부재중·보냄 같은 반응은 건너뛴다.
   부정인 곳은 빨간 띠로 보이고 «연락 안 함»으로 옮길 수 있다 — 태그 '연락 안 함' + 끝냄.
   연락 안 함은 그 차수의 다른 목록에서 빠지고, 같은 행사의 다른 차수에서도 빨간 표가 붙고 명단 채우기에서 못 고른다. */
export const DNC = '연락 안 함';
export const INTEREST = { positive: '관심 상', hold: '관심 중', low: '관심 하', negative: '부정' };
export function interestOf(atts){
  for(const a of atts){
    if(a.reaction === 'reply') return 'positive';
    if(INTEREST[a.reaction]) return a.reaction;
  }
  return '';
}
export const isDnc = (m) => tagsOf(m).includes(DNC);
/* 이 행사에서 «연락 안 함»으로 옮긴 기업 */
export function dncOrgs(eventId){
  const rids = new Set(CONTACT_ROUNDS.filter(r => r.event_id === eventId).map(r => r.id));
  return new Set(ROUND_MEMBERS.filter(m => rids.has(m.round_id) && isDnc(m)).map(m => m.org_id));
}
export const gradeOf = (m) => (tagsOf(m).find(t => /^소개서 [상중하]$/.test(t)) || '').slice(4);
const isMine = (m) => isMeRep(m.assignee, currentUser);
/* 담당 이름 후보 — 설정 › 영업담당(쓰지 않음 뺌)이 먼저, 그다음 목록에 아직 없는 이름(이 행사 차수에 적힌 담당 + 기록을 남긴 사람 + 나) */
function ownerNames(r){
  const s = [];
  CONTACT_ROUNDS.filter(x => x.event_id === r.event_id).forEach(x => { if(x.owner) s.push(x.owner); membersOf(x.id).forEach(m => m.assignee && s.push(m.assignee)); });
  CONTACT_ATTEMPTS.forEach(a => a.by_name && s.push(a.by_name));
  if(myName()) s.push(myName());
  return repChoices(s);
}
const ownerList = (r) => `<datalist id="ct-owners">${ownerNames(r).map(n => `<option value="${escapeHtml(n)}">`).join('')}</datalist>`;
export function setContactOwner(v){
  ownFil = v; showLimit = 150;
  try { localStorage.setItem('contact_owner', v); } catch(e){}
  renderToday();
}

/* 15개 함수를 ../domain/rounds.js로 옮겼다 — 이 파일에서도 쓰고, 옛 경로로 가져가는 곳도 있어 다시 내보낸다 */
import { roundById, membersOf, orgCountOf, attemptsOf, newestFirst, evOf, evLabel, today, addDays, genId, coList, coOf, coName, memberName, contactOf, fullContacts, peopleOf, eventsOfPerson, repOf, mailListAoa, MAIL_LIST_COLS,
  isTm2, phaseAttempts, ownerOf, callerOf, isTmAtt, roundCategory, replaceSector, reclassifyChoices, isBuyerRound, DEAL, isDeal, DEAL_FIELDS, hasDealNote } from '../domain/rounds.js';
export { roundById, membersOf, attemptsOf, evOf, evLabel, today, addDays, genId, coList, coOf, coName, memberName, contactOf, fullContacts, peopleOf } from '../domain/rounds.js';

/* ── 목표 = 전시 참가기업 등록 (contact_rounds.goal_exh) ──
   전시 기업 모집 차수는 «목표 달성»이 그 행사 참가기업 확정이다. 카드에서 «등록»을 누르면 참가기업(준비중)으로 넣고,
   신청서·전시 화면에서 먼저 등록된 기업도 찾는다. 배정 확정 전이면 아직 끝난 것이 아니라 전화 차례에 남는다(오너 12-16) —
   끝남 기준은 domain/contact-org-rows.js lineGoal 한 곳 */
const goalIsExh = (r) => r?.goal_exh === 'yes';
/* 한 번에 많은 줄을 볼 때(보고·현황표) — 기업DB와 행사별 전시표를 한 번만 묶어 둔다(withGoalIndex 안에서만, 끝나면 버린다).
   줄마다 기업DB 전체·전시표 전체를 다시 훑던 것을 맵으로 찾는다. 찾는 결과·순서는 아래 훑기와 같다 */
let goalIdx = null;
export function withGoalIndex(fn){
  if(goalIdx) return fn();
  goalIdx = { co: null, ev: new Map() };
  try { return fn(); } finally { goalIdx = null; }
}
function exhIndex(evId){
  let x = goalIdx.ev.get(evId);
  if(x) return x;
  const list = exhibitorsForEvent(evId), byOrg = new Map(), byKey = new Map(), byName = new Map(), at = new Map(list.map((e, i) => [e, i]));
  const put = (mp, k, e, any = false) => { if(!k && !any) return;   // 이름 칸은 빈 이름끼리도 같다고 본 원래 훑기와 맞춘다
    if(!mp.has(k)) mp.set(k, []); if(!mp.get(k).includes(e)) mp.get(k).push(e); };
  list.forEach(e => { put(byOrg, e.org_id, e); put(byKey, e.company_key, e); put(byName, normalizeCompanyKey(e.company_name || ''), e, true); });
  goalIdx.ev.set(evId, x = { byOrg, byKey, byName, at });
  return x;
}
const coOfFast = (id) => {
  if(!goalIdx) return coOf(id);
  if(!goalIdx.co){ goalIdx.co = new Map(); coList().forEach(c => { if(!goalIdx.co.has(c.key)) goalIdx.co.set(c.key, c); }); }
  return goalIdx.co.get(id) || null;
};
function exhOf(m, r = roundById(m.round_id), list){
  if(!goalIsExh(r) || !r.event_id) return null;
  const co = coOfFast(m.org_id);
  const nameKey = normalizeCompanyKey(co?.nameKo || co?.nameEn || coName(co) || m.org_name || '(이름 없음)');
  if(!list && goalIdx){
    const ix = exhIndex(r.event_id);
    const hit = [...new Set([...(m.org_id ? ix.byOrg.get(m.org_id) || [] : []), ...(ix.byKey.get(nameKey) || []), ...(ix.byName.get(nameKey) || [])])].sort((a, b) => ix.at.get(a) - ix.at.get(b));
    return pickExh(hit.filter(x => x.status !== '취소'));
  }
  list ??= exhibitorsForEvent(r.event_id);
  return pickExh(list.filter(x => x.status !== '취소' && (
    (x.org_id && x.org_id === m.org_id) || (x.company_key && x.company_key === nameKey)
    || normalizeCompanyKey(x.company_name || '') === nameKey)));
}
/* 목표 달성 — 전시 참가기업으로 확정된 것, 전시표에 없으면 손으로 누른 것 */
export const isGoal = (m) => lineGoal(m, exhOf(m));
/* 보고가 읽는 달성 여부와 달성일 */
export const goalOf = (m) => { const exh = exhOf(m); return { goal: lineGoal(m, exh), day: lineGoalDay(m, exh) }; };
/* 전시표에 올렸지만 배정 확정 전 — 전화 차례에는 남고, 한꺼번에 보내는 메일에서는 기본으로 뺀다(contact-mail.js) */
export const isExhPending = (m) => exhPending(exhOf(m));

/* 이 줄이 지금 무엇을 할 차례인가 — «2차 TM» 줄은 2차 기록만 본다(domain/rounds.js phaseAttempts, 이미 거른 기록이 와도 같다).
   2차 기록이 없으면 «처음 걸 곳». 다만 1차에 정해 둔 다음 연락일이 아직이면 그날까지 기다린다(2차 나누기 때 오늘 뒤 날짜만 남김) */
export function memberState(m, atts = attemptsOf(m.id), goal = isGoal(m)){
  if(goal || m.closed_at) return 'done';
  atts = phaseAttempts(m, atts).cur;
  const t = today();
  if(m.hold_until && m.hold_until > t) return 'wait';
  if(!atts.length && !(isTm2(m) && m.next_at && m.next_at > t)) return 'todo';
  if(m.next_at && m.next_at > t) return 'wait';
  const ra = retryAt(m, atts);
  if(ra && ra > nowStamp()) return 'wait';
  return 'again';
}
/* 끊기지 않고 이어진 미연결 횟수 — 부재중이 계속되면 DM으로 넘길지 묻는다 */
function missStreak(atts){
  let n = 0;
  for(const a of atts){ if(REACTIONS[a.reaction]?.miss) n++; else break; }
  return n;
}

/* ══════════════════════════════════════════
   왼쪽 — 행사 › 차수
══════════════════════════════════════════ */
export function renderRoundNav(){
  const el = document.getElementById('round-nav');
  if(!el) return;
  if(curRoundId && !roundById(curRoundId)) curRoundId = null;
  if(!curRoundId){
    const open = CONTACT_ROUNDS.filter(r => r.status !== 'closed');
    curRoundId = (open[open.length - 1] || CONTACT_ROUNDS[CONTACT_ROUNDS.length - 1] || {}).id || null;
  }
  const byEv = new Map();
  CONTACT_ROUNDS.forEach(r => { if(!byEv.has(r.event_id)) byEv.set(r.event_id, []); byEv.get(r.event_id).push(r); });
  // 최근 행사가 위로
  // «내 분야만» — 내가 담당인 차수(owner)만 남긴다. 담당 차수가 하나도 없으면 단추를 안 보인다
  const mine = (r) => isMeRep(r.owner, currentUser);
  const myN = CONTACT_ROUNDS.filter(mine).length;
  if(navMine && myN) byEv.forEach((list, k) => { const f = list.filter(mine); if(f.length) byEv.set(k, f); else byEv.delete(k); });
  const evKeys = [...byEv.keys()].sort((a, b) =>
    String(evOf(b)?.date || '').localeCompare(String(evOf(a)?.date || '')));
  /* 숫자는 기업 수(orgCountOf — 현황표 «명단»·행사 전체 컨택 «기업 N곳»과 같은 기준, 오너 12-14).
     «지금 할 곳»(처음+다시)은 마우스를 올리면 보인다 — 예전 숫자를 쓰던 사람이 있을 수 있어 정보는 남긴다.
     기록은 한 번만 줄마다 묶어 둔다(attemptsOf와 같은 순서 — 원래 순서대로 모은 뒤 newestFirst) */
  const attsBy = new Map();
  CONTACT_ATTEMPTS.forEach(a => { if(!attsBy.has(a.member_id)) attsBy.set(a.member_id, []); attsBy.get(a.member_id).push(a); });
  const nowN = new Map();
  const nowOf = (rid) => {
    if(!nowN.has(rid)) nowN.set(rid, membersOf(rid).filter(m => ['todo', 'again'].includes(memberState(m, newestFirst(attsBy.get(m.id) || [])))).length);
    return nowN.get(rid);
  };
  const tip = (orgs, now) => `기업 ${orgs}곳 · 지금 할 곳 ${now}`;
  el.innerHTML = (myN ? `<div class="seg" style="margin:4px 6px 2px"><button type="button" class="seg-b${navMine ? ' on' : ''}" onclick="setRoundNavMine(true)">내 분야 ${myN}</button><button type="button" class="seg-b${navMine ? '' : ' on'}" onclick="setRoundNavMine(false)">전체</button></div>` : '')
    + evKeys.map(k => {
      /* 행사 전체 = 그 행사 모든 차수(«내 분야»에서도 — 누르면 여는 행사 전체 컨택 화면과 같은 숫자). 지금 할 곳은 그 화면 «합계»처럼 차수마다 더한다 */
      const evR = CONTACT_ROUNDS.filter(r => r.event_id === k), evRids = evR.map(r => r.id);
      const evOrgs = orgCountOf(evRids);
      const evRidSet = new Set(evRids);
      const evAttN = CONTACT_ATTEMPTS.filter(a => evRidSet.has(a.round_id)).length;
      const mineOrgs = navMine && myN ? orgCountOf(byEv.get(k).map(r => r.id)) : null;
      const evTip = `${tip(evOrgs, evR.reduce((s, r) => s + nowOf(r.id), 0))} · 기록 ${evAttN}건${mineOrgs !== null && mineOrgs !== evOrgs ? `\n내 분야 차수만 — 기업 ${mineOrgs}곳` : ''}\n이 행사의 모든 차수 명단·기록을 한 번에 봐요`;
      return `
      <div style="font-size:var(--fs-10_5);color:var(--i4);padding:6px 8px 2px;font-weight:600">${escapeHtml(evLabel(k))}</div>
      <button class="nr${evAll === k ? ' on' : ''}" onclick="pickEventAll('${escAttr(k)}')" title="${escapeHtml(evTip)}">
        <span style="flex:1;text-align:left">📋 행사 전체 컨택</span>
        <span class="nbg">${evOrgs}</span></button>
      ${(() => { const all = byEv.get(k), closed = all.filter(r => r.status === 'closed');
        const list = all.filter(r => r.status !== 'closed').concat(navClosed.has(k) ? closed : []);
        return list.map(r => {
        const orgs = orgCountOf([r.id]);
        const rTip = (r.status === 'closed' ? `종료 · 기업 ${orgs}곳` : tip(orgs, nowOf(r.id))) + (r.purpose || r.name ? `\n${r.purpose || r.name}` : '');
        return `<button class="nr${!evAll && r.id === curRoundId ? ' on' : ''}" onclick="pickRound('${escAttr(r.id)}')"
          style="${r.status === 'closed' ? 'opacity:.55' : ''}" title="${escapeHtml(rTip)}">
          <span class="pill p-gray" style="margin-right:4px;padding:1px 5px">${escapeHtml(r.channel || 'TM')}</span>
          <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left">${escapeHtml(r.name || '(이름 없음)')}${navOwner(r) ? `<span style="color:var(--i4);font-size:var(--fs-10_5)"> · ${escapeHtml(navOwner(r))}</span>` : ''}</span>
          <span class="nbg">${r.status === 'closed' ? '종료' : orgs}</span></button>`;
      }).join('') + (closed.length ? `<button class="nr" onclick="toggleNavClosed('${escAttr(k)}')" style="color:var(--i4);font-size:var(--fs-11)">
          ${navClosed.has(k) ? '▴ 종료된 차수 접기' : `▾ 종료된 차수 ${closed.length}개 보기`}</button>` : ''); })()}`; }).join('')
    + `<button class="nr" onclick="openRoundEditor()" style="color:var(--a)">+ 차수 만들기</button>`;
}
/* 종료된 차수는 행사마다 접어 둔다 — 펼친 행사 key */
const navClosed = new Set();
export function toggleNavClosed(k){ navClosed.has(k) ? navClosed.delete(k) : navClosed.add(k); renderRoundNav(); }
let navMine = (() => { try { return localStorage.getItem('ct-nav-mine') !== '0'; } catch(e){ return true; } })();
export function setRoundNavMine(on){
  navMine = !!on;
  try { localStorage.setItem('ct-nav-mine', on ? '1' : '0'); } catch(e){}
  renderRoundNav();
}
export function pickRound(id){
  evAll = null;
  curRoundId = id; stFil = 'now'; showLimit = 150;
  try { localStorage.setItem(LS_ROUND, id); } catch(e){}
  // 오늘 할 컨택·현황표 중 보고 있는 쪽을 다시 그린다(crm-tab.js의 renderCrm이 고른다)
  renderRoundNav(); (window.renderCrm || renderToday)();
}
/* 현황표(contact-grid.js)가 어느 차수를 보고 있는지 읽는다 */
export const currentRoundId = () => curRoundId;

/* ══════════════════════════════════════════
   가운데 — 오늘 할 컨택
══════════════════════════════════════════ */
function matchQ(m, q, co = coOf(m.org_id)){
  if(!q) return true;
  const hay = [memberName(m), co?.nameEn, m.source, m.caution,
    ...fullContacts(co).flatMap(c => [c.nameKo, c.nameEn, c.phone1, c.phone2, c.email1])]
    .filter(Boolean).join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}

export function renderToday(){
  const el = document.getElementById('v-today');
  if(!el) return;
  if(evAll){
    /* 펼친 줄(또는 방금 누른 줄)은 화면의 같은 높이에 둔다 — 위 카드가 접히거나 결과를 남겨도 보던 자리가 밀리지 않게 */
    const hold = evAllTab === 'orgs' ? evAnchor || evOpen : '', y = hold ? evRowEl(hold)?.getBoundingClientRect().top : undefined, top = el.scrollTop;
    evAnchor = '';
    renderEventAll(el);
    el.scrollTop = top;
    const row = y === undefined ? null : evRowEl(hold);
    if(row) el.scrollTop += row.getBoundingClientRect().top - y;
    markCur(); pruneDealDrafts(); return;
  }
  const r = roundById(curRoundId);
  const addLbl = document.getElementById('crm-add-lbl');
  if(addLbl && crmV === 'today') addLbl.textContent = r ? '명단 채우기' : '차수 만들기';
  if(!r){
    el.innerHTML = `<div class="empty" style="height:auto;padding:60px 20px;text-align:center">
      <div style="font-size:var(--fs-14);font-weight:600;color:var(--i2)">첫 차수를 만드세요</div>
      <p style="font-size:var(--fs-12);max-width:360px;line-height:1.6">«1차 TM · 등록 안내», «2차 TM · 주선신청 안내»처럼
        차수마다 명단을 채우고, 전화·메일 한 번 한 번을 반응 단추로 남깁니다.</p>
      <button class="btn bp" onclick="openRoundEditor()">차수 만들기</button></div>`;
    return;
  }
  const verb = verbOf(r.channel);
  /* atts = 카드·칩·거르기가 보는 기록(«2차 TM» 줄은 2차 것만), prev = 접어 둔 1차 기록 — 나누는 곳은 phaseAttempts 한 곳 */
  const all = membersOf(r.id).map(m => { const { cur: atts, prev } = phaseAttempts(m); return { m, atts, prev, st: memberState(m, atts) }; });
  const cnt = { todo: 0, again: 0, wait: 0, done: 0 };
  all.forEach(x => cnt[x.st]++);
  const goalN = all.filter(x => isGoal(x.m)).length;
  const contactedN = all.filter(x => x.atts.length).length;
  const q = (document.getElementById('crm-q') || {}).value || '';
  const limit = +r.noanswer_limit || DEFAULT_NOANSWER_LIMIT;
  const sources = [...new Set(all.map(x => x.m.source || ''))].filter(Boolean).sort();
  if(srcFil && !sources.includes(srcFil)) srcFil = '';
  // 담당 거르기는 보이는 이름으로 — 설정에서 이름을 바꿔도 같은 사람 몫이 한 칸에 모인다
  const owners = [...new Set(all.map(x => repLabel(x.m.assignee)))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko'));
  if(ownFil && !['__me', '__none'].includes(ownFil) && !owners.includes(ownFil)) ownFil = '';
  const ownN = (f) => all.filter(x => f === '__me' ? isMine(x.m) : f === '__none' ? !x.m.assignee : repLabel(x.m.assignee) === f).length;
  const missN = all.filter(x => x.st !== 'done' && missStreak(x.atts) >= limit).length;
  const tDay = today();
  all.forEach(x => { x.notToday = !isDnc(x.m) && x.st !== 'done' && !x.atts.some(a => String(a.at || '').startsWith(tDay)); });
  const notTodayN = all.filter(x => x.notToday).length;
  all.forEach(x => { x.int = interestOf(x.atts); x.dnc = isDnc(x.m); });
  const dncN = all.filter(x => x.dnc).length;
  const dncElse = dncOrgs(r.event_id);
  all.forEach(x => { x.dncElse = !x.dnc && dncElse.has(x.m.org_id); });
  // 부재중 = 마지막 기록이 부재중인 곳(관심도처럼 «마지막» 기준) — 관심도는 부재중을 건너뛰니 따로 본다
  const intHit = (x, k) => k === 'none' ? !x.int : k === 'noanswer' ? x.atts[0]?.reaction === 'noanswer' : x.int === k;
  const intN = (k) => all.filter(x => !x.dnc && intHit(x, k)).length;
  const dealN = all.filter(x => !x.dnc && isDeal(x.m)).length;
  // 미연결 거르기를 켜면 상태(지금 할 곳·기다림)와 상관없이 안 끝난 곳을 다 본다 — 세는 숫자와 맞게
  let list = all.filter(x => stFil === 'dnc' ? x.dnc : !x.dnc)
    .filter(x => stFil === 'dnc' || missFil || notTodayFil || intFil || dealFil || stFil === 'all' ? true : stFil === 'now' ? (x.st === 'todo' || x.st === 'again')
      : stFil === 'goal' ? isGoal(x.m) : stFil === 'contacted' ? x.atts.length > 0 : x.st === stFil)
    .filter(x => matchQ(x.m, q))
    .filter(x => !srcFil || (x.m.source || '') === srcFil)
    .filter(x => !ownFil || (ownFil === '__me' ? isMine(x.m) : ownFil === '__none' ? !x.m.assignee : repLabel(x.m.assignee) === ownFil))
    .filter(x => !missFil || (x.st !== 'done' && missStreak(x.atts) >= limit))
    .filter(x => !notTodayFil || stFil === 'dnc' || x.notToday)
    .filter(x => !intFil || stFil === 'dnc' || intHit(x, intFil))
    .filter(x => !dealFil || stFil === 'dnc' || isDeal(x.m));
  // 다시 걸 차례 → 걸 차례 → 기다림 → 끝남. 다시 걸 차례는 오래 전에 건 곳부터
  const ORDER = { again: 0, todo: 1, wait: 2, done: 3 };
  // 팀원이 거는 중인 곳은 그 묶음 맨 뒤로 — 같은 곳에 둘이 걸지 않게
  // 번호 오류·반송은 맨 뒤로 — 번호를 고치기 전엔 걸 수 없는데 맨 위에 남아 다음 곳을 막았다
  const needsFix = (x) => (x.st === 'again' && ['wrongnum', 'bounce'].includes(x.atts[0]?.reaction) ? 1 : 0);
  /* «2차 TM» 줄이 있는 차수만 — 처음 통화(1차에 전화 안 함) → 재통화(부재중·관심 등) → 부정을 맨 아래로(오너 12-14).
     2차 기록이 있으면 그 결과로, 없으면 접어 둔 1차 결과(prev)로 묶는다. 부정 = 마지막 관심 반응(interestOf, 카드 빨간 띠와 같은 기준).
     지금 걸 곳(처음·다시)끼리만 묶고, 기다림·끝남은 예전처럼 그 뒤. 묶음 안은 아래 예전 순서 그대로.
     태그 없는 줄(2차에서 뺀 번호 오류·참가 등록·연락처 없음 등)은 묶지도 내리지도 않는다 — 예전 순서 그대로(리뷰 12-14) */
  const callGrp = (x) => {
    if(!isTm2(x.m) || (x.st !== 'todo' && x.st !== 'again')) return 0;
    const base = x.atts.length ? x.atts : x.prev;
    return interestOf(base) === 'negative' ? 2 : base.some(a => isTmAtt(a, r)) ? 1 : 0;   // 전화 기록 판정 정본(문자·메일 결과는 아님)
  };
  const late = (x) => (isTm2(x.m) && (x.st === 'wait' || x.st === 'done') ? 1 : 0);
  all.forEach(x => { x.grp = callGrp(x); });
  /* 전화 차수(TM)만 — 대표 전화(기업DB repOf)도 담당자 전화(peopleOf의 phone1·phone2, 카드 번호 칸과 같은 사람들)도 없는 곳은 맨 아래로(오너 12-14).
     메일만 있어도 번호 없음. 가장 바깥 기준이라 부정이라도 번호가 없으면 이 묶음으로 가고, 묶음 안은 아래 예전 순서 그대로. 순서만 바꾼다 */
  const telRound = (r.channel || 'TM') === 'TM';
  list.forEach(x => { x.noTel = telRound && !repOf(x.m.org_id).phone && !peopleOf(x.m).some(p => p.phone1 || p.phone2) ? 1 : 0; });
  list.sort((a, b) => a.noTel - b.noTel || needsFix(a) - needsFix(b) || late(a) - late(b) || a.grp - b.grp || ORDER[a.st] - ORDER[b.st]
    || othersCalling(a.m) - othersCalling(b.m)
    || (a.st === 'again' ? String(a.atts[0]?.at || '').localeCompare(String(b.atts[0]?.at || '')) : 0)
    || (a.st === 'wait' ? String(a.m.next_at || a.m.hold_until || '').localeCompare(String(b.m.next_at || b.m.hold_until || '')) : 0)
    || memberName(a.m).localeCompare(memberName(b.m)));

  const t = today();
  const todayAtts = CONTACT_ATTEMPTS.filter(a => a.round_id === r.id && String(a.at || '').startsWith(t));
  const mine = todayAtts.filter(a => a.by_email === currentUser?.email).length;
  /* 숫자 칩 — 전에는 카드 6장(3묶음)이 두세 줄을 차지해 명단이 화면 아래에서 시작했다(12-05 기획: 1440 336px·390 559px).
     한 줄 칩으로 줄이고, 칸마다의 설명(«지금 할 곳»과 «걸 차례»가 겹쳐 헷갈렸다, 11-25)은 칩에 대면 보이게 둔다 */
  const chip = (k, label, n, color, desc, on = stFil === k) => `<button type="button" class="ct-chip${on ? ' on' : ''}" onclick="setContactFil('${k}')" title="${escapeHtml(desc)}">
      ${label} <b${color ? ` style="color:${color}"` : ''}>${n}</b></button>`;
  const period = [r.date_from, r.date_to].filter(Boolean).join(' – ');
  const dday = r.date_to ? Math.round((new Date(r.date_to) - new Date(t)) / 86400000) : null;
  /* 차수 머리 단추 — 매일 쓰는 «메일»·«명단 채우기»·«스크립트»만 밖에 두고 나머지는 «⋯» 안(12-05 실측: 엑셀 30일 4일·담당 나누기 5일·
     명단 빼기 7일·고치기 6건·종료 4건). 엑셀을 맨 위에. 메뉴는 카드 «⋯»와 같은 틀(.ct-more) — 밖을 누르면 닫힌다 */
  const rid = escAttr(r.id);
  const mi = (on, label, title = '') => `<button type="button" class="ct-more-i" onclick="this.closest('details').removeAttribute('open');${on}"${title ? ` title="${escapeHtml(title)}"` : ''}>${label}</button>`;
  const roundMore = `<details class="ct-more ct-rmore"><summary title="엑셀로 받기·담당 나누기·명단 빼기·차수 고치기·차수 종료">⋯</summary><div class="ct-more-menu">
      ${mi(`exportRoundList('${rid}')`, '엑셀로 받기', '이 차수 명단 전체를 엑셀로 — 담당자·연락처·관심도·반응·메모')}
      ${mi('openAssign()', '담당 나누기·바꾸기', '분야별로 누가 맡을지 정하거나, 여러 곳을 골라 담당을 한 번에 바꿔요')}
      ${mi('openBulkRemove()', '명단 빼기', '여러 곳을 골라 한 번에 빼요')}
      ${mi(`openRoundEditor('${rid}')`, '차수 고치기')}
      ${mi(`toggleRoundClosed('${rid}')`, r.status === 'closed' ? '차수 다시 열기' : '차수 종료', r.status === 'closed' ? '다시 걸 수 있게 열어요' : '이 차수를 끝내요 — 기록은 그대로 남고, 왼쪽 목록에서는 «종료된 차수»로 접혀요')}
    </div></details>`;

  /* TM 작업 엑셀 «담당자별 받기» — 끝내지 않은 줄의 지금 담당(ownerOf)마다 한 줄. 파일 하나 = 한 사람 몫(오늘 할당도 그 사람 기준) */
  const tmOwners = [...new Set(membersOf(r.id).filter(m => !String(m.closed_at || '').trim()).map(ownerOf))].sort((a, b) => a.localeCompare(b, 'ko'));
  const tmOwnerItems = tmOwners.length > 1 ? `<div class="ct-more-h">TM 작업 엑셀 — 담당자별 받기</div>${tmOwners.map(o => mi(`exportTmSheet('${rid}',{owner:'${escAttr(o)}'})`, escapeHtml(o), `${o} 담당 줄만 — 앞 170곳이 오늘 할당`)).join('')}` : '';
  el.innerHTML = `
    <div class="ct-rhead">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <div style="font-size:var(--fs-15);font-weight:700">${escapeHtml(r.name)}</div>
        <span class="pill p-gray">${escapeHtml(evLabel(r.event_id))}</span>
        ${goalIsExh(r) ? `<span class="pill p-green" title="목표 달성 = 이 행사 전시 참가기업 등록">목표 전시 참가기업 등록</span>` : r.goal ? `<span class="pill p-green">목표 ${escapeHtml(r.goal)}</span>` : ''}
        ${period ? `<span style="font-size:var(--fs-11);color:var(--i4)">${escapeHtml(period)}${dday !== null ? ` · ${dday >= 0 ? `D-${dday}` : '기간 지남'}` : ''}</span>` : ''}
        ${r.status === 'closed' ? '<span class="pill p-gray">종료된 차수</span>' : ''}
        <span class="ct-rbtns" style="margin-left:auto;display:flex;gap:5px">
          ${/^https?:\/\//.test(r.script_url || '') ? `<a class="btn bs" href="${escapeHtml(r.script_url)}" target="_blank" rel="noopener" title="통화 스크립트를 새 창으로 열어요 — 링크는 «차수 고치기»에서 바꿔요">📄 스크립트</a>` : ''}
          <button class="btn bs" onclick="openRoundMail('${rid}')" title="명단에 기업마다 한 통씩 — 보낸 것은 DM 기록으로 남아요">✉ 메일 보내기</button>
          <button class="btn bs bp" onclick="openFillRound()">명단 채우기</button>
          <details class="ct-more ct-rmore"><summary class="btn bs" style="padding:5px 10px;line-height:normal;font-size:var(--fs-11);font-weight:500" title="오늘 TM 결과 엑셀 · TM 작업 엑셀 받기 · 엑셀 올리기">⬇ 오늘 TM 결과 내려받기</summary><div class="ct-more-menu">
            ${mi(`exportTodayTm('${rid}','all')`, '전체 담당자')}${mi(`exportTodayTm('${rid}','mine')`, '내 기록만', '화면 «내 기록 N건»과 같은 기준 — 내가 남긴 기록만')}
            <div class="ct-more-h">엑셀로 TM 하기</div>${mi(`exportTmSheet('${rid}')`, 'TM 작업 엑셀 받기', '끝내지 않은 명단을 엑셀로 — 결과·통화한 사람·통화일시·메모·다음 연락일만 채우면 «요약» 시트가 저절로 세요. 담당마다 앞 170곳이 «오늘 할당»')}${tmOwnerItems}${mi(`openTmUpload('${rid}')`, '엑셀 올리기', '채운 TM 작업 엑셀(여러 개)을 한 번에 기록으로 올려요 — 올린 기록은 «내 기록만»에는 안 잡혀요')}</div></details>
          ${roundMore}
        </span>
      </div>
      ${r.purpose ? `<div class="ct-purpose" style="font-size:var(--fs-11_5);color:var(--i3);margin-top:4px">${escapeHtml(r.purpose)}</div>` : ''}
      <div class="ct-chips">
        ${chip('all', '전체', `${all.length}<span class="ct-chip-of"> · 연락함 ${contactedN}</span>`, '', `연락함 ${contactedN} · 안 함 ${all.length - contactedN}`)}
        ${chip('now', `지금 ${verb} 곳`, cnt.todo + cnt.again, '', '처음 걸 곳 + 다시 걸 곳을 함께 봐요')}
        ${chip('todo', `처음 ${verb} 곳`, cnt.todo, 'var(--a)', `처음 ${verb} 곳 — 이 차수에서 아직 한 번도 연락 안 함`)}
        ${chip('again', `다시 ${verb} 곳`, cnt.again, 'var(--am)', `다시 ${verb} 곳 — 연락했는데 안 끝남 · 다시 할 날이 됨`)}
        ${chip('wait', '기다리는 곳', cnt.wait, '', '기다리는 곳 — 다음 연락일·부재중 재시도 시각 전')}
        ${chip('done', '끝난 곳', cnt.done, '', `끝난 곳 — 목표 달성 ${goalN} · 부정·끝냄 ${cnt.done - goalN}`)}
        ${chip('goal', '목표 달성', `${goalN}<span class="ct-chip-of"> / ${all.length}</span>`, 'var(--g)', escapeHtml(r.goal || '목표') + ' 이룬 곳')}
        <span class="ct-sync">
          <span>오늘 기록 ${todayAtts.length}건 · 내 기록 ${mine}건</span>
          <span class="ct-keyhint" title="입력칸 밖에서 숫자 키를 누르면 파란 테두리 카드에 그 반응을 남겨요 — 카드를 누르면 그 카드로 바뀌어요">단축키 1~${mainReactions(r.channel || 'TM').length} = 테두리 카드</span>
          <span title="팀원이 남긴 기록을 30초마다 받아 와요">${lastSync ? `${escapeHtml(lastSync)} 받아 옴` : ''}
            <a href="javascript:void(0)" onclick="syncContactNow()" style="color:var(--a);margin-left:4px">지금 받기</a></span></span>
      </div>
      <div class="ct-filt" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;font-size:var(--fs-11);color:var(--i4)">
        ${sources.length > 1 ? `<select onchange="setContactSrc(this.value)" style="font-size:var(--fs-11);padding:3px 4px;border:1px solid ${srcFil ? 'var(--a)' : 'var(--i6)'};border-radius:var(--rs);color:${srcFil ? 'var(--a)' : 'var(--i2)'}">
          <option value="">명단 전체</option>${sources.map(x => `<option${x === srcFil ? ' selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select>` : ''}
        <select onchange="setContactOwner(this.value)" title="분야별로 나눠 맡은 몫만 봐요 — «담당 나누기»로 정해요" style="font-size:var(--fs-11);padding:3px 4px;border:1px solid ${ownFil ? 'var(--a)' : 'var(--i6)'};border-radius:var(--rs);color:${ownFil ? 'var(--a)' : 'var(--i2)'}">
          <option value="">담당 전체</option>
          <option value="__me"${ownFil === '__me' ? ' selected' : ''}>내 담당 (${ownN('__me')})</option>
          ${owners.map(o => `<option value="${escapeHtml(o)}"${o === ownFil ? ' selected' : ''}>${escapeHtml(o)} (${ownN(o)})</option>`).join('')}
          <option value="__none"${ownFil === '__none' ? ' selected' : ''}>담당 없음 (${ownN('__none')})</option></select>
        <span class="ct-ints" style="display:inline-flex;flex-wrap:wrap;gap:3px;align-items:center" title="마지막으로 남긴 관심 반응으로 거른다(부재중은 마지막 기록이 부재중인 곳 · 관심 기록 없음에는 부재중만 있는 곳도 들어가요) — 누르면 상태와 상관없이 그 기업을 다 봐요. 다시 누르면 풀려요">
          ${[...Object.entries(INTEREST), ['none', '관심 기록 없음'], ['noanswer', REACTIONS.noanswer.label]].map(([k, l]) => { const on = intFil === k, neg = k === 'negative';
            return `<button type="button" class="btn bs" onclick="setContactInt('${on ? '' : k}')" style="padding:2px 7px;font-size:var(--fs-11);white-space:nowrap;${on ? `background:${neg ? 'var(--re)' : 'var(--a)'};color:#fff;border-color:transparent` : neg ? 'color:var(--re)' : ''}">${l} <b>${intN(k)}</b></button>`; }).join('')}
        </span>
        <button type="button" class="btn bs ct-deal-fil${dealFil ? ' on' : ''}" onclick="setContactDealFil(${dealFil ? 'false' : 'true'})" title="이야기가 잘돼 «상담 중»으로 표시한 곳 — 누르면 상태와 상관없이 다 봐요. 다시 누르면 풀려요">💬 ${DEAL} <b>${dealN}</b></button>
        ${intFil === 'negative' && list.some(x => !x.dnc) ? `<button class="btn bs" style="color:var(--re);border-color:var(--re)" onclick="moveToDnc([${list.filter(x => !x.dnc).map(x => `'${escAttr(x.m.id)}'`).join(',')}])" title="부정인 곳을 모두 «연락 안 함» 명단으로 옮겨요">🚫 이 ${list.filter(x => !x.dnc).length}곳 연락 안 함으로</button>` : ''}
        <a href="javascript:void(0)" onclick="setContactFil('${stFil === 'dnc' ? 'now' : 'dnc'}')" style="color:${stFil === 'dnc' ? 'var(--a)' : 'var(--re)'};font-weight:600" title="부정 등으로 더 연락하지 않기로 한 곳 — 다른 목록에서는 빠져요">${stFil === 'dnc' ? '← 명단으로 돌아가기' : `🚫 연락 안 함 ${dncN}`}</a>
        <label title="끝나지 않은 곳 중 오늘 아무도 기록을 남기지 않은 곳 — 켜면 처음·다시·기다리는 곳을 다 봐요" style="display:flex;align-items:center;gap:3px;cursor:pointer;color:${notTodayFil ? 'var(--a)' : 'var(--i3)'};font-weight:${notTodayFil ? 600 : 400}"><input type="checkbox" ${notTodayFil ? 'checked' : ''} onchange="setContactNotToday(this.checked)" style="margin:0">오늘 안 한 곳 ${notTodayN}</label>
        ${missN ? `<label style="display:flex;align-items:center;gap:3px;cursor:pointer;color:${missFil ? 'var(--am)' : 'var(--i3)'}"><input type="checkbox" ${missFil ? 'checked' : ''} onchange="setContactMiss(this.checked)" style="margin:0">미연결 ${limit}번 이상 이어진 곳 ${missN}</label>` : ''}
        ${missFil && list.length ? `<button class="btn bs" onclick="openRoundMail('${escAttr(r.id)}',null,[${list.map(x => `'${escAttr(x.m.id)}'`).join(',')}])" title="전화가 안 닿는 곳 — 메일로 넘긴다">✉ 이 ${list.length}곳에 메일</button>` : ''}
      </div>
    </div>
    <div class="sec-rows" style="display:flex;flex-direction:column;gap:7px">
      ${!all.length
        ? `<div class="empty" style="height:auto;padding:40px 10px"><p style="font-size:var(--fs-12)">이 차수에 아직 명단이 없어요</p>
             <button class="btn bp bs" onclick="openFillRound()">명단 채우기</button></div>`
        : !list.length
          ? `<div class="empty" style="height:auto;padding:30px 10px"><p style="font-size:var(--fs-12)">${stFil === 'dnc' ? '연락 안 함으로 옮긴 곳이 없어요 — 부정인 곳에서 «연락 안 함으로»를 누르면 여기로 와요' : q ? '찾는 곳이 없어요' : stFil === 'now' ? `지금 ${verb} 곳이 없어요 — 기다리는 곳·끝난 곳·전체를 눌러 보세요` : '해당하는 곳이 없어요'}</p></div>`
          : (stFil === 'dnc' ? `<div style="font-size:var(--fs-11_5);color:var(--re);font-weight:600">🚫 연락 안 함 ${list.length}곳 — 이 행사에서는 더 연락하지 않아요</div>` : '')
            + (list.slice(0, showLimit).some(x => isDeal(x.m)) ? ownerList(r) : '')   // 상담 메모의 담당 칸 후보 — 카드마다 만들지 않고 한 번
            + (() => { const isNeg = (x) => isTm2(x.m) && x.grp === 2 && !needsFix(x) && !x.noTel, negN = list.filter(isNeg).length, first = list.findIndex(isNeg);   // 부정 묶음 앞에 얇은 구분 줄 하나(접지 않는다)
                const telN = list.filter(x => x.noTel).length, telFirst = list.findIndex(x => x.noTel);   // 번호 없는 묶음 앞에도 하나(접지 않는다)
                return list.slice(0, showLimit).map((x, i) => (negN && i === first
                  ? `<div class="ct-grp-div" title="«2차 TM» 줄 중 마지막 관심 반응이 부정인 곳(2차 기록이 없으면 1차 기록으로) — 처음 통화·재통화 뒤로 내렸어요. 2차 기록을 남기면 그 결과로 자리가 바뀌어요">부정 ${negN}곳 — 아래</div>` : '')
                  + (telN && i === telFirst
                  ? `<div class="ct-grp-div ct-grp-tel" title="기업DB 대표 전화도, 담당자 전화도 없는 곳(메일만 있는 곳 포함) — 걸 번호가 없어 맨 아래로 내렸어요. 번호를 적으면 제자리로 올라가요">전화번호 없음 ${telN}곳 — 아래</div>` : '') + card(r, x)).join(''); })()
            + (list.length > showLimit ? `<button class="btn" style="align-self:center" onclick="contactShowMore()">${list.length - showLimit}곳 더 보기</button>` : '')}
    </div>`;
  markCur();
  pruneDealDrafts();
}

/* ══════════════════════════════════════════
   행사 전체 컨택 — 한 행사의 모든 차수를 한눈에
   탭 «전체 기업»: 기업마다 한 줄(연락 전도), 누르면 그 자리에서 카드가 펼쳐져 결과를 남긴다(12-16 오너 «기록까지»)
   탭 «차수별»: 명단·연락함·지금 할 곳·목표 달성 / 탭 «연락 기록»: 모든 기록(최근 것부터).
   «연락 기록»에서 기업을 누르면 그 차수 명단의 줄로 간다(openRoundMember).
══════════════════════════════════════════ */
let evAll = null;                  // 보고 있는 행사 key — 있으면 차수 대신 행사 전체를 보인다
let evAllRound = '';               // 기록 거르기 — 차수
let evAllReact = '';               // 기록 거르기 — 반응
let evAllLimit = 200;
let evAllBy = '';                  // 기록 거르기 — 블룸 담당자(건 사람)
let evAllCh = '';                  // 기록 거르기 — 채널(TM·DM…)
let evAllView = 'list';            // 연락 기록 보기 — 'list' 기록순 | 'company' 기업별
let evAllLast = null;   // 마지막으로 그린 기업별 묶음 — 엑셀로 받기에 그대로 쓴다
export function exportEvAllCoXlsx(){
  if(!evAllLast || !window.XLSX){ alert('엑셀 도구를 불러오지 못했어요. 새로고침 후 다시 해 주세요.'); return; }
  const { k, coRows, mById } = evAllLast;
  const line = (a, many) => `${String(a.at || '').slice(0, 10)} ${many ? `[${roundById(a.round_id)?.name || ''}] ` : ''}${a.channel || ''} ${REACTIONS[a.reaction]?.label || a.reaction || ''}${a.by_name ? ` (${a.by_name})` : ''}${[a.contact_name, a.note].filter(Boolean).length ? ' — ' + [a.contact_name, a.note].filter(Boolean).join(' · ') : ''}`;
  /* 기업 옆 기업DB 대표 전화·대표 메일(12-09) */
  const rows = [['기업', '대표 전화', '대표 메일', '차수', '건', '마지막 연락', '마지막 반응', '담당', '연락 내용(최근 먼저)']];
  coRows.forEach(xs => { const a0 = xs[0], m = mById.get(a0.member_id), rep = repOf(m ? m.org_id : a0.org_id);
    rows.push([m ? memberName(m) : coName(a0.org_id) || '', rep.phone, rep.email, [...new Set(xs.map(a => roundById(a.round_id)?.name).filter(Boolean))].join(', '),
      xs.length, String(a0.at || '').slice(0, 10), REACTIONS[a0.reaction]?.label || a0.reaction || '',
      [...new Set(xs.map(a => a.by_name).filter(Boolean))].join(', '), xs.map(a => line(a, manyRounds(xs))).join(String.fromCharCode(10))]); });
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 28 }, { wch: 14 }, { wch: 24 }, { wch: 22 }, { wch: 6 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 90 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '기업별 연락 기록');
  const name = [evLabel(k), '연락기록_기업별', evAllBy, evAllCh, today()].filter(Boolean).join('_').replace(/[<>:"|?*\/]/g, '');
  XLSX.writeFile(wb, `${name}.xlsx`);
}
const manyRounds = (xs) => new Set(xs.map(a => a.round_id)).size > 1;   // 한 기업의 기록이 여러 차수에 걸치면 줄마다 차수 이름을 붙인다
export function setEvAllView(v){ evAllView = v === 'company' ? 'company' : 'list'; evAllLimit = 200; renderToday(); }
let evAllTab = 'orgs';              // 'orgs' 전체 기업 | 'rounds' 차수별 | 'log' 연락 기록
export function setEvAllTab(t){ evAllTab = ['rounds', 'log'].includes(t) ? t : 'orgs'; renderToday(); }
export const eventAllOn = () => !!evAll;   // 위쪽 + 단추(crm-tab.js crmAdd) — 행사 전체에서는 «명단 채우기»가 아니라 «차수 만들기»
export function pickEventAll(k){
  evAll = k; evAllRound = ''; evAllReact = ''; evAllBy = ''; evAllCh = ''; evAllLimit = 200;
  evAllTab = 'orgs'; evF = emptyOrgFilter(); closeEvOrg(); evLimit = EV_PAGE;
  window.switchCV?.('today');
  renderRoundNav(); renderToday();
}
export function setEvAllFil(kind, v){
  if(kind === 'round') evAllRound = v; else if(kind === 'by') evAllBy = v; else if(kind === 'ch') evAllCh = v; else evAllReact = v;
  evAllLimit = 200; renderToday();
}
export function evAllMore(){ evAllLimit += 200; renderToday(); }

function renderEventAll(el){
  const k = evAll;
  const rounds = CONTACT_ROUNDS.filter(r => r.event_id === k);
  const addLbl = document.getElementById('crm-add-lbl');
  if(addLbl && crmV === 'today') addLbl.textContent = '차수 만들기';
  const rids = new Set(rounds.map(r => r.id));
  const q = ((document.getElementById('crm-q') || {}).value || '').toLowerCase().split(/\s+/).filter(Boolean);
  const rows = evAllTab !== 'rounds' ? [] : rounds.map(r => {
    const all = membersOf(r.id).map(m => { const atts = attemptsOf(m.id); return { m, atts, cur: phaseAttempts(m, atts).cur, st: memberState(m, atts) }; });
    /* 연락함 = 이번 차수 기록이 있는 곳(«2차 TM» 줄은 2차) — 차수 머리 «연락함» 칩·담당자 비교 요약과 같은 기준(12-14) */
    return { r, n: all.length, contacted: all.filter(x => x.cur.length).length,
      now: all.filter(x => x.st === 'todo' || x.st === 'again').length,
      goal: all.filter(x => isGoal(x.m)).length, atts: all.reduce((s, x) => s + x.atts.length, 0) };
  });
  const tot = rows.reduce((s, x) => ({ n: s.n + x.n, contacted: s.contacted + x.contacted, now: s.now + x.now, goal: s.goal + x.goal, atts: s.atts + x.atts }),
    { n: 0, contacted: 0, now: 0, goal: 0, atts: 0 });
  const orgN = orgCountOf([...rids]);
  const mById = new Map(ROUND_MEMBERS.filter(m => rids.has(m.round_id)).map(m => [m.id, m]));
  const evAtts = CONTACT_ATTEMPTS.filter(a => rids.has(a.round_id));
  const atts = evAtts
    .filter(a => !evAllRound || a.round_id === evAllRound)
    .filter(a => !evAllReact || a.reaction === evAllReact)
    .filter(a => !evAllBy || callerOf(a) === evAllBy)   // 건 사람 정본 — 보고 «담당자별»과 같은 이름
    .filter(a => !evAllCh || (a.channel || '') === evAllCh)
    .filter(a => {
      if(!q.length) return true;
      const m = mById.get(a.member_id);
      const hay = [m ? memberName(m) : coName(a.org_id), a.contact_name, a.note, a.by_name, a.channel].filter(Boolean).join(' ').toLowerCase();
      return q.every(w => hay.includes(w));
    })
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  const reacts = [...new Set(evAtts.map(a => a.reaction).filter(Boolean))];
  const bys = [...new Set(evAtts.map(callerOf))].sort();
  const chs = [...new Set(evAtts.map(a => a.channel).filter(Boolean))].sort();
  /* 기업별 — 거른 기록을 기업(org_id)마다 묶는다, 최근 연락한 곳 먼저. 전에는 명단 줄마다 묶어 두 차수에 든 기업이 두 줄이었다(12-16) */
  const byCo = new Map();
  atts.forEach(a => { const key = attemptOrgKey(a, mById); if(!byCo.has(key)) byCo.set(key, []); byCo.get(key).push(a); });
  const coRows = [...byCo.values()];
  evAllLast = { k, coRows, mById };
  const evOrgs = evAllTab === 'orgs' ? renderEvOrgs(k, rounds) : null;
  const th = 'text-align:left;padding:5px 8px;font-size:var(--fs-11);color:var(--i4);font-weight:600;border-bottom:1px solid var(--i7);white-space:nowrap';
  const tdc = 'padding:5px 8px;font-size:var(--fs-12);border-bottom:1px solid var(--i8)';
  const num = (v, c) => `<td style="${tdc};text-align:right${c ? `;color:${c}` : ''}">${v}</td>`;
  const sel = (kind, cur, opts, all) => `<select onchange="setEvAllFil('${kind}',this.value)" style="font-size:var(--fs-11);padding:3px 4px;border:1px solid ${cur ? 'var(--a)' : 'var(--i6)'};border-radius:var(--rs);color:${cur ? 'var(--a)' : 'var(--i2)'}">
      <option value="">${all}</option>${opts.map(([v, l]) => `<option value="${escapeHtml(v)}"${v === cur ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`;

  el.innerHTML = `
    <div style="padding:12px 16px;border-bottom:1px solid var(--i7);background:var(--W)">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <div style="font-size:var(--fs-15);font-weight:700">행사 전체 컨택</div>
        <span class="pill p-gray">${escapeHtml(evLabel(k))}</span>
        <span style="font-size:var(--fs-11);color:var(--i4)">차수 ${rounds.length} · 기업 ${orgN}곳 · 기록 ${evAtts.length}건</span>
        <button class="btn bs" style="margin-left:auto" onclick="exportContactFullDb('${escAttr(k)}')" title="이 행사 모든 차수의 컨택을 엑셀 한 파일로 — 기업 단위 · 컨택 기록 전체 · 담당자 단위 · 요약">컨택 전체 다운로드</button>
      </div>
      <div style="display:inline-flex;gap:4px;margin-top:10px">${[['orgs', `전체 기업 (${orgN})`], ['rounds', `차수별 (${rounds.length})`], ['log', `연락 기록 (${evAtts.length})`]].map(([t, l]) =>
        `<button class="btn bs${evAllTab === t ? ' bp' : ''}" onclick="setEvAllTab('${t}')">${l}</button>`).join('')}</div>
      ${evAllTab === 'orgs' ? evOrgs.head : evAllTab === 'rounds' ? `<div style="overflow-x:auto;margin-top:10px">
        <table style="width:100%;border-collapse:collapse">
          <thead><tr><th style="${th}">차수</th><th style="${th}">담당</th><th style="${th};text-align:right">명단</th><th style="${th};text-align:right">연락함</th>
            <th style="${th};text-align:right">지금 할 곳</th><th style="${th};text-align:right">목표 달성</th><th style="${th};text-align:right">기록</th></tr></thead>
          <tbody>${rows.map(x => `<tr style="cursor:pointer;${x.r.status === 'closed' ? 'opacity:.55' : ''}" onclick="pickRound('${escAttr(x.r.id)}')" title="이 차수로 가기">
            <td style="${tdc}"><span class="pill p-gray" style="padding:1px 5px;margin-right:4px">${escapeHtml(x.r.channel || 'TM')}</span>${escapeHtml(x.r.name || '(이름 없음)')}${x.r.status === 'closed' ? ' <span style="color:var(--i4);font-size:var(--fs-10_5)">종료</span>' : ''}</td>
            <td style="${tdc};color:var(--i3)">${escapeHtml(repLabel(x.r.owner))}</td>
            ${num(x.n)}${num(x.contacted)}${num(x.now, 'var(--a)')}${num(x.goal, 'var(--g)')}${num(x.atts)}</tr>`).join('')}
            <tr style="font-weight:700"><td style="${tdc}">합계</td><td style="${tdc}"></td>${num(tot.n)}${num(tot.contacted)}${num(tot.now)}${num(tot.goal)}${num(tot.atts)}</tr>
          </tbody>
        </table>
      </div>` : `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;font-size:var(--fs-11);color:var(--i4)">
        ${sel('round', evAllRound, rounds.map(r => [r.id, r.name || '(이름 없음)']), '차수 전체')}
        ${sel('react', evAllReact, reacts.map(x => [x, REACTIONS[x]?.label || x]), '반응 전체')}
        ${sel('by', evAllBy, bys.map(x => [x, x]), '담당자 전체')}
        ${sel('ch', evAllCh, chs.map(x => [x, x]), 'TM·DM 전체')}
        <span>기록 ${atts.length}건${evAllView === 'company' ? ` · ${coRows.length}곳` : ''}</span>
        <span style="margin-left:auto;display:inline-flex;gap:4px">${[['list', '기록순'], ['company', '기업별']].map(([v, l]) =>
          `<button class="btn bs${evAllView === v ? ' bp' : ''}" onclick="setEvAllView('${v}')">${l}</button>`).join('')}
          ${evAllView === 'company' ? '<button class="btn bs" onclick="exportEvAllCoXlsx()">엑셀로 받기</button>' : ''}</span>
      </div>`}
    </div>
    ${evAllTab === 'orgs' ? evOrgs.body : evAllTab !== 'log' ? '' : `<div class="sec-rows">
      ${!atts.length ? `<div class="empty" style="height:auto;padding:30px 10px"><p style="font-size:var(--fs-12)">${evAtts.length ? '해당하는 기록이 없어요' : '이 행사에 아직 연락 기록이 없어요'}</p></div>`
        : evAllView === 'company' ? `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;background:var(--W)">
          <thead><tr><th style="${th}">기업</th><th style="${th}">차수</th><th style="${th};text-align:right">건</th><th style="${th}">마지막</th><th style="${th}">마지막 반응</th><th style="${th}">담당</th><th style="${th}">연락 내용(최근 먼저)</th></tr></thead>
          <tbody>${coRows.slice(0, evAllLimit).map(xs => {
            const a0 = xs[0], m = mById.get(a0.member_id);
            return `<tr>
              <td style="${tdc};font-weight:600;vertical-align:top">${m ? `<a href="javascript:void(0)" onclick="openRoundMember('${escAttr(m.id)}')" style="color:var(--i1)" title="그 차수 명단에서 보기">${escapeHtml(memberName(m))}</a>` : escapeHtml(coName(a0.org_id) || '')}</td>
              <td style="${tdc};color:var(--i3);vertical-align:top">${escapeHtml([...new Set(xs.map(a => roundById(a.round_id)?.name).filter(Boolean))].join(', '))}</td>
              <td style="${tdc};text-align:right;vertical-align:top">${xs.length}</td>
              <td style="${tdc};color:var(--i4);white-space:nowrap;vertical-align:top">${escapeHtml(String(a0.at || '').slice(0, 10))}</td>
              <td style="${tdc};vertical-align:top"><span class="pill ${REACTIONS[a0.reaction]?.cls || 'p-gray'}">${escapeHtml(REACTIONS[a0.reaction]?.label || a0.reaction || '')}</span></td>
              <td style="${tdc};white-space:nowrap;vertical-align:top">${escapeHtml([...new Set(xs.map(a => a.by_name).filter(Boolean))].join(', '))}</td>
              <td style="${tdc};color:var(--i3);line-height:1.6">${xs.map(a => escapeHtml(`${String(a.at || '').slice(5, 10)} ${manyRounds(xs) ? `[${roundById(a.round_id)?.name || ''}] ` : ''}${a.channel || ''} ${REACTIONS[a.reaction]?.label || ''}${a.by_name ? ` (${a.by_name})` : ''}${[a.contact_name, a.note].filter(Boolean).length ? ' — ' + [a.contact_name, a.note].filter(Boolean).join(' · ') : ''}`)).join('<br>')}</td></tr>`;
          }).join('')}</tbody></table></div>
          ${coRows.length > evAllLimit ? `<div style="text-align:center;margin-top:8px"><button class="btn" onclick="evAllMore()">${coRows.length - evAllLimit}곳 더 보기</button></div>` : ''}`
        : `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;background:var(--W)">
          <thead><tr><th style="${th}">언제</th><th style="${th}">기업</th><th style="${th}">차수</th><th style="${th}">채널</th><th style="${th}">반응</th><th style="${th}">누가</th><th style="${th}">받은 사람 · 메모</th></tr></thead>
          <tbody>${atts.slice(0, evAllLimit).map(a => {
            const m = mById.get(a.member_id);
            const rr = roundById(a.round_id);
            return `<tr>
              <td style="${tdc};color:var(--i4);white-space:nowrap">${escapeHtml(String(a.at || '').slice(0, 16))}</td>
              <td style="${tdc};font-weight:600">${m ? `<a href="javascript:void(0)" onclick="openRoundMember('${escAttr(m.id)}')" style="color:var(--i1)" title="그 차수 명단에서 보기">${escapeHtml(memberName(m))}</a>` : escapeHtml(coName(a.org_id) || '')}</td>
              <td style="${tdc};color:var(--i3)">${escapeHtml(rr?.name || '')}</td>
              <td style="${tdc}">${escapeHtml(a.channel || '')}</td>
              <td style="${tdc}"><span class="pill ${REACTIONS[a.reaction]?.cls || 'p-gray'}">${escapeHtml(REACTIONS[a.reaction]?.label || a.reaction || '')}</span></td>
              <td style="${tdc};white-space:nowrap">${escapeHtml(a.by_name || '')}</td>
              <td style="${tdc};color:var(--i3)">${escapeHtml([a.contact_name, a.note].filter(Boolean).join(' · '))}</td></tr>`;
          }).join('')}</tbody></table></div>
          ${atts.length > evAllLimit ? `<div style="text-align:center;margin-top:8px"><button class="btn" onclick="evAllMore()">${atts.length - evAllLimit}건 더 보기</button></div>` : ''}`}
    </div>`}`;
}

/* ══════════════════════════════════════════
   행사 전체 컨택 › 전체 기업 — 기업마다 한 줄, 누르면 그 자리에서 카드(12-16 C안)
   묶기·상태·정렬은 domain/contact-org-rows.js. 카드는 차수 화면과 같은 card() — 기록은 고른 명단 줄 하나에만 남는다.
   한꺼번에 하는 단추(메일 보내기·명단 채우기)는 두지 않는다 — 수천 곳에 한 번에 나가는 사고를 막는다.
══════════════════════════════════════════ */
const EV_PAGE = 150;
let evF = emptyOrgFilter();        // 거르기 { st, round, owner, int }
let evOpen = '';                   // 펼친 기업(org_id) — 한 번에 하나
let evPicked = '';                 // 펼친 기업에서 결과를 남길 명단 줄 id
let evKeep = null;                 // 마지막으로 그린 순서 — 카드를 펼친 동안 이 자리를 지킨다
let evLimit = EV_PAGE;
let evAnchor = '';                 // 다시 그릴 때 화면 높이를 지킬 줄
let evQ = '';                      // 마지막 검색어 — 바뀌면 접고 다시 세운다
let evRowsNow = [];                // 마지막으로 만든 기업 줄(거르기 전)
const evRowEl = (org) => document.getElementById('ev-' + org);

/* 이 행사의 명단 줄 → 기업 줄 */
function evOrgRows(rounds){
  const ri = new Map(rounds.map((r, i) => [r.id, { r, i }]));
  const attsBy = new Map();
  CONTACT_ATTEMPTS.forEach(a => { if(!attsBy.has(a.member_id)) attsBy.set(a.member_id, []); attsBy.get(a.member_id).push(a); });
  const coBy = new Map(coList().map(c => [String(c.key), c]));
  const cells = ROUND_MEMBERS.filter(m => ri.has(m.round_id)).sort((a, b) => ri.get(a.round_id).i - ri.get(b.round_id).i).map(m => {
    const { r } = ri.get(m.round_id), { cur, prev } = phaseAttempts(m, newestFirst(attsBy.get(m.id) || []));
    const goal = isGoal(m), st = memberState(m, cur, goal);
    return { m, r, cur, prev, st, goal, dnc: isDnc(m), owner: ownerOf(m), mine: isMeRep(m.assignee || r.owner, currentUser), until: st === 'wait' ? waitKey(m, cur) : '' };
  });
  const rows = buildOrgRows(cells, {
    interestOf,
    nameOf: (org, list) => coName(coBy.get(org)) || list[0].m.org_name || '(이름 없음)',
    /* 차수 명단의 «전화번호 없음»과 같은 기준 — 전화 차수에 든 곳인데 대표 전화도 담당자 전화도 없다 */
    noTelOf: (org, list) => list.some(c => (c.r.channel || 'TM') === 'TM') && !String(coBy.get(org)?.phone || '').trim()
      && !fullContacts(coBy.get(org)).some(p => !hasLeft(p) && !isWalkInOnly(p) && (p.phone1 || p.phone2)),
  });
  rows.forEach(x => {
    x.co = coBy.get(x.org) || null;
    x.deal = x.cells.some(c => isDeal(c.m));
    x.calling = x.cells.map(c => ({ c, call: callingOf(c.m) })).find(y => y.call && !y.call.me) || null;
  });
  return rows;
}

/* 펼친 카드를 접는다 — 담당자 칸·안 고친 «담당·표시» 칸은 닫아 둔다(열린 채면 팀원 기록 받기가 멈춘다). 쓰던 메모는 남는다 */
function closeEvOrg(){
  if(evPicked){
    delete personForm[evPicked];
    if(editOpen.has(evPicked) && !editDirty(evPicked)) editOpen.delete(evPicked);
  }
  evOpen = ''; evPicked = '';
}
function openEvOrg(org, mid = ''){
  const x = evRowsNow.find(y => y.org === org);
  if(!x) return;
  const was = activeMid;
  if(evOpen !== org) closeEvOrg();
  evOpen = evAnchor = org;
  evPicked = activeMid = pickLine(x.cells, mid).m.id;   // 펼친 동안 고정 — 결과를 남겨 그 줄이 끝나도 카드가 다른 차수로 바뀌지 않게
  renderToday();
  if(was && was !== activeMid) noteLeftDraft(was);
}
export function toggleEvOrg(org, e){
  if(evOpen !== org) openEvOrg(org);
  else { const was = evPicked; closeEvOrg(); renderToday(); noteLeftDraft(was); }
  if(e && e.detail === 0) evRowEl(org)?.querySelector('button')?.focus();   // 키보드로 눌렀으면 손이 있던 자리로
}
export function pickEvLine(org, mid){ openEvOrg(org, mid); }
/* «쓰던 글로 가기» — 접은 카드를 다시 펼친다. 거르기에 가려졌거나 «더 보기» 아래여도 펼친 줄은 늘 그린다 */
function openEvLine(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(m) openEvOrg(String(m.org_id), mid);
}
export function setEvOrgFil(kind, v){
  evF = { ...evF, [kind]: v }; evLimit = EV_PAGE;
  closeEvOrg(); renderToday();
}
export function evOrgsMore(){ evLimit += EV_PAGE; renderToday(); }

const EV_ST = { todo: '처음 걸 차례', again: '다시 걸 차례', wait: '기다림', done: '끝남' };
const evRound = (r) => `${r.channel || 'TM'} · ${r.name || '(이름 없음)'}`;
function evRow(x){
  const on = evOpen === x.org, l = x.last, o = escAttr(x.org);
  const st = x.dnc ? ['p-red', `🚫 ${DNC}`] : x.goal ? ['p-green', '끝남 · 목표 달성'] : [STATES[x.st].cls, EV_ST[x.st] + (x.until ? ` · ${waitLabel(x.until)}부터` : '')];
  return `<div class="ev-row${on ? ' on' : ''}${x.neg ? ' neg' : ''}" id="ev-${escapeHtml(x.org)}" onclick="toggleEvOrg('${o}',event)">
    <div class="ev-c-nm"><button type="button" class="ev-nm" aria-expanded="${on}">${on ? '▾' : '▸'} ${escapeHtml(x.name)}</button>
      ${x.deal ? `<span class="pill p-purple">💬 ${DEAL}</span>` : ''}${x.noTel ? '<span class="ev-dim">번호 없음</span>' : ''}${x.calling ? `<span class="ev-call">📞 ${escapeHtml(x.calling.call.by)} 거는 중</span>` : ''}</div>
    <div class="ev-c-rd">${x.cells.map(c => `<span class="pill p-gray">${escapeHtml(evRound(c.r))}</span>`).join('')}</div>
    <div class="ev-c-ow">${x.owners.map(n => `<span>${escapeHtml(n)}</span>`).join('')}</div>
    <div class="ev-c-la">${l ? `${escapeHtml(String(l.at || '').slice(5, 10))} ${escapeHtml(l.channel || '')} ${escapeHtml(REACTIONS[l.reaction]?.label || l.reaction || '')} <span class="ev-dim">${escapeHtml(callerOf(l))}</span>`
      : `<span class="ev-dim">${x.prev.length ? '2차 연락 전' : '연락 전'}</span>`}</div>
    <div class="ev-c-in">${x.int ? `<span class="pill ${REACTIONS[x.int].cls}">${INTEREST[x.int]}</span>` : ''}</div>
    <div class="ev-c-st"><span class="pill ${st[0]}">${escapeHtml(st[1])}</span></div>
  </div>${on ? evCard(x) : ''}`;
}
/* 펼친 자리 — 차수 칩(여러 차수일 때 고르기) + 그 명단 줄의 카드 */
function evCard(x){
  const c = pickLine(x.cells, evPicked);
  evPicked = c.m.id;   // 고른 줄이 명단에서 빠졌으면 남은 줄로
  const mid = escAttr(c.m.id), o = escAttr(x.org), many = x.cells.length > 1;
  const l = x.last, other = x.calling && x.calling.c !== c ? x.calling : null;
  /* 다른 차수에서 방금(30분 안) 팀원이 연락했으면 — 카드는 그 줄의 기록만 보므로 여기서 알린다 */
  const recent = l && l.member_id !== c.m.id && l.by_email && l.by_email !== currentUser?.email
    && Date.now() - new Date(String(l.at).replace(' ', 'T')).getTime() < 30 * 60000;
  return `<div class="ev-open">
    <div class="ev-lines">${many ? `<b>결과를 남길 차수</b>${x.cells.map(y => `<button type="button" class="ct-chip${y === c ? ' on' : ''}" aria-pressed="${y === c}" onclick="pickEvLine('${o}','${escAttr(y.m.id)}')">${escapeHtml(evRound(y.r))}<span class="ct-chip-of">${escapeHtml(y.owner)} · ${EV_ST[y.st]}</span></button>`).join('')}`
      : `<span class="ev-dim">${escapeHtml(evRound(c.r))} · ${escapeHtml(c.owner)}</span>`}
      <a href="javascript:void(0)" class="ev-go" onclick="openRoundMember('${mid}')">차수 명단에서 보기</a></div>
    ${other ? `<div class="ct-note-am">📞 ${escapeHtml(other.call.by)} 님이 «${escapeHtml(other.c.r.name || '')}» 차수로 거는 중이에요</div>` : ''}
    ${recent ? `<div class="ct-note-am">${escapeHtml(callerOf(l))} 님이 «${escapeHtml(roundById(l.round_id)?.name || '')}» 차수로 ${escapeHtml(String(l.at).slice(11, 16))}에 연락했어요</div>` : ''}
    ${isDeal(c.m) ? ownerList(c.r) : ''}
    ${card(c.r, { m: c.m, atts: c.cur, prev: c.prev, st: c.st, dncElse: x.dnc && !c.dnc, feed: evFeed(x, c) })}
  </div>`;
}
/* 통화·메일 이력 한 줄기 — 이 행사·이 기업의 모든 차수, 최근 것부터. «2차 TM» 줄의 1차 기록은 카드처럼 접어 둔다 */
const EV_FEED = 5;
function evFeed(x, c){
  const key = 'ev:' + x.org, k = escAttr(key), me = currentUser?.email;
  const undoable = new Set(x.cells.map(y => y.cur[0]).filter(a => a && a.by_email === me).map(a => a.id));   // 줄마다 내가 남긴 마지막 기록
  const line = (a, live) => `<div class="ev-h">
      <b>${escapeHtml(String(a.at || '').slice(5, 16))}</b><span class="ev-h-r">${escapeHtml(roundById(a.round_id)?.name || '')}</span>
      <span>${escapeHtml(callerOf(a))} · ${escapeHtml(a.channel || '')}</span>
      <span class="pill ${REACTIONS[a.reaction]?.cls || 'p-gray'}">${escapeHtml(REACTIONS[a.reaction]?.label || a.reaction || '')}</span>
      <span class="ev-h-n">${escapeHtml([a.contact_name, a.note].filter(Boolean).join(' · '))}</span>
      ${live && a.member_id === c.m.id && a.by_email && a.by_email === me && savedEdit[c.m.id] !== a.id ? `<a href="javascript:void(0)" onclick="editContactSavedMemo('${escAttr(c.m.id)}','${escAttr(a.id)}')">메모 수정</a>` : ''}
      ${live && undoable.has(a.id) ? `<a href="javascript:void(0)" onclick="undoContactAttempt('${escAttr(a.id)}')">되돌리기</a>` : ''}</div>`;
  const all = histOpen.has(key), cur = all ? x.cur : x.cur.slice(0, EV_FEED);
  return `<div class="ev-feed">
    ${x.cur.length ? `<div class="ct-sub">통화·메일 이력 ${x.cur.length}건</div>${cur.map(a => line(a, true)).join('')}
      ${x.cur.length > EV_FEED ? `<a href="javascript:void(0)" class="ev-more" onclick="toggleContactHist('${k}')">${all ? '이력 접기' : `이력 ${x.cur.length - EV_FEED}건 더`}</a>` : ''}`
      : `<div class="ct-last ct-last-none">${x.prev.length ? '2차 연락 전 — 2차 기록이 아직 없어요' : '연락 전 — 아직 기록이 없어요'}</div>`}
    ${x.prev.length ? `<a href="javascript:void(0)" class="ct-prev" onclick="toggleContactPrev('${k}')">${prevOpen.has(key) ? '▴ 1차 기록 접기' : `▸ 1차 기록 ${x.prev.length}건`}</a>${prevOpen.has(key) ? x.prev.map(a => line(a, false)).join('') : ''}` : ''}
  </div>`;
}

function renderEvOrgs(k, rounds){
  const q = ((document.getElementById('crm-q') || {}).value || '').trim();
  if(q !== evQ){ evQ = q; evLimit = EV_PAGE; closeEvOrg(); }
  const rows = evRowsNow = evOrgRows(rounds);
  if(evOpen && !rows.some(x => x.org === evOpen)) closeEvOrg();
  /* 칩 숫자 = 차수·담당·관심도·검색으로 거른 뒤의 수 — 누른 칩과 목록이 어긋나지 않게 */
  const base = rows.filter(x => orgHit(x, { ...evF, st: 'all' }) && (!q || x.cells.some(c => matchQ(c.m, q, x.co))));
  const n = (st) => base.filter(x => orgHit(x, { ...evF, st })).length;
  const shown = new Set(base.filter(x => orgHit(x, evF)));
  const { list, keep } = orderRows(rows.filter(x => shown.has(x) || x.org === evOpen), evOpen ? evKeep : null);
  evKeep = keep;
  const chip = (st, label, color = '') => `<button type="button" class="ct-chip${evF.st === st ? ' on' : ''}" aria-pressed="${evF.st === st}" onclick="setEvOrgFil('st','${st}')">${label} <b${color ? ` style="color:${color}"` : ''}>${n(st)}</b></button>`;
  const sel = (kind, all, opts) => `<select class="ev-sel${evF[kind] ? ' on' : ''}" aria-label="${all}" onchange="setEvOrgFil('${kind}',this.value)"><option value="">${all}</option>${opts.map(([v, l]) => `<option value="${escapeHtml(v)}"${v === evF[kind] ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`;
  const owners = [...new Set(rows.flatMap(x => x.owners))].sort((a, b) => a.localeCompare(b, 'ko'));
  const ownN = (o) => rows.filter(x => (o === '__me' ? x.mine : x.owners.includes(o))).length;
  const at = list.findIndex(x => x.org === evOpen), lim = Math.max(evLimit, at + 1);
  const g = (i) => keep.get(list[i].org).g;
  const cnt = (v) => list.filter((x, i) => g(i) === v).length;
  const DIV = { 1: ['', '부정'], 2: [' ct-grp-tel', '전화번호 없음'] };
  const body = list.slice(0, lim).map((x, i) => (g(i) && (!i || g(i - 1) !== g(i)) ? `<div class="ct-grp-div${DIV[g(i)][0]}">${DIV[g(i)][1]} ${cnt(g(i))}곳 — 아래</div>` : '') + evRow(x)).join('');
  return {
    head: `<div class="ct-chips">${chip('all', '전체')}${chip('now', '지금 걸 곳')}${chip('todo', '처음 걸 차례', 'var(--a)')}${chip('again', '다시 걸 차례', 'var(--am)')}${chip('wait', '기다림')}${chip('done', '끝남')}${chip('goal', '목표 달성', 'var(--g)')}
        <span class="ct-sync"><span class="ct-keyhint">단축키 1~5 = 펼친 카드</span>
          <span title="팀원이 남긴 기록을 30초마다 받아 와요">${lastSync ? `${escapeHtml(lastSync)} 받아 옴` : ''}
            <a href="javascript:void(0)" onclick="syncContactNow()" style="color:var(--a)">지금 받기</a></span></span></div>
      <div class="ev-fil">${sel('round', '차수 전체', rounds.map(r => [r.id, evRound(r) + (r.status === 'closed' ? ' (종료)' : '')]))}
        ${sel('owner', '담당 전체', [['__me', `내 담당 (${ownN('__me')})`], ...owners.map(o => [o, `${o} (${ownN(o)})`])])}
        ${sel('int', '관심도 전체', [...Object.entries(INTEREST), ['none', '관심 기록 없음'], ['noanswer', REACTIONS.noanswer.label], ['deal', DEAL], ['dnc', DNC]])}
        <span class="ev-cnt">${shown.size}곳</span></div>`,
    body: `<div class="sec-rows ev-list">
      <div class="ev-hd"><span>기업</span><span>차수</span><span>담당</span><span>마지막 컨택</span><span>관심도</span><span>상태</span></div>
      ${body || `<div class="empty" style="height:auto;padding:30px 10px"><p style="font-size:var(--fs-12)">${rows.length ? '해당하는 기업이 없어요' : '이 행사 차수에 아직 명단이 없어요'}</p></div>`}
      ${list.length > lim ? `<button type="button" class="btn ev-page" onclick="evOrgsMore()">${list.length - lim}곳 더 보기</button>` : ''}</div>`,
  };
}

/* 기다림이 언제 풀리나 — 연락 자제일 › 다음 연락일 › 부재중 다시 걸 시각 */
function waitKey(m, atts){
  const t = today();
  if(m.hold_until && m.hold_until > t) return m.hold_until;
  if(m.next_at && m.next_at > t) return m.next_at;
  return retryAt(m, atts);
}
const waitLabel = (u) => (!u ? '' : u.length > 10 && u.slice(0, 10) === today() ? u.slice(11) : u.slice(5));
const waitUntil = (m, atts) => waitLabel(waitKey(m, atts));

/* «AI에게 묻기»·«결과 고르기 도움»이 읽는 카드 상태(contact-ai-ask.js) — 그 파일이 이 탭을 import하지 않게 여기서 넘긴다 */
function aiCtx(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  const r = m && roundById(m.round_id);
  if(!m || !r) return null;
  const ch = pickedChannel[mid] || r.channel || 'TM';
  const atts = phaseAttempts(m).cur, people = peopleOf(m), exh = exhOf(m, r);   // 카드와 같은 기록(«2차 TM» 줄은 2차 것만)
  return { m, r, ch, atts, people, co: coOf(m.org_id), pick: pickedPersonId(m, people),
    reactions: (CH_REACTIONS[ch] || []).map(k => ({ key: k, label: REACTIONS[k].label, pickNext: !!REACTIONS[k].pickNext })), REACTIONS,
    state: memberState(m, atts), interest: interestOf(atts), exh: !!exh, goalExh: goalIsExh(r), goalDone: lineGoal(m, exh),
    deal: isDeal(m), dnc: isDnc(m), editOpen: editOpen.has(mid), personForm: personForm[mid] || '', memo: memoDraft[mid] ?? '' };
}
setAiAskContext(aiCtx);

function card(r, { m, atts, prev = [], st, int = interestOf(atts), dnc = isDnc(m), dncElse = false, feed = null }){
  const verb = verbOf(r.channel);
  const ch = pickedChannel[m.id] || r.channel || 'TM';
  const people = peopleOf(m);
  const pick = pickedPersonId(m, people);
  const co = coOf(m.org_id);
  const calling = callingOf(m);
  // 팀원이 30분 안에 남긴 기록 — 같은 곳에 또 걸기 전에 보이게
  const recentOther = atts[0] && atts[0].by_email && atts[0].by_email !== currentUser?.email
    && (Date.now() - new Date(String(atts[0].at).replace(' ', 'T')).getTime()) < 30 * 60000 ? atts[0] : null;
  const s = STATES[st];
  const exh = exhOf(m, r);
  const goal = lineGoal(m, exh), pending = exhPending(exh);   // pending = 전시표에는 있지만 배정 확정 전
  const miss = missStreak(atts);
  const limit = +r.noanswer_limit || DEFAULT_NOANSWER_LIMIT;
  const last = atts[0];
  const t = today();
  const overseas = isAbroadCountry(co?.country);   // 국가 칸만 본다(domain/country.js)

  const person = (p) => {
    const id = String(p.id);
    const nums = [p.phone1, p.phone2].filter(Boolean);
    return `<label class="ct-p">
      <input type="radio" name="cp-${escAttr(m.id)}" ${id === pick ? 'checked' : ''} onchange="pickContactPerson('${escAttr(m.id)}','${escAttr(id)}')">
      <span class="ct-p-n">${escapeHtml(p.nameKo || p.nameEn || '')}</span>
      <span class="ct-p-d">${escapeHtml([p.deptKo, p.titleKo].filter(Boolean).join(' '))}</span>
      ${people.length > 1 && id === pick ? `<span class="ct-p-pick">받을 사람</span>` : ''}
      <span class="ct-p-c">${ch === 'TM'
        ? nums.map(n => `<a href="tel:${escapeHtml(n.replace(/[^\d+]/g, ''))}" onclick="event.stopPropagation();return markCalling('${escAttr(m.id)}',true)">${escapeHtml(n)}</a>`).join(' · ') || '<span class="ct-p-no">번호 없음</span>'
        : (p.email1 ? `<span>${escapeHtml(p.email1)}</span>` : '<span class="ct-p-no">메일 없음</span>')}</span>
      <a href="javascript:void(0)" class="ct-p-ed" onclick="event.preventDefault();openPersonForm('${escAttr(m.id)}','${escAttr(id)}')" title="번호·메일·직위 고치기">✎</a>
    </label>
    ${personForm[m.id] === id ? personFormHtml(m, p) : ''}`;
  };

  /* 카드 한 장의 틀(두 칸) — 왼쪽: 머리(기업·분류·상태)·담당자·최근 기록 두 건·이력, 오른쪽: 메모·단추·다음 연락.
     왼쪽 띠 색 = 상태. 안쪽 글자는 12px 한 가지, 작은 보조 글자는 11px 한 가지 */
  const neg = int === 'negative' || dnc || dncElse;
  const stripe = neg ? 'var(--re)' : { todo: 'var(--i6)', again: 'var(--am)', wait: 'var(--a)', done: 'var(--g)' }[st];
  const bd = calling && !calling.me ? 'var(--am)' : calling ? 'var(--a)' : 'var(--i6)';
  const noMailRel = people.length && !people.some(p => /@/.test(String(p.email1 || '') + String(p.email2 || ''))) && /@/.test(String(co?.email || ''));
  const hasMail = people.some(p => /@/.test(String(p.email1 || '') + String(p.email2 || ''))) || /@/.test(String(co?.email || ''));
  /* 메일을 막는 줄 = 끝냄(closed_at)·목표 달성(goal_at) — contact-mail.js isDone과 같은 기준(서버 routes/mail.js도 같다).
     전시 참가 신청으로 «끝남»이 된 곳(exh만)은 신청서·인보이스를 보내야 해서 ✉ 단추·대표 메일을 그대로 보여 준다 */
  const mailOff = !!(m.closed_at || m.goal_at);
  const mailBtn = hasMail && !mailOff ? `<button class="btn ct-g" onclick="openRoundMail('${escAttr(r.id)}','${escAttr(m.id)}')" title="이 기업에만 메일 한 통 — 보낸 것은 DM 기록으로 남아요">✉ 이 기업에 메일</button>` : '';
  return `<div id="rm-${escAttr(m.id)}" class="ct-card${neg ? ' ct-card-neg' : st === 'done' ? ' ct-card-done' : ''}" style="--ct-bd:${bd};--ct-stripe:${stripe}">
    <div class="ct-h">
      <a href="javascript:void(0)" class="ct-name" onclick="${String(m.org_id).startsWith('name:') ? '' : `openCoPeekOrg('${escAttr(m.org_id)}')`}" title="기업 정보를 옆에 띄워요 — 컨택 탭을 떠나지 않아요">${escapeHtml(memberName(m))}</a>
      ${catChip(r, m)}
      ${int ? `<span class="pill ${REACTIONS[int].cls}" title="마지막 관심 반응">${INTEREST[int]}</span>` : ''}
      ${dnc ? `<span class="pill p-red">🚫 연락 안 함</span>` : dncElse ? `<span class="pill p-red" title="같은 행사의 다른 차수에서 연락 안 함으로 옮긴 곳">🚫 다른 차수에서 연락 안 함</span>` : ''}
      ${tagsOf(m).filter(t => t !== DNC).map(t => `<span class="pill ${t === '특별관 후보' ? 'p-green' : t === DEAL ? 'p-purple' : t === '소개서 하' ? 'p-amber' : 'p-gray'}">${t === '특별관 후보' ? '🌱 ' : t === DEAL ? '💬 ' : ''}${escapeHtml(t)}</span>`).join('')}
      <span class="ct-sub">${[co?.country, m.source ? `출처 ${m.source}` : '', m.assignee ? `👤 ${repLabel(m.assignee)}` : ''].filter(Boolean).map(escapeHtml).join(' · ')}</span>
      <span class="ct-h-r">
        ${miss ? `<span class="ct-sub">미연결 ${miss}번 이어짐</span>` : ''}
        ${pending ? '<span class="pill p-amber" title="전시 기업리스트에 올라 있지만 배정 확정 전이에요 — 확정하면 끝남으로 바뀌어요">전시 등록 · 확정 전</span>' : ''}
        <span class="pill ${goal ? 'p-green' : s.cls}">${goal && exh ? '목표 달성 · 전시 등록됨' : goal ? `목표 달성 ${escapeHtml(m.goal_at.slice(5))}` : m.closed_at ? `끝냄${m.closed_reason ? ` · ${escapeHtml(m.closed_reason)}` : ''}` : escapeHtml(s.label(verb))}${
          st === 'wait' ? ` · ${escapeHtml(waitUntil(m, atts))}부터` : ''}</span>
      </span>
    </div>
    <div class="ct-body">
      <div class="ct-info">
        <div class="ct-ppl${people.length === 1 ? ' ct-solo' : ''}">
          ${people.length > 1 ? `<div class="ct-sub">받을 사람을 골라요 — 반응 기록과 메일(한꺼번에 보내기 포함)이 이 사람에게 가요</div>` : ''}
          ${noMailRel ? `<div class="ct-sub">담당자 메일이 없어 메일은 대표 메일(${escapeHtml(co.email)})로 가요</div>` : ''}
          ${people.length ? people.map(person).join('')
            : co && (co.phone || co.email) ? repLine(r, m, co, !mailOff)
            : `<div class="ct-sub">기업DB에 담당자가 없어요</div>`}
          ${personForm[m.id] === 'rep' ? personFormHtml(m, null, co)
            : personForm[m.id] === 'new' ? personFormHtml(m, null)
            : String(m.org_id).startsWith('name:') || (!people.length && co && (co.phone || co.email)) ? ''
            : `<a href="javascript:void(0)" class="ct-sub ct-add" onclick="openPersonForm('${escAttr(m.id)}','new')">+ 담당자 추가</a>`}
          ${personNote[m.id] ? `<div class="ct-pnote${personNote[m.id].warn ? ' warn' : ''}">${escapeHtml(personNote[m.id].text)}</div>` : ''}
        </div>
        ${feed ?? `${last ? `${atts.slice(0, 2).map((a, i) => `<div class="ct-last">
          <b>${escapeHtml(String(a.at || '').slice(5))}</b> ${escapeHtml(a.by_name || '')} · ${escapeHtml(a.channel || '')}
          <span class="pill ${REACTIONS[a.reaction]?.cls || 'p-gray'}">${escapeHtml(REACTIONS[a.reaction]?.label || a.reaction || '')}</span>
          ${a.contact_name ? `· ${escapeHtml(a.contact_name)}` : ''} ${a.note ? `<span class="ct-last-n" title="${escAttr(a.note)}">· ${escapeHtml(a.note)}</span>` : ''}
          ${a.by_email && a.by_email === currentUser?.email && savedEdit[m.id] !== a.id ? `<a href="javascript:void(0)" class="ct-last-ed" onclick="editContactSavedMemo('${escAttr(m.id)}','${escAttr(a.id)}')" title="내가 남긴 기록의 메모를 고쳐요">메모 수정</a>` : ''}
          ${i === Math.min(atts.length, 2) - 1 ? `<a href="javascript:void(0)" onclick="toggleContactHist('${escAttr(m.id)}')">${histOpen.has(m.id) ? '기록 접기' : `기록 ${atts.length}건`}</a>` : ''}
        </div>`).join('')}` : `<div class="ct-last ct-last-none">${prev.length ? '2차 연락 전 — 2차 기록이 아직 없어요' : '연락 전 — 아직 기록이 없어요'}</div>`}
        ${histOpen.has(m.id) ? hist(m, atts) : ''}
        ${prev.length ? `<a href="javascript:void(0)" class="ct-prev" onclick="toggleContactPrev('${escAttr(m.id)}')" title="1차 TM 때 남긴 기록 — 2차는 처음 거는 것처럼 묻도록 접어 뒀어요(오너 12-14). 상태·색·결과 칩은 2차 기록만 봐요">${prevOpen.has(m.id) ? '▴ 1차 기록 접기' : `▸ 1차 기록 ${prev.length}건`}</a>
          ${prevOpen.has(m.id) ? hist(m, prev, false) : ''}` : ''}`}
        <div class="ct-meta">
          ${histLine(co)}
          ${co ? `<a href="javascript:void(0)" onclick="toggleContactCoSum('${escAttr(m.id)}')" class="ct-sum-tg">${coSumOpen.has(m.id) ? '▴ 기업 요약 접기' : '▾ 기업 요약'}</a>` : ''}
          ${aiPitch[m.id] ? '' : `<a href="javascript:void(0)" onclick="askContactPitch('${escAttr(m.id)}')">✨ AI 영업 방향</a>`}
          ${isDeal(m) || dnc ? '' : `<a href="javascript:void(0)" onclick="toggleContactDeal('${escAttr(m.id)}')" class="ct-deal-on" title="이야기가 잘된 곳 — 희망 부스·예산·결정권자·다음 할 일을 이 카드에 이어 적어요">💬 ${DEAL}으로</a>`}
        </div>
        ${pitchBox(m)}
        ${co && coSumOpen.has(m.id) ? coSummary(r, m, co, people) : ''}
        <div class="ct-notes">
          ${calling && !calling.me ? `<div class="ct-note-am">📞 ${escapeHtml(calling.by)} 님이 거는 중 · ${calling.mins ? `${calling.mins}분 전부터` : '방금'}</div>` : ''}
          ${recentOther ? `<div>${escapeHtml(recentOther.by_name || '')} 님이 ${escapeHtml(String(recentOther.at).slice(11, 16))}에 기록했어요</div>` : ''}
          ${m.caution ? `<div class="ct-note-re">⚠ ${escapeHtml(m.caution)}</div>` : ''}
          ${editSavedAt[m.id] && !editOpen.has(m.id) ? `<div class="ct-edit-saved">${memoState(false, editSavedAt[m.id])} 담당·표시·주의사항 <a href="javascript:void(0)" onclick="toggleContactEdit('${escAttr(m.id)}')">수정</a></div>` : ''}
          ${m.hold_until && m.hold_until > t ? `<div class="ct-note-am">${escapeHtml(m.hold_until)} 전에는 연락하지 않기</div>` : ''}
          ${m.call_hours || overseas ? `<div>통화 가능 시간 ${escapeHtml(m.call_hours || '— 적어 두면 여기 보여요')}</div>` : ''}
          ${last && !m.closed_at && !m.goal_at && last.reaction === 'wrongnum' ? `<div class="ct-note-re">번호가 틀렸어요 — 담당자 옆 ✎로 번호를 고치거나 «+ 담당자 추가»로 새 사람을 넣으세요</div>` : ''}
          ${last && !m.closed_at && !m.goal_at && last.reaction === 'bounce' ? `<div class="ct-note-re">메일이 반송됐어요 — 담당자 옆 ✎로 메일 주소를 고치세요</div>` : ''}
          ${miss >= limit && st !== 'done' ? `<div class="ct-note-am">미연결이 ${miss}번 이어졌어요 — 채널을 DM으로 바꿔 보내거나, 끝내기를 고려하세요</div>` : ''}
        </div>
      </div>
      <div class="ct-act-area">
        ${savedMemoHtml(m, atts)}
        ${m.closed_at || goal ? (mailBtn ? `<div class="ct-acts"><span class="ct-side">${mailBtn}</span></div>` : '') : `<div class="ct-acts">
          ${ch !== (r.channel || 'TM') ? `<span class="pill p-amber" title="«⋯»에서 채널을 바꿨어요">${escapeHtml(ch)}</span>` : ''}
          <textarea id="ca-memo-${escAttr(m.id)}" class="ct-memo" rows="5" oninput="contactMemo('${escAttr(m.id)}',this.value)" placeholder="메모 — 통화 내용·관심 분야·다음에 할 말 · Esc로 나오면 단축키 1~5">${escapeHtml(memoDraft[m.id] || '')}</textarea>
          <div id="ca-memo-st-${escAttr(m.id)}" class="ct-memo-st">${memoDraftState(m.id)}</div>
          ${ch === 'TM' ? ruleHintHtml(m.id, memoDraft[m.id] || '', aiCtx(m.id)) : ''}
          ${pendingReact[m.id] ? nextChips(m, pendingReact[m.id]) : `<span class="ct-r-grp">${mainReactions(ch).map((k, i) => `<button class="btn ct-r${k === 'negative' ? ' ct-neg' : ''}" data-sc="${i + 1}" data-k="${k}" onclick="recordContact('${escAttr(m.id)}','${k}')" title="단축키 ${i + 1} — 입력칸 밖에서 눌러요">${REACTIONS[k].label}<span class="ct-key">${i + 1}</span></button>`).join('')}</span>`}
          <span class="ct-side">
            ${ch === 'TM' ? `<button class="btn ct-g ct-call" onclick="markCalling('${escAttr(m.id)}')" title="다른 사람이 같은 곳에 걸지 않게 «거는 중»으로 보여 줘요 — 반응을 남기면 풀려요"
              style="${calling && calling.me ? 'background:var(--ad);border-color:var(--a);color:var(--a)' : ''}">${calling && calling.me ? '📞 거는 중 · 풀기' : '📞 거는 중'}</button>` : ''}
            ${mailBtn}
          </span>
        </div>`}
        ${m.closed_at || goal ? '' : aiAskHtml(m.id)}
        <div class="ct-foot">
          ${m.closed_at || goal ? '' : `<span>다음 연락 <input type="date" min="${today()}" value="${escapeHtml(m.next_at || '')}" onchange="setContactNext('${escAttr(m.id)}',this.value)"></span>`}
          ${exh ? `<span class="ct-ok" title="취소하려면 전시 화면에서 참가기업을 지우거나 취소로 바꿔요">전시 참가기업으로 등록돼 있어요${pending ? ' — 확정 전' : ''}</span>` : ''}
          ${goal && m.goal_at ? `<span class="ct-ok">목표 달성함</span>` : m.closed_at ? `<span>끝냄 — 다시 열려면 «⋯»</span>` : ''}
          ${moreMenu(r, m, { ch, goal, exh, dnc, neg, atts: prev.length ? atts.concat(prev) : atts, people, co })}
        </div>
      </div>
    </div>
    ${isDeal(m) ? dealForm(r, m, atts, exh) : ''}
    ${editOpen.has(m.id) ? editForm(m) : ''}
  </div>`;
}

/* 담당자가 없거나 모두 퇴사한 곳 — 기업DB 대표 전화·메일을 «대표» 받는 곳으로 보여 준다.
   연락처 행은 만들지 않는다(대표는 기업DB orgs.phone·email 그대로, 2026-12-03 A안).
   📞는 담당자 번호처럼 «거는 중»을 켜고(640폭은 «거는 중» 단추가 숨어 이 길뿐), 반응 기록에는 대표번호가 남는다(contact_id 없음).
   ✉는 «이 기업에 메일» 창 — 담당자가 없으면 대표 메일이 체크된 채 열린다(contact-mail.js) */
function repLine(r, m, co, canMail = true){
  const tel = String(co.phone || '').trim(), mail = String(co.email || '').trim();
  return `<div class="ct-rep">
    <span class="pill p-blue">대표</span>
    <span class="ct-sub">담당자 이름 모름 · 기업DB 대표 연락처</span>
    ${tel ? `<a href="tel:${escapeHtml(tel.replace(/[^\d+]/g, ''))}" onclick="event.stopPropagation();return markCalling('${escAttr(m.id)}',true)" title="걸면 «거는 중»이 켜져요">📞 ${escapeHtml(tel)}</a>` : ''}
    ${canMail && /@/.test(mail) ? `<a href="javascript:void(0)" onclick="openRoundMail('${escAttr(r.id)}','${escAttr(m.id)}')" title="이 기업에 메일 — 대표 메일이 체크된 채 열려요">✉ ${escapeHtml(mail)}</a>` : ''}
    <a href="javascript:void(0)" class="ct-sub ct-add" onclick="openPersonForm('${escAttr(m.id)}','rep')">이름 알았어요 → 담당자로</a>
  </div>`;
}

/* 반응을 누른 뒤 다음 연락일 칩 — 하나를 고르면 반응과 다음 연락일을 같이 저장한다.
   Enter = 기본(굵은 칩), Esc = 취소 */
function nextChips(m, k){
  const R = REACTIONS[k];
  const id = escAttr(m.id);
  const chips = NEXT_CHIPS.map(([label, v]) => ({ label, date: chipDate(v), def: v === R.next }));
  if(!chips.some(c => c.def)) chips.push({ label: R.next % 7 === 0 ? `${R.next / 7}주 뒤` : `${R.next}일 뒤`, date: addDays(R.next), def: true });
  chips.sort((a, b) => a.date.localeCompare(b.date));
  return `<div class="ct-next"><b>${escapeHtml(R.label)}</b> · 다음 연락
    ${chips.map(c => `<button type="button" class="btn bs${c.def ? ' bp' : ''}"${c.def ? ' data-def="1"' : ''} onclick="recordContact('${id}','${k}','${c.date}')" title="${c.date}${c.def ? ' — 기본 · Enter' : ''}">${escapeHtml(c.label)} <span class="ct-next-d">${dayLabel(c.date).replace(/-/g, '/')}</span></button>`).join('')}
    <label class="btn bs" title="다른 날을 고르면 바로 기록해요">날짜… <input type="date" min="${today()}" onchange="if(this.value)recordContact('${id}','${k}',this.value)"></label>
    <button type="button" class="btn bs" data-cancel="1" onclick="cancelContactNext('${id}')" title="Esc">취소</button>
  </div>`;
}
export function cancelContactNext(mid){ delete pendingReact[mid]; renderToday(); }

/* ══════════════════════════════════════════
   분류 바꾸기 — 카드의 분류 칩(차수 분류 = 그 차수가 맡은 기업DB 섹터)을 누르면 목록이 뜬다.
   고르면 서버 한 트랜잭션(routes/data.js reclassifyMember)으로 ① 기업 섹터의 그 분류만 갈아끼우고
   ② 그 분류 차수로 옮기고 ③ 연락 기록도 같이 옮긴다. 담당은 그대로(체크하면 새 차수 담당에게).
   명단출처(m.source)는 분류가 아니라 명단을 채운 날 적은 이름이라 옆에 «출처 …»로만 보인다.
   목록은 칩을 열 때 채운다 — 카드마다 미리 만들면 차수 수 × 명단 수만큼 돈다.
══════════════════════════════════════════ */
/* 모든 카드에 둔다. 분류가 없는 차수는 두 가지 — «[바이어] - 컨택»처럼 갈래를 안 나눈 바이어 차수(«갈래 고르기», 주황),
   코엑스·킨텍스 등록업체·전시 주최자·자문위원 회의 같은 목록형 차수(«분류 없음», 회색 — 열면 «목록형 차수예요» 안내) */
function catChip(r, m){
  const cat = roundCategory(r);
  const kind = cat ? '' : isBuyerRound(r) ? 'ct-cat-none' : 'ct-cat-flat';
  return `<details class="ct-more ct-cat" ontoggle="openContactCat(this,'${escAttr(m.id)}')">
    <summary class="${kind}" title="분류 — 누르면 다른 분류로 바꾸고 그 분류 차수로 옮겨요(기업DB 섹터도 같이)">🏷 ${escapeHtml(cat || (kind === 'ct-cat-none' ? '갈래 고르기' : '분류 없음'))} ▾</summary>
    <div class="ct-more-menu ct-cat-menu"></div></details>`;
}
const orgSectorList = (orgId) => String(getOrgById(orgId)?.sectors || '').split('|').map(x => x.trim()).filter(Boolean);
export function openContactCat(det, mid){
  if(!det.open) return;
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  const r = m && roundById(m.round_id);
  if(!r) return;
  const id = escAttr(mid);
  const { rounds, loose } = reclassifyChoices(m);
  const atts = attemptsOf(mid);
  const nm = 'cc-' + id;
  const row = (x) => `<label class="ct-cat-i${x.here ? ' on' : ''}${x.dup ? ' off' : ''}" data-q="${escapeHtml(x.cat + ' ' + x.r.name)}">
      <input type="radio" name="${nm}" value="r:${escAttr(x.r.id)}"${x.here ? ' checked' : ''}${x.dup ? ' disabled' : ''}>
      <span class="ct-cat-nm">${escapeHtml(x.cat)}</span>${x.r.name !== x.cat ? `<span class="ct-cat-k">${escapeHtml(x.r.name)}</span>` : ''}
      ${x.here ? '<span class="ct-cat-now">지금</span>' : x.dup ? '<span class="ct-cat-k">이미 명단에 있음</span>' : ''}
      <span class="ct-cat-n">${x.r.owner ? escapeHtml(repLabel(x.r.owner)) + ' · ' : ''}${x.n}곳</span></label>`;
  let lastG = null;
  const list = rounds.map(x => {
    const g = x.side ? '바이어' : (x.group || '분야');
    const head = g !== lastG ? `<div class="ct-cat-g">${escapeHtml(g)}</div>` : '';
    lastG = g;
    return head + row(x);
  }).join('');
  const secs = orgSectorList(m.org_id);
  /* 같은 행사의 다른 분류 차수에도 이미 있는 기업 — 옮기면 한 행사에 같은 기업이 두 분류로 남는다 */
  const also = rounds.filter(x => x.dup);
  det.querySelector('.ct-cat-menu').innerHTML = `
    <div class="ct-cat-h">분류 바꾸기</div>
    ${!roundCategory(r) && !isBuyerRound(r) ? `<div class="ct-cat-k">«${escapeHtml(r.name)}»은 분류가 없는 목록형 차수예요 — 분류를 고르고 옮기면 이 차수 명단에서 빠져 그 분류 차수로 가요(되돌리기로 돌릴 수 있어요)</div>` : ''}
    ${also.length ? `<div class="ct-cat-warn">⚠ 이미 다른 분류 차수에도 있음 — ${also.map(x => escapeHtml(x.r.name)).join(' · ')}</div>` : ''}
    <div class="ct-cat-k">기업DB 섹터: ${secs.length ? escapeHtml(secs.join(' · ')) : '없음'}</div>
    <input type="search" class="ct-cat-q" placeholder="분류 검색" oninput="filterContactCat(this)">
    <div class="ct-cat-list">${list}
      ${loose.length ? `<div class="ct-cat-g">차수 없음 — 기업DB만 바뀌어요</div>${loose.map(s => `<label class="ct-cat-i ct-cat-loose" data-q="${escapeHtml(s)}">
        <input type="radio" name="${nm}" value="s:${escapeHtml(s)}"><span class="ct-cat-nm">${escapeHtml(s)}</span></label>`).join('')}` : ''}
    </div>
    <label class="ct-cat-opt"><input type="checkbox" id="cc-hand-${id}"> 새 차수 담당에게 넘기기 <span class="ct-cat-k">(기본: 담당 그대로${m.assignee ? ` · ${escapeHtml(repLabel(m.assignee))}` : ''})</span></label>
    ${atts.length || m.next_at ? `<div class="ct-cat-k">${[atts.length ? `연락 기록 ${atts.length}건` : '', m.next_at ? `다음 연락일 ${escapeHtml(m.next_at.slice(5))}` : ''].filter(Boolean).join('·')} 같이 가요</div>` : ''}
    <div class="ct-cat-acts">
      <button type="button" class="btn bs" onclick="this.closest('details').removeAttribute('open')">취소</button>
      <button type="button" class="btn bp" onclick="reclassifyContactCommit('${id}')">바꾸고 옮기기</button>
    </div>`;
  det.querySelector('.ct-cat-q')?.focus();
}
export function filterContactCat(inp){
  const q = inp.value.trim().toLowerCase();
  inp.closest('.ct-cat-menu').querySelectorAll('.ct-cat-i').forEach(el => { el.hidden = !!q && !el.dataset.q.toLowerCase().includes(q); });
}
/* 화면 사본에 바뀐 섹터를 넣는다 — 기업DB(CO_DB)와 소속 연락처 beat(co-edit.js applyCoSectors와 같은 규칙) */
function applySectorsLocal(orgId, sectors){
  if(!getOrgById(orgId)) return;
  applyOrgLocal({ id: orgId, sectors });
  contacts.forEach(c => { if(String(c.org_id || '') === String(orgId)) c.beat = sectors; });
  buildCoDB();
}
const lastReclass = {};   // 줄마다 방금 바꾼 것 — 알림의 «되돌리기»
export async function reclassifyContactCommit(mid){
  const pick = document.querySelector(`input[name="cc-${CSS.escape(mid)}"]:checked`)?.value || '';
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  const from = m && roundById(m.round_id);
  if(!m || !from || !pick) return;
  const to = pick.startsWith('r:') ? roundById(pick.slice(2)) : null;
  const toCat = to ? roundCategory(to) : pick.slice(2);
  if(to && to.id === from.id){ document.querySelector(`#rm-${CSS.escape(mid)} details.ct-cat`)?.removeAttribute('open'); return; }
  if(to && membersOf(to.id).some(x => String(x.org_id) === String(m.org_id))){ alert(`«${to.name}» 명단에 이미 있는 기업이에요.`); return; }
  const hand = !!(to && to.owner && document.getElementById('cc-hand-' + mid)?.checked);
  const fromCat = roundCategory(from);
  const org = getOrgById(m.org_id);
  const before = org ? String(org.sectors || '') : null;
  const after = org ? replaceSector(orgSectorList(m.org_id), fromCat, toCat).join('|') : null;
  const atts = attemptsOf(mid);
  const prev = { round_id: m.round_id, assignee: m.assignee || '' };
  /* 화면 먼저 바꾸고, 서버가 거절하면 되돌린다 */
  const put = (rid, asg, secs) => {
    m.round_id = rid; m.assignee = asg; atts.forEach(a => { a.round_id = rid; });
    if(org && secs !== null) applySectorsLocal(m.org_id, secs);
  };
  put(to ? to.id : m.round_id, hand ? to.owner : prev.assignee, after);
  renderToday(); renderRoundNav();
  busy++;
  const res = await reclassifyRoundMember({ member_id: mid, to_round_id: to ? to.id : undefined,
    sector_to: to ? undefined : toCat, assignee: hand ? to.owner : undefined });
  busy--;
  if(!res.ok){
    put(prev.round_id, prev.assignee, before); renderToday(); renderRoundNav();
    contactToast(`분류를 못 바꿨어요 — ${escapeHtml(res.error || '저장 실패')} · 아무것도 바뀌지 않았어요`);
    return;
  }
  /* 서버가 계산한 값이 정본 — 그 사이 남이 섹터를 고쳤으면 그 위에 갈아끼운 값이 온다 */
  const saved = res.org ? res.org.sectors : after;
  if(res.org) applySectorsLocal(m.org_id, saved);
  if(res.member) Object.assign(m, { round_id: res.member.round_id, assignee: res.member.assignee || '' });
  lastReclass[mid] = { prev, before: res.org ? res.org.before : before, after: saved };
  const nm = memberName(m);
  trackAction('edit', '컨택 분류 바꿈', nm, `«${escapeHtml(nm)}» 분류 ${escapeHtml(fromCat || from.name)} → ${escapeHtml(toCat)}`
    + (to ? ` · 차수 ${escapeHtml(from.name)} → ${escapeHtml(to.name)}${atts.length ? ` (기록 ${atts.length}건 같이)` : ''}` : ' · 차수 그대로')
    + (org && before !== saved ? ` · 기업DB 섹터 «${escapeHtml(before || '없음')}» → «${escapeHtml(saved)}»` : ''));
  renderToday(); renderRoundNav();
  contactToast(`«${escapeHtml(nm)}» ${escapeHtml(toCat)}(으)로 ${to ? '옮겼어요' : '바꿨어요 — 이 행사에 그 분류 차수가 없어 명단은 그대로예요'}${org && before !== saved ? ' · 기업DB 섹터도 바꿈' : ''}`,
    `undoContactReclassify('${escAttr(mid)}')`);
}
export async function undoContactReclassify(mid){
  const u = lastReclass[mid];
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!u || !m) return;
  delete lastReclass[mid];
  document.getElementById('contact-toast')?.remove();
  const atts = attemptsOf(mid);
  const now = { round_id: m.round_id, assignee: m.assignee || '' };
  const put = (st, secs) => {
    m.round_id = st.round_id; m.assignee = st.assignee; atts.forEach(a => { a.round_id = st.round_id; });
    if(u.before !== null) applySectorsLocal(m.org_id, secs);
  };
  put(u.prev, u.before);
  renderToday(); renderRoundNav();
  busy++;
  const res = await reclassifyRoundMember({ member_id: mid, to_round_id: u.prev.round_id, assignee: u.prev.assignee,
    org_sectors: u.before ?? '', expect_sectors: u.before === null ? '' : u.after });
  busy--;
  if(!res.ok){
    put(now, u.after); renderToday(); renderRoundNav();
    contactToast(`되돌리지 못했어요 — ${escapeHtml(res.error || '저장 실패')}`);
    return;
  }
  trackAction('edit', '컨택 분류 되돌림', memberName(m), `«${escapeHtml(memberName(m))}» 분류 바꾸기를 되돌림 — ${escapeHtml(roundById(u.prev.round_id)?.name || '')}`);
  renderToday(); renderRoundNav();
  contactToast(`«${escapeHtml(memberName(m))}» 분류 바꾸기를 되돌렸어요`);
}
/* 차수 편집창 «분야» — 자유 입력이면 목록 밖 글자(협단체 ↔ 협∙단체)가 저장돼 자동 편입·분류가 어긋났다.
   섹터 목록에서만 고른다. 목록에 없는 옛 값은 그대로 보이게 남겨 저장해도 지워지지 않는다 */
function roundSectorSelect(r){
  const cur = String(r?.sector || '');
  const names = [...new Set(COMPANY_SECTORS.map(x => x.name).filter(Boolean))];
  const hint = !cur && r && isBuyerRound(r) && roundCategory(r) ? ` — 이름으로는 «${roundCategory(r)}»` : '';
  return `<select id="re-sector" class="ct-re-sector">
    <option value="">비움 — 자동으로 안 붙어요${escapeHtml(hint)}</option>
    ${cur && !names.includes(cur) ? `<option value="${escapeHtml(cur)}" selected>${escapeHtml(cur)} (섹터 목록에 없음)</option>` : ''}
    ${names.map(n => `<option value="${escapeHtml(n)}"${n === cur ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}
  </select>`;
}

/* «⋯» 메뉴 — 한 건마다 누르는 것은 반응 단추 2~3개뿐이라, 드물게 쓰는 것은 여기로 모은다(12-02).
   드문 반응(more)·채널 바꾸기·목표·끝내기·연락 안 함·고치기·빼기·옮기기 */
function moreMenu(r, m, { ch, goal, exh, dnc, neg, atts, people, co }){
  const id = escAttr(m.id);
  const open = !m.closed_at && !goal;
  const item = (on, label, extra = '') => `<button type="button" class="ct-more-i" onclick="${on}" ${extra}>${label}</button>`;
  return `<details class="ct-more"><summary title="번호 오류·채널·목표·끝내기·연락 안 함·고치기·빼기·옮기기">⋯</summary><div class="ct-more-menu">
    ${open ? moreReactions(ch).map(k => item(`recordContact('${id}','${k}')`, `${escapeHtml(REACTIONS[k].label)} 기록`, k === 'wrongnum' ? 'style="color:var(--re)"' : '')).join('') : ''}
    ${open ? `<label class="ct-more-i">채널 <select onchange="pickContactChannel('${id}',this.value)">
      ${CHANNELS.map(c => `<option${c === ch ? ' selected' : ''}>${c}</option>`).join('')}</select></label>` : ''}
    ${exh ? '' : item(`toggleContactGoal('${id}')`, m.goal_at ? '목표 달성 취소' : goalIsExh(r) ? '✓ 전시 참가기업으로 등록' : `✓ ${escapeHtml(r.goal || '목표')} 달성`, m.goal_at ? '' : 'style="color:var(--g)"')}
    ${goal ? '' : m.closed_at ? item(`reopenContactMember('${id}')`, '다시 열기') : item(`closeContactMember('${id}')`, '끝내기')}
    ${dnc ? item(`restoreFromDnc('${id}')`, '연락 안 함 풀기')
      : neg && !goal ? item(`moveToDnc(['${id}'])`, '🚫 연락 안 함으로 옮기기', 'style="color:var(--re);font-weight:600"') : ''}
    ${item(`toggleContactEdit('${id}')`, editOpen.has(m.id) ? '담당·표시·주의사항 닫기' : '담당·표시·주의사항 고치기')}
    ${atts.length ? '' : item(`removeContactMember('${id}')`, '명단에서 빼기')}
    ${item(`openMoveMember('${id}')`, '다른 차수로 옮기기', 'title="다른 차수 명단으로 옮겨요 — 연락 기록·담당·메모도 같이 가요"')}
  </div></details>`;
}

/* more = 다른 차수 기록·«되돌리기»까지 — 접어 둔 1차 기록(prev)을 펼칠 때는 그 줄의 1차 기록만 보인다 */
function hist(m, atts, more = true){
  const others = more ? newestFirst(CONTACT_ATTEMPTS.filter(a => a.org_id === m.org_id && a.member_id !== m.id)) : [];
  const line = (a, showRound) => {
    const rr = showRound ? roundById(a.round_id) : null;
    const mineLast = more && a === atts[0] && a.by_email === currentUser?.email;
    return `<div style="display:flex;gap:6px;font-size:var(--fs-11);padding:3px 0;border-bottom:1px solid var(--i8)">
      <span style="color:var(--i4);white-space:nowrap">${escapeHtml(a.at || '')}</span>
      <span style="white-space:nowrap">${escapeHtml(a.by_name || '')}</span>
      <span style="white-space:nowrap">${escapeHtml(a.channel || '')}</span>
      <span class="pill ${REACTIONS[a.reaction]?.cls || 'p-gray'}">${escapeHtml(REACTIONS[a.reaction]?.label || a.reaction || '')}</span>
      <span style="flex:1;color:var(--i3)">${rr ? `<b>${escapeHtml(rr.name)}</b> · ` : ''}${escapeHtml([a.contact_name, a.note].filter(Boolean).join(' · '))}</span>
      ${mineLast ? `<a href="javascript:void(0)" onclick="undoContactAttempt('${escAttr(a.id)}')" style="color:var(--i4);white-space:nowrap">되돌리기</a>` : ''}
    </div>`;
  };
  return `<div style="margin-top:5px;padding:6px 8px;background:var(--i9);border-radius:var(--rs)">
    ${atts.map(a => line(a, false)).join('')}
    ${others.length ? `<div style="font-size:var(--fs-10_5);color:var(--i4);margin-top:6px">다른 차수 기록</div>${others.slice(0, 20).map(a => line(a, true)).join('')}` : ''}
  </div>`;
}

/* ══════════════════════════════════════════
   담당자 더하기·고치기 — 통화하다 새 사람을 알게 되거나 번호·메일이 바뀌면
   그 자리에서 마스터DB에 넣는다. 기업DB·전시·연사 화면이 같은 연락처를 본다.
══════════════════════════════════════════ */
function personFormHtml(m, p, rep = null){
  const k = p ? String(p.id) : rep ? 'rep' : 'new';
  /* «AI에게 묻기»의 새 담당자 제안 — 칸만 채워 둔다. «추가»는 사람이 누른다 */
  const pre = !p ? aiFillOf(m.id, 'person') : null;
  const f = (key, label, val, ph = '', w = 120) => `<label style="display:flex;flex-direction:column;gap:2px;font-size:var(--fs-10_5);color:var(--i4);flex:1;min-width:${w}px">${label}
    <input id="pf-${key}-${escAttr(m.id)}" value="${escapeHtml(val || '')}" placeholder="${escapeHtml(ph)}" style="font-size:var(--fs-11_5);padding:4px 6px;border:1px solid var(--i6);border-radius:var(--rd-4)"></label>`;
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end;margin:4px 0 6px;padding:8px;background:var(--i9);border-radius:var(--rs)">
    ${p ? `<div style="width:100%;font-size:var(--fs-11);font-weight:600">${escapeHtml(p.nameKo || p.nameEn || '')} 고치기</div>`
        : f('name', '이름', pre?.name || '', '홍길동 / John Kim', 110)}
    ${f('dept', '부서', p ? p.deptKo : pre?.dept, '사업개발팀', 100)}${f('title', '직위', p ? p.titleKo : pre?.title, '팀장', 80)}
    ${f('phone1', '전화', p ? p.phone1 : pre?.phone1 || '', rep?.phone ? `대표 ${rep.phone}` : '010-0000-0000')}${f('phone2', '다른 번호', p?.phone2, '02-000-0000')}
    ${f('email', '메일', p ? p.email1 : pre?.email, 'name@company.com', 170)}
    ${pre ? '<div class="ct-ai-filled">✨ AI 제안으로 채운 칸이에요 — 확인하고 고친 뒤 직접 저장해요</div>' : ''}
    ${rep?.phone ? `<div style="width:100%;font-size:var(--fs-10_5);color:var(--i3)">전화 칸은 비워 둬요 — 대표번호(${escapeHtml(rep.phone)})는 기업DB에 그대로 있어요. 이 사람 직통·휴대폰을 알 때만 적으세요</div>` : ''}
    ${rep?.email ? `<div style="width:100%;font-size:var(--fs-10_5);color:var(--i3)">메일 칸도 비워 둬도 돼요 — 이 사람 메일이 없으면 메일은 기업DB 대표 메일(${escapeHtml(rep.email)})로 가요. 대표 메일은 이 사람 연락처에 넣지 않아요</div>` : ''}
    <button class="btn bs bp" onclick="savePersonForm('${escAttr(m.id)}','${escAttr(k)}')">${p ? '저장' : rep ? '담당자로 바꾸기' : '추가'}</button>
    <button class="btn bs" onclick="openPersonForm('${escAttr(m.id)}','')">닫기</button>
  </div>`;
}
export function openPersonForm(mid, k){
  delete personNote[mid];
  if(k && personForm[mid] !== k) personForm[mid] = k; else { delete personForm[mid]; clearAiFill(mid, 'person'); }
  renderToday();
}
/* 연락처 한 줄 — 앞 23칸(기업 연결까지)만 보낸다. 위치 배열은 보낸 칸까지만 덮으므로
   퇴사·메모 칸은 그대로 남는다(routes/data.js) */
const contactRow23 = (c) => [c.id, c.nameKo, c.nameEn, c.orgKo, c.orgEn, c.titleKo, c.titleEn, c.deptKo, c.deptEn,
  c.country, c.cat, c.lang, c.source, c.date, c.status, c.email1, c.email2, c.phone1, c.phone2,
  c.beat, c.products, c.tags || '', c.org_id || ''];

/* 기업DB에 없어 이름으로만 잡은 명단 줄(«name:…»)은 기업 id가 아니다 — 연락처에 넣지 않는다 */
const orgIdOf = (m) => String(m.org_id || '').startsWith('name:') ? '' : m.org_id;
/* «담당자 추가»·«담당자로 바꾸기» 저장 뒤 — 두 곳이 같은 판정·문구를 쓴다(기업 추가 창과도 같은 otherOrgContact·otherOrgNote).
   같은 사람인데 다른 기업 소속이면 이 기업 담당자가 아니니 받을 사람으로 고르지 않고 알린다.
   아니면 그 사람(새로 넣었거나 이은 사람)을 받을 사람으로 고르고, 이었거나 닮은 사람이 있으면 카드에 알린다.
   돌려주는 값은 활동 로그 꼬리말 */
function afterPersonSaved(mid, res, orgId, name){
  const other = otherOrgContact(res, orgId);
  const was = res.contact?.nameKo || res.contact?.nameEn || name;
  if(other){
    personNote[mid] = { warn: true, text: `${otherOrgNote(other)} 옮겨야 하면 Master DB에서 그 사람의 소속을 고쳐 주세요.` };
    return ' — 같은 사람이 다른 기업 소속이라 담당자로 붙지 않음';
  }
  pickedContact[mid] = String(res.id);      // 방금 넣은(이은) 사람과 연락 중일 테니 그 사람을 고른다
  if(!res.created){
    personNote[mid] = { text: `이미 있는 사람(«${was}»)이라 그 연락처에 이었어요 — 빈 칸만 채웠어요(${res.by || '같은 사람'} 기준).` };
    return ` — 이미 있는 사람(${was})에 이음`;
  }
  if(res.suspect) personNote[mid] = { warn: true, text: `비슷한 사람이 이미 있어요(«${res.suspect.nameKo || res.suspect.nameEn || res.suspect.name || ''}» — ${res.why || '확인 필요'}). 새 사람으로 넣었어요. Master DB에서 확인해 주세요.` };
  return '';
}

export async function savePersonForm(mid, k){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const v = (key) => (document.getElementById(`pf-${key}-${mid}`)?.value || '').trim();
  const email = v('email');
  if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ alert('메일 주소 모양이 아니에요.'); return; }
  const co = coOf(m.org_id);
  const org = co?.org || {};
  if(k === 'rep'){
    /* 대표 줄 → 실제 연락처. 새 id·같은 사람 찾기·org_id는 서버 한 길(upsertContact → /api/contacts/upsert → contactUpserter),
       시험 로그인은 같은 기준을 화면 데이터로(api/contacts.js). INSERT·nextContactId를 여기서 직접 부르지 않는다.
       보내는 값은 이 사람이 적은 것만 — 기업DB 대표 메일·전화는 넣지 않는다. 같은 사람이 다른 기업 소속으로 판정되면
       contactUpserter가 빈 칸을 채우면서 그 사람 연락처에 이 기업 대표 연락처가 들어갔다(전에 있던 «대표 메일을 이 사람 메일로 쓰기»).
       대표 메일로 보내는 것은 메일 쪽이 따로 한다 — 메일 있는 담당자가 없으면 기업DB 대표 메일로 간다(contact-mail.js peopleTo) */
    const name = v('name');
    if(!name){ alert('이름을 적어주세요.'); return; }
    const ko = /[가-힣]/.test(name);
    const r = roundById(m.round_id);
    const raw = {
      nameKo: ko ? name : '', nameEn: ko ? '' : name,
      orgKo: co?.nameKo || org.name_ko || m.org_name || '', orgEn: co?.nameEn || org.name_en || '',
      titleKo: v('title'), deptKo: v('dept'), country: co?.country || '', cat: 'attendee', lang: ko ? 'KO' : 'EN',
      email1: email, phone1: v('phone1'), phone2: v('phone2'),
      org_id: orgIdOf(m),
    };
    const res = await upsertContact(raw, { source: `${evLabel(r?.event_id)} 컨택(${r?.name || ''}) 담당자로 바꿈` });
    if(!res.ok || res.error || !res.id){ alert(`담당자로 바꾸지 못했어요 — ${res.error || '저장 실패'}`); return; }
    try { buildCoDB(); } catch(e){}
    delete personForm[mid]; clearAiFill(mid, 'person');
    /* 다른 기업 소속 같은 사람이면 고르지 않고 경고, 이었거나 닮은 사람이면 카드 알림 — «담당자 추가»와 같다 */
    const how = afterPersonSaved(mid, res, raw.org_id, name);
    trackAction('add', '연락처 추가', name, `${escapeHtml(name)} / ${escapeHtml(raw.orgKo || raw.orgEn)} 대표 줄에서 담당자로 바꿈 — 컨택 «${escapeHtml(r?.name || '')}»${escapeHtml(how)}`,
      { kind: 'contact', id: res.id });
  } else if(k === 'new'){
    /* 새 담당자도 연락처 한 길(upsertContact → /api/contacts/upsert → contactUpserter) — «담당자로 바꾸기»·기업 추가 창과 같다.
       같은 사람(메일+이름 → 전화 끝 8자리+이름 → 이름+소속)이면 그 사람에 잇고 빈 칸만 채운다. 새 id·org_id도 서버가 붙인다.
       같은 사람인데 다른 기업 소속이면 이 기업 담당자가 아니니 받을 사람으로 고르지 않고 알린다(기업 추가 창과 같은 문구) */
    const name = v('name');
    if(!name){ alert('이름을 적어주세요.'); return; }
    const ko = /[가-힣]/.test(name);
    const r = roundById(m.round_id);
    const orgId = orgIdOf(m);
    const raw = {
      nameKo: ko ? name : '', nameEn: ko ? '' : name,
      orgKo: co?.nameKo || org.name_ko || m.org_name || '', orgEn: co?.nameEn || org.name_en || '',
      titleKo: v('title'), deptKo: v('dept'), country: co?.country || '', cat: 'attendee', lang: ko ? 'KO' : 'EN',
      email1: email, phone1: v('phone1'), phone2: v('phone2'), org_id: orgId,
    };
    const res = await upsertContact(raw, { source: `${evLabel(r?.event_id)} 컨택(${r?.name || ''})` });
    if(!res.ok || res.error || !res.id){ alert(`담당자를 추가하지 못했어요 — ${res.error || '저장 실패'}`); return; }
    try { buildCoDB(); } catch(e){}
    delete personForm[mid]; clearAiFill(mid, 'person');
    const how = afterPersonSaved(mid, res, orgId, name);
    trackAction('add', '연락처 추가', name, `${escapeHtml(name)} / ${escapeHtml(raw.orgKo || raw.orgEn)} 추가 — 컨택 «${escapeHtml(r?.name || '')}»에서${escapeHtml(how)}`,
      { kind: 'contact', id: res.id });
  } else {
    const c = contacts.find(x => String(x.id) === String(k));
    if(!c) return;
    const patch = { deptKo: v('dept'), titleKo: v('title'), phone1: v('phone1'), phone2: v('phone2'), email1: email };
    const before = Object.fromEntries(Object.keys(patch).map(x => [x, c[x] || '']));
    const changedKeys = Object.keys(patch).filter(x => before[x] !== patch[x]);
    if(!changedKeys.length){ delete personForm[mid]; renderToday(); return; }
    Object.assign(c, patch);
    const res = await postToSheet({ sheet: 'contacts', action: 'upsert', row: contactRow23(c) }, '담당자 고침');
    if(!res.ok){ Object.assign(c, before); renderToday(); return; }
    try { buildCoDB(); } catch(e){}
    delete personForm[mid];
    const what = changedKeys.map(x => ({ deptKo: '부서', titleKo: '직위', phone1: '전화', phone2: '다른 번호', email1: '메일' })[x]).join('·');
    trackAction('edit', '연락처 정보 수정', c.nameKo || c.nameEn,
      `${escapeHtml(c.nameKo || c.nameEn)} (${escapeHtml(c.orgKo || c.orgEn)}) ${what} 고침 — 컨택에서`, { kind: 'contact', id: c.id });
  }
  renderToday();
}

/* 담당·표시·주의사항 칸 — 치는 값은 editDraft에 붙잡아 다시 그려도 남는다. 머리에 «● 저장 안 됨»,
   저장 안 한 채 [닫기](또는 «⋯» 닫기)를 누르면 카드 안에서 붙잡는다(askBar). 저장은 saveContactMemberEdit 그대로 */
const EDIT_KEYS = ['caution', 'hold_until', 'call_hours', 'source', 'assignee', 'grade', 'eco'];
function readEditForm(mid){
  const el = (k) => document.getElementById(`rmf-${k}-${mid}`);
  if(!el('caution')) return null;
  return Object.fromEntries(EDIT_KEYS.map(k => [k, k === 'eco' ? (el(k)?.checked ? '1' : '') : String(el(k)?.value ?? '')]));
}
/* 저장하면 바뀌는 칸 — saveContactMemberEdit와 «저장 안 됨»이 같은 기준을 쓴다 */
function editPatch(m, f){
  const t = (k) => String(f[k] || '').trim();
  const tags = tagsOf(m).filter(x => x !== '특별관 후보' && !/^소개서 [상중하]$/.test(x));
  if(f.grade) tags.push(`소개서 ${f.grade}`);
  if(f.eco) tags.push('특별관 후보');
  const all = { caution: t('caution'), hold_until: t('hold_until'), call_hours: t('call_hours'), source: t('source'),
    assignee: repCode(t('assignee')), tags: tags.join(',') };
  const same = (k, v) => k === 'tags' ? [...tags].sort().join(',') === [...tagsOf(m)].sort().join(',')   // 표시는 순서와 상관없이 같은 것
    : v === String(m[k] ?? '').trim();
  return Object.fromEntries(Object.entries(all).filter(([k, v]) => !same(k, v)));
}
function editDirty(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid), f = readEditForm(mid) || editDraft[mid];
  return !!(m && f) && Object.keys(editPatch(m, f)).length > 0;
}
export function contactEditInput(mid){
  const f = readEditForm(mid);
  if(f) editDraft[mid] = f;
  setState('rmf-st-' + mid, memoState(editDirty(mid)));
}
function editForm(m){
  /* «AI에게 묻기»의 주의사항·통화 시간·보류일·담당 제안 — 칸만 채워 둔다(파란 테두리). «저장»은 사람이 누른다 */
  const pre = aiFillOf(m.id, 'edit') || {};
  const d = editDraft[m.id];
  const val = (k) => (d ? d[k] : pre[k] !== undefined ? pre[k] : (m[k] || ''));
  const f = (k, label, type = 'text', ph = '') => `<label style="display:flex;flex-direction:column;gap:2px;font-size:var(--fs-10_5);color:var(--i4);flex:1;min-width:140px">${label}
    <input type="${type}" id="rmf-${k}-${escAttr(m.id)}"${pre[k] !== undefined ? ' class="ct-ai-in"' : ''} value="${escapeHtml(val(k))}" placeholder="${escapeHtml(ph)}" style="font-size:var(--fs-11_5);padding:4px 6px;border:1px solid var(--i6);border-radius:var(--rd-4)"></label>`;
  const grade = d ? d.grade : gradeOf(m), eco = d ? !!d.eco : tagsOf(m).includes('특별관 후보');
  const id = escAttr(m.id);
  return `<div class="ct-edit" oninput="contactEditInput('${id}')" onchange="contactEditInput('${id}')" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;padding:8px;background:var(--i9);border-radius:var(--rs);align-items:flex-end">
    <div class="ct-edit-h">담당·표시·주의사항 <span id="rmf-st-${id}">${memoState(Object.keys(editPatch(m, { caution: val('caution'), hold_until: val('hold_until'),
      call_hours: val('call_hours'), source: val('source'), assignee: repLabel(val('assignee')), grade, eco: eco ? '1' : '' })).length > 0)}</span></div>
    ${f('caution', '주의사항', 'text', '성명 노출 원치 않음')}
    ${f('hold_until', '이날 전에는 연락 안 함', 'date')}
    ${f('call_hours', '통화 가능 시간', 'text', '오후 1시~4시')}
    ${f('source', '명단', 'text', '2022 전시 국내')}
    <label style="display:flex;flex-direction:column;gap:2px;font-size:var(--fs-10_5);color:var(--i4);flex:1;min-width:120px">담당
      <input id="rmf-assignee-${escAttr(m.id)}"${pre.assignee !== undefined ? ' class="ct-ai-in"' : ''} list="ct-owners" value="${escapeHtml(repLabel(val('assignee')))}" placeholder="이름" style="font-size:var(--fs-11_5);padding:4px 6px;border:1px solid var(--i6);border-radius:var(--rd-4)">
      ${ownerList(roundById(m.round_id) || { event_id: '' })}</label>
    <label style="display:flex;flex-direction:column;gap:2px;font-size:var(--fs-10_5);color:var(--i4);min-width:100px">소개자료 등급
      <select id="rmf-grade-${escAttr(m.id)}" style="font-size:var(--fs-11_5);padding:4px 6px;border:1px solid var(--i6);border-radius:var(--rd-4)">
        ${['', '하', '중', '상'].map(g => `<option value="${g}"${grade === g ? ' selected' : ''}>${g ? `소개서 ${g}` : '안 봄'}</option>`).join('')}</select></label>
    <label style="display:flex;align-items:center;gap:4px;font-size:var(--fs-11_5);color:var(--i2);cursor:pointer;padding-bottom:4px">
      <input type="checkbox" id="rmf-eco-${escAttr(m.id)}" ${eco ? 'checked' : ''} style="margin:0">🌱 특별관 후보</label>
    ${asking['edit:' + m.id] ? '' : `<button class="btn bs bp" onclick="saveContactMemberEdit('${id}')">저장</button>
    <button class="btn bs" onclick="toggleContactEdit('${id}')">닫기</button>`}
    ${Object.keys(pre).length ? '<div class="ct-ai-filled">✨ 파란 칸은 AI 제안으로 채웠어요 — 확인하고 «저장»을 눌러요</div>' : ''}
    ${asking['edit:' + m.id] ? askBar(`saveContactMemberEdit('${id}')`, `dropContactEdit('${id}')`, `keepContactEdit('${id}')`) : ''}
  </div>`;
}

/* «💬 상담 메모» — «상담 중»인 줄에만 카드 아래에 붙는다. 이 차수·이 기업 한 줄(round_members)이 참가 확정 전까지의 정본이다.
   카드에 이미 있는 것(분류·관심도·다음 연락일·담당)은 다시 보이지 않는다 — 상담 칸은 새 글 4개(DEAL_FIELDS)뿐(12-13 오너 «한 기업이 너무 길다»).
   적힌 값이 있으면 한 줄 요약(값은 다 보이고 길면 줄을 바꾼다), [수정]을 누를 때만 4칸 입력이 열린다.
   아직 아무 값도 없으면(처음 «상담 중으로») 바로 입력이 열린다. 저장 안 한 글(dealDraft)이 있어도 입력은 열린 채로 둔다.
   머리에 «● 저장 안 됨» / «✓ 저장됨 14:32», 저장 안 한 채 [닫기]·[상담 중 끄기]를 누르면 카드 안에서 붙잡는다(askBar).
   저장은 patchMember(saveRoundMember) 한 길 — 바뀐 칸만 보낸다(팀원이 같은 줄을 고쳐도 안 덮게).
   참가 확정은 기존 «✓ 전시 참가기업으로 등록»(toggleContactGoal) 그대로 — 진행 탭은 이 값을 복사하지 않고 읽기만 한다 */
const DEAL_SHORT = { want_booth: '희망', budget: '예산', decider: '결정', next_todo: '다음' };
const dealEditing = (m) => dealEdit.has(m.id) || Object.keys(dealDraft[m.id] || {}).length > 0 || !hasDealNote(m);
function dealForm(r, m, atts, exh){
  const id = escAttr(m.id);
  const d = dealDraft[m.id] || {};
  const val = (k) => (d[k] !== undefined ? d[k] : (m[k] || ''));
  const canRegister = goalIsExh(r) && !exh && !m.goal_at;
  const acts = `${canRegister ? `<button type="button" class="btn bs ct-deal-go" onclick="toggleContactGoal('${id}')" title="전시 진행관리에 «준비중»으로 들어가요">✓ 전시 참가기업으로 등록</button>` : ''}
      ${exh ? '<span class="ct-ok" title="진행 탭 위에 이 상담 내용이 읽기로 보여요">✓ 참가기업 등록됨</span>' : ''}
      <a href="javascript:void(0)" onclick="toggleContactDeal('${id}')" title="«상담 중» 표시만 빼요 — 적은 값은 남아 다시 켜면 보여요">상담 중 끄기</a>`;
  if(!dealEditing(m)){
    const vals = DEAL_FIELDS.map(([k]) => [k, String(m[k] || '').trim()]).filter(([, v]) => v);
    return `<div class="ct-deal ct-deal-sum">
      <span class="ct-deal-t">💬 ${DEAL}</span>
      ${vals.map(([k, v]) => `<span class="ct-deal-i"><b>${DEAL_SHORT[k]}</b> ${escapeHtml(v)}</span>`).join('')}
      ${dealSavedAt[m.id] ? memoState(false, dealSavedAt[m.id]) : ''}
      <a href="javascript:void(0)" class="ct-deal-edit" onclick="editContactDeal('${id}')">수정</a>
      <span class="ct-deal-acts">${acts}</span>
    </div>`;
  }
  const f = Object.fromEntries(DEAL_FIELDS.map(([k, label, ph]) => [k, { label, ph }]));
  const inp = (k, extra = '') => `<input id="dl-${k}-${id}" value="${escapeHtml(val(k))}" placeholder="${escapeHtml(f[k].ph)}" oninput="contactDealInput('${id}','${k}',this.value)"${extra}>`;
  const cf = (k) => { const now = dealConflict(m, k);
    return now === null ? '' : `<div id="dl-cf-${k}-${id}" class="ct-deal-cf" role="status">팀원이 바꿨어요${now ? ` (지금: ${escapeHtml(now)})` : ' (지금: 빈 칸)'} — 저장하면 내 글로 덮어요</div>`; };
  const row = (k, extra) => `<label class="ct-deal-r"><b>${f[k].label}</b>${inp(k, extra)}${cf(k)}</label>`;
  return `<div class="ct-deal">
    <div class="ct-deal-h">💬 ${DEAL}
      <span id="dl-st-${id}" class="ct-deal-dirty">${memoState(Object.keys(d).length > 0, dealSavedAt[m.id])}</span>
      <span class="ct-deal-acts">
        ${asking['deal:' + m.id] ? '' : `<button type="button" class="btn bs bp" onclick="saveContactDeal('${id}')">저장</button>
        ${hasDealNote(m) ? `<a href="javascript:void(0)" class="ct-deal-close" onclick="closeContactDeal('${id}')">닫기</a>` : ''}`}
        ${acts}
      </span></div>
    <div class="ct-deal-g">
      ${row('want_booth', ' title="희망만 적어요 — 확정 부스 타입·수량은 참가 확정 뒤 전시 진행 탭에서 정해요"')}
      ${row('budget')}
      ${row('decider')}
      ${row('next_todo')}
    </div>
    ${asking['deal:' + m.id] ? askBar(`saveContactDeal('${id}')`, `dropContactDeal('${id}')`, `keepContactDeal('${id}')`,
      asking['deal:' + m.id] === 'off' ? '버리고 상담 중 끄기' : '버리고 닫기') : ''}
  </div>`;
}

/* ══════════════════════════════════════════
   기록 남기기
══════════════════════════════════════════ */
/* 명단 한 줄을 고치고 저장한다 — 실패하면 되돌린다 */
async function patchMember(m, patch){
  const before = {};
  Object.keys(patch).forEach(k => { before[k] = m[k] ?? ''; });
  Object.assign(m, patch);
  renderToday(); renderRoundNav();
  busy++;
  const res = await saveRoundMember({ id: m.id, ...patch });
  busy--;
  if(!res.ok){ Object.assign(m, before); renderToday(); renderRoundNav(); return false; }
  return true;
}

/* nextAt — 다음 연락일 칩에서 고른 날(YYYY-MM-DD). pickNext 반응을 nextAt 없이 누르면 칩부터 띄운다 */
export async function recordContact(mid, reaction, nextAt){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  const r = m && roundById(m.round_id);
  const R = REACTIONS[reaction];
  if(!m || !r || !R) return;
  if(R.pickNext && !R.close && nextAt === undefined){
    const memoEl0 = document.getElementById('ca-memo-' + mid);
    if(memoEl0) memoDraft[mid] = memoEl0.value;   // 칩을 그리며 다시 그려도 치던 메모가 남게
    pendingReact[mid] = reaction; activeMid = mid; renderToday();
    return;
  }
  /* «날짜…» 칸은 손으로 지난 날을 칠 수 있다(min은 고르기만 막는다) — 오늘 이전은 받지 않는다(12-02 리뷰) */
  if(nextAt && rejectNextAt(nextAt)) return;
  delete pendingReact[mid];
  const ch = pickedChannel[mid] || r.channel || 'TM';
  const people = peopleOf(m);
  const pid = pickedPersonId(m, people);
  const p = people.find(x => String(x.id) === String(pid));
  const memoEl = document.getElementById('ca-memo-' + mid);
  const note = (memoEl?.value ?? memoDraft[mid] ?? '').trim();
  const a = {
    id: genId('CA-'), round_id: r.id, member_id: m.id, org_id: m.org_id,
    contact_id: p ? String(p.id) : '', contact_name: p ? (p.nameKo || p.nameEn || '') : '',
    // 담당자가 없으면 «대표» 줄로 건 곳 — 기업DB 대표번호·대표 메일을 남긴다(contact_id는 비움)
    phone: p ? (ch === 'TM' ? (p.phone1 || p.phone2 || '') : (p.email1 || ''))
      : !people.length ? String((ch === 'TM' ? coOf(m.org_id)?.phone : coOf(m.org_id)?.email) || '') : '',
    channel: ch, at: nowStamp(), by_email: currentUser?.email || '', by_name: currentUser?.name || '',
    reaction, note,
  };
  CONTACT_ATTEMPTS.push(a);
  const prev = { next_at: m.next_at || '', closed_at: m.closed_at || '', closed_reason: m.closed_reason || '' };
  // 반응을 남기면 «거는 중»도 풀린다
  const patch = { calling_by: '', calling_at: '', ...(R.close
    ? { closed_at: today(), closed_reason: R.label, next_at: '' }
    : { next_at: nextAt !== undefined ? nextAt : R.next ? addDays(R.next) : '' }) };
  prev.calling_by = m.calling_by || ''; prev.calling_at = m.calling_at || '';
  delete memoDraft[mid];
  busy++;
  Object.assign(m, patch);
  renderToday(); renderRoundNav();
  const res = await saveAttempt(a);
  if(!res.ok){
    busy--;
    CONTACT_ATTEMPTS.splice(CONTACT_ATTEMPTS.indexOf(a), 1);
    Object.assign(m, prev);
    if(note) memoDraft[mid] = note;
    renderToday(); renderRoundNav();
    return;
  }
  const res2 = await saveRoundMember({ id: m.id, ...patch });
  busy--;
  if(!res2.ok){ Object.assign(m, prev); renderToday(); renderRoundNav(); }
  /* 카드가 순서 뒤로 가거나 «기다림»으로 빠져 눈앞에서 사라진다 — 무엇을 남겼는지 아래에 알린다.
     저장은 요청 두 번(기록 → 명단 줄)이다. 두 번째가 실패하면 기록은 남고 다음 연락일·끝냄만 빠지므로 그렇다고 알린다(12-02 리뷰) */
  const tail = !res2.ok
    ? ` · <b style="color:#FFB4B4">${R.close ? '끝냄 표시' : '다음 연락일'}은 저장 못 함 — 카드에서 다시 정해 주세요</b>`
    : !R.close && patch.next_at ? ` · 다음 연락 ${escapeHtml(dayLabel(patch.next_at))}` : '';
  contactToast(`<b>${escapeHtml(memberName(m))}</b> — ${escapeHtml(ch)} ${escapeHtml(R.label)}${a.contact_name ? ` (${escapeHtml(a.contact_name)})` : ''} 기록함${tail}`,
    `undoContactAttempt('${escAttr(a.id)}',true)`, a.id);
  trackAction('log', '컨택 기록', memberName(m),
    `<b>${escapeHtml(memberName(m))}</b> · ${escapeHtml(r.name)} · ${escapeHtml(ch)} <b>${escapeHtml(R.label)}</b>${
      a.contact_name ? ` (${escapeHtml(a.contact_name)})` : ''}${note ? ` — ${escapeHtml(note)}` : ''}`,
    { kind: 'round_member', id: m.id });
}

export async function undoContactAttempt(aid, quiet){
  const a = CONTACT_ATTEMPTS.find(x => x.id === aid);
  if(!a || (!quiet && !confirm('방금 남긴 기록을 지울까요?'))) return;
  document.getElementById('contact-toast')?.remove();
  const m = ROUND_MEMBERS.find(x => x.id === a.member_id);
  const i = CONTACT_ATTEMPTS.indexOf(a);
  CONTACT_ATTEMPTS.splice(i, 1);
  renderToday(); renderRoundNav();
  const res = await deleteAttempt(aid);
  if(!res.ok){ CONTACT_ATTEMPTS.push(a); renderToday(); renderRoundNav(); return; }
  // 그 기록이 끝낸 줄이었다면 다시 연다
  if(m && m.closed_at && REACTIONS[a.reaction]?.close) await patchMember(m, { closed_at: '', closed_reason: '' });
}

/* 다음 연락일 검사 — 형식이 틀리거나 오늘 이전이면 거절하고 알린다(참이면 막은 것). recordContact «날짜…»와 카드 «다음 연락» 칸이 같이 쓴다 */
function rejectNextAt(v){
  if(/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= today()) return false;
  renderToday();
  contactToast(`다음 연락일은 오늘(${escapeHtml(today())})부터 고를 수 있어요 — ${escapeHtml(v)}은(는) 저장하지 않았어요`);
  return true;
}
/* 카드 «다음 연락» 칸 — 비우면 지우고, 지난 날·틀린 형식은 받지 않는다(12-13 리뷰, min은 고르기만 막는다) */
export function setContactNext(mid, v){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m || (v && rejectNextAt(v))) return;
  patchMember(m, { next_at: v || '' });
}
/* 바뀌었으면 true. 이미 전시표에 있는 줄은 확정 여부가 달성을 정하므로 여기서 달성일을 켜고 끄지 않는다(카드 «⋯»에도 이 단추가 없다) */
export async function toggleContactGoal(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return false;
  const on = !m.goal_at;
  const r0 = roundById(m.round_id);
  if(exhOf(m, r0)) return false;
  if(on && goalIsExh(r0)){
    if(exhOf(m, r0, removedExhibitors(r0.event_id))){ alert('전시 리스트에서 뺀 기업이에요. 전시 › 기업리스트 › 필터 › «리스트에서 뺌»에서 되돌린 뒤 눌러 주세요.'); return false; }
    const co = coOf(m.org_id);
    const name = co?.nameKo || co?.nameEn || memberName(m);
    if(!confirm(`«${name}»을(를) ${evLabel(r0.event_id)} 전시 참가기업으로 등록할까요?
전시 화면에 «준비중»으로 들어가요. 배정 확정 전까지는 전화 차례에 남아요.`)) return false;
    const res = await batchCreateExhibitors([{ event_id: r0.event_id, org_id: String(m.org_id || '').startsWith('name:') ? '' : String(m.org_id || ''),
      company_key: normalizeCompanyKey(name), company_name: name, status: '준비중', note: `컨택 «${r0.name || ''}»에서 등록`, updated_at: td() }]);
    if(!res.ok){ alert('전시 등록에 실패했어요. 네트워크 확인 후 다시 해 주세요.'); return false; }
    await reloadExhibitors();
    trackAction('add', '전시 참가기업 추가', name, `<b>${escapeHtml(name)}</b>를 <b>${escapeHtml(evLabel(r0.event_id))}</b> 참가기업으로 추가 (컨택에서 등록)`);
    /* 등록만으로는 목표 달성이 아니다 — 목표 달성일을 적지 않는다(적으면 전화 차례에 남은 기업에 메일이 막힌다) */
    if(!lineGoal({}, exhOf(m, r0))){   // 목록을 다시 못 받아 줄이 안 보여도 같다
      renderRoundNav(); renderToday();
      contactToast(`${escapeHtml(name)} — 전시 참가기업으로 등록했어요. 배정 확정 전까지는 전화 차례에 남아요`);
      return true;
    }
  }
  if(await patchMember(m, { goal_at: on ? today() : '' })){
    const r = roundById(m.round_id);
    trackAction('status', on ? '컨택 목표 달성' : '컨택 목표 달성 취소', memberName(m),
      `<b>${escapeHtml(memberName(m))}</b> · ${escapeHtml(r?.name || '')} — ${escapeHtml(r?.goal || '목표')} ${on ? '달성' : '달성 취소'}`,
      { kind: 'round_member', id: m.id });
    return true;
  }
  return false;
}
export async function closeContactMember(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const why = prompt('왜 끝내나요? (예: 대상 아님 · 참가 안 함 · 담당자 없음)', '');
  if(why === null) return;
  delete dealDraft[mid];
  await patchMember(m, { closed_at: today(), closed_reason: why.trim() });
}
/* 연락 안 함으로 옮기기 — 태그를 달고 끝낸다. 여러 곳을 한 번에 */
export async function moveToDnc(mids){
  const ms = mids.map(id => ROUND_MEMBERS.find(x => x.id === id)).filter(m => m && !isDnc(m));
  if(!ms.length) return;
  if(ms.length > 1 && !confirm(`${ms.length}곳을 «연락 안 함» 명단으로 옮길까요?\n이 행사에서는 더 연락하지 않도록 다른 목록에서 빠져요.`)) return;
  const t = today();
  ms.forEach(m => { delete dealDraft[m.id]; });
  const rows = ms.map(m => ({ id: m.id, tags: [...tagsOf(m), DNC].join(','), closed_at: m.closed_at || t, closed_reason: m.closed_reason || DNC }));
  const before = ms.map(m => ({ m, tags: m.tags, closed_at: m.closed_at, closed_reason: m.closed_reason }));
  rows.forEach((row, i) => Object.assign(ms[i], row));
  renderToday(); renderRoundNav();
  busy++;
  const res = ms.length === 1 ? await saveRoundMember(rows[0])
    : await postToSheet({ sheet: 'round_members', action: 'batchUpsert', dataRows: rows }, '연락 안 함으로 옮기기');
  busy--;
  if(!res?.ok){
    before.forEach(b => Object.assign(b.m, { tags: b.tags, closed_at: b.closed_at, closed_reason: b.closed_reason }));
    renderToday(); renderRoundNav(); alert('저장하지 못했어요. 다시 해 주세요.'); return;
  }
  const r = roundById(ms[0].round_id);
  trackAction('edit', '컨택 연락 안 함', r?.name || '', `${ms.length === 1 ? `«${escapeHtml(memberName(ms[0]))}»` : `${ms.length}곳`} → 연락 안 함`);
  contactToast(`${ms.length === 1 ? `«${escapeHtml(memberName(ms[0]))}»을(를) ` : `${ms.length}곳을 `}연락 안 함으로 옮겼어요`, ms.length === 1 ? `restoreFromDnc('${escAttr(ms[0].id)}')` : '');
}
export async function restoreFromDnc(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const patch = { tags: tagsOf(m).filter(t => t !== DNC).join(',') };
  if(m.closed_reason === DNC){ patch.closed_at = ''; patch.closed_reason = ''; }
  await patchMember(m, patch);
}
export function reopenContactMember(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(m) patchMember(m, { closed_at: '', closed_reason: '' });
}
export async function saveContactMemberEdit(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const f = readEditForm(mid) || editDraft[mid];
  if(!f) return;
  const patch = editPatch(m, f);   // 바뀐 칸만 보낸다(팀원이 같은 줄을 고쳐도 안 덮게 — 상담 메모 저장과 같다)
  editOpen.delete(mid); clearAiFill(mid, 'edit'); delete editDraft[mid]; delete asking['edit:' + mid];
  if(!Object.keys(patch).length){ renderToday(); return; }
  if(!(await patchMember(m, patch))){
    editOpen.add(mid); editDraft[mid] = f;   // 저장 못 하면 칸을 다시 열고 치던 값을 남긴다
    renderToday();
    return;
  }
  editSavedAt[mid] = hhmm();
  renderToday();
}
/* askBar [버리고 닫기] / [계속 쓰기] */
export function dropContactEdit(mid){
  delete asking['edit:' + mid]; delete editDraft[mid];
  editOpen.delete(mid); clearAiFill(mid, 'edit');
  renderToday();
}
export function keepContactEdit(mid){
  delete asking['edit:' + mid];
  renderToday();
  document.getElementById('rmf-caution-' + mid)?.focus();
}
/* «상담 중» 켜고 끄기 — tags에 한 단어를 더하거나 뺀다(saveContactMemberEdit처럼 다른 표시는 그대로). 끄면 표시만 빠지고 상담 칸 값은 남는다 */
export async function toggleContactDeal(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const on = !isDeal(m);
  if(!on && dealDraft[mid] && Object.keys(dealDraft[mid]).length){ asking['deal:' + mid] = 'off'; renderToday(); return; }   // 카드 안에서 묻는다(askBar)
  const tags = tagsOf(m).filter(t => t !== DEAL);
  if(on) tags.push(DEAL);
  if(!on){ delete dealDraft[mid]; delete dealBase[mid]; delete asking['deal:' + mid]; }
  if(await patchMember(m, { tags: tags.join(',') })){
    const r = roundById(m.round_id);
    trackAction('status', on ? '컨택 상담 중' : '컨택 상담 중 끔', memberName(m),
      `<b>${escapeHtml(memberName(m))}</b> · ${escapeHtml(r?.name || '')} — ${on ? '상담 중으로' : '상담 중 끔'}`, { kind: 'round_member', id: m.id });
  }
}
/* 저장된 값과 같아지면 «저장 안 한 글»에서 뺀다 — 고쳤다가 되돌리면 «저장 안 됨»이 꺼진다 */
export function contactDealInput(mid, k, v){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  const d = dealDraft[mid] = dealDraft[mid] || {};
  const b = dealBase[mid] = dealBase[mid] || {};
  if(m && String(v).trim() === String(m[k] ?? '').trim()){ delete d[k]; delete b[k]; }
  else { if(!(k in d)) b[k] = m ? String(m[k] ?? '') : ''; d[k] = v; }
  if(!Object.keys(d).length){ delete dealDraft[mid]; delete dealBase[mid]; }
  setState('dl-st-' + mid, memoState(!!dealDraft[mid], dealSavedAt[mid]));
  if(!(k in d)) document.getElementById(`dl-cf-${k}-${mid}`)?.remove();   // 서버 값과 같아졌으면 충돌 줄도 뺀다
}
/* 상담 칸 충돌 — 내 초안이 남은 칸을 팀원이 저장해 서버 값이 초안 시작 때와 달라졌으면 지금 서버 값(문자열), 아니면 null.
   초안은 그대로 둔다. 저장(바뀐 칸만 보냄)하면 내 글로 덮는다. 줄은 저장·버리기·서버 값과 초안이 같아질 때 사라진다 */
function dealConflict(m, k){
  const d = dealDraft[m.id], b = dealBase[m.id];
  if(!d || !(k in d) || !b || !(k in b)) return null;
  const now = String(m[k] ?? '').trim();
  return now !== String(b[k]).trim() && now !== String(d[k]).trim() ? now : null;
}
/* 팀원 기록을 받은 뒤 — 서버 값이 내 초안과 같아진 칸은 초안에서 뺀다(«저장 안 됨»·충돌 줄이 같이 꺼진다) */
function settleDealDrafts(){
  Object.keys(dealDraft).forEach(mid => {
    const m = ROUND_MEMBERS.find(x => x.id === mid), d = dealDraft[mid];
    if(!m) return;
    Object.keys(d).forEach(k => { if(String(d[k]).trim() === String(m[k] ?? '').trim()){ delete d[k]; if(dealBase[mid]) delete dealBase[mid][k]; } });
    if(!Object.keys(d).length){ delete dealDraft[mid]; delete dealBase[mid]; }
  });
}
/* 요약 줄 [수정] — 상담 칸 4개를 연다. [닫기] — 저장 안 한 글이 있으면 카드 안에서 묻고(askBar), 없으면 요약으로 */
export function editContactDeal(mid){
  dealEdit.add(mid);
  renderToday();
  document.getElementById(`dl-want_booth-${mid}`)?.focus();
}
export function closeContactDeal(mid){
  if(dealDraft[mid] && Object.keys(dealDraft[mid]).length){ asking['deal:' + mid] = 'close'; renderToday(); return; }
  delete dealDraft[mid];
  dealEdit.delete(mid);
  renderToday();
}
/* askBar [버리고 닫기]·[버리고 상담 중 끄기] / [계속 쓰기] */
export function dropContactDeal(mid){
  const off = asking['deal:' + mid] === 'off';
  delete asking['deal:' + mid]; delete dealDraft[mid]; delete dealBase[mid]; dealEdit.delete(mid);
  if(off) toggleContactDeal(mid); else renderToday();
}
export function keepContactDeal(mid){
  delete asking['deal:' + mid];
  renderToday();
  document.getElementById(`dl-want_booth-${mid}`)?.focus();
}
/* 저장 안 한 상담 메모 — 카드 메모(memoDraft)처럼 다시 그려도 칸에 다시 채워지니 지우지 않는다(12-14 «쓰던 글이 사라지지 않게»).
   그래서 팀원 기록 받기(syncContactNow)도 막지 않는다 — typing()은 손이 칸에 있을 때만 참(12-13 리뷰의 «받기가 멈춘다»도 같이 풀린다).
   · 끝내기·연락 안 함으로 옮기기·명단에서 빼기는 그 자리에서 지운다
   · 다른 카드를 누르면 지우지 않고 알린다(noteLeftDraft — «카드로 돌아가기»)
   · 화면에서 상담 칸이 사라진 줄의 [수정] 열림(dealEdit)만 그릴 때 닫는다 — 글이 남아 있으면 다시 보일 때 칸이 열린 채로 보인다 */
let droppedDeal = null;            // 옛 «되돌리기» 알림(restoreDealDraft)용 — 이제 글을 지우지 않아 비어 있다(window 이름은 그대로 둔다)
function pruneDealDrafts(){
  [...dealEdit].forEach(mid => { if(!document.getElementById(`dl-want_booth-${mid}`)) dealEdit.delete(mid); });
}
export function restoreDealDraft(){
  if(!droppedDeal) return;
  document.getElementById('contact-toast')?.remove();
  Object.assign(dealDraft, droppedDeal);
  droppedDeal = null;
  renderToday();
}
const DEAL_SAVE_KEYS = DEAL_FIELDS.map(([k]) => k);
const DEAL_LABEL = Object.fromEntries(DEAL_FIELDS.map(([k, l]) => [k, l]));
export async function saveContactDeal(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const vals = {};
  DEAL_SAVE_KEYS.forEach(k => { const el = document.getElementById(`dl-${k}-${mid}`); if(el) vals[k] = String(el.value || '').trim(); });
  const patch = {};
  Object.entries(vals).forEach(([k, v]) => { if(v !== String(m[k] ?? '').trim()) patch[k] = v; });
  delete dealDraft[mid]; delete asking['deal:' + mid];
  const base = dealBase[mid]; delete dealBase[mid];
  if(!Object.keys(patch).length){ dealEdit.delete(mid); renderToday(); contactToast(`<b>${escapeHtml(memberName(m))}</b> — 바뀐 상담 메모가 없어요`); return; }
  dealEdit.delete(mid);   // 저장되면 요약 줄로 — patchMember가 다시 그릴 때 닫혀 있게 먼저 뺀다
  dealSavedAt[mid] = hhmm();
  if(!(await patchMember(m, patch))){
    dealEdit.add(mid);
    delete dealSavedAt[mid];
    dealDraft[mid] = Object.fromEntries(Object.keys(patch).map(k => [k, vals[k]]));   // 저장 못 하면 치던 값을 카드에 남긴다(바뀐 칸만 — «저장 안 됨» 기준과 같게)
    if(base) dealBase[mid] = base;   // 충돌 기준(초안 시작 때 본 값)도 그대로
    renderToday();
    return;
  }
  const r = roundById(m.round_id);
  const what = Object.keys(patch).map(k => escapeHtml(DEAL_LABEL[k])).join(' · ');
  contactToast(`<b>${escapeHtml(memberName(m))}</b> — 상담 메모 저장함 (${what})`);
  trackAction('edit', '컨택 상담 메모', memberName(m),
    `<b>${escapeHtml(memberName(m))}</b> · ${escapeHtml(r?.name || '')} — 상담 메모 ${what} 고침`, { kind: 'round_member', id: m.id });
}
/* 다른 차수로 옮기기 — 명단 줄의 차수만 바꾸고, 이 곳의 연락 기록도 새 차수로 같이 옮긴다 */
export function openMoveMember(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  const cur = m && roundById(m.round_id);
  if(!m) return;
  const rounds = CONTACT_ROUNDS.filter(r => r.id !== m.round_id && r.status !== 'closed')
    .sort((a, b) => (b.event_id === cur?.event_id) - (a.event_id === cur?.event_id) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  if(!rounds.length){ alert('옮길 수 있는 다른 차수가 없어요.'); return; }
  const nAtt = attemptsOf(mid).length;
  overlay('round-move', `
    <div style="display:flex;align-items:center;margin-bottom:4px">
      <div style="font-size:var(--fs-15);font-weight:700">다른 차수로 옮기기</div>
      <button class="btn bs" style="margin-left:auto" onclick="document.getElementById('round-move').remove()">닫기</button>
    </div>
    <div style="font-size:var(--fs-11_5);color:var(--i4);margin-bottom:12px">«${escapeHtml(memberName(m))}» · 지금 «${escapeHtml(cur?.name || '')}»${nAtt ? ` · 연락 기록 ${nAtt}건도 같이 옮겨요` : ''}</div>
    <div style="font-size:var(--fs-12);font-weight:600;margin-bottom:6px">어느 차수로</div>
    <select id="rm-round" style="width:100%;font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs);margin-bottom:12px">
      ${rounds.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(evLabel(r.event_id))} · ${escapeHtml(r.name)}${membersOf(r.id).some(x => String(x.org_id) === String(m.org_id)) ? ' (이미 명단에 있음)' : ''}</option>`).join('')}
    </select>
    <button class="btn bp" onclick="moveMemberCommit('${escAttr(mid)}')">옮기기</button>`);
}
export async function moveMemberCommit(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  const rid = document.getElementById('rm-round')?.value;
  const to = roundById(rid);
  if(!m || !to) return;
  if(membersOf(rid).some(x => String(x.org_id) === String(m.org_id))){ alert(`«${to.name}» 명단에 이미 있는 기업이에요.`); return; }
  const from = m.round_id;
  const atts = attemptsOf(mid);
  m.round_id = rid; atts.forEach(a => { a.round_id = rid; });
  const undo = () => { m.round_id = from; atts.forEach(a => { a.round_id = from; }); renderToday(); renderRoundNav(); };
  const res = await postToSheet({ sheet: 'round_members', action: 'batchUpsert', dataRows: [{ id: m.id, round_id: rid }] }, '컨택 차수 옮기기');
  if(!res.ok){ undo(); return; }
  if(atts.length){
    const r2 = await postToSheet({ sheet: 'contact_attempts', action: 'batchUpsert', dataRows: atts.map(a => ({ id: a.id, round_id: rid })) }, '컨택 기록 차수 옮기기');
    if(!r2.ok) alert('명단은 옮겼는데 연락 기록 차수를 못 바꿨어요. 다시 시도해 주세요.');
  }
  document.getElementById('round-move')?.remove();
  trackAction('edit', '컨택 차수 옮김', memberName(m), `«${escapeHtml(memberName(m))}» ${escapeHtml(roundById(from)?.name || '')} → ${escapeHtml(to.name)}`);
  renderToday(); renderRoundNav();
  contactToast(`«${escapeHtml(memberName(m))}»을(를) «${escapeHtml(to.name)}»(으)로 옮겼어요`);
}
export async function removeContactMember(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m || attemptsOf(mid).length) return;
  if(!confirm(`«${memberName(m)}»을(를) 이 차수 명단에서 뺄까요?`)) return;
  const i = ROUND_MEMBERS.indexOf(m);
  ROUND_MEMBERS.splice(i, 1);
  renderToday(); renderRoundNav();
  const res = await deleteRoundMembers([mid]);
  if(!res.ok){ ROUND_MEMBERS.splice(i, 0, m); renderToday(); renderRoundNav(); }
}

/* 여러 곳을 한 번에 뺀다. 연락 기록이 있는 곳은 기록을 지우지 않도록 빼지 않고 «종료»로 닫는다.
   영업 DB는 그대로 둔다 — 그 행사의 다른 차수에서 다시 쓸 수 있다(docs/manual-db-axes.md) */
export async function removeOrCloseMembers(mids, { ask = true } = {}){
  const ms = mids.map(id => ROUND_MEMBERS.find(x => x.id === id)).filter(Boolean);
  if(!ms.length) return false;
  const del = ms.filter(m => !attemptsOf(m.id).length);
  const close = ms.filter(m => attemptsOf(m.id).length && !m.closed_at);
  if(ask && !confirm(`${ms.length}곳을 컨택 명단에서 뺄까요?
`
    + (del.length ? `· 연락 기록 없는 ${del.length}곳 — 명단에서 뺍니다
` : '')
    + (close.length ? `· 연락 기록 있는 ${close.length}곳 — 기록을 남기고 «종료»로 닫습니다
` : '')
    + '영업 DB 표시는 그대로 둡니다.')) return false;
  if(del.length){
    const idx = del.map(m => [m, ROUND_MEMBERS.indexOf(m)]);
    del.forEach(m => ROUND_MEMBERS.splice(ROUND_MEMBERS.indexOf(m), 1));
    renderToday(); renderRoundNav();
    const res = await deleteRoundMembers(del.map(m => m.id));
    if(!res.ok){ idx.forEach(([m]) => ROUND_MEMBERS.push(m)); renderToday(); renderRoundNav(); return false; }
  }
  for(const m of close) await patchMember(m, { closed_at: today(), closed_reason: '명단에서 뺌' });
  const r = roundById(ms[0].round_id);
  trackAction('delete', '컨택 명단 빼기', r?.name || '', `${escapeHtml(r?.name || '')} — ${del.length}곳 뺌${close.length ? `, ${close.length}곳 종료` : ''}`);
  return true;
}

/* 컨택 탭 — 이 차수 명단에서 여러 곳을 골라 한 번에 빼는 창 */
export function openBulkRemove(){
  const r = roundById(curRoundId);
  if(!r) return;
  const ms = membersOf(r.id).sort((a, b) => memberName(a).localeCompare(memberName(b), 'ko'));
  overlay('round-remove', `
    <div style="display:flex;align-items:center;margin-bottom:4px">
      <div style="font-size:var(--fs-15);font-weight:700">명단에서 여러 곳 빼기</div>
      <button class="btn bs" style="margin-left:auto" onclick="document.getElementById('round-remove').remove()">닫기</button>
    </div>
    <div style="font-size:var(--fs-11_5);color:var(--i4);margin-bottom:8px">${escapeHtml(r.name)} · ${ms.length}곳 · 연락 기록이 있는 곳은 «종료»로 닫아요</div>
    <input type="text" placeholder="기업명으로 찾기" oninput="bulkRemoveFilter(this.value)" style="width:100%;font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs);margin-bottom:6px">
    <div style="font-size:var(--fs-11);margin-bottom:4px">
      <a href="javascript:void(0)" onclick="bulkRemoveAll(true)" style="color:var(--a)">보이는 것 모두</a>
      <a href="javascript:void(0)" onclick="bulkRemoveAll(false)" style="color:var(--a);margin-left:6px">모두 해제</a></div>
    <div id="rr-list" style="max-height:320px;overflow:auto;border:1px solid var(--i7);border-radius:var(--rs);padding:4px 8px;margin-bottom:8px">
      ${ms.map(m => { const n = attemptsOf(m.id).length; return `<label data-nm="${escAttr(memberName(m).toLowerCase())}" style="display:flex;gap:6px;align-items:center;font-size:var(--fs-12);padding:2px 0">
        <input type="checkbox" value="${escAttr(m.id)}" onchange="bulkRemoveCount()">
        ${escapeHtml(memberName(m))} <span style="font-size:var(--fs-10_5);color:var(--i4)">${m.closed_at ? '종료됨' : n ? `기록 ${n}건 → 종료` : ''}${m.source ? ' · ' + escapeHtml(m.source) : ''}</span></label>`; }).join('')}
    </div>
    <button class="btn bp" id="rr-go" disabled onclick="bulkRemoveCommit()">0곳 빼기</button>`);
}
export function bulkRemoveFilter(v){
  const q = v.trim().toLowerCase();
  document.querySelectorAll('#rr-list label').forEach(l => { l.style.display = !q || l.dataset.nm.includes(q) ? 'flex' : 'none'; });
}
export function bulkRemoveAll(on){
  document.querySelectorAll('#rr-list label').forEach(l => { if(l.style.display !== 'none') l.querySelector('input').checked = on; });
  bulkRemoveCount();
}
export function bulkRemoveCount(){
  const n = document.querySelectorAll('#rr-list input:checked').length;
  const b = document.getElementById('rr-go');
  if(b){ b.textContent = `${n}곳 빼기`; b.disabled = !n; }
}
export async function bulkRemoveCommit(){
  const ids = [...document.querySelectorAll('#rr-list input:checked')].map(i => i.value);
  if(await removeOrCloseMembers(ids)) document.getElementById('round-remove')?.remove();
}

export function setContactFil(k){ stFil = k; showLimit = 150; renderToday(); }
export function setContactSrc(v){ srcFil = v; showLimit = 150; renderToday(); }
export function setContactInt(v){ intFil = v; showLimit = 150; renderToday(); }
export function setContactNotToday(on){ notTodayFil = !!on; showLimit = 150; renderToday(); }
export function setContactMiss(on){ missFil = !!on; showLimit = 150; renderToday(); }
export function setContactDealFil(on){ dealFil = !!on; showLimit = 150; renderToday(); }
/* 치던 메모는 담아만 둔다 — 다시 그리지 않는다 */
/* TM 걸기 전에 이 기업이 어느 행사에 어떤 역할로 왔는지 — 기업DB(co.events)와 같은 값. 최근 행사부터 */
/* AI 영업 방향 — 이 회사는 어떤 곳이고 어떻게 다가갈지. 담당자 이름·번호·메일은 보내지 않는다 */
function pitchBox(m){
  const p = aiPitch[m.id];
  const link = `<a href="javascript:void(0)" onclick="askContactPitch('${escAttr(m.id)}')" style="color:var(--a)">${p && !p.loading ? '↻ 다시 분석' : '✨ AI 영업 방향'}</a>`;
  if(!p) return '';   // 처음 «✨ AI 영업 방향» 링크는 카드의 .ct-meta 줄에 있다
  if(p.loading) return `<div style="font-size:var(--fs-11);color:var(--i4);margin-top:4px">✨ 회사를 검색하고 연락 기록을 살펴보는 중… (20~40초)</div>`;
  if(p.error) return `<div style="font-size:var(--fs-11);color:var(--re);margin-top:4px">AI 분석 실패 — ${escapeHtml(p.error)} · ${link}</div>`;
  const row = (k, v) => v ? `<div><b style="color:var(--i2)">${k}</b> ${escapeHtml(v)}</div>` : '';
  return `<div style="font-size:var(--fs-11_5);line-height:1.55;color:var(--i2);background:var(--ad);border-radius:var(--rs);padding:6px 9px;margin-top:5px">
    ${row('어떤 회사', p.profile)}${row('최근 소식', p.news)}${row('중요한 상대', p.whom)}${row('왜 맞나', p.fit)}${row('영업 방향', p.angle)}
    ${p.talk?.length ? `<div><b style="color:var(--i2)">꺼낼 말</b><ul style="margin:2px 0 2px 18px;padding:0">${p.talk.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul></div>` : ''}
    ${row('다음 행동', p.next)}
    ${p.caution ? `<div style="color:var(--re)">⚠ ${escapeHtml(p.caution)}</div>` : ''}
    <div style="font-size:var(--fs-10_5);color:var(--i4);margin-top:2px">${p.sure ? '' : '정보가 적어 짐작이 섞였어요 · '}AI 답이니 확인하고 쓰세요 · ${link} · <a href="javascript:void(0)" onclick="closeContactPitch('${escAttr(m.id)}')" style="color:var(--i4)">닫기</a></div>
  </div>`;
}
export async function askContactPitch(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const r = roundById(m.round_id) || {};
  const co = coOf(m.org_id) || {};
  const ev = evOf(r.event_id) || {};
  aiPitch[mid] = { loading: true }; renderToday();
  const atts = attemptsOf(m.id);
  const j = await aiContactPitch({
    today: today(),
    org: { ko: co.nameKo || memberName(m), en: co.nameEn || '', country: co.country || '', kind: co.kind || '',
      sectors: (co.sectors || []).join(', '), website: co.website || '', products: co.products || '', intro: co.intro || '' },
    history: (co.events || []).map(e => ({ event: e.short || e.name, roles: (e.roles || []).join('·') })),
    round: { event: evLabel(r.event_id), date: ev.date || '', name: r.name || '', channel: r.channel || '', goal: r.goal || '' },
    attempts: atts.map(a => ({ date: String(a.at || '').slice(0, 10), channel: a.channel || r.channel || '',
      reaction: REACTIONS[a.reaction]?.label || a.reaction || '', note: a.note || '' })),
  });
  aiPitch[mid] = j.ok ? j : { error: j.error || '실패' };
  if(j.ok) trackAction('log', '컨택 AI 영업 방향', memberName(m), escapeHtml(memberName(m)));
  renderToday();
}
export function closeContactPitch(mid){ delete aiPitch[mid]; renderToday(); }

/* ══════════════════════════════════════════
   기업 요약 — 통화 전에 이 기업을 한 화면에서 파악한다(12-02). 읽기만 한다.
   기업 정보 정본은 기업DB(co-db.js) — 고치기는 기업명 → «기업DB에서 열기»에서.
   지난 대화 요지는 모든 차수·행사의 메모를 최근 순으로 그대로 모은 것(AI로 보내지 않는다).
══════════════════════════════════════════ */
const coSumOpen = new Set();
export function toggleContactCoSum(mid){ coSumOpen.has(mid) ? coSumOpen.delete(mid) : coSumOpen.add(mid); renderToday(); }
let mailAsked = false;             // 메일 기록 받기는 한 번만 청한다(api/lazy-logs.js)
function coSummary(r, m, co, people){
  const blk = (title, body, wide) => `<div${wide ? ' class="ct-sum-wide"' : ''}><div class="ct-sum-h">${title}</div>${body}</div>`;
  const kv = (k, v) => v ? `<div><span class="ct-sum-k">${k}</span> ${v}</div>` : '';
  const web = co.website || '';
  const intro = String(co.intro || '').split(/\r?\n/).map(x => x.trim()).find(Boolean) || '';
  const coBody = kv('섹터', (co.sectors || []).map(x => `<span class="pill p-teal">${escapeHtml(x)}</span>`).join(' '))
    + kv('업종', escapeHtml(co.kind || '')) + kv('품목', escapeHtml(co.products || ''))
    + kv('웹', web ? `<a href="${escAttr(/^https?:/i.test(web) ? web : 'https://' + web)}" target="_blank" rel="noopener" style="color:var(--a)">${escapeHtml(web)}</a>` : '')
    + kv('소개', escapeHtml(intro.length > 140 ? intro.slice(0, 140) + '…' : intro))
    + kv('기업 메모', escapeHtml(co.notes || ''));
  const evs = (co.events || []).slice().sort((a, b) => String(b.date || b.year || '').localeCompare(String(a.date || a.year || '')));
  const evBody = evs.map(e => `<div><b>${escapeHtml(e.short || e.name || evLabel(e.key))}</b>${(e.roles || []).length ? ` · ${escapeHtml(e.roles.join('·'))}` : ''}${
    (e.people || []).length ? ` <span class="ct-sum-k">— ${escapeHtml(e.people.join(', '))}</span>` : ''}</div>`).join('');
  const all = fullContacts(co), left = all.length - all.filter(c => !hasLeft(c)).length;
  const pBody = people.map(p => `<div><b>${escapeHtml(p.nameKo || p.nameEn || '')}</b> <span class="ct-sum-k">${escapeHtml([p.deptKo, p.titleKo].filter(Boolean).join(' '))}</span>${
    eventsOfPerson(p.id).slice(0, 3).map(e => ` <span class="pill ${e.key === r.event_id ? 'p-blue' : 'p-gray'}">${escapeHtml(e.label)}</span>`).join('')}</div>`).join('')
    + (left ? `<div class="ct-sum-k">퇴사 ${left}명</div>` : '');
  const ourBody = kv('우리 담당', escapeHtml(repLabel(m.assignee) || '없음')) + kv('주의사항', m.caution ? `<span style="color:var(--re)">${escapeHtml(m.caution)}</span>` : '')
    + kv('통화 가능 시간', escapeHtml(m.call_hours || ''));
  const notes = newestFirst(CONTACT_ATTEMPTS.filter(a => a.org_id === m.org_id && String(a.note || '').trim())).slice(0, 5);
  const noteBody = notes.map(a => { const rr = roundById(a.round_id);
    return `<div class="ct-sum-note"><span class="ct-sum-k">${escapeHtml(String(a.at || '').slice(0, 10))} · ${escapeHtml([rr ? evLabel(rr.event_id) : '', rr?.name || ''].filter(Boolean).join(' '))} · ${escapeHtml(REACTIONS[a.reaction]?.label || a.reaction || '')}${a.by_name ? ` · ${escapeHtml(a.by_name)}` : ''}</span> ${escapeHtml(a.note)}</div>`; }).join('');
  /* 전시 참가(모든 행사) · 주고받은 메일 수 — 메일 본문은 기업DB·전시 화면에서 */
  const key = normalizeCompanyKey(co.nameKo || co.nameEn || '');
  const exs = EXHIBITORS.filter(x => !isRemoved(x)).filter(x => (x.org_id && x.org_id === m.org_id) || (key && (x.company_key === key || normalizeCompanyKey(x.company_name || '') === key)));
  let mail;
  if(logsLoaded('mail')){
    const ids = new Set(exs.map(x => x.id));
    const n = EXH_LOGS.filter(l => ids.has(l.exhibitor_id) && (l.direction === 'in' || l.direction === 'out')).length;
    mail = `메일 ${n}통`;
  } else if(!mailAsked){
    mailAsked = true;
    ensureLogs('mail').then(ok => { if(ok) renderToday(); });
    mail = '메일 기록 불러오는 중…';
  } else mail = '메일 기록을 아직 못 불러왔어요';
  const dm = CONTACT_ATTEMPTS.filter(a => a.org_id === m.org_id && a.channel === 'DM').length;
  const exBody = exs.map(x => `<div><b>${escapeHtml(evLabel(x.event_id))}</b> · ${escapeHtml(x.status || '')}${x.booth_no ? ` · 부스 ${escapeHtml(x.booth_no)}` : ''}</div>`).join('')
    + `<div class="ct-sum-k">${escapeHtml(mail)}${exs.length ? '(전시)' : ''} · 컨택 DM ${dm}건</div>`;
  return `<div class="ct-sum">
    ${blk('기업', coBody || '<span class="ct-sum-k">기업DB에 적힌 것이 없어요</span>')}
    ${blk('우리 담당 · 주의', ourBody)}
    ${blk(`참가 이력 ${evs.length}`, evBody || '<span class="ct-sum-k">없음</span>')}
    ${blk(`소속 연락처 ${people.length}`, pBody || '<span class="ct-sum-k">없음</span>')}
    ${blk(`지난 대화 요지 — 모든 차수의 메모 최근 ${notes.length}줄`, noteBody || '<span class="ct-sum-k">남긴 메모가 없어요</span>', true)}
    ${blk(`전시 참가 ${exs.length} · 메일`, exBody, true)}
  </div>`;
}

function histLine(co){
  const evs = (co?.events || []).slice().sort((a, b) => String(b.date || b.year).localeCompare(String(a.date || a.year)));
  if(!evs.length) return co ? `<div class="ct-hist">참가 이력 없음</div>` : '';
  return `<div class="ct-hist">
    <span>참가 이력</span>
    ${evs.slice(0, 3).map(e => `<span class="pill p-gray" title="${escAttr([e.name, e.roles.join('·'), e.people.join(', ')].filter(Boolean).join(' — '))}">${escapeHtml(e.short || e.name)}${e.roles.length ? ` · ${escapeHtml(e.roles.join('·'))}` : ''}</span>`).join('')}
    ${evs.length > 3 ? `<span class="pill p-gray" title="${escAttr(evs.slice(3).map(e => e.short || e.name).join(', '))}">+${evs.length - 3}</span>` : ''}
  </div>`;
}
export function contactMemo(mid, v){ memoDraft[mid] = v; updateRuleHint(mid, v); setState('ca-memo-st-' + mid, memoDraftState(mid)); }
/* 카드 메모의 저장은 결과 단추다(따로 «저장» 단추를 두면 같은 일을 하는 단추가 둘이 된다) — 치는 동안 «저장 안 됨»과 그 길을 보여 준다 */
const memoDraftState = (mid) => memoState(!!String(memoDraft[mid] || '').trim(), '',
  pendingReact[mid] ? '다음 연락일을 고르면 이 메모와 같이 저장돼요' : '결과 단추를 누르면 이 메모와 같이 저장돼요');

/* ── 저장한 메모 — 읽기 · [수정] ──
   읽기: 오늘 내가 남긴 마지막 기록의 메모를 «✓ 저장됨 14:32»와 함께 카드 오른쪽 위에 보여 준다.
   [수정](또는 왼쪽 기록 줄의 «메모 수정»): 그 자리에서 칸을 열고 [저장]은 기록 메모 고치기 한 길(contact-mails.js contactAttemptMemo,
   contact_attempts.note만 바꾼다 — 반응·시각·사람은 그대로). 고칠 수 있는 것은 내가 남긴 기록뿐(«되돌리기»와 같은 기준) */
const svDirty = (aid) => {
  const a = CONTACT_ATTEMPTS.find(x => x.id === aid);
  return !!a && savedDraft[aid] !== undefined && String(savedDraft[aid]).trim() !== String(a.note || '').trim();
};
function savedMemoHtml(m, atts){
  const aid = savedEdit[m.id];
  const a = aid ? (atts.find(x => x.id === aid) || CONTACT_ATTEMPTS.find(x => x.id === aid)) : atts[0];
  if(!a) return '';
  const id = escAttr(a.id), mid = escAttr(m.id);
  const what = `${escapeHtml(String(a.at || '').slice(5, 16))} ${escapeHtml(REACTIONS[a.reaction]?.label || a.reaction || '')} 기록의 메모`;
  if(aid){
    const v = savedDraft[a.id] ?? a.note ?? '';
    return `<div class="ct-saved ct-saved-on">
      <div class="ct-saved-h"><span>${what} 수정</span><span id="ca-sv-st-${id}">${memoState(svDirty(a.id), savedAt[a.id])}</span></div>
      <textarea id="ca-sv-${id}" class="ct-memo ct-saved-t" rows="3" oninput="contactSavedMemoInput('${id}',this.value)" placeholder="통화 내용·관심 분야·다음에 할 말">${escapeHtml(v)}</textarea>
      ${asking['sv:' + a.id] ? askBar(`saveContactSavedMemo('${mid}','${id}')`, `dropContactSavedMemo('${mid}','${id}')`, `keepContactSavedMemo('${id}')`)
        : `<div class="ct-saved-btns"><button type="button" class="btn bs bp" onclick="saveContactSavedMemo('${mid}','${id}')">저장</button>
          <button type="button" class="btn bs" onclick="closeContactSavedMemo('${mid}','${id}')">닫기</button></div>`}
    </div>`;
  }
  if(!(a.by_email && a.by_email === currentUser?.email) || String(a.at || '').slice(0, 10) !== today()) return '';
  return `<div class="ct-saved">
    <div class="ct-saved-h">${memoState(false, savedAt[a.id] || String(a.at || '').slice(11, 16))}<span>${what}</span>
      <button type="button" class="btn bs ct-saved-edit" onclick="editContactSavedMemo('${mid}','${id}')">수정</button></div>
    ${String(a.note || '').trim() ? `<div class="ct-saved-txt">${escapeHtml(a.note)}</div>` : '<div class="ct-sub">메모 없이 기록했어요 — [수정]을 눌러 적을 수 있어요</div>'}
  </div>`;
}
export function editContactSavedMemo(mid, aid){
  if(!CONTACT_ATTEMPTS.some(x => x.id === aid)) return;
  const was = savedEdit[mid];
  if(was && was !== aid && svDirty(was)){ asking['sv:' + was] = 'close'; renderToday(); return; }   // 다른 기록을 열기 전에 치던 글부터
  if(was && was !== aid) closeSaved(mid, was);
  savedEdit[mid] = aid; activeMid = mid;
  renderToday();
  const ta = document.getElementById('ca-sv-' + aid);
  if(ta){ ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
export function contactSavedMemoInput(aid, v){
  savedDraft[aid] = v;
  setState('ca-sv-st-' + aid, memoState(svDirty(aid), savedAt[aid]));
}
function closeSaved(mid, aid){ delete savedEdit[mid]; delete savedDraft[aid]; delete asking['sv:' + aid]; }
export async function saveContactSavedMemo(mid, aid){
  const a = CONTACT_ATTEMPTS.find(x => x.id === aid);
  if(!a) return;
  const v = document.getElementById('ca-sv-' + aid)?.value ?? savedDraft[aid] ?? a.note ?? '';
  savedDraft[aid] = v;
  if(String(v).trim() === String(a.note || '').trim()){ closeSaved(mid, aid); renderToday(); return; }
  setState('ca-sv-st-' + aid, '<span class="ct-st">저장 중…</span>');
  await window.contactAttemptMemo(aid, v);   // 실패하면 그쪽이 a.note를 되돌린다 — 칸과 글은 그대로 두고 알린다
  if(a.note !== String(v).trim()){ setState('ca-sv-st-' + aid, '<span class="ct-st ct-st-err">저장 못 함 — 다시 눌러 주세요</span>'); return; }
  savedAt[aid] = hhmm();
  closeSaved(mid, aid);
  renderToday();
}
export function closeContactSavedMemo(mid, aid){
  if(svDirty(aid)){ asking['sv:' + aid] = 'close'; renderToday(); return; }
  closeSaved(mid, aid); renderToday();
}
export function dropContactSavedMemo(mid, aid){ closeSaved(mid, aid); renderToday(); }
export function keepContactSavedMemo(aid){ delete asking['sv:' + aid]; renderToday(); document.getElementById('ca-sv-' + aid)?.focus(); }

/* 다른 카드로 옮길 때 — 앞 카드에 저장 안 한 글이 있으면 알린다. 글은 지우지 않고 카드에 그대로 둔다(돌아가면 이어 쓴다).
   «메모 더 쓰기» 칸이 떠 있으면 알리지 않는다 — 새 알림이 그 칸을 덮으며 저장해 버린다(contactToast) */
function unsavedOf(mid){
  const what = [];
  if(String(memoDraft[mid] || '').trim()) what.push('메모');
  if(savedEdit[mid] && svDirty(savedEdit[mid])) what.push('고치던 기록 메모');
  if(Object.keys(dealDraft[mid] || {}).length) what.push('상담 메모');
  if(editOpen.has(mid) && editDirty(mid)) what.push('담당·표시·주의사항');
  return what;
}
function noteLeftDraft(mid){
  const what = unsavedOf(mid);
  if(!what.length || document.getElementById('ct-toast-memo')) return;
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  contactToast(`${m ? `<b>${escapeHtml(memberName(m))}</b> — ` : ''}${escapeHtml(what.join('·'))} 저장 안 됨 · 쓰던 글은 카드에 그대로 있어요`, '', '', mid);
}
export function goContactCard(mid){
  document.getElementById('contact-toast')?.remove();
  if(evAll && evAllTab === 'orgs' && !cardOf(mid)) openEvLine(mid);
  const c = cardOf(mid);
  if(!c){ contactToast('그 카드가 지금 목록에 없어요 — 거르기를 풀면 보여요. 쓰던 글은 그대로 있어요'); return; }
  activeMid = mid; markCur();
  c.scrollIntoView({ block: 'center' });
  const el = String(memoDraft[mid] || '').trim() ? document.getElementById('ca-memo-' + mid)
    : savedEdit[mid] ? document.getElementById('ca-sv-' + savedEdit[mid])
    : dealDraft[mid] ? c.querySelector('.ct-deal input')
    : document.getElementById('rmf-caution-' + mid);
  el?.focus({ preventScroll: true });
}

/* «거는 중» — 전화번호를 누르면(fromTel) 찍고, 단추는 찍고 풀기를 오간다.
   팀원이 거는 중이면 한 번 묻는다. 전화번호 링크에서 false를 돌려주면 전화가 걸리지 않는다 */
export function markCalling(mid, fromTel){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return true;
  const c = callingOf(m);
  if(c && !c.me && !confirm(`${c.by} 님이 ${c.mins ? `${c.mins}분 전부터` : '방금'} 이곳에 거는 중이에요. 그래도 걸까요?`)) return false;
  if(c && c.me && !fromTel){ patchMember(m, { calling_by: '', calling_at: '' }); return true; }
  if(!(c && c.me)) patchMember(m, { calling_by: myName(), calling_at: nowStamp() });
  return true;
}

/* 아래 알림 — 6초 뒤 사라진다. 되돌리기를 누르면 방금 기록을 지운다.
   aid를 주면 «메모 더 쓰기» — 카드가 목록에서 빠진 뒤에도 방금 기록의 메모를 그 자리에서 고친다 */
function contactToast(html, undo, aid, back){
  /* «메모 더 쓰기» 칸에 저장 안 한 글이 있으면 새 알림이 덮기 전에 같은 길(contactAttemptMemo)로 저장한다 —
     다음 곳을 기록하면 쓰던 글이 조용히 사라졌다(12-02 리뷰). 실패하면 저장 함수가 빨간 알림을 띄운다 */
  const ta = document.getElementById('ct-toast-memo');
  const pa = ta && CONTACT_ATTEMPTS.find(x => x.id === ta.dataset.aid);
  if(pa && ta.value.trim() !== String(pa.note || '').trim()){
    window.contactAttemptMemo(pa.id, ta.value);
    html += ` · <span style="opacity:.8">앞 기록(${escapeHtml(memberNameOfAttempt(pa))})에 쓰던 메모는 저장함</span>`;
  }
  document.getElementById('contact-toast')?.remove();
  const el = document.createElement('div');
  el.id = 'contact-toast';
  el.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:1100;background:var(--i1);color:var(--on);border-radius:var(--r);padding:9px 14px;font-size:var(--fs-12);display:flex;gap:12px;align-items:center;flex-wrap:wrap;box-shadow:var(--shl);max-width:calc(100vw - 32px)';
  el.innerHTML = `<span>${html}</span>${aid ? `<a href="javascript:void(0)" onclick="contactToastMemo('${escAttr(aid)}')" style="color:#9DB4FF;font-weight:700;white-space:nowrap">메모 더 쓰기</a>` : ''}${undo ? `<a href="javascript:void(0)" onclick="${undo}" style="color:#9DB4FF;font-weight:700;white-space:nowrap">되돌리기</a>` : ''}${back ? `<a href="javascript:void(0)" onclick="goContactCard('${escAttr(back)}')" style="color:#9DB4FF;font-weight:700;white-space:nowrap">카드로 돌아가기</a>` : ''}`;
  document.body.appendChild(el);
  el._t = setTimeout(() => { if(el.isConnected) el.remove(); }, 6000);
}
/* «메모 더 쓰기» — 알림을 메모 칸으로 펼친다(닫을 때까지 안 사라짐).
   저장은 연락처 상세의 기록 메모 고치기(contact-mails.js contactAttemptMemo)와 같은 길 — contact_attempts.note */
export function contactToastMemo(aid){
  const el = document.getElementById('contact-toast');
  const a = CONTACT_ATTEMPTS.find(x => x.id === aid);
  if(!el || !a) return;
  clearTimeout(el._t);
  const id = escAttr(aid);
  el.innerHTML = `<div style="display:flex;flex-direction:column;gap:6px">
    <span>${escapeHtml(memberNameOfAttempt(a))} — ${escapeHtml(REACTIONS[a.reaction]?.label || a.reaction || '')} 기록의 메모</span>
    <textarea id="ct-toast-memo" data-aid="${id}" class="ct-toast-memo" rows="6" oninput="contactToastMemoInput('${id}',this.value)" placeholder="통화 내용·관심 분야·다음에 할 말">${escapeHtml(a.note || '')}</textarea>
    <div id="ct-tm-btns" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn bs bp" onclick="saveContactToastMemo('${id}')">메모 저장</button>
      <button class="btn bs" onclick="closeContactToastMemo('${id}')">닫기</button>
      <span id="cm-msg-${id}" class="ct-tm-st">${memoState(false, savedAt[aid])}</span></div>
    <div id="ct-tm-ask" hidden>${askBar(`saveContactToastMemo('${id}')`, `document.getElementById('contact-toast')?.remove()`, `keepContactToastMemo()`)}</div></div>`;
  const ta = document.getElementById('ct-toast-memo');
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
}
/* 알림 메모 칸 — 치는 동안 «저장 안 됨», [닫기]를 누르면 저장 안 한 글이 있을 때 알림 안에서 붙잡는다 */
const toastMemoDirty = (aid) => {
  const ta = document.getElementById('ct-toast-memo'), a = CONTACT_ATTEMPTS.find(x => x.id === aid);
  return !!(ta && a) && ta.value.trim() !== String(a.note || '').trim();
};
export function contactToastMemoInput(aid, v){
  setState('cm-msg-' + aid, memoState(toastMemoDirty(aid), savedAt[aid]));
}
function toastAsk(on){
  const b = document.getElementById('ct-tm-btns'), q = document.getElementById('ct-tm-ask');
  if(b) b.style.display = on ? 'none' : 'flex';   // 단추 줄은 style에 display:flex가 있어 hidden이 먹지 않는다
  if(q) q.hidden = !on;
}
export function closeContactToastMemo(aid){
  if(toastMemoDirty(aid)) toastAsk(true); else document.getElementById('contact-toast')?.remove();
}
export function keepContactToastMemo(){ toastAsk(false); document.getElementById('ct-toast-memo')?.focus(); }
const memberNameOfAttempt = (a) => { const m = ROUND_MEMBERS.find(x => x.id === a.member_id); return m ? memberName(m) : ''; };
export async function saveContactToastMemo(aid){
  const v = document.getElementById('ct-toast-memo')?.value ?? '';
  await window.contactAttemptMemo(aid, v);   // 실패하면 그쪽이 «저장 못 함»을 cm-msg-에 띄우고 값을 되돌린다
  const a = CONTACT_ATTEMPTS.find(x => x.id === aid);
  if(a && a.note === String(v).trim()){
    savedAt[aid] = hhmm();
    toastAsk(false);   // [저장]을 «저장 안 한 글» 안내에서 눌렀으면 단추 줄로 돌린다
    setState('cm-msg-' + aid, memoState(false, savedAt[aid]));
    renderToday();
    setTimeout(() => document.getElementById('contact-toast')?.remove(), 1500);
  }
}

/* ══════════════════════════════════════════
   단축키 1~5 — 반응 단추(mainReactions 순서). 누르는 곳은 «지금 카드»:
   마지막으로 누른 카드, 없거나 목록에서 빠졌으면 맨 위 카드(테두리로 보인다).
   입력칸(메모·날짜·고르기)에 손이 가 있거나 창이 떠 있으면 동작하지 않는다 — 치던 글자로 기록되지 않게.
══════════════════════════════════════════ */
let activeMid = null;
const cardOf = (mid) => (mid ? document.getElementById('rm-' + mid) : null);
function curCard(){
  const a = cardOf(activeMid);
  if(a && a.querySelector('.ct-acts')) return a;
  return [...document.querySelectorAll('#v-today [id^="rm-"]')].find(el => el.querySelector('.ct-acts')) || null;
}
function markCur(){
  document.querySelectorAll('#v-today .ct-cur').forEach(el => el.classList.remove('ct-cur'));
  curCard()?.classList.add('ct-cur');
}
/* 컨택 창(차수·명단·메일·기업 정보)은 이름으로, 그 밖의 드로어(연락처 상세 등)·전역 모달·덮개 창은
   overlay-nav.js anyOverlayOpen으로 막는다 — 기업명 → 기업 정보 → 담당자를 누르면 연락처 서랍이 떠 있는데
   숫자 키가 서랍 뒤 카드에 기록됐다(12-02 리뷰) */
const OVERLAYS = ['round-ed', 'round-fill', 'round-import', 'round-assign', 'round-move', 'round-remove', 'round-send', 'round-mail', 'co-peek'];
const shortcutsOn = () => curApp === 'crm' && crmV === 'today' && (!evAll || (evAllTab === 'orgs' && !!evOpen)) && !!document.getElementById('v-today')?.offsetParent
  && !OVERLAYS.some(id => document.getElementById(id)) && !anyOverlayOpen();
document.addEventListener('mousedown', (e) => {
  const c = e.target.closest?.('#v-today [id^="rm-"]');
  if(c){ const was = activeMid; activeMid = c.id.slice(3); if(was && was !== activeMid) noteLeftDraft(was); markCur(); }
  // 열어 둔 «⋯» 메뉴는 밖을 누르면 닫는다
  document.querySelectorAll('details.ct-more[open]').forEach(d => { if(!d.contains(e.target)) d.removeAttribute('open'); });
});
document.addEventListener('keydown', (e) => {
  // 메모를 쓰다 Esc — 칸에서 나와 바로 숫자 키로 기록한다
  if(e.key === 'Escape' && document.activeElement?.classList?.contains('ct-memo')){ document.activeElement.blur(); return; }
  // 다음 연락일 칩이 떠 있으면 Enter = 기본 칩, Esc = 취소
  if((e.key === 'Enter' || e.key === 'Escape') && !e.ctrlKey && !e.metaKey && !e.altKey){
    const a0 = document.activeElement;
    if(a0 && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(a0.tagName)) return;
    const b = shortcutsOn() && curCard()?.querySelector(e.key === 'Enter' ? '.ct-next [data-def]' : '.ct-next [data-cancel]');
    if(b){ e.preventDefault(); b.click(); }
    return;
  }
  if(e.ctrlKey || e.metaKey || e.altKey || e.repeat || !/^[1-9]$/.test(e.key)) return;
  const a = document.activeElement;
  if(a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return;
  if(!shortcutsOn()) return;
  const card = curCard();
  const btn = card?.querySelector(`.ct-acts [data-sc="${e.key}"]`);
  if(!btn) return;
  e.preventDefault();
  /* 끝내는 반응(부정)을 키로 누르면 한 번 묻는다 — 고르지 않았으면 맨 위 카드가 대상이라
     잘못 눌러 엉뚱한 곳을 끝낼 수 있었다(12-02 리뷰). 마우스로 누를 때는 그대로 */
  const R = REACTIONS[btn.dataset.k];
  const name = card.querySelector('a')?.textContent.trim() || '';
  if(R?.close && !confirm(`«${name}»을(를) ${R.label}(으)로 기록하고 끝낼까요?`)) return;
  btn.click();
});

/* ══════════════════════════════════════════
   팀원 기록 받아 오기 — 여럿이 같은 명단을 동시에 돌린다.
   컨택 화면을 보고 있을 때만 30초마다, 그리고 창으로 돌아올 때 받는다.
   치던 칸이 있거나(입력에 손이 가 있거나 고치는 칸이 열려 있으면) 그 차례는 건너뛴다 —
   다시 그리면 치던 글자가 날아간다. 저장 중일 때도 건너뛴다(방금 넣은 줄이 잠깐 사라진다).
══════════════════════════════════════════ */
const SYNC_MS = 30000;
const sig = (o) => `${o.rounds.length}|${o.members.length}|${o.attempts.length}|${JSON.stringify(o.members.map(m => [m.id, m.next_at, m.goal_at, m.closed_at, m.calling_by, m.calling_at, m.caution, m.hold_until, m.tags, m.want_booth, m.budget, m.decider, m.next_todo]))}|${o.attempts.map(a => a.id).join(',').length}`;
const contactViewOn = () => curApp === 'crm' && ['today', 'grid', 'report'].includes(crmV);
function typing(){
  const a = document.activeElement;
  const inView = a && a.closest && a.closest('#v-today') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
  return inView || Object.keys(personForm).length || editOpen.size
    || document.getElementById('round-ed') || document.getElementById('round-fill') || document.getElementById('round-import') || document.getElementById('round-assign');
}
export const contactTyping = () => !!typing();   // 상담 메모 draft 정리 확인용(테스트 로그인 콘솔)
export async function syncContactNow(force){
  if(busy) return;
  const data = await reloadContactData();
  if(!data || busy) return;
  const before = sig({ rounds: CONTACT_ROUNDS, members: ROUND_MEMBERS, attempts: CONTACT_ATTEMPTS });
  const p = (n) => String(n).padStart(2, '0');
  const d = new Date();
  lastSync = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if(sig(data) === before && !force){ const s2 = document.querySelector('#v-today [title^="팀원이 남긴"]'); if(s2) s2.firstChild.textContent = `${lastSync} 받아 옴`; return; }
  if(!force && typing()) return;
  CONTACT_ROUNDS.splice(0, CONTACT_ROUNDS.length, ...data.rounds);
  ROUND_MEMBERS.splice(0, ROUND_MEMBERS.length, ...data.members);
  CONTACT_ATTEMPTS.splice(0, CONTACT_ATTEMPTS.length, ...data.attempts);
  settleDealDrafts();
  renderRoundNav();
  window.renderCrm?.();
}
setInterval(() => { if(document.visibilityState === 'visible' && contactViewOn()) syncContactNow(); }, SYNC_MS);
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible' && contactViewOn()) syncContactNow(); });
export function contactShowMore(){ showLimit += 150; renderToday(); }
export function toggleContactHist(mid){ histOpen.has(mid) ? histOpen.delete(mid) : histOpen.add(mid); renderToday(); }
export function toggleContactPrev(mid){ prevOpen.has(mid) ? prevOpen.delete(mid) : prevOpen.add(mid); renderToday(); }
/* «⋯» 담당·표시·주의사항 고치기/닫기와 칸의 [닫기] — 저장 안 한 값이 있으면 닫지 않고 카드 안에서 묻는다(askBar) */
export function toggleContactEdit(mid){
  if(editOpen.has(mid)){
    if(editDirty(mid)){ contactEditInput(mid); asking['edit:' + mid] = 'close'; renderToday(); return; }
    editOpen.delete(mid); clearAiFill(mid, 'edit'); delete editDraft[mid];
  } else editOpen.add(mid);
  renderToday();
}
/* 고르기만 바꿀 때는 다시 그리지 않는다 — 치던 메모가 날아간다 */
export function pickContactPerson(mid, cid){
  pickedContact[mid] = cid;
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  // 새로고침해도, 한꺼번에 보내기에도 이 사람이 받게 저장한다
  if(m && String(m.contact_id || '') !== String(cid)){
    const was = m.contact_id || ''; m.contact_id = String(cid);
    saveRoundMember({ id: m.id, contact_id: String(cid) }).then(res => { if(!res.ok){ m.contact_id = was; renderToday(); } });
  }
  renderToday();   // «받을 사람» 표시를 옮긴다 — 치던 메모는 memoDraft에 남아 있다
}
export function pickContactChannel(mid, ch){
  const memo = document.getElementById('ca-memo-' + mid)?.value || '';
  pickedChannel[mid] = ch; renderToday();
  const el = document.getElementById('ca-memo-' + mid);
  if(el) el.value = memo;
}
export function openContactCo(orgId){
  if(!orgId || String(orgId).startsWith('name:')) return;
  window.switchApp?.('co'); window.selectCo?.(orgId);
}
/* 활동 로그에서 «바뀐 곳으로 가기» */
export function openRoundMember(mid){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  window.switchCV?.('today');
  curRoundId = m.round_id; stFil = 'all'; evAll = null;
  const q = document.getElementById('crm-q'); if(q) q.value = '';
  histOpen.add(mid);
  renderRoundNav(); (window.renderCrm || renderToday)();
  const el = document.getElementById('rm-' + mid);
  if(el){ el.scrollIntoView({ block: 'center' }); el.style.outline = '2px solid var(--a)'; setTimeout(() => { el.style.outline = ''; }, 1800); }
}

/* ══════════════════════════════════════════
   창 — 차수 만들기·고치기 / 명단 채우기
══════════════════════════════════════════ */
function overlay(id, html){
  let ov = document.getElementById(id);
  if(!ov){
    ov = document.createElement('div');
    ov.id = id;
    ov.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.35);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto';
    ov.addEventListener('mousedown', e => { if(e.target === ov && !ov._guard?.()) ov.remove(); });   // _guard — 참이면 닫지 않는다(차수 창의 저장 안 한 글)
    document.body.appendChild(ov);
  }
  ov.innerHTML = `<div style="background:var(--W);border-radius:var(--rl);width:100%;max-width:560px;padding:18px 20px;box-shadow:var(--shl)">${html}</div>`;
  return ov;
}
const fld = (id, label, val = '', { type = 'text', ph = '' } = {}) =>
  `<label style="display:flex;flex-direction:column;gap:3px;font-size:var(--fs-11);color:var(--i3);margin-bottom:9px">${label}
    <input type="${type}" id="${id}" value="${escapeHtml(val)}" placeholder="${escapeHtml(ph)}" style="font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs)"></label>`;

export function openRoundEditor(id){
  const r = id ? roundById(id) : null;
  const evs = [...EVENT_LIST].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const evSel = r?.event_id || roundById(curRoundId)?.event_id || evs[0]?.key || '';
  const nAtt = r ? CONTACT_ATTEMPTS.filter(a => a.round_id === r.id).length : 0;
  overlay('round-ed', `
    <div style="display:flex;align-items:center;margin-bottom:12px">
      <div style="font-size:var(--fs-15);font-weight:700">${r ? '차수 고치기' : '차수 만들기'}</div>
      <button class="btn bs" style="margin-left:auto" onclick="closeRoundEditor()">닫기</button>
    </div>
    <div id="re-ask" hidden>${askBar(`saveRoundEditor(${r ? `'${escAttr(r.id)}'` : ''})`, `document.getElementById('round-ed')?.remove()`, `keepRoundEditor()`)}</div>
    <label style="display:flex;flex-direction:column;gap:3px;font-size:var(--fs-11);color:var(--i3);margin-bottom:9px">행사
      <select id="re-ev" style="font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs)">
        ${evs.map(e => `<option value="${escapeHtml(e.key)}"${e.key === evSel ? ' selected' : ''}>${escapeHtml(e.short || e.name || e.key)}${e.date ? ` (${escapeHtml(e.date)})` : ''}</option>`).join('')}
      </select></label>
    ${fld('re-name', '차수 이름', r?.name || '', { ph: '2차 TM · 주선신청 안내' })}
    <label style="display:flex;flex-direction:column;gap:3px;font-size:var(--fs-11);color:var(--i3);margin-bottom:9px">기본 채널 — 기록마다 바꿀 수 있어요
      <div class="seg" id="re-ch" style="align-self:flex-start">${CHANNELS.map(c =>
        `<button type="button" class="seg-b${(r?.channel || 'TM') === c ? ' on' : ''}" data-ch="${c}" onclick="this.parentNode.querySelectorAll('.seg-b').forEach(b=>b.classList.remove('on'));this.classList.add('on')">${c === 'TM' ? 'TM (전화)' : c === 'DM' ? 'DM (메일)' : '문자'}</button>`).join('')}</div></label>
    ${fld('re-purpose', '무엇을 안내하나', r?.purpose || '', { ph: '주선신청 방법 안내, 바이어 리스트 전달' })}
    ${fld('re-goal', '목표 — 이걸 하면 그 기업은 끝나요', r?.goal || '', { ph: '주선신청' })}
    <label style="display:flex;align-items:center;gap:6px;font-size:var(--fs-11_5);color:var(--i2);margin:-3px 0 10px;cursor:pointer">
      <input type="checkbox" id="re-goal-exh" ${goalIsExh(r) ? 'checked' : ''} style="margin:0">
      전시 기업 모집 — 목표 달성 = 이 행사 전시 참가기업 등록 <span style="color:var(--i4)">(누르면 참가기업으로 넣고, 전시에 등록된 곳은 달성으로 봐요)</span></label>
    <div style="display:flex;gap:8px">${fld('re-from', '시작', r?.date_from || today(), { type: 'date' })}${fld('re-to', '마감', r?.date_to || '', { type: 'date' })}</div>
    <div style="display:flex;gap:8px">${fld('re-retry', '부재중이면 몇 시간 뒤 다시 걸까요', r?.retry_hours ?? String(DEFAULT_RETRY_HOURS), { type: 'number' })}${fld('re-limit', '부재중·반송이 몇 번 이어지면 알려 줄까요', r?.noanswer_limit || String(DEFAULT_NOANSWER_LIMIT), { type: 'number' })}</div>
    ${fld('re-script', '스크립트 링크 — 통화하면서 열어 볼 문서', r?.script_url || '', { ph: 'https://claude.ai/artifact/…' })}
    <div style="display:flex;gap:8px">
      <label style="flex:1;display:flex;flex-direction:column;gap:3px;font-size:var(--fs-11);color:var(--i3);margin-bottom:9px">분야 — 이 분야로 기업DB에 들어오는 기업이 이 차수에 자동으로 붙어요
        ${roundSectorSelect(r)}</label>
      <label style="flex:1;display:flex;flex-direction:column;gap:3px;font-size:var(--fs-11);color:var(--i3);margin-bottom:9px">분야 담당자 — 새로 붙는 기업의 담당이 돼요
        <input id="re-owner" list="ct-owners" value="${escapeHtml(repLabel(r?.owner))}" placeholder="이름" style="font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs)">
        ${ownerList(r || { event_id: evSel })}</label>
    </div>
    ${fld('re-note', '메모', r?.note || '')}
    <div class="re-note-help" style="font-size:var(--fs-10_5);color:var(--i4);margin:-6px 0 10px">${escapeHtml(STATUS_EXCLUDE_MARK)}를 적으면 현황·보고에서 빠져요 — 지우면 다시 세요</div>
    <div style="display:flex;gap:6px;align-items:center;margin-top:6px">
      ${r ? (nAtt
        ? `<button class="btn bs" onclick="toggleRoundClosed('${escAttr(r.id)}')">${r.status === 'closed' ? '차수 다시 열기' : '차수 종료'}</button>
           <span style="font-size:var(--fs-10_5);color:var(--i4)">기록 ${nAtt}건이 있어 지울 수 없어요</span>`
        : `<button class="btn bs" style="color:var(--re)" onclick="removeRound('${escAttr(r.id)}')">차수 지우기</button>`) : ''}
      <span id="re-st" style="margin-left:auto;font-size:var(--fs-11)"></span>
      <button class="btn bp" onclick="saveRoundEditor(${r ? `'${escAttr(r.id)}'` : ''})">${r ? '저장' : '만들기'}</button>
    </div>`);
  /* 저장 안 한 채 [닫기]·바깥을 누르면 창 위에 «저장 / 버리고 닫기 / 계속 쓰기»를 띄운다(브라우저 창 대신) */
  const ov = document.getElementById('round-ed');
  ov.dataset.snap = roundEdSnap();
  ov._guard = () => { if(!roundEdDirty()) return false; roundEdAsk(true); return true; };
  ov.oninput = ov.onclick = () => setState('re-st', memoState(roundEdDirty()));
  document.getElementById('re-name')?.focus();
}
/* 차수 창의 지금 값 — 칸·고르기·체크·채널 단추. 열 때 찍어 둔 것과 다르면 «저장 안 됨» */
function roundEdSnap(){
  const ov = document.getElementById('round-ed');
  if(!ov) return '';
  return JSON.stringify([...ov.querySelectorAll('input,select,textarea')].map(el => el.type === 'checkbox' ? el.checked : el.value)
    .concat(ov.querySelector('#re-ch .seg-b.on')?.dataset.ch || ''));
}
const roundEdDirty = () => { const ov = document.getElementById('round-ed'); return !!ov && roundEdSnap() !== ov.dataset.snap; };
function roundEdAsk(on){ const q = document.getElementById('re-ask'); if(q) q.hidden = !on; if(on) q?.scrollIntoView({ block: 'nearest' }); }
export function closeRoundEditor(){
  if(roundEdDirty()) roundEdAsk(true); else document.getElementById('round-ed')?.remove();
}
export function keepRoundEditor(){ roundEdAsk(false); document.getElementById('re-name')?.focus(); }

export async function saveRoundEditor(id){
  const v = (k) => (document.getElementById(k)?.value || '').trim();
  const name = v('re-name');
  if(!name){ alert('차수 이름을 적어주세요.'); return; }
  if(!v('re-ev')){ alert('행사를 골라주세요.'); return; }
  const ch = document.querySelector('#re-ch .seg-b.on')?.dataset.ch || 'TM';
  const data = { event_id: v('re-ev'), name, channel: ch, purpose: v('re-purpose'), goal: v('re-goal'),
    date_from: v('re-from'), date_to: v('re-to'), noanswer_limit: v('re-limit'), retry_hours: v('re-retry'), note: v('re-note'), script_url: v('re-script'),
    sector: v('re-sector'), owner: repCode(v('re-owner')), goal_exh: document.getElementById('re-goal-exh')?.checked ? 'yes' : '' };
  const old = id ? roundById(id) : null;
  if(old){
    const before = { ...old };
    Object.assign(old, data);
    const res = await saveRound({ id, ...data });
    if(!res.ok){ Object.assign(old, before); return; }
    trackAction('edit', '컨택 차수 고침', name, `${escapeHtml(evLabel(data.event_id))} — 차수 «${escapeHtml(name)}» 고침`);
    contactToast(`✓ 차수 «${escapeHtml(name)}» 저장됨 ${hhmm()}`);
    // 담당자를 새로 정하면 아직 담당이 없는 기업을 그 사람 몫으로 — 이미 다른 사람이 맡은 곳은 그대로
    if(data.owner && data.owner !== before.owner) await giveUnassigned(id, data.owner);
  } else {
    const r = { id: genId('CR-'), ...data, status: 'open', created_at: nowStamp(), created_by: currentUser?.email || '' };
    CONTACT_ROUNDS.push(r);
    const res = await saveRound(r);
    if(!res.ok){ CONTACT_ROUNDS.splice(CONTACT_ROUNDS.indexOf(r), 1); return; }
    curRoundId = r.id;
    try { localStorage.setItem(LS_ROUND, r.id); } catch(e){}
    trackAction('add', '컨택 차수 만듦', name, `${escapeHtml(evLabel(data.event_id))} — 차수 «${escapeHtml(name)}» 만듦 (${escapeHtml(ch)})`);
  }
  document.getElementById('round-ed')?.remove();
  renderRoundNav(); (window.renderCrm || renderToday)();
  if(!old && !membersOf(curRoundId).length) openFillRound();
}
async function giveUnassigned(rid, who){
  const ms = membersOf(rid).filter(m => !m.assignee);
  if(!ms.length) return;
  // 다른 차수에서 이미 맡은 사람이 있는 기업은 그 사람 그대로(한 기업은 한 사람이)
  const r = roundById(rid);
  ms.forEach(m => { m.assignee = mainOwnerFor(r, m.org_id) || who; });
  const res = await postToSheet({ sheet: 'round_members', action: 'batchUpsert', dataRows: ms.map(m => ({ id: m.id, assignee: m.assignee })) }, '분야 담당 지정');
  if(!res.ok){ ms.forEach(m => { m.assignee = ''; }); return; }
  trackAction('edit', '컨택 담당 나누기', roundById(rid)?.name || '', `담당 없던 ${ms.length}곳 → ${escapeHtml(repLabel(who))}`);
}
/* 한 기업은 한 사람이 TM·DM — 같은 행사 다른 차수에서 이미 맡은 사람이 있으면 그 사람, 없으면 차수 담당자 */
/* 왼쪽 차수 목록에 보일 담당 — 차수 담당자가 없으면 명단에서 나눠 맡은 사람들(많이 맡은 순, 셋 넘으면 «외 N») */
function navOwner(r){
  if(r.owner) return repLabel(r.owner);
  const cnt = {};
  membersOf(r.id).forEach(m => { if(m.assignee){ const k = repLabel(m.assignee); cnt[k] = (cnt[k] || 0) + 1; } });
  const names = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
  return names.length > 2 ? `${names.slice(0, 2).join('·')} 외 ${names.length - 2}` : names.join('·');
}
export function mainOwnerFor(r, orgId){
  const evRounds = new Set(CONTACT_ROUNDS.filter(x => x.event_id === r.event_id).map(x => x.id));
  return ROUND_MEMBERS.find(m => evRounds.has(m.round_id) && String(m.org_id) === String(orgId) && m.assignee)?.assignee || r.owner || '';
}
/* 차수 명단을 엑셀로 — 한 줄에 한 곳(받을 사람·담당·관심도·최근 반응·횟수·연락 기록 전부) */
export function exportRoundList(id){
  const r = roundById(id);
  if(!r || !window.XLSX){ alert('엑셀 도구를 불러오지 못했어요. 새로고침 후 다시 해 주세요.'); return; }
  /* 이메일 옆 기업DB 대표 전화·대표 메일(12-09) — 담당자가 없거나 메일이 없어도 연락처가 남게 */
  const H = ['No', '명단(출처)', '기업', '담당자', '부서·직위', '전화', '휴대폰', '이메일', '대표 전화', '대표 메일', '담당(우리)', '상태', '관심도', '최근 반응', '최근 연락', '횟수', '목표 달성', '주의사항', '태그', '연락 기록(최근 먼저)'];
  const rows = [H];
  membersOf(id).slice().sort((a, b) => memberName(a).localeCompare(memberName(b), 'ko')).forEach((m, i) => {
    const atts = attemptsOf(m.id), a = atts[0], p = peopleOf(m)[0] || {};
    const it = interestOf(atts), rep = repOf(m.org_id);
    rows.push([i + 1, m.source || '', memberName(m), p.nameKo || p.nameEn || '', [p.deptKo, p.titleKo].filter(Boolean).join(' '),
      p.phone1 || '', p.phone2 || '', p.email1 || '', rep.phone, rep.email, ownerOf(m),
      isDnc(m) ? DNC : m.closed_at ? `끝냄${m.closed_reason ? `(${m.closed_reason})` : ''}` : atts.length ? '연락함' : '연락 전',
      it ? INTEREST[it] : '', a ? (REACTIONS[a.reaction]?.label || a.reaction || '') : '', a ? String(a.at || '').slice(0, 16) : '',
      atts.length || '', m.goal_at || '', m.caution || '', tagsOf(m).filter(t => t !== DNC).join(', '),
      atts.map(x => [String(x.at || '').slice(5, 16), x.channel, REACTIONS[x.reaction]?.label || x.reaction, x.by_name ? `(${x.by_name})` : '', x.contact_name, x.note].filter(Boolean).join(' ')).join(String.fromCharCode(10))]);
  });
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [5, 14, 26, 10, 14, 14, 14, 24, 14, 24, 9, 9, 8, 9, 15, 5, 11, 16, 14, 80].map(w => ({ wch: w }));
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: H.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '명단');
  /* 메일 명단 — 담당자 메일 줄 + 겹치지 않는 대표 메일 줄(담당자 칸 «대표 메일»), 둘 다 없으면 «메일 없음» 한 줄 (domain/rounds.js mailListRows) */
  const mws = XLSX.utils.aoa_to_sheet(mailListAoa(membersOf(id).slice().sort((a, b) => memberName(a).localeCompare(memberName(b), 'ko'))
    .map(m => ({ m, source: m.source || '', owner: ownerOf(m) }))));
  mws['!cols'] = MAIL_LIST_COLS.map(([, w]) => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, mws, '메일 명단');
  XLSX.writeFile(wb, `${evLabel(r.event_id)}_${r.channel || 'TM'}_${r.name}_명단_${today()}.xlsx`.replace(/[\/:*?"<>|]/g, ''));
  trackAction('export', '컨택 차수 명단', r.name, `${escapeHtml(evLabel(r.event_id))} «${escapeHtml(r.name)}» 명단 ${rows.length - 1}곳을 엑셀로 받았어요`);
}
export async function toggleRoundClosed(id){
  const r = roundById(id);
  if(!r) return;
  const prev = r.status;
  if(prev !== 'closed'){
    const left = membersOf(id).filter(m => ['todo', 'again'].includes(memberState(m))).length;
    if(!confirm(`«${r.name}» 차수를 종료할까요?${left ? `
아직 걸 곳이 ${left}곳 남아 있어요.` : ''}
기록은 그대로 남고, 언제든 «차수 다시 열기»로 되살릴 수 있어요.`)) return;
  }
  r.status = r.status === 'closed' ? 'open' : 'closed';
  const res = await saveRound({ id, status: r.status });
  if(!res.ok){ r.status = prev; return; }
  document.getElementById('round-ed')?.remove();
  renderRoundNav(); (window.renderCrm || renderToday)();
  trackAction('edit', r.status === 'closed' ? '컨택 차수 종료' : '컨택 차수 다시 열기', r.name, `${escapeHtml(evLabel(r.event_id))} «${escapeHtml(r.name)}» ${r.status === 'closed' ? '종료' : '다시 열기'}`);
}
/* 이미 보낸 일괄 메일을 컨택 차수로 옮긴다 — «여러 기업에 메일»로 보낸 단계(감사서한 등)를
   컨택에서 회신·후속을 체크하게. 같은 행사·같은 이름 차수가 있으면 거기에 없는 기업·기록만 더한다.
   items: [{ name(기업명), sends: [{ ts, emails: [] }] }] — 받은 주소마다 DM «보냄» 기록 한 줄 */
export async function importSentToRound(evKey, name, items){
  const norm = (s) => String(s || '').trim().toLowerCase();
  // 주소 → 그 주소를 쓰는 사람들. info@·대행사 주소처럼 여럿이 쓰는 주소는 사람을 하나로 못 정한다
  const byMail = new Map();
  contacts.forEach(c => [c.email1, c.email2].forEach(e => { if(!e) return; const k = norm(e); if(!byMail.has(k)) byMail.set(k, []); if(!byMail.get(k).includes(c)) byMail.get(k).push(c); }));
  // 법인 꼬리말은 낱말일 때만 뗀다 — 전에는 Coway가 way, Incheon이 heon이 됐다
  const nkey = (s) => String(s || '').toLowerCase().replace(/\(.*?\)|㈜|주식회사|\b(?:co|ltd|inc|corp)\b\.?,?|[^a-z0-9가-힣]/g, '');
  const cos = coList();
  /* 기업DB에서 그 기업 찾기 — 참가기업에 걸린 기업 id가 먼저, 다음은 이름,
     마지막으로 받은 주소가 «한 기업에만» 있을 때 그 기업 */
  const orgOf = (it) => {
    if(it.org_id){ const co = cos.find(c => c.key === it.org_id); if(co) return co; }
    const byName = cos.find(co => [co.nameKo, co.nameEn].some(n => n && nkey(n) && nkey(n) === nkey(it.name)));
    if(byName) return byName;
    const mails = new Set(it.sends.flatMap(s => s.emails).map(norm));
    const hits = cos.filter(co => co.contacts.some(p => mails.has(norm(p.email)) || mails.has(norm(contactOf(p.id)?.email1))));
    return hits.length === 1 ? hits[0] : null;
  };
  // 주소의 사람 — 여럿이면 이 기업 사람만, 그래도 여럿이면 비운다(엉뚱한 사람에게 기록이 붙지 않게)
  const personOf = (e, orgId) => {
    const ps = byMail.get(norm(e)) || [];
    if(ps.length <= 1) return ps[0] || null;
    const mine = ps.filter(p => p.org_id && p.org_id === orgId);
    return mine.length === 1 ? mine[0] : null;
  };
  let r = CONTACT_ROUNDS.find(x => x.event_id === evKey && x.name === name);
  if(!r){
    const first = items.flatMap(it => it.sends.map(s => s.ts)).sort()[0] || nowStamp();
    r = { id: genId('CR-'), event_id: evKey, name, channel: 'DM', purpose: '보낸 메일의 회신·후속 확인', goal: '회신 받음',
      date_from: String(first).slice(0, 10), date_to: '', noanswer_limit: String(DEFAULT_NOANSWER_LIMIT), retry_hours: String(DEFAULT_RETRY_HOURS),
      note: '여러 기업에 메일 발송 기록에서 옮김', status: 'open', created_at: nowStamp(), created_by: currentUser?.email || '' };
    CONTACT_ROUNDS.push(r);
    const res = await saveRound(r);
    if(!res.ok){ CONTACT_ROUNDS.splice(CONTACT_ROUNDS.indexOf(r), 1); return { ok: false }; }
  }
  const now = nowStamp();
  const mem = [], atts = [];
  items.forEach((it, i) => {
    const co = orgOf(it);
    const orgId = co ? co.key : 'name:' + it.name;
    let m = ROUND_MEMBERS.find(x => x.round_id === r.id && x.org_id === orgId) || mem.find(x => x.org_id === orgId);
    if(!m){
      const last = it.sends.map(s => s.ts).sort().pop() || now;
      m = { id: genId('RM-', i), round_id: r.id, org_id: orgId, org_name: co ? coName(co) : it.name, source: name,
        assignee: mainOwnerFor(r, orgId), caution: '', hold_until: '', call_hours: '', goal_at: '', closed_at: '', closed_reason: '', created_at: now,
        // 마지막으로 보낸 날 + «보냄» 기다림 날수 뒤가 다음 확인일
        next_at: (() => { const d = new Date(String(last).slice(0, 10)); d.setDate(d.getDate() + (REACTIONS.sent.next || 3)); return d.toISOString().slice(0, 10); })() };
      mem.push(m);
    }
    it.sends.forEach(s => s.emails.forEach(e => {
      const at = String(s.ts || now).slice(0, 16);
      if([...CONTACT_ATTEMPTS, ...atts].some(a => a.member_id === m.id && norm(a.phone) === norm(e) && String(a.at).slice(0, 10) === at.slice(0, 10))) return;
      const p = personOf(e, orgId);
      atts.push({ id: genId('CA-', atts.length), round_id: r.id, member_id: m.id, org_id: orgId,
        contact_id: p ? String(p.id) : '', contact_name: p ? (p.nameKo || p.nameEn || '') : '', phone: e,
        channel: 'DM', at, by_email: currentUser?.email || '', by_name: currentUser?.name || '', reaction: 'sent', note: '' });
    }));
  });
  if(mem.length){
    ROUND_MEMBERS.push(...mem);
    const res = await addRoundMembers(mem);
    if(!res.ok){ mem.forEach(x => ROUND_MEMBERS.splice(ROUND_MEMBERS.indexOf(x), 1)); return { ok: false }; }
  }
  if(atts.length){
    CONTACT_ATTEMPTS.push(...atts);
    const res = await addAttempts(atts);
    if(!res.ok){ atts.forEach(x => CONTACT_ATTEMPTS.splice(CONTACT_ATTEMPTS.indexOf(x), 1)); return { ok: false, members: mem.length }; }
  }
  trackAction('add', '컨택 차수로 옮김', name, `${escapeHtml(evLabel(evKey))} — «${escapeHtml(name)}» ${mem.length}곳 · 보낸 기록 ${atts.length}건`);
  try { (window.renderCrm || renderToday)(); renderRoundNav(); } catch(e){}
  return { ok: true, round: r, members: mem.length, attempts: atts.length };
}

export async function removeRound(id){
  const r = roundById(id);
  if(!r || CONTACT_ATTEMPTS.some(a => a.round_id === id)) return;
  const ms = membersOf(id);
  if(!confirm(`차수 «${r.name}»을(를) 지울까요?${ms.length ? `\n명단 ${ms.length}곳도 함께 빠집니다.` : ''}`)) return;
  if(ms.length){
    const res = await deleteRoundMembers(ms.map(m => m.id));
    if(!res.ok) return;
    ms.forEach(m => ROUND_MEMBERS.splice(ROUND_MEMBERS.indexOf(m), 1));
  }
  const res = await deleteRound(id);
  if(!res.ok){ renderRoundNav(); renderToday(); return; }
  CONTACT_ROUNDS.splice(CONTACT_ROUNDS.indexOf(r), 1);
  if(curRoundId === id) curRoundId = null;
  trackAction('edit', '컨택 차수 지움', r.name, `${escapeHtml(evLabel(r.event_id))} — 차수 «${escapeHtml(r.name)}» 지움`);
  document.getElementById('round-ed')?.remove();
  renderRoundNav(); (window.renderCrm || renderToday)();
}

/* ── 명단 채우기 — 행사 참가 기록(기업DB의 행사 이력)이나 분야로 고르거나, 한 곳씩 찾아 넣는다 ── */
let fill = null;   // { mode:'ev'|'sec', ev, roles:Set, sec, picked:Set, source }
const coSecs = (c) => (c.sectors && c.sectors.length ? c.sectors : [c.sector || '미분류']);
/* 기업DB에 쓰인 분야 이름과 기업 수 — 많은 순 */
function sectorCounts(){
  const m = new Map();
  coList().forEach(c => coSecs(c).forEach(s => {
    if(!s) return;
    const k = sectorKey(s);
    if(!m.has(k)) m.set(k, { name: s, n: 0 });
    m.get(k).n++;
  }));
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'ko'));
}
function evRoles(evKey){
  const s = new Set();
  coList().forEach(c => (c.events || []).forEach(e => { if(e.key === evKey) (e.roles || []).forEach(r => s.add(r)); }));
  return [...s];
}
function fillCandidates(){
  if(fill?.mode === 'sec'){
    if(!fill.sec) return [];
    const k = sectorKey(fill.sec);
    return coList().filter(c => coSecs(c).some(s => s && sectorKey(s) === k));
  }
  if(!fill?.ev) return [];
  return coList().filter(c => (c.events || []).some(e => e.key === fill.ev
    && (!fill.roles.size || (e.roles || []).some(r => fill.roles.has(r)))));
}
export function openFillRound(){
  const r = roundById(curRoundId);
  if(!r) return;
  const ev = r.event_id;
  fill = { mode: 'ev', ev, roles: new Set(), sec: '', picked: null, source: '' };
  renderFill();
}
function renderFill(){
  const r = roundById(curRoundId);
  if(!r || !fill) return;
  const have = new Set(membersOf(r.id).map(m => m.org_id));
  const dncSet = dncOrgs(r.event_id);
  dncSet.forEach(k => have.add(k));
  const evs = [...EVENT_LIST].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const roles = evRoles(fill.ev);
  const cands = fillCandidates();
  const fresh = cands.filter(c => !have.has(c.key));
  if(!fill.picked) fill.picked = new Set(fresh.map(c => c.key));
  const isSec = fill.mode === 'sec';
  const secs = isSec ? sectorCounts() : [];
  const defSource = isSec ? `분야 ${fill.sec}`
    : `${evLabel(fill.ev)}${fill.roles.size ? ' ' + [...fill.roles].join('·') : ''}`;
  const memoSrc = document.getElementById('rf-src')?.value;
  overlay('round-fill', `
    <div style="display:flex;align-items:center;margin-bottom:4px">
      <div style="font-size:var(--fs-15);font-weight:700">명단 채우기</div>
      <button class="btn bs" style="margin-left:auto" onclick="document.getElementById('round-fill').remove()">닫기</button>
    </div>
    <div style="font-size:var(--fs-11_5);color:var(--i4);margin-bottom:12px">${escapeHtml(r.name)} · 지금 ${have.size}곳</div>
    <div class="seg" style="margin-bottom:8px">
      <button class="seg-b${!isSec ? ' on' : ''}" onclick="fillMode('ev')">행사 참가 기록에서</button>
      <button class="seg-b${isSec ? ' on' : ''}" onclick="fillMode('sec')">분야로</button>
    </div>
    ${isSec ? `
    <select onchange="fillPickSec(this.value)" style="width:100%;font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs);margin-bottom:8px">
      <option value="">분야를 고르세요</option>
      ${secs.map(x => `<option value="${escapeHtml(x.name)}"${x.name === fill.sec ? ' selected' : ''}>${escapeHtml(x.name)} (${x.n})</option>`).join('')}
    </select>` : `
    <select onchange="fillPickEv(this.value)" style="width:100%;font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs);margin-bottom:6px">
      ${evs.map(e => `<option value="${escapeHtml(e.key)}"${e.key === fill.ev ? ' selected' : ''}>${escapeHtml(e.short || e.name || e.key)}${e.date ? ` (${escapeHtml(e.date)})` : ''}</option>`).join('')}
    </select>
    <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px">
      ${roles.length ? roles.map(ro => `<button class="btn bs" onclick="fillToggleRole('${escAttr(ro)}')"
        style="${fill.roles.has(ro) ? 'background:var(--ad);border-color:var(--a);color:var(--a)' : ''}">${escapeHtml(ro)}</button>`).join('')
        : '<span style="font-size:var(--fs-11);color:var(--i4)">이 행사에 참가 기록이 있는 기업이 없어요</span>'}
      ${roles.length ? `<span style="font-size:var(--fs-10_5);color:var(--i4);align-self:center">${fill.roles.size ? '고른 유형만' : '유형을 안 고르면 전부'}</span>` : ''}
    </div>`}
    ${cands.length ? `
      <div style="font-size:var(--fs-11);color:var(--i3);margin-bottom:4px">${cands.length}곳 · 이미 명단에 ${cands.length - fresh.length}곳 · 넣을 곳 <span id="rf-n">${fill.picked.size}</span>곳
        <a href="javascript:void(0)" onclick="fillAll(true)" style="color:var(--a);margin-left:6px">모두</a>
        <a href="javascript:void(0)" onclick="fillAll(false)" style="color:var(--a);margin-left:4px">모두 해제</a></div>
      <div style="max-height:240px;overflow:auto;border:1px solid var(--i7);border-radius:var(--rs);padding:4px 8px;margin-bottom:8px">
        ${cands.map(c => {
          const inR = have.has(c.key);
          return `<label style="display:flex;gap:6px;align-items:center;font-size:var(--fs-12);padding:2px 0;${inR ? 'color:var(--i4)' : ''}">
            <input type="checkbox" ${inR ? 'disabled' : fill.picked.has(c.key) ? 'checked' : ''} onchange="fillToggle('${escAttr(c.key)}',this.checked)">
            ${escapeHtml(coName(c))} <span style="font-size:var(--fs-10_5);color:${dncSet.has(c.key) ? 'var(--re)' : 'var(--i4)'}">${dncSet.has(c.key) ? '🚫 연락 안 함' : inR ? '이미 명단에' : `담당자 ${c.contacts.filter(p => !hasLeft(p)).length}명`}</span></label>`;
        }).join('')}
      </div>
      ${fld('rf-src', '명단 이름 — 보고를 이 이름별로 나눠요', memoSrc ?? defSource)}
      <button class="btn bp" id="rf-go" onclick="fillCommit()">${fill.picked.size}곳 넣기</button>` : ''}
    <div style="font-size:var(--fs-12);font-weight:600;margin:16px 0 6px;padding-top:12px;border-top:1px solid var(--i7)">옛 엑셀 TM 기록에서</div>
    <div style="font-size:var(--fs-11_5);color:var(--i3);margin-bottom:6px">«TM일자/TM내용» 칸이나 «TM_1차~4차·긍정/보류/부정» 칸이 있는 엑셀 — 명단과 기록을 함께 넣어요.</div>
    <button class="btn bs" onclick="document.getElementById('round-fill').remove();openRoundImport('${escAttr(r.id)}')">엑셀 기록 가져오기</button>
    <div style="font-size:var(--fs-12);font-weight:600;margin:16px 0 6px;padding-top:12px;border-top:1px solid var(--i7)">한 곳씩 찾아 넣기</div>
    <input type="text" id="rf-q" placeholder="기업명 검색" oninput="fillSearch(this.value)" style="width:100%;font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs)">
    <div id="rf-res" style="margin-top:4px"></div>
    <div style="font-size:var(--fs-12);font-weight:600;margin:16px 0 6px;padding-top:12px;border-top:1px solid var(--i7)">기업DB에 없는 곳 새로 넣기</div>
    <div style="font-size:var(--fs-11_5);color:var(--i3);margin-bottom:6px">기업은 기업DB에, 담당자는 Master DB에 함께 들어가요(공용 «기업 추가» 창). 같은 이름의 기업·사람이 있으면 거기에 이어요.</div>
    <button class="btn bs bp" id="rf-n-go" onclick="fillAddNew()">+ 기업·담당자 넣기</button>`);
}
export function fillMode(m){
  if(fill.mode === m) return;
  fill.mode = m; fill.picked = null; document.getElementById('rf-src')?.remove(); renderFill();
}
export function fillPickSec(v){ fill.sec = v; fill.picked = null; document.getElementById('rf-src')?.remove(); renderFill(); }
export function fillPickEv(ev){ fill.ev = ev; fill.roles = new Set(); fill.picked = null; const s = document.getElementById('rf-src'); if(s) s.remove(); renderFill(); }
export function fillToggleRole(ro){
  fill.roles.has(ro) ? fill.roles.delete(ro) : fill.roles.add(ro);
  fill.picked = null; document.getElementById('rf-src')?.remove(); renderFill();
}
/* 체크 하나에 창을 다시 그리면 긴 목록의 스크롤이 맨 위로 튄다 — 숫자만 고친다 */
export function fillToggle(key, on){
  on ? fill.picked.add(key) : fill.picked.delete(key);
  const n = document.getElementById('rf-n'); if(n) n.textContent = fill.picked.size;
  const b = document.getElementById('rf-go'); if(b) b.textContent = `${fill.picked.size}곳 넣기`;
}
export function fillAll(on){
  const have = new Set(membersOf(curRoundId).map(m => m.org_id));
  const dncSet = dncOrgs(roundById(curRoundId)?.event_id);
  fill.picked = new Set(on ? fillCandidates().filter(c => !have.has(c.key) && !dncSet.has(c.key)).map(c => c.key) : []);
  renderFill();
}
/* 컨택 명단에 넣으면 그 행사의 영업 DB도 켠다(docs/manual-db-axes.md).
   people을 주면 그 사람들만(Master DB에서 사람을 골라 보낸 경우), 없으면 그 기업의 재직 담당자 모두 */
async function markSalesFor(cos, r, people){
  const cids = people || cos.flatMap(c => fullContacts(c).filter(p => !hasLeft(p) && !isWalkInOnly(p)).map(p => p.id));
  const n = await markSalesTargets(cids, r.event_id);
  if(n > 0) trackAction('add', '영업 DB 켬', r.name, `${escapeHtml(evLabel(r.event_id))} 영업 DB — ${n}명`);
  return n;
}
async function addMembers(cos, source, roundId = curRoundId, people = null){
  const r = roundById(roundId);
  if(!r || !cos.length) return false;
  const now = nowStamp();
  const rows = cos.map((c, i) => ({ id: genId('RM-', i), round_id: r.id, org_id: c.key, org_name: coName(c),
    source, assignee: mainOwnerFor(r, c.key), caution: '', hold_until: '', call_hours: '', next_at: '', goal_at: '', closed_at: '', closed_reason: '', created_at: now }));
  ROUND_MEMBERS.push(...rows);
  (window.renderCrm || renderToday)(); renderRoundNav();
  const res = await addRoundMembers(rows);
  if(!res.ok){
    rows.forEach(x => ROUND_MEMBERS.splice(ROUND_MEMBERS.indexOf(x), 1));
    renderToday(); renderRoundNav();
    return false;
  }
  trackAction('add', '컨택 명단 채움', r.name, `${escapeHtml(r.name)} — «${escapeHtml(source)}» ${rows.length}곳 넣음`);
  await markSalesFor(cos, r, people);
  return true;
}
export async function fillCommit(){
  const have = new Set(membersOf(curRoundId).map(m => m.org_id));
  const cos = fillCandidates().filter(c => fill.picked.has(c.key) && !have.has(c.key));
  if(!cos.length){ alert('넣을 곳을 골라주세요.'); return; }
  const source = (document.getElementById('rf-src')?.value || '').trim();
  if(await addMembers(cos, source)){ fill.picked = null; renderFill(); }
}
export function fillSearch(v){
  const el = document.getElementById('rf-res');
  if(!el) return;
  const q = v.trim().toLowerCase();
  if(!q){ el.innerHTML = ''; return; }
  const have = new Set(membersOf(curRoundId).map(m => m.org_id));
  const res = coList().filter(c => [c.nameKo, c.nameEn, ...(c.aliases || [])].some(n => String(n || '').toLowerCase().includes(q))).slice(0, 20);
  el.innerHTML = res.length ? res.map(c => `<div style="display:flex;align-items:center;gap:6px;font-size:var(--fs-12);padding:4px 2px;border-bottom:1px solid var(--i8)">
      <span style="flex:1">${escapeHtml(coName(c))} <span style="font-size:var(--fs-10_5);color:var(--i4)">${escapeHtml(c.country || '')}</span></span>
      ${have.has(c.key) ? '<span style="font-size:var(--fs-10_5);color:var(--i4)">이미 명단에</span>'
        : `<button class="btn bs" onclick="fillAddOne('${escAttr(c.key)}')">넣기</button>`}</div>`).join('')
    : '<div style="font-size:var(--fs-11);color:var(--i4);padding:4px 2px">기업DB에서 못 찾았어요</div>';
}
export async function fillAddOne(key){
  const c = coOf(key);
  if(c && await addMembers([c], '직접 추가')) fillSearch(document.getElementById('rf-q')?.value || '');
}

/* 기업DB에 없는 곳 — 공용 «기업 추가» 창(features/companies/org-add.js)으로 기업과 담당자를 함께 넣고(이름 같으면 잇고),
   저장 뒤 이 차수 명단에 넣는다. 전에는 이 자리에 한 줄짜리 입력(기업·담당자 1명)이 따로 있었고
   담당자도 따로 만들었다(nextContactId + 이름 비교) — 이제 연락처 한 길(contactUpserter)을 탄다. */
export function fillAddNew(){
  const r = roundById(curRoundId);
  if(!r) return;
  openOrgAddModal({
    title: '기업DB에 없는 곳 새로 넣기', saveLabel: '명단에 넣기', kind: '잠재고객사',
    sub: `«${escapeHtml(r.name || '')}» 명단에 넣어요 — 기업은 기업DB에, 담당자는 Master DB에 함께 들어가요`,
    source: `${evLabel(r.event_id)} 컨택(${r.name || ''})`,
    onSaved: async ({ orgId, contactIds, summary }) => {
      try { buildCoDB(); } catch(e){}
      const co = coList().find(c => String(c.key) === String(orgId));
      if(!co) return '기업DB에서 방금 넣은 기업을 찾지 못했어요. 새로고침 뒤 «한 곳씩 찾아 넣기»로 넣어주세요.';
      const cids = contactIds.length ? contactIds : null;
      if(membersOf(r.id).some(m => String(m.org_id) === String(co.key))){
        contactToast(`«${escapeHtml(coName(co))}»은(는) 이미 명단에 있어요 · ${escapeHtml(summary)}`);
      } else {
        if(!await addMembers([co], '직접 추가', r.id, cids)) return '명단에 넣지 못했어요. 다시 눌러 주세요. (기업·담당자는 저장됐어요)';
        contactToast(`«${escapeHtml(coName(co))}» 명단에 넣었어요 · ${escapeHtml(summary)}`);
      }
      if(cids) pickedContact[membersOf(r.id).find(m => String(m.org_id) === String(co.key))?.id] = String(cids[0]);
    },
  });
}

/* ── 담당 나누기 — 명단 기업의 분야마다 맡을 사람을 적으면 그 분야 기업에 담당이 붙는다.
   한 기업이 여러 분야면 위쪽 분야의 담당이 붙는다. 이미 담당이 있는 곳은 그대로 두고,
   «바꾸기»를 켜면 덮는다. 분야가 없는 기업은 «미분류».
   «기업 골라 바꾸기»(12-14) — 지금 담당으로 거르고 여러 곳을 골라 한 사람에게 넘긴다. 차수 담당(owner)도 같이 넘길 수 있다.
   저장은 둘 다 round_members batchUpsert(담당 칸만) · 차수는 saveRound — 1차 기록(contact_attempts)의 이름은 건드리지 않는다 ── */
const memberSec = (m) => { const co = coOf(m.org_id); const s = co ? coSecs(co).filter(Boolean) : []; return s.length ? s : ['미분류']; };
let assignMode = 'sec';   // 'sec' 분야별로 나누기 | 'pick' 기업 골라 바꾸기
const assignSeg = () => `<div class="seg" style="margin-bottom:10px">${[['sec', '분야별로 나누기'], ['pick', '기업 골라 바꾸기']].map(([k, l]) =>
  `<button class="seg-b${assignMode === k ? ' on' : ''}" onclick="openAssign('${k}')">${l}</button>`).join('')}</div>`;
export function openAssign(mode){
  const r = roundById(curRoundId);
  if(!r) return;
  if(mode === 'sec' || mode === 'pick') assignMode = mode;
  if(assignMode === 'pick') return openAssignPick(r);
  const ms = membersOf(r.id);
  const secs = new Map();
  ms.forEach(m => memberSec(m).forEach(s => {
    if(!secs.has(s)) secs.set(s, { n: 0, none: 0, owners: new Map() });
    const x = secs.get(s); x.n++;
    if(!m.assignee) x.none++; else x.owners.set(m.assignee, (x.owners.get(m.assignee) || 0) + 1);
  }));
  const rows = [...secs.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], 'ko'));
  const top = (x) => [...x.owners.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  overlay('round-assign', `
    <div style="display:flex;align-items:center;margin-bottom:4px">
      <div style="font-size:var(--fs-15);font-weight:700">담당 나누기·바꾸기</div>
      <button class="btn bs" style="margin-left:auto" onclick="document.getElementById('round-assign').remove()">닫기</button>
    </div>
    ${assignSeg()}
    <div style="font-size:var(--fs-11_5);color:var(--i4);margin-bottom:10px">${escapeHtml(r.name)} · ${ms.length}곳 · 담당 없음 ${ms.filter(m => !m.assignee).length}곳<br>
      분야마다 맡을 사람을 적으세요. 한 기업이 여러 분야에 걸치면 위쪽 분야의 담당이 붙어요. 한 곳씩 바꿀 때는 카드의 «담당·표시·주의사항 고치기»에서 바꿔요.</div>
    ${ownerList(r)}
    <div style="max-height:360px;overflow:auto;border:1px solid var(--i7);border-radius:var(--rs)">
      <table style="width:100%;border-collapse:collapse;font-size:var(--fs-12)">
        <thead><tr style="background:var(--i8);font-size:var(--fs-11);color:var(--i3)"><th style="text-align:left;padding:5px 8px">분야</th><th style="text-align:right;padding:5px 8px">기업</th><th style="text-align:right;padding:5px 8px">담당 없음</th><th style="text-align:left;padding:5px 8px">맡을 사람</th></tr></thead>
        <tbody>${rows.map(([s, x]) => `<tr style="border-top:1px solid var(--i8)">
          <td style="padding:4px 8px">${escapeHtml(s)}</td><td style="text-align:right;padding:4px 8px">${x.n}</td>
          <td style="text-align:right;padding:4px 8px;color:${x.none ? 'var(--am)' : 'var(--i4)'}">${x.none || ''}</td>
          <td style="padding:3px 8px"><input class="ra-in" data-sec="${escapeHtml(s)}" list="ct-owners" value="${escapeHtml(repLabel(top(x)))}" placeholder="이름" style="width:100%;font-size:var(--fs-12);padding:3px 6px;border:1px solid var(--i6);border-radius:var(--rd-4)"></td></tr>`).join('')}
        </tbody></table></div>
    <label style="display:flex;align-items:center;gap:5px;font-size:var(--fs-11_5);color:var(--i2);margin:8px 0">
      <input type="checkbox" id="ra-over" style="margin:0">이미 담당이 있는 곳도 바꾸기</label>
    <button class="btn bp" onclick="assignCommit()">담당 붙이기</button>`);
}
export async function assignCommit(){
  const r = roundById(curRoundId);
  if(!r) return;
  const over = !!document.getElementById('ra-over')?.checked;
  const bySec = new Map([...document.querySelectorAll('#round-assign .ra-in')].map(el => [el.dataset.sec, repCode(el.value)]));
  const order = [...bySec.keys()];
  const changes = [];
  membersOf(r.id).forEach(m => {
    if(m.assignee && !over) return;
    const secs = memberSec(m);
    const sec = order.find(s => secs.includes(s) && bySec.get(s));
    const who = sec ? bySec.get(sec) : '';
    if(who && who !== m.assignee) changes.push({ m, who, before: m.assignee || '' });
  });
  if(!changes.length){ alert('바뀌는 곳이 없어요.'); return; }
  changes.forEach(c => { c.m.assignee = c.who; });
  busy++;
  const res = await postToSheet({ sheet: 'round_members', action: 'batchUpsert', dataRows: changes.map(c => ({ id: c.m.id, assignee: c.who })) }, '컨택 담당 나누기');
  busy--;
  if(!res.ok){ changes.forEach(c => { c.m.assignee = c.before; }); renderToday(); return; }
  const cnt = {}; changes.forEach(c => { const k = repLabel(c.who); cnt[k] = (cnt[k] || 0) + 1; });
  const summary = Object.entries(cnt).map(([k, n]) => `${escapeHtml(k)} ${n}곳`);
  trackAction('edit', '컨택 담당 나눔', r.name, `${escapeHtml(r.name)} — ${summary.join(', ')}`);
  document.getElementById('round-assign')?.remove();
  renderToday();
  contactToast(`담당을 붙였어요 — ${summary.join(' · ')}`);
}
/* 기업 골라 바꾸기 — 지금 담당으로 거르고(누구 몫 / 담당 없음) 이름으로 찾아 골라, 한 사람에게 넘기거나 담당을 뺀다 */
function openAssignPick(r){
  const ms = membersOf(r.id).slice().sort((a, b) => memberName(a).localeCompare(memberName(b), 'ko'));
  const cnt = new Map();
  ms.forEach(m => { const k = repLabel(m.assignee) || '__none'; cnt.set(k, (cnt.get(k) || 0) + 1); });
  const owners = [...cnt.keys()].filter(k => k !== '__none').sort((a, b) => a.localeCompare(b, 'ko'));
  const sel = 'font-size:var(--fs-12);padding:5px 6px;border:1px solid var(--i6);border-radius:var(--rs)';
  overlay('round-assign', `
    <div style="display:flex;align-items:center;margin-bottom:4px">
      <div style="font-size:var(--fs-15);font-weight:700">담당 나누기·바꾸기</div>
      <button class="btn bs" style="margin-left:auto" onclick="document.getElementById('round-assign').remove()">닫기</button>
    </div>
    ${assignSeg()}
    <div style="font-size:var(--fs-11_5);color:var(--i4);margin-bottom:8px">${escapeHtml(r.name)} · ${ms.length}곳 · 차수 담당 ${escapeHtml(repLabel(r.owner) || '없음')}<br>
      바꿀 곳을 고르고 새 담당을 고르세요. 연락 기록의 «누가 걸었나» 이름은 그대로 남아요.</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
      <select id="rp-from" onchange="assignPickFilter()" style="${sel}">
        <option value="">지금 담당 전체 (${ms.length})</option>
        ${owners.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)} (${cnt.get(o)})</option>`).join('')}
        ${cnt.get('__none') ? `<option value="__none">담당 없음 (${cnt.get('__none')})</option>` : ''}</select>
      <input type="text" id="rp-q" placeholder="기업명으로 찾기" oninput="assignPickFilter()" style="flex:1;min-width:140px;${sel}">
    </div>
    <div style="font-size:var(--fs-11);margin-bottom:4px">
      <a href="javascript:void(0)" onclick="assignPickAll(true)" style="color:var(--a)">보이는 것 모두</a>
      <a href="javascript:void(0)" onclick="assignPickAll(false)" style="color:var(--a);margin-left:6px">모두 해제</a></div>
    <div id="rp-list" style="max-height:300px;overflow:auto;border:1px solid var(--i7);border-radius:var(--rs);padding:4px 8px;margin-bottom:8px">
      ${ms.map(m => { const own = repLabel(m.assignee); return `<label data-nm="${escAttr(memberName(m).toLowerCase())}" data-own="${escAttr(own || '__none')}" style="display:flex;gap:6px;align-items:center;font-size:var(--fs-12);padding:3px 0">
        <input type="checkbox" value="${escAttr(m.id)}" onchange="assignPickCount()" style="margin:0">
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(memberName(m))}</span>
        <span style="font-size:var(--fs-10_5);color:var(--i4);flex:none">${own ? '👤 ' + escapeHtml(own) : '담당 없음'}${m.closed_at ? ' · 끝냄' : ''}</span></label>`; }).join('')}
    </div>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:6px">
      <span style="font-size:var(--fs-11_5);color:var(--i2)">새 담당</span>
      <select id="rp-to" onchange="assignPickCount()" style="flex:1;min-width:140px;${sel}">
        <option value="">— 고르세요 —</option>
        ${ownerNames(r).map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('')}
        <option value="__none">담당 빼기 (담당 없음으로)</option></select>
    </div>
    <label style="display:flex;align-items:flex-start;gap:5px;font-size:var(--fs-11_5);color:var(--i2);margin:4px 0 10px;cursor:pointer">
      <input type="checkbox" id="rp-round" onchange="assignPickCount()" style="margin:2px 0 0;flex:none">
      <span>차수 담당도 새 담당으로<span style="display:block;font-size:var(--fs-11);color:var(--i4)">지금: ${escapeHtml(repLabel(r.owner) || '없음')} — 이 차수에 새로 붙는 기업이 받을 담당</span></span></label>
    <button class="btn bp" id="rp-go" disabled onclick="assignPickCommit()">0곳 바꾸기</button>`);
}
export function assignPickFilter(){
  const q = (document.getElementById('rp-q')?.value || '').trim().toLowerCase();
  const own = document.getElementById('rp-from')?.value || '';
  document.querySelectorAll('#rp-list label').forEach(l => {
    l.style.display = (!q || l.dataset.nm.includes(q)) && (!own || l.dataset.own === own) ? 'flex' : 'none';
  });
}
export function assignPickAll(on){
  document.querySelectorAll('#rp-list label').forEach(l => { if(l.style.display !== 'none') l.querySelector('input').checked = on; });
  assignPickCount();
}
export function assignPickCount(){
  const n = document.querySelectorAll('#rp-list input:checked').length;
  const to = document.getElementById('rp-to')?.value || '';
  const roundToo = !!document.getElementById('rp-round')?.checked && to && to !== '__none';
  const b = document.getElementById('rp-go');
  if(!b) return;
  b.textContent = !to ? `${n}곳 — 새 담당을 고르세요` : `${n}곳${roundToo ? ' + 차수 담당' : ''} → ${to === '__none' ? '담당 빼기' : to}`;
  b.disabled = !to || (!n && !roundToo);
}
export async function assignPickCommit(){
  const r = roundById(curRoundId);
  if(!r) return;
  const to = document.getElementById('rp-to')?.value || '';
  if(!to) return;
  const who = to === '__none' ? '' : repCode(to);
  const ids = new Set([...document.querySelectorAll('#rp-list input:checked')].map(i => i.value));
  const changes = membersOf(r.id).filter(m => ids.has(m.id) && (m.assignee || '') !== who).map(m => ({ m, before: m.assignee || '' }));
  const roundToo = !!document.getElementById('rp-round')?.checked && !!who && (r.owner || '') !== who;
  if(!changes.length && !roundToo){ alert('바뀌는 곳이 없어요 — 고른 곳이 이미 그 담당이에요.'); return; }
  busy++;
  if(changes.length){
    changes.forEach(c => { c.m.assignee = who; });
    const res = await postToSheet({ sheet: 'round_members', action: 'batchUpsert', dataRows: changes.map(c => ({ id: c.m.id, assignee: who })) }, '컨택 담당 바꾸기');
    if(!res.ok){ changes.forEach(c => { c.m.assignee = c.before; }); busy--; renderToday(); return; }
  }
  let roundOk = false;
  if(roundToo){
    const prev = r.owner || '';
    r.owner = who;
    const res = await saveRound({ id: r.id, owner: who });
    if(res.ok) roundOk = true; else r.owner = prev;
  }
  busy--;
  const name = who ? repLabel(who) : '담당 없음';
  const from = {}; changes.forEach(c => { const k = repLabel(c.before) || '담당 없음'; from[k] = (from[k] || 0) + 1; });
  const fromTxt = Object.entries(from).map(([k, n]) => `${escapeHtml(k)} ${n}곳`).join(', ');
  if(changes.length || roundOk) trackAction('edit', '컨택 담당 바꿈', r.name, `${escapeHtml(r.name)} — ${changes.length ? `${fromTxt} → ${escapeHtml(name)}` : ''}${roundOk ? `${changes.length ? ' · ' : ''}차수 담당 → ${escapeHtml(name)}` : ''}`);
  renderToday(); renderRoundNav();
  /* 차수 담당 저장이 실패하면 창을 닫지 않고 알린다 — 다시 누를 수 있게. 같이 고른 줄이 저장됐으면 창을 새로 그려 바뀐 담당을 보인다 */
  if(roundToo && !roundOk){
    if(changes.length) openAssignPick(r);
    contactToast(`저장 못 했어요 — 차수 담당은 ${escapeHtml(repLabel(r.owner) || '없음')} 그대로예요${changes.length ? ` (고른 ${changes.length}곳은 ${escapeHtml(name)}(으)로 바꿨어요)` : ''}. 다시 눌러 주세요.`);
    return;
  }
  document.getElementById('round-assign')?.remove();
  contactToast(`담당을 바꿨어요 — ${changes.length ? `${changes.length}곳 → ${escapeHtml(name)}` : ''}${roundOk ? `${changes.length ? ' · ' : ''}차수 담당 → ${escapeHtml(name)}` : ''}`);
}

/* ══════════════════════════════════════════
   전역 노출 — 인라인 onclick에서 부른다
══════════════════════════════════════════ */
/* ── 다른 화면에서 보내기 — 기업DB·파트너링에서 고른 기업들을 고른 차수의 명단에 넣는다.
   from: 어느 화면에서 어떻게 골랐나(창 안내 글), ev: 그 행사의 차수를 맨 위에 두고 먼저 고른다,
   note: 못 넣는 곳 안내(기업DB에 없는 기업 등) ── */
let sendCos = null;   // { keys:[], label, people }
/* people: Master DB에서 사람을 골라 보낸 경우 그 사람 id들 — 영업 DB는 이 사람들만 켠다 */
export function openSendToRound(keys, label, { from = '기업DB에서 걸러 본', ev = '', note = '', people = null } = {}){
  const rounds = CONTACT_ROUNDS.filter(r => r.status !== 'closed')
    .sort((a, b) => (ev ? (b.event_id === ev) - (a.event_id === ev) : 0)
      || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const cur = roundById(curRoundId);
  const sel = !rounds.length ? '__new__' : cur && cur.status !== 'closed' && (!ev || cur.event_id === ev) ? cur.id : rounds[0].id;
  const evs = [...EVENT_LIST].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const evSel = ev || cur?.event_id || rounds[0]?.event_id || evs[0]?.key || '';
  sendCos = { keys: [...new Set(keys)], label: label || '기업DB', people };
  overlay('round-send', `
    <div style="display:flex;align-items:center;margin-bottom:4px">
      <div style="font-size:var(--fs-15);font-weight:700">컨택 명단에 넣기</div>
      <button class="btn bs" style="margin-left:auto" onclick="document.getElementById('round-send').remove()">닫기</button>
    </div>
    <div style="font-size:var(--fs-11_5);color:var(--i4);margin-bottom:${note ? 4 : 12}px">${escapeHtml(from)} ${sendCos.keys.length}곳 · ${escapeHtml(sendCos.label)}</div>
    ${note ? `<div style="font-size:var(--fs-11);color:var(--am);margin-bottom:12px">${escapeHtml(note)}</div>` : ''}
    <div style="font-size:var(--fs-12);font-weight:600;margin-bottom:6px">어느 차수에</div>
    <select id="rs-round" onchange="sendRoundInfo()" style="width:100%;font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs);margin-bottom:4px">
      ${rounds.map(r => `<option value="${escapeHtml(r.id)}"${r.id === sel ? ' selected' : ''}>${escapeHtml(evLabel(r.event_id))} · ${escapeHtml(r.name)}</option>`).join('')}
      <option value="__new__"${sel === '__new__' ? ' selected' : ''}>＋ 새 차수 만들기…</option>
    </select>
    <div id="rs-new" style="display:none;border:1px solid var(--i6);border-radius:var(--rs);padding:10px 10px 1px;margin:6px 0 8px;background:var(--i7, transparent)">
      <label style="display:flex;flex-direction:column;gap:3px;font-size:var(--fs-11);color:var(--i3);margin-bottom:9px">행사
        <select id="rs-new-ev" style="font-size:var(--fs-12_5);padding:6px 8px;border:1px solid var(--i6);border-radius:var(--rs)">
          ${evs.map(e => `<option value="${escapeHtml(e.key)}"${e.key === evSel ? ' selected' : ''}>${escapeHtml(e.short || e.name || e.key)}${e.date ? ` (${escapeHtml(e.date)})` : ''}</option>`).join('')}
        </select></label>
      ${fld('rs-new-name', '차수 이름 — 나머지(목적·마감 등)는 컨택 탭에서 고쳐요', '', { ph: '2차 TM · 주선신청 안내' })}
      <label style="display:flex;flex-direction:column;gap:3px;font-size:var(--fs-11);color:var(--i3);margin-bottom:9px">기본 채널
        <div class="seg" id="rs-new-ch" style="align-self:flex-start">${CHANNELS.map(c =>
          `<button type="button" class="seg-b${c === 'TM' ? ' on' : ''}" data-ch="${c}" onclick="this.parentNode.querySelectorAll('.seg-b').forEach(b=>b.classList.remove('on'));this.classList.add('on')">${c === 'TM' ? 'TM (전화)' : c === 'DM' ? 'DM (메일)' : '문자'}</button>`).join('')}</div></label>
    </div>
    <div id="rs-info" style="font-size:var(--fs-11);color:var(--i3);margin-bottom:8px"></div>
    ${fld('rs-src', '명단 이름 — 보고를 이 이름별로 나눠요', sendCos.label)}
    <button class="btn bp" id="rs-go" onclick="sendCommit()">넣기</button>`);
  sendRoundInfo();
}
function sendFresh(){
  const have = new Set(membersOf(document.getElementById('rs-round')?.value).map(m => m.org_id));
  return { have, keys: sendCos.keys.filter(k => !have.has(k)) };
}
export function sendRoundInfo(){
  const isNew = document.getElementById('rs-round')?.value === '__new__';
  const nb = document.getElementById('rs-new');
  if(nb) nb.style.display = isNew ? '' : 'none';
  const { have, keys } = sendFresh();
  const el = document.getElementById('rs-info');
  const ev = isNew ? '고른 행사' : evLabel(roundById(document.getElementById('rs-round')?.value)?.event_id);
  const who = sendCos.people ? `고른 ${sendCos.people.length}명` : '이 기업들의 담당자';
  if(el) el.textContent = `지금 명단 ${have.size}곳 · 이미 들어 있는 ${sendCos.keys.length - keys.length}곳은 빼고 ${keys.length}곳을 넣어요 · ${who}는 «${ev}» 영업 DB로 켜져요`;
  const b = document.getElementById('rs-go');
  /* 기업이 이미 다 들어 있어도 사람을 골라 보냈으면 영업 DB는 켤 수 있다 */
  if(b){ b.textContent = keys.length ? `${keys.length}곳 넣기` : '영업 DB만 켜기'; b.disabled = !keys.length && !sendCos.people; }
}
const SEND_CONFIRM_AT = 200;   // 이만큼 넘게 한 번에 넣으면 묻는다
function sendConfirm(cos, r){
  if(!cos.length || !r) return true;
  const lines = [];
  if(cos.length >= SEND_CONFIRM_AT) lines.push(`• ${cos.length}곳을 한 번에 넣어요.`);
  if(r.sector){
    const k = sectorKey(r.sector);
    const off = cos.filter(c => !coSecs(c).some(s => s && sectorKey(s) === k)).length;
    if(off) lines.push(`• 그중 ${off}곳은 분야가 «${r.sector}»이(가) 아니에요.`);
  }
  if(!lines.length) return true;
  return confirm(`«${evLabel(r.event_id)} · ${r.name}» 명단에 넣기 전에 확인해 주세요.\n\n${lines.join('\n')}\n\n이 기업들의 담당자도 그 행사의 영업 DB로 켜져요. 그대로 넣을까요?`);
}
export async function sendCommit(){
  const cos = sendFresh().keys.map(coOf).filter(Boolean);
  let rid = document.getElementById('rs-round')?.value;
  if(rid === '__new__'){
    const name = (document.getElementById('rs-new-name')?.value || '').trim();
    const evKey = document.getElementById('rs-new-ev')?.value || '';
    if(!evKey){ alert('행사를 골라주세요.'); return; }
    if(!name){ alert('새 차수 이름을 적어주세요.'); document.getElementById('rs-new-name')?.focus(); return; }
    const ch = document.querySelector('#rs-new-ch .seg-b.on')?.dataset.ch || 'TM';
    const r = { id: genId('CR-'), event_id: evKey, name, channel: ch, purpose: '', goal: '', date_from: today(), date_to: '',
      noanswer_limit: String(DEFAULT_NOANSWER_LIMIT), retry_hours: String(DEFAULT_RETRY_HOURS), note: '',
      status: 'open', created_at: nowStamp(), created_by: currentUser?.email || '' };
    CONTACT_ROUNDS.push(r);
    const res = await saveRound(r);
    if(!res.ok){ CONTACT_ROUNDS.splice(CONTACT_ROUNDS.indexOf(r), 1); return; }
    trackAction('add', '컨택 차수 만듦', name, `${escapeHtml(evLabel(evKey))} — 차수 «${escapeHtml(name)}» 만듦 (${escapeHtml(ch)})`);
    rid = r.id;
  }
  /* 한 번 더 묻기 — 12-02 기업DB 전체(2,373곳)가 필터 없이 판촉 차수에 들어갔다.
     창이 마지막에 보던 차수를 미리 골라 두니, 많이 보내거나 분야가 차수와 안 맞으면 확인한다. */
  if(!sendConfirm(cos, roundById(rid))) return;
  const people = sendCos.people;
  if(!cos.length){
    if(!people) return;
    const n = await markSalesFor([], roundById(rid), people);
    document.getElementById('round-send')?.remove();
    alert(`기업은 이미 명단에 있어요. ${Math.max(n, 0)}명을 «${evLabel(roundById(rid)?.event_id)}» 영업 DB로 켰어요.`);
    window.renderContactDr?.();
    return;
  }
  const source = (document.getElementById('rs-src')?.value || '').trim();
  if(await addMembers(cos, source, rid, people)){
    document.getElementById('round-send')?.remove();
    alert(`«${roundById(rid)?.name || ''}» 명단에 ${cos.length}곳을 넣고, 그 행사의 영업 DB를 켰어요.`);
  }
  window.renderContactDr?.();
}

Object.assign(window, {
  openContactCat, filterContactCat, reclassifyContactCommit, undoContactReclassify,
  fillMode, fillPickSec, openSendToRound, openAssign, assignCommit, assignPickFilter, assignPickAll, assignPickCount, assignPickCommit, setContactOwner, sendRoundInfo, sendCommit, setContactNotToday, openMoveMember, moveMemberCommit,
  moveToDnc, restoreFromDnc, setContactInt,
  toggleContactDeal, contactDealInput, saveContactDeal, setContactDealFil, restoreDealDraft, editContactDeal, closeContactDeal, dropContactDeal, keepContactDeal,
  editContactSavedMemo, contactSavedMemoInput, saveContactSavedMemo, closeContactSavedMemo, dropContactSavedMemo, keepContactSavedMemo, goContactCard,
  contactToastMemoInput, closeContactToastMemo, keepContactToastMemo, contactEditInput, dropContactEdit, keepContactEdit, closeRoundEditor, keepRoundEditor,
  toggleEvOrg, pickEvLine, setEvOrgFil, evOrgsMore,
  pickRound, pickEventAll, setEvAllFil, evAllMore, setEvAllTab, setEvAllView, toggleNavClosed, exportRoundList, exportEvAllCoXlsx, setRoundNavMine, renderToday, setContactFil, contactShowMore, toggleContactHist, toggleContactPrev, toggleContactEdit, askContactPitch, closeContactPitch,
  pickContactPerson, pickContactChannel, recordContact, undoContactAttempt, setContactNext,
  toggleContactGoal, closeContactMember, reopenContactMember, saveContactMemberEdit, removeContactMember,
  openContactCo, openRoundMember, openPersonForm, savePersonForm,
  setContactSrc, setContactMiss, cancelContactNext, toggleContactCoSum, contactMemo, contactToastMemo, saveContactToastMemo, markCalling, syncContactNow, openRoundEditor, saveRoundEditor, toggleRoundClosed, removeRound,
  openFillRound, fillAddNew, fillPickEv, fillToggleRole, fillToggle, fillAll, fillCommit, fillSearch, fillAddOne,
  removeOrCloseMembers, openBulkRemove, bulkRemoveFilter, bulkRemoveAll, bulkRemoveCount, bulkRemoveCommit,
});
