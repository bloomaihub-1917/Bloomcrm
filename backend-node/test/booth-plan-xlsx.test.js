/* 전시 배치도 엑셀(js/domain/booth-plan-xlsx.js) — node --test backend-node/test/booth-plan-xlsx.test.js
   칸 병합 = 부스 수(묶음은 한 덩어리) · 위치·크기 비율 · 색 · 빈 부스 · 떨어진 번호(359, 361) 두 칸 · 번호 겹침 · 구역 ·
   여러 홀(쪽 나눔) · 가로 1쪽 인쇄 · 부스 목록 합계 · 파일 이름.
   ExcelJS가 필요한 시험은 TM_XLSX_MODULES(exceljs가 든 node_modules 폴더)나 backend-node/node_modules에서 찾고, 없으면 건너뛴다.
   기업명은 가짜다. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '../..');
const load = () => import(pathToFileURL(path.join(ROOT, 'js/domain/booth-plan-xlsx.js')).href);
const lib = () => {
  for(const dir of [process.env.TM_XLSX_MODULES, path.join(__dirname, '../node_modules')].filter(Boolean)){
    try { return require(path.join(dir, 'exceljs')); } catch(e){ /* 다음 */ }
  }
  return null;
};
const ExcelJS = lib();
const JSZip = (() => { for(const dir of [process.env.TM_XLSX_MODULES, path.join(__dirname, '../node_modules')].filter(Boolean)){ try { return require(path.join(dir, 'jszip')); } catch(e){ /* 다음 */ } } return null; })();
const needLib = { skip: ExcelJS ? false : 'exceljs 없음 — TM_XLSX_MODULES로 폴더를 알려 주세요' };

const PAL = {
  states: {
    confirmed: { label: '확정', fill: '#EEF2FF', stroke: '#3B5BDB' },
    pending: { label: '미정', fill: '#FEF9C3', stroke: '#C97B0A' },
    empty: { label: '빈 부스', fill: '#FFFFFF', stroke: '#9C9890', dash: true },
    hold: { label: '보류', fill: '#F5F3FF', stroke: '#6D28D9', dash: true },
    org: { label: '주최측', fill: '#F0EDE8', stroke: '#6B6860' },
    blocked: { label: '배정불가', fill: '#FEF2F2', stroke: '#DC2626' },
  },
  zone: { fill: '#F5F3FF', stroke: '#6D28D9' }, dup: '#DC2626', text: { empty: '빈 부스' },
};
const LONG = '아주아주긴이름을가진국제바이오헬스케어솔루션주식회사';
const B = (no, x, y, state, names = [], extra = {}) => ({ no: String(no), x, y, w: 3, h: 3, state, names, memo: '', dup: false, ...extra });
/* 1홀: 359·361(떨어진 번호, 한 기업, 사이 360 빈 부스) · 401-402(맞붙은 2칸 묶음) · 501~503 ㄱ자 묶음 · 겹친 번호 600 두 칸 · 무대 구역 */
const H1 = {
  name: '1홀', width: 30, height: 20,
  booths: [
    B(359, 1, 1, 'confirmed', ['가나상사']), B(360, 4, 1, 'empty'), B(361, 7, 1, 'confirmed', ['가나상사']),
    B(401, 1, 6, 'pending', ['다라산업']), B(402, 4, 6, 'pending', ['다라산업']),
    B(501, 10, 6, 'confirmed', [LONG]), B(502, 13, 6, 'confirmed', [LONG]), B(503, 10, 9, 'confirmed', [LONG]),
    B(600, 20, 1, 'empty', [], { dup: true }), B(600, 23, 1, 'empty', [], { dup: true }),
    B(700, 20, 6, 'blocked', [], { memo: '기둥' }),
  ],
  groups: [
    { idx: [3, 4], no: '401-402', name: '다라산업', state: 'pending', rect: true },
    { idx: [5, 6, 7], no: '501-503', name: LONG, state: 'confirmed', rect: false },
  ],
  zones: [{ label: '무대', x: 1, y: 13, w: 12.4, h: 5.5 }],
};
const H2 = { name: '2홀', width: 20, height: 10, booths: [B(801, 0.6, 0.6, 'org', ['사무국'])], groups: [], zones: [] };
const T = (n, a, b, extra = {}) => ({ n, actual: a, billed: b, noActual: 0, noBilled: 0, rows: n, zero: 0, ...extra });
const DATA = {
  title: '테스트행사 전시 배치도', subtitle: 'x',
  palette: PAL,
  legend: [{ key: 'confirmed', label: '확정', n: 5 }, { key: 'pending', label: '미정', n: 2 }, { key: 'empty', label: '빈 부스', n: 3 },
    { key: 'hold', label: '보류', n: 0 }, { key: 'org', label: '주최측', n: 1 }, { key: 'blocked', label: '배정불가', n: 1 }],
  plans: [H1, H2],
  list: {
    placed: [
      { no: '359, 361', name: '가나상사', category: '바이오', type: '조립', size: '3×3m ×2 (18㎡)', actual: 2, billed: 2, note: '' },
      { no: '401-402', name: '다라산업', category: '', type: '독립', size: '3×3m ×2 (18㎡)', actual: 2, billed: 1, note: '청구≠실제' },
      { no: '501-503', name: LONG, category: '의료기기', type: '조립', size: '3×3m ×3 (27㎡)', actual: 3, billed: 3, note: '' },
    ],
    waiting: [{ no: '', name: '마바전자', category: '', type: '조립', size: '', actual: null, billed: null, note: '실제 수량 미입력' }],
    totals: { placed: T(3, 7, 6), waiting: T(1, 0, 0, { noActual: 1, noBilled: 1 }), all: T(4, 7, 6, { noActual: 1, noBilled: 1 }) },
  },
  listNotes: ['※ 메모'],
};

