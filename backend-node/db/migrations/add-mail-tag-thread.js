/* 메일 기록 줄에 «분류»와 «스레드 링크» 칸을 더한다 (2026-12-23 작성, 12-25 운영에 돌림).

   받은 메일을 «불참·취소·세금계산서·협찬·문의·반송»으로 나눠 두고, 행사 공용 메일함의 그 스레드로
   바로 갈 링크를 붙인다. 메일 1통 = 기록 줄 1개라 값은 그 줄에만 둔다(사본 표 안 만듦).
     mail_tag    분류 하나 — 기존 category(받은 메일·회신·직원 발송·⚠ 확인 등)는 가져오기가 채우고
                 화면 알약으로 쓰는 칸이라 덮지 않고 따로 둔다
     thread_url  스레드 링크(https://mail.google.com/mail/u/0/#all/<스레드ID>)
   칸을 두는 표: 참가사 기록(exhibitor_logs)·연사 기록(speaker_logs)·주인 없는 메일(mail_unassigned).
   화면: js/shared/mail/mail-thread.js가 읽어 분류 알약과 «스레드 열기»로 보인다.

   코드보다 먼저 운영에 돌린다(CLAUDE.md). 운영에는 이미 6칸이 다 있다 — 다시 돌리면 없는 칸만 더하고,
   다 있으면 ALTER를 아예 안 보내 표 잠금도 안 잡는다(값은 어떤 경우에도 안 바꾼다).
   잠금은 lock_timeout 5초 — 걸리면 아무것도 안 바꾸고 멈추니 사람이 적은 때 다시 돌린다.
   backend-node에서: node db/migrations/add-mail-tag-thread.js */
const TABLES = ['exhibitor_logs', 'speaker_logs', 'mail_unassigned'];
const COLS = ['mail_tag', 'thread_url'];
const STATEMENTS = TABLES.flatMap((t) => COLS.map((c) => ({ t, c, sql: `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${c} TEXT` })));
const have = async (pool) => new Set((await pool.query(`SELECT table_name t, column_name c FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = ANY($1) AND column_name = ANY($2)`, [TABLES, COLS])).rows.map((r) => `${r.t}.${r.c}`));

/* 없는 칸만 더한다 — 다 있으면 ALTER를 안 보낸다. 값은 읽지도 쓰지도 않는다 */
async function run(pool) {
  const before = await have(pool);
  const todo = STATEMENTS.filter((x) => !before.has(`${x.t}.${x.c}`));
  if (todo.length) {
    /* 잠금을 5초 넘게 기다리면 멈춘다 — 운영 화면이 쓰는 표를 오래 막지 않는다(12-23 리허설에서 한 번 걸림 — 다시 돌리면 된다) */
    const client = await pool.connect();
    try {
      await client.query(`SET lock_timeout = '5s'`);
      for (const x of todo) await client.query(x.sql);
    } finally { client.release(); }
  }
  const after = await have(pool);
  return { added: todo.map((x) => `${x.t}.${x.c}`), have: after.size, want: STATEMENTS.length };
}
module.exports = { STATEMENTS, run };

if (require.main === module) {
  require('dotenv').config();
  const { Pool } = require('@neondatabase/serverless');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  run(pool).then(async (r) => {
    console.log(`${r.added.length ? `더함 ${r.added.join(', ')}` : '이미 다 있음 — 바꾼 것 없음'} · 지금 ${r.have}/${r.want}칸`);
    if (r.have !== r.want) { console.error('칸이 모자람 — 확인 필요'); process.exitCode = 1; }
    await pool.end();
  }).catch((e) => { console.error('❌', e.message); process.exit(1); });
}
