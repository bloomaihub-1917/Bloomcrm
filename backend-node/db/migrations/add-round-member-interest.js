/* 컨택 명단 한 줄에 관심도(상·중·하)를 직접 둔다 — 현황표 파트별에서 드롭다운으로 고친다.
   비어 있으면 기록의 마지막 관심 반응으로 보인다(관심 상·중·하). */
require('dotenv').config();
const { Pool } = require('@neondatabase/serverless');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

(async () => {
  await pool.query(`ALTER TABLE round_members ADD COLUMN IF NOT EXISTS interest TEXT`);
  console.log('✓ round_members.interest — 관심도 상·중·하');
  await pool.end();
})();
