/* 끝난 컨택 줄에는 메일을 보내지 않는다 — 화면(js/modules/contact-mail.js)이 막고, 서버가 한 번 더 막는다.
   «끝난 줄» = 화면 memberState()==='done'과 같은 뜻: 끝냄(closed_at)·목표 달성(goal_at),
   또는 차수 목표가 «전시 참가»(goal_exh='yes')인데 그 행사에 이미 참가 신청한(취소 아닌) 기업.
   (화면은 이름 키로도 같은 기업을 찾지만 서버는 org_id만 본다 — 서버는 최소선) */
const CLOSED_MSG = '끝난 곳이라 보낼 수 없어요 — 목표를 달성했거나 끝낸 곳은 차수 명단에서 다시 열어야 해요';

async function closedMember(pool, memberId) {
  const row = (await pool.query(
    `SELECT m.closed_at, m.goal_at, m.org_id, r.event_id, r.goal_exh
       FROM round_members m JOIN contact_rounds r ON r.id = m.round_id WHERE m.id = $1`, [memberId])).rows[0];
  if (!row) return false;
  if (row.closed_at || row.goal_at) return true;
  if (row.goal_exh === 'yes' && row.event_id && row.org_id) {
    const x = (await pool.query(
      `SELECT 1 FROM exhibitors WHERE event_id = $1 AND org_id = $2 AND COALESCE(status, '') <> '취소' LIMIT 1`,
      [row.event_id, row.org_id])).rows[0];
    return !!x;
  }
  return false;
}
module.exports = { closedMember, CLOSED_MSG };
