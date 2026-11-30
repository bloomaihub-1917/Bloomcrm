/* ─────────────────────────────────────────────
   ai.js — Claude에게 묻는 일
   개인정보는 보내지 않는다. 열 맞추기는 머리글과 «값의 모양»만 보낸다.
   모양: 한글은 가, 영문은 a/A, 숫자는 9로 바꾼 것 — «홍길동 / gd@snuh.org»는
   «가가가 / aa@aaaa.aaa»가 된다. 화면에서 바꿔 보내지만 서버에서도 한 번 더 바꾼다.
   ANTHROPIC_API_KEY가 없으면 «꺼져 있음»으로 답하고 화면은 기존 규칙 매칭만 쓴다.
   ───────────────────────────────────────────── */
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');

const pool = require('../db/pool');

const router = express.Router();
const NL = String.fromCharCode(10);
let client = null;
const ai = () => (client || (client = new Anthropic()));
const enabled = () => !!process.env.ANTHROPIC_API_KEY;

/* ── 설정 › AI 설정 (settings key='ai_config') ──
   기능마다 켜기/끄기·모델·생각 깊이, 한 달 호출 한도. 저장된 게 없으면 아래 기본값.
   { features: { [기능]: { on, model, effort } }, monthlyCap } — monthlyCap 0은 «한도 없음» */
const MODELS = {
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
  opus: 'claude-opus-5-5',
};
const FEATURES = {
  'map-columns':     { label: '엑셀 열 맞추기',           effort: 'low',    where: '설정 › 데이터 업로드' },
  'company-pairs':   { label: '같은 회사 다른 표기 찾기',  effort: 'low',    where: '데이터 업로드 · 기업 DB 정리' },
  'query-plan':      { label: '연락처 질문으로 찾기',      effort: 'low',    where: 'Master DB' },
  'org-query-plan':  { label: '기업 질문으로 찾기',        effort: 'low',    where: '기업 DB' },
  'org-enrich':      { label: '기업 국가·업종 추천',       effort: 'low',    where: '설정 › 데이터 정리' },
  'speaker-advice':  { label: '연사 상황 상담',            effort: 'medium', where: '연사 드로어' },
  'exh-advice':      { label: '전시 참가사 상황 상담',      effort: 'medium', where: '전시 참가사 드로어' },
  'mail-draft':      { label: 'AI로 메일 초안',            effort: 'medium', where: '메일 쓰기 · 여러 곳에 메일' },
  'org-pdf-summary': { label: '업체 소개서 PDF 요약',       effort: 'low',    where: '기업 DB › 회사소개' },
  'contact-pitch':   { label: '컨택 기업 분석·영업 방향',   effort: 'medium', where: '컨택 › 오늘 할 컨택' },
};
const EFFORTS = ['low', 'medium', 'high'];

let cfgCache = null;
let cfgAt = 0;
function normConfig(raw) {
  const f = (raw && raw.features) || {};
  const features = {};
  Object.entries(FEATURES).forEach(([k, d]) => {
    const v = f[k] || {};
    features[k] = {
      on: v.on !== false,
      model: MODELS[v.model] ? v.model : 'sonnet',
      effort: EFFORTS.includes(v.effort) ? v.effort : d.effort,
    };
  });
  return { features, monthlyCap: Math.max(0, Math.floor(Number(raw && raw.monthlyCap) || 0)) };
}
async function loadConfig() {
  if (cfgCache && Date.now() - cfgAt < 30000) return cfgCache;
  let raw = {};
  try {
    const { rows } = await pool.query(`SELECT value FROM settings WHERE key = 'ai_config'`);
    raw = rows[0] ? JSON.parse(rows[0].value || '{}') : {};
  } catch (e) { raw = {}; }
  cfgCache = normConfig(raw);
  cfgAt = Date.now();
  return cfgCache;
}

// 사용량 — 기능·모델·토큰 수만 남긴다(질문·답 내용은 남기지 않는다)
let usageReady = null;
const ensureUsage = () => usageReady || (usageReady = pool.query(`
  CREATE TABLE IF NOT EXISTS ai_usage (
    id SERIAL PRIMARY KEY, at TEXT, feature TEXT, model TEXT,
    input_tokens INTEGER, output_tokens INTEGER, ok BOOLEAN, user_email TEXT)`).catch((e) => { usageReady = null; throw e; }));
const monthStart = () => new Date().toISOString().slice(0, 7) + '-01';
async function monthCalls() {
  await ensureUsage();
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM ai_usage WHERE at >= $1`, [monthStart()]);
  return rows[0]?.n || 0;
}
async function logUsage(req, feature, model, usage, ok) {
  try {
    await ensureUsage();
    await pool.query(`INSERT INTO ai_usage (at, feature, model, input_tokens, output_tokens, ok, user_email) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [new Date().toISOString(), feature, model, usage?.input_tokens || 0, usage?.output_tokens || 0, ok, req.user?.email || '']);
  } catch (e) { /* 기록이 안 돼도 기능은 막지 않는다 */ }
}

/* 공통 호출 — 설정을 읽어 꺼진 기능·한도 초과를 막고, 모델·생각 깊이를 정하고, 쓴 양을 남긴다.
   답: 스키마에 맞춘 JSON. 실패하면 res로 바로 답하고 null */
async function askJson(req, res, feature, { content, schema, maxTokens = 8000, timeoutMsg = '시간 안에 끝나지 않았어요', tools }) {
  if (!enabled()) { res.status(503).json({ ok: false, error: 'AI가 꺼져 있어요(ANTHROPIC_API_KEY 없음)' }); return null; }
  const cfg = await loadConfig();
  const fc = cfg.features[feature];
  if (!fc.on) { res.status(503).json({ ok: false, error: `«${FEATURES[feature].label}»은 설정 › AI 설정에서 꺼져 있어요` }); return null; }
  if (cfg.monthlyCap && (await monthCalls().catch(() => 0)) >= cfg.monthlyCap) {
    res.status(429).json({ ok: false, error: `이번 달 AI 호출 한도(${cfg.monthlyCap}회)를 다 썼어요 — 설정 › AI 설정` });
    return null;
  }
  const model = MODELS[fc.model];
  const output_config = { format: { type: 'json_schema', schema } };
  if (fc.model !== 'haiku') output_config.effort = fc.effort;   // Haiku는 생각 깊이를 받지 않는다
  try {
    const r = await ai().beta.messages.create({
      model,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config,
      messages: [{ role: 'user', content }],
      ...(tools ? { tools } : {}),
    }, { timeout: 55000, maxRetries: 0 }); // Vercel 함수는 60초에 끊긴다 — 그 전에 알아듣게 실패한다
    await logUsage(req, feature, r.model || model, r.usage, r.stop_reason !== 'refusal');
    if (r.stop_reason === 'refusal') { res.status(502).json({ ok: false, error: 'AI가 답하지 않았어요' }); return null; }
    if (r.stop_reason === 'pause_turn') { res.status(504).json({ ok: false, error: timeoutMsg }); return null; }
    // 검색을 쓰면 «찾아볼게요» 같은 글이 앞에 붙는다 — 마지막 검색 결과 뒤의 글만 JSON이다
    let from = 0;
    r.content.forEach((b, i) => { if (b.type === 'web_search_tool_result' || b.type === 'server_tool_use') from = i + 1; });
    return JSON.parse(r.content.slice(from).filter((b) => b.type === 'text').map((b) => b.text).join(''));
  } catch (e) {
    // 답은 받았는데 JSON으로 못 읽은 경우는 위에서 이미 사용량을 남겼다 — 두 번 세면 월 한도가 빨리 찬다
    if (!(e instanceof SyntaxError)) await logUsage(req, feature, model, null, false);
    if (e instanceof Anthropic.APIConnectionTimeoutError) res.status(504).json({ ok: false, error: timeoutMsg });
    else if (e instanceof Anthropic.RateLimitError) res.status(429).json({ ok: false, error: 'AI 요청이 많아요 — 잠시 뒤에 다시' });
    else if (e instanceof Anthropic.AuthenticationError) res.status(503).json({ ok: false, error: 'AI 키가 맞지 않아요' });
    else if (e instanceof Anthropic.APIError) res.status(502).json({ ok: false, error: `AI 오류 (${e.status || '연결'})` });
    else res.status(500).json({ ok: false, error: e.message });
    return null;
  }
}

