/* ══════════════════════════════════════════════════════════════
   evk-booth-to-progress-1211.js — EVK: 부스 금액이 접수 줄에만 있는 곳 → 진행 탭 부스 값으로 옮기기

   오너 답(2026-12-11): 부스는 진행 탭 › 부스 배정에서만, 접수(신청항목)는 비품만. 같은 일을 두 곳에서 하지 않는다.
   그런데 EVK 6곳(조사 report.md 3장)은 부스 금액이 신청항목 접수 줄(«N차 추가», origin 없음)에만 있고
   진행 탭 자동 금액 줄(origin='booth_price')이 없다. 진행 탭에서 부스를 바꿔도 금액이 따라가지 않는다.

   기업마다 하는 일(한 트랜잭션):
     ① 진행 탭 값 — booth_type ← 접수 줄 이름(부스 타입 목록에 있을 때), booth_qty ← 접수 줄 수량.
        이미 적힌 값과 다르면 «확인 필요»로 표시하고 그 기업은 건너뛴다(사람이 정한다 — 예: 진행 탭 독립 / 접수 조립).
     ② 접수 줄 → «기록»: origin='booth_app', billable='no'(지우지 않는다 — 몇 차에 무엇을 신청했나는 남는다).
     ③ 자동 금액 줄 하나 넣기 — 화면 syncBoothPrice(js/features/exhibition/exh-booth-price.js)와 같은 계산:
        단가표(code_lists.booth_type.prices, VAT 별도) × 1.1(KRW) × 청구 부스 수(billed_booth_qty, 비면 실제 수),
        구간은 기업에 정한 값(price_tier) 또는 신청일·선착순(exh_cfg_EVK.tiers).
        지금 접수 줄 금액과 다르면 «금액 바뀜»으로 표시하고 기본으로는 건너뛴다(--include-changed 때만 넣는다).

     node db/oneoff/evk-booth-to-progress-1211.js                               시험(dry run) — 표만 찍는다(쓰기 문을 보내지 않음)
     node db/oneoff/evk-booth-to-progress-1211.js --apply --expect N            저장(오너 승인 뒤에만). 옮길 곳 ≠ N이면 멈춤.
                                                                                저장 직전 <DATA>/backup-to-progress-<시각>.json
     node db/oneoff/evk-booth-to-progress-1211.js --rollback [--apply]          가장 최근 백업으로 되돌리기(미리 보기 / 저장)
     (--include-changed: 금액이 바뀌는 곳도 옮긴다. dry run과 apply에 같은 옵션을 준다)
   틀은 runImport(db/contact-upsert.js) — 연락처는 만들지도 고치지도 않는다(요약의 새로/붙임 0이 정상).
   개인정보는 읽지 않는다(기업명·부스 값·금액만).
══════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const { runImport } = require('../contact-upsert');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const argOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const APPLY = has('--apply');
const ROLLBACK = has('--rollback');
const INCLUDE_CHANGED = has('--include-changed');
const DATA = process.env.BOOTH_DUP_DATA || 'C:/Users/cdaky/.orca/bots/crm-2/data/booth-dup';
const EVENT = 'EVK';
const PRICE_ORIGIN = 'booth_price';
const RECORD_ORIGIN = 'booth_app';
const NO_BOOTH_TYPE = 'No Booth';
const TIERS = [['early', '조기'], ['pre', '사전'], ['regular', '일반']];

const s = (v) => String(v ?? '').trim();
const num = (v) => Number(s(v).replace(/[^0-9.-]/g, '')) || 0;
const won = (v) => Number(v).toLocaleString();
const fail = (m) => { throw new Error(m); };
const stamp = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1-');
const tierLabel = (k) => (TIERS.find((t) => t[0] === k) || [, ''])[1];
const parse = (raw) => { try { const o = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw; return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
const withVat = (unit, cur) => (cur === 'KRW' ? Math.round(unit * 1.1) : unit);

/* ── 화면 exh-booth-price.js와 같은 계산 ── */
const boothQtyOf = (x) => (x.booth_shared === 'yes' || x.scope === 'book' || x.booth_type === NO_BOOTH_TYPE ? 0
  : Math.max(1, Number(s(x.booth_qty).replace(/[^0-9.]/g, '')) || 1));
