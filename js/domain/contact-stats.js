/* ══════════════════════════════════════════════════════════════
   contact-stats.js — 담당자 숫자의 정본 (12-14 오너 «담당자 비교 요약 수치가 안 맞아» → «진행해»)

   담당자 비교 요약·TM 현황 요약표·명단 머리·현황 엑셀·보고 탭·행사 전체 컨택이 이 파일 하나로 센다.
   오너가 정한 네 가지(owner-compare/report.md 5-3 추천안):
     1) 담당 몫 숫자는 지금 차수 기록만 — «2차 TM» 줄은 2차 기록(phaseAttempts.cur, 카드·칩과 같은 기준).
        1차 기록은 따로 «1차 참고»로만 센다(prevTm).
     2) «오늘·주간 TM» 건수는 건 사람(callerOf) 기준 — 누구 줄에 붙었는지가 아니라 누가 걸었나.
     3) 담당·합계 줄의 단위는 기업 수 — 같은 기업이 여러 차수에 있어도 1곳(사이드바 orgCountOf와 같다).
     4) 진행률 분모에서 «닫힌·부정 줄»을 뺀다 — 이번 차수 기록이 없는데 끝냄(closed_at)이거나 마지막 반응이 부정인 곳.
        이번 차수에 연락한 곳은 닫혀도 분모·분자에 남는다(일한 만큼 진행률이 줄지 않게, 100%를 넘지 않게).
   채널(문자 처리, 12-14): 기록 채널 = 기록 칸, 비면 차수 채널, 둘 다 비면 TM.
     DM  = 채널 DM이거나 반응이 메일 발송 결과(보냄·반송·회신) — 현황 엑셀 isMailLine과 같다
     TM  = 채널 TM이고 메일 발송 결과가 아닌 것 — «오늘 TM 결과» 엑셀(tm-lines.js isTmLine)·카드 callGrp와 같다
     문자 = 둘 다 아니다. «연락함»에는 들고, TM·DM 진행률과 오늘·주간 TM·DM 건수에는 들지 않는다.
   DOM·state를 읽지 않는다(node --test로 돈다). 화면 쪽 이어 붙이기는 domain/rounds.js(ownerOf·callerOf·isDmAtt).
══════════════════════════════════════════════════════════════ */

export const MAIL_REACTIONS = new Set(['sent', 'bounce', 'reply']);
export const NO_OWNER = '(담당 없음)';
export const NO_CALLER = '(이름 없음)';

/* 기록 채널 — 기록 칸 → 차수 채널 → TM */
export const chOfAtt = (a, roundChannel = '') => String(a?.channel || roundChannel || 'TM').trim().toUpperCase();
export const isDmAtt = (a, roundChannel = '') => chOfAtt(a, roundChannel) === 'DM' || MAIL_REACTIONS.has(a?.reaction);
export const isTmAtt = (a, roundChannel = '') => chOfAtt(a, roundChannel) === 'TM' && !MAIL_REACTIONS.has(a?.reaction);
/* 예전 이름 — 같은 함수다(따로 만들지 않는다). isMailLine = 현황 엑셀이 «DM·메일 줄»을 뺄 때, isTmLine·hasTmRecord = «오늘 TM 결과»·현황 엑셀 TM 한 기업 */
export const isMailLine = isDmAtt;
export const isTmLine = isTmAtt;
/* 기록 채널 칸 하나 — TM·DM·문자 중 꼭 하나(보고 탭 채널 거르기, 12-14 점검 5). 채널이 빈 기록은 차수 채널 → TM으로 간다. 셋을 더하면 전체 */
export const CHANNEL_KEYS = ['TM', 'DM', '문자'];
export const chKeyOf = (a, roundChannel = '') => (isDmAtt(a, roundChannel) ? 'DM' : isTmAtt(a, roundChannel) ? 'TM' : '문자');
export const hasTmRecord = (atts, roundChannel = '') => (atts || []).some(a => isTmAtt(a, roundChannel));

/* 담당 = 명단 줄의 담당 배정, 없으면 차수 담당. label은 보이는 이름으로 바꾸는 함수(sales-reps repLabel) */
export const ownerOf = (m, round, label = (x) => String(x || '').trim()) => label(m?.assignee || round?.owner || '') || NO_OWNER;

/* 건 사람 — by_name, 비면 by_email을 이름으로(nameByEmail), 그래도 없으면 메일 주소.
   메일로 보낸 DM은 서버가 by_name을 비워 남긴다(routes/mail.js — 서버 일이라 여기서는 읽기만 바꾼다) */
