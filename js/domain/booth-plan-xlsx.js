/* ══════════════════════════════════════════════════════════════
   domain/booth-plan-xlsx.js — 전시 배치도 엑셀(오너 12-29 «전시 배치도 엑셀로 다운로드»)

   시트1 «배치도»   화면 도면을 셀로 다시 그린다 — 그림이 아니라 칸 병합·테두리·배경색이라 글자를 고칠 수 있다.
                    부스·구역의 모든 가장자리(m)를 세로선·가로선으로 삼아 열·행을 나누고, 열 너비·행 높이를
                    그 사이 길이(m)에 비례시킨다. 그래서 위치·크기 비율이 화면과 같다.
                    홀이 여럿이면 위에서 아래로 쌓고 홀마다 쪽을 나눈다(가로 1쪽 맞춤).
   시트2 «부스 목록» 한 기업 한 줄 — 배정된 기업(번호순) 다음에 미배정 기업. 맨 아래 합계.

   이 파일은 계산하지 않는다 — 부스 상태·묶음·번호·수량·합계는 화면(features/exhibition/exh-floor-plan.js,
   exh-xlsx 연결 파일)이 정본 함수(boothState·boothQtyInfo·exhSummary)로 만든 값을 그대로 받아 칸에 옮긴다.
   ExcelJS는 부르는 쪽이 넘긴다(화면은 CDN, 시험은 npm) — DOM·state를 읽지 않아 node --test로 돈다.
   담당자 이름·전화·메일·금액은 받지도 쓰지도 않는다.
═══════════════════════════════════════════════════════════════ */

const FONT = { name: '맑은 고딕', size: 8 };
const C_HEAD = 'FF305496';
const C_SUB = 'FFD9E1F2';
const C_TOT = 'FFF2F2F2';
const PX_PER_M = 24;          // 1m = 24px — 3m 부스가 72px(한글 6자 남짓 × 3줄)
const Q = (v) => Math.round((Number(v) || 0) * 20) / 20;   // 0.05m로 맞춘다 — 소수 끝자리 때문에 실 같은 열이 생기지 않게

/* '#3B5BDB' → 'FF3B5BDB' */
export const argb = (hex) => 'FF' + String(hex || '').trim().replace(/^#/, '').toUpperCase().padStart(6, '0').slice(-6);

/* 정렬된 경계값(m) 목록 — 가장자리 0과 끝(width/height)을 포함 */
function edges(list, max){
  const s = new Set([0, Q(max)]);
  list.forEach(v => { const q = Q(v); if(q > 0 && q < Q(max)) s.add(q); });
  return [...s].sort((a, b) => a - b);
}
const idxOf = (arr, v) => { const q = Q(v); let i = arr.indexOf(q); if(i < 0) i = arr.reduce((b, e, k) => (Math.abs(e - q) < Math.abs(arr[b] - q) ? k : b), 0); return i; };

/* 도면들 → 열 경계(모든 홀 합친 것)와 홀마다의 행 경계 */
export function planLayout(plans){
  const W = Math.max(1, ...plans.map(p => +p.width || 0));
  const xs = edges(plans.flatMap(p => [...(p.booths || []), ...(p.zones || [])].flatMap(r => [r.x, r.x + r.w]).concat([+p.width || 0])), W);
  const halls = plans.map(p => {
    const H = +p.height || 1;
    const ys = edges([...(p.booths || []), ...(p.zones || [])].flatMap(r => [r.y, r.y + r.h]), H);
    return { ys, W: +p.width || W, H };
  });
  return { xs, halls };
}

/* 사각형(m) → 칸 범위(1부터, 시작 열 col0·시작 행 row0을 더한 값) */
function cellRange(r, xs, ys, col0, row0){
  const c0 = idxOf(xs, r.x), c1 = Math.max(c0 + 1, idxOf(xs, r.x + r.w));
  const r0 = idxOf(ys, r.y), r1 = Math.max(r0 + 1, idxOf(ys, r.y + r.h));
  return { top: row0 + r0, left: col0 + c0, bottom: row0 + r1 - 1, right: col0 + c1 - 1 };
}

/* 범위 가장자리에 테두리 — 병합한 칸도 바깥 칸마다 줘야 엑셀이 네 변을 다 그린다 */
function box(ws, g, side){
  for(let r = g.top; r <= g.bottom; r++) for(let c = g.left; c <= g.right; c++){
    const cell = ws.getCell(r, c);
    const b = { ...(cell.border || {}) };
    if(r === g.top) b.top = side;
    if(r === g.bottom) b.bottom = side;
    if(c === g.left) b.left = side;
    if(c === g.right) b.right = side;
    cell.border = b;
  }
}
const solid = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argb(hex) } });