function tierOf(x, all, tiers){
  if (TIERS.some((t) => t[0] === x.price_tier)) return x.price_tier;
  const d = s(x.app_received_at).slice(0, 10);
  if (!d) return 'regular';
  const norm = (v) => (typeof v === 'string' ? { until: v } : (v || {}));
  const t = { early: norm(tiers.early), pre: norm(tiers.pre) };
  const order = all.filter((e) => e.app_received_at && !e.price_tier && boothQtyOf(e) > 0)
    .sort((a, b) => s(a.app_received_at).localeCompare(s(b.app_received_at)) || s(a.id).localeCompare(s(b.id)));
  const fixed = all.filter((e) => e.price_tier && e.id !== x.id);
  const fixedEarly = fixed.filter((e) => e.price_tier === 'early').reduce((a, e) => a + boothQtyOf(e), 0);
  const fixedPre = fixed.filter((e) => e.price_tier === 'pre').reduce((a, e) => a + boothQtyOf(e), 0);
  let n = 0;
  for (const e of order){ if (e.id === x.id) break; n += boothQtyOf(e); }
  const q = boothQtyOf(x);
  const okDate = (c) => !c.until || d <= c.until;
  const hasT = (c) => c.until || +c.cap;
  const earlyCap = +t.early.cap ? +t.early.cap - fixedEarly : Infinity;
  if (hasT(t.early) && okDate(t.early) && n + q <= earlyCap) return 'early';
  const preCap = +t.pre.cap ? +t.pre.cap - fixedPre : Infinity;
  const preEnd = (isFinite(earlyCap) ? Math.max(0, earlyCap) : n) + preCap;
  if (hasT(t.pre) && okDate(t.pre) && n + q <= preEnd) return 'pre';
  return 'regular';
}

async function load(client){
  const xs = (await client.query(`SELECT x.*, o.country AS org_country FROM exhibitors x LEFT JOIN orgs o ON o.id = x.org_id
    WHERE x.event_id = $1`, [EVENT])).rows;
  const items = (await client.query(`SELECT i.* FROM exhibitor_items i JOIN exhibitors x ON x.id = i.exhibitor_id
    WHERE x.event_id = $1`, [EVENT])).rows;
  const invs = (await client.query(`SELECT v.exhibitor_id, v.currency, v.amount, v.status FROM exhibitor_invoices v
    JOIN exhibitors x ON x.id = v.exhibitor_id WHERE x.event_id = $1`, [EVENT])).rows;
  const types = (await client.query(`SELECT code, label, event_id, prices FROM code_lists WHERE list_key = 'booth_type'
    AND (event_id = $1 OR COALESCE(event_id, '') = '')`, [EVENT])).rows;
  const cfgRow = (await client.query(`SELECT value FROM settings WHERE key = $1`, [`exh_cfg_${EVENT}`])).rows[0];
  return { xs, items, invs, types, tiers: parse(cfgRow && cfgRow.value).tiers || {} };
}

