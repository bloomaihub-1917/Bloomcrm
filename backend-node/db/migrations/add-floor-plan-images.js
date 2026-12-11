/* ══════════════════════════════════════════════════════════════
   add-floor-plan-images.js — 배치도 밑그림(도면 이미지) 표 (2026-12-11)

   배치도(floor_plans) 한 장에 밑그림 한 장. 그림 자체(base64)는 여기 두고,
   floor_plans.bg_url에는 그 그림을 가리키는 주소만 적는다:
     /api/floor-plans/<도면 id>/bg?v=<올린 시각 ms>
   floor_plans 줄에 그림을 넣지 않는 까닭 — 배치도는 화면을 열 때 모든 행사 것을 통째로
   받는다(/api/data?sheet=floor_plans). 장당 수백 KB 그림이 섞이면 Vercel 응답 한도(4.5MB)를
   몇 장 만에 넘는다(연사 사진 speaker_photos와 같은 까닭).

   칸
     plan_id       floor_plans.id — 한 도면에 한 장(PRIMARY KEY). 갈아 끼우면 덮는다
     event_id      행사 id(찾기·정리용)
     file          올린 파일 이름(PDF였으면 «이름.pdf → PNG»)
     content_type  image/png · image/jpeg · image/webp
     data          그림 base64 — 도면 테두리(0,0)~(가로,세로 m)에 맞춰 자른 것
     size          바이트 수(서버가 3MB까지만 받는다 — routes/floor-plans.js)
     px_w, px_h    그림 픽셀 크기
     updated_at, author_email

     node db/migrations/add-floor-plan-images.js     (다시 돌려도 안전 — IF NOT EXISTS)
   이 칸을 쓰는 코드(routes/floor-plans.js, 배치도 «밑그림»)보다 먼저 운영에 돌린다(CLAUDE.md).
══════════════════════════════════════════════════════════════ */
require('dotenv').config();

const SQL = `
CREATE TABLE IF NOT EXISTS floor_plan_images (
  plan_id      TEXT PRIMARY KEY,
  event_id     TEXT,
  file         TEXT,
  content_type TEXT,
  data         TEXT,
  size         INTEGER,
  px_w         INTEGER,
  px_h         INTEGER,
  updated_at   TEXT,
  author_email TEXT
);
CREATE INDEX IF NOT EXISTS idx_floor_plan_images_event ON floor_plan_images(event_id);
`;

if (require.main === module) (async () => {
  const pool = require('../pool');
  try {
    await pool.query(SQL);
    const n = (await pool.query(`SELECT count(*)::int n FROM floor_plan_images`)).rows[0].n;
    console.log(`floor_plan_images 표 준비 완료 — 지금 ${n}장`);
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end?.();
  }
})();

module.exports = { SQL };
