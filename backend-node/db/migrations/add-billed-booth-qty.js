/* ══════════════════════════════════════════════════════════════
   add-billed-booth-qty.js — 전시 참가기업의 «청구 부스 수»와 차이 사유

   실제 참가 부스 수(booth_qty)와 청구하는 부스 수가 다른 기업이 있다
   (예: 6부스 참가, 4부스 비용만 청구). 청구 부스 수를 기업 단위 한 곳에 둔다.

     billed_booth_qty  청구 부스 수. 빈 칸 = 실제 수와 같음(또는 정산 줄 금액에서 읽음)
     booth_qty_note    실제와 청구가 다른 사유(협력·후원·특별 조건 등)

   기존 기업은 두 칸 모두 빈 칸으로 남는다 — 값을 채우지 않는다.

     node db/migrations/add-billed-booth-qty.js
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');

(async () => {
  try {
    await pool.query(`ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS billed_booth_qty TEXT`);
    await pool.query(`ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS booth_qty_note TEXT`);
    console.log('칸 준비 완료 — 기존 기업은 빈 칸(실제 수와 같음)으로 남습니다.');
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end?.();
  }
})();
