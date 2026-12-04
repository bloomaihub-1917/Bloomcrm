/* «[확인 필요]»가 남은 메일은 보내지 않는다 — 화면(js/shared/mail/pending-mark.js)이 막고, 서버가 한 번 더 막는다.
   /send가 받는 제목·글(text)·html 어디에든 글자 그대로 있으면 거절(HTML 주석 안도 받는 사람 원문에 남으므로 포함). */
const PENDING_MARK = '[확인 필요]';
const NAMES = { subject: '제목', text: '본문', html: '본문(HTML)' };

/* 남은 곳 이름 목록 — 없으면 [] */
function pendingWhere({ subject, text, html }) {
  return Object.entries({ subject, text, html }).filter(([, v]) => String(v || '').includes(PENDING_MARK)).map(([k]) => NAMES[k]);
}
const pendingMessage = (where) => `제목이나 본문에 ${PENDING_MARK}가 남아 있어요 — 고친 뒤 보내 주세요 (남은 곳: ${where.join(', ')})`;
module.exports = { PENDING_MARK, pendingWhere, pendingMessage };
