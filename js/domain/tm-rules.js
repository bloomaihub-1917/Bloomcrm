/* ══════════════════════════════════════════════════════════════
   tm-rules.js — TM 결과 규칙표: «고객이 한 말 → 결과(+메모)» (정본은 이 파일 한 곳)

   오너 규칙(12-09·12-11 송혜인 TM 반영 때 정함, 12-13 «한 곳으로 올림»). 결과 값은 컨택 반응 key
   (modules/contact-tab.js REACTIONS — noanswer·hold·negative …). 새 결과 값은 만들지 않는다.
   이 표를 읽는 곳 — 셋이 같은 판단을 하게:
     ① 컨택 카드 «결과 고르기 도움» — 메모를 치면 맞는 규칙과 결과를 보여 준다(features/contact/contact-ai-ask.js)
     ② AI 제안 프롬프트 — 화면이 이 표의 «말 → 결과»(정규식 빼고)를 보내고, 서버가 허용 결과만 남겨 프롬프트에 넣는다
        (backend-node는 따로 배포돼 js/를 읽지 못한다 — routes/ai.js /contact-advice)
     ③ 엑셀 가져오기 — modules/contact-import.js guessReaction이 이 표를 먼저 보고, 맞는 규칙이 없을 때만 예전 짐작을 쓴다
   이미 끝난 db/oneoff 일회성 스크립트(sh-tm-1211.js 등)는 그때 규칙 그대로 두고 고치지 않는다.

   순서가 판단이다 — 위에서부터 처음 맞는 줄 하나. 오너 스크립트(sh-tm-1211.js judgeOwner)와 같은 순서:
   세텍 안 옴 → 거절 + 재연락(부정 + 메모) → 참가 어려움 → 없는 번호 → 운전·회의 중 → 보류 → 메일 확인·검토 → 신청·등록 했음 → 거절 → «긍정» → 엑셀 «관심 상»
   «신청 + 부속 프로그램(바이어·상담회·부스 추가 …)만 거절»은 앞의 두 거절 줄(재연락·참가 어려움)을 건너 «신청·등록 했음»(관심 상)으로 온다(sideOnlyRefusal).
   «없는 번호»는 12-13 오너 답으로 «번호 오류»가 아니라 «부재중 + 메모 번호 확인 필요»다(12-11 일회성 반영 때와 다름).
══════════════════════════════════════════════════════════════ */

/* 거절과 같이 나오는 재연락·재요청·관람 말. 12-13 오너 답 «거절은 참여 안 하겠다는 거고» — 거절·불참이 섞이면 결과는 부정,
   이 말은 메모로 남긴다(예전엔 «판단 안 됨»으로 결과를 비웠다). «다음에 연락 주세요»처럼 «다시» 없는 재연락도 본다 */
const MIXED = /(다시|재)\s*(한\s*번)?\s*(검토|요청|연락)|(내년|다음|나중|추후)\s*(에는|에|엔)?\s*(꼭\s*|또\s*)?연락|등록은\s*해|관람/;
/* 재연락 말이 «불참이지만 내년에 다시 연락»처럼 거절과 한 마디에 붙어 있으면 그 앞의 때 말부터 자른다 */
const WHEN_BEFORE = /(내년|다음\s*(해|번|기회|행사|달|주)?|나중|추후|하반기|상반기|연말|연초|\d+\s*월)\s*(에는|에|엔)?\s*$/;
/* 메모로 남길 재연락 말 — 쉼표·마침표로 나눈 마디 중 재연락 말이 든 마디(거절 말이 없는 마디 먼저). 원래 글의 한 토막 그대로 */
function recontactMemo(s){
  const segs = String(s || '').split(/[.,·/\n;]+/).map(x => x.trim()).filter(Boolean);
  const hit = segs.filter(x => MIXED.test(x));
  const clean = hit.find(x => !REFUSE.test(x) && !HARD.test(x));
  if(clean) return clean.slice(0, 40);
  const seg = hit[0];
  if(!seg) return '';
  const i = seg.search(MIXED);
  const w = seg.slice(0, i).match(WHEN_BEFORE);
  return seg.slice(w ? i - w[0].length : i).trim().slice(0, 40);
}
/* «참가 안»은 «참가 안내»와 갈라 «참가 안 함·안 해·안 할»만 본다(예전 짐작은 «참가 안내»도 거절로 읽었다).
   «참가·참여 예정(계획) 없음·x·아님»도 거절 — «참가 예정» 낱말이 있어도 applied(관심 상)로 가지 않게(12-13 B 리뷰 🔴) */