/* 칸 범위를 차지한다 — 이미 다른 것이 앉은 칸이 하나라도 있으면 false(병합·글 없음). 그래도 빈 칸 자리는 차지해 둔다 */
const keyOf = (r, c) => r + ',' + c;
function claim(occ, g){
  let free = true;
  for(let r = g.top; r <= g.bottom; r++) for(let c = g.left; c <= g.right; c++) if(occ.has(keyOf(r, c))) free = false;
  const mine = [];
  for(let r = g.top; r <= g.bottom; r++) for(let c = g.left; c <= g.right; c++) if(!occ.has(keyOf(r, c))){ occ.add(keyOf(r, c)); mine.push([r, c]); }
  return { free, mine };
}

/* 부스·구역 하나를 그린다. 다른 칸과 겹치면 병합·글자 없이 비어 있던 자리만 색칠한다 —
   먼저 그린 칸의 번호·기업명·색을 덮지 않는다(겹친 칸 번호는 시트 아래 안내 줄에 적는다) */
function paint(ws, occ, g, { fill, stroke, dash, weight, text, color, bold, size }){
  const { free, mine } = claim(occ, g);
  const side = { style: dash ? 'dashed' : (weight || 'thin'), color: { argb: argb(stroke) } };
  if(!free){
    mine.forEach(([r, c]) => {
      const cell = ws.getCell(r, c);
      cell.fill = solid(fill);
      const b = { ...(cell.border || {}) };
      if(r === g.top) b.top = side; if(r === g.bottom) b.bottom = side;
      if(c === g.left) b.left = side; if(c === g.right) b.right = side;
      cell.border = b;
    });
    return false;
  }
  if(g.bottom > g.top || g.right > g.left) ws.mergeCells(g.top, g.left, g.bottom, g.right);
  const cell = ws.getCell(g.top, g.left);
  cell.value = text;
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  cell.font = { ...FONT, size: size || FONT.size, bold: !!bold, color: { argb: argb(color || '#3C3A36') } };
  for(let r = g.top; r <= g.bottom; r++) for(let c = g.left; c <= g.right; c++) ws.getCell(r, c).fill = solid(fill);
  box(ws, g, side);
  return true;
}

/* 번호 굵게 + 줄바꿈 + 이름 — 서식 있는 글자(richText)라 엑셀에서 그대로 고칠 수 있다 */
/* 긴 기업명은 칸(w×h m)에 들어가게 이름 글자만 줄인다(8pt → 최소 5pt) — 자르지 않는다(화면은 «…»로 줄이지만 엑셀은 이름 전체를 남긴다).
   한글 한 자 ≈ 글자 크기 × 1.35px 폭, 한 줄 ≈ 글자 크기 × 1.3pt 높이로 어림한다. 첫 줄은 번호 */
export function nameFontSize(name, wM, hM){
  const len = String(name || '').length;
  if(!len) return FONT.size;
  const fits = (s) => Math.max(1, Math.floor((wM * PX_PER_M - 6) / (s * 1.35))) * Math.max(1, Math.floor((hM * PX_PER_M * 0.75 - 4) / (s * 1.3)) - 1) >= len;
  for(let s = FONT.size; s > 5; s -= 0.5) if(fits(s)) return s;
  return 5;
}
const cellLabel = (no, rest, restColor, size) => ({ richText: [
  { text: String(no), font: { ...FONT, bold: true, color: { argb: 'FF3C3A36' } } },
  ...(rest ? [{ text: '\n' + rest, font: { ...FONT, size: size || FONT.size, color: { argb: argb(restColor || '#2C44B5') } } }] : []),
] });

