/* ══════════════════════════════════════════════════════════════
   rematch-staff-mail.js — 직원이 회사 계정으로 보낸 «주인 없는 메일»을 받는 사람으로 다시 붙인다

   직원이 회사 계정(@13100m.net)으로 기업에 메일을 보내며 행사 공식 계정을 참조로 건 메일은
   보낸 사람이 직원이라 아무에게도 못 붙고 «주인 없는 메일»에 쌓였다(2026-12-07 EVK 대기 99건).
   이제 가져오기(lib/mail/sync-inbox.js)는 받는 사람(To→Cc)으로 상대를 찾는다. 이미 쌓인 것은
   받는 사람이 저장돼 있지 않아, 메일함에서 그 메일의 머리(받는 사람·참조)만 다시 읽어 붙인다.

   한 줄씩 나누는 기준(가져오기와 같은 lib/mail/staff-mail.js matchStaffMail):
     자동으로 붙임     받는 사람이 이 행사 연사 1명·참가사 1곳으로 정해짐 → 그 상대의 «보낸 기록»(직원 발송)
                      (상태 'done' — 보낸메일함 기록과 같이) + 주인 없는 메일은 «연결됨». 같은 날·같은 제목 보낸 기록이 이미 있으면 기록은 새로 안 넣고 연결만
     사람이 고름       받는 사람이 여러 곳 / 숨은참조(받는 사람 안 보임) / 이 행사 연사·참가사가 아닌 주소
                      → 받는 사람·참조 칸만 채운다(대기 그대로 — 주인 없는 메일 창·CRM 탭에 받는 사람으로 보임)
     그대로 둠         전달(FW) 메일(원래 머리로 이미 추천됨) / 메일함 머리를 못 읽음 / 스튜디오블룸(우리 회사) 상대

   멈추는 기준(--apply):
     --expect N        «자동으로 붙임» 건수가 N과 다르면 멈춘다(시험 실행에서 본 숫자를 그대로 넣는다)
     한 상대에 15건 넘게 자동으로 붙으면 멈춘다(2026-10 데이터포라이프처럼 한 곳에 남의 메일이 쌓이는 사고) — --allow-big
     대상 중 머리를 못 읽은 것이 10%를 넘으면 멈춘다(메일함이 바뀌었거나 로그인이 안 됨) — --allow-unread
     저장 직전 대상 줄이 그사이 사람이 처리해 «대기»가 아니면 그 줄은 건너뛰고, 그래서 숫자가 달라지면 멈춘다

   쓰는 법(backend-node에서):
     --event는 꼭 적는다(없으면 멈춤) — 한 행사씩, EVK부터
     node db/oneoff/rematch-staff-mail.js --event EVK                          시험(READ ONLY) — 분류·건수·상대 목록
     node db/oneoff/rematch-staff-mail.js --event EVK --rehearse               저장까지 해 보고 되돌림(ROLLBACK)
     node db/oneoff/rematch-staff-mail.js --event EVK --apply --expect 12      백업 JSON을 쓰고 저장
     node db/oneoff/rematch-staff-mail.js --rollback db/backups/rematch-staff-mail-backup-<시각>.json   (시험) → --apply
     UID로 읽은 머리는 제목·보낸 사람·날짜(하루 안)가 그 줄과 같을 때만 쓴다 — 다르면 «머리 못 읽음»

   먼저 db/migrations/add-mail-unassigned-to.js --apply(받는 사람·참조 칸). 메일함 비밀번호를 풀려면
   MAIL_SECRET이 있어야 한다 — 없으면 머리를 못 읽어 전부 «그대로 둠(머리 못 읽음)»으로 나온다.
   메일 본문은 읽지도 찍지도 않는다(머리만). 화면에 찍는 것은 상대 이름·건수·주소 도메인뿐.
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../pool');
const { imapClient, secretKey, kstStamp } = require('../../lib/mail/box');
const { ownerIndex, staffCounterpart } = require('../../lib/mail/sync-inbox');
const { envAddrs, packAddrs, matchStaffMail, WHY_LABEL } = require('../../lib/mail/staff-mail');
const { OUR_DOMAINS, domainOf, parseForward, forwardCandidates } = require('../../routes/mail-forward');

const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const val = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const APPLY = has('--apply'), REHEARSE = has('--rehearse'), ROLLBACK = val('--rollback');
const EXPECT = val('--expect') !== undefined ? Number(val('--expect')) : null;
const ONLY = val('--event');
const MAX_PER_OWNER = 15, MAX_UNREAD = 0.1;
const HANDLER = 'rematch-staff-mail';
const BK = path.join(__dirname, '..', 'backups');
const norm = (v) => String(v || '').trim().toLowerCase();
const OURS = /블룸|bloom/i;   // 스튜디오블룸(우리 회사)·블룸 테스트 줄은 대상에서 뺀다

/* 진행 완료된 파트(lib/mail/box.js partDone과 같은 값) — 같은 연결로 읽는다 */
async function partDoneOn(db, eventId, part) {
  const r = await db.query('SELECT value FROM settings WHERE key = $1', [`exh_cfg_${eventId}`]);
  try { return ((JSON.parse((r.rows[0] && r.rows[0].value) || '{}').parts || {})[part]) === 'done'; } catch { return false; }
}