export const REFUSE = /거절|불참|불가능|(참여|참가)\s*(불가|x|안\s*(함|해|하|할|한))|(참여|참가)\s*(예정|계획)\s*(이\s*|은\s*|도\s*)?(없|x|아님|아니)|(참가|참여)?\s*의사\s*(가\s*)?(없|x)|관심\s*(x|없)|안\s*하겠|원치\s*않/i;
/* «어렵다·힘들다»는 참가·참여·출전·출품 곁에서만(«지금 통화 어려울 것 같다»는 참가 어려움이 아니다) — 사이에 «가·는 좀» 정도만.
   낱말은 어렵·어려(움·워·울)·힘들·힘듦 */
const HARD = /(참가|참여|출전|출품)[^.,\n]{0,8}?(어렵|어려|힘들|힘듦)/;
const SETEC = /세[텍택]|setec/i;
/* 신청·등록 했음·참가 예정 — applied 줄과 «부속 프로그램만 거절» 판단이 같이 쓴다 */
const APPLIED = /신청\s*(했|함|완)|등록\s*(했|함|완)|참여\s*예정|참가\s*예정/;
/* 부속 프로그램 — 행사 참가와 따로 고르는 것. 여기에만 걸린 거절은 참가 거절이 아니다(12-13 오너 «거절은 참여 안 하겠다는 것»).
   바이어(바이어 건·바이어 상담)·상담회·매칭(매칭 상담)·부스 추가(추가 부스)·부대행사·세미나·네트워킹·설명회.
   «상담»은 상담회만 — 맨 «상담»은 통화 상담일 수 있다(«상담 후 참가 예정 없음»은 참가 자체의 예정 없음 → 부정, 12-13 리뷰 🟡) */
export const SIDE_PROGRAM = /바이어|상담회|매칭|부스\s*추가|추가\s*부스|부대\s*행사|세미나|네트워킹|설명회/;
/* 거절 말 하나가 걸린 마디 — 그 말 앞의 가장 가까운 끊김(문장부호·«+»·«는데·인데·지만·으나·했고·이고»)부터 그 말 앞까지 */
const CLAUSE_CUT = /[.,·/\n;+!?]|는데|인데|지만|으나|했고|이고/g;
const refuseHits = (s) => [...s.matchAll(new RegExp(REFUSE.source, 'gi')), ...s.matchAll(new RegExp(HARD.source, 'g'))];
function clauseBefore(s, i){
  let from = 0;
  for(const m of s.slice(0, i).matchAll(CLAUSE_CUT)) from = m.index + m[0].length;
  return s.slice(from, i);
}
/* 신청 말은 거절 말에 걸린 구간을 뺀 글에서 본다 — «상담회 참가 예정 없음»의 «참가 예정»은 신청이 아니다(12-13 B 재리뷰 🟡).
   여기서는 «신청은·등록은 했음»처럼 조사가 붙은 말도 신청으로 본다(«상담회 참가 예정 없음, 신청은 했음») */
