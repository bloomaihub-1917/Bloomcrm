/* 컨택 차수 분류에 기업DB 섹터를 맞춘다 (B안 정리 — 2026-12-03 오너 결정 «차수 분류가 더 맞다»)

   하는 일
   1) «[바이어] - X» 차수의 sector 칸이 비어 있으면 X의 섹터 정본 이름을 넣는다(8개).
      이름 표기가 정본과 다르면(협단체 ↔ 협∙단체) 차수 이름도 정본 표기로 바꾼다.
   2) 분류 차수(sector 칸 또는 «[바이어] - X») 명단에 있는데 기업DB 섹터에 그 분류가 없는 기업(불일치)을
      차수 기준으로 고친다:
        - 그 기업이 같은 행사에서 들어 있는 분류 차수들의 분류를 더하고
        - 같은 행사에 차수가 있는 다른 분류 섹터(그 기업이 그 차수에 없는 것)는 뺀다
        - 차수가 없는 섹터(바이오·건축·공통 …)는 그대로 둔다
      소속 연락처 beat도 같이 맞춘다(기업DB 섹터 저장과 같은 규칙).
   - 목록형 차수(코엑스·킨텍스 등록업체·전시 주최자·자문위원·[바이어] - 컨택)는 분류가 없어 보지 않는다.
   - 우리 회사(스튜디오블룸, 직접 넣은 시험 줄)는 건너뛴다 — --include-self로 넣는다.
   - 스키마 변경 없음. 연락처를 새로 넣지 않는다(id·upsert 없음).

   돌리기 (backend-node에서)
     node db/oneoff/align-org-sectors-to-rounds.js            시험 실행 — READ ONLY 트랜잭션, 바뀔 것만 찍는다
       --csv <경로>                                            지워지는 섹터 목록(기업 id·전→후)을 CSV로도 남긴다(저장소 밖에 두고 커밋 안 함)
     node db/oneoff/align-org-sectors-to-rounds.js --apply    저장 — 바꾸기 전 값을 db/backups/에 JSON으로 남긴다(커밋 안 함)
     node db/oneoff/align-org-sectors-to-rounds.js --rollback db/backups/<파일>.json
                                                              되돌리기 — 그 뒤 남이 고친 줄은 건드리지 않고 알려 준다
   차수 분류 규칙은 lib/round-category.js(화면 짝: js/domain/rounds.js)와 같다. */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../pool');
const { sectorKey, splitSectors, isBuyerRound, roundCategory, BUYER_RE } = require('../../lib/round-category');

const APPLY = process.argv.includes('--apply');
const CI = process.argv.indexOf('--csv');
const CSV = CI >= 0 ? process.argv[CI + 1] : null;
const RB = process.argv.indexOf('--rollback');
const ROLLBACK = RB >= 0 ? process.argv[RB + 1] : null;
const SELF = new Set(process.argv.includes('--include-self') ? [] : ['O-1794189941214_14']);   // 스튜디오블룸
const BACKUP_DIR = path.join(__dirname, '..', 'backups');

