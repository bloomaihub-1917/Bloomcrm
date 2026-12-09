/* ══════════════════════════════════════════════════════════════
   add-register-link-fields.js — 등록 링크마다 «받을 항목» 목록

     register_links.fields  받을 항목 JSON 배열 [{ k, ko, en, type, need, hidden, opts, base }]
                            빈 칸 = 예전 그대로(기본 5칸 + 바이어·참가자 칸, routes/register.js FIELDS)

   기존 링크는 빈 칸으로 남는다 — 값을 채우지 않는다. 등록 링크 창의 «받을 항목»에서 저장한 링크만 채워진다.
   코드보다 먼저 운영에 돌린다(CLAUDE.md). ADD COLUMN IF NOT EXISTS라 다시 돌려도 안전.

     node db/migrations/add-register-link-fields.js
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');

(async () => {
  try {
    /* 표는 routes/register.js가 처음 쓸 때 만든다 — 아직 없는 DB에서도 돌도록 같은 모양으로 먼저 만든다 */
    await pool.query(`CREATE TABLE IF NOT EXISTS register_links (
      token TEXT PRIMARY KEY, event_id TEXT, role TEXT, title TEXT, enabled TEXT,
      created_at TEXT, created_by TEXT, submits INTEGER DEFAULT 0, last_at TEXT)`);
    await pool.query(`ALTER TABLE register_links ADD COLUMN IF NOT EXISTS fields TEXT`);
    const { rows } = await pool.query(`SELECT count(*) n, count(fields) f FROM register_links`);
    console.log(`칸 준비 완료 — 등록 링크 ${rows[0].n}개, 항목 목록이 있는 링크 ${rows[0].f}개(나머지는 기본 칸 그대로).`);
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end?.();
  }
})();
