/* 요약 실제·청구 부스 수(오너 12-24) — node --test backend-node/test/booth-qty-summary.test.js
   exhSummary().qty 한 곳에서 맨 위 «부스» 칸과 «부스 현황» 카드 표가 같이 쓴다 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
/* 화면 코드는 로그인 도구(firebase)를 https로 불러온다 — 계산만 시험하므로 빈 모듈로 바꿔 끼운다 */
require('node:module').registerHooks({
  resolve: (s, c, next) => (s.startsWith('https:') ? { url: s, format: 'module', shortCircuit: true } : next(s, c)),
  load: (u, c, next) => (u.startsWith('https:') ? { format: 'module', shortCircuit: true, source: STUB } : next(u, c)),
});
const STUB = ['initializeApp', 'getAuth', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword', 'sendPasswordResetEmail', 'signOut', 'onAuthStateChanged', 'setPersistence',
  'browserLocalPersistence', 'browserSessionPersistence'].map((n) => `export const ${n} = () => ({});`).join('\n');
const js = (p) => import(pathToFileURL(path.join(__dirname, '../../js', p)).href);
const ids = (l) => l.map((x) => x.id).join(',');

function browserish(){
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.sessionStorage ??= globalThis.localStorage;
  const el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][k].bind([]) : el), apply: () => el });
  globalThis.document ??= el; globalThis.addEventListener ??= () => {};
}

