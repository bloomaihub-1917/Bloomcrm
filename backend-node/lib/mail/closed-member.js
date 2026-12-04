/* 끝난 컨택 줄에는 메일을 보내지 않는다 — 화면(js/modules/contact-mail.js)이 막고, 서버가 한 번 더 막는다.
   막는 줄: 끝냄(closed_at) · 목표 달성(goal_at) 두 가지뿐. 화면 isDone()과 같은 기준이다.
   전시 참가 신청으로 «끝남»이 된 기업(차수 목표 goal_exh)은 막지 않는다 — 신청서·인보이스를 보내야 하는 기업이다 */
const MSG = {
  closed: '끝낸 곳이라 보낼 수 없어요 — 차수 명단에서 «다시 열기»로 풀 수 있어요',
  goal: '목표를 달성한 곳이라 보낼 수 없어요',
};

/* 막아야 하면 'closed'|'goal', 아니면 ''(줄이 없어도 '') */
async function closedReason(pool, memberId) {
  const row = (await pool.query('SELECT closed_at, goal_at FROM round_members WHERE id = $1', [memberId])).rows[0];
  if (!row) return '';
  if (row.closed_at) return 'closed';
  if (row.goal_at) return 'goal';
  return '';
}
module.exports = { closedReason, MSG };
