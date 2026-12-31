/* 간판 언어(행사 설정 fascia_lang)·간판명 확인 완료/미확인(오너 12-31) — node --test backend-node/test/fascia-lang.test.js
   판단은 js/modules/exh-tab.js fasciaName 한 곳. 확인 값은 새 칸 없이 «간판명 확정»(baseRecvAt) 그대로 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
require('node:module').registerHooks({
  resolve: (s, c, next) => (s.startsWith('https:') ? { url: s, format: 'module', shortCircuit: true } : next(s, c)),
  load: (u, c, next) => (u.startsWith('https:') ? { format: 'module', shortCircuit: true, source: STUB } : next(u, c)),
});
const STUB = ['initializeApp', 'getAuth', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword', 'sendPasswordResetEmail', 'signOut', 'onAuthStateChanged', 'setPersistence',
  'browserLocalPersistence', 'browserSessionPersistence'].map((n) => `export const ${n} = () => ({});`).join('\n');
const js = (p) => import(pathToFileURL(path.join(__dirname, '../../js', p)).href);

function browserish(){
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.sessionStorage ??= globalThis.localStorage;
  const el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][k].bind([]) : el), apply: () => el });
  globalThis.document ??= el; globalThis.addEventListener ??= () => {};
  globalThis.alert = () => { throw new Error('alert 뜸'); };
}

async function setup(){
  browserish();
  const S = await js('state.js'), C = await js('features/exhibition/exh-calc.js'), T = await js('modules/exh-tab.js');
  S.setApiBaseUrl('');   // 테스트 로그인과 같다 — 저장이 서버로 안 가고 {ok:true, offline}
  S.EXHIBITORS.length = 0; S.EXH_ITEMS.length = 0; S.ORGS.length = 0;
  S.ORGS.push({ id: 'o1', name_ko: '주식회사 가나', name_en: 'GANA Co., Ltd.' }, { id: 'o2', name_ko: '다라', name_en: '' });
  C.setExhCfg('KO', { fascia_lang: 'ko' });
  C.setExhCfg('EN', {});
  return { S, C, T };
}
const row = (id, ev, o) => ({ id, event_id: ev, status: '준비중', booth_no: id, booth_type: '조립부스 (3*3)', ...o });

test('간판 언어 — 기본은 영문, fascia_lang=ko 행사만 국문(칸 이름·대신 쓰는 이름·이름 없음 경고)', async () => {
  const { S, T } = await setup();
  const en1 = row('e1', 'EN', { org_id: 'o1' }), en2 = row('e2', 'EN', { org_id: 'o2' });
  const ko1 = row('k1', 'KO', { org_id: 'o1' }), ko2 = row('k2', 'KO', { org_id: 'o2' }), ko3 = row('k3', 'KO', { org_id: 'o1', fascia_name: 'GANA' });
  const ko4 = row('k4', 'KO', { org_id: 'o1', book_name_ko: '가나' });
  S.EXHIBITORS.push(en1, en2, ko1, ko2, ko3, ko4);
  assert.equal(T.fasciaLang('EN'), 'en'); assert.equal(T.fasciaLang('없는행사'), 'en'); assert.equal(T.fasciaLang('KO'), 'ko');
  // 영문 행사 — 지금과 같다
  assert.equal(T.fasciaName(en1), 'GANA Co., Ltd.');
  assert.equal(T.fasciaName(en2), '');                                   // 영문명 없으면 국문으로 되돌리지 않음
  assert.deepEqual(T.baseState(en2), { state: 'warn', text: '영문명 없음' });
  assert.equal(T.fasciaText(en1).label, '간판명 (영문)');
  // 국문 행사
  assert.equal(T.fasciaName(ko1), '주식회사 가나');
  assert.equal(T.fasciaName(ko2), '다라');                               // 영문명이 없어도 국문이 있으니 경고 없음
  assert.equal(T.baseState(ko2).text, '미수령');
  assert.equal(T.fasciaName(ko3), 'GANA');                               // 따로 적은 간판명이 먼저
  assert.equal(T.fasciaName(ko4), '가나');                               // 도록 게재 국문명이 CRM 이름보다 먼저
  assert.equal(T.fasciaText(ko1).label, '간판명 (국문)');
  assert.equal(T.fasciaText(ko1).none, '국문명 없음');
  const ko5 = row('k5', 'KO', { company_name: '' });                     // 국문명도 없으면 국문 경고
  assert.deepEqual(T.baseState(ko5), { state: 'warn', text: '국문명 없음' });
});

test('확인 완료/미확인 — base_recv_at(그래픽 항목 있으면 received_at)을 그대로 쓰고, 제작 완료는 안 건드림', async () => {
  const { S, T } = await setup();
  const saved = [];
  window.setItemField = async (id, f, v) => { const i = S.EXH_ITEMS.find((r) => r.id === id); i[f] = v; saved.push(['item', id, f, v]); return true; };
  const a = row('a', 'KO', { org_id: 'o1' });
  const b = row('b', 'KO', { org_id: 'o1', base_recv_at: '2026-12-01', base_done_at: '2026-12-05' });  // 제작 완료
  const c = row('c', 'KO', { company_name: '' });                                                         // 이름 없음
  const d = row('d', 'EN', { org_id: 'o1', booth_type: '독립부스 (3*3)' });                             // 간판 대상 아님
  const g = row('g', 'KO', { org_id: 'o1' });                                                             // 그래픽 항목 있음
  S.EXHIBITORS.push(a, b, c, d, g);
  S.EXH_ITEMS.push({ id: 'i1', exhibitor_id: 'g', category: 'graphic', origin: 'booth', name: '상호 간판', received_at: '', done_at: '' });
  assert.equal(T.baseItems(g).length, 1, '그래픽 항목이 기본 제공으로 잡혀야 시험이 뜻이 있다');

  assert.equal(T.fasciaOk(a), false);
  assert.match(T.fasciaOkButton(a), /미확인/);
  assert.equal(T.fasciaOkBlock(b).includes('제작 완료'), true);           // 제작 완료 → 미확인으로 못 되돌림
  assert.match(T.fasciaOkButton(b), / disabled/);
  assert.equal(T.fasciaOkBlock(c).includes('국문 이름이 없어'), true);
  assert.equal(T.fasciaOkBlock(d), '이 부스는 간판 대상이 아니에요');

  await T.toggleFasciaOk('a');
  assert.equal(T.fasciaOk(a), true, '눌러서 확인 완료');
  assert.match(a.base_recv_at, /^\d{4}-\d{2}-\d{2}$/);
  await T.toggleFasciaOk('a');
  assert.equal(a.base_recv_at, '', '다시 눌러 미확인');

  await T.toggleFasciaOk('b');                                            // 막힘 — 값 그대로
  assert.deepEqual([b.base_recv_at, b.base_done_at], ['2026-12-01', '2026-12-05']);
  await T.toggleFasciaOk('c');
  assert.equal(c.base_recv_at, undefined);

  await T.toggleFasciaOk('g');                                            // 항목이 있으면 항목 줄의 받은 날
  assert.equal(saved.length, 1); assert.equal(saved[0][2], 'received_at');
  assert.equal(T.fasciaOk(g), true); assert.equal(g.base_recv_at, undefined);
});

test('기본 시공 보기 — 확인 완료 N / 미확인 N, 미확인만 보기, 친환경 특별관(332)도 간판 목록에', async () => {
  const { S, T } = await setup();
  const B = await js('features/exhibition/exh-book.js'), U = await js('features/exhibition/exh-ui.js');
  const list = [
    row('201', 'KO', { org_id: 'o1', base_recv_at: '2026-12-30' }),
    row('202', 'KO', { org_id: 'o2' }),
    row('332', 'KO', { org_id: 'o1', booth_type: '친환경 특별관 6㎡' }),
    row('100', 'KO', { org_id: 'o1', booth_type: '독립부스 (3*3)' }),
  ];
  S.EXHIBITORS.push(...list);
  S.setExhEvent('KO');
  U.exhUi.baseFil = ''; U.exhUi.baseUnconf = false;
  let html = B.renderBaseView(list);
  assert.match(html, /확인 완료 1</);
  assert.match(html, /미확인 2</);
  assert.match(html, /간판명 확인<\/th>/);
  assert.match(html, /간판은 국문으로 나갑니다/);
  assert.equal((html.match(/data-fascia-ok=/g) || []).length, 3);       // 간판 3곳(조립 2 + 친환경 특별관 1)
  assert.ok(html.includes('친환경 특별관 6㎡'));
  U.exhUi.baseUnconf = true;
  html = B.renderBaseView(list);
  assert.equal((html.match(/data-fascia-ok="no"/g) || []).length, 2);
  assert.equal((html.match(/data-fascia-ok="yes"/g) || []).length, 0);
  U.exhUi.baseUnconf = false;
  // 영문 행사는 문구가 그대로
  S.setExhEvent('EN');
  const en = [row('301', 'EN', { org_id: 'o2' })];
  S.EXHIBITORS.push(...en);
  html = B.renderBaseView(en);
  assert.match(html, /영문명 없음 1/);
  assert.match(html, /간판은 영문으로 나갑니다/);
});

test('친환경 특별관을 간판으로 넣어도 부스 수·청구·요약 숫자는 그대로', async () => {
  const { S, C, T } = await setup();
  const x = row('332', 'KO', { org_id: 'o1', booth_type: '친환경 특별관 6㎡', booth_qty: '1', billed_booth_qty: '1' });
  S.EXHIBITORS.push(x);
  assert.deepEqual(C.boothQtyInfo(x).actual, 1);
  const s = T.exhSummary([x]);
  assert.deepEqual([s.qty.total.n, s.qty.total.actual, s.qty.total.billed], [1, 1, 1]);
  assert.equal(T.isSelfBuild(x), false);
  assert.equal(T.baseKind(x), 'fascia');
});

/* ── 12-31 2차: 있던 날짜 지키기 ── */
async function setup2(){
  const env = await setup();
  const { S } = env;
  const log = [];
  window.setItemField = async (id, f, v) => { const i = S.EXH_ITEMS.find((r) => r.id === id); log.push([id, f, v]); i[f] = v; return true; };
  const item = (id, ex, name, o = {}) => ({ id, exhibitor_id: ex, category: 'graphic', origin: 'booth', name, received_at: '', done_at: '', ...o });
  return { ...env, log, item };
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('간판 항목 2개 중 1개만 받은 곳 — 눌러도 옛 날짜는 그대로, 빈 줄만 오늘로', async () => {
  const { S, T, log, item } = await setup2();
  const x = row('p', 'KO', { org_id: 'o1' });
  S.EXHIBITORS.push(x);
  S.EXH_ITEMS.push(item('s1', 'p', 'G-900 부스 간판 제작 (앞면)', { received_at: '2026-12-01' }), item('s2', 'p', 'G-901 부스 간판 제작 (옆면)'));
  assert.equal(T.fasciaOk(x), false);
  await T.toggleFasciaOk('p');
  const [a, b] = S.EXH_ITEMS;
  assert.equal(a.received_at, '2026-12-01', '있던 날짜를 덮지 않음');
  assert.equal(b.received_at, today());
  assert.deepEqual(log.map(l => l[0]), ['s2'], '빈 줄만 저장');
  assert.equal(T.fasciaOk(x), true);
  assert.equal(T.fasciaOkDate(x), today());
});

test('간판 + 벽면 — 간판 확인은 벽면 받은 날을 안 바꾸고, 미확인으로 되돌려도 벽면은 그대로', async () => {
  const { S, T, log, item } = await setup2();
  const x = row('q', 'KO', { org_id: 'o1' });
  S.EXHIBITORS.push(x);
  S.EXH_ITEMS.push(item('w', 'q', 'G-131 벽면 그래픽 출력', { received_at: '2026-11-20' }), item('f', 'q', 'G-900 부스 간판 제작'));
  assert.deepEqual(T.fasciaTarget(x).items.map(i => i.id), ['f']);
  assert.equal(T.fasciaOk(x), false, '벽면만 받았으면 간판은 미확인');
  await T.toggleFasciaOk('q');
  const w = S.EXH_ITEMS.find(i => i.id === 'w'), f = S.EXH_ITEMS.find(i => i.id === 'f');
  assert.equal(w.received_at, '2026-11-20');
  assert.equal(f.received_at, today());
  await T.toggleFasciaOk('q');                                             // 오늘 찍은 것이라 묻지 않고 되돌림
  assert.equal(f.received_at, '');
  assert.equal(w.received_at, '2026-11-20', '벽면 받은 날 불변');
  assert.ok(log.every(l => l[0] === 'f'), '벽면 줄은 한 번도 저장 안 함');
  // 벽면을 비운 채 벽면만 미수령이어도 간판 확인은 간판 줄만 본다
  w.received_at = '';
  await T.toggleFasciaOk('q');
  assert.equal(w.received_at, '');
});

test('기본 제공 그래픽 중 하나만 제작 완료여도 미확인으로 못 되돌림 — 날짜 칸을 비워도 같음', async () => {
  const { S, T, log, item } = await setup2();
  const x = row('r', 'KO', { org_id: 'o1' });
  S.EXHIBITORS.push(x);
  S.EXH_ITEMS.push(item('f', 'r', 'G-900 부스 간판 제작', { received_at: '2026-12-10' }), item('w', 'r', 'G-131 벽면 그래픽 출력', { done_at: '2026-12-20' }));
  assert.equal(T.baseDoneAt(x), '', '전부 끝나야 완료라 baseDoneAt으로는 못 막는다');
  assert.match(T.fasciaOkBlock(x), /제작 완료\(2026-12-20\)/);
  let alerted = 0; globalThis.alert = () => { alerted++; };
  await T.toggleFasciaOk('r');
  await T.setFasciaOkDate('r', '');
  assert.equal(S.EXH_ITEMS[0].received_at, '2026-12-10');
  assert.equal(log.length, 0);
  assert.equal(alerted, 1, '날짜를 비우려 하면 까닭을 한 번 알림');
  globalThis.alert = () => { throw new Error('alert 뜸'); };
});

test('확인 날짜 고치기 — 단추 옆 날짜 칸, 오늘 아닌 날짜를 미확인으로 되돌릴 땐 지워질 날짜를 보여 주고 확인', async () => {
  const { S, T, item } = await setup2();
  const x = row('d', 'KO', { org_id: 'o1', base_recv_at: '2026-12-05' });       // 항목 없음 → 기업 칸
  const y = row('e', 'KO', { org_id: 'o1' });
  S.EXHIBITORS.push(x, y);
  S.EXH_ITEMS.push(item('fy', 'e', 'G-900 부스 간판 제작', { received_at: '2026-12-02' }));
  assert.match(T.fasciaOkButton(x), /data-fascia-date="1" value="2026-12-05"/);
  assert.doesNotMatch(T.fasciaOkButton(row('n', 'KO', { org_id: 'o1' })), /data-fascia-date/, '미확인은 날짜 칸 없음');
  await T.setFasciaOkDate('d', '2026-12-15');
  assert.equal(x.base_recv_at, '2026-12-15');
  await T.setFasciaOkDate('e', '2026-12-16');
  assert.equal(S.EXH_ITEMS.find(i => i.id === 'fy').received_at, '2026-12-16');
  // 되돌리기 — 묻고, 아니오면 그대로
  const asked = [];
  globalThis.confirm = (m) => { asked.push(m); return false; };
  await T.toggleFasciaOk('d');
  assert.equal(x.base_recv_at, '2026-12-15');
  assert.match(asked[0], /2026-12-15/);
  globalThis.confirm = (m) => { asked.push(m); return true; };
  await T.toggleFasciaOk('d');
  assert.equal(x.base_recv_at, '');
  assert.equal(asked.length, 2);
});

test('간판 항목을 못 가리는 곳(그래픽 2개, 이름에 «간판» 없음) — 단추 대신 예전 날짜 칸, 누름은 아무것도 안 바꿈', async () => {
  const { S, T, log, item } = await setup2();
  const x = row('u', 'KO', { org_id: 'o1' });
  S.EXHIBITORS.push(x);
  S.EXH_ITEMS.push(item('a', 'u', 'G-131 벽면 그래픽 출력', { received_at: '2026-12-01' }), item('b', 'u', 'G-132 상단 사인물'));
  assert.equal(T.fasciaTarget(x).mode, 'date');
  const html = T.fasciaOkButton(x);
  assert.match(html, /type="date"/); assert.doesNotMatch(html, /<button/);
  await T.toggleFasciaOk('u');
  assert.equal(log.length, 0);
  // 일괄 «제작 완료»가 확정을 함께 찍을 때는 빈 줄만 채운다
  await T.fillFasciaOk('u', '2026-12-30');
  assert.deepEqual(S.EXH_ITEMS.map(i => i.received_at), ['2026-12-01', '2026-12-30']);
});

test('저장 실패 알림은 한 번 — 간판 줄 둘 중 첫 줄에서 실패하면 멈춘다', async () => {
  const { S, T, item } = await setup2();
  const x = row('z', 'KO', { org_id: 'o1' });
  S.EXHIBITORS.push(x);
  S.EXH_ITEMS.push(item('z1', 'z', '간판 앞면'), item('z2', 'z', '간판 옆면'));
  let alerts = 0, calls = 0;
  window.setItemField = async () => { calls++; alerts++; return false; };     // 실제 저장 함수는 실패 때 한 번 알린다
  await T.toggleFasciaOk('z');
  assert.equal(calls, 1); assert.equal(alerts, 1);
  assert.equal(T.fasciaOk(x), false);
});