const APPLIED_NEAR = /(신청|등록)\s*(은|는|도)\s*(했|함|완)/;
const withoutRefusals = (s) => s.replace(new RegExp(REFUSE.source, 'gi'), ' ').replace(new RegExp(HARD.source, 'g'), ' ');
/* 신청·참가 예정이 있고, 거절 말이 모두 부속 프로그램 마디에만 걸렸다 → 참가 거절이 아니다(applied 줄이 관심 상으로 받는다) */
export function sideOnlyRefusal(s){
  const rest = withoutRefusals(s);
  if(!APPLIED.test(rest) && !APPLIED_NEAR.test(rest)) return false;
  const hits = refuseHits(s);
  return hits.length > 0 && hits.every(m => SIDE_PROGRAM.test(clauseBefore(s, m.index)));
}
/* «참가·참여 예정 없음» 꼴(9210eb9에서 거절 말에 더함)이 부속 프로그램 마디에만 걸리고 다른 거절 말이 없다 —
   «세미나 참가 예정 없음»은 부속 프로그램을 안 한다는 말일 뿐 참가 거절이 아니다. 신청 말도 없으면 판단 안 됨(비움) */
const NO_PLAN = /(참여|참가)\s*(예정|계획)\s*(이\s*|은\s*|도\s*)?(없|x|아님|아니)/i;
function sideNoPlanOnly(s){
  const hits = refuseHits(s);
  return hits.length > 0 && hits.every(m => NO_PLAN.test(m[0]) && SIDE_PROGRAM.test(clauseBefore(s, m.index)));
}
/* 거절 줄(refuse)의 판단 — REFUSE 말이 있고, «신청 + 부속 프로그램만 거절»·«부속 프로그램 예정 없음»만이 아닌 것.
   엑셀 가져오기 폴백(contact-import.js guessReaction)도 이 함수 하나로 «부정»을 고른다 — 규칙표와 따로 판단하지 않게 */
export const isRefusal = (s) => REFUSE.test(s) && !sideOnlyRefusal(s) && !sideNoPlanOnly(s);
/* 참가 거절 — 거절·불참·참가 어려움 말이 있고, «신청 + 부속 프로그램만 거절»·«부속 프로그램 예정 없음»만이 아닌 것 */
const refusesEvent = (s) => (REFUSE.test(s) || HARD.test(s)) && !sideOnlyRefusal(s) && !sideNoPlanOnly(s);
/* «안 온다·못 와요·안 나간다·가지 않는다» 꼴만. 동사 뒤를 끝말(온다·와요·갈 거…)이나 낱말 끝으로 막는다 —
   «안 와서»(문자가 안 와서)·«안 가본»·«안 가능»·«안 오프라인»·«안 올해»는 세텍에 안 온다는 말이 아니다.
   «않»만 보면 «예산이 확정되지 않았다»까지 걸렸다(12-13 리뷰).
   메모에 흔한 명사형 끝(«안 옴·안 감·안 나옴·안 나감»)과 «안 오네요·안 오고·안 갈래요»도 받는다(12-13 재리뷰) */
const END = '(?=$|[\\s.,!?~)])';
const PLAN = '\\s*(?:거|것|예정|계획)';
const COME_VERB = `(?:온다|온대|오겠|옵니다|와요|와${END}|올${PLAN}|옴${END}|오네|오고${END}`
  + `|간다|간대|가겠|갑니다|가요|가${END}|갈${PLAN}|감${END}|갈래`
  + `|나간다|나간대|나가겠|나갑니다|나가요|나갈${PLAN}|나감${END}|나온다|나오겠|나와요|나올${PLAN}|나옴${END})`;
const NOT_COME = new RegExp(`(?<![가-힣])(?:안|못)\\s*${COME_VERB}|(?<![가-힣])(?:오|가|나가|나오)지\\s*(?:않|못)`);

