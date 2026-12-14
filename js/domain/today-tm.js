/* ══════════════════════════════════════════════════════════════
   today-tm.js — 오늘 TM 결과 내려받기의 줄 만들기 (12-14 오너 «오늘 한 TM한 결과만 다운로드»)

   화면(features/contact/today-export.js)이 지금 보고 있는 차수의 기록을 넘기면
   «오늘(서울 날짜) 걸은 전화»만 골라 엑셀 두 장의 줄(배열의 배열)을 만든다.
     1장 «담당자별 요약»  누가 몇 건 · 몇 곳 · 결과별 건수 · 합계
     2장 «통화 기록»      한 통화 한 줄 — 담당자(통화) · 기업 · 결과 · 통화 시각 · 메모 · 대표 전화·메일 · 기업 담당자 이름·전화·메일
   TM 기록만 담는다 — TM인지는 현황표 엑셀·담당자 비교 요약과 같은 판정(정본 domain/contact-stats.js isTmLine).
   담당자(통화) = 건 사람 — 부르는 쪽이 caller로 정본 domain/rounds.js callerOf를 넘긴다(이름 빈 메일 기록도 사람 이름으로, 비교 요약 «오늘 TM»과 같은 묶음). DM·문자·메일 반응 줄과 다른 날 기록은 뺀다.
   그래서 TM을 안 한 기업은 어느 시트에도 나오지 않는다(오너 «TM 진행한 결과만», 12-14).
   «내 기록만»은 화면 «내 기록 N건»과 같은 기준 — 기록의 by_email이 로그인한 사람 메일.
   DOM·state를 읽지 않는다(node --test로 돈다). 기업 칸·결과 이름은 부르는 쪽이 info·label로 넘긴다.
══════════════════════════════════════════════════════════════ */
import { isTmLine, callerOf as callerOfPlain } from './contact-stats.js';   // 판정·건 사람 정본(state를 읽지 않는 쪽)

/* 오늘 = 서울 날짜 YYYY-MM-DD. 기록 시각(contact_attempts.at)은 «YYYY-MM-DD HH:mm» 서울 시각 글자라 앞 10자와 맞춰 본다 */
export const seoulDay = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/* 결과 칸 순서 — 카드 TM 단추 순서(contact-tab.js CH_REACTIONS.TM)와 같다. 여기 없는 반응은 «기타» */
export const TM_RESULT_KEYS = ['noanswer', 'positive', 'hold', 'low', 'negative', 'wrongnum'];
const OTHER = '기타';


/* 오늘 이 차수의 TM 기록만 — roundChannel은 기록 칸이 빈 줄의 채널(차수 채널). mineEmail을 주면 그 사람 기록만 */
export function todayTmAttempts(atts, opts){
  const { roundId, roundChannel = '', day, mineEmail = null } = opts;
  return (atts || []).filter(a => a.round_id === roundId
    && String(a.at || '').slice(0, 10) === day
    && isTmLine(a, roundChannel)
    && (mineEmail === null || (!!mineEmail && a.by_email === mineEmail)));
}

/* list → { summary, detail } (둘 다 aoa). label(reaction) → 결과 이름, info(a) → 기업·연락처 칸 */
/* caller — 건 사람 이름. 화면은 domain/rounds.js callerOf를 넘긴다. 안 주면(node 시험) 이름 표 없는 정본(by_name → 메일) */
export function todayTmAoa(list, { title = '', label = (k) => k, info = () => ({}), caller = (a) => callerOfPlain(a) } = {}){
  const callerOf = caller;
  const sorted = list.slice().sort((a, b) => callerOf(a).localeCompare(callerOf(b), 'ko') || String(a.at || '').localeCompare(String(b.at || '')));
  const keyOf = (a) => (TM_RESULT_KEYS.includes(a.reaction) ? a.reaction : OTHER);
  const hasOther = sorted.some(a => keyOf(a) === OTHER);
  const keys = hasOther ? [...TM_RESULT_KEYS, OTHER] : TM_RESULT_KEYS;
  const nameOf = (k) => (k === OTHER ? OTHER : label(k));

  /* 담당자별 — 건수·곳 수(같은 곳에 두 번 걸면 두 건 한 곳)·결과별 */
  const by = new Map();
  sorted.forEach(a => {
    const k = callerOf(a);
    if(!by.has(k)) by.set(k, { n: 0, orgs: new Set(), r: Object.fromEntries(keys.map(x => [x, 0])) });
    const s = by.get(k);
    s.n++; s.orgs.add(a.org_id || a.member_id || a.id); s.r[keyOf(a)]++;
  });
  const allOrgs = new Set(sorted.map(a => a.org_id || a.member_id || a.id));
  const head = ['담당자', '건수', '곳 수', ...keys.map(nameOf)];
  const summary = [[title], [], head,
    ...[...by.entries()].map(([k, s]) => [k, s.n, s.orgs.size, ...keys.map(x => s.r[x])]),
    ['합계', sorted.length, allOrgs.size, ...keys.map(x => sorted.filter(a => keyOf(a) === x).length)]];

  /* 줄 담당(그 기업을 맡은 사람, 정본 ownerOf)·1차 요약(«2차 TM» 줄의 1차 기록) — 12-14 점검 1. 부르는 쪽이 info로 넘긴다 */
  const detail = [['담당자(통화)', '줄 담당', '기업명', '결과', '통화 시각', '메모', '대표 전화', '대표 메일', '기업 담당자', '담당자 전화', '담당자 메일', '1차 요약'],
    ...sorted.map(a => {
      const i = info(a) || {};
      return [callerOf(a), i.owner || '', i.org || '', a.reaction ? (label(a.reaction) || a.reaction) : '', a.at || '', a.note || '',
        i.repPhone || '', i.repMail || '', i.person || '', i.personTel || '', i.personMail || '', i.prev || ''];
    })];
  return { summary, detail, count: sorted.length, callers: by.size };
}