async function roundTrip(data){
  const m = await load();
  const { wb, clash } = m.buildBoothPlanWorkbook(ExcelJS, data);
  const buf = await wb.xlsx.writeBuffer();
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(buf);
  return { m, back, clash };
}
const text = (v) => (v && v.richText ? v.richText.map(t => t.text).join('') : String(v ?? ''));
/* 배치도 시트에서 «번호로 시작하는 칸»(부스) 찾기 — 병합 범위의 왼쪽 위 칸 */
function boothCells(ws){
  const out = [];
  ws.eachRow((row) => row.eachCell((c) => {
    if(c.isMerged && c.master !== c) return;
    const t = text(c.value);
    if(/^\d[\d\-, ]*$/.test(t.split('\n')[0])) out.push({ addr: c.address, t, no: t.split('\n')[0], fill: c.fill && c.fill.fgColor && c.fill.fgColor.argb, border: c.border });
  }));
  return out;
}

test('시트 두 장 — «배치도»·«부스 목록»', needLib, async () => {
  const { back } = await roundTrip(DATA);
  assert.deepStrictEqual(back.worksheets.map(w => w.name), ['배치도', '부스 목록']);
});

test('부스 칸 — 낱칸 + 네모 묶음은 한 덩어리, ㄱ자 묶음·떨어진 번호는 칸마다', needLib, async () => {
  const { back, clash } = await roundTrip(DATA);
  const ws = back.getWorksheet('배치도');
  const cells = boothCells(ws).filter(c => c.no !== '801');
  /* 1홀 11칸 = 359·360·361 + 401-402(한 덩어리) + 501·502·503 + 600·600 + 700 → 10덩어리 */
  assert.strictEqual(cells.length, 10);
  assert.deepStrictEqual(cells.map(c => c.no).sort(), ['359', '360', '361', '401-402', '501', '502', '503', '600', '600', '700'].sort());
  /* 떨어진 번호 359, 361 — 두 칸 다 그리고 기업명도 두 칸 다(사이 360은 빈 부스) */
  const t = Object.fromEntries(cells.map(c => [c.no, c.t]));
  assert.match(t['359'], /가나상사/);
  assert.match(t['361'], /가나상사/);
  assert.match(t['360'], /빈 부스/);
  assert.strictEqual(t['700'], '700\n배정불가');   // 칸 메모(기둥)는 넣지 않는다
  /* ㄱ자 묶음 — 첫 줄 첫 칸에만 기업명, 긴 이름도 자르지 않는다(셀이 줄바꿈) */
  assert.strictEqual(t['501'], '501\n' + LONG);
  assert.strictEqual(t['502'], '502');
  assert.strictEqual(clash, 0);
  /* 2홀 */
  assert.strictEqual(boothCells(ws).filter(c => c.no === '801').length, 1);
});