/* ── 시트1 «배치도» ──
   data.plans[] = { name, width, height,
                    booths: [{ no, x, y, w, h, state, names: [기업명], dup }] — 칸 메모는 받지 않는다(담당자 이름·전화가 섞일 수 있다)
                    zones:  [{ label, x, y, w, h }],
                    groups: [{ idx: [booths 자리], no: '417-422', name, state, rect }] }
   data.palette = { states: { confirmed: { label, fill, stroke, dash }, … }, zone: { fill, stroke }, dup: '#DC2626', text: { empty } }
   data.legend  = [{ key, label, n }] — 화면 범례와 같은 순서·같은 수 */
function sheetPlan(wb, data){
  const ws = wb.addWorksheet('배치도', { views: [{ showGridLines: false }] });
  const { xs, halls } = planLayout(data.plans);
  const nCol = xs.length - 1;
  for(let c = 1; c <= nCol; c++) ws.getColumn(c).width = Math.max(0.3, (xs[c] - xs[c - 1]) * PX_PER_M / 7);
  const P = data.palette, S = P.states;
  const at = (r, c) => ws.getCell(r, c);

  /* 맨 위: 제목 · 범례 */
  let row = 1;
  ws.mergeCells(row, 1, row, nCol);
  at(row, 1).value = data.title;
  at(row, 1).font = { ...FONT, size: 13, bold: true };
  ws.getRow(row).height = 24;
  row++;
  ws.mergeCells(row, 1, row, nCol);
  at(row, 1).value = data.subtitle || '';
  at(row, 1).font = { ...FONT, size: 9, color: { argb: 'FF6B6860' } };
  ws.getRow(row).height = 16;
  row++;
  /* 범례 — 열을 너비 누계로 고르게 나눠 한 칸에 «색 + 이름 + 수» */
  const items = [...data.legend, { key: '_zone', label: '구역(무대·세미나 등)', n: null }, { key: '_dup', label: '번호 겹침', n: null }];
  const total = xs[xs.length - 1];
  let prev = 0;
  items.forEach((it, k) => {
    if(prev >= nCol) return;   // 열이 모자라면(아주 좁은 도면) 남은 범례는 뺀다
    const left = prev + 1;
    const right = k === items.length - 1 ? nCol : Math.min(nCol, Math.max(left, idxOf(xs, total * (k + 1) / items.length)));
    prev = right;
    const g = { top: row, left, bottom: row, right };
    if(right > left) ws.mergeCells(row, left, row, right);
    const st = it.key === '_zone' ? { fill: P.zone.fill, stroke: P.zone.stroke, dash: true }
      : it.key === '_dup' ? { fill: '#FFFFFF', stroke: P.dup, dot: true } : S[it.key];
    const cell = at(row, left);
    cell.value = it.n === null ? it.label : `${it.label} ${it.n}`;
    cell.font = { ...FONT, size: 9 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };
    for(let c = left; c <= right; c++) at(row, c).fill = solid(st.fill);
    box(ws, g, { style: st.dot ? 'dotted' : st.dash ? 'dashed' : 'thin', color: { argb: argb(st.stroke) } });
  });
  ws.getRow(row).height = 20;
  row += 2;

  const clash = [];   // 겹쳐서 글을 못 적은 칸 — «2홀 212», «3홀 구역 무대»
  const pages = [];   // 홀마다 한 쪽 — [시작 행, 끝 행]. 첫 쪽은 제목·범례부터
  data.plans.forEach((p, h) => {
    const { ys } = halls[h];
    /* 홀 이름 줄 */
    if(h > 0) ws.getRow(row - 1).addPageBreak();
    const pageTop = h === 0 ? 1 : row;
    ws.mergeCells(row, 1, row, nCol);
    at(row, 1).value = `${p.name || '도면'} — 부스 ${p.booths.length}칸 · ${+p.width || 0}×${+p.height || 0}m`;
    at(row, 1).font = { ...FONT, size: 11, bold: true };
    ws.getRow(row).height = 20;
    row++;
    const row0 = row;
    for(let r = 1; r < ys.length; r++) ws.getRow(row0 + r - 1).height = Math.max(2, (ys[r] - ys[r - 1]) * PX_PER_M * 0.75);
    /* 홀 테두리 */
    const hallG = { top: row0, left: 1, bottom: row0 + ys.length - 2, right: idxOf(xs, +p.width || 0) };
    box(ws, hallG, { style: 'medium', color: { argb: 'FF6B6860' } });

    const occ = new Set();
    const grouped = new Set();
    /* 묶음(한 기업이 맞붙은 칸 여러 개) — 네모를 꽉 채우면 한 덩어리로 병합하고 «번호 범위 + 기업명» 한 번(화면 groupSvg와 같게) */
    (p.groups || []).forEach(gr => {
      const bs = gr.idx.map(i => p.booths[i]);
      const st = S[gr.state];
      if(gr.rect){
        const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y));
        const x1 = Math.max(...bs.map(b => b.x + b.w)), y1 = Math.max(...bs.map(b => b.y + b.h));
        const g = cellRange({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, xs, ys, 1, row0);
        if(!paint(ws, occ, g, { fill: st.fill, stroke: st.stroke, weight: 'medium', text: cellLabel(gr.no, gr.name, null, nameFontSize(gr.name, x1 - x0, y1 - y0)) })) clash.push(`${p.name || '도면'} ${gr.no}`);
        gr.idx.forEach(i => grouped.add(i));
      }
      /* ㄱ자 등은 칸마다 따로 그리고 첫 줄 첫 칸에만 기업명 — 아래 낱칸 그리기에서 */
    });
    const firstOf = new Map();   // ㄱ자 묶음: 기업명을 쓸 칸 자리
    (p.groups || []).filter(gr => !gr.rect).forEach(gr => {
      const bs = gr.idx.map(i => ({ i, b: p.booths[i] }));
      const y0 = Math.min(...bs.map(o => o.b.y));
      const top = bs.filter(o => o.b.y === y0).sort((a, b) => a.b.x - b.b.x)[0];
      gr.idx.forEach(i => firstOf.set(i, i === top.i ? gr.name : ''));
    });

    p.booths.forEach((b, i) => {
      if(grouped.has(i)) return;
      const st = S[b.state] || S.empty;
      let rest = '', color = '#2C44B5';
      if(firstOf.has(i)) rest = firstOf.get(i);
      else if(b.names.length) rest = b.names.join(' / ');
      else { rest = b.state === 'empty' ? P.text.empty : st.label; color = '#6B6860'; }   // 상태 글만 — 칸 메모는 넣지 않는다
      const g = cellRange(b, xs, ys, 1, row0);
      const ok = paint(ws, occ, g, { fill: st.fill, stroke: b.dup ? P.dup : st.stroke, dash: !b.dup && st.dash, text: cellLabel(b.no, rest, color, nameFontSize(rest, b.w, b.h)) });
      if(ok && b.dup) box(ws, g, { style: 'mediumDashed', color: { argb: argb(P.dup) } });
      if(!ok) clash.push(`${p.name || '도면'} ${b.no}`);
    });
    (p.zones || []).forEach(z => {
      const g = cellRange(z, xs, ys, 1, row0);
      if(!paint(ws, occ, g, { fill: P.zone.fill, stroke: P.zone.stroke, dash: true, text: z.label, color: P.zone.stroke, bold: true, size: 10 })) clash.push(`${p.name || '도면'} 구역 ${z.label}`);
    });
    pages.push([pageTop, row0 + ys.length - 2]);
    row = row0 + ys.length - 1 + 2;
  });

  const notes = [...(data.notes || [])];
  if(clash.length) notes.push(`※ 다른 칸·구역과 겹쳐 그리지 못한 칸 ${clash.length}개 — ${clash.join(', ')} (먼저 그린 칸만 글을 적었어요. 도면에서 겹친 칸을 확인하세요)`);
  notes.forEach(t => {
    ws.mergeCells(row, 1, row, nCol);
    at(row, 1).value = t;
    at(row, 1).font = { ...FONT, size: 9, color: { argb: 'FF808080' } };
    row++;
  });

  /* 마지막 쪽에 안내 줄까지 */
  if(pages.length) pages[pages.length - 1][1] = row - 1;

  /* 인쇄 — 홀 하나 = A4 가로 한 쪽. «맞춤(fitToPage)»은 쪽 나눔을 무시하거나 배율 하나로 전체를 줄이므로 쓰지 않고,
     가장 큰 홀이 한 쪽에 들어가는 배율(%)을 직접 계산해 넣는다(엑셀 배율은 시트에 하나 — 작은 홀도 같은 배율). */
  const margins = { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 };
  const scale = printScale(ws, nCol, pages, margins);
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: false, scale, horizontalCentered: true, margins };
  ws.pageSetup.printArea = `A1:${ws.getColumn(nCol).letter}${row}`;
  return { ws, clash: clash.length, clashCells: clash, scale, pages: pages.length };
}

