/* ══════════════════════════════════════════════════════════════
   showall-newsletter-1207.js — 쇼올엔터테인먼트 홍보메일(2026-12-05) 수신자 → 뉴스레터 발송 명단

   류제원 대표 FW 지시(«뉴스레터 발송 메일 디비에 수신자들 넣어주시고»), 오너 답(12-07): 연락처 태그가 아니라 따로 된 표.
     · 원래 메일 받는 사람 중 우리 직원 주소(@13100m.net)와 스튜디오블룸·블룸 테스트 줄을 빼고
       newsletter_recipients에 한 주소 한 줄로 넣는다(db/migrations/add-newsletter-recipients.js).
     · contacts는 만들지도 고치지도 않는다. Master DB에 이미 있는 사람은 contact_id·이름·소속만 이어 둔다.
       행사 참가자·연사·VIP·전시 참가사로 있는 사람도 그대로(이어 두기만).
     · sales_targets·round_members(EVK 영업 DB·컨택) 0건.
     · 기업명 추정(연락처가 없는 주소): 회사 도메인이면 ⑴ 같은 도메인 기존 연락처의 기업 → ⑵ 기업DB 홈페이지 도메인.
       무료 메일(naver·daum·gmail …)이거나 둘 다 없으면 비운다 — 도메인으로 이름을 지어내지 않는다.
     · --with-showall-org: 쇼올엔터테인먼트를 기업DB에 넣는다(섹터 엔터에이전시(MC/공연)·이벤트 프로그램/체험).
       오너 답을 기다리는 중이라 기본으로는 하지 않는다. 연락처는 이 옵션으로도 만들지 않는다.

   받는 사람 목록은 코드에 적지 않고 자료 폴더에서 읽는다(개인정보를 저장소에 남기지 않는다):
     <DATA>/recipients.txt — 한 줄에 주소 하나. DATA 기본값은 아래, 바꾸려면 SHOWALL_DATA=…
   백업·계획 JSON도 <DATA>에 쓴다(저장소 밖).

     node db/oneoff/showall-newsletter-1207.js                     dry run — SELECT만, 계획을 <DATA>/plan.json에
     node db/oneoff/showall-newsletter-1207.js --rehearse          써 보고 ROLLBACK. 표가 아직 없으면 같은 트랜잭션에서 만들고 넣은 뒤
                                                                   되돌린다(마이그레이션을 실제로 적용하지 않는다). 되돌리기도 한 번 해 본다
     node db/oneoff/showall-newsletter-1207.js --apply --expect 99 저장. 표가 없으면 멈춤(마이그레이션 먼저).
                                                                   경우별 숫자·주소 목록이 plan.json과 하나라도 다르거나 넣을 줄 ≠ N이면 멈춤.
                                                                   저장 직전 <DATA>/backup-*.json
     node db/oneoff/showall-newsletter-1207.js --rollback          되돌리기 미리 보기(ROLLBACK) — 가장 최근 백업
     node db/oneoff/showall-newsletter-1207.js --rollback --apply  되돌리기 저장
     (어느 것이든 --with-showall-org를 붙이면 쇼올 기업까지. dry run과 apply에 같은 옵션을 줘야 숫자가 맞는다)
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../pool');
const { SQL: CREATE_SQL } = require('../migrations/add-newsletter-recipients');
const { orgResolver } = require('../orgs');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const argOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const MODE = has('--rollback') ? 'rollback' : has('--apply') ? 'apply' : has('--rehearse') ? 'rehearse' : 'dry';
const WITH_ORG = has('--with-showall-org');
const DATA = process.env.SHOWALL_DATA || 'C:/Users/cdaky/.orca/bots/crm-4/data/showall-1207';
const PLAN_FILE = path.join(DATA, 'plan.json');

const SOURCE = '쇼올 메일 2026-12-05 수신자';
const ADDED_BY = 'db/oneoff/showall-newsletter-1207.js';
const STAFF_DOMAINS = ['13100m.net'];
const FREE_MAIL = new Set(['naver.com', 'daum.net', 'hanmail.net', 'gmail.com', 'nate.com', 'korea.com', 'kakao.com',
  'hotmail.com', 'outlook.com', 'yahoo.com', 'yahoo.co.kr', 'icloud.com', 'empas.com', 'paran.com', 'dreamwiz.com', 'lycos.co.kr']);
const SHOWALL = {
  email: 'hih19@naver.com', name: '쇼올엔터테인먼트',
  sectors: ['엔터에이전시(MC/공연)', '이벤트 프로그램/체험'],
  note: '2026-12-05 공연·체험 프로그램 제안 메일(hih19@naver.com) — 공연 섭외 후보. 첨부: 쇼올 부가서비스.pdf, 쇼올 제안서 통합본.pdf, 체험 대여 서비스.png',
};

/* 행 수가 바뀌면 안 되는 표 — 리허설에서 전·후를 비교한다 */
const WATCH_TABLES = ['contacts', 'orgs', 'participations', 'speakers', 'speaker_contacts', 'exhibitor_contacts', 'exhibitors',
  'sales_targets', 'round_members', 'contact_rounds', 'contact_attempts', 'settings', 'activity_log', 'sectors'];