test('색 — 화면 상태 색, 빈 부스는 점선, 번호 겹침은 빨간 굵은 점선', needLib, async () => {
  const { back } = await roundTrip(DATA);
  const cells = boothCells(back.getWorksheet('배치도'));
  const by = (no) => cells.find(c => c.no === no);
  assert.strictEqual(by('359').fill, 'FFEEF2FF');
  assert.strictEqual(by('401-402').fill, 'FFFEF9C3');
  assert.strictEqual(by('360').fill, 'FFFFFFFF');
  assert.strictEqual(by('360').border.top.style, 'dashed');
  assert.strictEqual(by('700').fill, 'FFFEF2F2');
  assert.strictEqual(by('600').border.top.style, 'mediumDashed');
  assert.strictEqual(by('600').border.top.color.argb, 'FFDC2626');
});

test('위치·크기 비율 — 3m 칸끼리 열 너비 합·행 높이 합이 같고, 6m 묶음은 두 배', needLib, async () => {
  const { back } = await roundTrip(DATA);
  const ws = back.getWorksheet('배치도');
  const spanW = (addr) => {
    const m = Object.values(ws._merges).map(r => r.model).find(r => ws.getCell(r.top, r.left).address === addr);
    const g = m || { left: ws.getCell(addr).col, right: ws.getCell(addr).col, top: ws.getCell(addr).row, bottom: ws.getCell(addr).row };
    let w = 0, h = 0;
    for(let c = g.left; c <= g.right; c++) w += ws.getColumn(c).width;
    for(let r = g.top; r <= g.bottom; r++) h += ws.getRow(r).height;
    return { w, h, col: g.left, row: g.top };
  };
  const cells = boothCells(ws);
  const a = spanW(cells.find(c => c.no === '359').addr), b = spanW(cells.find(c => c.no === '361').addr);
  const g = spanW(cells.find(c => c.no === '401-402').addr);
  assert.ok(Math.abs(a.w - b.w) < 0.01 && Math.abs(a.h - b.h) < 0.01);
  assert.ok(Math.abs(g.w - 2 * a.w) < 0.01, `묶음 너비 ${g.w} ≈ 2 × ${a.w}`);
  assert.ok(Math.abs(g.h - a.h) < 0.01);
  /* 가로:세로 비율 — 열 너비(글자)×7px : 행 높이(pt)÷0.75px 가 1:1 */
  assert.ok(Math.abs(a.w * 7 - a.h / 0.75) < 1, `${a.w * 7}px vs ${a.h / 0.75}px`);
  /* 같은 줄(y=1)의 359·361은 같은 행에서 시작, 361은 359보다 오른쪽 */
  assert.strictEqual(a.row, b.row);
  assert.ok(b.col > a.col);
});