export function callerOf(a, nameByEmail = null, label = (x) => String(x || '').trim()){
  const n = String(a?.by_name || '').trim();
  if(n) return label(n) || n;
  const e = String(a?.by_email || '').trim();
  if(!e) return NO_CALLER;
  const hit = nameByEmail && nameByEmail.get(e.toLowerCase());
  return hit ? (label(hit) || hit) : e;
}
/* 메일 → 이름 표 — 같은 메일로 이름을 적어 남긴 기록에서 가장 많이 쓴 이름, 없으면 직원 표(STAFF_EXT {메일 앞부분: {name}}) */
export function callerNameIndex(attempts, staff = {}){
  const cnt = new Map();
  (attempts || []).forEach(a => {
    const e = String(a.by_email || '').trim().toLowerCase(), n = String(a.by_name || '').trim();
    if(!e || !n) return;
    if(!cnt.has(e)) cnt.set(e, new Map());
    const m = cnt.get(e); m.set(n, (m.get(n) || 0) + 1);
  });
  const out = new Map();
  cnt.forEach((m, e) => out.set(e, [...m.entries()].sort((x, y) => y[1] - x[1])[0][0]));
  Object.entries(staff || {}).forEach(([local, v]) => {
    const n = String(v?.name || '').trim();
    if(!n) return;
    const key = local.includes('@') ? local.toLowerCase() : null;
    if(key){ if(!out.has(key)) out.set(key, n); return; }
    (attempts || []).forEach(a => {
      const e = String(a.by_email || '').trim().toLowerCase();
      if(e && e.split('@')[0] === local.toLowerCase() && !out.has(e)) out.set(e, n);
    });
  });
  return out;
}

/* ── 진행률 분모 규칙 — 오너가 «닫힌 곳 진행률»을 고르는 중(12-14). 아래 BASE_RULE 한 줄만 바꾸면 모든 화면·엑셀이 따른다 ──
   closedOrNeg = 끝냈거나(closed_at) 마지막 반응(1차 포함)이 부정
   untouched   : 이번 차수 기록이 없는 closedOrNeg 줄만 뺀다(지금) — 이번 차수에 연락하고 닫힌 곳은 분모·분자에 남는다
   all         : closedOrNeg 줄은 이번 차수 연락 여부와 상관없이 분모·분자에서 뺀다 */
const closedOrNeg = (cell, negOf) => !!String(cell.m?.closed_at || '').trim() || !!(cell.all[0] && negOf(cell.all[0]));
export const BASE_RULES = {
  untouched: (cell, negOf) => !cell.cur.length && closedOrNeg(cell, negOf),
  all: (cell, negOf) => closedOrNeg(cell, negOf),
};
export const BASE_RULE = 'untouched';
export const isOutOfBase = (cell, negOf, rule = BASE_RULE) => BASE_RULES[rule](cell, negOf);

/* 기업 단위 숫자 — cells = [{ org, m, ch(차수 채널), cur, prev, all }] (기록은 모두 최근 것부터).
   한 기업이 여러 줄이면 하나로 본다: 연락함·TM·DM은 어느 줄이든, 마지막 반응은 이번 차수 기록 중 가장 최근,
   분모 제외는 모든 줄이 제외일 때만. opts = { bucketOf(reaction) → 칸 이름, negOf(a), isGoal(m), isDeal(m), buckets } */
export function orgStats(cells, opts){
  const { bucketOf, negOf, isGoal = () => false, isDeal = () => false, buckets = [], rule = BASE_RULE } = opts;
  const by = new Map();
  cells.forEach(c => { const k = String(c.org ?? c.m?.id); if(!by.has(k)) by.set(k, []); by.get(k).push(c); });
  const s = { total: by.size, base: 0, touched: 0, tmT: 0, dmT: 0, tmN: 0, dmN: 0, prevTm: 0, goal: 0, deal: 0, lines: cells.length };
  buckets.forEach(b => { s[b] = 0; });
  by.forEach(list => {
    const cur = list.flatMap(c => c.cur.map(a => ({ a, ch: c.ch })));
    const out = list.every(c => isOutOfBase(c, negOf, rule));
    if(!out) s.base++;
    if(cur.length) s.touched++;
    /* 진행 분자는 분모에 든 기업만 — 규칙이 바뀌어도 100%를 넘지 않게 */
    if(!out && cur.some(x => isTmAtt(x.a, x.ch))) s.tmT++;
    if(!out && cur.some(x => isDmAtt(x.a, x.ch))) s.dmT++;
    if(list.some(c => c.prev.some(a => isTmAtt(a, c.ch)))) s.prevTm++;
    const last = cur.slice().sort((x, y) => String(y.a.at || '').localeCompare(String(x.a.at || '')))[0];
    const b = last && bucketOf(last.a.reaction);
    if(b && s[b] !== undefined) s[b]++;
    if(list.some(c => isGoal(c.m))) s.goal++;
    if(list.some(c => isDeal(c.m))) s.deal++;
  });
  s.tmN = s.base; s.dmN = s.base;
  return s;
}

/* 건 사람별 건수 — 기간(from ≤ 날짜 ≤ to) 안의 기록을 caller(a)로 묶어 TM·DM 건수와 TM 반응 칸별 건수.
   atts = [{ a, ch }]. 돌려주는 것: Map(건 사람 → { tm, dm, [칸 이름]: n }) */
export function callerCounts(atts, { from = '', to = '9999', caller, bucketOf, buckets = [] }){
  const out = new Map();
  atts.forEach(({ a, ch }) => {
    const d = String(a.at || '').slice(0, 10);
    if(d < from || d > to) return;
    const k = caller(a);
    if(!out.has(k)) out.set(k, { tm: 0, dm: 0, ...Object.fromEntries(buckets.map(b => [b, 0])) });
    const s = out.get(k);
    if(isDmAtt(a, ch)) s.dm++;
    else if(isTmAtt(a, ch)){ s.tm++; const b = bucketOf(a.reaction); if(s[b] !== undefined) s[b]++; }
  });
  return out;
}
