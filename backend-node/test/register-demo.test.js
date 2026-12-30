/* 참가기업 데모 신청 등록 링크 (routes/register.js — 참가 유형 «데모», 안내 글·도움말·숫자 칸) — 2026-12-30
   돌리기: backend-node에서 node --test test/register-demo.test.js
   운영 DB에 닿지 않는다 — 메모리 속 가짜 pool, 연락처 넣기도 가짜. 메일·시트 주소 없음. 이름·메일은 지어낸 값. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const http = require('http');

delete process.env.SHEET_WEBHOOK_URL;

/* ── 가짜 DB — register.js가 쓰는 SQL만 ── */
const db = { events: [{ id: 'EVK', name: '이벤트코리아 2027', date_start: '2027-01-26', date_end: '2027-01-27', location: '' }], links: [], subs: [], q: [] };
const withEv = (l) => { const e = db.events.find((x) => x.id === l.event_id); return { ...l, event_name: e.name, date_start: e.date_start, date_end: e.date_end, location: e.location }; };
const pool = {
  async query(sql, a = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    db.q.push(s);
    if (/^(CREATE TABLE|ALTER TABLE)/.test(s)) return { rows: [] };
    if (/^SELECT l\.\*, e\.name AS event_name/.test(s)) {
      const l = db.links.find((x) => x.token === a[0] && (!/enabled = 'yes'/.test(s) || x.enabled === 'yes'));
      return { rows: l ? [withEv(l)] : [] };
    }
    if (/^SELECT \* FROM register_links WHERE token/.test(s)) return { rows: db.links.filter((x) => x.token === a[0]) };
    if (/^SELECT data FROM register_submissions WHERE token/.test(s)) return { rows: db.subs.filter((x) => x.token === a[0]) };
    if (/^INSERT INTO register_submissions/.test(s)) { db.subs.push({ id: a[0], token: a[1], event_id: a[2], role: a[3], data: a[4], status: '', created_at: a[5], via: a[6] }); return { rows: [], rowCount: 1 }; }
    if (/^UPDATE register_links SET submits/.test(s)) return { rows: [], rowCount: 1 };
    if (/^UPDATE register_links SET fields/.test(s)) { const l = db.links.find((x) => x.token === a[0]); l.fields = a[1]; return { rows: [], rowCount: 1 }; }
    throw new Error('모르는 SQL: ' + s.slice(0, 80));
  },
};
const poolPath = require.resolve(path.join(__dirname, '../db/pool'));
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: pool };
/* 연락처 넣기 — 확정 시험용 가짜(같은 사람 찾기·기업DB 연결은 contact-upsert 시험이 본다) */
const upPath = require.resolve(path.join(__dirname, '../db/contact-upsert'));
require.cache[upPath] = { id: upPath, filename: upPath, loaded: true, exports: { contactUpserter: async () => async () => ({ id: '1735500000000001', created: true, by: '' }) } };

const express = require('express');
const reg = require('../routes/register');

const DEMO = 'DemoTestToken0000000001', VIS = 'VisitorTestToken0000001', EXH = 'ExhibitTestToken0000001';
db.links.push({ token: DEMO, event_id: 'EVK', role: '데모', title: '참가기업 데모 신청', enabled: 'yes', submits: 0 });
db.links.push({ token: VIS, event_id: 'EVK', role: '바이어', title: '바이어 사전등록', enabled: 'yes', submits: 0 });
/* 받을 항목을 저장한 다른 링크(새 형식 안 씀) — 화면·저장 모양이 예전 그대로여야 */
const EXH_ITEMS = [
  { k: 'name', ko: '대표자', en: 'CEO', type: 'text', need: true, hidden: false, opts: [], base: true },
  { k: 'org', ko: '회사명', en: 'Company', type: 'text', need: true, hidden: false, opts: [], base: true },
  { k: 'email', ko: '이메일', en: 'Email', type: 'text', need: true, hidden: false, opts: [], base: true },
  { k: '부스수', ko: '부스 수', en: 'Booths', type: 'text', need: false, hidden: false, opts: [] },
  { k: 'title', ko: '직함', en: 'Job title', type: 'text', need: false, hidden: true, opts: [], base: true },
  { k: 'phone', ko: '전화', en: 'Phone', type: 'text', need: false, hidden: true, opts: [], base: true },
];
db.links.push({ token: EXH, event_id: 'EVK', role: '전시참가기업', title: '전시부스 참가신청', enabled: 'yes', submits: 0, fields: JSON.stringify(EXH_ITEMS) });