/* A4 가로(842×595pt)에서 여백을 뺀 인쇄 칸에 쪽(행 범위)마다 다 들어가는 배율(10~100%).
   열 너비 1 = 7px(기본 글꼴 최대 숫자 폭), 1px = 0.75pt. 행 높이는 pt(비어 있으면 기본 15pt). 반올림 여유 4% */
export const A4_LANDSCAPE_PT = { w: 842, h: 595 };
export function printScale(ws, nCol, pages, m){
  const pw = A4_LANDSCAPE_PT.w - (m.left + m.right) * 72;
  const ph = A4_LANDSCAPE_PT.h - (m.top + m.bottom) * 72;
  let wPt = 0;
  for(let c = 1; c <= nCol; c++) wPt += (ws.getColumn(c).width || 8.43) * 7 * 0.75;
  const hOf = ([a, b]) => { let h = 0; for(let r = a; r <= b; r++) h += ws.getRow(r).height || 15; return h; };
  const fit = Math.min(pw / wPt, ...pages.map(pg => ph / hOf(pg))) * 0.96;
  return Math.max(10, Math.min(100, Math.floor(fit * 100)));
}

/* 칸 글이 몇 줄로 접히나 — 한글·전각 1자 ≈ 너비 1.75, 그 밖 ≈ 0.95(9pt 맑은 고딕 어림, 굵으면 8% 넓게) */
export function wrapLines(text, colWidth, bold){
  const t = String(text ?? '');
  if(!t) return 1;
  const per = Math.max(1, colWidth - 1.5);
  return t.split('\n').reduce((a, ln) => {
    const u = [...ln].reduce((s, ch) => s + (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1.75 : 0.95), 0) * (bold ? 1.08 : 1);
    return a + Math.max(1, Math.ceil(u / per));
  }, 0);
}