test('실제·청구 — 기업마다 boothQtyInfo를 더함, 타입별 합 = 전체, 미입력은 따로, 청구 0은 0', async () => {
  browserish();
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js'), T = await js('modules/exh-tab.js');
  S.EXHIBITORS.length = 0; S.EXH_ITEMS.length = 0;
  const x = (id, o) => ({ id, event_id: 'E', status: '준비중', booth_no: id.toUpperCase(), ...o });
  S.EXHIBITORS.push(
    x('a', { booth_type: '조립', booth_qty: '2' }),                          // 실제 = 청구(청구 칸 빔 → 실제와 같음)
    x('b', { booth_type: '조립', booth_qty: '3', billed_booth_qty: '2' }),   // 청구 < 실제
    x('c', { booth_type: '독립', booth_qty: '1', billed_booth_qty: '0' }),   // 청구 0 — 0 그대로
    x('d', { booth_type: '독립' }),                                          // 수량·청구 모두 빈 칸 → 미입력
    x('e', { booth_type: '조립', booth_qty: '1', booth_shared: 'yes' }),     // 공동 부스 — 요약 명단 밖
    x('f', { booth_qty: '2', billed_booth_qty: '1' }),                       // 타입 미지정
    x('g', { booth_type: '조립', booth_qty: '5', status: '취소' }),          // 취소 — 빠짐
    x('h', { booth_type: '조립', booth_qty: '4', scope: 'book' }),           // 협력사 — 빠짐
    x('i', { booth_type: '조립', booth_qty: '4', booth_no: '' }),            // 신청 중(부스 전) — 빠짐
    x('j', { booth_type: 'No Booth', booth_qty: '1', booth_confirmed: 'yes' }), // 부스 진행 안함 — 빠짐
  );
  const sum = C.summaryExhibitors('E');
  assert.equal(ids(sum.list), 'a,b,c,d,f');
  const s = T.exhSummary(sum.list);
  const t = s.qty.total;
  assert.deepEqual([t.n, t.actual, t.billed, t.noActual, t.noBilled], [5, 8, 5, 1, 1]);
  const by = Object.fromEntries(s.qty.types.map(r => [r.key, [r.n, r.actual, r.billed, r.noActual, r.noBilled]]));
  assert.deepEqual(by, { 조립: [2, 5, 4, 0, 0], 독립: [2, 1, 0, 1, 1], '': [1, 2, 1, 0, 0] });
  assert.equal(s.qty.types.at(-1).label, '타입 미지정');                    // 미지정은 맨 뒤 한 줄
  for(const k of ['n', 'actual', 'billed', 'noActual', 'noBilled'])
    assert.equal(s.qty.types.reduce((a, r) => a + r[k], 0), t[k], k);     // 타입별 합 = 전체
  /* 요약 부스 합계도 실제 기준(12-24) — 미입력 곳은 0, 기업리스트 boothQty(모르면 1부스)는 그대로 */
  assert.equal(s.booth.total, t.actual);
  assert.equal(T.boothQty(S.EXHIBITORS.find(e => e.id === 'd')), 1);
  /* 금액·청구 저장값은 건드리지 않는다 */
  assert.equal(S.EXHIBITORS.find(e => e.id === 'c').billed_booth_qty, '0');
  assert.equal(S.EXHIBITORS.find(e => e.id === 'd').booth_qty, undefined);
  /* 맨 위 «부스» 칸 = 표 «전체» 줄과 같은 숫자 */
  const html = T.renderExhSummary(sum);
  const top = html.match(/id="exh-sum-booth"[^>]*>([\s\S]*?<\/b>[\s\S]*?<\/b>)/)[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(top, `실제 ${t.actual}·청구 ${t.billed}`);
  assert.match(html, /수량 미입력 1곳/);
});

test('미입력이 없으면 실제 합 = 기존 총 부스 수', async () => {
  browserish();
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js'), T = await js('modules/exh-tab.js');
  S.EXHIBITORS.length = 0; S.EXH_ITEMS.length = 0;
  S.EXHIBITORS.push(
    { id: 'a', event_id: 'E', status: '준비중', booth_no: '1', booth_type: '조립', booth_qty: '2' },
    { id: 'b', event_id: 'E', status: '준비중', booth_no: '2', booth_type: '조립' },
  );
  S.EXH_ITEMS.push({ id: 'i1', exhibitor_id: 'b', category: 'booth', qty: '3', unit_price: '100', amount: '200' });   // 칸 비고 정산 줄 3부스(금액은 2부스치)
  const s = T.exhSummary(C.summaryExhibitors('E').list);
  assert.deepEqual([s.qty.total.actual, s.qty.total.billed, s.qty.total.noActual], [5, 4, 0]);
  assert.equal(s.qty.total.actual, s.booth.total);
});

test('실제 기준 — 국내+해외+미확인 = 타입 칩 합 = 층 칩 합 = 표 «전체» 실제 = 맨 위 «실제»(미입력 있음)', async () => {
  browserish();
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js'), T = await js('modules/exh-tab.js');
  S.EXHIBITORS.length = 0; S.EXH_ITEMS.length = 0; S.ORGS.length = 0;
  S.ORGS.push({ id: 'k', country: '대한민국' }, { id: 'u', country: '미국' });
  const x = (id, o) => ({ id, event_id: 'E', status: '준비중', booth_no: id, booth_floor: '1', ...o });
  S.EXHIBITORS.push(
    x('1', { org_id: 'k', booth_type: '조립', booth_qty: '3' }),
    x('2', { org_id: 'k', booth_type: '조립' }),                       // 국내 미입력
    x('3', { org_id: 'u', booth_type: '독립', booth_qty: '2', booth_floor: '3' }),
    x('4', { org_id: 'u', booth_type: '독립' , booth_floor: '3' }),    // 해외 미입력 — 이 타입·층은 실제 2뿐
    x('5', { booth_qty: '4' }),                                         // 국가 미확인 · 타입 미지정
    x('6', { org_id: 'u', booth_type: '부스만' }),                     // 타입 전체가 미입력 → 칩 없음
  );
  const sum = C.summaryExhibitors('E');
  const s = T.exhSummary(sum.list), t = s.qty.total;
  const add = (o) => Object.values(o).reduce((a, v) => a + v, 0);
  assert.deepEqual([t.actual, t.noActual], [9, 3]);
  assert.deepEqual(s.booth, { home: 3, away: 2, unknown: 4, total: 9 });
  assert.equal(s.booth.home + s.booth.away + s.booth.unknown, t.actual);
  assert.deepEqual(s.type, { 조립: 3, 독립: 2 });                      // 미입력만 있는 «부스만»은 칩 없음
  assert.equal(add(s.type) + s.typeNone, t.actual);
  assert.deepEqual(s.floor, { '1층': 7, '3층': 2 });                    // «부스 현황» 층 표가 그대로 쓰는 값
  assert.equal(add(s.floor), t.actual);
  const html = T.renderExhSummary(sum);
  const top = html.match(/id="exh-sum-booth"[^>]*>([\s\S]*?<\/b>)/)[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(top, `실제 ${t.actual}`);
  assert.match(html, /수량 미입력 3곳/);
  assert.match(html, /국내 3 · 해외 2 · 미확인 4/);
  assert.equal((html.match(/수량 미입력/g) || []).length, 1);          // 미입력 알림은 한 줄만
});

test('미입력 0이면 전과 같음 — 실제 합 = 기존 boothQty 합', async () => {
  browserish();
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js'), T = await js('modules/exh-tab.js');
  S.EXHIBITORS.length = 0; S.EXH_ITEMS.length = 0; S.ORGS.length = 0;
  S.EXHIBITORS.push(
    { id: 'a', event_id: 'E', status: '준비중', booth_no: '1', booth_floor: '1', booth_type: '조립', booth_qty: '2' },
    { id: 'b', event_id: 'E', status: '준비중', booth_no: '2', booth_floor: '2', booth_type: '독립', booth_qty: '1' },
    { id: 'c', event_id: 'E', status: '준비중', booth_no: '3', booth_floor: '2', booth_qty: '3' },
  );
  const l = C.summaryExhibitors('E').list, s = T.exhSummary(l);
  const old = l.reduce((a, x) => a + T.boothQty(x), 0);
  assert.equal(s.booth.total, old);
  assert.deepEqual(s.floor, { '1층': 2, '2층': 4 });
  assert.deepEqual(s.type, { 조립: 2, 독립: 1 });
  assert.equal(s.typeNone, 3);
  assert.equal(s.qty.total.noActual, 0);
});
