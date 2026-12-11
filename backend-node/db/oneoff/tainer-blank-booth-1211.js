/* ══════════════════════════════════════════════════════════════
   tainer-blank-booth-1211.js — EVK (주)테이너의 금액 빈 «1차 추가» 부스 줄 1건 지우기

   조사(2026-12-11, data/booth-dup/report.md): 테이너만 부스 줄이 두 개였다.
     · «독립부스 (3*3) (조기, VAT 포함)» 4,400,000 — 정산이 청구하는 줄(그대로 둔다)
     · «독립부스 (3*3)» 1차 접수 «추가», 금액 빈 줄 — 인보이스에 «0원» 줄로 한 번 더 찍힌다
   오너 승인(12-11): 금액 빈 줄 1건만 지운다. 다른 줄·다른 기업은 건드리지 않는다.

   지울 줄을 고르는 조건(모두 맞아야 함, 정확히 1건이 아니면 멈춤):
     행사 EVK · 기업명 «(주)테이너»(한 곳) · 분류 booth · 취소 안 됨 · 금액 빈 칸 · 접수 회차에 달림 · change_kind «추가» · origin 빈 칸

     node db/oneoff/tainer-blank-booth-1211.js                       시험 — 찾고, 지워 보고, 합계 전후를 찍고 ROLLBACK
     node db/oneoff/tainer-blank-booth-1211.js --apply --expect 1    저장 — 지우기 직전 그 줄을 <DATA>/backup-<시각>.json에
     node db/oneoff/tainer-blank-booth-1211.js --rollback            되돌리기 미리 보기(가장 최근 백업을 다시 넣어 보고 ROLLBACK)
     node db/oneoff/tainer-blank-booth-1211.js --rollback --apply    되돌리기 저장
   백업은 저장소 밖(DATA, 바꾸려면 BOOTH_DUP_DATA=…)에 둔다 — 커밋하지 않는다.
   연락처·개인정보는 읽지도 찍지도 않는다.
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../pool');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const argOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const APPLY = has('--apply');
const ROLLBACK = has('--rollback');
const DATA = process.env.BOOTH_DUP_DATA || 'C:/Users/cdaky/.orca/bots/crm-2/data/booth-dup';
const EVENT = 'EVK';
const COMPANY = '(주)테이너';

const s = (v) => String(v ?? '').trim();
const num = (v) => Number(s(v).replace(/[^0-9.-]/g, '')) || 0;
const fail = (m) => { throw new Error(m); };
const stamp = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1-');

async function findExhibitor(client){
  const r = (await client.query(`SELECT id, company_name FROM exhibitors WHERE event_id = $1 AND company_name = $2`, [EVENT, COMPANY])).rows;
  if (r.length !== 1) fail(`${EVENT} «${COMPANY}»가 ${r.length}곳이에요 — 1곳이어야 해요`);
  return r[0];
}

/* 정산 합계 — 화면(billableItems)과 같은 기준: 취소 안 됨 · 청구 제외 아님. 통화별 */
async function totals(client, exhId){
  const rows = (await client.query(`SELECT category, amount, currency, billable, voided_at FROM exhibitor_items WHERE exhibitor_id = $1`, [exhId])).rows;
  const live = rows.filter((i) => !s(i.voided_at) && s(i.billable) !== 'no');
  const by = {};
  live.forEach((i) => { const c = s(i.currency) || 'KRW'; by[c] = (by[c] || 0) + num(i.amount); });
  return { lines: live.length, boothLines: live.filter((i) => i.category === 'booth').length, sum: by };
}
const fmt = (t) => `청구 줄 ${t.lines}개(부스 ${t.boothLines}) · 합계 ${Object.entries(t.sum).map(([c, v]) => `${c} ${v.toLocaleString()}`).join(' + ') || '0'}`;

async function forward(client){
  const x = await findExhibitor(client);
  const rows = (await client.query(`
    SELECT i.*, a.seq AS app_seq
      FROM exhibitor_items i LEFT JOIN exhibitor_apps a ON a.id = i.app_id
     WHERE i.exhibitor_id = $1 AND i.category = 'booth'
       AND COALESCE(i.voided_at, '') = '' AND COALESCE(TRIM(i.amount), '') = ''
       AND COALESCE(i.app_id, '') <> '' AND COALESCE(i.change_kind, '') = '추가'
       AND COALESCE(i.origin, '') = ''`, [x.id])).rows;
  console.log(`대상: ${COMPANY} 금액 빈 접수 부스 줄 ${rows.length}건`);
  rows.forEach((r) => console.log(`  · ${r.id} «${r.name}» 수량 ${s(r.qty) || '—'} · 금액 «${s(r.amount)}»(빈 칸) · ${s(r.app_seq) || '?'}차 ${s(r.change_kind)}`));
  const expect = argOf('--expect');
  if (rows.length !== 1) fail(`지울 줄이 1건이 아니에요(${rows.length}건) — 멈춥니다`);
  if (APPLY && expect !== '1') fail('저장하려면 --expect 1을 붙이세요');

  const before = await totals(client, x.id);
  console.log(`전: ${fmt(before)}`);
  if (APPLY){
    const { app_seq, ...row } = rows[0];
    const file = path.join(DATA, `backup-${stamp()}.json`);
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ script: 'tainer-blank-booth-1211.js', at: new Date().toISOString(), table: 'exhibitor_items', rows: [row] }, null, 1));
    console.log(`백업: ${file}`);
  }
  const del = await client.query(`DELETE FROM exhibitor_items WHERE id = $1`, [rows[0].id]);
  if (del.rowCount !== 1) fail(`지운 줄이 ${del.rowCount}건 — 되돌립니다`);
  const after = await totals(client, x.id);
  console.log(`후: ${fmt(after)}`);
  const same = JSON.stringify(before.sum) === JSON.stringify(after.sum);
  console.log(same ? '합계 그대로(금액 빈 줄이라 0을 더하고 있었다)' : '⚠ 합계가 달라졌어요');
  if (!same) fail('합계가 바뀌면 안 돼요 — 되돌립니다');
}

async function backward(client){
  const files = fs.existsSync(DATA) ? fs.readdirSync(DATA).filter((f) => /^backup-.*\.json$/.test(f)).sort() : [];
  if (!files.length) fail(`백업이 없어요: ${DATA}`);
  const file = path.join(DATA, files[files.length - 1]);
  const { rows } = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`되돌리기: ${file} (${rows.length}줄)`);
  for (const r of rows){
    const cols = Object.keys(r);
    const q = `INSERT INTO exhibitor_items (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((_, k) => `$${k + 1}`).join(', ')}) ON CONFLICT (id) DO NOTHING`;
    const ins = await client.query(q, cols.map((c) => r[c]));
    console.log(`  · ${r.id} «${r.name}» ${ins.rowCount ? '다시 넣음' : '이미 있음(그대로)'}`);
  }
  const x = await findExhibitor(client);
  console.log(`후: ${fmt(await totals(client, x.id))}`);
}

(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await (ROLLBACK ? backward(client) : forward(client));
    await client.query(APPLY ? 'COMMIT' : 'ROLLBACK');
    console.log(APPLY ? '✅ 저장했어요' : '시험 실행 — 저장 안 함(ROLLBACK). 저장하려면 --apply' + (ROLLBACK ? '' : ' --expect 1'));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ 아무것도 바뀌지 않았어요 —', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
})();
