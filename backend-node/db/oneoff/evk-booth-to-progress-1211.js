/* ══════════════════════════════════════════════════════════════
   evk-booth-to-progress-1211.js — EVK: 부스 금액이 접수 줄에만 있는 곳 → 진행 탭 부스 값으로 옮기기

   오너 답(2026-12-11): 부스는 진행 탭 › 부스 배정에서만, 접수(신청항목)는 비품만. 같은 일을 두 곳에서 하지 않는다.
   그런데 EVK 6곳(조사 report.md 3장)은 부스 금액이 신청항목 접수 줄(«N차 추가», origin 없음)에만 있고
   진행 탭 자동 금액 줄(origin='booth_price')이 없다. 진행 탭에서 부스를 바꿔도 금액이 따라가지 않는다.

   기업마다 하는 일(한 트랜잭션):
     ① 진행 탭 값 — booth_type ← 접수 줄 이름(부스 타입 목록에 있을 때), booth_qty ← 접수 줄 수량.
        이미 적힌 값과 다르면 «확인 필요»로 표시하고 그 기업은 건너뛴다(사람이 정한다 — 예: 진행 탭 독립 / 접수 조립).
        오너 답(12-11 둘째): 진행 탭에 이미 들어간 값은 덮어쓰지 않는다 — 빈 칸만 채우고(타입·수·단가 구간),
        이미 적힌 값과 다른 값을 넣어야 하는 곳은 건너뛴다. 저장 문도 빈 칸일 때만 쓴다(COALESCE).
     ② 접수 줄 → «기록»: origin='booth_app', billable='no'(지우지 않는다 — 몇 차에 무엇을 신청했나는 남는다).
     ③ 자동 금액 줄 하나 넣기 — 화면 syncBoothPrice(js/features/exhibition/exh-booth-price.js)와 같은 계산:
        단가표(code_lists.booth_type.prices, VAT 별도) × 1.1(KRW) × 청구 부스 수(billed_booth_qty, 비면 실제 수),
        구간은 기업에 정한 값(price_tier) 또는 신청일·선착순(exh_cfg_EVK.tiers).
        오너 답(12-11): 지금 금액은 그대로 둔다(조기 약속·할인 등). 자동 구간이면 금액이 바뀌는 곳은 지금 금액이 나오는
        구간을 진행 탭 «단가 구간»(price_tier)에 직접 정해 둔다 — 화면에서 고르는 것과 같은 칸이라 다음 동기화 때도 그대로.
        어느 구간으로도 지금 금액이 안 나오면 건너뛴다(--include-changed면 단가표 금액으로 넣는다).
     ④ 점검: 옮긴 뒤 다른 기업 자동 줄이 다음 동기화 때 바뀌는지(선착순 몫), 옮길 곳 금액 합계 전·후.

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

/* 한 기업의 자동 금액 — 화면 boothPriceFor와 같은 계산. tierOverride를 주면 그 구간으로(진행 탭 «단가 구간» 직접 고른 것과 같음) */
function priceFor(x, all, { types, tiers, items, invs }, tierOverride){
  const rows = types.filter((t) => t.code === s(x.booth_type));
  const bt = rows.find((t) => t.event_id === EVENT) || rows[0] || null;
  const tier = tierOverride || tierOf(x, all, tiers);
  const had = items.find((i) => i.exhibitor_id === x.id && !s(i.voided_at) && s(i.currency) && s(i.origin) !== PRICE_ORIGIN)
    || invs.find((v) => v.exhibitor_id === x.id && v.status !== 'void' && s(v.amount) && s(v.currency));
  const cur = had ? s(had.currency) : (s(x.org_country) && !/대한민국|한국|korea|^kr$/i.test(s(x.org_country)) ? 'USD' : 'KRW');
  const base = bt ? Number(parse(bt.prices)[tier]?.[cur.toLowerCase()]) || 0 : 0;
  const unit = withVat(base, cur);
  const qty = boothQtyOf(x);
  const billedRaw = s(x.billed_booth_qty);
  const billedQty = qty && billedRaw !== '' && !isNaN(Number(billedRaw)) ? Number(billedRaw) : qty;
  return { bt, tier, cur, unit, qty, billedQty, amount: unit * billedQty, name: `${bt ? (bt.label || bt.code) : s(x.booth_type)} (${tierLabel(tier)})` };
}