/* UID로 읽은 머리가 그 줄과 같은 메일인가 — 제목·보낸 사람이 같고 날짜가 하루 안.
   메일함을 옮기거나 정리해 UID가 어긋나면 다른 메일의 받는 사람이 붙는다(조용히 엉뚱한 기업).
   다르면 «머리 못 읽음»으로 둔다(10%를 넘으면 --apply가 멈춘다) */
function sameMail(r, h) {
  if (!h) return false;
  if (norm(h.subject) !== norm(r.subject)) return false;
  if (h.from !== norm(r.from_addr)) return false;
  if (!h.date) return false;
  const rowAt = Date.parse(`${String(r.ts || '').replace(' ', 'T')}:00+09:00`);   // ts는 한국 시각 «YYYY-MM-DD HH:mm»
  const headAt = new Date(h.date).getTime();
  return Number.isFinite(rowAt) && Number.isFinite(headAt) && Math.abs(rowAt - headAt) <= 864e5;
}

/* 메일함에서 머리(받는 사람·참조)만 읽는다. 못 읽으면 { error } */
async function readHeads(b, uids) {
  if (!secretKey()) return { error: 'MAIL_SECRET이 없어 메일함 비밀번호를 풀 수 없어요' };
  if (!b.pass_enc) return { error: '메일함 비밀번호가 저장돼 있지 않아요' };
  const client = imapClient(b);
  try { await client.connect(); } catch (e) { return { error: `메일함 로그인 실패: ${e.responseText || e.message}` }; }
  const heads = new Map();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      for await (const m of client.fetch(uids.join(','), { envelope: true, uid: true }, { uid: true })) {
        const env = m.envelope || {};
        // 제목·보낸 사람·날짜도 받는다 — 그 줄과 같은 메일인지 확인(sameMail)
        heads.set(String(m.uid), { to: envAddrs(env.to), cc: envAddrs(env.cc), subject: String(env.subject || '').trim(),
          from: norm(((env.from || [])[0] || {}).address), date: env.date || m.internalDate || null });
      }
    } finally { lock.release(); }
  } catch (e) { return { error: `머리 읽기 실패: ${e.responseText || e.message}`, heads }; }
  finally { await client.logout().catch(() => {}); }
  return { heads };
}