const s = (v) => String(v ?? '').trim();
const low = (v) => s(v).toLowerCase();
const domainOf = (m) => low(m).split('@')[1] || '';
const kstDate = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const isBloom = (c) => /스튜디오\s*블룸|studio\s*bloom|블룸\s*테스트|bloom\s*test/i.test(
  [c.nameKo, c.nameEn, c.orgKo, c.orgEn, c.source].map(s).join(' ')) || /studiobloom|13100m\.net/i.test(`${c.email1} ${c.email2}`);
const fail = (msg) => { throw new Error(msg); };
let seq = 0;
const newId = () => `NL-${Date.now()}_${seq++}`;

function readRecipients(){
  const f = path.join(DATA, 'recipients.txt');
  if (!fs.existsSync(f)) fail(`받는 사람 목록이 없어요: ${f}`);
  const raw = fs.readFileSync(f, 'utf8').split(/\r?\n/).map(low).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  return { lines: raw.length, list: [...new Set(raw)] };
}
const tableExists = async (client) => !!(await client.query(`SELECT to_regclass('newsletter_recipients') t`)).rows[0].t;

/* ── 계획 — SELECT만 ── */
async function buildPlan(client){
  const { lines, list } = readRecipients();
  const exists = await tableExists(client);
  const already = new Map(exists
    ? (await client.query(`SELECT id, lower(email) e FROM newsletter_recipients`)).rows.map((r) => [r.e, r.id]) : []);
  const contacts = (await client.query(`SELECT id, "nameKo", "nameEn", "orgKo", "orgEn", email1, email2, source, org_id
    FROM contacts WHERE COALESCE(moved_to_id,'') = ''`)).rows;
  const byMail = new Map();
  contacts.forEach((c) => [c.email1, c.email2].map(low).filter(Boolean).forEach((e) => { if (!byMail.has(e)) byMail.set(e, []); byMail.get(e).push(c); }));
  const orgs = new Map((await client.query(`SELECT id, name_ko, name_en, website FROM orgs`)).rows.map((o) => [o.id, o]));
  const byDomain = new Map();
  contacts.forEach((c) => [c.email1, c.email2].map(domainOf).filter(Boolean).forEach((d) => {
    if (!c.org_id || !orgs.has(c.org_id)) return;
    if (!byDomain.has(d)) byDomain.set(d, new Map());
    const m = byDomain.get(d); m.set(c.org_id, (m.get(c.org_id) || 0) + 1);
  }));
  const webDomain = (w) => low(w).replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  const byWeb = new Map();
  orgs.forEach((o) => { const d = webDomain(o.website); if (d && !byWeb.has(d)) byWeb.set(d, o.id); });

  /* 다른 분야(참가자·연사·VIP·전시 참가사) — 보여 주기만 한다 */
  const roles = new Map();
  const addRole = (cid, r) => { const k = String(cid); if (!roles.has(k)) roles.set(k, new Set()); roles.get(k).add(r); };
  const q = async (sql) => (await client.query(sql)).rows;
  (await q(`SELECT contact_id, role FROM participations WHERE COALESCE(contact_id,'') <> ''`)).forEach((r) => addRole(r.contact_id, r.role || '참가'));
  (await q(`SELECT contact_id FROM speakers WHERE COALESCE(contact_id,'') <> ''`)).forEach((r) => addRole(r.contact_id, '연사'));
  (await q(`SELECT contact_id FROM speaker_contacts WHERE COALESCE(contact_id,'') <> ''`)).forEach((r) => addRole(r.contact_id, '연사 담당'));
  (await q(`SELECT contact_id FROM exhibitor_contacts WHERE COALESCE(contact_id,'') <> ''`)).forEach((r) => addRole(r.contact_id, '전시 참가사 담당'));

  const rows = [];
  for (const email of list) {
    const d = domainOf(email);
    const row = { email, domain: d, freeMail: FREE_MAIL.has(d) };
    rows.push(row);
    if (STAFF_DOMAINS.includes(d)) { row.case = 'staff'; continue; }
    const cs = byMail.get(email) || [];
    if (cs.some(isBloom)) { row.case = 'bloom'; continue; }
    if (already.has(email)) { row.case = 'already'; row.nlId = already.get(email); continue; }
    if (cs.length) {
      const c = cs[0];
      const o = c.org_id ? orgs.get(c.org_id) : null;
      Object.assign(row, { contactId: String(c.id), name: c.nameKo || c.nameEn || '', orgName: c.orgKo || c.orgEn || (o && (o.name_ko || o.name_en)) || '',
        orgId: c.org_id || '', orgGuess: 'Master DB 연락처의 소속', contacts: cs.length });
      row.case = roles.has(String(c.id)) ? 'otherField' : 'linked';
      if (row.case === 'otherField') row.roles = [...roles.get(String(c.id))];
      continue;
    }
    row.case = 'new';
    if (!row.freeMail) {
      const cand = byDomain.get(d);
      if (cand) {
        const [orgId, n] = [...cand.entries()].sort((a, b) => b[1] - a[1])[0];
        const o = orgs.get(orgId);
        Object.assign(row, { orgId, orgName: o.name_ko || o.name_en, orgGuess: `같은 도메인 기존 연락처 ${n}명의 기업` });
      } else if (byWeb.has(d)) {
        const o = orgs.get(byWeb.get(d));
        Object.assign(row, { orgId: o.id, orgName: o.name_ko || o.name_en, orgGuess: '기업DB 홈페이지 도메인' });
      }
    }
    row.orgNote = row.orgId ? '' : (row.freeMail ? '무료 메일 — 소속 모름' : '회사 도메인이지만 기업DB·기존 연락처에 없음');
  }

  const showallOrgs = [...orgs.values()].filter((o) => /쇼올|showall/i.test(`${o.name_ko} ${o.name_en}`));
  const cnt = (k) => rows.filter((r) => r.case === k).length;
  const counts = {
    lines, unique: list.length, tableExists: exists,
    staff: cnt('staff'), bloom: cnt('bloom'), already: cnt('already'),
    new: cnt('new'), newWithOrg: rows.filter((r) => r.case === 'new' && r.orgId).length,
    linked: cnt('linked'), otherField: cnt('otherField'),
    withShowallOrg: WITH_ORG, showallOrgNew: WITH_ORG && !showallOrgs.length ? 1 : 0,
  };
  counts.insert = counts.new + counts.linked + counts.otherField;   // 뉴스레터 명단에 새로 들어가는 줄
  return { counts, rows, showallOrgIds: showallOrgs.map((o) => o.id) };
}