let base, srv;
test.before(async () => {
  const app = express();
  app.use('/r', reg.publicRouter);
  app.use('/api/register', express.json(), (req, res, next) => { req.user = { name: '시험' }; next(); }, reg);
  srv = http.createServer(app);
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => srv.close());

const get = (p) => fetch(base + p).then(async (r) => ({ status: r.status, text: await r.text() }));
/* 복수 선택은 같은 이름을 여러 번 — 브라우저 폼 제출과 같게 */
const formBody = (form) => { const u = new URLSearchParams(); Object.entries(form).forEach(([k, v]) => [].concat(v).forEach((x) => u.append(k, x))); return u.toString(); };
const post = (p, form) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: formBody(form) })
  .then(async (r) => ({ status: r.status, text: await r.text() }));
const api = (p, method, body) => fetch(base + '/api/register' + p, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

/* 데모 신청서 칸 번호(f-<i>) — 기본 목록 순서. 0 안내 글, 1 기업명, 2 담당자, 3 연락처, 4 이메일, 5 직함(숨김), 6 시연, 7 희망 날짜, 8 세팅, 9 철수, 10 장비, 11 홍보영상, 12 참고 자료, 13 요청사항 */
const demoForm = (over = {}) => ({
  org: '가나시험상사', name: '김시험', phone: '010-0000-0000', email: 'kim@gana.test',
  'x.시연 품목·내용': '무선 조명 제어기', 'x.희망 날짜': '상관없음', 'x.세팅 시간(분)': '10', 'x.철수 시간(분)': '5',
  'x.필요 장비': ['전원', '화면'], 'x.홍보영상 링크': 'https://example.test/v', consent: 'yes', ...over,
});

test('데모 신청서 — 안내 글(10분·제2전시장 이벤트인사이트 클래스 무대)·홍보영상 30초 도움말·숫자 칸', async () => {
  const r = await get('/r/' + DEMO);
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<p class="note">강의 사이 10분 동안 제2전시장 이벤트인사이트 클래스 무대에서/);
  assert.match(r.text, /<div class="fhint">홍보영상은 30초 이내로 보내 주세요\.<\/div>/);
  assert.match(r.text, /name="x\.세팅 시간\(분\)" type="number" inputmode="numeric" min="0" max="999" step="1" value="" required/);
  assert.match(r.text, /name="x\.철수 시간\(분\)" type="number"[^>]*value="">/);
  assert.doesNotMatch(r.text, /name="x\.철수 시간\(분\)"[^>]*required/);
  assert.match(r.text, /참가기업 데모 신청/);
  assert.match(r.text, /\.note \{/);   // 이 신청서에만 붙는 규칙
  assert.doesNotMatch(r.text, /name="title"/);   // 직함 숨김
  assert.doesNotMatch(r.text, /컨퍼런스 무대|5분/);
  const en = await get('/r/' + DEMO + '?lang=en');
  assert.match(en.text, /Event Insight Class stage in Exhibition Hall 2/);
  assert.match(en.text, /Please keep the promo video within 30 seconds\./);
});

test('숫자 칸 — 서버가 숫자 아닌 값을 막는다(브라우저 검사를 건너뛰어도)', async () => {
  const n = db.subs.length;
  for (const bad of ['약 10분', '10분', '-3', '1000', '1.5']) {
    const r = await post('/r/' + DEMO, demoForm({ 'x.세팅 시간(분)': bad }));
    assert.strictEqual(r.status, 400, bad);
    assert.match(r.text, /<div class="err">«무대 세팅에 걸리는 시간\(분\)»에는 숫자만 적어 주세요 \(0~999\)<\/div>/, bad);
  }
  const r2 = await post('/r/' + DEMO, demoForm({ 'x.철수 시간(분)': '금방' }));
  assert.match(r2.text, /«철수에 걸리는 시간\(분\)»에는 숫자만/);
  const r3 = await post('/r/' + DEMO, demoForm({ 'x.세팅 시간(분)': '' }));
  assert.match(r3.text, /필수 항목을 채워 주세요/);
  const en = await post('/r/' + DEMO + '?lang=en', demoForm({ 'x.세팅 시간(분)': 'ten' }));
  assert.match(en.text, /Please enter numbers only for “Stage setup time \(minutes\)”/);
  assert.strictEqual(db.subs.length, n, '막힌 신청은 쌓이지 않는다');
});

test('데모 접수 — 완료 문구는 데모 안내(참가 확정 약속 없음), 저장값은 항목 key 그대로', async () => {
  const r = await post('/r/' + DEMO, demoForm({ 'x.철수 시간(분)': ' 5 ' }));
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<h1>데모 신청이 접수되었습니다<\/h1>/);
  assert.match(r.text, /이벤트코리아 2027 참가기업 데모 신청이 정상적으로 접수되었습니다\./);
  assert.match(r.text, /강의 사이 10분 동안 제2전시장 이벤트인사이트 클래스 무대에서 진행됩니다/);
  assert.doesNotMatch(r.text, /참가 확정|컨퍼런스 무대|5분/);
  assert.doesNotMatch(r.text, /class="note"/);   // 안내 글은 접수 내용 표에 안 들어간다
  const s = db.subs.at(-1);
  assert.strictEqual(s.role, '데모');
  const d = JSON.parse(s.data);
  assert.deepStrictEqual(Object.keys(d.extra), ['시연 품목·내용', '희망 날짜', '세팅 시간(분)', '철수 시간(분)', '필요 장비', '홍보영상 링크']);
  assert.strictEqual(d.extra['철수 시간(분)'], '5');
  assert.strictEqual(d.extra['필요 장비'], '전원, 화면');
  assert.ok(!('안내' in d.extra));
  const en = await post('/r/' + DEMO + '?lang=en', demoForm());
  assert.match(en.text, /Demo application received/);
  assert.doesNotMatch(en.text, /confirmation/);
});