test('구역(무대)·범례·홀 쪽 나눔·가로 1쪽 인쇄', needLib, async () => {
  const { back } = await roundTrip(DATA);
  const ws = back.getWorksheet('배치도');
  const all = [];
  ws.eachRow(r => r.eachCell(c => all.push(text(c.value))));
  assert.ok(all.includes('무대'));
  for(const l of ['확정 5', '미정 2', '빈 부스 3', '보류 0', '주최측 1', '배정불가 1', '구역(무대·세미나 등)', '번호 겹침']) assert.ok(all.includes(l), l);
  assert.ok(all.some(t => /^1홀 — 부스 11칸/.test(t)));
  assert.ok(all.some(t => /^2홀 — 부스 1칸/.test(t)));
  const ps = ws.pageSetup;
  assert.strictEqual(ps.orientation, 'landscape');
  assert.ok(ps.scale >= 10 && ps.scale <= 100, String(ps.scale));
  /* 홀 사이 쪽 나눔 — 파일 XML의 rowBreaks(ExcelJS는 읽을 때 쪽 나눔을 되살리지 않아 처음 쓴 파일을 직접 본다) */
  if(JSZip){
    const { wb } = (await load()).buildBoothPlanWorkbook(ExcelJS, DATA);
    const z = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
    const xml = await z.file('xl/worksheets/sheet1.xml').async('string');
    assert.match(xml, /<rowBreaks count="1"/);
    assert.doesNotMatch(xml, /fitToPage="1"/);   // 맞춤은 쪽 나눔을 무시한다 — 배율로
    assert.match(xml, /scale="\d+"/);
  }
});

test('부스 목록 — 머리글, 배정·미배정 나눔, 소계·합계는 받은 값 그대로', needLib, async () => {
  const { m, back } = await roundTrip(DATA);
  const ws = back.getWorksheet('부스 목록');
  assert.deepStrictEqual(ws.getRow(2).values.slice(1), m.LIST_COLS.map(c => c[0]));
  const rows = [];
  ws.eachRow(r => rows.push(r.values.slice(1).map(text)));
  const find = (a) => rows.find(r => r[0] === a);
  assert.ok(rows.some(r => /^배정된 기업 — 3곳/.test(r[0])));
  assert.ok(rows.some(r => /^미배정 기업 — 1곳/.test(r[0])));
  assert.deepStrictEqual(find('배정 소계').slice(1, 7), ['3곳', '', '', '', '7', '6']);
  const tot = find('합계');
  assert.deepStrictEqual(tot.slice(1, 7), ['4곳', '', '', '', '7', '6']);
  assert.match(tot[7], /실제 수량 미입력 1곳/);
  /* 줄 합 = 합계 */
  const body = rows.filter(r => r[0] !== r[1] && r[1] && !/곳$/.test(r[1]) && r[1] !== '기업명');
  assert.strictEqual(body.length, 4);
  assert.strictEqual(body.reduce((a, r) => a + (+r[5] || 0), 0), 7);
  assert.strictEqual(body.reduce((a, r) => a + (+r[6] || 0), 0), 6);
  assert.ok(body.some(r => r[0] === '359, 361'));
});

test('담당자·연락처·금액 칸이 없다', needLib, async () => {
  const { back } = await roundTrip(DATA);
  const heads = back.getWorksheet('부스 목록').getRow(2).values.join('|');
  assert.doesNotMatch(heads, /담당|전화|메일|연락|금액|단가/);
});

test('파일 이름 — 행사명_배치도_YYYYMMDD.xlsx, 못 쓰는 글자는 뺀다', async () => {
  const m = await load();
  assert.strictEqual(m.boothPlanFileName('BIO KOREA 2026', new Date(2026, 11, 29)), 'BIO KOREA 2026_배치도_20261229.xlsx');
  assert.strictEqual(m.boothPlanFileName('A/B:C', new Date(2027, 0, 5)), 'ABC_배치도_20270105.xlsx');
});

test('크기 글 — 칸 크기 묶어 적기', async () => {
  const m = await load();
  assert.strictEqual(m.boothSizeText([]), '');
  assert.strictEqual(m.boothSizeText([{ w: 3, h: 3 }]), '3×3m');
  assert.strictEqual(m.boothSizeText([{ w: 3, h: 3 }, { w: 3, h: 3 }]), '3×3m ×2 (18㎡)');
  assert.strictEqual(m.boothSizeText([{ w: 3, h: 3 }, { w: 6, h: 3 }]), '3×3m, 6×3m (27㎡)');
});