function printPlan(plan){
  const c = plan.counts;
  console.log(`\n── 받는 사람 ${c.unique}개 주소(목록 ${c.lines}줄) · 뉴스레터 표 ${c.tableExists ? '있음' : '아직 없음(마이그레이션 전)'} ──`);
  console.log(`  새 주소(연락처 없음)          ${c.new}명 (기업 추정 ${c.newWithOrg}명)`);
  console.log(`  Master DB에 있음 — id만 이음  ${c.linked}명`);
  console.log(`  다른 분야(참가자·연사·VIP·전시) ${c.otherField}명 — id만 이음, 분야 그대로`);
  console.log(`  이미 뉴스레터 명단에 있음     ${c.already}명 (그대로)`);
  console.log(`  직원 주소 제외                ${c.staff}명`);
  console.log(`  스튜디오블룸·테스트 제외      ${c.bloom}명`);
  console.log(`  → 뉴스레터 명단에 넣을 줄     ${c.insert}줄 · contacts 0`);
  console.log(`  쇼올 기업DB 추가: ${WITH_ORG ? (c.showallOrgNew ? '새로 1곳' : `이미 있음(${plan.showallOrgIds.join(', ')}) — 섹터·메모만`) : '안 함(--with-showall-org로만)'}`);
  plan.rows.filter((r) => r.case === 'linked' || r.case === 'otherField').forEach((r) =>
    console.log(`  [이음] ${r.email} → #${r.contactId} ${r.name || '(이름 없음)'} · ${r.orgName || '-'}${r.roles ? ' · ' + r.roles.join(', ') : ''}`));
}