/* result '' = 판단 안 됨(결과 비움 + why). memo = 결과와 같이 남길 메모(글자 하나, 또는 말에서 뽑는 함수 — 재연락 말) */
export const TM_RULES = [
  /* 세텍 안 옴에 재연락 말이 붙으면 메모 제안(«등록 완료, 근데 세텍 안 옴. 내년에 다시 연락» — 12-13 B 리뷰). 재연락 말이 없으면 메모 없음(예전 그대로) */
  { key: 'setec',   say: '«세텍(행사장)에 안 온다»',               result: 'negative', memo: recontactMemo, test: (s) => SETEC.test(s) && NOT_COME.test(s) },
  { key: 'mixed',   say: '거절·불참 + 재연락(«내년에 다시 연락»·«다음에 연락 주세요»)·관람', result: 'negative', memo: recontactMemo,
    note: '거절이 섞이면 부정 — 재연락·관람 말은 메모로(예: «내년에 다시 연락»)',
    test: (s) => refusesEvent(s) && MIXED.test(s) },
  { key: 'hard',    say: '참가 어려움',                            result: 'negative', test: (s) => HARD.test(s) && !sideOnlyRefusal(s) },
  { key: 'nonum',   say: '«없는 번호»',                            result: 'noanswer', memo: '번호 확인 필요',
    test: (s) => /없는\s*번호|결번|유효하지\s*않|잘못된\s*번호|번호\s*(오류|틀림)/.test(s) },
  { key: 'driving', say: '«운전 중»',                              result: 'noanswer', note: '다시 연락', test: (s) => /운전\s*중/.test(s) },
  { key: 'meeting', say: '«회의 중»',                              result: 'noanswer', test: (s) => /회의\s*중/.test(s) },
  { key: 'hold',    say: '보류(거절·의사 없음이 섞이지 않은 것)',     result: 'hold', test: (s) => /보류/.test(s) && !REFUSE.test(s) },
  { key: 'review',  say: '«메일 확인하겠다»·«검토하겠다»',           result: 'hold',
    test: (s) => /메일\s*(을\s*)?(확인|보고|검토)|검토\s*(하겠|해\s*보겠|후|해\s*본다|중)/.test(s) && !REFUSE.test(s) },
  /* applied — «신청·등록 했음»·«참가 예정»은 관심 상(12-13 오너 답).
     거절이 바이어 건·상담회·부스 추가 같은 부속 프로그램에만 걸리면 참가 거절이 아니라 관심 상 — 재연락 말은 메모로(sideOnlyRefusal).
     참가 자체의 거절·불참이 섞이면(«신청했지만 불참») 이 줄을 건너 refuse·mixed 줄이 부정으로 받는다(12-13 오너 «거절은 참여 안 하겠다는 것») */
  { key: 'applied', say: '«신청·등록 했음»·«참가 예정»(바이어·상담회·부스 추가 같은 부속 프로그램만 거절한 말 포함)', result: 'positive',
    memo: (s) => (sideOnlyRefusal(s) ? recontactMemo(s) : ''),   // 메모 제안은 부속 프로그램 거절이 섞인 말에만(그냥 «신청했음»은 예전처럼 메모 없음)
    note: '부속 프로그램만 거절은 참가 거절이 아님 — 재연락 말은 메모로',
    test: (s) => APPLIED.test(s) && (!(REFUSE.test(s) || HARD.test(s)) || sideOnlyRefusal(s)) },
  { key: 'refuse',  say: '거절·참가 의사 없음·불참',                 result: 'negative', test: isRefusal },
  /* 메모 글 속 «긍정» — 엑셀 «긍정» 칸(EXCEL_RESULT_COLS)과 같이 관심 상(12-13 오너 답). 거절 줄 뒤라 거절이 섞이면 부정 */
  { key: 'yes',     say: '«긍정»(엑셀 «긍정» 칸과 같이 봄)',           result: 'positive', test: (s) => /긍정/.test(s) },
  /* high — 오너 표의 «엑셀 관심 상 → 관심 중»(12-12). 예전 가져오기 짐작이 «관심 상»(positive)으로 읽던 말까지 같이 본다
     (sh-tm-1211.js --rest5가 그 짐작의 관심 상을 관심 중으로 넣은 그대로).
     «하겠다»는 참가·신청·진행처럼 행사에 대한 말일 때만(«대표님께 확인하겠다»는 관심 중이 아니라 판단 안 됨) */
  { key: 'high',    say: '엑셀 «관심 상»(관심 상·완료·«참가·신청하겠다»)', result: 'hold',
    test: (s) => /관심\s*상|완료|(참가|참여|신청|등록|출전|출품|진행)\s*(을\s*|를\s*)?하겠|진행\s*예정/.test(s) },
];
export const NO_RULE_WHY = '판단 안 됨 — 규칙표에 맞는 말이 없어요. 직접 골라 주세요';

