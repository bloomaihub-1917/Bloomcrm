/* ══════════════════════════════════════════════════════════════
   booth-billed-qty-1203.js — 청구 부스 수 칸 입력: (주)테이너·(주)우인 두 기업만

   실제 참가 부스 수와 청구 부스 수가 다른 두 기업의 «청구 부스 수»·«차이 사유»를 넣는다.
   exhibitors 두 행의 billed_booth_qty·booth_qty_note 두 칸만 바꾼다 — 부스 줄(금액)은
   이미 청구분이라 건드리지 않는다. 시작 전에 값이 예상과 다르면(이미 채워졌거나 실제 수·줄 금액이
   다르면) 아무것도 쓰지 않고 멈춘다.

     node db/oneoff/booth-billed-qty-1203.js           # 시험 실행(저장 안 함, 되돌림)
     node db/oneoff/booth-billed-qty-1203.js --apply   # 저장(이전 값을 백업 JSON으로 남김)
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../pool');

const APPLY = process.argv.includes('--apply');

const TARGETS = [
  { id: 'X-1795744348397_1', name: '(주)테이너', actual: '6', billed: '4', note: '4부스 비용만 청구', amount: 4000000 },
  { id: 'X-1796185723412_1', name: '(주)우인',   actual: '4', billed: '3', note: '실제 4부스 참가, 3부스 비용만 청구', amount: 3000000 },
];

(async () => {
  const client = await pool.connect();
  const backup = [];
  try {
    await client.query('BEGIN');
    for (const t of TARGETS) {
      const x = (await client.query(
        'SELECT id, company_name, booth_qty, billed_booth_qty, booth_qty_note FROM exhibitors WHERE id = $1', [t.id])).rows[0];
      if (!x) throw new Error(`${t.name}(${t.id}) 행이 없습니다.`);
      const items = (await client.query(
        "SELECT id, qty, unit_price, amount, origin, billable FROM exhibitor_items WHERE exhibitor_id = $1 AND category = 'booth' ORDER BY id", [t.id])).rows;
      const sum = items.filter((i) => i.billable !== 'no').reduce((a, i) => a + (Number(i.amount) || 0), 0);
      console.log(`\n▶ ${x.company_name} (${x.id})`);
      console.log(`  지금: booth_qty=${JSON.stringify(x.booth_qty)} billed_booth_qty=${JSON.stringify(x.billed_booth_qty)} booth_qty_note=${JSON.stringify(x.booth_qty_note)}`);
      items.forEach((i) => console.log(`  부스 줄 ${i.id}: ${i.qty} × ${i.unit_price} = ${i.amount} (origin=${i.origin || '-'}, billable=${i.billable || '-'})`));
      console.log(`  부스 줄 금액 합 ${sum} (기대 ${t.amount})`);
      console.log(`  → billed_booth_qty=${JSON.stringify(t.billed)}, booth_qty_note=${JSON.stringify(t.note)}`);

      if (String(x.booth_qty || '').trim() !== t.actual) throw new Error(`${t.name}: 실제 부스 수가 ${t.actual}이 아닙니다(${x.booth_qty}). 멈춥니다.`);
      if (String(x.billed_booth_qty || '').trim() !== '' || String(x.booth_qty_note || '').trim() !== '') throw new Error(`${t.name}: 새 칸에 이미 값이 있습니다. 멈춥니다.`);
      if (sum !== t.amount) throw new Error(`${t.name}: 부스 줄 금액 합이 ${t.amount}이 아닙니다(${sum}). 멈춥니다.`);

      backup.push({ id: x.id, before: { billed_booth_qty: x.billed_booth_qty, booth_qty_note: x.booth_qty_note } });
      const r = await client.query(
        'UPDATE exhibitors SET billed_booth_qty = $2, booth_qty_note = $3 WHERE id = $1', [t.id, t.billed, t.note]);
      if (r.rowCount !== 1) throw new Error(`${t.name}: 갱신 행이 ${r.rowCount}개입니다. 멈춥니다.`);
    }

    if (APPLY) {
      const file = path.join(__dirname, `booth-billed-qty-1203-backup-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup, null, 2));
      await client.query('COMMIT');
      console.log(`\n저장했습니다. 이전 값 백업: ${file}`);
    } else {
      await client.query('ROLLBACK');
      console.log('\n시험 실행입니다 — 저장하지 않았습니다(되돌림). 저장하려면 --apply');
    }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('\n실패(되돌림):', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end?.();
  }
})();