async function plan(client) {
  const names = (await client.query('SELECT name FROM sectors')).rows.map((x) => x.name);
  const rounds = (await client.query('SELECT id, event_id, name, sector, status FROM contact_rounds')).rows;

  /* 1) [바이어] 차수 sector 칸 */
  const roundFix = [];
  for (const r of rounds) {
    if (!isBuyerRound(r) || String(r.sector || '').trim()) continue;
    const cat = roundCategory(r, names);
    if (!cat) continue;
    const x = BUYER_RE.exec(r.name)[1];
    const name = x === cat ? r.name : r.name.replace(x, cat);
    roundFix.push({ id: r.id, event_id: r.event_id, before: { sector: r.sector || '', name: r.name }, after: { sector: cat, name } });
    r.sector = cat;   // 아래 불일치 계산은 채운 뒤 기준
  }

  /* 2) 불일치 기업 — 행사마다 */
  /* 종료한 차수 명단은 기준에서 뺀다 — 끝난 차수에 남은 옛 분류로 지금 섹터를 고치지 않게 */
  const closed = (r) => ['끝남', 'closed'].includes(String(r.status || ''));
  const catOf = new Map(rounds.map((r) => [r.id, closed(r) ? null : roundCategory(r, names)]));
  const evCats = new Map();   // event → 차수가 있는 분류 키 Set
  rounds.forEach((r) => { const c = catOf.get(r.id); if (!c) return; if (!evCats.has(r.event_id)) evCats.set(r.event_id, new Set()); evCats.get(r.event_id).add(sectorKey(c)); });
  const members = (await client.query(
    `SELECT m.id, m.round_id, m.org_id, r.event_id FROM round_members m JOIN contact_rounds r ON r.id = m.round_id
      WHERE r.id = ANY($1::text[])`, [rounds.filter((r) => catOf.get(r.id)).map((r) => r.id)])).rows;
  const orgIds = [...new Set(members.map((m) => m.org_id))];
  const orgs = new Map((await client.query('SELECT id, name_ko, name_en, sectors FROM orgs WHERE id = ANY($1::text[])', [orgIds]))
    .rows.map((o) => [o.id, o]));
  const byEvOrg = new Map();
  members.forEach((m) => {
    const k = m.event_id + '|' + m.org_id;
    if (!byEvOrg.has(k)) byEvOrg.set(k, { event_id: m.event_id, org_id: m.org_id, cats: [], rounds: [] });
    const g = byEvOrg.get(k); const c = catOf.get(m.round_id);
    if (!g.cats.some((x) => sectorKey(x) === sectorKey(c))) g.cats.push(c);
    g.rounds.push(rounds.find((r) => r.id === m.round_id).name);
  });
  const orgFix = new Map();   // org → { before, after, why[] }
  const skipped = [];
  for (const g of byEvOrg.values()) {
    const o = orgs.get(g.org_id);
    if (!o) continue;   // 기업DB에 없는 줄(이름만) — 고칠 섹터가 없다
    const base = orgFix.has(o.id) ? splitSectors(orgFix.get(o.id).after) : splitSectors(o.sectors);
    const have = new Set(base.map(sectorKey));
    const missing = g.cats.filter((c) => !have.has(sectorKey(c)));
    if (!missing.length) continue;
    if (SELF.has(o.id)) { skipped.push({ org: o.name_ko || o.name_en, rounds: g.rounds, why: '우리 회사 — --include-self로 넣음' }); continue; }
    const want = new Set(g.cats.map(sectorKey));
    const ev = evCats.get(g.event_id);
    const kept = base.filter((s) => !ev.has(sectorKey(s)) || want.has(sectorKey(s)));
    const removed = base.filter((s) => !kept.includes(s));
    const next = [...kept, ...missing];
    const before = orgFix.has(o.id) ? orgFix.get(o.id).before : (o.sectors || '');
    orgFix.set(o.id, { id: o.id, name: o.name_ko || o.name_en || '', before, after: next.join('|'),
      rounds: g.rounds, added: missing, removed });
  }
  return { roundFix, orgFix: [...orgFix.values()], skipped };
}

function print({ roundFix, orgFix, skipped }) {
  console.log(`\n[1] [바이어] 차수 sector 칸 채우기 ${roundFix.length}개`);
  roundFix.forEach((r) => console.log(`  ${r.before.name} → sector «${r.after.sector}»${r.after.name !== r.before.name ? ` · 이름 «${r.after.name}»` : ''}`));
  const dup = new Map();
  roundFix.forEach((r) => dup.set(r.event_id + '|' + sectorKey(r.after.sector), r));
  console.log(`\n[2] 기업DB 섹터를 차수 분류에 맞출 기업 ${orgFix.length}곳`);
  orgFix.forEach((o) => console.log(`  ${o.name} (${o.id}) — 차수 ${o.rounds.join(' / ')}\n      «${o.before || '없음'}» → «${o.after}»`
    + `  (+${o.added.join(',')}${o.removed.length ? ` −${o.removed.join(',')}` : ''})`));
  const gone = orgFix.filter((o) => o.removed.length);
  console.log(`\n[2-1] 지워지는 섹터 ${gone.length}곳 (기업 id · 기업명 · 지워지는 섹터 · 전 → 후)`);
  gone.forEach((o) => console.log(`  ${o.id} · ${o.name} · −${o.removed.join(', ')} · «${o.before || '없음'}» → «${o.after}»`));
  if (skipped.length) {
    console.log(`\n건너뜀 ${skipped.length}`);
    skipped.forEach((s) => console.log(`  ${s.org} — ${s.rounds.join(' / ')} · ${s.why}`));
  }
}

