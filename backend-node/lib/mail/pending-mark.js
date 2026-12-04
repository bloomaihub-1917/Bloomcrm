/* 초안 표시가 남은 메일은 보내지 않는다 — 화면(js/shared/mail/pending-mark.js)이 막고, 서버가 한 번 더 막는다.
   /send가 받는 제목·글(text)·html 어디에든 글자 그대로 있으면 거절(HTML 주석 안도 받는 사람 원문에 남으므로 포함).
   - «[확인 필요]» — 어떤 발송이든 막는다(시험 발송 포함).
   - «[호수]» — 실제 발송만 막는다. 시험 발송은 기록 대상(exhibitor_id·speaker_id·round_member_id·crm_target_id)이 없는 요청이라
     그런 요청에서는 보지 않는다(화면 pendingMarkMsg의 test와 같은 기준). */
const PENDING_MARK = '[확인 필요]';
const EDITION_MARK = '[호수]';
const NAMES = { subject: '제목', text: '본문', html: '본문(HTML)' };

/* { where: 남은 곳 이름들, marks: 발견된 표시들 } — 없으면 where가 [] */
function pendingCheck({ subject, text, html }, { real = true } = {}) {
  const marks = real ? [PENDING_MARK, EDITION_MARK] : [PENDING_MARK];
  const fields = Object.entries({ subject, text, html });
  const hit = fields.filter(([, v]) => marks.some((m) => String(v || '').includes(m)));
  return { where: hit.map(([k]) => NAMES[k]), marks: marks.filter((m) => hit.some(([, v]) => String(v || '').includes(m))) };
}
const pendingMessage = ({ where, marks }) => `제목이나 본문에 ${marks.join('·')}가 남아 있어요 — 고친 뒤 보내 주세요 (남은 곳: ${where.join(', ')})`;
module.exports = { PENDING_MARK, EDITION_MARK, pendingCheck, pendingMessage };
