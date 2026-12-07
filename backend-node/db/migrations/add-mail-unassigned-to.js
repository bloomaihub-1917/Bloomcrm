/* ══════════════════════════════════════════════════════════════
   add-mail-unassigned-to.js — 주인 없는 메일에 «받는 사람·참조» 칸을 붙인다

   직원이 회사 계정(@13100m.net)으로 기업에 메일을 보내며 행사 공식 계정을 참조로 걸면,
   행사 받은메일함에는 «보낸 사람 = 직원»인 메일이 들어온다. 그 메일의 상대는 보낸 사람이
   아니라 받는 사람(To)이다. 그런데 주인 없는 메일(mail_unassigned)에는 보낸 사람만 남아
   누구에게 보낸 메일인지 알 수 없었다(2026-12 EVK 대기 150건 중 99건).

     to_addrs   받는 사람 — JSON [{"name":"…","addr":"…"}]
     cc_addrs   참조 — 같은 모양

   기존 줄은 비워 둔다(메일함 머리를 다시 읽어 채우는 것은 db/oneoff/rematch-staff-mail.js).
   칸을 읽는 코드(sync-inbox·mail.js)보다 먼저 운영에 돌린다. ADD COLUMN IF NOT EXISTS라 다시 돌려도 안전하다.
   되돌릴 때 칸은 그대로 둔다(빈 칸은 해가 없다).

     node db/migrations/add-mail-unassigned-to.js          (시험 — 칸을 만들어 보고 되돌림)
     node db/migrations/add-mail-unassigned-to.js --apply
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');
const APPLY = process.argv.includes('--apply');

(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const c of ['to_addrs', 'cc_addrs']) await client.query(`ALTER TABLE mail_unassigned ADD COLUMN IF NOT EXISTS ${c} TEXT`);
    const cols = (await client.query(`SELECT column_name FROM information_schema.columns
      WHERE table_name = 'mail_unassigned' AND column_name IN ('to_addrs', 'cc_addrs') ORDER BY 1`)).rows.map((r) => r.column_name);
    console.log(`mail_unassigned 칸: ${cols.join(', ')}`);
    if (!APPLY) { await client.query('ROLLBACK'); console.log('\n시험 실행 — --apply로 만듭니다.'); return; }
    await client.query('COMMIT');
    console.log('만들었어요.');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); console.error(e); process.exitCode = 1; }
  finally { client.release(); await pool.end(); }
})();