const TAG_COUNT = async (client, t) => Number((await client.query(`SELECT count(*) n FROM ${t}`)).rows[0].n);
async function tableCounts(client){
  const out = { newsletter_recipients: (await tableExists(client)) ? await TAG_COUNT(client, 'newsletter_recipients') : 0 };
  for (const t of WATCH_TABLES) out[t] = await TAG_COUNT(client, t);
  return out;
}

/* ── 쓰기 — 한 트랜잭션 안. 바꾼 것을 backup으로 돌려준다 ── */
async function write(client, plan){
  const backup = { at: new Date().toISOString(), source: SOURCE, inserted: [], createdOrgs: [], showallOrg: null };
  const today = kstDate();
  for (const r of plan.rows) {
    if (!['new', 'linked', 'otherField'].includes(r.case)) continue;
    const id = newId();
    const ins = await client.query(`INSERT INTO newsletter_recipients
      (id, email, name, org_name, org_guess, source, added_at, added_by, unsubscribed_at, unsubscribe_note, contact_id, org_id, note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'','',$9,$10,$11) ON CONFLICT DO NOTHING`,
      [id, r.email, r.name || '', r.orgName || '', r.orgGuess || '', SOURCE, today, ADDED_BY, r.contactId || '', r.orgId || '', r.orgNote || '']);
    if (ins.rowCount !== 1) fail(`${r.email}: 이미 명단에 있어요 — dry run 뒤에 누가 넣었나 봐요. 멈춥니다`);
    backup.inserted.push({ id, email: r.email });
  }
  if (WITH_ORG) {
    let orgId = plan.showallOrgIds[0];
    if (!orgId) {
      const resolve = await orgResolver(client, { source: '홍보메일 2026-12-05 (쇼올엔터테인먼트)' });
      orgId = await resolve(SHOWALL.name, '');
      backup.createdOrgs = resolve.created.map((o) => o.id);
    }
    const o = (await client.query(`SELECT id, sectors, notes FROM orgs WHERE id = $1`, [orgId])).rows[0];
    backup.showallOrg = { id: orgId, sectors: o.sectors, notes: o.notes };
    const sec = [...new Set([...s(o.sectors).split('|').filter(Boolean), ...SHOWALL.sectors])].join('|');
    const notes = s(o.notes).includes('2026-12-05') ? s(o.notes) : [s(o.notes), SHOWALL.note].filter(Boolean).join('\n');
    await client.query(`UPDATE orgs SET sectors = $2, notes = $3, updated_at = $4 WHERE id = $1`, [orgId, sec, notes, new Date().toISOString()]);
  }
  return backup;
}