/* 옮길 곳: 취소 안 된 기업 중, 살아 있는 청구 부스 줄이 모두 «접수 줄»(회차에 달림·origin 없음·금액 있음)이고 자동 줄이 없는 곳 */
function plan({ xs, items, invs, types, tiers }){
  const active = xs.filter((x) => x.status !== '취소');
  const liveOf = (id) => items.filter((i) => i.exhibitor_id === id && !s(i.voided_at));
  const out = [];
  for (const x of active){
    const booth = liveOf(x.id).filter((i) => i.category === 'booth' && s(i.billable) !== 'no');
    if (!booth.length || booth.some((i) => s(i.origin))) continue;
    const app = booth.filter((i) => s(i.app_id) && s(i.amount));
    if (app.length !== booth.length) continue;
    const row = { x, app, flags: [] };
    out.push(row);
    if (app.length > 1){ row.flags.push(`접수 부스 줄 ${app.length}개`); continue; }
    const line = app[0];
    const type = types.filter((t) => t.code === s(line.name));
    const bt = type.find((t) => t.event_id === EVENT) || type[0];
    const newType = bt ? bt.code : s(x.booth_type);
    if (!bt) row.flags.push(`접수 줄 이름 «${s(line.name)}»이 부스 타입 목록에 없음`);
    if (s(x.booth_type) && s(x.booth_type) !== newType) row.flags.push(`부스 타입 다름(진행 «${s(x.booth_type)}» / 접수 «${newType}»)`);
    const lineQty = num(line.qty);
    const newQty = lineQty ? String(lineQty) : s(x.booth_qty);
    if (s(x.booth_qty) && lineQty && num(x.booth_qty) !== lineQty) row.flags.push(`부스 수 다름(진행 ${s(x.booth_qty)} / 접수 ${lineQty})`);
    const after = { ...x, booth_type: newType, booth_qty: newQty };
    const all = active.map((e) => (e.id === x.id ? after : e));
    const tier = tierOf(after, all, tiers);
    const had = liveOf(x.id).find((i) => s(i.currency) && s(i.origin) !== PRICE_ORIGIN)
      || invs.find((v) => v.exhibitor_id === x.id && v.status !== 'void' && s(v.amount) && s(v.currency));
    const cur = had ? s(had.currency) : (s(x.org_country) && !/대한민국|한국|korea|^kr$/i.test(s(x.org_country)) ? 'USD' : 'KRW');
    const base = bt ? Number(parse(bt.prices)[tier]?.[cur.toLowerCase()]) || 0 : 0;
    const unit = withVat(base, cur);
    const qty = boothQtyOf(after);
    const billedRaw = s(x.billed_booth_qty);
    const billedQty = qty && billedRaw !== '' && !isNaN(Number(billedRaw)) ? Number(billedRaw) : qty;
    if (!unit) row.flags.push(`단가 없음(${tierLabel(tier)} ${cur})`);
    const amount = unit * billedQty;
    Object.assign(row, { line, newType, newQty, tier, cur, unit, qty, billedQty, amount,
      name: `${bt ? (bt.label || bt.code) : newType} (${tierLabel(tier)})`, nowAmount: num(line.amount) });
    if (amount !== row.nowAmount) row.changed = true;
  }
  return out;
}

function printTable(rows){
  console.log('\n| 기업 | 지금 진행 탭(타입·수·청구 수) | 지금 접수 줄(이름 · 수량 · 금액) | 바뀔 것 | 판정 |');
  console.log('|---|---|---|---|---|');
  for (const r of rows){
    const x = r.x;
    const now = `${s(x.booth_type) || '—'} · ${s(x.booth_qty) || '—'} · ${s(x.billed_booth_qty) || '—'}`;
    const ln = r.app.map((i) => `${s(i.name)} · ${s(i.qty) || '—'} · ${won(num(i.amount))}`).join(' / ');
    const will = r.name ? `진행 탭 ${r.newType} · ${r.newQty}${s(x.billed_booth_qty) ? ` · 청구 ${s(x.billed_booth_qty)}` : ''} / 자동 줄 «${r.name}» ${r.cur} ${won(r.unit)} × ${r.billedQty} = **${won(r.amount)}** / 접수 줄 → 기록(청구 제외)` : '—';
    const verdict = r.flags.length ? `⚠ 건너뜀 — ${r.flags.join(', ')}`
      : r.changed ? `⚠ 금액 바뀜 ${won(r.nowAmount)} → ${won(r.amount)} (${r.amount - r.nowAmount > 0 ? '+' : ''}${won(r.amount - r.nowAmount)}) — 기본 건너뜀`
      : '✓ 금액 그대로 — 옮김';
    console.log(`| ${x.company_name} | ${now} | ${ln} | ${will} | ${verdict} |`);
  }
}