test('다른 링크는 그대로 — 바이어(기본 칸)·전시(저장한 항목) 신청서·완료 문구에 새 규칙이 없다', async () => {
  for (const tok of [VIS, EXH]) {
    const r = await get('/r/' + tok);
    assert.doesNotMatch(r.text, /\.note \{|fhint|class="note"|type="number"/, tok);
  }
  const v = await post('/r/' + VIS, { name: '이바이어', org: '다라상사', email: 'lee@dara.test', phone: '010-0000-0001', purpose: 'trend', consent: 'yes' });
  assert.match(v.text, /<h1>참가 신청이 접수되었습니다<\/h1>/);
  assert.match(v.text, /참가 확정 및 행사 안내를 보내드릴 예정입니다/);
  const e = await post('/r/' + EXH, { name: '박대표', org: '마바전시', email: 'park@maba.test', 'x.부스수': '2', consent: 'yes' });
  assert.match(e.text, /<h1>참가 신청이 접수되었습니다<\/h1>/);
  assert.doesNotMatch(e.text, /데모/);
  assert.deepStrictEqual(JSON.parse(db.subs.at(-1).data).extra, { 부스수: '2' });
});

test('받을 항목 저장 — 숫자·안내 글·도움말을 받고, 안 쓰면 저장 모양이 예전과 같다', async () => {
  const plain = await api(`/link/${EXH}/fields`, 'PUT', { fields: EXH_ITEMS });
  assert.ok(plain.ok);
  assert.deepStrictEqual(JSON.parse(db.links.find((l) => l.token === EXH).fields), EXH_ITEMS);
  const items = [...EXH_ITEMS,
    { k: '안내1', ko: '긴 안내 글 '.repeat(20), en: '', type: 'note', need: true },
    { k: '인원', ko: '참석 인원', type: 'number', need: true, hint: '명 단위', hintEn: 'people' }];
  const r = await api(`/link/${EXH}/fields`, 'PUT', { fields: items });
  assert.ok(r.ok, r.error);
  const saved = JSON.parse(db.links.find((l) => l.token === EXH).fields);
  const note = saved.find((i) => i.k === '안내1'), num = saved.find((i) => i.k === '인원');
  assert.strictEqual(note.type, 'note'); assert.strictEqual(note.need, false);   // 안내 글은 필수가 없다
  assert.ok(note.ko.length > 80);   // 라벨(80자)보다 길게
  assert.deepStrictEqual([num.type, num.need, num.hint, num.hintEn], ['number', true, '명 단위', 'people']);
  await api(`/link/${EXH}/fields`, 'PUT', { fields: EXH_ITEMS });   // 되돌려 둔다
});

test('데모 링크 — 받을 항목을 저장하지 않아도 편집 창이 데모 목록을 연다', async () => {
  const r = await fetch(`${base}/api/register/link/${DEMO}/fields`).then((x) => x.json());
  assert.ok(r.ok);
  assert.strictEqual(r.custom, false);
  assert.deepStrictEqual(r.items.filter((i) => !i.hidden).map((i) => i.k),
    ['안내', 'org', 'name', 'phone', 'email', '시연 품목·내용', '희망 날짜', '세팅 시간(분)', '철수 시간(분)', '필요 장비', '홍보영상 링크', '참고 자료 링크', '요청사항']);
});

test('확정 — 참가 유형 «데모»로 넣고, 참가 메모는 데모 라벨로(안내 글 줄 없음)', async () => {
  const sub = db.subs.find((s) => s.role === '데모');
  const q = [];
  const client = {
    async query(sql, a = []) {
      const s = sql.replace(/\s+/g, ' ').trim(); q.push({ s, a });
      if (/^UPDATE register_submissions SET status = 'done'/.test(s)) return { rows: [{ ...sub, status: 'done' }] };
      if (/^SELECT name FROM events/.test(s)) return { rows: [{ name: '이벤트코리아 2027' }] };
      if (/^SELECT fields FROM register_links/.test(s)) return { rows: [{ fields: null }] };
      if (/^SELECT id, note, confirmed_at FROM participations/.test(s)) return { rows: [] };
      return { rows: [], rowCount: 1 };
    },
  };
  const r = await reg.acceptWith(client, sub.id, '시험');
  assert.strictEqual(r.role, '데모');
  const ins = q.find((x) => /^INSERT INTO participations/.test(x.s));
  assert.strictEqual(ins.a[3], '데모');
  assert.match(ins.a[4], /무대 세팅에 걸리는 시간\(분\): 10/);
  assert.match(ins.a[4], /기업 홍보영상 링크: https:\/\/example\.test\/v/);
  assert.doesNotMatch(ins.a[4], /강의 사이/);
});

test('데모만 신청한 기업은 전시 참가기업으로 자동 추가되지 않는다(전시 유형 목록에 «데모» 없음)', async () => {
  /* exh-calc.js는 화면 모듈(바깥 주소 import)이라 글자로 읽는다 */
  const src = require('fs').readFileSync(path.join(__dirname, '../../js/features/exhibition/exh-calc.js'), 'utf8');
  const EXH_ROLES = JSON.parse(/export const EXH_ROLES = (\[[^\]]*\]);/.exec(src)[1].replace(/'/g, '"'));
  assert.ok(!EXH_ROLES.includes('데모'));
  assert.ok(EXH_ROLES.includes('전시참가기업'));
});