test('겹친 칸 — 먼저 그린 칸의 번호·기업명·색은 그대로, 뒤 칸은 안내 줄에 번호로(구역 겹침도)', needLib, async () => {
  const over = { ...DATA, plans: [{ name: 'X홀', width: 12, height: 10, groups: [],
    zones: [{ label: '무대', x: 0, y: 6, w: 6, h: 3 }],
    booths: [B(1, 0, 0, 'confirmed', ['앞칸상사']), B(2, 1.5, 1.5, 'pending', ['뒤칸산업']), B(3, 3, 6, 'empty')] }] };
  const { back, clash } = await roundTrip(over);
  assert.strictEqual(clash, 2);
  const ws = back.getWorksheet('배치도');
  const all = [];
  ws.eachRow(r => r.eachCell(c => { if(!(c.isMerged && c.master !== c)) all.push({ t: text(c.value), fill: c.fill && c.fill.fgColor && c.fill.fgColor.argb }); }));
  const front = all.find(c => c.t.startsWith('1\n'));
  assert.strictEqual(front.t, '1\n앞칸상사');
  assert.strictEqual(front.fill, 'FFEEF2FF');
  assert.ok(!all.some(c => /뒤칸산업/.test(c.t)), '뒤 칸 글은 적지 않는다');
  assert.ok(all.some(c => c.t === '3\n빈 부스'));
  assert.ok(!all.some(c => c.t === '무대'), '부스와 겹친 구역 이름은 적지 않는다');
  assert.ok(all.some(c => /겹쳐 그리지 못한 칸 2개 — X홀 2, X홀 구역 무대/.test(c.t)));
});

test('칸 메모는 파일 어디에도 없다(상태 글·구역 이름은 남는다)', needLib, async () => {
  const SECRET = '홍길동 010-1234-5678';
  const d = { ...DATA, plans: [{ ...H1, booths: H1.booths.map(b => ({ ...b, memo: SECRET })) }, H2] };
  const m = await load();
  const { wb } = m.buildBoothPlanWorkbook(ExcelJS, d);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  if(JSZip){
    const z = await JSZip.loadAsync(buf);
    for(const f of Object.keys(z.files)) if(!z.files[f].dir){
      const x = await z.file(f).async('string');
      assert.ok(!x.includes('홍길동') && !x.includes('010-1234'), f);
    }
  }
  const back = new ExcelJS.Workbook(); await back.xlsx.load(buf);
  const all = [];
  back.worksheets.forEach(ws => ws.eachRow(r => r.eachCell(c => all.push(text(c.value)))));
  assert.ok(!all.some(t => t.includes('홍길동')));
  assert.ok(all.includes('700\n배정불가') && all.includes('무대') && all.some(t => t === '360\n빈 부스'));
});

test('기업명 «=1+1»은 수식이 아니라 글자로 저장된다', needLib, async () => {
  const d = { ...DATA,
    plans: [{ ...H1, booths: H1.booths.map(b => (b.no === '359' || b.no === '361' ? { ...b, names: ['=1+1'] } : b)) }],
    list: { ...DATA.list, placed: [{ ...DATA.list.placed[0], name: '=1+1', note: '=SUM(A1)' }, ...DATA.list.placed.slice(1)] } };
  const { back } = await roundTrip(d);
  const ws = back.getWorksheet('부스 목록');
  let cell = null, note = null;
  ws.eachRow(r => { if(text(r.getCell(2).value) === '=1+1'){ cell = r.getCell(2); note = r.getCell(8); } });
  assert.ok(cell, '글자 «=1+1» 그대로');
  assert.strictEqual(cell.type, ExcelJS.ValueType.String);
  assert.strictEqual(note.type, ExcelJS.ValueType.String);
  const plan = boothCells(back.getWorksheet('배치도')).find(c => c.no === '359');
  assert.strictEqual(plan.t, '359\n=1+1');
  if(JSZip){
    const { wb } = (await load()).buildBoothPlanWorkbook(ExcelJS, d);
    const z = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
    for(const f of Object.keys(z.files).filter(f => /worksheets\/sheet\d+\.xml$/.test(f))) assert.doesNotMatch(await z.file(f).async('string'), /<f>/, f);
  }
});

