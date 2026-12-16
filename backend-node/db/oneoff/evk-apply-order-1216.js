/* ══════════════════════════════════════════════════════════════
   evk-apply-order-1216.js — EVK 참가기업 «신청순»을 등록된 순서(created_at)로 1번부터 다시 매긴다 (오너 12-16 B안)

   협력사(scope='book')·취소는 번호를 받지 않는다 — 번호가 있던 곳은 비운다. EVK 말고는 읽지도 고치지도 않는다.

     node db/oneoff/evk-apply-order-1216.js                        시험 — 읽기 전용, 이전 번호 백업 파일과 지문만 만든다
     node db/oneoff/evk-apply-order-1216.js --apply --expect <지문>  저장(오너 승인 뒤). 시험 때와 자료가 달라졌으면 멈춘다
   되돌리기: 백업 JSON의 was 값을 그대로 넣는다. 기업명 등은 출력하지도 백업에 담지도 않는다. 커밋하지 않는다.
══════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { runImport } = require('../contact-upsert');
const { takesOrder } = require('../apply-order');

const EVENT = 'EVK', APPLY = process.argv.includes('--apply');
const EXPECT = process.argv.includes('--expect') ? process.argv[process.argv.indexOf('--expect') + 1] : '';
const no = (v) => String(v ?? '').trim();
const idKey = (id) => (String(id).match(/\d+/g) || []).map((d) => d.padStart(16, '0')).join('_');

runImport({ name: 'EVK 신청순 다시 매기기', source: 'EVK 신청순' }, async ({ client }) => {
  if (!APPLY) await client.query('SET TRANSACTION READ ONLY');   // 시험에서는 쓰기 문이 나가도 DB가 거절한다
  const { rows } = await client.query(
    `SELECT id, status, scope, apply_order, created_at::text AS at FROM exhibitors WHERE event_id = $1${APPLY ? ' FOR UPDATE' : ''}`, [EVENT]);
  const noDate = rows.filter((r) => !no(r.at)).length;
  if (noDate) throw new Error(`등록 시각이 없는 곳 ${noDate}곳 — 순서를 정할 수 없어 멈춥니다`);
  const on = rows.filter(takesOrder).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || idKey(a.id).localeCompare(idKey(b.id)));
  const plan = [...on.map((r, i) => ({ id: r.id, was: no(r.apply_order), now: String(i + 1) })),
    ...rows.filter((r) => !takesOrder(r)).map((r) => ({ id: r.id, was: no(r.apply_order), now: '' }))].sort((a, b) => a.id.localeCompare(b.id));
  const todo = plan.filter((p) => p.was !== p.now);
  const n = (f) => plan.filter(f).length;
  const print = crypto.createHash('sha256').update(plan.map((p) => `${p.id}:${p.was}>${p.now}`).join('\n')).digest('hex').slice(0, 16);

  console.log(`EVK 전체 ${rows.length}곳 = 번호 대상 ${on.length} + 협력사·취소 ${rows.length - on.length}`);
  console.log(`  번호가 바뀌는 곳 ${n((p) => p.was && p.now && p.was !== p.now)} · 새로 받는 곳 ${n((p) => !p.was && p.now)} · 그대로 ${n((p) => p.was && p.was === p.now)} · 비우는 곳 ${n((p) => p.was && !p.now)}`);
  console.log(`  번호 범위 1~${on.length} · 등록 시각이 똑같은 이웃 ${on.filter((r, i) => i && r.at === on[i - 1].at).length}쌍(id 순서로 정함)`);
  console.log(`  지문 ${print}`);
  if (APPLY && EXPECT !== print) throw new Error(`지문이 달라요(준 값 ${EXPECT || '없음'}) — 시험 실행부터 다시 하세요`);

  const dir = path.join(__dirname, '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `evk-apply-order-${new Date().toISOString().replace(/[:.]/g, '-')}${APPLY ? '' : '-dry'}.json`);
  fs.writeFileSync(file, JSON.stringify({ event: EVENT, fingerprint: print, rows: plan }, null, 1));
  console.log(`  이전 번호 백업 ${file}`);
  if (!APPLY) return;

  for (const p of todo) await client.query('UPDATE exhibitors SET apply_order = $1 WHERE id = $2 AND event_id = $3', [p.now, p.id, EVENT]);
  const after = (await client.query('SELECT id, apply_order FROM exhibitors WHERE event_id = $1', [EVENT])).rows;
  const want = new Map(plan.map((p) => [p.id, p.now]));
  if (after.some((r) => no(r.apply_order) !== want.get(r.id))) throw new Error('저장 뒤 번호가 계획과 달라요');
  console.log(`  ${todo.length}곳 고침`);
});
