/* ══════════════════════════════════════════════════════════════
   resend-sheet.js — 구글 시트 전송에 실패한 등록 링크 접수를 다시 보낸다 (2026-12-18)

   접수 때 시트(Apps Script)가 늦거나 오류를 내면 접수는 되고 활동 기록에 «구글 시트 전송 실패»만 남는다
   (lib/sheet-webhook.js sheetAfterStage). 그 접수를 register_submissions에서 다시 읽어 같은 칸으로 보낸다.

     node scripts/resend-sheet.js                     실패 목록(새것 먼저, 재전송했는지 표시)
     node scripts/resend-sheet.js <접수번호>           시험 — 무엇을 보낼지만(보내지 않음)
     node scripts/resend-sheet.js <접수번호> --apply   실제로 보낸다. 성공하면 활동 기록 «구글 시트 재전송»
       --checked   접수 번호 칸이 없는 탭(바이어·참가업체 등)은 시트에 그 신청이 이미 있는지 못 보니,
                   시트를 직접 보고 없다는 걸 확인했을 때만 붙인다(«일반참관»은 Code.gs가 Q열로 중복을 건너뜀)
       --force     이미 재전송한 접수를 또 보낼 때

   이름·메일·전화 같은 신청 내용과 웹훅 주소는 찍지 않는다 — 접수 번호·링크 제목·type·탭·보낼 칸 이름만.
   backend-node에서 돌린다(.env의 DATABASE_URL, --apply 때 SHEET_WEBHOOK_URL)
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../db/pool');
const { listSheetFailures, resendSubmission } = require('../lib/sheet-webhook');

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const subId = args.find((a) => !a.startsWith('--'));

(async () => {
  if (!subId) {
    const rows = await listSheetFailures(pool);
    if (!rows.length) { console.log('시트 전송 실패 기록 없음'); return; }
    console.log(`시트 전송 실패 ${rows.length}건 (재전송 안 한 것 ${rows.filter((r) => !r.resent).length}건)`);
    for (const r of rows) {
      console.log(`${r.resent ? '  [재전송함]' : '  [남음]    '} ${r.ts}  ${r.submissionId || '(번호 없음)'}  ${r.type} → «${r.tab}»  ${r.error}  — ${r.title}`);
    }
    console.log('\n한 건 보기: node scripts/resend-sheet.js <접수번호>   보내기: … --apply');
    return;
  }
  const r = await resendSubmission(pool, subId, { apply: flag('--apply'), checked: flag('--checked'), force: flag('--force') });
  if (r.submissionId) {
    console.log(`접수 ${r.submissionId} · 접수 시각 ${r.createdAt || '?'} · 상태 ${r.status || '신청 대기'} · 링크 «${r.title}» · ${r.type} → «${r.tab}» 탭`);
    console.log(`  보낼 칸: ${r.fields.join(', ')}`);
    console.log(`  중복 막기: ${r.canDedup ? 'Code.gs가 접수 번호 칸으로 건너뜀' : '못 함(이 탭엔 접수 번호 칸 없음) — 시트를 먼저 보고 --checked'}`);
    if (r.resentBefore) console.log('  이미 재전송한 기록이 있음');
  }
  if (!r.ok) { console.log(`안 보냄: ${r.error}`); process.exitCode = 1; return; }
  if (r.dryRun) { console.log('\n시험 실행 — 보내지 않았어요. 실제로 보내려면 --apply'); return; }
  console.log(r.duplicate ? '시트에 이미 있어 줄을 더하지 않았어요(성공으로 기록)' : '재전송 성공 — 활동 기록 «구글 시트 재전송»');
})().catch((e) => { console.error('오류:', e.message); process.exitCode = 1; })
  .finally(() => pool.end().catch(() => {}));