/* 말 → { reaction, memo, rule, say, why }. reaction ''이면 판단 안 됨(why에 이유).
   rule ''이면 규칙표에 맞는 줄이 없다(엑셀 가져오기는 이때 예전 짐작을 쓴다) */
export function judgeTm(text){
  const s = String(text || '');
  if(!s.trim()) return { reaction: '', memo: '', rule: '', say: '', why: '' };
  const r = TM_RULES.find(x => x.test(s));
  if(!r) return { reaction: '', memo: '', rule: '', say: '', why: NO_RULE_WHY };
  const memo = typeof r.memo === 'function' ? r.memo(s) : (r.memo || '');
  return { reaction: r.result, memo, rule: r.key, say: r.say, why: r.result ? '' : r.why };
}

/* AI 프롬프트에 보낼 표 — 정규식은 빼고 «말 → 결과 key(+메모)»만. 말에서 뽑는 메모(함수)는 note로 설명만 */
export const tmRulesForAi = () => TM_RULES.map(r => ({ say: r.say, result: r.result, memo: typeof r.memo === 'string' ? r.memo : '', note: r.note || r.why || '' }));

/* 엑셀 «결과» 칸 머리글 → 결과 key (차수 칸 모양, contact-import.js). 머리글은 띄어쓰기를 지운 글.
   «관심 상» 칸은 오너 규칙대로 관심 중(12-12). «긍정» 칸은 관심 상(12-13 오너 답). 나머지는 예전 가져오기 그대로(보류 → 관심 중 …) */
export const EXCEL_RESULT_COLS = [
  ['high',     /관심상/,   'hold'],
  ['mid',      /관심중/,   'hold'],
  ['low',      /관심하/,   'low'],
  ['positive', /긍정/,     'positive'],
  ['hold',     /보류/,     'hold'],
  ['negative', /부정/,     'negative'],
  ['noanswer', /부재|오류/, 'noanswer'],
];

/* ── 같은 기록 판정(엑셀 가져오기) ── 규칙표가 바뀐 뒤 같은 파일을 다시 가져와도 기록이 한 번 더 들어가지 않게.
   - 원래 메모가 있으면: 시각·채널·원래 메모로 견준다 — 결과와 규칙 메모(«· 번호 확인 필요»)는 뺀다
     (규칙표 전에 «없는 번호 → 번호 오류»로 넣은 기록을 «부재중 + 번호 확인 필요»로 다시 가져와도 같은 기록)
   - 메모가 비었으면: 결과까지 넣어 견준다 — 같은 날 TM 칸 두 개(부재중 → 관심 중)의 마지막 결과가 버려지지 않고,
     시트가 고쳐져 같은 날 결과가 바뀌면 새 결과가 들어간다
   이미 넣은 기록은 고치지 않는다. modules/contact-import.js가 부른다 */
const RULE_MEMO_TAIL = new RegExp(`(\\s*·\\s*(${TM_RULES.filter(r => typeof r.memo === 'string' && r.memo).map(r => r.memo).join('|')}))+$`);
export function sameAttemptKey(x){
  const note = String(x.note || '').replace(RULE_MEMO_TAIL, '').trim();
  const head = `${x.at}|${x.channel || 'TM'}`;
  return note ? `${head}|${note}` : `${head}||${x.reaction || ''}`;
}
/* 이미 있는 기록(existing)에 없는 것만 — 이번에 넣는 것끼리의 겹침도 뺀다 */
export function freshAttempts(existing, incoming){
  const seen = new Set((existing || []).map(sameAttemptKey));
  return (incoming || []).filter(x => { const k = sameAttemptKey(x); if(seen.has(k)) return false; seen.add(k); return true; });
}
