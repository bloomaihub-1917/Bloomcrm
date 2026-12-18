/* ══════════════════════════════════════════════════════════════
   add-register-link-sheet.js — 등록 링크마다 «접수 때 구글 시트에도 보내기» 설정 (2026-12-18)

     register_links.sheet  JSON { type, tab } — type은 Apps Script(Code.gs) 분기 이름(general·visitor·exhibitor …),
                           tab은 시트 탭 이름(참고). 빈 칸 = 보내지 않음(예전 그대로)

   기존 링크는 빈 칸으로 남는다 — 값을 채우지 않는다. 보낼 링크만 등록 링크 창의 «구글 시트» 고르기
   (PUT /api/register/link/<열쇠>/sheet)로 켠다. 홈페이지가 아직 직접(no-cors) 시트에 보내는 링크를 켜면
   시트에 두 줄씩 쌓이니, 그 링크는 홈페이지 쪽 전송을 뺀 뒤에 켠다.
   웹훅 주소는 환경변수 SHEET_WEBHOOK_URL에만 둔다.
   코드보다 먼저 운영에 돌린다(CLAUDE.md). ADD COLUMN IF NOT EXISTS라 다시 돌려도 안전.

     node db/migrations/add-register-link-sheet.js
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');

(async () => {
  try {
    /* 표는 routes/register.js가 처음 쓸 때 만든다 — 아직 없는 DB에서도 돌도록 같은 모양으로 먼저 만든다 */
    await pool.query(`CREATE TABLE IF NOT EXISTS register_links (
      token TEXT PRIMARY KEY, event_id TEXT, role TEXT, title TEXT, enabled TEXT,
      created_at TEXT, created_by TEXT, submits INTEGER DEFAULT 0, last_at TEXT)`);
    await pool.query(`ALTER TABLE register_links ADD COLUMN IF NOT EXISTS sheet TEXT`);
    const { rows } = await pool.query(`SELECT count(*) n, count(NULLIF(sheet, '')) s FROM register_links`);
    console.log(`칸 준비 완료 — 등록 링크 ${rows[0].n}개, 시트로 보내는 링크 ${rows[0].s}개(나머지는 안 보냄).`);
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end?.();
  }
})();
