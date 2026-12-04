/* 초안 표시가 남은 메일은 보내지 않는다 — 양식 초안에 사람이 채울 자리를 표시로 남겨 두는데,
   그대로 나가면 받는 사람이 초안 표시를 보게 된다. 컨택 메일·전시 메일 탭·단체 메일·연사 메일·CRM 협의 메일의 «보내기»·«시험 발송» 앞에서 쓴다.
   서버(backend-node/lib/mail/pending-mark.js, routes/mail.js /send)도 같은 글자로 한 번 더 막는다.
   HTML 주석 안에 있어도 받는 사람 원문에 남으니 글자 그대로 찾는다.
   표시 두 가지:
   - «[확인 필요]» — 시험 발송까지 막는다.
   - «[호수]» — 뉴스레터 호수 자리. 실제 발송만 막고 시험 발송(test)은 허용한다(자리표시 채우기 전 모양을 시험으로 볼 수 있게).
   검사는 «실제로 나가는 글»만 — 안 쓰는 언어 칸은 넘긴다(부르는 쪽이 고른다). */
export const PENDING_MARK = '[확인 필요]';
export const EDITION_MARK = '[호수]';

/* parts: [[이름, 글], …] — 남은 곳 이름을 모아 안내 문구를 돌려준다(없으면 '').
   reply: 회신 중이면 받은 메일 인용문 때문에 걸릴 수 있어 그 말을 덧붙인다
   test: 시험 발송이면 «[호수]»는 보지 않는다 */
export function pendingMarkMsg(parts, reply = false, test = false){
  const marks = test ? [PENDING_MARK] : [PENDING_MARK, EDITION_MARK];
  const hit = parts.filter(([, t]) => marks.some(m => String(t || '').includes(m)));
  if(!hit.length) return '';
  const found = marks.filter(m => hit.some(([, t]) => String(t || '').includes(m)));
  const where = [...new Set(hit.map(([n]) => n))];
  return `제목이나 본문에 ${found.join('·')}가 남아 있어요 — 고친 뒤 보내 주세요 (남은 곳: ${where.join(', ')}${reply ? ' · 받은 메일 인용문 포함' : ''})`;
}