/* ── 시트2 «부스 목록» ──
   data.list = { placed: [row], waiting: [row], totals: { placed, waiting, all } }
   row = { no, name, category, type, size, actual, billed, note } — actual·billed가 null이면 빈칸(수량 미입력 등)
   totals.* = exhSummary(…).qty.total 그대로 { n, actual, billed, noActual, noBilled } + rows(줄 수)·zero(부스 수에서 뺀 곳) */
export const LIST_COLS = [['부스 번호', 12], ['기업명', 34], ['카테고리', 24], ['부스 타입', 18], ['크기', 18],
  ['실제 부스 수량', 11], ['청구 부스 수량', 11], ['비고', 32]];
function sheetList(wb, data){
  const ws = wb.addWorksheet('부스 목록', { views: [{ state: 'frozen', ySplit: 2 }] });
  LIST_COLS.forEach(([, w], i) => { ws.getColumn(i + 1).width = w; });
  const n = LIST_COLS.length;
  ws.mergeCells(1, 1, 1, n);
  ws.getCell(1, 1).value = data.listTitle || data.title;
  ws.getCell(1, 1).font = { ...FONT, size: 12, bold: true };
  ws.getRow(1).height = 22;
  const head = ws.getRow(2);
  LIST_COLS.forEach(([h], i) => {
    const c = head.getCell(i + 1);
    c.value = h;
    c.font = { ...FONT, size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C_HEAD } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  head.height = 28;
  const thin = { style: 'thin', color: { argb: 'FFD9D9D9' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  let r = 3;
  const put = (vals, style = {}) => {
    const row = ws.getRow(r++);
    vals.forEach((v, i) => {
      const c = row.getCell(i + 1);
      c.value = v === null || v === undefined ? '' : v;
      c.font = { ...FONT, size: 9, bold: !!style.bold };
      c.border = border;
      c.alignment = { vertical: 'middle', wrapText: i === 1 || i === 2 || i === 7, horizontal: i >= 5 && i <= 6 ? 'right' : i === 0 ? 'center' : 'left' };
      if(style.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.fill } };
    });
    /* 줄 높이 — 접히는 칸(기업명·카테고리·비고) 중 가장 많은 줄 수에 맞춘다(엑셀은 저장된 높이를 그대로 써서 잘린다) */
    const lines = Math.max(...[1, 2, 7].map(i => wrapLines(vals[i], LIST_COLS[i][1], style.bold)));
    row.height = Math.max(style.minH || 18, lines * 12.5 + 5);
    return row;
  };
  const section = (title) => {
    ws.mergeCells(r, 1, r, n);
    const c = ws.getCell(r, 1);
    c.value = title;
    c.font = { ...FONT, size: 10, bold: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C_SUB } };
    c.border = border;
    r++;
  };
  const missing = (t) => [t.zero ? `공동 부스·협력사 ${t.zero}곳은 부스 수에서 빠짐` : '',
    t.noActual ? `실제 수량 미입력 ${t.noActual}곳` : '', t.noBilled ? `청구 수량 미입력 ${t.noBilled}곳` : ''].filter(Boolean).join(' · ');
  const subtotal = (lbl, t) => put([lbl, `${t.rows ?? t.n}곳`, '', '', '', t.actual, t.billed, missing(t)], { bold: true, fill: C_TOT });
  const line = (x) => put([x.no, x.name, x.category, x.type, x.size, x.actual, x.billed, x.note]);
  const L = data.list;
  section(`배정된 기업 — ${L.placed.length}곳 (부스 번호순)`);
  L.placed.forEach(line);
  if(!L.placed.length) put(['', '배정된 기업이 없어요', '', '', '', '', '', '']);
  subtotal('배정 소계', L.totals.placed);
  r++;
  section(`미배정 기업 — ${L.waiting.length}곳 (배치도 칸에 아직 없는 기업)`);
  L.waiting.forEach(line);
  if(!L.waiting.length) put(['', '미배정 기업이 없어요', '', '', '', '', '', '']);
  subtotal('미배정 소계', L.totals.waiting);
  r++;
  put(['합계', `${L.totals.all.rows ?? L.totals.all.n}곳`, '', '', '', L.totals.all.actual, L.totals.all.billed, missing(L.totals.all)], { bold: true, fill: C_SUB, minH: 20 });
  r++;
  (data.listNotes || []).forEach(t => {
    ws.mergeCells(r, 1, r, n);
    ws.getCell(r, 1).value = t;
    ws.getCell(r, 1).font = { ...FONT, size: 9, color: { argb: 'FF808080' } };
    r++;
  });
  ws.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
  ws.pageSetup.printTitlesRow = '2:2';
  return ws;
}

/* 통합문서 하나 — 시트1 배치도, 시트2 부스 목록 */
export function buildBoothPlanWorkbook(ExcelJS, data){
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BloomCrm';
  const { clash, clashCells, scale, pages } = sheetPlan(wb, data);
  sheetList(wb, data);
  return { wb, clash, clashCells, scale, pages };
}

/* 파일 이름 — «행사명_배치도_YYYYMMDD.xlsx». 파일 이름에 못 쓰는 글자는 뺀다 */
export function boothPlanFileName(evName, when){
  const d = when || new Date();
  const p = (v) => String(v).padStart(2, '0');
  const safe = String(evName || '행사').replace(/[\\/:*?"<>|]/g, '').trim() || '행사';
  return `${safe}_배치도_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.xlsx`;
}

/* 부스 칸 크기 글 — 칸 [{w,h}] → «3×3m», «3×3m ×2 (18㎡)», 크기가 섞이면 «3×3m, 6×3m (27㎡)» */
export function boothSizeText(cells){
  if(!cells || !cells.length) return '';
  const fmt = (v) => String(+Number(v).toFixed(2));
  const by = new Map();
  cells.forEach(c => { const k = `${fmt(c.w)}×${fmt(c.h)}m`; by.set(k, (by.get(k) || 0) + 1); });
  const area = cells.reduce((a, c) => a + (+c.w || 0) * (+c.h || 0), 0);
  const parts = [...by].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
  return cells.length === 1 ? parts[0] : `${parts.join(', ')} (${fmt(area)}㎡)`;
}