async function plan(db, { only = ONLY, read = readHeads } = {}) {
  // 한 행사씩만 — 바이오 행사(KPBMA 등)는 의도가 다를 수 있어 EVK부터 따로 본다
  if (!only) throw new Error('--event <행사>가 없어요 — 한 행사씩만 돌립니다(예: --event EVK)');
  const rows = (await db.query(`
    SELECT id, event_id, mail_box, mail_uid, ts, from_addr, from_name, subject, body, status, linked_t, linked_id, handled_by
      FROM mail_unassigned
     WHERE status = 'new' AND mail_box = 'INBOX' AND split_part(lower(from_addr), '@', 2) = ANY($1)
       ${only ? 'AND event_id = $2' : ''}
     ORDER BY event_id, ts`, only ? [OUR_DOMAINS, only] : [OUR_DOMAINS])).rows;
  const out = [];
  const notes = [];
  for (const ev of [...new Set(rows.map((r) => r.event_id))]) {
    const list = rows.filter((r) => r.event_id === ev);
    // 같은 연결(시험 실행이면 READ ONLY)로 읽는다 — boxOf는 표 만들기(DDL)를 먼저 돌린다
    const b = (await db.query(`SELECT event_id, provider, host, port, username, pass_enc, from_addr, host_domains FROM event_mailboxes WHERE event_id = $1`, [ev])).rows[0];
    if (!b) { list.forEach((r) => out.push({ r, kind: 'keep', why: '행사 메일함 없음' })); continue; }
    const self = new Set([norm(b.username), norm(b.from_addr)]);
    const idx = await ownerIndex(db, ev, b, { confDone: await partDoneOn(db, ev, 'conf'), exhDone: await partDoneOn(db, ev, 'exh') });
    const mine = list.filter((r) => !self.has(norm(r.from_addr)));
    list.filter((r) => self.has(norm(r.from_addr))).forEach((r) => out.push({ r, kind: 'keep', why: '행사 메일함 자기 주소' }));
    // 전달 메일은 원래 머리로 이미 추천된다 — 건드리지 않는다
    const direct = [];
    for (const r of mine) {
      const fw = parseForward(r.body);
      if (fw && forwardCandidates(fw, idx.hostDomains).length) out.push({ r, kind: 'keep', why: '전달 메일(원래 머리로 추천됨)' });
      else direct.push(r);
    }
    const rd = direct.length ? await read(b, direct.map((r) => r.mail_uid)) : { heads: new Map() };
    if (rd.error) notes.push(`${ev}: ${rd.error}`);
    const heads = rd.heads || new Map();
    // 이미 남긴 보낸 기록(같은 날·하루 전·같은 제목) — 있으면 기록은 새로 안 넣고 연결만
    const seenOut = new Set();
    (await db.query(`SELECT speaker_id id, ts, subject FROM speaker_logs WHERE direction = 'out' AND speaker_id = ANY($1)`, [idx.sp.map((x) => x.id)]))
      .rows.forEach((l) => seenOut.add(`sp|${l.id}|${String(l.ts || '').slice(0, 10)}|${norm(l.subject)}`));
    (await db.query(`SELECT exhibitor_id id, ts, subject FROM exhibitor_logs WHERE direction = 'out' AND exhibitor_id = ANY($1)`, [idx.ex.map((x) => x.id)]))
      .rows.forEach((l) => seenOut.add(`ex|${l.id}|${String(l.ts || '').slice(0, 10)}|${norm(l.subject)}`));
    for (const r of direct) {
      const h = heads.get(String(r.mail_uid));
      if (!h) { out.push({ r, kind: 'keep', why: '메일함 머리 못 읽음', unread: true }); continue; }
      if (!sameMail(r, h)) { out.push({ r, kind: 'keep', why: '메일함 머리 못 읽음(그 번호의 메일이 다름 — 제목·보낸 사람·날짜)', unread: true }); continue; }
      const sm = matchStaffMail(h, idx.byMail, { self, hostDomains: idx.hostDomains });
      if (!sm.who) { out.push({ r, h, kind: 'human', why: WHY_LABEL[sm.why] || sm.why, doms: (sm.addrs || []).map((a) => domainOf(a.addr)) }); continue; }
      const name = sm.who.t === 'sp' ? idx.spName.get(sm.who.id) : idx.exName.get(sm.who.id);
      if (OURS.test(name || '')) { out.push({ r, h, kind: 'keep', why: '스튜디오블룸·블룸 테스트 상대' }); continue; }
      const date = String(r.ts || '').slice(0, 10);
      const prev = new Date(new Date(`${date}T00:00:00Z`).getTime() - 864e5).toISOString().slice(0, 10);
      const key = (d) => `${sm.who.t}|${sm.who.id}|${d}|${norm(r.subject)}`;
      const dup = seenOut.has(key(date)) || seenOut.has(key(prev));
      seenOut.add(key(date));
      out.push({ r, h, kind: 'auto', who: sm.who, name, via: sm.from, dup });
    }
  }
  return { out, notes, total: rows.length };
}