async function run() {
  const client = await pool.connect();
  try {
    /* 시험 실행은 READ ONLY — 무엇을 하든 DB에 쓰지 못한다 */
    await client.query(APPLY ? 'BEGIN' : 'BEGIN TRANSACTION READ ONLY');
    const p = await plan(client);
    print(p);
    if (CSV) {
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [['org_id', '기업명', '지워지는 섹터', '더하는 섹터', '전', '후', '차수'].map(q).join(',')]
        .concat(p.orgFix.filter((o) => o.removed.length).map((o) =>
          [o.id, o.name, o.removed.join('|'), o.added.join('|'), o.before, o.after, o.rounds.join(' / ')].map(q).join(',')));
      fs.writeFileSync(CSV, '﻿' + lines.join('\r\n') + '\r\n');   // 엑셀에서 한글이 안 깨지게 BOM
      console.log(`CSV: ${CSV}`);
    }
    const n = { rounds: p.roundFix.length, orgs: p.orgFix.length };
    if (!APPLY) {
      await client.query('ROLLBACK');
      console.log(`\n시험 실행 — 저장 안 함. 바뀔 차수 ${n.rounds}개 · 기업 ${n.orgs}곳. 저장하려면 --apply`);
      return;
    }
    const contactsBefore = p.orgFix.length ? (await client.query(
      'SELECT id, org_id, beat FROM contacts WHERE org_id = ANY($1::text[])', [p.orgFix.map((o) => o.id)])).rows : [];
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const file = path.join(BACKUP_DIR, `align-org-sectors-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...p, contactsBefore }, null, 1));
    const now = new Date().toISOString();
    for (const r of p.roundFix) {
      await client.query('UPDATE contact_rounds SET sector = $2, name = $3 WHERE id = $1', [r.id, r.after.sector, r.after.name]);
    }
    let beat = 0;
    for (const o of p.orgFix) {
      await client.query('UPDATE orgs SET sectors = $2, updated_at = $3 WHERE id = $1', [o.id, o.after, now]);
      beat += (await client.query(`UPDATE contacts SET beat = $2 WHERE org_id = $1 AND coalesce(beat,'') <> $2`, [o.id, o.after])).rowCount;
    }
    await client.query('COMMIT');
    console.log(`\n✅ 저장했어요 — 차수 ${n.rounds}개 · 기업 ${n.orgs}곳 · 연락처 beat ${beat}명\n백업: ${file}\n되돌리기: node db/oneoff/align-org-sectors-to-rounds.js --rollback "${file}"`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ 아무것도 바뀌지 않았어요 —', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

/* 되돌리기 — 지금 값이 이 스크립트가 넣은 값과 같을 때만 되돌린다(그 사이 남이 고친 줄은 그대로 두고 알려 준다) */
async function rollback(file) {
  const b = JSON.parse(fs.readFileSync(file, 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const left = [];
    for (const r of b.roundFix) {
      const cur = (await client.query('SELECT sector, name FROM contact_rounds WHERE id = $1', [r.id])).rows[0];
      if (!cur || (cur.sector || '') !== r.after.sector || cur.name !== r.after.name) { left.push(`차수 ${r.after.name}`); continue; }
      await client.query('UPDATE contact_rounds SET sector = $2, name = $3 WHERE id = $1', [r.id, r.before.sector || null, r.before.name]);
    }
    for (const o of b.orgFix) {
      const cur = (await client.query('SELECT sectors FROM orgs WHERE id = $1', [o.id])).rows[0];
      if (!cur || (cur.sectors || '') !== o.after) { left.push(`기업 ${o.name}`); continue; }
      await client.query('UPDATE orgs SET sectors = $2, updated_at = $3 WHERE id = $1', [o.id, o.before, new Date().toISOString()]);
      for (const c of b.contactsBefore.filter((x) => x.org_id === o.id)) {
        await client.query('UPDATE contacts SET beat = $2 WHERE id = $1 AND coalesce(beat,\'\') = $3', [c.id, c.beat, o.after]);
      }
    }
    await client.query('COMMIT');
    console.log(`✅ 되돌렸어요 — 차수 ${b.roundFix.length - left.filter((x) => x.startsWith('차수')).length}개 · 기업 ${b.orgFix.length - left.filter((x) => x.startsWith('기업')).length}곳`);
    if (left.length) console.log(`그 뒤 값이 바뀌어 그대로 둔 것 ${left.length}: ${left.join(' · ')}`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ 아무것도 바뀌지 않았어요 —', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

if (ROLLBACK) rollback(ROLLBACK); else run();
