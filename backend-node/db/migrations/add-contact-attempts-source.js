/* ══════════════════════════════════════════════════════════════
   add-contact-attempts-source.js — 컨택 기록에 «출처» 칸을 붙인다 (2026-12-14 오너 승인)

     source  어디서 들어온 기록인가 — 비면 화면에서 남긴 기록, «xlsx:2026-12-15 18:30»은 TM 작업 엑셀 올리기 묶음
             (js/features/contact/tm-sheet-io.js — 묶음 되돌리기가 이 값으로 고른다)
   기존 기록 값은 바꾸지 않는다(빈 칸 그대로).

   순서(CLAUDE.md): 운영에 이 파일을 먼저 --apply → 칸이 생겼는지 확인 → 그다음 코드 배포.
   백업: 돌리기 전 건수를 찍는다(칸만 더하므로 줄은 바뀌지 않는다 — 전후 건수가 같아야 한다).
   되돌리기: ALTER TABLE contact_attempts DROP COLUMN IF EXISTS source;  (코드를 되돌릴 때 칸은 그대로 둬도 해가 없다)

     node db/migrations/add-contact-attempts-source.js          (시험 — 바꾸고 되돌림)
     node db/migrations/add-contact-attempts-source.js --apply
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');
const APPLY = process.argv.includes('--apply');

(async () => {
  const client = await pool.connect();
  try {
    const count = async () => +(await client.query('SELECT COUNT(*) AS n FROM contact_attempts')).rows[0].n;
    const has = async () => (await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'contact_attempts' AND column_name = 'source'`)).rowCount > 0;
    const n0 = await count();
    console.log(`contact_attempts ${n0}건 · source 칸 ${await has() ? '이미 있음' : '없음'}`);
    await client.query('BEGIN');
    await client.query('ALTER TABLE contact_attempts ADD COLUMN IF NOT EXISTS source TEXT');
    const n1 = await count();
    console.log(`붙인 뒤 ${n1}건 · source 칸 ${await has() ? '있음' : '없음'}${n1 === n0 ? '' : ' — 건수가 달라짐!'}`);
    if (!APPLY) { await client.query('ROLLBACK'); console.log('\n시험 실행 — --apply로 바꿉니다.'); return; }
    await client.query('COMMIT');
    console.log('바꿨어요.');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); console.error(e); process.exitCode = 1; }
  finally { client.release(); await pool.end(); }
})();
