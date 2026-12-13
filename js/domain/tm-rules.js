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
   세텍 안 옴 → 섞임(판단 안 됨) → 참가 어려움 → 없는 번호 → 운전·회의 중 → 보류 → 메일 확인·검토 → 신청·등록 했음 → 거절 → 엑셀 «관심 상»
   «없는 번호»는 12-13 오너 답으로 «번호 오류»가 아니라 «부재중 + 메모 번호 확인 필요»다(12-11 일회성 반영 때와 다름).
══════════════════════════════════════════════════════════════ */

/* 거절과 재요청·관람이 같이 나오면 사람이 판단한다 */
const MIXED = /(다시|재)\s*(한\s*번)?\s*(검토|요청|연락)|등록은\s*해|관람/;
/* «참가 안»은 «참가 안내»와 갈라 «참가 안 함·안 해·안 할»만 본다(예전 짐작은 «참가 안내»도 거절로 읽었다) */
export const REFUSE = /거절|불참|불가능|(참여|참가)\s*(불가|x|안\s*(함|해|하|할|한))|(참가|참여)?\s*의사\s*(가\s*)?(없|x)|관심\s*(x|없)|안\s*하겠|원치\s*않/i;
/* «어렵다»는 참가·참여·출전·출품 곁에서만(«지금 통화 어려울 것 같다»는 참가 어려움이 아니다) — 사이에 «은/는 좀» 정도만 */
const HARD = /(참가|참여|출전|출품)[^.,\n]{0,8}?(어렵|어려울|어려워|힘들)/;
const SETEC = /세[텍택]|setec/i;
/* «안 온다·안 가·못 와·안 나간다»(+«오지 않는다») 꼴만 — «않»만 보면 «예산이 확정되지 않았다»까지 걸렸다 */
const NOT_COME = /(?<![가-힣])(안|못)\s*(오|온|올|와|가|간|갈|나가|나간|나갈|나와|나오|나올)|(오|가|나가|나오)지\s*(않|못)/;

/* result '' = 판단 안 됨(결과 비움 + why). memo = 결과와 같이 남길 메모 */
export const TM_RULES = [
  { key: 'setec',   say: '«세텍(행사장)에 안 온다»',               result: 'negative', test: (s) => SETEC.test(s) && NOT_COME.test(s) },
  { key: 'mixed',   say: '거절과 재요청·관람이 섞임',               result: '', why: '판단 안 됨 — 거절과 재요청(또는 관람)이 섞였어요. 직접 골라 주세요',
    test: (s) => (REFUSE.test(s) || HARD.test(s)) && MIXED.test(s) },
  { key: 'hard',    say: '참가 어려움',                            result: 'negative', test: (s) => HARD.test(s) },
  { key: 'nonum',   say: '«없는 번호»',                            result: 'noanswer', memo: '번호 확인 필요',
    test: (s) => /없는\s*번호|결번|유효하지\s*않|잘못된\s*번호|번호\s*(오류|틀림)/.test(s) },
  { key: 'driving', say: '«운전 중»',                              result: 'noanswer', note: '다시 연락', test: (s) => /운전\s*중/.test(s) },
  { key: 'meeting', say: '«회의 중»',                              result: 'noanswer', test: (s) => /회의\s*중/.test(s) },
  { key: 'hold',    say: '보류(거절·의사 없음이 섞이지 않은 것)',     result: 'hold', test: (s) => /보류/.test(s) && !REFUSE.test(s) },
  { key: 'review',  say: '«메일 확인하겠다»·«검토하겠다»',           result: 'hold',
    test: (s) => /메일\s*(을\s*)?(확인|보고|검토)|검토\s*(하겠|해\s*보겠|후|해\s*본다|중)/.test(s) && !REFUSE.test(s) },
  /* applied·high — 오너 표의 «엑셀 관심 상 → 관심 중». 예전 가져오기 짐작이 «관심 상»(positive)으로 읽던 말까지 같이 본다
     (sh-tm-1211.js --rest5가 그 짐작의 관심 상을 관심 중으로 넣은 그대로). «신청·등록 했음»은 거절이 섞여도 먼저(예전 짐작과 같은 순서) */
  { key: 'applied', say: '«신청·등록 했음»·«참가 예정»(엑셀 «관심 상»과 같이 봄)', result: 'hold',
    test: (s) => /신청\s*(했|함|완)|등록\s*(했|함|완)|참여\s*예정|참가\s*예정/.test(s) },
  { key: 'refuse',  say: '거절·참가 의사 없음·불참',                 result: 'negative', test: (s) => REFUSE.test(s) },
  /* «하겠다»는 참가·신청·진행처럼 행사에 대한 말일 때만(«대표님께 확인하겠다»는 관심 중이 아니라 판단 안 됨) */
  { key: 'high',    say: '엑셀 «관심 상»(관심 상·긍정·완료·«참가·신청하겠다»)', result: 'hold',
    test: (s) => /관심\s*상|긍정|완료|(참가|참여|신청|등록|출전|출품|진행)\s*(을\s*|를\s*)?하겠|진행\s*예정/.test(s) },
];
export const NO_RULE_WHY = '판단 안 됨 — 규칙표에 맞는 말이 없어요. 직접 골라 주세요';

/* 말 → { reaction, memo, rule, say, why }. reaction ''이면 판단 안 됨(why에 이유).
   rule ''이면 규칙표에 맞는 줄이 없다(엑셀 가져오기는 이때 예전 짐작을 쓴다) */
export function judgeTm(text){
  const s = String(text || '');
  if(!s.trim()) return { reaction: '', memo: '', rule: '', say: '', why: '' };
  const r = TM_RULES.find(x => x.test(s));
  if(!r) return { reaction: '', memo: '', rule: '', say: '', why: NO_RULE_WHY };
  return { reaction: r.result, memo: r.memo || '', rule: r.key, say: r.say, why: r.result ? '' : r.why };
}

/* AI 프롬프트에 보낼 표 — 정규식은 빼고 «말 → 결과 key(+메모)»만 */
export const tmRulesForAi = () => TM_RULES.map(r => ({ say: r.say, result: r.result, memo: r.memo || '', note: r.note || r.why || '' }));

/* 엑셀 «결과» 칸 머리글 → 결과 key (차수 칸 모양, contact-import.js). 머리글은 띄어쓰기를 지운 글.
   «관심 상» 칸은 오너 규칙대로 관심 중. 나머지는 예전 가져오기 그대로(긍정 → 관심 상, 보류 → 관심 중 …) */
export const EXCEL_RESULT_COLS = [
  ['high',     /관심상/,   'hold'],
  ['mid',      /관심중/,   'hold'],
  ['low',      /관심하/,   'low'],
  ['positive', /긍정/,     'positive'],
  ['hold',     /보류/,     'hold'],
  ['negative', /부정/,     'negative'],
  ['noanswer', /부재|오류/, 'noanswer'],
];