/* 진행 탭 값과 접수가 어긋난 까닭 — 기록(activity_log)을 읽어 확인한 것, 표에 한 줄로 */
const WHY = {
  '주식회사 리하이': '11-27 진행 탭 부스 타입을 «독립부스 (3*3)»로 정한 뒤, 11-30 신청서 접수에서 독립부스 줄을 취소하고 «조립부스 (3*3)»로 바꿔 넣었는데 진행 탭 타입은 고치지 않았다(12-08 자동 독립부스 줄은 두 번 손으로 지움). 신청서·입금 기준은 조립부스.',
};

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
function plan(data){
  const { xs, items, types } = data;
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
    let p = priceFor(after, all, data);
    row.nowAmount = num(line.amount);
    /* 지금 금액(조기 약속·할인 등)을 그대로 두라는 오너 답 — 자동 구간으로 금액이 바뀌면, 지금 금액이 나오는 구간을
       진행 탭 «단가 구간»에 직접 정해 둔다(화면에서 고르는 것과 같은 칸 price_tier). 어느 구간으로도 안 나오면 건너뛴다. */
    if (p.amount !== row.nowAmount){
      const hit = TIERS.map(([k]) => k).find((k) => priceFor(after, all, data, k).amount === row.nowAmount);
      if (hit && s(x.price_tier) && x.price_tier !== hit) row.flags.push(`진행 탭 단가 구간 «${tierLabel(x.price_tier)}»이 이미 있음 — 지금 금액 ${won(row.nowAmount)}은 «${tierLabel(hit)}» 구간 금액이라 덮어써야 해서 건너뜀`);
      else if (hit){ row.keepTier = s(x.price_tier) ? '' : hit; row.autoTier = p.tier; row.autoAmount = p.amount; p = priceFor({ ...after, price_tier: hit }, all, data, hit); }
      else row.flags.push(`어느 구간 단가로도 지금 금액 ${won(row.nowAmount)}이 나오지 않음(할인가?) — 사람이 정함`);
    }
    if (!p.unit) row.flags.push(`단가 없음(${tierLabel(p.tier)} ${p.cur})`);
    Object.assign(row, { line, newType, newQty, ...p });
    /* 진행 탭에서 실제로 채울 칸(비어 있던 것만) — 이미 값이 있는 칸은 건드리지 않는다 */
    row.fill = [['booth_type', newType, '타입'], ['booth_qty', newQty, '수'], ['price_tier', row.keepTier, '단가 구간']]
      .filter(([k, v]) => !s(x[k]) && s(v)).map(([k, v, l]) => ({ k, v, l }));
    row.changed = p.amount !== row.nowAmount;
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
    const will = r.flags.length ? '옮기지 않음'
      : `진행 탭 ${r.fill.length ? r.fill.map((f) => `${f.l} 빈 칸 ← ${f.k === 'price_tier' ? `«${tierLabel(f.v)}»(자동이면 ${tierLabel(r.autoTier)} ${won(r.autoAmount)})` : f.v}`).join(', ') : '값 그대로(채울 빈 칸 없음)'} / 자동 줄 «${r.name}» ${r.cur} ${won(r.unit)} × ${r.billedQty} = ${won(r.amount)} / 접수 줄 → 기록(청구 제외)`;
    const verdict = r.flags.length ? `⚠ 건너뜀 — ${r.flags.join(', ')}`
      : r.changed ? `⚠ 금액 바뀜 ${won(r.nowAmount)} → ${won(r.amount)} (${r.amount - r.nowAmount > 0 ? '+' : ''}${won(r.amount - r.nowAmount)}) — 기본 건너뜀`
      : `✓ 옮김 — 금액 전 ${won(r.nowAmount)} / 후 ${won(r.amount)} 같음`;
    console.log(`| ${x.company_name} | ${now} | ${ln} | ${will} | ${verdict} |`);
    if (WHY[x.company_name]) console.log(`|  | ↳ 왜 안 맞나 |  | ${WHY[x.company_name]} |  |`);
  }
}

