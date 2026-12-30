/* ══════════════════════════════════════════════════════════════
   register.js — 바깥 등록 링크·엑셀 명단 (받아 두었다가 확정하면 마스터DB로)

     공개   GET  /r/<열쇠>        신청서 (국문·영문 단추)
            POST /r/<열쇠>        제출 → 임시 표(register_submissions)에만 쌓는다
     CRM    GET  /api/register/<행사>           이 행사의 링크·신청 대기
            POST /api/register/<행사>           새 링크 { role, title }
            POST /api/register/<행사>/import    엑셀 명단·직접 입력 { role, rows, via } → 임시 표에
            GET  /api/register/<행사>/exh-categories  전시참가기업 신청서의 참여분야(소속·분야만) — 부스·요약 탭
            PUT  /api/register/link/<열쇠>      { enabled }
            GET  /api/register/link/<열쇠>/fields   받을 항목 + 응답이 든 key(잠글 칸)
            PUT  /api/register/link/<열쇠>/fields   { fields } 받을 항목 저장(register_links.fields)
            POST /api/register/link/<열쇠>/preview  { fields, lang } 저장 전 신청서 미리 보기(같은 그리기 함수)
            GET  /api/register/headers               고를 수 있는 헤더 이미지 파일 이름
            PUT  /api/register/link/<열쇠>/header   { header } 신청서 맨 위 헤더 이미지(허용 목록의 파일 이름만, 빈 값 = 없앰)
            PUT  /api/register/link/<열쇠>/sheet    { type, tab } 접수 때 구글 시트에도 보내기(빈 type = 안 보냄, lib/sheet-webhook.js)
     공개   GET  /r/h/<파일>        헤더 이미지(assets/register-headers/ 안의 파일만)
            POST /api/register/sub/<id>/accept  확정 → 마스터DB(연락처 + 참가 확정)로 옮긴다
            POST /api/register/sub/<id>/drop    버린다(마스터DB에 안 남는다)

   링크 하나 = 행사 하나 + 참가 유형 하나. 셀러용·바이어용을 따로 만들어 보낸다 —
   신청자에게 역할을 고르게 하면 아무거나 골라 온다.

   들어온 신청(링크든 엑셀이든)은 마스터DB에 넣지 않는다. 바깥 사람이 적은 것이 담당자
   확인 없이 사람 창고에 섞이면 안 된다 — 임시 표에 두었다가, 등록 링크 창에서 «확정»을
   누르면 그때 연락처를 만들고(또는 붙이고) 참가 확정으로 넣는다.

   같은 사람 판정은 메일 → 전화 끝 8자리 → 이름+소속 순(db/contact-upsert.js). 이미 있으면
   새로 만들지 않고 빈 칸만 채운다 — 바깥 사람이 우리 DB의 값을 덮어쓰지 못하게.
   연락처는 contactUpserter로 넣는다(같은 사람 찾기·16자리 id·기업DB 연결 — CLAUDE.md).
══════════════════════════════════════════════════════════════ */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const pool = require('../db/pool');
const { contactUpserter } = require('../db/contact-upsert');
const { SHEET_TYPES, sheetOf, cleanSheet, sheetAfterStage } = require('../lib/sheet-webhook');

let ready = null;
const ensure = () => ready || (ready = pool.query(`CREATE TABLE IF NOT EXISTS register_links (
    token TEXT PRIMARY KEY, event_id TEXT, role TEXT, title TEXT, enabled TEXT,
    created_at TEXT, created_by TEXT, submits INTEGER DEFAULT 0, last_at TEXT)`)
  .then(() => pool.query(`CREATE TABLE IF NOT EXISTS register_submissions (
    id TEXT PRIMARY KEY, token TEXT, event_id TEXT, role TEXT, data TEXT, status TEXT,
    created_at TEXT, decided_at TEXT, decided_by TEXT, contact_id TEXT, via TEXT)`))
  /* 확정 취소용 — 확정이 무엇을 만들었나(참가 기록 id·새로 만든 줄인지·덧붙이기 전 메모·새 연락처인지) */
  .then(() => pool.query(`ALTER TABLE register_submissions ADD COLUMN IF NOT EXISTS undo TEXT`))
  /* 링크마다 받을 항목(JSON) — db/migrations/add-register-link-fields.js를 먼저 돌린다. 여기서도 한 번 더(빠뜨려도 목록이 안 깨지게) */
  .then(() => pool.query(`ALTER TABLE register_links ADD COLUMN IF NOT EXISTS fields TEXT`))
  /* 링크마다 헤더 이미지 파일 이름 — db/migrations/add-register-link-header.js를 먼저 돌린다. 여기서도 한 번 더 */
  .then(() => pool.query(`ALTER TABLE register_links ADD COLUMN IF NOT EXISTS header TEXT`))
  /* 링크마다 구글 시트 전송 설정 JSON { type, tab } — db/migrations/add-register-link-sheet.js를 먼저 돌린다. 여기서도 한 번 더 */
  .then(() => pool.query(`ALTER TABLE register_links ADD COLUMN IF NOT EXISTS sheet TEXT`))
  .catch((e) => { ready = null; throw e; }));