// 값의 모양 — 글자 종류만 남긴다(화면의 shapeOf와 같은 규칙)
const shape = (v) => String(v || '').slice(0, 40)
  .replace(/[가-힣ㄱ-ㅎㅏ-ㅣ]/g, '가').replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/[0-9]/g, '9')
  .replace(/[^가Aa9@.\-_/()+:,# ]/g, '?');

// features: 기능별 켜짐 — 화면이 꺼진 기능의 단추를 숨길 때 쓴다
router.get('/status', async (req, res) => {
  const cfg = await loadConfig();
  res.json({ ok: true, enabled: enabled(), features: Object.fromEntries(Object.entries(cfg.features).map(([k, v]) => [k, v.on])) });
});

/* 설정 › AI 설정 화면 — 기능 목록·지금 설정·이번 달 사용량 */
router.get('/config', async (req, res) => {
  try {
    const cfg = await loadConfig();
    let usage = [];
    try {
      await ensureUsage();
      const { rows } = await pool.query(`SELECT feature, COUNT(*)::int AS calls, SUM(CASE WHEN ok THEN 0 ELSE 1 END)::int AS fails,
        COALESCE(SUM(input_tokens),0)::int AS input_tokens, COALESCE(SUM(output_tokens),0)::int AS output_tokens
        FROM ai_usage WHERE at >= $1 GROUP BY feature`, [monthStart()]);
      usage = rows;
    } catch (e) { usage = []; }
    res.json({ ok: true, enabled: enabled(), month: monthStart().slice(0, 7),
      models: Object.keys(MODELS).map((k) => ({ key: k, id: MODELS[k] })),
      features: Object.entries(FEATURES).map(([k, d]) => ({ key: k, label: d.label, where: d.where, defaultEffort: d.effort })),
      config: cfg, usage });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
router.put('/config', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 고칠 수 없어요' });
  try {
    const cfg = normConfig(req.body || {});
    await pool.query(`INSERT INTO settings (key, value) VALUES ('ai_config', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(cfg)]);
    cfgCache = cfg; cfgAt = Date.now();
    res.json({ ok: true, config: cfg });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 열 맞추기 — body: { fields: [{key,label}], columns: [{header, samples:[…], filled}] }
   답: { ok, mappings: [{ header, field, reason }] } — field ''는 «맞는 칸 없음» */
router.post('/map-columns', async (req, res) => {
  const { fields, columns } = req.body || {};
  const fs = (Array.isArray(fields) ? fields : [])
    .filter((f) => f && /^[A-Za-z0-9_]{1,30}$/.test(f.key)).slice(0, 60)
    .map((f) => ({ key: f.key, label: String(f.label || '').slice(0, 40) }));
  const cs = (Array.isArray(columns) ? columns : []).slice(0, 80)
    .map((c) => ({ header: String(c.header || '').slice(0, 80), filled: Number(c.filled) || 0,
      samples: (Array.isArray(c.samples) ? c.samples : []).slice(0, 3).map(shape) }))
    .filter((c) => c.header);
  if (!fs.length || !cs.length) return res.status(400).json({ ok: false, error: '머리글이 없어요' });

  const keys = fs.map((f) => f.key);
  const schema = {
    type: 'object', additionalProperties: false, required: ['mappings'],
    properties: { mappings: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['header', 'field', 'reason'],
      properties: { header: { type: 'string' }, field: { type: 'string', enum: ['', ...keys] }, reason: { type: 'string' } },
    } } },
  };
  const prompt = [
    '행사 참가자·연락처 명단 엑셀의 열을 우리 CRM 칸에 맞춰 주세요.',
    '각 열에는 머리글과 값의 «모양»만 있습니다. 모양은 한글=가, 영문 대문자=A, 소문자=a, 숫자=9로 바꾼 것이라 실제 값은 모릅니다.',
    '- 열마다 가장 맞는 칸 하나를 고르고, 확신이 없거나 맞는 칸이 없으면 ""로 두세요.',
    '- 한 칸에 두 열을 넣지 마세요. 겹치면 더 맞는 열 하나만 고르세요.',
    '- reason은 한국어 한 줄로, 왜 그 칸인지(머리글·모양 근거)를 적으세요.',
    '',
    `우리 칸:\n${fs.map((f) => `${f.key}: ${f.label}`).join('\n')}`,
    '',
    `엑셀 열:\n${cs.map((c) => `«${c.header}» (값 있는 줄 ${c.filled}) 모양: ${c.samples.join(' | ') || '(비어 있음)'}`).join('\n')}`,
  ].join('\n');

  const out = await askJson(req, res, 'map-columns', { content: prompt, schema });
  if (!out) return;
  // 우리가 보낸 머리글·칸만, 한 칸에 한 열만 남긴다
  const headers = new Set(cs.map((c) => c.header));
  const used = new Set();
  const mappings = (out.mappings || []).filter((m) => headers.has(m.header)).map((m) => {
    const field = m.field && keys.includes(m.field) && !used.has(m.field) ? m.field : '';
    if (field) used.add(field);
    return { header: m.header, field, reason: String(m.reason || '').slice(0, 120) };
  });
  res.json({ ok: true, mappings });
});

/* 같은 회사 다른 표기 찾기 — 회사명만 보낸다(개인정보 아님)
   body: { known: [{id, ko, en}], incoming?: [이름…] }
   incoming이 있으면: 그 이름들이 known의 어느 회사와 같은지 (업로드 때)
   없으면: known 안에서 같은 회사끼리 (기업DB 정리)
   답: { ok, pairs: [{ a, b, reason, caution }] } — a는 incoming 이름 또는 known id, b는 known id */
router.post('/company-pairs', async (req, res) => {
  const { known, incoming } = req.body || {};
  const ks = (Array.isArray(known) ? known : []).slice(0, 3000)
    .map((o) => ({ id: String(o.id || '').slice(0, 60), ko: String(o.ko || '').slice(0, 80), en: String(o.en || '').slice(0, 80) }))
    .filter((o) => o.id && (o.ko || o.en));
  const inc = Array.isArray(incoming) ? [...new Set(incoming.map((x) => String(x || '').trim().slice(0, 80)).filter(Boolean))].slice(0, 500) : null;
  if (!ks.length || (inc && !inc.length)) return res.status(400).json({ ok: false, error: '회사명이 없어요' });

  const ids = ks.map((o) => o.id);
  const schema = {
    type: 'object', additionalProperties: false, required: ['pairs'],
    properties: { pairs: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['a', 'b', 'reason', 'caution'],
      properties: { a: { type: 'string' }, b: { type: 'string' }, reason: { type: 'string' }, caution: { type: 'string' } },
    } } },
  };
  const list = ks.map((o) => [o.id, o.ko, o.en].join(' | ')).join(NL);
  const rules = [
    '같은 법인을 다르게 적은 것만 고르세요: 국문/영문 표기, 약칭, 옛 이름, 띄어쓰기·오타 (예: 한국엠에스디 = MSD Korea, 엘지화학 = LG Chem).',
    '이름이 비슷해도 다른 회사면 고르지 마세요 (예: Merck KGaA와 MSD(Merck & Co.)는 다른 회사, 삼성바이오로직스와 삼성바이오에피스는 다른 회사).',
    '한국 법인과 해외 본사(예: 한국화이자제약 ↔ Pfizer Inc.)처럼 같은 그룹이지만 법인이 다를 수 있으면 고르되 caution에 그렇게 적으세요. 아니면 caution은 "".',
    '확신이 없으면 고르지 마세요. 놓치는 것보다 잘못 합치는 것이 더 나쁩니다.',
    'reason은 한국어 한 줄로 근거를 적으세요.',
  ];
  const prompt = (inc
    ? ['행사 CRM에 새로 올라온 회사명이 이미 등록된 회사와 같은 곳인지 찾아 주세요.', ...rules,
      'a에는 새 회사명을 그대로, b에는 같은 곳인 등록 회사의 id를 적으세요. 같은 곳이 없으면 넣지 마세요.',
      '', '등록된 회사 (id | 국문 | 영문):', list, '', '새로 올라온 회사명:', ...inc]
    : ['행사 CRM의 회사 목록에서 같은 회사가 두 번 등록된 쌍을 찾아 주세요.', ...rules,
      'a와 b에는 두 회사의 id를 적으세요. 가장 확실한 것부터 최대 40쌍.',
      '', '회사 (id | 국문 | 영문):', list]).join(NL);

  const out = await askJson(req, res, 'company-pairs', { content: prompt, schema, maxTokens: 16000, timeoutMsg: '기업이 많아 시간 안에 끝나지 않았어요' });
  if (!out) return;
  const incSet = new Set(inc || []);
  const seen = new Set();
  const pairs = (out.pairs || []).filter((p) => {
    if (!ids.includes(p.b)) return false;
    if (inc ? !incSet.has(p.a) : (!ids.includes(p.a) || p.a === p.b)) return false;
    const k = inc ? p.a : [p.a, p.b].sort().join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).map((p) => ({ a: p.a, b: p.b, reason: String(p.reason || '').slice(0, 160), caution: String(p.caution || '').slice(0, 160) }));
  res.json({ ok: true, pairs });
});

/* 질문으로 찾기 — 질문을 «조건표»로 바꾼다. 연락처는 보내지 않는다.
   보내는 것: 질문 문장, 행사 목록(이름·날짜), 참가 역할·카테고리·태그 이름, 국가 이름 목록, 오늘 날짜.
   거르기는 화면이 제 데이터로 한다(js/modules/db-tab.js의 aiMatches).
   body: { question, today, events:[{key,short,date}], roles:[…], cats:[{key,label}], tags:[{key,label}], countries:[…] } */
router.post('/query-plan', async (req, res) => {
  const b = req.body || {};
  const question = String(b.question || '').trim().slice(0, 300);
  if (!question) return res.status(400).json({ ok: false, error: '질문을 적어주세요' });
  const str = (v, n) => String(v || '').slice(0, n);
  const events = (Array.isArray(b.events) ? b.events : []).slice(0, 300)
    .map((e) => ({ key: str(e.key, 80), short: str(e.short, 40), date: str(e.date, 10) })).filter((e) => e.key);
  const roles = (Array.isArray(b.roles) ? b.roles : []).map((r) => str(r, 30)).filter(Boolean).slice(0, 40);
  const cats = (Array.isArray(b.cats) ? b.cats : []).map((c) => ({ key: str(c.key, 30), label: str(c.label, 30) })).filter((c) => c.key).slice(0, 30);
  const tags = (Array.isArray(b.tags) ? b.tags : []).map((t) => ({ key: str(t.key, 40), label: str(t.label, 40) })).filter((t) => t.key).slice(0, 100);
  const countries = (Array.isArray(b.countries) ? b.countries : []).map((c) => str(c, 40)).filter(Boolean).slice(0, 250);

  const list = (items) => ({ type: 'array', items });
  const en = (vals) => (vals.length ? { type: 'string', enum: vals } : { type: 'string' });
  const schema = {
    type: 'object', additionalProperties: false,
    required: ['explain', 'unsupported', 'events_any', 'events_all', 'events_none', 'roles', 'cats', 'tags', 'clevel', 'countries', 'org_keywords', 'title_keywords', 'include_left'],
    properties: {
      explain: { type: 'string' },
      unsupported: { type: 'string' },
      events_any: list(en(events.map((e) => e.key))),
      events_all: list(en(events.map((e) => e.key))),
      events_none: list(en(events.map((e) => e.key))),
      roles: list(en(roles)),
      cats: list(en(cats.map((c) => c.key))),
      tags: list(en(tags.map((t) => t.key))),
      clevel: { type: 'boolean' },
      countries: list(en(countries)),
      org_keywords: list({ type: 'string' }),
      title_keywords: list({ type: 'string' }),
      include_left: { type: 'boolean' },
    },
  };
  const prompt = [
    '행사 CRM의 연락처 검색 질문을 아래 조건표로 바꿔 주세요. 조건은 모두 «그리고»로 겹칩니다. 쓰지 않는 조건은 빈 목록·false로 두세요.',
    '- events_any: 이 행사들 중 하나라도 참가한 사람. events_all: 이 행사들에 모두 참가한 사람(«둘 다», «모두», «연속»). events_none: 이 행사들에는 참가하지 않은 사람.',
    '- roles: 참가 역할. events_any·events_all이 있으면 그 행사에서의 역할, 없으면 어느 행사에서든 그 역할.',
    '- «기업 담당자», «참가사», «전시사», «부스»는 카테고리 exhibitor(전시참가기업)를 뜻합니다. «연사»는 speaker, «후원사»는 sponsor.',
    '- cats: 연락처 카테고리. tags: 태그. clevel: 대표·임원(C-level)만.',
    '- countries: 국가(목록에 있는 이름만). org_keywords / title_keywords: 기업명·직함에 들어갈 낱말(하나라도 맞으면). 국문·영문 표기를 함께 넣으세요(예: 대표, CEO).',
    '- include_left: 퇴사자도 포함할지. 질문에 없으면 false.',
    '- «작년», «올해», «최근» 같은 말은 오늘 날짜와 행사 날짜로 풀어서 행사를 고르세요. «BIO KOREA», «KIC»처럼 행사 이름 일부만 말하면 해당하는 행사를 모두 고르세요.',
    '- 이 조건표로 표현할 수 없는 부분(예: 회신 여부, 메일 내용, 연사료)은 unsupported에 한국어로 적고 나머지만 바꾸세요. 없으면 "". 이 칸과 explain에는 events_any 같은 칸 이름을 쓰지 말고 사람이 읽는 말로 적으세요.',
    '- explain: 어떻게 해석했는지 한국어 한 줄 (예: «2025년 KIC 행사 연사 중 2026년 행사에 없는 미국 사람»).',
    '',
    `오늘: ${str(b.today, 10)}`,
    `행사 (key | 약칭 | 날짜):${NL}${events.map((e) => [e.key, e.short, e.date].join(' | ')).join(NL)}`,
    `참가 역할: ${roles.join(', ')}`,
    `카테고리 (key | 이름): ${cats.map((c) => `${c.key}=${c.label}`).join(', ')}`,
    `태그 (key | 이름): ${tags.map((t) => `${t.key}=${t.label}`).join(', ')}`,
    `국가: ${countries.join(', ')}`,
    '',
    `질문: ${question}`,
  ].join(NL);

  const plan = await askJson(req, res, 'query-plan', { content: prompt, schema });
  if (!plan) return;
  res.json({ ok: true, plan });
});

/* 기업 질문으로 찾기 — 위와 같은 방식, 기업DB용 조건표.
   보내는 것: 질문, 행사 목록, 행사 역할·기업 종류·업종·국가 이름. 기업명·금액은 보내지 않는다.
   거르기는 화면(js/modules/company-tab.js의 coAiMatches)이 한다.
   body: { question, today, events, roles, kinds:[{key,label}], sectors:[…], countries:[…] } */
router.post('/org-query-plan', async (req, res) => {
  const b = req.body || {};
  const question = String(b.question || '').trim().slice(0, 300);
  if (!question) return res.status(400).json({ ok: false, error: '질문을 적어주세요' });
  const str = (v, n) => String(v || '').slice(0, n);
  const events = (Array.isArray(b.events) ? b.events : []).slice(0, 300)
    .map((e) => ({ key: str(e.key, 80), short: str(e.short, 40), date: str(e.date, 10) })).filter((e) => e.key);
  const strs = (a, n, m) => (Array.isArray(a) ? a : []).map((x) => str(x, n)).filter(Boolean).slice(0, m);
  const roles = strs(b.roles, 30, 40);
  const kinds = (Array.isArray(b.kinds) ? b.kinds : []).map((k) => ({ key: str(k.key, 30), label: str(k.label, 30) })).filter((k) => k.key).slice(0, 20);
  const sectors = strs(b.sectors, 40, 300);
  const countries = strs(b.countries, 40, 250);

  const list = (items) => ({ type: 'array', items });
  const en = (vals) => (vals.length ? { type: 'string', enum: vals } : { type: 'string' });
  const evKeys = events.map((e) => e.key);
  const schema = {
    type: 'object', additionalProperties: false,
    required: ['explain', 'unsupported', 'events_any', 'events_all', 'events_none', 'roles', 'kinds', 'sectors', 'countries',
      'name_keywords', 'product_keywords', 'unpaid', 'overdue'],
    properties: {
      explain: { type: 'string' },
      unsupported: { type: 'string' },
      events_any: list(en(evKeys)),
      events_all: list(en(evKeys)),
      events_none: list(en(evKeys)),
      roles: list(en(roles)),
      kinds: list(en(kinds.map((k) => k.key))),
      sectors: list(en(sectors)),
      countries: list(en(countries)),
      name_keywords: list({ type: 'string' }),
      product_keywords: list({ type: 'string' }),
      unpaid: { type: 'boolean' },
      overdue: { type: 'boolean' },
    },
  };
  const prompt = [
    '행사 CRM의 기업 검색 질문을 아래 조건표로 바꿔 주세요. 조건은 모두 «그리고»로 겹칩니다. 쓰지 않는 조건은 빈 목록·false로 두세요.',
    '- events_any: 이 행사들 중 하나라도 참가한 기업. events_all: 모두 참가한 기업(«둘 다», «연속»). events_none: 참가하지 않은 기업.',
    '- roles: 행사에서의 역할(예: 전시참가기업, 시공사, 스폰서). 행사 조건이 있으면 그 행사에서의 역할.',
    '- kinds: 기업 종류. sectors: 업종(목록에 있는 이름만). countries: 국가(목록에 있는 이름만).',
    '- name_keywords: 기업명에 들어갈 낱말, product_keywords: 전시 품목·소개에 들어갈 낱말(하나라도 맞으면). 국문·영문을 함께 넣으세요.',
    '- unpaid: 청구했는데 아직 다 받지 못한 돈(미납·미수금·잔금)이 있는 기업. 행사 조건이 있으면 그 행사의 청구만 봅니다.',
    '- overdue: 납부 기한이 지난 미납이 있는 기업(«연체», «기한 지난»).',
    '- «전시 참가 기업», «참가사», «전시사»는 역할 전시참가기업 또는 기업 종류 전시참가기업입니다 — 행사 조건이 있으면 역할로, 없으면 종류로 거세요.',
    '- «작년», «올해»는 오늘 날짜와 행사 날짜로 풀고, «KIC»처럼 이름 일부만 말하면 해당 행사를 모두 고르세요.',
    '- 표현할 수 없는 부분은 unsupported에 한국어로 적고 나머지만 바꾸세요. 없으면 "". explain과 unsupported에는 칸 이름(events_any 등)을 쓰지 말고 사람이 읽는 말로.',
    '- explain: 어떻게 해석했는지 한국어 한 줄.',
    '',
    `오늘: ${str(b.today, 10)}`,
    `행사 (key | 약칭 | 날짜):${NL}${events.map((e) => [e.key, e.short, e.date].join(' | ')).join(NL)}`,
    `행사 역할: ${roles.join(', ')}`,
    `기업 종류 (key=이름): ${kinds.map((k) => `${k.key}=${k.label}`).join(', ')}`,
    `업종: ${sectors.join(', ')}`,
    `국가: ${countries.join(', ')}`,
    '',
    `질문: ${question}`,
  ].join(NL);

  const plan = await askJson(req, res, 'org-query-plan', { content: prompt, schema });
  if (!plan) return;
  res.json({ ok: true, plan });
});

/* 기업 국가·업종 추천 — 국가가 비었거나 업종이 «미정»인 기업
   보내는 것: 기업명(국문·영문), 웹사이트, 전시 품목·소개 앞부분, 지금 업종. 사람 정보는 보내지 않는다.
   body: { orgs:[{id, ko, en, web, about, sectors, wantCountry, sectorChoices:[업종 이름…]}], countries:[국가 이름…] }
   답: { ok, items:[{ id, country, sector, sure, reason }] } — 고를 수 없으면 ''. 저장은 화면에서 사람이 고른 것만 */
router.post('/org-enrich', async (req, res) => {
  const b = req.body || {};
  const str = (v, n) => String(v || '').slice(0, n);
  const countries = (Array.isArray(b.countries) ? b.countries : []).map((c) => str(c, 40)).filter(Boolean).slice(0, 300);
  const orgs = (Array.isArray(b.orgs) ? b.orgs : []).slice(0, 80).map((o) => ({
    id: str(o.id, 60), ko: str(o.ko, 80), en: str(o.en, 80), web: str(o.web, 80), about: str(o.about, 160),
    sectors: str(o.sectors, 80), wantCountry: !!o.wantCountry,
    sectorChoices: (Array.isArray(o.sectorChoices) ? o.sectorChoices : []).map((s) => str(s, 40)).filter(Boolean).slice(0, 60),
  })).filter((o) => o.id && (o.ko || o.en) && (o.wantCountry || o.sectorChoices.length));
  if (!orgs.length) return res.status(400).json({ ok: false, error: '추천할 기업이 없어요' });

  const schema = {
    type: 'object', additionalProperties: false, required: ['items'],
    properties: { items: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['id', 'country', 'sector', 'sure', 'reason'],
      properties: { id: { type: 'string' }, country: { type: 'string' }, sector: { type: 'string' }, sure: { type: 'boolean' }, reason: { type: 'string' } },
    } } },
  };
  const prompt = [
    '행사 CRM의 기업 목록입니다. 기업마다 빠진 국가와 업종을 채워 주세요.',
    '- country: «국가 필요»인 기업만. 본사 국가를 아래 국가 목록의 이름 그대로 적으세요. 한국어 이름이나 .kr 웹사이트, ㈜·주식회사가 붙은 회사는 대개 대한민국입니다. 모르면 "".',
    '- sector: «업종 후보»가 있는 기업만. 그 후보 중 하나를 그대로 적으세요. 이름·품목으로 판단이 안 되면 "".',
    '- 필요 없는 칸은 ""로 두세요.',
    '- sure: 잘 알려진 회사이거나 이름·품목만으로 분명하면 true, 짐작이면 false.',
    '- reason: 한국어 한 줄 근거.',
    '',
    `국가 목록: ${countries.join(', ')}`,
    '',
    '기업:',
    ...orgs.map((o) => [
      `[${o.id}] ${[o.ko, o.en].filter(Boolean).join(' / ')}`,
      o.web ? `웹: ${o.web}` : '',
      o.about ? `품목·소개: ${o.about}` : '',
      o.sectors ? `지금 업종: ${o.sectors}` : '',
      o.wantCountry ? '국가 필요' : '',
      o.sectorChoices.length ? `업종 후보: ${o.sectorChoices.join(', ')}` : '',
    ].filter(Boolean).join(' · ')),
  ].join(NL);

  const out = await askJson(req, res, 'org-enrich', { content: prompt, schema, maxTokens: 16000 });
  if (!out) return;
  const byId = new Map(orgs.map((o) => [o.id, o]));
  const cset = new Set(countries);
  const items = (out.items || []).filter((it) => byId.has(it.id)).map((it) => {
    const o = byId.get(it.id);
    return {
      id: it.id,
      country: o.wantCountry && cset.has(it.country) ? it.country : '',
      sector: o.sectorChoices.includes(it.sector) ? it.sector : '',
      sure: !!it.sure,
      reason: String(it.reason || '').slice(0, 160),
    };
  }).filter((it) => it.country || it.sector);
  res.json({ ok: true, items });
});

/* 연사 상황 상담 — «발표자료 파일이 깨져서 다시 받아야 해» 같은 질문에 할 일을 답한다.
   메일 본문·이름·메일 주소·제목은 보내지 않는다(메일 제목에 이름이 들어간다).
   보내는 것: 질문, 역할·섭외 상태·언어, 연락 단계(이름·끝났는지·지금 단계·마감), 남은 일 이름,
   최근 기록의 날짜·방향·단계 이름. 화면이 답의 단추(action)를 실제 기능에 잇는다.
   body: { question, today, lang, roles, status, steps:[{key,label,applies,done,current,resend,since,due,undoable}],
           remind, pending:[{label,when,due}], logs:[{date,dir,step,channel}] } */
const SPEAKER_CRM_GUIDE = [
  '우리 CRM(행사 연사 관리)에서 담당자가 할 수 있는 일:',
  '- 연락 단계: 행사마다 초청·가이드 발송 → 참석 회신 받기 → 자료 받기 → 참가 확정 → 숙박·항공 안내 → 발표자료 받기 → 감사 메일 순서(행사가 단계를 더하거나 끌 수 있다). 지금 할 일은 해당되면서 안 끝난 첫 단계.',
  '- «✉ 메일 초안 만들기»(action=mail, arg=단계 key): 그 단계의 메일 양식이 채워진 초안을 연다. 다른 단계의 메일도 같은 단추로 다시 보낼 수 있다. 자료 받기 단계는 이미 요청을 보냈으면 자동으로 «독촉» 문구가 된다.',
  '- «📨 여러 연사에게»(action=bulk, arg=단계 key): 같은 단계 메일을 그 단계 차례인 연사들에게 한 번에.',
  '- «↶ 이전 단계로»(action=undo, arg=단계 key): 날짜를 찍어 끝나는 단계(초청 발송·참석 회신·참가 확정)를 안 한 것으로 되돌린다. 보낸 메일 기록은 남는다. undoable=true인 단계만 된다.',
  '- 자료를 받았다고 표시한 칸을 다시 «안 받음»으로 돌리면 자료 받기 단계가 다시 열린다 — 그 자료가 있는 탭(action=tab)에서 칸을 고친다. 탭: basic(기본: 소속·사진·동의서), bio(이력: 약력·CV), talk(발제: 제목·초록·발표자료), offer(제공사항: 연사료·숙박·항공), bank(계좌·여권).',
  '- «✎ 단계 편집»(action=editflow): 행사 전체의 단계를 고친다. 기본 단계에 «기준일»을 적으면 그 단계를 이미 받은 연사에게 «다시 보내기»가 걸린다(일정·장소가 바뀌어 모두에게 다시 알려야 할 때). 일정 변경 안내 같은 단계를 새로 더할 수도 있다.',
  '- 받은 메일·통화는 연사 «메일함» 탭에 기록으로 남는다.',
].join(NL);
router.post('/speaker-advice', async (req, res) => {
  const b = req.body || {};
  const str = (v, n) => String(v || '').slice(0, n);
  const question = str(b.question, 500).trim();
  if (!question) return res.status(400).json({ ok: false, error: '상황을 적어주세요' });
  const steps = (Array.isArray(b.steps) ? b.steps : []).slice(0, 20).map((s) => ({
    key: str(s.key, 40), label: str(s.label, 40), applies: !!s.applies, done: !!s.done, current: !!s.current,
    resend: !!s.resend, since: str(s.since, 10), due: str(s.due, 10), undoable: !!s.undoable,
  })).filter((s) => s.key);
  const pending = (Array.isArray(b.pending) ? b.pending : []).slice(0, 20).map((p) => ({ label: str(p.label, 30), when: str(p.when, 10), due: str(p.due, 10) }));
  const logs = (Array.isArray(b.logs) ? b.logs : []).slice(0, 15).map((l) => ({ date: str(l.date, 10), dir: str(l.dir, 6), step: str(l.step, 40), channel: str(l.channel, 10) }));
  const TABS = ['basic', 'bio', 'talk', 'offer', 'bank'];
  const stepKeys = steps.map((s) => s.key);

  const schema = {
    type: 'object', additionalProperties: false, required: ['summary', 'todo', 'caution'],
    properties: {
      summary: { type: 'string' },
      todo: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['text', 'action', 'arg'],
        properties: {
          text: { type: 'string' },
          action: { type: 'string', enum: ['none', 'mail', 'bulk', 'undo', 'tab', 'editflow'] },
          arg: { type: 'string' },
        },
      } },
      caution: { type: 'string' },
    },
  };
  const when = { now: '지금 받을 것', later: '다음에 받을 것', ours: '우리가 할 일', nice: '있으면 좋음' };
  const prompt = [
    '행사 사무국 담당자가 연사 한 명에 대해 상황을 물어봅니다. 이 CRM에서 무엇을 어떤 순서로 하면 되는지 답해 주세요.',
    '',
    SPEAKER_CRM_GUIDE,
    '',
    '답하는 법:',
    '- summary: 한두 문장으로 결론(예: «자료 받기를 다시 열고 발표자료 재요청 메일을 보내면 됩니다»).',
    '- todo: 할 일을 순서대로 2~5개. 각 줄은 한국어 한 문장. 그 줄에 맞는 단추가 있으면 action과 arg(단계 key 또는 탭)를 적고, 사람이 직접 할 일(전화, 파일 확인 등)이면 action=none, arg="".',
    '- 아래 연사 상태에 실제로 있는 단계 key만 쓰세요. undo는 undoable=true인 단계에만.',
    '- caution: 실수하기 쉬운 점이 있으면 한 줄(예: 다른 연사에게도 같은 문제가 있는지 확인). 없으면 "".',
    '- 이 연사의 이름이나 메일 내용은 모릅니다. 상태만 보고 답하세요.',
    '',
    `오늘: ${str(b.today, 10)}`,
    `역할: ${(Array.isArray(b.roles) ? b.roles : []).map((r) => str(r, 20)).join(', ') || '(미배정)'} · 섭외 상태: ${str(b.status, 20) || '-'} · 메일 언어: ${str(b.lang, 10) || '국문'}`,
    `연락 단계 (key | 이름 | 상태):${NL}${steps.map((s) => [s.key, s.label,
      !s.applies ? '해당 없음' : s.current ? '지금 할 일' : s.done ? '끝남' : '아직',
      s.resend ? `다시 보내기(기준일 ${s.since})` : '', s.due ? `마감 ${s.due}` : '', s.undoable ? 'undoable' : ''].filter(Boolean).join(' | ')).join(NL)}`,
    b.remind ? '자료 요청 메일을 이미 보냈고 아직 덜 받음(다음 자료 메일은 독촉).' : '',
    `남은 일: ${pending.map((p) => `${p.label}(${when[p.when] || p.when}${p.due ? `, 마감 ${p.due}` : ''})`).join(', ') || '없음'}`,
    `최근 기록 (날짜 | 방향 | 단계 | 채널):${NL}${logs.map((l) => [l.date, l.dir, l.step || '-', l.channel].join(' | ')).join(NL) || '없음'}`,
    '',
    `상황: ${question}`,
  ].filter((x) => x !== '').join(NL);

  const out = await askJson(req, res, 'speaker-advice', { content: prompt, schema });
  if (!out) return;
  // 단추는 실제로 있는 단계·탭에만 — 아니면 글만 남긴다
  const todo = (out.todo || []).slice(0, 6).map((t) => {
    let { action, arg } = t;
    const okArg = action === 'tab' ? TABS.includes(arg)
      : ['mail', 'bulk'].includes(action) ? stepKeys.includes(arg)
      : action === 'undo' ? steps.some((s) => s.key === arg && s.undoable)
      : true;
    if (!okArg) { action = 'none'; arg = ''; }
    if (action === 'none' || action === 'editflow') arg = '';
    return { text: String(t.text || '').slice(0, 300), action, arg };
  });
  res.json({ ok: true, summary: String(out.summary || '').slice(0, 400), todo, caution: String(out.caution || '').slice(0, 300) });
});

/* 전시 참가사 상황 상담 — 연사 상담(/speaker-advice)과 같은 틀, 전시용 기능 설명·단추.
   회사명·담당자·금액·메일 제목·본문은 보내지 않는다. 진행 항목의 상태, 정산 «상태»(미입금 등),
   메일 단계별 차례, 기록의 날짜·방향·종류만 보낸다.
   body: { question, today, lang, cancelled, boothType, selfBuild, bookOnly, steps:[{key,label,state,due,tab}],
           settle:{state,due,overdue}, tax, inquiries, mails:[{key,label,state}], logs:[{date,dir,kind}] } */
const EXH_CRM_GUIDE = [
  '우리 CRM(전시 참가사 관리)에서 담당자가 할 수 있는 일:',
  '- 진행 항목: 매뉴얼 발송 → 매뉴얼 회신 → 신청서 → 부스 배정 → (독립부스면) 부스 도면 → 인보이스 → 세금계산서 → 입금 → 그래픽 → 기본 시공 → 도록 → 현장. 항목마다 done/todo/warn(마감 지남·확인 필요)/part/na.',
  '- 드로어 탭(action=tab): contact(담당자), apply(신청항목: 신청서·누락 항목), progress(진행: 매뉴얼·부스 배정·기본시공·현장 날짜 찍기/지우기), billing(정산: 인보이스 발행·재발행·무효, 세금계산서, 입금 기록, 완납 처리), graphic(그래픽 단계), book(프로그램북·도록), logs(문의·기록: 문의 답변·메모), box(메일함), mail(메일 쓰기).',
  '- «메일 초안»(action=mail, arg=메일 단계 key): 그 단계 문구가 채워진 메일 쓰기를 연다. 이미 보낸 단계도 다시 보낼 수 있다. «note»는 자유 안내.',
  '- «메일 단계 편집»(action=mailedit, arg=메일 단계 key 또는 ""): 행사 전체의 단계 문구를 고치거나 «다시 보내기 묶음»을 열어 여러 기업에 다시 보낼 대상을 정한다.',
  '- 인보이스 금액이 틀리면 정산 탭에서 기존 인보이스를 무효 처리하고 새로 발행한 뒤 다시 보낸다. 입금은 정산 탭에 기록한다.',
  '- 날짜로 끝나는 항목(매뉴얼 발송·회신, 부스 배정, 현장 등)은 진행 탭에서 날짜를 지워 되돌린다.',
].join(NL);
router.post('/exh-advice', async (req, res) => {
  const b = req.body || {};
  const str = (v, n) => String(v || '').slice(0, n);
  const question = str(b.question, 500).trim();
  if (!question) return res.status(400).json({ ok: false, error: '상황을 적어주세요' });
  const TABS = ['contact', 'apply', 'progress', 'billing', 'graphic', 'book', 'logs', 'box', 'mail'];
  const steps = (Array.isArray(b.steps) ? b.steps : []).slice(0, 20).map((s) => ({
    key: str(s.key, 40), label: str(s.label, 30), state: str(s.state, 10), due: str(s.due, 10), tab: TABS.includes(s.tab) ? s.tab : '',
  }));
  const mails = (Array.isArray(b.mails) ? b.mails : []).slice(0, 30).map((m) => ({ key: str(m.key, 40), label: str(m.label, 40), state: str(m.state, 10) })).filter((m) => m.key);
  const logs = (Array.isArray(b.logs) ? b.logs : []).slice(0, 15).map((l) => ({ date: str(l.date, 10), dir: str(l.dir, 6), kind: str(l.kind, 40) }));
  const settle = b.settle || {};
  const mailKeys = mails.map((m) => m.key);

  const schema = {
    type: 'object', additionalProperties: false, required: ['summary', 'todo', 'caution'],
    properties: {
      summary: { type: 'string' },
      todo: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['text', 'action', 'arg'],
        properties: { text: { type: 'string' }, action: { type: 'string', enum: ['none', 'mail', 'tab', 'mailedit'] }, arg: { type: 'string' } },
      } },
      caution: { type: 'string' },
    },
  };
  const ST = { done: '끝남', todo: '아직', warn: '확인 필요·마감 지남', part: '일부', na: '해당 없음' };
  const MST = { due: '보낼 차례', late: '마감 지남·재발송', resend: '다시 보낼 차례', sent: '보냄·기다림', done: '끝남', na: '해당 없음', free: '자유' };
  const prompt = [
    '행사 사무국 담당자가 전시 참가사 한 곳에 대해 상황을 물어봅니다. 이 CRM에서 무엇을 어떤 순서로 하면 되는지 답해 주세요.',
    '',
    EXH_CRM_GUIDE,
    '',
    '답하는 법:',
    '- summary: 한두 문장 결론.',
    '- todo: 할 일 2~5개를 순서대로, 각 한국어 한 문장. 맞는 단추가 있으면 action·arg(메일 단계 key 또는 탭 key), 사람이 직접 할 일이면 action=none, arg="".',
    '- 아래에 실제로 있는 메일 단계 key·탭만 쓰세요.',
    '- caution: 실수하기 쉬운 점 한 줄, 없으면 "".',
    '- 이 회사의 이름·금액·메일 내용은 모릅니다. 상태만 보고 답하세요.',
    '',
    `오늘: ${str(b.today, 10)}`,
    `참가 상태: ${b.cancelled ? '취소' : '참가'} · 부스 종류: ${str(b.boothType, 30) || '-'}${b.selfBuild ? '(독립부스)' : ''}${b.bookOnly ? ' · 도록만 참가' : ''} · 메일 언어: ${str(b.lang, 10) || '국문'}`,
    `진행 항목 (key | 이름 | 상태 | 마감 | 다루는 탭):${NL}${steps.map((s) => [s.key, s.label, ST[s.state] || s.state, s.due || '-', s.tab || '-'].join(' | ')).join(NL)}`,
    `정산: ${str(settle.state, 10) || '-'}${settle.overdue ? ' · 입금 기한 지남' : ''}${settle.due ? ` · 기한 ${str(settle.due, 10)}` : ''} · 세금계산서: ${str(b.tax, 10) || '-'} · 답 안 한 문의: ${Number(b.inquiries) || 0}건`,
    `메일 단계 (key | 이름 | 차례):${NL}${mails.map((m) => [m.key, m.label, MST[m.state] || m.state].join(' | ')).join(NL)}`,
    `최근 기록 (날짜 | 방향 | 종류):${NL}${logs.map((l) => [l.date, l.dir, l.kind].join(' | ')).join(NL) || '없음'}`,
    '',
    `상황: ${question}`,
  ].join(NL);

  const out = await askJson(req, res, 'exh-advice', { content: prompt, schema });
  if (!out) return;
  const todo = (out.todo || []).slice(0, 6).map((t) => {
    let { action, arg } = t;
    const ok = action === 'tab' ? TABS.includes(arg)
      : action === 'mail' ? mailKeys.includes(arg)
      : action === 'mailedit' ? (!arg || mailKeys.includes(arg))
      : true;
    if (!ok) { action = 'none'; arg = ''; }
    if (action === 'none') arg = '';
    return { text: String(t.text || '').slice(0, 300), action, arg };
  });
  res.json({ ok: true, summary: String(out.summary || '').slice(0, 400), todo, caution: String(out.caution || '').slice(0, 300) });
});

/* 메일 초안 — 상황에 맞는 제목·본문을 «변수가 든 틀»로 쓴다.
   이름·소속·메일 주소·받은 메일 본문은 보내지 않는다(2026-10-08 결정). 사람 자리는 {호칭}·{기업}
   같은 변수로 남기고, 화면이 실제 값을 넣는다. 회신도 같다 — 받은 메일 본문 대신 «회신»이라는
   사실과 직원의 지시만 보낸다.
   보내는 것: 파트(conf·exh), 언어, 연락 단계 이름·설명·그 단계의 기존 틀(변수 양식),
   상태(역할·국내외·남은 자료·마감 같은 짧은 줄), 공개 행사 정보, 직원 지시, 쓸 수 있는 변수 이름.
   body: { part, lang:'ko'|'en'|'both', reply, step:{label,desc,subject_ko,body_ko,subject_en,body_en},
           state:[문자열], event:{name,date,venue}, instruction, vars:[변수 이름] } */
// 지시에 섞여 들어온 메일 주소·전화번호는 서버에서도 지운다
const scrub = (v) => String(v || '')
  .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[메일 주소]')
  .replace(/\+?\d{2,4}[\s.-]\d{3,4}[\s.-]\d{4}/g, '[번호]');   // 010-1234-5678 꼴 — 날짜(2026-10-16)는 남긴다
router.post('/mail-draft', async (req, res) => {
  const b = req.body || {};
  const str = (v, n) => scrub(String(v || '').slice(0, n));
  const part = b.part === 'exh' ? 'exh' : 'conf';
  const lang = ['ko', 'en', 'both'].includes(b.lang) ? b.lang : 'ko';
  const st = b.step || {};
  const vars = (Array.isArray(b.vars) ? b.vars : []).map((v) => String(v || '').replace(/[{}]/g, '').slice(0, 20)).filter(Boolean).slice(0, 40);
  const state = (Array.isArray(b.state) ? b.state : []).slice(0, 20).map((x) => str(x, 200)).filter(Boolean);
  const ev = b.event || {};
  const instruction = str(b.instruction, 800).trim();
  const who = part === 'exh' ? '전시 참가기업 담당자' : '컨퍼런스 연사';
  const nameVar = part === 'exh' ? '{담당자}' : '{호칭}';
  const meVar = part === 'exh' ? '{보내는사람}' : '{담당자}';

  const want = lang === 'both' ? ['ko', 'en'] : [lang];
  const schema = {
    type: 'object', additionalProperties: false, required: ['subject_ko', 'body_ko', 'subject_en', 'body_en', 'note'],
    properties: { subject_ko: { type: 'string' }, body_ko: { type: 'string' }, subject_en: { type: 'string' }, body_en: { type: 'string' }, note: { type: 'string' } },
  };
  const prompt = [
    `행사 사무국 담당자가 ${who}에게 보낼 메일${b.reply ? ' 회신' : ''}을 씁니다. 제목과 본문 초안을 써 주세요.`,
    '',
    '규칙:',
    `- 받는 사람·회사 이름은 모릅니다. 이름 자리에는 반드시 아래 변수만 쓰세요(중괄호 그대로). 받는 사람 부르기는 ${nameVar}, 우리 쪽 서명은 ${meVar}.`,
    `- 쓸 수 있는 변수: ${vars.map((v) => `{${v}}`).join(' ') || '(없음)'}. 목록에 없는 변수나 다른 괄호 표기는 만들지 마세요.`,
    '- 지어내지 마세요: 날짜·금액·시간·장소·링크는 아래에 주어졌거나 변수로 대신할 수 있을 때만 씁니다. 모르는 값이 꼭 필요하면 본문에 [확인 필요: 무엇] 으로 남기고 note에 적습니다.',
    '- 국문은 공손한 비즈니스 메일(«안녕하십니까. {행사} 사무국 … 입니다»로 시작, «감사합니다.»로 맺음). 영문은 간결한 비즈니스 영어(Dear …, / Best regards,).',
    '- 본문은 짧은 문단과 «■ 소제목», «- 항목» 정도만. 마크다운 굵게·표는 쓰지 않습니다.',
    `- 이번에 쓸 언어: ${want.map((l) => (l === 'ko' ? '국문' : '영문')).join('·')}. 쓰지 않는 언어의 subject·body는 ""로 둡니다.`,
    b.reply ? '- 회신입니다: 제목은 ""로 두세요(화면이 «Re: 원래 제목»을 씁니다). 받은 메일 내용은 모르니, 직원 지시를 따라 답하는 말만 씁니다.' : '',
    '- 아래 «기존 틀»이 있으면 그 말투와 구성을 따르되 지시에 맞게 고칩니다.',
    '- note: 직원이 보내기 전에 확인할 점 한두 줄. 없으면 "".',
    '',
    `행사: ${str(ev.name, 120) || '{행사}'}${ev.date ? ` · ${str(ev.date, 60)}` : ''}${ev.venue ? ` · ${str(ev.venue, 80)}` : ''}`,
    st.label ? `메일 종류(연락 단계): ${str(st.label, 60)}${st.desc ? ` — ${str(st.desc, 200)}` : ''}` : '메일 종류: 자유 안내',
    state.length ? `받는 쪽 상태:${NL}${state.map((x) => `- ${x}`).join(NL)}` : '',
    st.subject_ko || st.body_ko ? `기존 틀(국문):${NL}제목: ${str(st.subject_ko, 200)}${NL}${str(st.body_ko, 3000)}` : '',
    st.subject_en || st.body_en ? `기존 틀(영문):${NL}Subject: ${str(st.subject_en, 200)}${NL}${str(st.body_en, 3000)}` : '',
    '',
    `직원 지시: ${instruction || '(없음 — 이 단계에 맞는 기본 안내로)'}`,
  ].filter((x) => x !== '').join(NL);

  const out = await askJson(req, res, 'mail-draft', { content: prompt, schema });
  if (!out) return;
  const cut = (v, n) => String(v || '').slice(0, n);
  res.json({ ok: true,
    subject_ko: want.includes('ko') ? cut(out.subject_ko, 300) : '', body_ko: want.includes('ko') ? cut(out.body_ko, 8000) : '',
    subject_en: want.includes('en') ? cut(out.subject_en, 300) : '', body_en: want.includes('en') ? cut(out.body_en, 8000) : '',
    note: cut(out.note, 400) });
});

/* 업체 소개서 PDF 요약 — 받은 소개서·견적서를 읽어 기업 «회사소개»를 채운다.
   다른 기능과 달리 문서 내용을 그대로 보낸다(2026-10-26 사용자 결정: 업체가 돌리는
   소개서는 공개 홍보물이라 괜찮다). 화면이 PDF를 쪽마다 JPEG로 바꿔 보낸다 —
   PDF 원본(4MB 넘음)은 Vercel 요청 한도(4.5MB)에 걸린다.
   body: { name, files:[{ name, pages:[base64 JPEG…] }] }
   답: { ok, intro, phone, email, website, address, products } — 모르는 칸은 '' */
router.post('/org-pdf-summary', async (req, res) => {
  const b = req.body || {};
  const files = (Array.isArray(b.files) ? b.files : []).slice(0, 5).map((f) => ({
    name: String(f.name || '').slice(0, 120),
    pages: (Array.isArray(f.pages) ? f.pages : []).filter((p) => typeof p === 'string' && /^[A-Za-z0-9+/=]+$/.test(p)),
  })).filter((f) => f.pages.length);
  const total = files.reduce((n, f) => n + f.pages.length, 0);
  if (!total) return res.status(400).json({ ok: false, error: '읽을 쪽이 없어요' });
  if (total > 30) return res.status(400).json({ ok: false, error: '한 번에 30쪽까지만 읽어요' });

  const keys = ['intro', 'phone', 'email', 'website', 'address', 'products'];
  const schema = {
    type: 'object', additionalProperties: false, required: keys,
    properties: Object.fromEntries(keys.map((k) => [k, { type: 'string' }])),
  };
  const content = [];
  files.forEach((f) => {
    content.push({ type: 'text', text: `── 파일: ${f.name} (${f.pages.length}쪽) ──` });
    f.pages.forEach((p) => content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p } }));
  });
  content.push({ type: 'text', text: [
    `행사 운영대행사 CRM입니다. 위는 업체 «${String(b.name || '').slice(0, 80)}»가 보낸 소개서·견적서 쪽 이미지입니다.`,
    '우리가 나중에 발주를 검토할 때 볼 «회사소개»를 한국어로 요약해 주세요.',
    '- intro: «■ 항목: 내용» 꼴 줄 4~7개. 회사(무엇을 하는 곳, 인증·수상), 주요 제품·소재, 가격(규격별 단가 그대로, VAT 포함 여부가 없으면 «VAT 확인 필요»), 서비스·옵션, 할인 조건, 문의처 순서로. 문서에 없는 항목은 빼세요. 홍보 문구는 빼고 사실·숫자만.',
    '- phone·email·website·address: 문서에 적힌 회사 대표 연락처. 없으면 "".',
    '- products: 취급 품목을 쉼표로 짧게(예: 친환경 현수막, X배너). 없으면 "".',
    '- 문서에 없는 내용을 짐작해 넣지 마세요.',
  ].join(NL) });

  const out = await askJson(req, res, 'org-pdf-summary', { content: content, schema, timeoutMsg: '시간 안에 끝나지 않았어요 — 쪽 수를 줄여 보세요' });
  if (!out) return;
  res.json({ ok: true, ...Object.fromEntries(keys.map((k) => [k, String(out[k] || '').trim().slice(0, k === 'intro' ? 3000 : 300)])) });
});

/* 컨택 기업 분석·영업 방향 — 이 회사는 어떤 곳이고 이 차수 목표로 어떻게 다가갈지.
   보내는 것: 회사 정보(이름·국가·종류·업종·웹·품목·회사소개), 참가 이력(행사 이름·역할),
   이 차수(행사·차수 이름·채널·목표), 연락 기록의 날짜·채널·반응과 메모(메일 주소·번호는 지운다).
   담당자 이름·전화·메일은 보내지 않는다. 회사명으로 웹 검색을 한다(최대 2번, 2026-11-30 요청).
   body: { org:{ko,en,country,kind,sectors,website,products,intro}, history:[{event,roles}],
           round:{event,date,name,channel,goal}, attempts:[{date,channel,reaction,note}], today } */
// 업계마다 누가 중요한가 — 영업 방향을 잡을 때 «누구에게·무엇을» 기준
const PITCH_GUIDE = [
  '업계별로 이 회사에게 중요한 상대(= 우리 행사에서 만나게 해 줄 수 있는 사람·기관):',
  '- 이벤트·공연·연출 업계(이벤트사, 공연기획, 영상·조명·무대 연출): 예술감독·연출감독·총감독 같은 크리에이티브 결정권자가 중요. 이들과 만날 자리, 작업을 보여 줄 무대·쇼케이스를 강조.',
  '- 행사 대행사(PCO·이벤트 대행·전시 대행): 발주처인 공공기관·지자체·공기업·협회가 중요. 발주 담당자와 만날 기회, 공공 행사 수주 레퍼런스를 강조.',
  '- 서비스·장비·공급 업체(시공, 렌탈, 인쇄·제작, 케이터링, 통역, 등록 시스템 등): 이들을 쓰는 대행사가 중요. 대행사 바이어·PM과의 연결, 협력사 등록 기회를 강조.',
  '- 공공기관·지자체: 행사 성과·홍보, 믿을 만한 대행사·서비스사를 한자리에서 보는 것을 강조.',
  '- 위에 없는 업종은 «이 회사가 일감을 받는 쪽은 누구인가»로 판단.',
].join(NL);
router.post('/contact-pitch', async (req, res) => {
  const b = req.body || {};
  const str = (v, n) => scrub(String(v || '').slice(0, n));
  const o = b.org || {};
  const org = { ko: str(o.ko, 80), en: str(o.en, 80), country: str(o.country, 40), kind: str(o.kind, 40),
    sectors: str(o.sectors, 120), website: str(o.website, 120), products: str(o.products, 400), intro: str(o.intro, 1500) };
  if (!org.ko && !org.en) return res.status(400).json({ ok: false, error: '회사 이름이 없어요' });
  const history = (Array.isArray(b.history) ? b.history : []).slice(0, 20).map((h) => ({ event: str(h.event, 60), roles: str(h.roles, 60) })).filter((h) => h.event);
  const r = b.round || {};
  const attempts = (Array.isArray(b.attempts) ? b.attempts : []).slice(0, 20).map((a) => ({
    date: str(a.date, 10), channel: str(a.channel, 6), reaction: str(a.reaction, 20), note: str(a.note, 300) }));

  const schema = {
    type: 'object', additionalProperties: false, required: ['profile', 'news', 'whom', 'fit', 'angle', 'talk', 'next', 'caution', 'sure'],
    properties: {
      profile: { type: 'string' }, news: { type: 'string' }, whom: { type: 'string' }, fit: { type: 'string' }, angle: { type: 'string' },
      talk: { type: 'array', items: { type: 'string' } },
      next: { type: 'string' }, caution: { type: 'string' }, sure: { type: 'boolean' },
    },
  };
  const prompt = [
    '행사 운영대행사의 영업 담당자가 아래 회사에 TM(전화)·DM(메일)으로 연락하려 합니다.',
    '이 회사가 어떤 곳인지, 이번 차수 목표로 어떤 방향으로 다가가면 좋을지 한국어로 짧게 정리해 주세요.',
    '',
    '답하는 법:',
    PITCH_GUIDE,
    '',
    '- 먼저 웹 검색으로 회사명(국문·영문)을 찾아 무엇을 하는 회사인지, 최근 소식(수주·신사업·행사 참가·채용 등)을 확인하세요. 검색은 최대 2번입니다. 동명 회사와 헷갈리지 않게 웹 주소·업종으로 맞춰 보세요.',
    '- news: 검색에서 찾은 영업에 쓸 만한 최근 소식 한두 줄(출처 사이트 이름 붙여서). 못 찾았으면 "".',
    '- profile: 이 회사가 무엇을 하는 곳인지 1~2문장. 잘 알려진 회사면 아는 내용을 써도 되지만, 아래 정보로 판단이 안 되면 «정보가 적어 짐작»이라고 밝히세요.',
    '- whom: 이 회사에게 중요한 상대(위 기준) 한 줄 — 우리 행사에서 누구를 만나게 해 줄 수 있는지.',
    '- fit: 이 회사가 이번 행사·목표에 왜 맞을 수 있는지(또는 왜 어려운지) 1~2문장. 참가 이력이 있으면 활용하세요.',
    '- angle: 영업 방향 한두 문장(예: «작년 참가 경험을 꺼내며 신제품 홍보 효과를 강조»).',
    '- talk: 통화·메일에서 꺼낼 말 2~4개, 각 한 문장. 연락 기록이 있으면 지난 반응·메모를 이어받으세요(부재가 잦으면 시간대·DM 전환 등).',
    '- next: 지금 할 다음 행동 한 문장.',
    '- caution: 조심할 점 한 줄(예: 이미 거절, 다른 차수에서 부정). 없으면 "".',
    '- sure: 회사를 잘 알거나 정보가 충분하면 true, 짐작이 많으면 false.',
    '- 날짜·금액·혜택을 지어내지 마세요. 담당자 이름은 모릅니다.',
    '',
    `오늘: ${str(b.today, 10)}`,
    `이번 차수: 행사 ${str(r.event, 80) || '-'}${r.date ? ` (${str(r.date, 20)})` : ''} · 차수 ${str(r.name, 80) || '-'} · 채널 ${str(r.channel, 6) || '-'} · 목표 ${str(r.goal, 60) || '-'}`,
    '',
    `회사: ${[org.ko, org.en].filter(Boolean).join(' / ')}`,
    org.country ? `국가: ${org.country}` : '',
    org.kind ? `종류: ${org.kind}` : '',
    org.sectors ? `업종: ${org.sectors}` : '',
    org.website ? `웹: ${org.website}` : '',
    org.products ? `품목: ${org.products}` : '',
    org.intro ? `회사소개:${NL}${org.intro}` : '',
    `참가 이력: ${history.map((h) => `${h.event}${h.roles ? `(${h.roles})` : ''}`).join(', ') || '없음'}`,
    `연락 기록 (날짜 | 채널 | 반응 | 메모):${NL}${attempts.map((a) => [a.date, a.channel, a.reaction, a.note || '-'].join(' | ')).join(NL) || '없음'}`,
  ].filter((x) => x !== '').join(NL);

  const out = await askJson(req, res, 'contact-pitch', { content: prompt, schema, maxTokens: 6000,
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 2 }], timeoutMsg: '검색이 길어져 시간 안에 끝나지 않았어요 — 다시 눌러 보세요' });
  if (!out) return;
  const cut = (v, n) => String(v || '').slice(0, n);
  res.json({ ok: true, profile: cut(out.profile, 500), news: cut(out.news, 500), whom: cut(out.whom, 300), fit: cut(out.fit, 500), angle: cut(out.angle, 500),
    talk: (out.talk || []).slice(0, 5).map((t) => cut(t, 300)), next: cut(out.next, 300), caution: cut(out.caution, 300), sure: !!out.sure });
});

module.exports = router;
module.exports.shape = shape;
