/* ══════════════════════════════════════════════════════════════
   tm-lines.js — «TM(전화) 기록인가» 판정의 예전 이름 (12-14)
   판정은 domain/contact-stats.js 한 곳에만 있다(isTmAtt = isTmLine, isDmAtt = isMailLine, MAIL_REACTIONS, hasTmRecord).
   이 파일은 이미 쓰는 곳(«오늘 TM 결과»·현황 엑셀)의 import 길을 두려고 그대로 넘겨 주기만 한다 — 여기서 판정을 새로 쓰지 않는다.
══════════════════════════════════════════════════════════════ */
export { MAIL_REACTIONS, isTmLine, hasTmRecord } from './contact-stats.js';
