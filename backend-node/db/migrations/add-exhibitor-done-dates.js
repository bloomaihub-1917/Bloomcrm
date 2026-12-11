/* ══════════════════════════════════════════════════════════════
   add-exhibitor-done-dates.js — 전시 참가기업 «인보이스 발행·세금계산서 발행·입금 확인» 직접 체크 날짜

   진행 탭 체크리스트에서 세 단계를 매뉴얼 발송/회신처럼 ✓+날짜로 직접 체크한다
   (오너 «CRM에서 직접적으로 체크할 수 있었는데», 2026-12-11).
   예전 세금계산서 칸(tax_sent_at 등)은 09-07에 exhibitor_tax_invoices로 옮기며 지워졌으므로
   되살리지 않고 새 이름으로 둔다.

     invoice_done_at  인보이스 발행 직접 체크 날짜
     tax_done_at      세금계산서 발행 직접 체크 날짜
     payment_done_at  입금 확인 직접 체크 날짜

   빈 칸 = 직접 체크 없음. 정산 기록(인보이스·세금계산서·입금 내역)이 있으면 화면은 그 날짜를 먼저 쓴다.
   미수금·재촉 계산은 이 칸을 보지 않는다(기록 기준 그대로).
   기존 기업은 세 칸 모두 빈 칸으로 남는다 — 값을 채우지 않는다.

   코드 배포 전에 먼저 돌린다(CLAUDE.md «칸을 추가하는 마이그레이션은 코드보다 먼저»).
     node db/migrations/add-exhibitor-done-dates.js
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');

(async () => {
  try {
    await pool.query(`ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS invoice_done_at TEXT`);
    await pool.query(`ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS tax_done_at TEXT`);
    await pool.query(`ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS payment_done_at TEXT`);
    const { rows } = await pool.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'exhibitors' AND column_name IN ('invoice_done_at', 'tax_done_at', 'payment_done_at')
        ORDER BY column_name`);
    console.log(`칸 준비 완료 (${rows.map((r) => r.column_name).join(', ')}) — 기존 기업은 빈 칸으로 남습니다.`);
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end?.();
  }
})();