function report({ out, notes, total }) {
  const c = (k) => out.filter((x) => x.kind === k);
  const auto = c('auto'), human = c('human'), keep = c('keep');
  console.log(`\n대상: 직원 회사 계정 발신 «주인 없는 메일»(대기) ${total}건${ONLY ? ` · ${ONLY}만` : ''}`);
  notes.forEach((n) => console.log(`⚠ ${n}`));
  console.log(`\n자동으로 붙임 ${auto.length}건 (그중 같은 보낸 기록이 이미 있어 연결만 ${auto.filter((x) => x.dup).length})`);
  const byOwner = {};
  auto.forEach((x) => { const k = `${x.r.event_id} · ${x.who.t === 'sp' ? '연사' : '참가사'} ${x.name}`; byOwner[k] = (byOwner[k] || 0) + 1; });
  Object.entries(byOwner).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`   ${k}  ${n}건`));
  console.log(`사람이 고름 ${human.length}건 (받는 사람·참조 칸만 채움)`);
  const byWhy = (arr) => { const m = {}; arr.forEach((x) => { m[x.why] = (m[x.why] || 0) + 1; }); return m; };
  Object.entries(byWhy(human)).forEach(([k, n]) => console.log(`   ${k}  ${n}건`));
  const dm = {};
  human.forEach((x) => (x.doms || []).forEach((d) => { dm[d] = (dm[d] || 0) + 1; }));
  const topD = Object.entries(dm).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (topD.length) console.log(`   받는 사람 도메인 상위: ${topD.map(([d, n]) => `${d} ${n}`).join(' · ')}`);
  console.log(`그대로 둠 ${keep.length}건`);
  Object.entries(byWhy(keep)).forEach(([k, n]) => console.log(`   ${k}  ${n}건`));
  const big = Object.entries(byOwner).filter(([, n]) => n > MAX_PER_OWNER);
  const direct = out.filter((x) => x.kind !== 'keep' || x.unread).length;
  const unread = out.filter((x) => x.unread).length;
  return { auto, human, keep, big, unread, direct };
}

