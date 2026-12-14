/* ══════════════════════════════════════════════════════════════
   domain/sales-reps.js — 영업담당 목록 (정본: code_lists, list_key='sales_rep')

   담당은 이름 글자로 맞춘다 — round_members.assignee·contact_rounds.owner에 이름이 그대로 적힌다.
   그래서 이름을 바꿀 때 줄마다 글자를 고치지 않고, 목록 한 줄의
     code  = 줄에 적혀 있는 이름(저장값, 처음 넣은 이름 그대로 둔다)
     label = 화면에 보일 이름(«이름 바꾸기»는 이것만 바꾼다)
   으로 둔다. 화면은 repLabel()로 보여 주고, 고른 이름은 repCode()로 저장값으로 돌려 적는다.
   쓰지 않음(active='no')은 새로 고르는 목록에서만 빠지고, 이미 적힌 줄은 이름 그대로 보인다.
   1차 기록(contact_attempts.by_name)은 «누가 걸었나» 기록이라 이 목록과 상관없이 그대로 둔다.
═══════════════════════════════════════════════════════════════ */
import { CODE_LISTS, CONTACT_ROUNDS, ROUND_MEMBERS } from '../state.js';

export const REP_KEY = 'sales_rep';
const t = (v) => String(v ?? '').trim();

/* 목록 전체(쓰지 않음 포함) — 순서대로 */
export const repRows = () => CODE_LISTS
  .filter(c => c.list_key === REP_KEY && !c.event_id)
  .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
export const repActive = (c) => c.active !== 'no';

/* 줄에 적힌 이름(저장값)으로 목록 줄 찾기 */
export const repOfCode = (name) => { const n = t(name); return n ? repRows().find(c => c.code === n) || null : null; };

/* 화면에 보일 이름 — 목록에 있으면 그 이름, 없으면 적힌 그대로 */
export function repLabel(name){
  const n = t(name);
  if(!n) return '';
  const c = repOfCode(n);
  return c ? (c.label || c.code) : n;
}

/* 고르거나 적은 이름 → 줄에 적을 저장값. 보이는 이름이 먼저(이름을 바꾼 사람), 다음 저장값, 둘 다 아니면 적은 그대로 */
export function repCode(text){
  const n = t(text);
  if(!n) return '';
  const rows = repRows();
  return (rows.find(c => (c.label || c.code) === n) || rows.find(c => c.code === n) || { code: n }).code;
}

/* 목록에 올라 있는 이름인가(쓰지 않음 포함) — 저장값이든 보이는 이름이든 */
export const isRegistered = (name) => { const n = t(name); return !!n && repRows().some(c => c.code === n || (c.label || c.code) === n); };

/* 새 담당 고르기 후보 — 쓰는 사람(목록 순서) + 목록에 아직 안 올린 이름(extra, 가나다순).
   쓰지 않음으로 둔 사람은 extra에 있어도 빠진다. 목록이 비어 있으면 예전처럼 extra만 */
export function repChoices(extra = []){
  const act = repRows().filter(repActive).map(c => c.label || c.code);
  const seen = new Set(act);
  const rest = [...new Set(extra.map(t).filter(Boolean))]
    .filter(n => !seen.has(n) && !isRegistered(n))
    .sort((a, b) => a.localeCompare(b, 'ko'));
  return [...act, ...rest];
}

/* 이 담당(저장값)이 나인가 — 로그인 이름·메일이 저장값이나 보이는 이름과 같으면 */
export function isMeRep(name, user){
  const n = t(name);
  if(!n || !user) return false;
  const me = [user.name, user.email].map(t).filter(Boolean);
  return me.includes(n) || me.includes(repLabel(n));
}

/* 이 저장값이 쓰이는 곳 — 명단 줄(assignee)·차수 담당(owner) 수 */
export function repUsage(code){
  const n = t(code);
  return {
    members: n ? ROUND_MEMBERS.filter(m => t(m.assignee) === n).length : 0,
    rounds: n ? CONTACT_ROUNDS.filter(r => t(r.owner) === n).length : 0,
  };
}

/* 명단·차수에 적혀 있는데 목록에 없는 이름 — 설정에서 한 번에 올릴 수 있게 */
export function unregisteredRepNames(){
  const s = new Map();
  const add = (n) => { n = t(n); if(n && !isRegistered(n)) s.set(n, (s.get(n) || 0) + 1); };
  ROUND_MEMBERS.forEach(m => add(m.assignee));
  CONTACT_ROUNDS.forEach(r => add(r.owner));
  return [...s.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko')).map(([name, n]) => ({ name, n }));
}
