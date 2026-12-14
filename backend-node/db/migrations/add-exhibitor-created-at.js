/* ══════════════════════════════════════════════════════════════
   add-exhibitor-created-at.js — 전시 참가기업 진행 줄에 «만든 시각» 칸을 붙인다

   전시 진행관리 «필터 ▾»의 «오늘 추가»(12-14 오너 «오늘 추가 반영된 기업들만»)가
   이 칸의 서울 날짜로 거른다. 전에는 만든 날짜를 담는 칸이 없었다(updated_at은 저장마다 바뀐다).

     created_at   줄을 만든 시각, ISO(UTC) 글자 «2026-12-14T07:00:00.000Z» — new Date().toISOString()과 같은 꼴.
                  서버가 새 id를 만들 때만 찍는다(routes/data.js). 이미 있는 줄을 고쳐도 바뀌지 않는다.

   이미 있는 줄: 서버가 만든 id는 «X-<ms 13자리>_<순번>»이라 그 ms로 채운다.
   id 모양이 다른 줄(«X-2025KIC-01» 같은 일회성 가져오기)은 언제 만들었는지 몰라 비워 둔다 —
   날짜를 지어내지 않는다. 빈 칸 = «오늘 추가»에 안 잡힘. 다른 칸 값은 건드리지 않는다.
   이미 채운 줄은 다시 쓰지 않으니 몇 번 돌려도 같다(코드 배포 사이에 생긴 줄을 채우려고 한 번 더 돌린다).

   코드 배포 전에 먼저 돌린다(CLAUDE.md «칸을 추가하는 마이그레이션은 코드보다 먼저»).
     node db/migrations/add-exhibitor-created-at.js          (시험 — 바꾸지 않고 건수만)
     node db/migrations/add-exhibitor-created-at.js --apply

   되돌리기: ALTER TABLE exhibitors DROP COLUMN IF EXISTS created_at
     (코드를 되돌릴 때는 칸을 그대로 둔다 — 빈 칸·남은 칸은 해가 없다)
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');
const APPLY = process.argv.includes('--apply');

const ID_MS = /^X-(\d{13})_/;

(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS created_at TEXT`);
    const { rows } = await client.query(`SELECT id, created_at FROM exhibitors`);
    const ids = [], ats = [];
    rows.forEach((r) => {
      if (String(r.created_at || '') !== '') return;
      const m = ID_MS.exec(r.id);
      if (!m) return;
      ids.push(r.id); ats.push(new Date(Number(m[1])).toISOString());
    });
    const u = ids.length ? await client.query(`
      UPDATE exhibitors x SET created_at = v.at
        FROM unnest($1::text[], $2::text[]) AS v(id, at)
       WHERE x.id = v.id AND COALESCE(x.created_at, '') = ''`, [ids, ats]) : { rowCount: 0 };
    const c = (await client.query(`
      SELECT count(*)::int total, count(*) FILTER (WHERE COALESCE(created_at, '') <> '')::int filled
        FROM exhibitors`)).rows[0];
    console.log(`exhibitors ${c.total}줄 · 이번에 채움 ${u.rowCount} · 채워짐 ${c.filled} · 빈 칸 ${c.total - c.filled}(id 모양이 달라 모름)`);
    if (!APPLY) { await client.query('ROLLBACK'); console.log('\n시험 실행 — --apply로 저장합니다.'); return; }
    await client.query('COMMIT');
    const col = (await pool.query(`SELECT count(*)::int n FROM information_schema.columns
      WHERE table_name = 'exhibitors' AND column_name = 'created_at'`)).rows[0].n;
    console.log(col ? '저장했어요 — created_at 칸 확인.' : '저장했는데 칸이 안 보여요 — 확인 필요');
    if (!col) process.exitCode = 1;
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); console.error('실패:', e.message); process.exitCode = 1; }
  finally { client.release(); await pool.end(); }
})();