async function verify(client, plan, before, backup){
  const after = await tableCounts(client);
  const c = plan.counts;
  const expect = { newsletter_recipients: c.insert, orgs: c.showallOrgNew };
  const problems = [];
  console.log('\n── 표별 행 수 ──');
  Object.keys(after).forEach((t) => {
    const d = after[t] - before[t], e = expect[t] || 0;
    if (d !== e) problems.push(`${t} ${d >= 0 ? '+' : ''}${d} (기대 +${e})`);
    console.log(`  ${t.padEnd(22)} ${String(before[t]).padStart(6)} → ${String(after[t]).padStart(6)}  (${d >= 0 ? '+' : ''}${d}, 기대 +${e})`);
  });
  if (backup.inserted.length !== c.insert) problems.push(`넣은 줄 ${backup.inserted.length} ≠ 계획 ${c.insert}`);
  const dup = Number((await client.query(`SELECT count(*) n FROM (SELECT lower(email) FROM newsletter_recipients GROUP BY 1 HAVING count(*) > 1) x`)).rows[0].n);
  if (dup) problems.push(`같은 메일 두 줄 ${dup}건`);
  const bad = Number((await client.query(`SELECT count(*) n FROM newsletter_recipients WHERE source = $1
    AND (email ILIKE '%@13100m.net' OR (contact_id <> '' AND contact_id NOT IN (SELECT id::text FROM contacts)))`, [SOURCE])).rows[0].n);
  if (bad) problems.push(`직원 주소이거나 없는 연락처를 가리키는 줄 ${bad}개`);
  console.log(`  같은 메일 두 줄 ${dup} · 직원 주소/끊긴 연결 ${bad}`);
  return { problems, before, after };
}

function samePlan(a, b){
  const keys = ['unique', 'staff', 'bloom', 'already', 'new', 'newWithOrg', 'linked', 'otherField', 'insert', 'showallOrgNew', 'withShowallOrg'];
  const diff = keys.filter((k) => a.counts[k] !== b.counts[k]).map((k) => `${k}: dry run ${b.counts[k]} → 지금 ${a.counts[k]}`);
  const emails = (p, k) => p.rows.filter((r) => r.case === k).map((r) => `${r.email}:${r.orgId || ''}:${r.contactId || ''}`).sort().join(',');
  ['new', 'linked', 'otherField'].forEach((k) => { if (emails(a, k) !== emails(b, k)) diff.push(`«${k}» 주소·연결이 dry run과 달라요`); });
  return diff;
}

/* 백업대로 되돌린다 — 한 트랜잭션 안에서 부른다(--rollback, 리허설의 되돌리기 점검) */
async function undo(client, b){
  const ids = b.inserted.map((x) => x.id);
  if (ids.length) {
    const r = await client.query(`DELETE FROM newsletter_recipients WHERE id = ANY($1) AND source = $2`, [ids, b.source]);
    console.log(`뉴스레터 명단 ${r.rowCount}줄 지움${r.rowCount !== ids.length ? ` (백업 ${ids.length}줄 중 — 나머지는 이미 지워졌거나 출처가 바뀜)` : ''}`);
  }
  for (const oid of b.createdOrgs) {
    const n = Number((await client.query(`SELECT (SELECT count(*) FROM contacts WHERE org_id = $1) + (SELECT count(*) FROM exhibitors WHERE org_id = $1)
      + (SELECT count(*) FROM round_members WHERE org_id = $1) AS n`, [oid])).rows[0].n);
    if (n) fail(`새로 만든 기업 ${oid}를 그새 다른 곳이 쓰고 있어요(${n}건) — 손으로 확인하세요`);
    await client.query(`DELETE FROM orgs WHERE id = $1`, [oid]);
    console.log(`새로 만든 기업 ${oid} 지움`);
  }
  if (b.showallOrg && !b.createdOrgs.includes(b.showallOrg.id)) {
    await client.query(`UPDATE orgs SET sectors = $2, notes = $3 WHERE id = $1`, [b.showallOrg.id, b.showallOrg.sectors, b.showallOrg.notes]);
    console.log('쇼올 기업 섹터·메모 되돌림');
  }
}

