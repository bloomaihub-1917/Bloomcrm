/* ══════════════════════════════════════════════════════════════
   tm-lines.js — «TM(전화) 기록인가» 판정 하나 (12-14)

   오너 «엑셀 다운로드 현황에는 TM 진행을 완료한 기업만 나오게 해줘. 지금은 너무 길어»
   완료한 기업 = TM 기록이 하나라도 있는 기업. 두 곳이 이 판정 하나를 같이 쓴다.
     · 오늘 TM 결과 내려받기(domain/today-tm.js) — 오늘 TM 기록 줄만
     · 현황표 엑셀(modules/contact-grid.js buildContactWorkbook·exportStaffGrid) — TM 기록 있는 기업만 줄로
   TM 기록 = 채널(기록 칸, 비면 그 차수 채널, 둘 다 비면 TM)이 TM이고, 반응이 메일 발송 결과(보냄·반송·회신)가 아닌 줄.
   DM·문자 기록은 TM이 아니다. 부재중·번호 오류도 전화를 건 것이니 TM 기록이다.
   DOM·state를 읽지 않는다(node --test로 돈다).
══════════════════════════════════════════════════════════════ */

/* 메일 발송 결과 반응 — TM 차수에 잘못 남은 것도 TM으로 치지 않는다(contact-grid.js isMailLine도 이 묶음을 쓴다) */
export const MAIL_REACTIONS = new Set(['sent', 'bounce', 'reply']);

export function isTmLine(a, roundChannel = ''){
  const ch = String(a?.channel || roundChannel || 'TM').trim().toUpperCase();
  return ch === 'TM' && !MAIL_REACTIONS.has(a?.reaction);
}

/* 기록 묶음에 TM 기록이 하나라도 있나 */
export const hasTmRecord = (atts, roundChannel = '') => (atts || []).some(a => isTmLine(a, roundChannel));