async function forward(client){
  const data = await load(client);
  const rows = plan(data);
  printTable(rows);
  const go = rows.filter((r) => !r.flags.length && (!r.changed || INCLUDE_CHANGED));
  /* 옮긴 뒤 다른 기업 자동 줄이 다음 동기화 때 바뀌지 않는지 — 단가 구간을 정하면 선착순 몫이 달라질 수 있다 */
  const afterAll = data.xs.filter((x) => x.status !== '취소').map((x) => {
    const r = go.find((g) => g.x.id === x.id);
    return r ? { ...x, ...Object.fromEntries(r.fill.map((f) => [f.k, f.v])) } : x;
  });
  const drift = [];
  for (const i of data.items.filter((i) => s(i.origin) === PRICE_ORIGIN && !s(i.voided_at))){
    const x = afterAll.find((e) => e.id === i.exhibitor_id);
    if (!x) continue;
    const beforeAll = data.xs.filter((e) => e.status !== '취소');
    const was = priceFor(data.xs.find((e) => e.id === x.id), beforeAll, data).amount;
    const now = priceFor(x, afterAll, data).amount;
    if (was !== now) drift.push(`${x.company_name} ${won(was)} → ${won(now)}`);
  }
  console.log(`다른 기업 자동 줄(다음 동기화 기준) 바뀌는 곳: ${drift.length ? drift.join(', ') : '없음'}`);
  const sumBefore = go.reduce((a, r) => a + r.nowAmount, 0), sumAfter = go.reduce((a, r) => a + r.amount, 0);
  console.log(`옮길 곳 부스 금액 합계: 전 ${won(sumBefore)} / 후 ${won(sumAfter)}${sumBefore === sumAfter ? ' — 같음' : ' — ⚠ 다름'}`);
  console.log(`\n대상 ${rows.length}곳 · 옮길 곳 ${go.length}곳(금액 그대로 ${go.filter((r) => !r.changed).length}${INCLUDE_CHANGED ? ` + 금액 바뀜 ${go.filter((r) => r.changed).length}` : ''}) · 건너뜀 ${rows.length - go.length}곳`);
  if (APPLY && String(go.length) !== argOf('--expect')) fail(`옮길 곳이 ${go.length}곳 — --expect ${go.length}을 붙여야 저장해요`);
  /* 시험 실행은 표만 — 쓰기 문(되돌릴 것이라도)을 운영에 보내지 않는다 */
  if (!APPLY) return;
  const backup = [];
  for (const r of go){
    const x = r.x;
    backup.push({ exhibitor: { id: x.id, booth_type: x.booth_type, booth_qty: x.booth_qty, price_tier: x.price_tier },
      appLine: { id: r.line.id, origin: r.line.origin, billable: r.line.billable } });
    /* 빈 칸만 채운다 — 저장 사이 누가 진행 탭에 값을 넣었어도 덮어쓰지 않게 문 안에서도 COALESCE */
    await client.query(`UPDATE exhibitors SET booth_type = COALESCE(NULLIF(booth_type, ''), $2),
      booth_qty = COALESCE(NULLIF(booth_qty, ''), $3), price_tier = COALESCE(NULLIF(price_tier, ''), NULLIF($4, '')) WHERE id = $1`,
      [x.id, r.newType, r.newQty, r.keepTier || '']);
    /* 그사이 화면에서 자동 줄이 생겼으면 이 기업은 멈춘다(자동 줄 둘이 되지 않게) */
    const dup = await client.query(`SELECT 1 FROM exhibitor_items WHERE exhibitor_id = $1 AND origin = $2 AND COALESCE(voided_at, '') = ''`, [x.id, PRICE_ORIGIN]);
    if (dup.rowCount) fail(`${x.company_name}: 진행 탭 자동 금액 줄이 이미 생겼어요 — 다시 dry run부터`);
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
    await client.query(`UPDATE exhibitors SET booth_type = $2, booth_qty = $3, price_tier = $4 WHERE id = $1`,
      [b.exhibitor.id, b.exhibitor.booth_type, b.exhibitor.booth_qty, b.exhibitor.price_tier]);
    await client.query(`UPDATE exhibitor_items SET origin = $2, billable = $3 WHERE id = $1`, [b.appLine.id, b.appLine.origin, b.appLine.billable]);
    const d = await client.query(`DELETE FROM exhibitor_items WHERE id = $1 AND origin = $2`, [b.autoLineId, PRICE_ORIGIN]);
    console.log(`  · ${b.exhibitor.id} 진행 탭·접수 줄 되돌림, 자동 줄 ${d.rowCount ? '지움' : '없음(이미 지워졌거나 화면에서 바뀜)'}`);
  }
}

runImport({ name: 'EVK 부스 접수 줄 → 진행 탭', source: '' },
  async ({ client }) => (ROLLBACK ? backward(client) : forward(client)));