async function main(){
  if (!fs.existsSync(DATA)) fs.mkdirSync(DATA, { recursive: true });
  if (MODE === 'rollback') return rollback();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const plan = await buildPlan(client);
    printPlan(plan);

    if (MODE === 'dry') {
      await client.query('ROLLBACK');
      fs.writeFileSync(PLAN_FILE, JSON.stringify({ at: new Date().toISOString(), ...plan }, null, 2));
      console.log(`\ndry run — 아무것도 쓰지 않았어요. 계획: ${PLAN_FILE}`);
      console.log(`다음: --rehearse → (마이그레이션 적용 뒤) --apply --expect ${plan.counts.insert}${WITH_ORG ? ' --with-showall-org' : ''}`);
      return;
    }
    if (MODE === 'apply') {
      if (!plan.counts.tableExists) fail('newsletter_recipients 표가 없어요 — node db/migrations/add-newsletter-recipients.js 먼저');
      const expect = Number(argOf('--expect'));
      if (!Number.isInteger(expect)) fail('--apply에는 --expect N(dry run의 «넣을 줄» 수)이 필요해요');
      if (!fs.existsSync(PLAN_FILE)) fail('dry run 계획(plan.json)이 없어요 — 먼저 dry run');
      const saved = JSON.parse(fs.readFileSync(PLAN_FILE, 'utf8'));
      const diff = samePlan(plan, saved);
      if (diff.length) fail(`숫자가 dry run과 달라 멈춥니다:\n  ${diff.join('\n  ')}\n  → dry run부터 다시`);
      if (plan.counts.insert !== expect) fail(`넣을 줄 ${plan.counts.insert} ≠ --expect ${expect} — 멈춥니다`);
    }

    const before = await tableCounts(client);
    if (!plan.counts.tableExists) {   // 리허설만 여기 온다 — 같은 트랜잭션에서 만들고 끝에 ROLLBACK
      await client.query(CREATE_SQL);
      console.log('\n(리허설) newsletter_recipients 표를 이 트랜잭션 안에서만 만들었어요 — 끝에 함께 되돌립니다');
    }
    const backup = await write(client, plan);
    const v = await verify(client, plan, before, backup);
    if (v.problems.length) fail(`기대 밖 변화:\n  ${v.problems.join('\n  ')}`);
    console.log('\n기대 밖 변화 0');

    if (MODE === 'rehearse') {
      console.log('\n── 되돌리기 점검(같은 트랜잭션) ──');
      await undo(client, JSON.parse(JSON.stringify(backup)));
      const back = await tableCounts(client);
      const undoDiff = Object.keys(before).filter((k) => before[k] !== back[k]).map((k) => `${k} ${before[k]} → ${back[k]}`);
      if (undoDiff.length) fail(`되돌리기 뒤 처음과 달라요:\n  ${undoDiff.join('\n  ')}`);
      console.log('되돌리기 뒤 처음과 같음(표별 행 수)');
      await client.query('ROLLBACK');
      fs.writeFileSync(path.join(DATA, `rehearse${WITH_ORG ? '-with-org' : ''}.json`), JSON.stringify({ at: new Date().toISOString(),
        counts: plan.counts, tables: { before: v.before, after: v.after }, inserted: backup.inserted.length,
        createdOrgs: backup.createdOrgs.length, tableCreatedInTx: !plan.counts.tableExists }, null, 2));
      console.log('리허설 — 모두 써 본 뒤 ROLLBACK 했어요(저장 안 함, 표도 만들지 않음).');
      return;
    }
    const file = path.join(DATA, `backup-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(backup, null, 2));
    await client.query('COMMIT');
    console.log(`✅ 저장했어요. 되돌리기용 백업: ${file}`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('\n❌ 멈춤(아무것도 바뀌지 않음):', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

async function rollback(){
  const doIt = has('--apply');
  const given = argv.find((a) => a.endsWith('.json'));
  const file = given || fs.readdirSync(DATA).filter((f) => /^backup-\d+\.json$/.test(f)).sort().map((f) => path.join(DATA, f)).pop();
  if (!file) { console.error('백업 파일이 없어요 — 저장(--apply)한 적이 없으면 되돌릴 것도 없어요'); process.exitCode = 1; return pool.end(); }
  const b = JSON.parse(fs.readFileSync(file, 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await undo(client, b);
    await client.query(doIt ? 'COMMIT' : 'ROLLBACK');
    console.log(doIt ? `✅ 되돌렸어요 (${file})` : '되돌리기 미리 보기 — 저장 안 함. 저장하려면 --rollback --apply');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ 되돌리기 멈춤(아무것도 바뀌지 않음):', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

main();