const newToken = () => crypto.randomBytes(15).toString('base64url');
const newId = (p) => p + Date.now() + crypto.randomBytes(3).toString('hex');
const kstStamp = (d) => new Date(new Date(d).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const okToken = (t) => /^[A-Za-z0-9_-]{16,40}$/.test(String(t || ''));
const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const clip = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const HANGUL = /[가-힣]/;

/* 칸 — 이름·소속·이메일은 꼭. 순서가 곧 신청서·엑셀 양식의 순서 */
const FIELDS = [
  { k: 'name',    ko: '이름',        en: 'Name',         need: true,  max: 60 },
  { k: 'org',     ko: '소속(회사·기관)', en: 'Organization', need: true,  max: 120 },
  { k: 'title',   ko: '직함',        en: 'Job title',    need: false, max: 80 },
  { k: 'email',   ko: '이메일',      en: 'Email',        need: true,  max: 120, type: 'email' },
  { k: 'phone',   ko: '전화',        en: 'Phone',        need: false, max: 40,  type: 'tel' },
];
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/;
/* 기본 칸 밖의 항목(참가목적·관심분야·부스 규모 …) — 행사 홈페이지 신청서마다 다르니
   { 항목 이름: 값 }으로 그대로 받아 두었다가 확정할 때 참가 메모로 옮긴다 */
const clipLong = (v, n) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
const cleanExtra = (x) => {
  const o = {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) return o;
  Object.entries(x).slice(0, 30).forEach(([k, val]) => {
    const key = clip(k, 40);
    const v = Array.isArray(val) ? val.map((s) => clip(s, 200)).filter(Boolean).join(', ') : clipLong(val, 2000);
    if (key && v) o[key] = v;
  });
  return o;
};
const cleanRow = (b) => {
  const v = {};
  FIELDS.forEach((f) => { v[f.k] = clip(b && b[f.k], f.max); });
  const ex = cleanExtra(b && b.extra);
  if (Object.keys(ex).length) v.extra = ex;
  return v;
};
/* 참가 메모에 붙일 «항목: 값» 줄 — 링크에 항목 목록이 있으면 그 순서·그 라벨(국문)로, 목록에 없는 key는 뒤에 key 그대로 */
const extraLines = (v, items) => {
  const ex = v.extra || {};
  if (!items) return Object.entries(ex).map(([k, x]) => `${k}: ${x}`).join('\n');
  const keys = [...items.filter((i) => !i.base && Object.hasOwn(ex, i.k)).map((i) => i.k), ...Object.keys(ex).filter((k) => !items.some((i) => i.k === k))];
  return keys.map((k) => `${(items.find((i) => i.k === k) || {}).ko || k}: ${ex[k]}`).join('\n');
};

/* ── 참관·참가 신청서(바이어·참가자 링크) — 행사 홈페이지 visitor.html 폼과 같은 칸·문구·선택지 ──
   홈페이지(JS 제출, POST /r/<열쇠>/submit)가 보내는 extra 키와 같은 이름·같은 한국어 값으로 저장해
   접수 목록·확정 때 참가 메모에서 두 길이 똑같이 보인다. 영어 화면이어도 저장값은 한국어다.
   전시·공연·자문위원 같은 다른 역할 링크는 그대로 둔다(역할로 구분) */
const VISITOR_ROLES = ['바이어', '참가자'];
const isVisitor = (role) => VISITOR_ROLES.includes(role);
const PURPOSES = [
  { k: 'matching',      ko: '참가 기업과의 비즈니스 상담 및 매칭',  en: 'Business consultation and matching with exhibitors' },
  { k: 'trend',         ko: '행사 산업 트렌드 및 동향 수집',       en: 'Gathering event industry trends and insights' },
  { k: 'stage-demo',    ko: '무대 특수효과 및 장비 시연회 관람',    en: 'Watching stage special effects and equipment demonstrations' },
  { k: 'conference',    ko: '컨퍼런스 및 패널 토크 세션 참석',     en: 'Attending conference and panel talk sessions' },
  { k: 'collaboration', ko: '신규 거래처 발굴 및 네트워킹',        en: 'Developing new business contacts and networking' },
  { k: 'other',         ko: '기타',                             en: 'Other' },
];
/* 선호분야 — ko 값이 그대로 저장된다 */
const PREF_FIELDS = [
  ['대행사', 'Agency'], ['베뉴', 'Venue'], ['교통', 'Transportation'],
  ['이벤트(특효)장치/장비', 'Event (Special Effects) Equipment'], ['이벤트 부스', 'Event Booths'],
  ['엔터에이전시(MC/공연)', 'Entertainment Agency (MC/Performance)'], ['부스/무대/구조물', 'Booth/Stage/Structures'],
  ['LED/LCD디스플레이', 'LED/LCD Display'], ['영상', 'Video'], ['음향', 'Sound'], ['조명', 'Lighting'],
  ['전기/발전차', 'Electric/Generator Vehicles'], ['행사가구/텐트/렌탈', 'Event Furniture/Tents/Rental'],
  ['판촉/굿즈', 'Promotional Items/Goods'], ['IT솔루션', 'IT Solutions'], ['프리랜서', 'Freelancer'], ['기타', 'Others'],
].map(([ko, en]) => ({ ko, en }));
const V = {
  ko: { purpose: '주요 참가목적', purposePick: '참관 목적을 선택해주세요', fields: '선호분야', fieldsHint: '(중복 선택 가능)',
    message: '문의사항 및 기대되는 사항', messagePh: '행사 준비 사무국에 바라는 점이나 문의사항을 자유롭게 기재해 주세요.' },
  en: { purpose: 'Main Purpose of Visit', purposePick: 'Please select your purpose of visit', fields: 'Fields of Interest', fieldsHint: '(Multiple Selection Allowed)',
    message: 'Questions or Expectations', messagePh: 'Please feel free to share any questions or expectations with the event organizing office.' },
};
/* 폼 제출(urlencoded)의 purpose·pref·message → 선택값. 목록에 없는 값은 버린다 */
const visitorPick = (b) => {
  const purpose = PURPOSES.find((p) => p.k === String((b && b.purpose) || ''));
  const raw = [].concat((b && b.pref) || []).map((x) => String(x));
  return { purpose: purpose ? purpose.k : '', pref: PREF_FIELDS.filter((f) => raw.includes(f.ko)).map((f) => f.ko),
    message: clipLong(b && b.message, 2000) };
};
/* 선택값 → 홈페이지와 같은 extra 키(참관목적·선호분야·문의사항·신청언어) */
const visitorExtra = (pick, lang) => cleanExtra({
  참관목적: (PURPOSES.find((p) => p.k === pick.purpose) || {}).ko, 선호분야: pick.pref, 문의사항: pick.message, 신청언어: lang });
/* 역할별 필수 칸 — 바이어·참가자는 홈페이지처럼 연락처 필수 */
const fieldsFor = (role) => FIELDS.map((f) => (isVisitor(role) && f.k === 'phone' ? { ...f, need: true } : f));
/* 빠진 필수 칸이 있나 — 홈페이지 JSON 제출은 참관목적을 extra에 한국어 글자로 보낸다 */
const missingFor = (role, v) => fieldsFor(role).some((f) => f.need && !v[f.k])
  || (isVisitor(role) && !(v.extra && v.extra.참관목적));

/* ── 링크마다 받을 항목 (register_links.fields, JSON 배열) ──
   비어 있으면 예전 그대로 — 위 FIELDS(+바이어·참가자 칸)로 그리고 검사한다. 저장한 링크만 목록으로 그린다.
   항목 { k, ko, en, type, need, hidden, opts:[{ko,en}], base }
     k     보내는 이름. 기본 5칸(name·org·title·email·phone)은 최상위, 나머지는 extra[k] — 홈페이지 JSON과 같은 모양
     type  text 한 줄 · area 여러 줄 · select 하나 선택 · multi 복수 선택 · check 체크(동의). 저장값은 선택지의 국문
   기본 5칸과 응답이 들어온 칸은 k를 못 바꾸고 지우는 대신 숨긴다 — 홈페이지 폼과 옛 응답이 그 이름을 쓴다.
   홈페이지 JSON 제출(/submit)은 목록과 상관없이 예전 검사(missingFor) 그대로 — 홈페이지가 모르는 새 필수 칸에 막히지 않게 */
/* number 숫자만(0~999, 세팅·철수 시간(분) 같은 것) · note 안내 글(받는 값 없음 — ko/en이 곧 보여 줄 글).
   항목마다 hint·hintEn(칸 아래 작은 도움말)도 둘 수 있다. 셋 다 쓰지 않은 링크의 신청서는 예전과 바이트까지 같다 */
const KINDS = ['text', 'area', 'select', 'multi', 'check', 'number', 'note'];
const NUM = /^\d{1,3}$/;
const BASE_KEYS = FIELDS.map((f) => f.k);
const FIXED_KEYS = ['name', 'org', 'email'];   // 늘 보이고 필수 — 연락처를 만들 수 있어야 한다
const RESERVED = new Set([...BASE_KEYS, 'consent', 'website', 'extra', '신청언어']);
const MAX_ITEMS = 28;   // extra는 30개까지 받는다(cleanExtra) — 신청언어 자리를 남긴다
const CHECK_VALUE = '동의';

/* ── 참가기업 데모 신청(참가 유형 «데모», 2026-12-30 오너) ──
   강의 사이 10분, 제2전시장 이벤트인사이트 클래스 무대에서 참가기업이 제품·기술을 소개한다.
   «데모» 링크는 받을 항목을 저장하지 않아도 이 목록으로 그리고(오너가 «받을 항목»에서 고칠 수 있다),
   접수 완료 화면도 «참가 확정» 대신 데모 안내를 쓴다. 확정하면 참가 유형 «데모»로 들어간다 —
   전시 진행관리 자동 추가는 전시 유형만 하니(EXH_ROLES) 데모만 신청한 기업은 전시 참가기업이 되지 않는다.
   홍보영상은 파일을 받지 않고 링크로 받는다(신청서에 파일 올리기 없음). */
const DEMO_ROLE = '데모';
const isDemo = (role) => role === DEMO_ROLE;
const DEMO_ITEMS = [
  { k: '안내', type: 'note', ko: '강의 사이 10분 동안 제2전시장 이벤트인사이트 클래스 무대에서 제품과 기술을 직접 소개하는 자리입니다. 접수 후 일정을 조율해 따로 안내드립니다.',
    en: 'A 10-minute slot between lectures on the Event Insight Class stage in Exhibition Hall 2 to present your products and technology in person. After we receive your application, we will coordinate the schedule and contact you separately.' },
  { k: 'org', ko: '기업명', en: 'Company name', need: true, base: true },
  { k: 'name', ko: '담당자 이름', en: 'Contact person', need: true, base: true },
  { k: 'phone', ko: '연락처', en: 'Phone', need: true, base: true },
  { k: 'email', ko: '이메일', en: 'Email', need: true, base: true },
  { k: 'title', ko: '직함', en: 'Job title', hidden: true, base: true },
  { k: '시연 품목·내용', ko: '시연 품목·내용', en: 'Product / demo content', type: 'area', need: true },
  { k: '희망 날짜', ko: '희망 날짜', en: 'Preferred date', type: 'select', need: true,
    opts: [{ ko: '1월 26일(화)', en: 'Jan 26 (Tue)' }, { ko: '1월 27일(수)', en: 'Jan 27 (Wed)' }, { ko: '상관없음', en: 'Either day' }] },
  { k: '세팅 시간(분)', ko: '무대 세팅에 걸리는 시간(분)', en: 'Stage setup time (minutes)', type: 'number', need: true },
  { k: '철수 시간(분)', ko: '철수에 걸리는 시간(분)', en: 'Teardown time (minutes)', type: 'number' },
  { k: '필요 장비', ko: '필요한 장비', en: 'Equipment needed', type: 'multi',
    opts: [{ ko: '전원', en: 'Power' }, { ko: '마이크', en: 'Microphone' }, { ko: '화면', en: 'Screen' }, { ko: '음향', en: 'Sound' }] },
  { k: '홍보영상 링크', ko: '기업 홍보영상 링크', en: 'Company promo video link',
    hint: '홍보영상은 30초 이내로 보내 주세요.', hintEn: 'Please keep the promo video within 30 seconds.' },
  { k: '참고 자료 링크', ko: '참고 자료 링크', en: 'Reference material link' },
  { k: '요청사항', ko: '요청사항', en: 'Requests', type: 'area' },
].map((i) => ({ type: 'text', need: false, hidden: false, opts: [], ...i }));

const defaultItems = (role) => isDemo(role) ? DEMO_ITEMS.map((i) => ({ ...i, opts: i.opts.map((o) => ({ ...o })) })) : [
  ...fieldsFor(role).map((f) => ({ k: f.k, ko: f.ko, en: f.en, type: 'text', need: !!f.need, hidden: false, opts: [], base: true })),
  ...(isVisitor(role) ? [
    { k: '참관목적', ko: V.ko.purpose, en: V.en.purpose, type: 'select', need: true, hidden: false, opts: PURPOSES.map((p) => ({ ko: p.ko, en: p.en })) },
    { k: '선호분야', ko: V.ko.fields, en: V.en.fields, type: 'multi', need: false, hidden: false, opts: PREF_FIELDS.map((f) => ({ ko: f.ko, en: f.en })) },
    { k: '문의사항', ko: V.ko.message, en: V.en.message, type: 'area', need: false, hidden: false, opts: [] },
  ] : []),
];
const parseItems = (s) => {
  if (!s) return null;
  let a;
  try { a = JSON.parse(s); } catch (e) {
    /* 깨진 값이면 기본 칸(옛 FIELDS)으로 — 공개 신청서가 500으로 막히지 않게. 흔적은 남긴다 */
    console.warn('[register] 받을 항목 JSON이 깨져 기본 칸으로 그립니다:', e.message);
    return null;
  }
  return Array.isArray(a) && a.length ? a : null;
};
const itemsOf = (row) => parseItems(row.fields) || defaultItems(row.role);
/* 신청서를 목록으로 그릴지 — 저장한 목록이 있거나 «데모» 링크(기본 목록이 곧 데모 신청서). 나머지는 null = 예전 칸 그대로 */
const formItems = (row) => parseItems(row.fields) || (isDemo(row.role) ? defaultItems(row.role) : null);
/* 편집 창용 — 응답에는 있는데 목록에 없는 key(홈페이지 폼이 보낸 칸 등)를 숨긴 항목으로 붙인다.
   잠긴 채로 보여야 이름을 겹쳐 쓰지 않고, 되살려 CRM 신청서에도 받을 수 있다 */
const withAnswered = (items, ans) => [...items, ...Object.keys(ans)
  .filter((k) => !RESERVED.has(k) && !items.some((i) => i.k === k))
  .map((k) => ({ k, ko: k, en: '', type: 'text', need: false, hidden: true, opts: [] }))];

/* 이 링크로 받은 응답에 든 key와 개수 — 잠글 칸을 정한다(기본 5칸은 늘 잠김) */
async function answeredKeys(token) {
  const { rows } = await pool.query('SELECT data FROM register_submissions WHERE token = $1', [token]);
  const keys = {};
  rows.forEach((r) => {
    const d = subShape(r).data;
    BASE_KEYS.forEach((k) => { if (d[k]) keys[k] = (keys[k] || 0) + 1; });
    Object.keys(d.extra || {}).forEach((k) => { keys[k] = (keys[k] || 0) + 1; });
  });
  return { total: rows.length, keys };
}

/* 화면이 보낸 목록을 검사해 저장할 모양으로. prev = 지금 목록, ans = 응답이 든 key */
function cleanItems(input, role, prev, ans) {
  if (!Array.isArray(input) || !input.length) return { error: '항목 목록이 비었어요' };
  const def = defaultItems(role), seen = new Set(), out = [];
  for (const x of input.slice(0, 60)) {
    if (!x || typeof x !== 'object') continue;
    const k = clip(x.k, 40);
    if (!k) return { error: '보내는 이름이 빈 항목이 있어요' };
    if (seen.has(k)) return { error: `보내는 이름 «${k}»가 두 번 있어요` };
    const base = BASE_KEYS.includes(k);
    if (!base && RESERVED.has(k)) return { error: `«${k}»는 보내는 이름으로 쓸 수 없어요` };
    seen.add(k);
    const d = def.find((i) => i.k === k);
    const ko = clip(x.ko, 80) || (d && d.ko) || k;
    const type = base ? 'text' : (KINDS.includes(x.type) ? x.type : 'text');
    const opts = type === 'select' || type === 'multi'
      ? (Array.isArray(x.opts) ? x.opts : []).slice(0, 30).map((o) => ({ ko: clip(o && o.ko, 100), en: clip(o && o.en, 100) }))
        .filter((o, i, a) => o.ko && a.findIndex((p) => p.ko === o.ko) === i)
      : [];
    if ((type === 'select' || type === 'multi') && !opts.length) return { error: `«${ko}»의 선택지를 적어 주세요` };
    /* 복수 선택 값은 쉼표로 이어 저장한다(cleanExtra) — 선택지에 쉼표가 있으면 다시 읽을 때 갈라진다 */
    if (type === 'multi' && opts.some((o) => o.ko.includes(','))) return { error: `«${ko}»의 선택지에 쉼표(,)를 쓸 수 없어요 — 복수 선택은 쉼표로 이어 저장해요` };
    const fixed = FIXED_KEYS.includes(k), hidden = !fixed && !!x.hidden;
    /* 안내 글은 길게(문단), 받는 값이 없으니 필수가 없다. 도움말은 값이 있을 때만 붙인다 — 안 쓴 링크의 저장 모양은 예전 그대로 */
    const note = type === 'note';
    const hint = note ? '' : clip(x.hint, 200), hintEn = note ? '' : clip(x.hintEn, 200);
    out.push({ k, ko: note ? clip(x.ko, 600) || ko : ko, en: clip(x.en, note ? 600 : 80), type, need: !note && (fixed || (!hidden && !!x.need)), hidden, opts,
      ...(hint ? { hint } : {}), ...(hintEn ? { hintEn } : {}), ...(base ? { base: true } : {}) });
  }
  /* 기본 5칸이 빠졌으면 숨김으로, 응답이 든 칸을 지웠으면 숨김으로 되살린다(옛 응답의 라벨이 남게) */
  def.filter((i) => i.base && !seen.has(i.k)).forEach((i) => {
    const fixed = FIXED_KEYS.includes(i.k);
    out.push({ ...i, hidden: !fixed, need: fixed }); seen.add(i.k);
  });
  (prev || []).filter((p) => !seen.has(p.k) && ans[p.k]).forEach((p) => { out.push({ ...p, hidden: true, need: false }); seen.add(p.k); });
  if (out.filter((i) => !i.base).length > MAX_ITEMS) return { error: `추가 항목은 ${MAX_ITEMS}개까지예요` };
  return { items: out };
}

/* 목록으로 그린 신청서의 제출 → 저장 모양(기본 5칸 최상위 + extra). 폼 칸 이름은 «x.<보내는 이름>» */
function itemsRow(b, items, role, lang) {
  const v = cleanRow(b && { ...b, extra: null });
  items.filter((i) => i.base && i.hidden).forEach((i) => { v[i.k] = ''; });
  const ex = {};
  items.filter((i) => !i.base && !i.hidden && i.type !== 'note').forEach((it) => {
    const raw = b && b['x.' + it.k];
    const one = String(Array.isArray(raw) ? raw[0] || '' : raw || '');
    if (it.type === 'select') { const o = it.opts.find((p) => p.ko === one); if (o) ex[it.k] = o.ko; }
    else if (it.type === 'multi') {
      const got = [].concat(raw || []).map(String);
      const sel = it.opts.filter((p) => got.includes(p.ko)).map((p) => p.ko);
      if (sel.length) ex[it.k] = sel;
    } else if (it.type === 'check') { if (one) ex[it.k] = CHECK_VALUE; }
    /* 숫자는 앞뒤 빈칸만 떼고 그대로 둔다 — 숫자가 아니면 itemsInvalid가 되돌린다(적은 값은 다시 보여 준다) */
    else if (it.type === 'number') ex[it.k] = clip(one, 20);
    else ex[it.k] = it.type === 'text' ? clip(one, 200) : one;
  });
  if (isVisitor(role)) ex.신청언어 = lang;
  const clean = cleanExtra(ex);
  if (Object.keys(clean).length) v.extra = clean;
  return v;
}
const itemVal = (it, v) => (it.base ? v[it.k] : (v.extra || {})[it.k]) || '';
const itemsMissing = (items, v) => items.some((it) => !it.hidden && it.need && it.type !== 'note' && !itemVal(it, v));
/* 숫자 칸에 숫자 아닌 값 — 처음 걸린 항목(라벨 글자에 쓴다). 브라우저 검사를 건너뛰고 보내도 서버가 막는다 */
const itemsInvalid = (items, v) => items.find((it) => !it.hidden && !it.base && it.type === 'number' && itemVal(it, v) && !NUM.test(String(itemVal(it, v)))) || null;
/* 저장값(국문) → 보이는 글자(국·영) */
const optLabel = (it, val, lang) => {
  if (it.type !== 'select' && it.type !== 'multi') return val;
  return String(val).split(', ').map((s) => { const o = it.opts.find((p) => p.ko === s); return o ? (o[lang] || o.ko) : s; }).join(', ');
};

/* ── 신청서 맨 위 헤더 이미지 (register_links.header = 파일 이름) ──
   이미지는 서버와 같이 배포하는 assets/register-headers/에 둔다(로고 폴더처럼). 링크에는 파일 이름만 저장하고,
   그 폴더에 실제로 있는 jpg·png만 허용 목록으로 쓴다 — 바깥 주소·폴더 밖 경로는 넣을 수도 내보낼 수도 없다.
   빈 칸이면 예전 그대로(행사명 글자만) — 헤더 없는 링크의 HTML은 바이트까지 같다.
   휴대폰도 같은 이미지를 폭 100%로 줄여 쓴다(따로 만들지 않는다). */
const HEADER_DIR = path.join(__dirname, '..', 'assets', 'register-headers');
const HEADER_NAME = /^[a-z0-9][a-z0-9._-]{0,80}\.(jpe?g|png)$/i;
let headerCache = null;
/* 파일 이름 → { w, h } — 폴더를 한 번 읽어 둔다(파일은 배포와 함께만 바뀐다) */
function headerFiles() {
  if (headerCache) return headerCache;
  const m = new Map();
  let names = [];
  try { names = fs.readdirSync(HEADER_DIR); } catch (e) { /* 폴더가 배포본에 없다 — 헤더 없이 그린다 */ }
  names.filter((n) => HEADER_NAME.test(n)).sort().forEach((n) => {
    try { const d = imageSize(fs.readFileSync(path.join(HEADER_DIR, n))); if (d) m.set(n, d); } catch (e) { /* 못 읽는 파일은 뺀다 */ }
  });
  return (headerCache = m);
}
/* 그림 크기 — <img width height>로 비율을 적어 두면 불러오는 동안 글자가 덜컥 내려가지 않는다 */
function imageSize(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const mk = b[i + 1];
    if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
const headerOf = (row) => {
  const n = String((row && row.header) || '');
  const d = n && headerFiles().get(n);
  return d ? { name: n, ...d } : null;
};
const HERO_CSS = `
  .hero { display:block; width:100%; height:auto; border-radius:12px; margin:0 0 16px; background:#0b1020; }`;
/* base = 이미지 주소 앞부분. /r/ 페이지는 같은 서버라 비우고, 미리 보기(CRM 화면의 iframe)는 서버 주소를 붙인다 */
const heroImg = (row, base = '') => {
  const h = headerOf(row);
  return h ? `<img class="hero" src="${esc(`${base}/r/h/${encodeURIComponent(h.name)}`)}" width="${h.w}" height="${h.h}" alt="${esc(row.event_name || '')}">` : '';
};

const shape = (r) => ({
  token: r.token, path: `/r/${r.token}`, role: r.role || '', title: r.title || '',
  enabled: r.enabled === 'yes', created_at: r.created_at || '', created_by: r.created_by || '',
  submits: Number(r.submits) || 0, last_at: r.last_at || '',
  /* 받을 항목 — custom: 링크에 저장한 목록이 있나(없으면 기본 칸) */
  items: itemsOf(r), custom: !!parseItems(r.fields) || isDemo(r.role),
  /* 헤더 이미지 파일 이름 — 비면 헤더 없음 */
  header: r.header || '',
  /* 구글 시트 전송 { type, tab } — null이면 안 보냄(lib/sheet-webhook.js) */
  sheet: sheetOf(r),
});
const subShape = (r) => {
  let data = {};
  try { data = JSON.parse(r.data || '{}'); } catch (e) { /* 깨진 줄은 빈 칸으로 */ }
  return { id: r.id, token: r.token || '', role: r.role || '', via: r.via || 'link', created_at: r.created_at || '', data };
};

/* 들어온 길 — link(바깥 링크)·excel(엑셀 명단)·manual(직원이 한 명씩 입력) */
const VIA = { link: ['등록 링크', '🔗 등록 링크', '등록 링크 신청'], excel: ['엑셀 명단', '📄 엑셀 명단', '엑셀 명단'], manual: ['직접 입력', '✍️ 직접 입력', '직접 입력'] };
const viaOf = (v) => VIA[v] || VIA.link;

/* 임시 표에 넣고 신청 번호를 돌려준다 — 시트 «CRM 접수 번호» 칸·전송 실패 기록에 쓴다 */
async function stage(eventId, role, token, via, v) {
  const id = newId('R-');
  await pool.query(`INSERT INTO register_submissions (id, token, event_id, role, data, status, created_at, decided_at, decided_by, contact_id, via)
    VALUES ($1,$2,$3,$4,$5,'',$6,'','','',$7)`,
  [id, token || '', eventId, role, JSON.stringify(v), kstStamp(Date.now()), via]);
  return id;
}

/* ── CRM 쪽 (로그인 필요 — app.js에서 requireAuth) ── */
const router = express.Router();

/* 헤더 이미지 — 고를 수 있는 파일 목록(서버 폴더에 있는 것만). /:eventId보다 먼저 둔다 — 아니면 «headers»를 행사 id로 읽는다) */
router.get('/headers', (req, res) => {
  res.json({ ok: true, headers: [...headerFiles()].map(([name, d]) => ({ name, w: d.w, h: d.h })) });
});

router.get('/:eventId', async (req, res) => {
  try {
    await ensure();
    const eventId = String(req.params.eventId);
    const test = !!(req.user && req.user.isTest);
    const { rows } = await pool.query('SELECT * FROM register_links WHERE event_id = $1 ORDER BY created_at', [eventId]);
    // 시험 계정은 열쇠도, 신청자 개인정보도 주지 않는다 — 실제 DB다
    const subs = test ? [] : (await pool.query(`SELECT * FROM register_submissions
      WHERE event_id = $1 AND COALESCE(status,'') = '' ORDER BY created_at`, [eventId])).rows.map(subShape);
    res.json({ ok: true, links: rows.map(shape).map((l) => (test ? { ...l, token: '', path: '' } : l)), submissions: subs,
      /* 링크 줄 «구글 시트» 고르기 — 주소가 서버에 있나(주소 자체는 안 준다) */
      sheetTypes: Object.entries(SHEET_TYPES).map(([type, s]) => ({ type, tab: s.tab, label: s.label })),
      sheetReady: !!String(process.env.SHEET_WEBHOOK_URL || '').trim() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

router.post('/:eventId', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 만들 수 없어요' });
  const eventId = String(req.params.eventId);
  const role = clip(req.body && req.body.role, 40), title = clip(req.body && req.body.title, 80);
  if (!role) return res.status(400).json({ ok: false, error: '참가 유형을 골라 주세요' });
  try {
    await ensure();
    const ev = (await pool.query('SELECT id FROM events WHERE id = $1', [eventId])).rows[0];
    if (!ev) return res.status(404).json({ ok: false, error: '없는 행사예요' });
    const token = newToken();
    await pool.query(`INSERT INTO register_links (token, event_id, role, title, enabled, created_at, created_by, submits, last_at)
      VALUES ($1,$2,$3,$4,'yes',$5,$6,0,'')`,
    [token, eventId, role, title, kstStamp(Date.now()), req.user?.name || req.user?.email || '']);
    const r = (await pool.query('SELECT * FROM register_links WHERE token = $1', [token])).rows[0];
    res.json({ ok: true, link: shape(r) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 엑셀 명단 — 화면이 양식을 읽어 줄로 넘긴다. 링크 신청과 같이 임시 표에만 쌓는다.
   빠진 칸·틀린 이메일 줄은 넣지 않고 몇째 줄인지 돌려준다 */
router.post('/:eventId/import', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 올릴 수 없어요' });
  const eventId = String(req.params.eventId);
  const role = clip(req.body && req.body.role, 40);
  const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : [];
  const via = req.body && req.body.via === 'manual' ? 'manual' : 'excel';
  if (!role) return res.status(400).json({ ok: false, error: '참가 유형을 골라 주세요' });
  if (!rows.length) return res.status(400).json({ ok: false, error: '올릴 줄이 없어요' });
  if (rows.length > 2000) return res.status(413).json({ ok: false, error: '한 번에 2,000줄까지 올릴 수 있어요' });
  try {
    await ensure();
    const ev = (await pool.query('SELECT id FROM events WHERE id = $1', [eventId])).rows[0];
    if (!ev) return res.status(404).json({ ok: false, error: '없는 행사예요' });
    const bad = [];
    let added = 0;
    for (let i = 0; i < rows.length; i++) {
      const v = cleanRow(rows[i]);
      /* 우리가 모아 올리는 명단이라 필수 칸이 없다 — 다 빈 줄과 틀린 이메일만 뺀다 */
      if (FIELDS.every((f) => !v[f.k]) || (v.email && !EMAIL.test(v.email))) { bad.push(Number(rows[i] && rows[i].line) || i + 2); continue; }
      await stage(eventId, role, '', via, v);
      added++;
    }
    res.json({ ok: true, added, bad });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

router.put('/link/:token', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 바꿀 수 없어요' });
  if (!okToken(req.params.token)) return res.status(400).json({ ok: false, error: '모르는 링크예요' });
  try {
    await ensure();
    const u = await pool.query('UPDATE register_links SET enabled = $2 WHERE token = $1',
      [req.params.token, req.body && req.body.enabled ? 'yes' : '']);
    if (!u.rowCount) return res.status(404).json({ ok: false, error: '없는 링크예요' });
    const r = (await pool.query('SELECT * FROM register_links WHERE token = $1', [req.params.token])).rows[0];
    res.json({ ok: true, link: shape(r) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 받을 항목 — 편집 창이 연다. 응답이 든 key(잠글 칸)와 받은 응답 수를 같이 준다 */
async function linkRow(token) {
  return (await pool.query(`SELECT l.*, e.name AS event_name, e.date_start, e.date_end, e.location
    FROM register_links l LEFT JOIN events e ON e.id = l.event_id WHERE l.token = $1`, [token])).rows[0] || null;
}
router.get('/link/:token/fields', async (req, res) => {
  if (!okToken(req.params.token)) return res.status(400).json({ ok: false, error: '모르는 링크예요' });
  try {
    await ensure();
    const row = await linkRow(req.params.token);
    if (!row) return res.status(404).json({ ok: false, error: '없는 링크예요' });
    const ans = await answeredKeys(row.token);
    res.json({ ok: true, items: withAnswered(itemsOf(row), ans.keys), custom: !!parseItems(row.fields), defaults: defaultItems(row.role),
      answered: ans.keys, total: ans.total, baseKeys: BASE_KEYS, fixedKeys: FIXED_KEYS, maxItems: MAX_ITEMS });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

router.put('/link/:token/fields', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 바꿀 수 없어요' });
  if (!okToken(req.params.token)) return res.status(400).json({ ok: false, error: '모르는 링크예요' });
  try {
    await ensure();
    const row = await linkRow(req.params.token);
    if (!row) return res.status(404).json({ ok: false, error: '없는 링크예요' });
    const ans = await answeredKeys(row.token);
    const c = cleanItems(req.body && req.body.fields, row.role, withAnswered(itemsOf(row), ans.keys), ans.keys);
    if (c.error) return res.status(400).json({ ok: false, error: c.error });
    await pool.query('UPDATE register_links SET fields = $2 WHERE token = $1', [row.token, JSON.stringify(c.items)]);
    res.json({ ok: true, link: shape((await pool.query('SELECT * FROM register_links WHERE token = $1', [row.token])).rows[0]) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 신청서 미리 보기 — 저장 전 목록을 실제 /r/ 페이지와 같은 함수(formPage)로 그려 돌려준다 */
router.post('/link/:token/preview', async (req, res) => {
  if (!okToken(req.params.token)) return res.status(400).json({ ok: false, error: '모르는 링크예요' });
  try {
    await ensure();
    const row = await linkRow(req.params.token);
    if (!row) return res.status(404).json({ ok: false, error: '없는 링크예요' });
    const ans = await answeredKeys(row.token);
    const c = cleanItems(req.body && req.body.fields, row.role, withAnswered(itemsOf(row), ans.keys), ans.keys);
    if (c.error) return res.status(400).json({ ok: false, error: c.error });
    const lang = langOf(req.body && req.body.lang);
    res.json({ ok: true, html: formPage({ ...row, fields: JSON.stringify(c.items) }, lang, {}, '', `${req.protocol}://${req.get('host')}`) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 헤더 이미지 설정 — 허용 목록의 파일 이름만. 빈 값이면 없앤다(헤더 없는 예전 화면) */
router.put('/link/:token/header', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 바꿀 수 없어요' });
  if (!okToken(req.params.token)) return res.status(400).json({ ok: false, error: '모르는 링크예요' });
  const name = String((req.body && req.body.header) || '').trim();
  if (name && !headerFiles().has(name)) return res.status(400).json({ ok: false, error: '고를 수 있는 헤더 이미지가 아니에요' });
  try {
    await ensure();
    const u = await pool.query('UPDATE register_links SET header = $2 WHERE token = $1', [req.params.token, name || null]);
    if (!u.rowCount) return res.status(404).json({ ok: false, error: '없는 링크예요' });
    res.json({ ok: true, link: shape((await pool.query('SELECT * FROM register_links WHERE token = $1', [req.params.token])).rows[0]) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 구글 시트 전송 설정 — { type, tab }. type이 비면 끈다(안 보냄). 탭을 비우면 type의 기본 탭.
   type은 Apps Script(Code.gs)의 분기 이름만 — lib/sheet-webhook.js SHEET_TYPES */
router.put('/link/:token/sheet', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 바꿀 수 없어요' });
  if (!okToken(req.params.token)) return res.status(400).json({ ok: false, error: '모르는 링크예요' });
  const c = cleanSheet(req.body || {});
  if (c.error) return res.status(400).json({ ok: false, error: c.error });
  try {
    await ensure();
    const u = await pool.query('UPDATE register_links SET sheet = $2 WHERE token = $1', [req.params.token, c.value]);
    if (!u.rowCount) return res.status(404).json({ ok: false, error: '없는 링크예요' });
    res.json({ ok: true, link: shape((await pool.query('SELECT * FROM register_links WHERE token = $1', [req.params.token])).rows[0]) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 확정 — 한 트랜잭션: 신청 줄 잡기 → 연락처 찾기/만들기 → 참가 확정 → 활동 기록 */
async function accept(id, by) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await acceptWith(client, id, by);
    await client.query(r.gone ? 'ROLLBACK' : 'COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}
async function acceptWith(client, id, by) {
  {
    /* 둘이 동시에 누르면 한 번만 — 아직 대기인 줄만 잡는다 */
    const sub = (await client.query(`UPDATE register_submissions SET status = 'done', decided_at = $2, decided_by = $3
      WHERE id = $1 AND COALESCE(status,'') = '' RETURNING *`, [id, kstStamp(Date.now()), by])).rows[0];
    if (!sub) return { gone: true };
    const v = cleanRow(subShape(sub).data);
    const ev = (await client.query('SELECT name FROM events WHERE id = $1', [sub.event_id])).rows[0] || {};
    const ko = HANGUL.test(v.name), orgKo = HANGUL.test(v.org), titleKo = HANGUL.test(v.title);
    /* 같은 사람 찾기·id·기업DB 연결은 연락처 넣기 한 길(db/contact-upsert.js)로 —
       전에는 메일로만 찾아, 메일을 바꿔 신청한 기존 연락처가 새로 한 명 더 생겼다.
       이제 전화 끝 8자리·이름+소속도 본다. 있으면 빈 칸만 채운다 */
    const put = await contactUpserter(client, { source: `${viaOf(sub.via)[0]} · ${ev.name || sub.event_id}` });
    const r = await put({
      [ko ? 'nameKo' : 'nameEn']: v.name, [orgKo ? 'orgKo' : 'orgEn']: v.org,
      [titleKo ? 'titleKo' : 'titleEn']: v.title, email1: v.email, phone1: v.phone, country: v.country,
      lang: ko ? 'ko' : 'en',
    });
    const cid = r.id, created = r.created;
    /* 이름만 같은 기존 연락처는 새 사람으로 넣되 활동 기록에 남겨 «중복 찾기»에서 보게 한다 */
    const suspectNote = r.suspect ? ` · 같은 이름 기존 연락처 #${r.suspect.id} 있음(확인)` : '';
    const today = kstStamp(Date.now()).slice(0, 10);
    /* 링크에 받을 항목 목록이 있으면 메모 줄을 그 라벨·순서로 */
    const lk = sub.token ? (await client.query('SELECT fields FROM register_links WHERE token = $1', [sub.token])).rows[0] : null;
    const note = [[`${viaOf(sub.via)[2]}(${sub.created_at})`, v.memo].filter(Boolean).join(' — '), extraLines(v, lk ? formItems({ fields: lk.fields, role: sub.role }) : null)]
      .filter(Boolean).join('\n');
    /* 같은 행사·같은 유형으로 이미 있으면 그 줄을 확정하고 메모를 덧붙인다 */
    const dup = (await client.query(`SELECT id, note, confirmed_at FROM participations
      WHERE event_id = $1 AND contact_id = $2 AND role = $3 LIMIT 1`, [sub.event_id, cid, sub.role])).rows[0];
    let partId;
    if (dup) {
      partId = dup.id;
      await client.query('UPDATE participations SET note = $2, confirmed_at = $3, registered_at = COALESCE(registered_at, $4) WHERE id = $1',
        [dup.id, [dup.note, note].filter(Boolean).join('\n').slice(0, 4000), dup.confirmed_at || today, sub.created_at || null]);
    } else {
      partId = newId('P-');
      /* registered_at = 신청한 때(KST) — 결과보고 «일자별 등록 추이»가 이것으로 센다 */
      await client.query(`INSERT INTO participations (id, event_id, contact_id, role, note, matched, confirmed_at, registered_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [partId, sub.event_id, cid, sub.role, note, viaOf(sub.via)[1], today, sub.created_at || null]);
    }
    const undo = { partId, partNew: !dup, prevNote: dup ? dup.note || '' : '', prevConfirmed: dup ? dup.confirmed_at || '' : '', contactNew: created };
    await client.query('UPDATE register_submissions SET contact_id = $2, undo = $3 WHERE id = $1', [sub.id, cid, JSON.stringify(undo)]);
    await client.query(`INSERT INTO activity_log (id, ts, email, name, type, action, target, detail, link)
      VALUES ($1,$2,'',$3,'create','등록 신청 확정',$4,$5,$6)`,
    [newId('L-'), new Date().toISOString(), by, sub.event_id,
      `${v.name} (${v.org}) — ${sub.role}${created ? ' · 새 연락처' : ` · 기존 연락처에 붙임(${r.by})`}${suspectNote}`,
      JSON.stringify({ kind: 'contact', id: cid, table: 'participations', row: partId })]);
    /* 화면이 다시 읽지 않고 제 목록에 바로 넣을 수 있게 넣은 그대로 돌려준다 */
    return { contactId: cid, created, partId, existingPart: !!dup, confirmedAt: (dup && dup.confirmed_at) || today,
      role: sub.role, note, matched: viaOf(sub.via)[1], data: v,
      source: `${viaOf(sub.via)[0]} · ${ev.name || sub.event_id}` };
  }
}

/* ── 확정 취소 — 확정이 만든 것을 되돌리고 신청 대기로 돌린다 ──
   2026-11-17 엑셀 71줄을 «모두 확정»한 뒤 잘못 올린 명단인 걸 알고 스크립트로 되돌렸다
   (db/oneoff/rollback-gpb-register-1117.js). 그 일을 화면에서 한다.
   · 확정이 새로 만든 참가 기록은 지우고, 이미 있던 줄에 덧붙였으면 메모·확정일을 그 전으로
   · 확정이 새로 만든 연락처는 다른 곳(다른 행사 참가·연사·전시 담당·컨택·영업 DB·네임택·다른 확정)에
     쓰이지 않을 때만 지운다 — 쓰이고 있으면 남기고 알린다
   · 기존 연락처의 빈 칸을 채운 값은 그대로 둔다(틀린 값이 아니다)
   undo 칸이 없는 옛 확정(11-20 전)은 활동 기록 «등록 신청 확정»에서 읽는다 */
const CONTACT_USES = [['participations', 'contact_id'], ['exhibitor_contacts', 'contact_id'], ['speakers', 'contact_id'],
  ['speaker_contacts', 'contact_id'], ['contact_attempts', 'contact_id'], ['sales_targets', 'contact_id']];
async function undoWith(client, id, by) {
  const sub = (await client.query(`SELECT * FROM register_submissions WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!sub || sub.status !== 'done') return { gone: true };
  let u = null;
  try { u = sub.undo ? JSON.parse(sub.undo) : null; } catch (e) { u = null; }
  const cid = String(sub.contact_id || '');
  if (!u && cid) {
    const log = (await client.query(`SELECT detail, link FROM activity_log WHERE action = '등록 신청 확정' AND target = $1
      AND link LIKE '%' || $2 || '%' ORDER BY ts DESC LIMIT 1`, [sub.event_id, `"${cid}"`])).rows[0];
    if (log) {
      let l = {}; try { l = JSON.parse(log.link || '{}'); } catch (e) { /* 깨진 기록 */ }
      const contactNew = String(log.detail || '').includes('· 새 연락처');
      u = { partId: l.row || '', partNew: contactNew ? true : null, prevNote: null, prevConfirmed: null, contactNew };
    }
  }
  if (!u) return { error: '이 확정이 무엇을 만들었는지 기록이 없어 되돌릴 수 없어요' };

  const marker = `${viaOf(sub.via)[2]}(${sub.created_at})`;
  const part = u.partId ? (await client.query(`SELECT * FROM participations WHERE id = $1`, [u.partId])).rows[0] : null;
  let partDeleted = false, partRestored = null;
  if (part) {
    const note = String(part.note || '');
    /* 옛 확정은 새 줄이었는지 모른다 — 메모가 이 신청 표시로 시작하면 새 줄이다 */
    const isNew = u.partNew === true || (u.partNew === null && note.startsWith(marker));
    if (isNew) {
      await client.query(`DELETE FROM participations WHERE id = $1`, [part.id]);
      partDeleted = true;
    } else {
      const prevNote = u.prevNote != null ? u.prevNote
        : note.split('\n').filter((x) => !x.startsWith(marker)).join('\n');
      const prevConf = u.prevConfirmed != null ? u.prevConfirmed : part.confirmed_at;
      await client.query(`UPDATE participations SET note = $2, confirmed_at = $3 WHERE id = $1`, [part.id, prevNote, prevConf || null]);
      partRestored = { id: part.id, note: prevNote, confirmedAt: prevConf || '' };
    }
  }
  let contactDeleted = false, contactKept = '';
  if (u.contactNew && cid) {
    let uses = 0;
    for (const [tb, col] of CONTACT_USES) uses += Number((await client.query(`SELECT count(*) n FROM "${tb}" WHERE "${col}" = $1`, [cid])).rows[0].n);
    uses += Number((await client.query(`SELECT count(*) n FROM register_submissions WHERE contact_id = $1 AND id <> $2 AND status = 'done'`, [cid, sub.id])).rows[0].n);
    /* 네임택 표는 행사를 돌려 본 DB에만 있다 — 없으면 셀 것도 없다 */
    const nt = await client.query(`SELECT to_regclass('nametag_people') t`);
    if (nt.rows[0].t) uses += Number((await client.query(`SELECT count(*) n FROM nametag_people WHERE person_key = $1`, [`c${cid}`])).rows[0].n);
    if (uses) contactKept = '다른 기록에 쓰이고 있어 연락처는 남겼어요';
    else { await client.query(`DELETE FROM contacts WHERE id = $1`, [cid]); contactDeleted = true; }
  }
  await client.query(`UPDATE register_submissions SET status = '', decided_at = '', decided_by = '', contact_id = '', undo = NULL WHERE id = $1`, [sub.id]);
  let d = {}; try { d = JSON.parse(sub.data || '{}'); } catch (e) { /* 빈 칸 */ }
  await client.query(`INSERT INTO activity_log (id, ts, email, name, type, action, target, detail, link)
    VALUES ($1,$2,'',$3,'delete','등록 확정 취소',$4,$5,$6)`,
  [newId('L-'), new Date().toISOString(), by, sub.event_id,
    `${d.name || ''} (${d.org || ''}) — ${sub.role} · ${sub.decided_at} ${sub.decided_by || ''} 확정을 취소해 신청 대기로`
      + `${partDeleted ? ' · 참가 기록 지움' : partRestored ? ' · 참가 기록 되돌림' : ''}${contactDeleted ? ' · 새 연락처 지움' : ''}${contactKept ? ' · ' + contactKept : ''}`,
    JSON.stringify({ kind: 'contact', id: cid, table: 'register_submissions', row: sub.id })]);
  return { ok: true, contactId: cid, partId: u.partId || '', partDeleted, partRestored, contactDeleted, contactKept,
    submission: subShape({ ...sub, status: '' }) };
}
async function undo(id, by) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await undoWith(client, id, by);
    await client.query(r.ok ? 'COMMIT' : 'ROLLBACK');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

/* 최근 확정 — 확정 취소할 수 있게 보여 준다(최근 30일) */
router.get('/:eventId/decided', async (req, res) => {
  try {
    await ensure();
    if (req.user && req.user.isTest) return res.json({ ok: true, decided: [] });
    const since = kstStamp(Date.now() - 30 * 86400e3);
    const { rows } = await pool.query(`SELECT * FROM register_submissions WHERE event_id = $1 AND status = 'done'
      AND decided_at >= $2 ORDER BY decided_at DESC, created_at`, [String(req.params.eventId), since]);
    res.json({ ok: true, decided: rows.map((r) => ({ ...subShape(r), decided_at: r.decided_at || '', decided_by: r.decided_by || '', contact_id: r.contact_id || '' })) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* 전시 참가 카테고리 — 전시부스 참가신청서(역할 «전시참가기업»)에 기업이 고른 분야.
   홈페이지 신청서는 «참여분야», 엑셀 명단은 «업종구분»으로 들어온다. exhibitors에는 이 칸이
   없어 부스·요약 탭이 여기서 받아 기업마다 붙인다(js/features/exhibition/exh-category.js).
   소속·분야·확정 때 이어진 기업 id만 내준다 — 이름·메일·전화는 보내지 않는다.
   버린 신청도 넣는다: 담당자를 마스터DB에 안 넣었을 뿐 기업이 고른 분야는 그대로 맞다. */
router.get('/:eventId/exh-categories', async (req, res) => {
  try {
    await ensure();
    if (req.user && req.user.isTest) return res.json({ ok: true, categories: [] });
    const { rows } = await pool.query(`SELECT s.data, s.created_at, c.org_id FROM register_submissions s
      LEFT JOIN contacts c ON c.id::text = s.contact_id WHERE s.event_id = $1 AND s.role = '전시참가기업'
      ORDER BY s.created_at`, [String(req.params.eventId)]);
    const categories = rows.map((r) => {
      const d = subShape(r).data, ex = d.extra || {};
      return { org: String(d.org || ''), org_id: r.org_id || '', category: String(ex.참여분야 || ex.업종구분 || '').trim(), at: r.created_at || '' };
    }).filter((c) => c.category && (c.org || c.org_id));
    res.json({ ok: true, categories });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

router.post('/sub/:id/:act', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 바꿀 수 없어요' });
  const { id, act } = req.params;
  if (!['accept', 'drop', 'undo'].includes(act)) return res.status(400).json({ ok: false, error: '모르는 처리예요' });
  const by = req.user?.name || req.user?.email || '';
  try {
    await ensure();
    if (act === 'drop') {
      const u = await pool.query(`UPDATE register_submissions SET status = 'dropped', decided_at = $2, decided_by = $3
        WHERE id = $1 AND COALESCE(status,'') = ''`, [id, kstStamp(Date.now()), by]);
      return u.rowCount ? res.json({ ok: true }) : res.status(409).json({ ok: false, error: '이미 처리된 신청이에요' });
    }
    if (act === 'undo') {
      const u = await undo(id, by);
      if (u.gone) return res.status(409).json({ ok: false, error: '확정된 신청이 아니에요(이미 취소했을 수 있어요)' });
      if (u.error) return res.status(409).json({ ok: false, error: u.error });
      return res.json(u);
    }
    const r = await accept(id, by);
    if (r.gone) return res.status(409).json({ ok: false, error: '이미 처리된 신청이에요' });
    res.json({ ok: true, ...r });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* ── 공개 쪽 ── */
async function linkByToken(token) {
  await ensure();
  if (!okToken(token)) return null;
  return (await pool.query(`SELECT l.*, e.name AS event_name, e.date_start, e.date_end, e.location
    FROM register_links l JOIN events e ON e.id = l.event_id
   WHERE l.token = $1 AND l.enabled = 'yes'`, [token])).rows[0] || null;
}

const PAGE_CSS = `
  :root { --line:#e5e7eb; --dim:#6b7280; --ink:#111827; --accent:#1d4ed8; --bg:#f8fafc; --panel:#fff; --no:#b91c1c; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink);
    font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",sans-serif; }
  main { max-width:560px; margin:0 auto; padding:28px 16px 48px; }
  h1 { font-size:20px; margin:0 0 4px; } .meta { color:var(--dim); font-size:13px; margin-bottom:18px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:20px; }
  label { display:block; font-size:13px; font-weight:600; margin:14px 0 5px; } label:first-child { margin-top:0; }
  label .req { color:var(--no); margin-left:3px; }
  input, textarea, select { width:100%; padding:10px 12px; font:inherit; font-size:16px; border:1px solid var(--line); border-radius:9px; background:#fff; color:var(--ink); }
  textarea { min-height:90px; resize:vertical; }
  label .hint { font-weight:400; color:var(--dim); }
  .chips { display:flex; flex-wrap:wrap; gap:6px; }
  .chips .chip { display:inline-flex; align-items:center; gap:5px; margin:0; padding:6px 10px; font-size:13px; font-weight:500; border:1px solid var(--line); border-radius:999px; background:#fff; cursor:pointer; }
  .chips .chip input { width:auto; margin:0; }
  input:focus, textarea:focus, select:focus { outline:2px solid var(--accent); outline-offset:-1px; }
  .consent { display:flex; gap:8px; align-items:flex-start; font-weight:400; font-size:13px; color:#374151; margin-top:18px; }
  .consent input { width:auto; margin-top:4px; }
  button { margin-top:20px; width:100%; padding:12px; font:inherit; font-weight:700; color:#fff; background:var(--accent); border:0; border-radius:10px; cursor:pointer; }
  .err { background:#fee2e2; color:var(--no); padding:10px 12px; border-radius:9px; font-size:13px; margin-bottom:14px; }
  .lang { float:right; font-size:12px; } .lang a { color:var(--accent); text-decoration:none; margin-left:8px; } .lang a.on { color:var(--ink); font-weight:700; }
  .hp { position:absolute; left:-9999px; }
  .done { text-align:center; padding:32px 24px; }
  .done .tick { width:52px; height:52px; margin:0 auto 14px; border-radius:50%; background:#dcfce7; color:#15803d;
    font-size:26px; font-weight:700; line-height:52px; }
  .done h1 { font-size:20px; margin-bottom:10px; }
  .done p { color:#374151; margin:0 0 8px; font-size:14px; } .done .lead { color:var(--ink); font-weight:600; }
  .done .sum { text-align:left; margin:20px 0 16px; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  .done .sum-h { font-size:12px; font-weight:700; color:var(--dim); background:var(--bg); padding:8px 14px; border-bottom:1px solid var(--line); }
  .done table { width:100%; border-collapse:collapse; font-size:13.5px; }
  .done th { width:34%; text-align:left; font-weight:500; color:var(--dim); padding:7px 14px; vertical-align:top; }
  .done td { padding:7px 14px; word-break:break-all; }
  .done .close { color:var(--dim); font-size:13px; margin-top:4px; }`;

const L = {
  ko: { sub: '참가 신청서', consent: '행사 운영(안내·연락)을 위해 위 정보를 수집·이용하는 데 동의합니다. 행사 종료 후 주최 측 DB에 보관되며, 요청하시면 삭제합니다.',
    send: '제출하기', need: '필수 항목을 채워 주세요', badMail: '이메일 주소를 확인해 주세요', noConsent: '개인정보 수집·이용에 동의해 주세요',
    done: '참가 신청이 접수되었습니다', fail: '일시적인 오류로 신청을 접수하지 못했습니다. 잠시 후 다시 시도해 주시기 바랍니다.',
    doneLead: (ev) => `${ev} 참가 신청이 정상적으로 접수되었습니다.`,
    doneNext: '사무국에서 신청 내용을 확인한 후, 기재하신 이메일로 참가 확정 및 행사 안내를 보내드릴 예정입니다.',
    doneSum: '접수 내용', doneAt: '접수 일시', doneClose: '신청해 주셔서 감사합니다. 이 창은 닫으셔도 됩니다.',
    gone: '유효하지 않은 링크이거나 신청이 마감되었습니다. 행사 사무국으로 문의해 주시기 바랍니다.',
    badNum: (lab) => `«${lab}»에는 숫자만 적어 주세요 (0~999)` },
  en: { sub: 'Registration', consent: 'I agree that the information above may be collected and used to run this event (notices and contact). It is kept in the organizer\'s database and deleted on request.',
    send: 'Submit', need: 'Please fill in the required fields', badMail: 'Please check your email address', noConsent: 'Please agree to the data collection notice',
    done: 'Registration received', fail: 'We were unable to process your registration due to a temporary error. Please try again shortly.',
    doneLead: (ev) => `Your registration for ${ev} has been successfully received.`,
    doneNext: 'Our secretariat will review your submission and send confirmation and event details to the email address you provided.',
    doneSum: 'Submission summary', doneAt: 'Received', doneClose: 'Thank you for registering. You may now close this window.',
    gone: 'This link is no longer valid or registration has closed. Please contact the event secretariat.',
    badNum: (lab) => `Please enter numbers only for “${lab}” (0–999)` },
};
/* «데모» 링크의 제목·접수 완료 문구 — «참가 확정»을 약속하지 않는다(선정·일정은 사무국이 조율해 따로 안내) */
const DEMO_L = {
  ko: { sub: '참가기업 데모 신청', done: '데모 신청이 접수되었습니다',
    doneLead: (ev) => `${ev} 참가기업 데모 신청이 정상적으로 접수되었습니다.`,
    doneNext: '데모는 강의 사이 10분 동안 제2전시장 이벤트인사이트 클래스 무대에서 진행됩니다. 사무국에서 신청 내용을 확인한 뒤 일정을 조율해 기재하신 연락처로 따로 안내드리겠습니다.' },
  en: { sub: 'Exhibitor Demo Application', done: 'Demo application received',
    doneLead: (ev) => `Your exhibitor demo application for ${ev} has been successfully received.`,
    doneNext: 'Demos take place in 10-minute slots between lectures on the Event Insight Class stage in Exhibition Hall 2. Our secretariat will review your application, coordinate the schedule and contact you separately.' },
};
const textsFor = (row, lang) => (isDemo(row && row.role) ? { ...L[lang], ...DEMO_L[lang] } : L[lang]);
const langOf = (q) => (q === 'en' ? 'en' : 'ko');
const period = (a, b) => [a, b].filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i).join(' ~ ');

/* css = 이 페이지에만 더할 규칙(헤더 이미지가 있을 때만) — 없으면 예전과 같은 바이트 */
function shell(title, body, lang, css = '') {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title><style>${PAGE_CSS}${css}</style></head><body><main>${body}</main></body></html>`;
}

/* 바이어·참가자 링크에만 붙는 칸 — 참가목적(필수)·선호분야·문의사항 */
function visitorFields(lang, pick) {
  const t = V[lang], sel = new Set(pick.pref || []);
  return `<label for="f-purpose">${esc(t.purpose)}<span class="req">*</span></label>
    <select id="f-purpose" name="purpose" required>
      <option value=""${pick.purpose ? '' : ' selected'} disabled>${esc(t.purposePick)}</option>
      ${PURPOSES.map((p) => `<option value="${p.k}"${pick.purpose === p.k ? ' selected' : ''}>${esc(p[lang])}</option>`).join('')}
    </select>
    <label>${esc(t.fields)} <span class="hint">${esc(t.fieldsHint)}</span></label>
    <div class="chips">${PREF_FIELDS.map((f, i) => `<label class="chip" for="f-pref-${i}"><input type="checkbox" id="f-pref-${i}" name="pref" value="${esc(f.ko)}"${sel.has(f.ko) ? ' checked' : ''}>${esc(f[lang])}</label>`).join('')}</div>
    <label for="f-message">${esc(t.message)}</label>
    <textarea id="f-message" name="message" maxlength="2000" placeholder="${esc(t.messagePh)}">${esc(pick.message)}</textarea>`;
}

/* 받을 항목 하나 → 신청서 칸. 기본 5칸은 예전과 같은 input(name=key), 나머지는 name=«x.<보내는 이름>» */
const MULTI_HINT = { ko: '(여러 개 고를 수 있어요)', en: '(Multiple selection allowed)' };
/* 안내 글·칸 아래 도움말·숫자 칸 — 이걸 쓰는 신청서에만 붙인다(안 쓰는 링크는 예전과 같은 바이트) */
const ITEM_CSS = `
  .note { margin:0 0 4px; padding:12px 14px; background:#eff6ff; border:1px solid #dbeafe; border-radius:10px; color:#1e3a8a; font-size:14px; white-space:pre-line; }
  .fhint { font-size:12.5px; color:var(--dim); margin:-2px 0 6px; }
  input.num { max-width:180px; }`;
const itemsCss = (items) => (items && items.some((it) => !it.hidden && (it.type === 'note' || it.type === 'number' || it.hint || it.hintEn)) ? ITEM_CSS : '');
const hintOf = (it, lang) => {
  const h = lang === 'en' ? it.hintEn || it.hint : it.hint;
  return h ? `<div class="fhint">${esc(h)}</div>` : '';
};
function itemField(it, i, lang, vals) {
  const lab = esc(it[lang] || it.ko), req = it.need ? '<span class="req">*</span>' : '', id = `f-${i}`;
  if (it.type === 'note') return `<p class="note">${lab}</p>`;
  const val = String(itemVal(it, vals)), hint = hintOf(it, lang);
  if (it.base) {
    const f = FIELDS.find((x) => x.k === it.k);
    return `<label for="${id}">${lab}${req}</label>${hint}<input id="${id}" name="${f.k}" maxlength="${f.max}"${it.need ? ' required' : ''} type="${f.type || 'text'}" value="${esc(val)}" autocomplete="${{ name: 'name', org: 'organization', title: 'organization-title', email: 'email', phone: 'tel' }[f.k] || 'off'}">`;
  }
  const name = esc('x.' + it.k), need = it.need ? ' required' : '';
  if (it.type === 'number') return `<label for="${id}">${lab}${req}</label>${hint}<input class="num" id="${id}" name="${name}" type="number" inputmode="numeric" min="0" max="999" step="1" value="${esc(val)}"${need}>`;
  if (it.type === 'area') return `<label for="${id}">${lab}${req}</label>${hint}<textarea id="${id}" name="${name}" maxlength="2000"${need}>${esc(val)}</textarea>`;
  if (it.type === 'check') return `<label class="consent"><input type="checkbox" id="${id}" name="${name}" value="${CHECK_VALUE}"${need}${val ? ' checked' : ''}>${lab}${req}</label>`;
  if (it.type === 'select' || it.type === 'multi') {
    const multi = it.type === 'multi', sel = new Set(multi ? val.split(', ') : [val]);
    return `<label>${lab}${req}${multi ? ` <span class="hint">${esc(MULTI_HINT[lang])}</span>` : ''}</label>${hint}
    <div class="chips">${it.opts.map((o, j) => `<label class="chip" for="${id}-${j}"><input type="${multi ? 'checkbox' : 'radio'}" id="${id}-${j}" name="${name}" value="${esc(o.ko)}"${!multi && it.need ? ' required' : ''}${sel.has(o.ko) ? ' checked' : ''}>${esc(o[lang] || o.ko)}</label>`).join('')}</div>`;
  }
  return `<label for="${id}">${lab}${req}</label>${hint}<input id="${id}" name="${name}" maxlength="200" type="text" value="${esc(val)}"${need}>`;
}

function formPage(row, lang, vals = {}, error = '', base = '') {
  const t = textsFor(row, lang), hero = heroImg(row, base);
  const head = `${hero}<div class="lang"><a href="?lang=ko" class="${lang === 'ko' ? 'on' : ''}">한국어</a><a href="?lang=en" class="${lang === 'en' ? 'on' : ''}">English</a></div>
    <h1>${esc(row.event_name || '')}</h1>
    <div class="meta">${esc(row.title || t.sub)}${period(row.date_start, row.date_end) ? ' · ' + esc(period(row.date_start, row.date_end)) : ''}${row.location ? ' · ' + esc(row.location) : ''}</div>`;
  const items = formItems(row);
  const fields = items ? items.map((it, i) => (it.hidden ? '' : itemField(it, i, lang, vals))).join('') : fieldsFor(row.role).map((f) => {
    const lab = `<label for="f-${f.k}">${esc(f[lang])}${f.need ? '<span class="req">*</span>' : ''}</label>`;
    const attrs = `id="f-${f.k}" name="${f.k}" maxlength="${f.max}"${f.need ? ' required' : ''}`;
    return lab + (f.area ? `<textarea ${attrs}>${esc(vals[f.k])}</textarea>`
      : `<input ${attrs} type="${f.type || 'text'}" value="${esc(vals[f.k])}" autocomplete="${{ name: 'name', org: 'organization', title: 'organization-title', email: 'email', phone: 'tel', country: 'country-name' }[f.k] || 'off'}">`);
  }).join('') + (isVisitor(row.role) ? visitorFields(lang, vals._pick || {}) : '');
  return shell(row.event_name || t.sub, `${head}<div class="card">
    ${error ? `<div class="err">${esc(error)}</div>` : ''}
    <form method="post" action="?lang=${lang}">
      ${fields}
      <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <label class="consent"><input type="checkbox" name="consent" value="yes" required>${esc(t.consent)}</label>
      <button type="submit">${esc(t.send)}</button>
    </form></div>`, lang, (hero ? HERO_CSS : '') + itemsCss(items));
}

/* 접수 완료 — 무엇이 어디로 접수됐는지 보여 준다(나중에 «제대로 냈나» 묻는 일이 줄도록) */
function donePage(row, v, lang) {
  const t = textsFor(row, lang), vt = V[lang], pick = v._pick || {};
  const pur = PURPOSES.find((p) => p.k === pick.purpose);
  const prefLab = (pick.pref || []).map((ko) => (PREF_FIELDS.find((f) => f.ko === ko) || {})[lang] || ko).join(', ');
  const items = formItems(row);
  const sum = items ? items.filter((it) => !it.hidden && itemVal(it, v))
    .map((it) => `<tr><th>${esc(it[lang] || it.ko)}</th><td>${esc(optLabel(it, itemVal(it, v), lang))}</td></tr>`).join('') : fieldsFor(row.role).filter((f) => v[f.k]).map((f) => `<tr><th>${esc(f[lang])}</th><td>${esc(v[f.k])}</td></tr>`).join('')
    + (pur ? `<tr><th>${esc(vt.purpose)}</th><td>${esc(pur[lang])}</td></tr>` : '')
    + (prefLab ? `<tr><th>${esc(vt.fields)}</th><td>${esc(prefLab)}</td></tr>` : '')
    + (pick.message ? `<tr><th>${esc(vt.message)}</th><td>${esc(pick.message)}</td></tr>` : '');
  const hero = heroImg(row);
  return shell(t.done, `${hero}<div class="card done">
    <div class="tick" aria-hidden="true">✓</div>
    <h1>${esc(t.done)}</h1>
    <p class="lead">${esc(t.doneLead(row.event_name || ''))}</p>
    <p>${esc(t.doneNext)}</p>
    ${sum ? `<div class="sum"><div class="sum-h">${esc(t.doneSum)}</div><table>${sum}
      <tr><th>${esc(t.doneAt)}</th><td>${esc(kstStamp(Date.now()))} (KST)</td></tr></table></div>` : ''}
    <p class="close">${esc(t.doneClose)}</p></div>`, lang, hero ? HERO_CSS : '');
}

const msgPage = (title, msg, lang) => shell(title, `<div class="card"><h1>${esc(title)}</h1><p style="color:#374151">${esc(msg)}</p></div>`, lang);

const publicRouter = express.Router();
publicRouter.use(express.urlencoded({ extended: false, limit: '20kb' }));
publicRouter.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});

/* 헤더 이미지 — 허용 목록(폴더에 있는 jpg·png 이름)에 있을 때만 그 파일을 보낸다. 경로를 이어 붙이지 않으니 폴더 밖으로 못 나간다.
   이미지는 배포와 함께만 바뀌니 하루 캐시(위의 no-store를 덮는다) */
publicRouter.get('/h/:file', (req, res) => {
  const name = String(req.params.file || '');
  if (!headerFiles().has(name)) return res.status(404).type('text').send('not found');
  res.set('Cache-Control', 'public, max-age=86400');
  res.sendFile(name, { root: HEADER_DIR, dotfiles: 'deny' });
});

publicRouter.get('/:token', async (req, res, next) => {
  const lang = langOf(req.query.lang);
  try {
    const row = await linkByToken(req.params.token);
    if (!row) return res.status(404).type('html').send(msgPage('—', L[lang].gone, lang));
    res.type('html').send(formPage(row, lang));
  } catch (e) { next(e); }
});

publicRouter.post('/:token', async (req, res, next) => {
  const lang = langOf(req.query.lang), t = L[lang];
  try {
    const row = await linkByToken(req.params.token);
    if (!row) return res.status(404).type('html').send(msgPage('—', t.gone, lang));
    const b = req.body || {};
    /* 숨은 칸을 채웠으면 사람이 아니다 — 받은 척만 한다 */
    if (clip(b.website)) return res.type('html').send(donePage(row, {}, lang));
    /* 링크에 받을 항목 목록이 있으면 그 목록으로 읽고 검사한다 */
    const items = formItems(row);
    const v = items ? itemsRow(b, items, row.role, lang) : cleanRow(b);
    /* 바이어·참가자 링크는 홈페이지 폼과 같은 칸 — 폼 칸(purpose·pref·message)을 홈페이지와 같은 extra로 바꾼다 */
    const pick = !items && isVisitor(row.role) ? visitorPick(b) : null;
    if (pick) { const ex = visitorExtra(pick, lang); if (Object.keys(ex).length) v.extra = ex; }
    const back = (msg) => res.status(400).type('html').send(formPage(row, lang, { ...v, _pick: pick || {} }, msg));
    if (items ? itemsMissing(items, v) : missingFor(row.role, v)) return back(t.need);
    const badNum = items && itemsInvalid(items, v);
    if (badNum) return back(t.badNum(badNum[lang] || badNum.ko));
    if (!EMAIL.test(v.email)) return back(t.badMail);
    if (b.consent !== 'yes') return back(t.noConsent);
    let subId;
    try {
      subId = await stage(row.event_id, row.role, row.token, 'link', v);
      await pool.query('UPDATE register_links SET submits = COALESCE(submits,0) + 1, last_at = $2 WHERE token = $1',
        [row.token, kstStamp(Date.now())]);
    } catch (e) { console.error('[register] 제출 실패:', e.message); return res.status(500).type('html').send(formPage(row, lang, { ...v, _pick: pick || {} }, t.fail)); }
    /* 구글 시트에도 — 실패해도 접수는 됐다(실패는 활동 기록에) */
    await sheetAfterStage(pool, row, v, subId);
    res.type('html').send(donePage(row, { ...v, _pick: pick || {} }, lang));
  } catch (e) { next(e); }
});

/* 행사 홈페이지가 제 신청서를 그대로 두고 여기로 보낸다 — POST /r/<열쇠>/submit
   본문은 JSON 글자({ name, org, title, email, phone, extra, consent }). text/plain으로 받아
   브라우저가 사전 확인(preflight) 없이 보내게 한다. 열쇠가 있어야 들어온다 */
publicRouter.options('/:token/submit', (req, res) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' });
  res.sendStatus(204);
});

publicRouter.post('/:token/submit', express.text({ type: '*/*', limit: '40kb' }), async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  try {
    const row = await linkByToken(req.params.token);
    if (!row) return res.status(404).json({ ok: false, error: 'closed' });
    let b = req.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
    if (!b || typeof b !== 'object') return res.status(400).json({ ok: false, error: 'bad' });
    if (clip(b.website)) return res.json({ ok: true });
    const v = cleanRow(b);
    if (missingFor(row.role, v)) return res.status(400).json({ ok: false, error: 'need' });
    if (!EMAIL.test(v.email)) return res.status(400).json({ ok: false, error: 'email' });
    if (b.consent !== 'yes') return res.status(400).json({ ok: false, error: 'consent' });
    const subId = await stage(row.event_id, row.role, row.token, 'link', v);
    await pool.query('UPDATE register_links SET submits = COALESCE(submits,0) + 1, last_at = $2 WHERE token = $1',
      [row.token, kstStamp(Date.now())]);
    /* 구글 시트에도 — 실패해도 접수는 됐다. 링크 설정을 켜기 전에 홈페이지의 no-cors 시트 전송을 빼야 두 줄이 안 생긴다 */
    await sheetAfterStage(pool, row, v, subId);
    res.json({ ok: true });
  } catch (e) { console.error('[register] 홈페이지 제출 실패:', e.message); res.status(500).json({ ok: false, error: 'fail' }); }
});

module.exports = router;
module.exports.acceptWith = acceptWith;
module.exports.undoWith = undoWith;
module.exports.stage = stage;
module.exports.ensure = ensure;
module.exports.publicRouter = publicRouter;
module.exports.FIELDS = FIELDS;