test('긴 기업명 — 3×3m 칸에 들어가게 글자만 줄이고(5pt 이상), 짧은 이름은 8pt 그대로', async () => {
  const m = await load();
  assert.strictEqual(m.nameFontSize('가나상사', 3, 3), 8);
  const s = m.nameFontSize(LONG + ' (테스트)', 3, 3);
  assert.ok(s < 8 && s >= 5, String(s));
  assert.strictEqual(m.nameFontSize(LONG, 6, 6), 8);
});

/* 쪽(행 범위)마다 배율을 곱한 높이·너비가 A4 가로 인쇄 칸 안에 드는가 */
async function pagesFit(data){
  const m = await load();
  const { wb, scale, pages } = m.buildBoothPlanWorkbook(ExcelJS, data);
  const ws = wb.getWorksheet('배치도');
  const mg = ws.pageSetup.margins;
  const pw = m.A4_LANDSCAPE_PT.w - (mg.left + mg.right) * 72, ph = m.A4_LANDSCAPE_PT.h - (mg.top + mg.bottom) * 72;
  let w = 0; for(let c = 1; c <= ws.columnCount; c++) w += (ws.getColumn(c).width || 8.43) * 5.25;
  const breaks = [...ws.rowBreaks.map(b => b.id), ws.rowCount];
  let top = 1;
  const hs = breaks.map(end => { let h = 0; for(let r = top; r <= end; r++) h += ws.getRow(r).height || 15; top = end + 1; return h; });
  return { scale, pages, n: breaks.length, wOk: w * scale / 100 <= pw, hOk: hs.every(h => h * scale / 100 <= ph) };
}

test('인쇄 — 홀 하나가 A4 가로 한 쪽(홀 2개 = 2쪽, 1개 = 1쪽), 맞춤 대신 계산한 배율', needLib, async () => {
  const two = await pagesFit(DATA);
  assert.strictEqual(two.pages, 2); assert.strictEqual(two.n, 2);
  assert.ok(two.wOk && two.hOk, JSON.stringify(two));
  /* 61×51m 큰 홀(테스트 3홀 크기) 하나 */
  const big = { ...H1, name: '큰 홀', width: 61, height: 51 };
  const one = await pagesFit({ ...DATA, plans: [big] });
  assert.strictEqual(one.pages, 1); assert.strictEqual(one.n, 1);
  assert.ok(one.wOk && one.hOk, JSON.stringify(one));
  const both = await pagesFit({ ...DATA, plans: [H2, big] });
  assert.strictEqual(both.n, 2);
  assert.ok(both.wOk && both.hOk, JSON.stringify(both));
});

test('부스 목록 — 긴 비고·기업명은 줄 높이를 늘려 다 보인다(합계 줄 포함)', needLib, async () => {
  const m = await load();
  assert.strictEqual(m.wrapLines('', 30), 1);
  assert.strictEqual(m.wrapLines('짧은 글', 30), 1);
  assert.ok(m.wrapLines('공동 부스·협력사 2곳은 부스 수에서 빠짐 · 실제 수량 미입력 1곳 · 청구 수량 미입력 1곳', 32, true) >= 2);
  const d = { ...DATA, list: { ...DATA.list, totals: { ...DATA.list.totals,
    all: T(4, 7, 6, { zero: 2, noActual: 1, noBilled: 1 }) } } };
  const { back } = await roundTrip(d);
  const ws = back.getWorksheet('부스 목록');
  let tot = null, longRow = null;
  ws.eachRow(r => { const v = r.values.slice(1).map(text); if(v[0] === '합계') tot = r; if(v[1] === LONG) longRow = r; });
  const need = (r, i, bold) => m.wrapLines(text(r.getCell(i + 1).value), m.LIST_COLS[i][1], bold) * 12.5;
  assert.ok(tot.height >= need(tot, 7, true), `합계 줄 ${tot.height}`);
  assert.ok(tot.height > 20);
  assert.ok(longRow.height >= need(longRow, 1));
});
