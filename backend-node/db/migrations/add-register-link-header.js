/* ══════════════════════════════════════════════════════════════
   add-register-link-header.js — 등록 링크마다 신청서 맨 위 헤더 이미지

     register_links.header  헤더 이미지 파일 이름(assets/register-headers/ 안, 예: evk2027-header-v2.jpg)
                            빈 칸 = 예전 그대로(행사명 글자만, HTML 바이트까지 같음)

   기존 링크는 빈 칸으로 남는다 — 값을 채우지 않는다. 헤더를 넣을 링크만
   PUT /api/register/link/<열쇠>/header 로 설정한다(허용 목록의 파일 이름만).
   코드보다 먼저 운영에 돌린다(CLAUDE.md). ADD COLUMN IF NOT EXISTS라 다시 돌려도 안전.

     node db/migrations/add-register-link-header.js
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');

(async () => {
  try {
    /* 표는 routes/register.js가 처음 쓸 때 만든다 — 아직 없는 DB에서도 돌도록 같은 모양으로 먼저 만든다 */
    await pool.query(`CREATE TABLE IF NOT EXISTS register_links (
      token TEXT PRIMARY KEY, event_id TEXT, role TEXT, title TEXT, enabled TEXT,
      created_at TEXT, created_by TEXT, submits INTEGER DEFAULT 0, last_at TEXT)`);
    await pool.query(`ALTER TABLE register_links ADD COLUMN IF NOT EXISTS header TEXT`);
    const { rows } = await pool.query(`SELECT count(*) n, count(NULLIF(header, '')) h FROM register_links`);
    console.log(`칸 준비 완료 — 등록 링크 ${rows[0].n}개, 헤더 이미지가 있는 링크 ${rows[0].h}개(나머지는 헤더 없이 그대로).`);
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end?.();
  }
})();