async function write(client, { auto, human }) {
  const now = kstStamp(Date.now());
  const bak = { at: now, rows: [], logs: [] };
  let inserted = 0, linked = 0, filled = 0, skipped = 0;
  for (const x of [...auto, ...human]) {
    // 그사이 사람이 처리했으면 건너뛴다
    const cur = (await client.query(`SELECT id, status, linked_t, linked_id, handled_by, to_addrs, cc_addrs FROM mail_unassigned WHERE id = $1 FOR UPDATE`, [x.r.id])).rows[0];
    if (!cur || cur.status !== 'new') { skipped++; x.skipped = true; continue; }
    bak.rows.push(cur);
    await client.query(`UPDATE mail_unassigned SET to_addrs = $1, cc_addrs = $2 WHERE id = $3`, [packAddrs(x.h.to), packAddrs(x.h.cc), x.r.id]);
    filled++;
    if (x.kind !== 'auto') continue;
    const sp = x.who.t === 'sp';
    if (!x.dup) {
      const logId = `${sp ? 'SL' : 'XL'}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      await client.query(`
        INSERT INTO ${sp ? 'speaker_logs' : 'exhibitor_logs'} (id, ${sp ? 'speaker_id' : 'exhibitor_id'}, kind, ts, direction,
          channel, counterpart, category, subject, body, answered_at, answer, status, author_email, author_name, mail_box, mail_uid)
        VALUES ($1,$2,'note',$3,'out','이메일',$4,'직원 발송',$5,$6,'','','done',$7,$8,$9,$10)`,   // 보낸 기록은 답할 일이 아니다(sync-sent.js와 같이 'done')
      [logId, x.who.id, x.r.ts, staffCounterpart(x.h.to, x.h.cc), x.r.subject, x.r.body, x.r.from_addr,
        `${x.r.from_name || x.r.from_addr} 발송 (주인 없는 메일에서 다시 붙임)`, x.r.mail_box, x.r.mail_uid]);
      bak.logs.push({ table: sp ? 'speaker_logs' : 'exhibitor_logs', id: logId });
      inserted++;
    }
    await client.query(`UPDATE mail_unassigned SET status = 'linked', linked_t = $1, linked_id = $2, handled_by = $3 WHERE id = $4`,
      [x.who.t, x.who.id, HANDLER, x.r.id]);
    linked++;
  }
  return { bak, inserted, linked, filled, skipped };
}

async function rollback(file) {
  const bak = JSON.parse(fs.readFileSync(file, 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let logs = 0, rows = 0;
    for (const l of bak.logs || []) logs += (await client.query(`DELETE FROM ${l.table === 'speaker_logs' ? 'speaker_logs' : 'exhibitor_logs'} WHERE id = $1`, [l.id])).rowCount;
    for (const r of bak.rows || []) {
      rows += (await client.query(`UPDATE mail_unassigned SET status = $1, linked_t = $2, linked_id = $3, handled_by = $4, to_addrs = $5, cc_addrs = $6
        WHERE id = $7 AND handled_by = $8`, [r.status, r.linked_t, r.linked_id, r.handled_by, r.to_addrs, r.cc_addrs, r.id, HANDLER])).rowCount
        // 연결하지 않고 칸만 채운 줄(handled_by 그대로)
        || (await client.query(`UPDATE mail_unassigned SET to_addrs = $1, cc_addrs = $2 WHERE id = $3 AND status = 'new'`, [r.to_addrs, r.cc_addrs, r.id])).rowCount;
    }
    console.log(`되돌림: 보낸 기록 ${logs}/${(bak.logs || []).length}건 지움 · 주인 없는 메일 ${rows}/${(bak.rows || []).length}줄 원래대로`);
    if (!APPLY) { await client.query('ROLLBACK'); console.log('시험 — --rollback <파일> --apply로 되돌립니다.'); return; }
    await client.query('COMMIT');
    console.log('✅ 되돌렸어요');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); console.error('❌', e.message); process.exitCode = 1; }
  finally { client.release(); }
}

module.exports = { plan, report, write, sameMail };
if (require.main === module) (async () => {
  try {
    if (ROLLBACK) return await rollback(ROLLBACK);
    if (!ONLY) { console.error('❌ 멈춤 — --event <행사>가 없어요. 한 행사씩만 돌립니다(예: node db/oneoff/rematch-staff-mail.js --event EVK)'); process.exitCode = 1; return; }
    const client = await pool.connect();
    try {
      // 시험 실행은 읽기만 — 운영 DB에 아무것도 못 쓴다
      await client.query(APPLY || REHEARSE ? 'BEGIN' : 'BEGIN READ ONLY');
      const cols = (await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'mail_unassigned' AND column_name IN ('to_addrs', 'cc_addrs')`)).rowCount;
      if (cols < 2) {
        if (APPLY || REHEARSE) throw new Error('받는 사람·참조 칸이 없어요 — 먼저 node db/migrations/add-mail-unassigned-to.js --apply');
        console.log('ℹ 받는 사람·참조 칸이 아직 없어요(마이그레이션 전) — 시험 실행은 그대로 합니다');
      }
      const p = await plan(client);
      const s = report(p);
      const mode = APPLY ? '저장' : REHEARSE ? '리허설(저장했다가 되돌림)' : '시험 실행(READ ONLY — 저장 안 함)';
      console.log(`\n[${mode}]`);
      if (!APPLY && !REHEARSE) {
        console.log(`→ 저장하려면: node db/oneoff/rematch-staff-mail.js --apply --expect ${s.auto.length}${ONLY ? ` --event ${ONLY}` : ''}`);
        await client.query('ROLLBACK');
        return;
      }
      // 멈추는 기준
      const stop = [];
      if (APPLY && EXPECT === null) stop.push('--expect N이 없어요(시험 실행의 «자동으로 붙임» 건수)');
      if (APPLY && EXPECT !== null && EXPECT !== s.auto.length) stop.push(`자동으로 붙임 ${s.auto.length}건 ≠ --expect ${EXPECT}`);
      if (s.big.length && !has('--allow-big')) stop.push(`한 상대에 ${MAX_PER_OWNER}건 넘게 붙음: ${s.big.map(([k, n]) => `${k} ${n}`).join(', ')}`);
      if (s.direct && s.unread / s.direct > MAX_UNREAD && !has('--allow-unread')) stop.push(`머리 못 읽음 ${s.unread}/${s.direct}건(${MAX_UNREAD * 100}% 넘음)`);
      if (stop.length) throw new Error(`멈춤 — ${stop.join(' / ')}`);
      const w = await write(client, s);
      console.log(`보낸 기록 ${w.inserted}건 넣음 · 연결 ${w.linked}건 · 받는 사람 칸 채움 ${w.filled}줄 · 그사이 처리돼 건너뜀 ${w.skipped}줄`);
      if (APPLY && w.linked !== EXPECT) throw new Error(`멈춤 — 실제 연결 ${w.linked}건 ≠ --expect ${EXPECT} (그사이 처리된 줄 ${w.skipped})`);
      if (!APPLY) { await client.query('ROLLBACK'); console.log('리허설 — 되돌렸어요. 저장은 --apply --expect N'); return; }
      fs.mkdirSync(BK, { recursive: true });
      const file = path.join(BK, `rematch-staff-mail-backup-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(w.bak, null, 1));
      console.log(`백업: ${file}`);
      await client.query('COMMIT');
      console.log(`✅ 저장했어요 — 되돌리기: node db/oneoff/rematch-staff-mail.js --rollback ${path.relative(process.cwd(), file)} --apply`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('❌ 아무것도 바뀌지 않았어요 —', e.message);
      process.exitCode = 1;
    } finally { client.release(); }
  } finally { await pool.end().catch(() => {}); }
})();