async function forward(client){
  const data = await load(client);
  const rows = plan(data);
  printTable(rows);
  const go = rows.filter((r) => !r.flags.length && (!r.changed || INCLUDE_CHANGED));
  console.log(`\n대상 ${rows.length}곳 · 옮길 곳 ${go.length}곳(금액 그대로 ${go.filter((r) => !r.changed).length}${INCLUDE_CHANGED ? ` + 금액 바뀜 ${go.filter((r) => r.changed).length}` : ''}) · 건너뜀 ${rows.length - go.length}곳`);
  if (APPLY && String(go.length) !== argOf('--expect')) fail(`옮길 곳이 ${go.length}곳 — --expect ${go.length}을 붙여야 저장해요`);
  /* 시험 실행은 표만 — 쓰기 문(되돌릴 것이라도)을 운영에 보내지 않는다 */
  if (!APPLY) return;
  const backup = [];
  for (const r of go){
    const x = r.x;
    backup.push({ exhibitor: { id: x.id, booth_type: x.booth_type, booth_qty: x.booth_qty },
      appLine: { id: r.line.id, origin: r.line.origin, billable: r.line.billable } });
    await client.query(`UPDATE exhibitors SET booth_type = $2, booth_qty = $3 WHERE id = $1`, [x.id, r.newType, r.newQty]);
    await client.query(`UPDATE exhibitor_items SET origin = $2, billable = 'no' WHERE id = $1`, [r.line.id, RECORD_ORIGIN]);
    const sort = Math.max(0, ...data.items.filter((i) => i.exhibitor_id === x.id).map((i) => num(i.sort_order))) + 1;
    const id = `XI-${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    await client.query(`INSERT INTO exhibitor_items (id, exhibitor_id, category, name, qty, unit_price, amount, currency, billable, origin, note, sort_order, catalog_id, app_id, change_kind)
      VALUES ($1, $2, 'booth', $3, $4, $5, $6, $7, 'yes', $8, $9, $10, '', '', '')`,
      [id, x.id, r.name, String(r.qty), String(r.unit), String(r.amount), r.cur, PRICE_ORIGIN,
        r.cur === 'KRW' ? '부스 단가에서 자동 · VAT 포함' : '부스 단가에서 자동', String(sort)]);
    backup[backup.length - 1].autoLineId = id;
  }
  if (APPLY && backup.length){
    fs.mkdirSync(DATA, { recursive: true });
    const file = path.join(DATA, `backup-to-progress-${stamp()}.json`);
    fs.writeFileSync(file, JSON.stringify({ script: 'evk-booth-to-progress-1211.js', at: new Date().toISOString(), rows: backup }, null, 1));
    console.log(`백업: ${file}`);
  }
}

async function backward(client){
  if (!APPLY) console.log('(미리 보기 — 백업 내용만 찍고 쓰지 않아요)');
  const files = fs.existsSync(DATA) ? fs.readdirSync(DATA).filter((f) => /^backup-to-progress-.*\.json$/.test(f)).sort() : [];
  if (!files.length) fail(`백업이 없어요: ${DATA}`);
  const file = path.join(DATA, files[files.length - 1]);
  const { rows } = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`되돌리기: ${file} (${rows.length}곳)`);
  for (const b of rows){
    if (!APPLY){ console.log(`  · ${b.exhibitor.id} → 진행 탭 ${b.exhibitor.booth_type} · ${b.exhibitor.booth_qty}, 접수 줄 ${b.appLine.id} 원래대로, 자동 줄 ${b.autoLineId} 지움`); continue; }
    await client.query(`UPDATE exhibitors SET booth_type = $2, booth_qty = $3 WHERE id = $1`, [b.exhibitor.id, b.exhibitor.booth_type, b.exhibitor.booth_qty]);
    await client.query(`UPDATE exhibitor_items SET origin = $2, billable = $3 WHERE id = $1`, [b.appLine.id, b.appLine.origin, b.appLine.billable]);
    const d = await client.query(`DELETE FROM exhibitor_items WHERE id = $1 AND origin = $2`, [b.autoLineId, PRICE_ORIGIN]);
    console.log(`  · ${b.exhibitor.id} 진행 탭·접수 줄 되돌림, 자동 줄 ${d.rowCount ? '지움' : '없음(이미 지워졌거나 화면에서 바뀜)'}`);
  }
}

runImport({ name: 'EVK 부스 접수 줄 → 진행 탭', source: '' },
  async ({ client }) => (ROLLBACK ? backward(client) : forward(client)));
