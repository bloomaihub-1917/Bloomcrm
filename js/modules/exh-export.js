/* ══════════════════════════════════════════════════════════════
   exh-export.js — 비품 신청 종합관리대장 내보내기

   비품 현황 화면은 "지금 무엇이 얼마나 신청됐나"를 보는 데는 좋지만, 렌탈사에
   넘기는 발주서와 주최 측에 내는 정산 근거는 결국 엑셀 한 장이다. 그동안은 그
   엑셀(2026 KIC_비품 신청 종합관리대장.xlsx)을 손으로 유지했다 — 신청이 하나
   바뀔 때마다 사람이 열어 수량을 고쳐 넣었고, CRM과 엑셀이 조용히 갈라졌다.

   그래서 그 엑셀을 CRM 데이터에서 그대로 찍어낸다. 형식은 쓰던 것을 따른다:

     [카탈로그_단가표]        품목표 그대로 (코드·규격·단가 KRW/USD)
     [종합비품신청관리대장]   가로=품목코드, 세로=참가기업(한 기업 한 줄)인 교차표
                              3행(숨김)에 단가를 깔고 SUMPRODUCT로 소계
     [품목별 합계]            품목 한 줄 = 전체·기본·추가 수량과 신청 기업 수 (발주서)
     [추가 신청]              같은 교차표에서 기업이 따로 신청한 것만 (청구 대상)
     [기본 제공]              부스 타입에 딸려 오는 것만 (청구하지 않음)
     [카탈로그 외 신청내역]   교차표에 열이 없는 항목의 품목별 내역 (있을 때만)

   ── 왜 같은 표를 세 장 뽑나 ──
   발주는 둘을 합친 수량으로 하지만, 청구는 «추가»만 보고 부스 준비는 «기본»만
   본다. 한 장에 섞어 두면 볼 때마다 어느 줄이 어느 쪽인지 사람이 갈라야 하고,
   렌탈사에 추가분만 보내야 할 때 잘라낼 방법이 없다. 화면(비품 현황)의
   전체·기본·추가 탭과 같은 기준으로 나눈다.

   ── 왜 단가를 숨긴 행에 깔아 두나 ──
   소계를 값으로 박아 넣으면 엑셀에서 수량을 고쳤을 때 금액이 따라오지 않는다.
   단가를 수량과 같은 방향(가로)으로 깔아 두면 SUMPRODUCT가 바로 먹고, 표를
   받은 사람이 수량 한 칸을 고쳐도 소계·총액이 스스로 맞는다.

   ── 왜 SheetJS가 아니라 ExcelJS인가 ──
   index.html이 이미 읽어 두는 SheetJS(무료판)는 셀 서식을 쓰지 못한다. 이
   대장은 머리글이 두 단(그룹/코드)이고 소계 열에 색이 들어가야 80개 열을
   눈으로 따라갈 수 있어서, 서식을 쓸 수 있는 ExcelJS를 내보내기를 누른
   순간에만 CDN에서 불러온다(첫 화면 로딩을 늘리지 않는다).
═══════════════════════════════════════════════════════════════ */

import {
  EQUIP_CATALOG, catalogItem, liveItemsFor, getExhibitorById,
  exhEvent, EVENT_LIST,
} from '../state.js';
import { exhNames, exhContact, isBoothGiven, boothViewRows, parseBooth, isSharedBooth, boothDesignState, isSelfBuild, hostOf, boothTypeText, STEPS, cellState, progressOf, visibleList, hiddenBookCount, confCut } from './exh-tab.js';
import { activeExhibitors, eventUsesFloor } from '../features/exhibition/exh-calc.js';
import { boothQtyInfo, isBillable, billedAmount, paidAmount, currencyOf, settleState, settleByCurrency } from '../features/exhibition/exh-calc.js';
import { openInquiriesFor } from '../state.js';
import { showSaveErrorToast } from '../api.js';
import { trackAction } from '../core/audit-log.js';
import { isBoothRecord } from '../features/exhibition/exh-booth-price.js';
import { exhCategory, exhCategoriesReady } from '../features/exhibition/exh-category.js';   // 참가기업 카테고리 정본 — 부스 표·요약·기업리스트와 같은 값
import { boothStatusCols, boothCategoryCell, boothCategoryFailNote } from '../domain/booth-xlsx-cols.js';

const EXCELJS_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';

/* ExcelJS는 누를 때 한 번만 받아 온다. 실패하면 붙잡지 않고 다시 받을 수 있게
   약속(promise)을 비운다 — 잠깐 끊긴 네트워크 때문에 영영 못 쓰게 되면 곤란하다. */
let excelJs = null;
export function loadExcelJs(){
  if(window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if(excelJs) return excelJs;
  excelJs = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = EXCELJS_SRC;
    s.onload  = () => window.ExcelJS ? resolve(window.ExcelJS)
                                     : reject(new Error('ExcelJS를 읽었지만 초기화되지 않았어요'));
    s.onerror = () => reject(new Error('엑셀 라이브러리를 불러오지 못했어요 (네트워크 확인)'));
    document.head.appendChild(s);
  }).catch(err => { excelJs = null; throw err; });
  return excelJs;
}

/* ── 서식 ── 쓰던 대장의 색을 그대로 쓴다(짙은 남색 그룹머리 / 남색 머리글 /
   연한 파랑 소계). 색이 바뀌면 인쇄해서 나란히 놓을 때 다른 문서처럼 보인다. */
const FONT     = { name: '맑은 고딕', size: 9 };
const C_GROUP  = 'FF1F3864';
const C_HEAD   = 'FF305496';
const C_SUBTOT = 'FFD9E1F2';
const C_TOTROW = 'FFF2F2F2';
const BORDER   = { style: 'thin', color: { argb: 'FFD9D9D9' } };
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const headStyle = (argb) => ({
  font: { ...FONT, bold: true, color: { argb: 'FFFFFFFF' } },
  fill: fill(argb),
  alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
});

const num = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.-]/g, '')); return isNaN(n) ? 0 : n; };

/* ══════════════════════════════════════════
   집계 — 화면(비품 현황)과 같은 규칙으로 센다
══════════════════════════════════════════ */

/* 대장에 실을 항목. 부스·기타는 대장의 대상이 아니다(렌탈 비품과 그래픽만). */
const LEDGER_CATS = ['equip', 'graphic'];
const CAT_LABEL = { equip: '비품', graphic: '그래픽' };

/* ── 한 기업 한 줄 ──
   이 대장은 «어느 기업이 무엇을 몇 개 신청했나»를 한눈에 보는 표다. 같은 회사가
   두 줄로 갈라져 있으면 그 회사의 수량을 세려고 두 줄을 눈으로 더해야 하고,
   업체명으로 거르거나 정렬하면 한쪽 줄만 잡힌다 — 발주서로 옮겨 적을 때 딱
   틀리기 좋은 모양이다.

   그래서 통화로 줄을 나누지 않는다. 금액은 전부 카탈로그의 원화 단가로 계산한다
   (청구 통화는 인보이스가 정한다 — 이 표가 보는 건 수량이다). 청구 통화까지
   봐야 할 때는 「카탈로그 외 신청내역」 시트에 품목별로 남아 있다. */

export function buildLedger(evKey){
  const exhs = activeExhibitors(evKey).slice().sort((a, b) => {
    const an = exhNames(a), bn = exhNames(b);
    return String(an.en || an.ko).localeCompare(String(bn.en || bn.ko), 'en');
  });

  /* 열을 무엇으로 세울까 ─ 이 행사의 살아 있는 품목 전부.
     내린 품목(active='no')이라도 이미 신청에 쓰였으면 열을 남긴다. 열이 없으면
     그 기업의 수량이 대장에서 소리 없이 사라진다. */
  const used = new Set();
  const offCatalog = [];   // 카탈로그에 잇지 못한 신청 — 교차표에 담을 자리가 없다
  const fxCurs = new Set(); // 「기타 금액」에 원화 말고 나온 통화 — 통화마다 칸을 따로 둔다
  const rows = [];         // 전체 — 대장의 한 줄 = 한 기업
  const base = [];         // 부스 타입에 딸려 오는 기본 제공만
  const extra = [];        // 기업이 따로 신청한 추가분만

  exhs.forEach(x => {
    /* 같은 기업을 세 벌로 센다 — 전체·기본·추가. 한 번 훑으면서 해당하는
       주머니에 같이 담는다(두 번 훑으면 규칙이 갈라진다). */
    const mk = () => ({ qty: new Map(), free: new Map(), direct: 0, fx: new Map() });
    const all = mk(), bse = mk(), ext = mk();
    const add = (i, fn) => { fn(all); fn(isBoothGiven(i) ? bse : ext); };
    /* 수량×단가로 못 내는 금액은 그 줄의 청구 통화 그대로 담는다. 원화 칸에
       달러 금액을 더하면 $500이 500원이 된다 — 외화는 통화별 칸(fx)으로 뗀다. */
    const addDirect = (i) => {
      const cur = String(i.currency || 'KRW').toUpperCase();
      if(cur === 'KRW') add(i, b => { b.direct += num(i.amount); });
      else { fxCurs.add(cur); add(i, b => b.fx.set(cur, (b.fx.get(cur) || 0) + num(i.amount))); }
    };
    liveItemsFor(x.id).forEach(i => {
      if(!LEDGER_CATS.includes(i.category || '')) return;
      const cat = i.catalog_id ? catalogItem(i.catalog_id) : null;

      /* 카탈로그 밖의 항목(디자인 제작비·전기 인입처럼 렌탈 품목표에 없는 것)은
         교차표에 세울 열이 없다. 그래도 인보이스에는 함께 나가므로 금액은
         「카탈로그 외·분담」 칸에 담아 총액에 넣는다 — 여기서 빼면 대장 총액이
         청구서와 어긋난다. 무엇이었는지는 별도 시트에 품목별로 남는다. */
      if(!cat || cat.event_id !== evKey){
        offCatalog.push({ x, i });
        if(isBillable(i)) addDirect(i);
        return;
      }
      used.add(cat.id);
      /* 공동 부스에서 비용만 나눠 낸 줄은 수량을 세지 않는다 — 실물은 상대
         기업이 주문하므로 여기서 또 세면 없는 의자를 발주하게 된다.
         (비품 현황 화면과 같은 규칙) 다만 그 기업이 내는 돈이라 금액은 남긴다. */
      if(String(i.shared_ref || '').trim()){
        if(isBillable(i)) addDirect(i);
        return;
      }
      const q = num(i.qty) || 1;
      add(i, b => b.qty.set(cat.id, (b.qty.get(cat.id) || 0) + q));
      /* 무상 제공(청구 제외) 항목. 수량은 그대로 세야 한다 — 돈은 안 받아도
         물건은 만들어야 하니 발주 대상이다. 다만 소계가 수량×단가로 계산되는
         구조라 금액이 저절로 붙으므로, 그만큼을 「기타 금액」에서 뺀다. */
      if(!isBillable(i)) add(i, b => b.free.set(cat.id, (b.free.get(cat.id) || 0) + q));
    });

    /* 아직 아무것도 신청하지 않은 기업도 줄은 남긴다 — 누가 안 냈는지가
       대장에서 보여야 한다. 기본·추가 시트에서는 그쪽에 아무것도 없는 기업은
       빼 둔다(한쪽만 있는 기업이 절반이라 빈 줄이 표를 덮는다). */
    rows.push({ x, ...all });
    if(bse.qty.size || bse.direct || bse.fx.size) base.push({ x, ...bse });
    if(ext.qty.size || ext.direct || ext.fx.size) extra.push({ x, ...ext });
  });

  const cols = EQUIP_CATALOG
    .filter(c => c.event_id === evKey && (c.active !== 'no' || used.has(c.id)))
    .sort((a, b) => {
      const ka = (a.kind || 'equip') === 'graphic' ? 1 : 0;
      const kb = (b.kind || 'equip') === 'graphic' ? 1 : 0;
      if(ka !== kb) return ka - kb;                       // 가구비품 → 그래픽·부대시설
      const sa = num(a.sort_order), sb = num(b.sort_order);
      if(sa !== sb) return sa - sb;
      return String(a.code || '').localeCompare(String(b.code || ''));
    });

  return {
    exhs, rows, base, extra, cols, offCatalog, fxCurs: [...fxCurs].sort(),
    equipCols:   cols.filter(c => (c.kind || 'equip') !== 'graphic'),
    graphicCols: cols.filter(c => (c.kind || 'equip') === 'graphic'),
  };
}

/* ══════════════════════════════════════════
   시트 그리기
══════════════════════════════════════════ */

/* 엑셀 열 번호 → 문자(수식에 쓴다). 열이 80개를 넘어 AA·CF 구간까지 간다. */
function colLetter(n){
  let s = '';
  while(n > 0){ const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; }
  return s;
}

const CAT_SHEET = '카탈로그_단가표';
/* 카탈로그 시트의 단가 열 — 대장의 숨긴 단가 행이 이걸 참조한다 */
const PRICE_COL = 'F';          // 단가(KRW)
const PRICE_ROW = 3;            // 단가 보조행(숨김)
const NUM_FMT   = '#,##0"원"';

function drawCatalogSheet(wb, cols){
  const ws = wb.addWorksheet(CAT_SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { width: 12 }, { width: 10 }, { width: 24 }, { width: 24 },
    { width: 20 }, { width: 12 }, { width: 11 }, { width: 30 },
  ];
  const head = ws.addRow(['구분', '코드', '품명(국문)', '품명(영문)', '규격', '단가(KRW)', '단가(USD)', '비고']);
  head.eachCell(c => Object.assign(c, headStyle(C_HEAD), { border: { bottom: BORDER } }));
  head.height = 20;

  cols.forEach(c => {
    const note = [c.note || '', c.active === 'no' ? '목록에서 내린 품목' : '']
      .filter(Boolean).join(' · ');
    const r = ws.addRow([
      c.category || '', c.code || '', c.name_ko || '', c.name_en || '',
      c.spec || '', num(c.price_krw) || null, num(c.price_usd) || null, note,
    ]);
    r.eachCell({ includeEmpty: true }, (cell, i) => {
      cell.font = FONT;
      cell.border = { bottom: BORDER };
      cell.alignment = { vertical: 'middle', horizontal: i <= 2 ? 'center' : 'left', wrapText: true };
    });
    [6, 7].forEach(i => {
      r.getCell(i).numFmt = '#,##0';
      r.getCell(i).alignment = { vertical: 'middle', horizontal: 'right' };
    });
  });
  return ws;
}

/* 같은 교차표를 세 번 그린다 — 전체 / 추가만 / 기본만.
   view.rows 가 그 시트에 실을 줄이고, view.name 이 시트 이름이다. */
const LEDGER_VIEWS = {
  all: {
    name: '종합비품신청관리대장',
    note: '※ 이 시트는 기본 제공 + 추가 신청을 합친 «발주 수량»입니다 — 렌탈사에 넘기는 숫자입니다. 청구 대상만 보려면 「추가 신청」 시트를, 부스에 딸려 나가는 것만 보려면 「기본 제공」 시트를 보세요.',
  },
  extra: {
    name: '추가 신청',
    note: '※ 이 시트는 기업이 따로 신청한 «추가분»만 담습니다 — 청구 대상입니다. 부스 타입에 딸려 오는 기본 제공은 「기본 제공」 시트에 있고, 합친 발주 수량은 「종합비품신청관리대장」 시트에 있습니다. 그쪽에 신청이 없는 기업은 줄을 두지 않았습니다.',
  },
  base: {
    name: '기본 제공',
    note: '※ 이 시트는 부스 타입에 딸려 오는 «기본 제공»만 담습니다 — 발주는 하지만 기업에 청구하지 않습니다. 금액은 카탈로그 단가로 계산한 참고값이며 청구액이 아닙니다.',
    reference: true,
  },
};

function drawLedgerSheet(wb, data, meta, view = LEDGER_VIEWS.all){
  const { cols, equipCols, graphicCols, offCatalog } = data;
  const fxCurs = data.fxCurs || [];
  const rows = view.rows || data.rows;
  const ws = wb.addWorksheet(view.name);

  const INFO    = 7;                        // No. ~ 담당자
  const cEquip0 = INFO + 1;                 // 첫 가구비품 열
  const cEquip1 = INFO + equipCols.length;
  const cEqSub  = cEquip1 + 1;              // 가구비품 소계
  const cGra0   = cEqSub + 1;
  const cGra1   = cEqSub + graphicCols.length;
  const cGraSub = cGra1 + 1;                // 그래픽·부대시설 소계
  /* 수량×단가로 낼 수 없는 금액 — 카탈로그 밖 품목·공동부스 분담분(+)과
     무상 제공분 차감(−). 인보이스에는 함께 나가므로 총액에 넣되, 어디서 온
     금액인지 갈라 둔다. */
  const cDirect = (graphicCols.length ? cGraSub : cEqSub) + 1;
  const cTotal  = cDirect + 1;
  /* 외화 「기타 금액」은 총액(원화) 오른쪽에 통화마다 한 칸씩 — 총액 수식에는
     넣지 않는다(통화를 넘어 더하지 않는다). */
  const cFx0    = cTotal + 1;
  const lastCol = cTotal + fxCurs.length;
  const L = colLetter;

  /* 카탈로그 순서(cols)의 i번째 품목이 대장에서 몇 번째 열인가 —
     가구비품과 그래픽 사이에 소계 열이 하나 끼어 있어 한 칸 밀린다. */
  const colAt = (i) => cEquip0 + i + (i >= equipCols.length ? 1 : 0);

  ws.getColumn(1).width = 5;
  ws.getColumn(2).width = 14;
  ws.getColumn(3).width = 9;
  ws.getColumn(4).width = 7;                // 부스 정렬
  ws.getColumn(5).width = 24;
  ws.getColumn(6).width = 26;
  ws.getColumn(7).width = 18;
  /* 부스번호는 «44-46»처럼 세 칸을 쓰는 기업이 있어 숫자로 담을 수 없다. 그런데
     「51」은 숫자로, 「44-46」은 텍스트로 들어가면 엑셀이 한 열에서 두 가지를
     섞어 정렬해 순서가 뒤엉킨다. 그래서 이 열은 전부 텍스트로 굳히고(@),
     정렬은 옆의 숫자 열(부스 정렬)로 한다. */
  ws.getColumn(3).numFmt = '@';
  equipCols.forEach((c, i) => { ws.getColumn(cEquip0 + i).width = 7; });
  graphicCols.forEach((c, i) => { ws.getColumn(cGra0 + i).width = 14; });
  ws.getColumn(cEqSub).width = 13;
  if(graphicCols.length) ws.getColumn(cGraSub).width = 15;
  ws.getColumn(cDirect).width = 17;
  ws.getColumn(cTotal).width = 14;
  fxCurs.forEach((cur, k) => { ws.getColumn(cFx0 + k).width = 14; });

  /* 1행 — 그룹 머리글 */
  const r1 = ws.getRow(1);
  r1.getCell(1).value       = '업체 정보';
  r1.getCell(cEquip0).value = '가구비품 신청 수량 (코드별)';
  if(graphicCols.length) r1.getCell(cGra0).value = '그래픽·부대시설 신청 수량';
  r1.getCell(cDirect).value = '기타 금액';
  r1.getCell(cTotal).value  = view.reference ? '참고 금액' : '총 신청금액';
  fxCurs.forEach((cur, k) => { r1.getCell(cFx0 + k).value = `기타 금액(${cur})`; });
  r1.height = 20;

  /* 2행 — 열 머리글. 가구비품은 코드만(80개 가까이라 이름까지 넣으면 읽히지
     않는다 — 이름은 카탈로그 시트에 있다), 그래픽은 코드+품명(몇 개뿐이고
     이름을 봐야 무엇인지 안다). */
  const r2 = ws.getRow(2);
  ['No.', '부스타입', '부스번호', '부스 정렬', '업체명(국문)', '업체명(영문)', '담당자']
    .forEach((v, i) => { r2.getCell(i + 1).value = v; });
  equipCols.forEach((c, i) => { r2.getCell(cEquip0 + i).value = c.code || ''; });
  r2.getCell(cEqSub).value = '가구비품\n소계';
  graphicCols.forEach((c, i) => {
    r2.getCell(cGra0 + i).value = `${c.code || ''}\n${c.name_ko || c.name_en || ''}`;
  });
  if(graphicCols.length) r2.getCell(cGraSub).value = '그래픽·부대시설\n소계';
  /* 금액 두 열은 1·2행을 세로로 병합하지 않는다 — 머리글 행에 걸친 병합이
     하나라도 있으면 엑셀이 «병합된 셀의 크기가 모두 같아야 합니다»라며 필터와
     정렬을 거부한다. 설명은 2행에 작은 글씨로 적는다. */
  r2.getCell(cDirect).value = view.reference ? '(카탈로그 외·분담)' : '(카탈로그 외·분담·무상)';
  r2.getCell(cTotal).value  = view.reference ? '(청구 안 함)' : '(원화 단가 기준)';
  fxCurs.forEach((cur, k) => { r2.getCell(cFx0 + k).value = '(총액에 안 넣음)'; });
  r2.height = graphicCols.length ? 46 : 26;

  for(let c = 1; c <= lastCol; c++){
    Object.assign(r1.getCell(c), headStyle(C_GROUP));
    Object.assign(r2.getCell(c), headStyle(C_HEAD));
  }
  ws.mergeCells(1, 1, 1, INFO);
  ws.mergeCells(1, cEquip0, 1, cEqSub);
  if(graphicCols.length) ws.mergeCells(1, cGra0, 1, cGraSub);

  /* 3행 — 단가 보조행(숨김).
     카탈로그 시트를 참조로 걸어 두면, 단가가 개정돼 그 시트만 고쳐도 대장 전체
     금액이 따라온다. 값으로 박아 두면 두 시트가 갈라진다. */
  const rp = ws.getRow(PRICE_ROW);
  rp.getCell(INFO).value = '단가(KRW)';
  rp.getCell(INFO).font  = { ...FONT, italic: true };
  cols.forEach((c, i) => {
    const cell = rp.getCell(colAt(i));
    cell.value  = { formula: `${CAT_SHEET}!$${PRICE_COL}$${i + 2}` };
    cell.numFmt = NUM_FMT;
    cell.font   = FONT;
  });
  rp.hidden = true;

  /* 4행부터 — 한 줄 = 한 기업. 신청이 없는 기업도 한 줄 둔다(누가 아직
     신청하지 않았는지가 대장에서 보여야 한다). */
  const first = 4;
  rows.forEach((row, idx) => {
    const { x, qty, direct, free, fx } = row;
    const rn = first + idx;
    const n  = exhNames(x);
    /* 담당자는 exhibitor_contacts 줄을 그대로 읽으면 안 된다 — 마스터DB로 이관된
       사람은 그 줄에 contact_id만 남고 이름·이메일 칸이 비어 있다. 화면이 쓰는
       리졸버(exhContact)를 그대로 써서 마스터DB에서 실시간으로 읽는다. */
    const pc = exhContact(x);
    const r  = ws.getRow(rn);

    r.getCell(1).value = idx + 1;
    r.getCell(2).value = x.booth_type || '';
    r.getCell(3).value = String(x.booth_no ?? '');
    /* 정렬용 숫자 — «44-46»이면 44. 부스 순서로 줄을 세우거나 발주 동선을
       따라갈 때 쓰는 열이라 첫 번호가 기준이다. 번호가 없는 기업은 빈 칸으로
       둔다(0을 넣으면 맨 앞에 몰려 아직 배정 안 된 기업이 1번 부스처럼 보인다). */
    const bn = String(x.booth_no ?? '').match(/\d+/);
    r.getCell(4).value = bn ? Number(bn[0]) : null;
    r.getCell(5).value = n.ko || '';
    r.getCell(6).value = n.en || '';
    r.getCell(7).value = pc.name || pc.email || '';
    cols.forEach((c, i) => {
      const q = qty.get(c.id) || 0;
      if(q) r.getCell(colAt(i)).value = q;
    });

    /* 소계 = 수량 × 숨긴 단가 행. 값으로 박지 않아 수량 한 칸을 고쳐도
       금액이 따라온다. */
    const sub = (c0, c1) => ({ formula:
      `SUMPRODUCT(${L(c0)}${rn}:${L(c1)}${rn},${L(c0)}$${PRICE_ROW}:${L(c1)}$${PRICE_ROW})` });

    r.getCell(cEqSub).value = equipCols.length ? sub(cEquip0, cEquip1) : 0;
    if(graphicCols.length) r.getCell(cGraSub).value = sub(cGra0, cGra1);
    /* 기타 금액 = 카탈로그 밖 품목·분담분(+) − 무상 제공분(−).
       빼는 쪽은 수량은 내가 알지만 단가는 시트가 알아야 한다 — 단가 행을 참조해
       두면 카탈로그 단가가 바뀌어도 차감액이 따라온다. */
    const minus = [...free.entries()].map(([id, q]) => {
      const i = cols.findIndex(c => c.id === id);
      if(i < 0) return '';
      return `${q}*${L(colAt(i))}$${PRICE_ROW}`;
    }).filter(Boolean);
    if(minus.length && !view.reference) r.getCell(cDirect).value = { formula: `${direct}-${minus.join('-')}` };
    else if(direct)  r.getCell(cDirect).value = direct;
    r.getCell(cTotal).value = { formula:
      [cEqSub, graphicCols.length ? cGraSub : null, cDirect]
        .filter(Boolean).map(c => `${L(c)}${rn}`).join('+') };
    fxCurs.forEach((cur, k) => { const v = fx && fx.get(cur); if(v) r.getCell(cFx0 + k).value = v; });

    for(let c = 1; c <= lastCol; c++){
      const cell = r.getCell(c);
      const nameCol = c === 5 || c === 6;
      cell.font      = FONT;
      cell.border    = { bottom: BORDER, right: BORDER };
      cell.alignment = { vertical: 'middle', horizontal: nameCol ? 'left' : 'center', wrapText: nameCol };
    }
    [cEqSub, graphicCols.length ? cGraSub : null, cDirect, cTotal].filter(Boolean).forEach(c => {
      const cell = r.getCell(c);
      cell.fill      = fill(C_SUBTOT);
      cell.numFmt    = NUM_FMT;
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    });
    fxCurs.forEach((cur, k) => {
      const cell = r.getCell(cFx0 + k);
      cell.fill      = fill(C_SUBTOT);
      cell.numFmt    = '#,##0.##';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    });
  });

  const last = first + rows.length - 1;

  /* 합계 한 줄 — 수량도 금액도 같은 줄에서 센다. 통화로 줄을 나누지 않으니
     금액도 한 번에 더할 수 있다. */
  const totRow = last + 1;
  const tot = ws.getRow(totRow);
  tot.getCell(1).value = '합계';
  for(let c = cEquip0; c <= lastCol; c++){
    const cell = tot.getCell(c);
    cell.value = { formula: `SUM(${L(c)}${first}:${L(c)}${last})` };
    if(c === cEqSub || c === cGraSub || c === cDirect || c === cTotal){
      cell.numFmt    = NUM_FMT;
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    }
    if(c >= cFx0){
      cell.numFmt    = '#,##0.##';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    }
  }
  for(let c = 1; c <= lastCol; c++){
    const cell = tot.getCell(c);
    cell.font   = { ...FONT, bold: true };
    cell.fill   = fill(C_TOTROW);
    cell.border = { top: { style: 'medium', color: { argb: C_HEAD } }, bottom: BORDER };
    if(!cell.alignment) cell.alignment = { vertical: 'middle', horizontal: 'center' };
  }
  /* 합계 줄도 병합하지 않는다 — 표 안에 병합이 하나라도 있으면 열을 골라
     정렬할 때 엑셀이 막는다. 라벨은 A열에 두고 왼쪽으로 붙여 읽는다. */
  tot.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

  /* 필터를 미리 걸어 둔다 — 받은 사람이 직접 걸다가 머리글 병합에 걸려
     오류를 보지 않도록. 합계 줄은 범위에서 뺀다(필터에 걸리면 합계가 숨는다). */
  if(rows.length) ws.autoFilter = {
    from: { row: 2, column: 1 },
    to:   { row: last, column: lastCol },
  };

  /* 아래 주석 — 이 숫자가 어디서 왔고 무엇을 빼고 세었는지. 표만 넘겨받은
     사람이 되물어야 알 수 있는 것들을 표 안에 남긴다. */
  const notes = [
    view.note,
    `※ ${meta.eventLabel} · CRM 「전시 → 비품 현황」의 신청 내역을 ${meta.stamp}에 그대로 집계한 표입니다. 품목 코드·단가는 「${CAT_SHEET}」 시트를 참조합니다.`,
    '※ D열 「부스 정렬」은 부스번호의 첫 숫자입니다 — 「44-46」처럼 여러 칸을 쓰는 기업 때문에 부스번호 열은 전부 텍스트로 담았고, 부스 순서로 정렬할 때는 이 숫자 열을 쓰세요. 머리글에 필터도 걸어 두었습니다.',
    '※ 공동 부스에서 비용만 나눠 낸 줄(실물은 상대 기업이 주문)은 수량에서 뺐습니다 — 두 번 세면 없는 물건을 발주하게 됩니다.',
    `※ 소계·총액은 「${CAT_SHEET}」의 원화 단가 × 수량입니다. 3행은 그 단가를 수량과 같은 가로 방향으로 깔아 둔 계산용 보조행(숨김)이라 지우면 소계·총액이 계산되지 않습니다.`,
    '※ 한 기업은 한 줄입니다. 달러로 청구하는 기업의 신청도 같은 줄에 담았고, 금액은 모두 원화 단가로 계산했습니다 — 실제 청구 통화와 청구액은 인보이스를 따릅니다.',
  ];
  notes.push('※ 「기타 금액」은 수량×단가로 낼 수 없는 금액입니다 — 카탈로그에 없는 품목(디자인 제작비·전기 인입 등)과 공동 부스 분담분을 더하고, 무상 제공 항목은 뺍니다. 인보이스에는 함께 나가므로 총액에 넣었습니다.');
  if(fxCurs.length) notes.push(`※ 원화가 아닌 통화로 적힌 카탈로그 외·분담 금액은 「기타 금액(${fxCurs.join('·')})」 칸에 따로 담았고 원화 총액에는 넣지 않았습니다 — 통화가 달라 더할 수 없습니다.`);
  if(!view.reference) notes.push('※ 무상 제공 항목은 수량은 그대로 세고(돈은 안 받아도 물건은 만들어야 하니 발주 대상입니다) 금액만 「기타 금액」에서 차감합니다 — 소계가 수량×단가로 계산되는 구조라 그냥 두면 없는 청구액이 붙습니다.');
  if(offCatalog.length) notes.push(
    `※ 그중 카탈로그에 없는 신청 ${offCatalog.length}건의 품목별 내역은 「카탈로그 외 신청내역」 시트에 있습니다 — 발주 전 확인이 필요합니다.`);

  notes.filter(Boolean).forEach((t, i) => {
    const cell = ws.getRow(totRow + 2 + i).getCell(1);
    cell.value     = t;
    cell.font      = { ...FONT, color: { argb: 'FF808080' } };
    cell.alignment = { vertical: 'top' };
  });

  /* 업체 정보와 머리글을 고정한다 — 80개 열을 오른쪽으로 밀고 나면 어느 회사
     줄인지 알 수 없어진다. */
  ws.views = [{ state: 'frozen', xSplit: INFO, ySplit: 3 }];
  /* 품목별 합계 시트가 이 표를 세로로 더한다 — 어디서부터 어디까지인지,
     그리고 카탈로그 i번째 품목이 몇 번째 열인지 알려 준다. */
  return { ws, name: view.name, first, last, rows: rows.length, colAt };
}

/* ══════════════════════════════════════════
   품목별 합계 — 발주서에 옮겨 적는 숫자
══════════════════════════════════════════ */

/* 대장은 «어느 기업이 무엇을»을 보는 표라, 「의자를 몇 개 빌려야 하나」를
   알려면 80개 열을 하나씩 세로로 더해야 한다. 그 한 번을 시트가 대신 한다.

   숫자를 값으로 박지 않고 대장 시트를 더하는 수식으로 둔다 — 받은 사람이
   대장에서 수량 한 칸을 고치면 발주 수량도 따라 바뀐다. 값으로 박으면 두
   표가 조용히 갈라지고, 갈라진 쪽을 보고 발주하게 된다. */
function drawSummarySheet(ws, data, refs, meta){
  const { cols } = data;
  ws.columns = [
    { width: 12 }, { width: 10 }, { width: 26 }, { width: 26 }, { width: 20 },
    { width: 11 }, { width: 9 }, { width: 9 }, { width: 9 }, { width: 11 }, { width: 14 },
  ];
  const head = ws.addRow(['분류', '품목코드', '품명(국문)', '품명(영문)', '규격',
    '단가(KRW)', '전체', '기본', '추가', '신청 기업', '금액(원)']);
  head.eachCell(c => Object.assign(c, headStyle(C_HEAD), { border: { bottom: BORDER } }));
  head.height = 22;

  const L = colLetter;
  /* 시트 이름에 공백이 있어 수식에서 따옴표로 감싼다 */
  const q = (nm) => `'${nm}'`;
  /* 그 대장 시트에서 i번째 품목의 세로 범위 — 줄이 없는 시트는 빈 문자열 */
  const range = (ref, i) => {
    if(!ref || !ref.rows) return '';
    const c = L(ref.colAt(i));
    return `${q(ref.name)}!${c}${ref.first}:${c}${ref.last}`;
  };
  const sum = (ref, i) => { const r = range(ref, i); return r ? { formula: `SUM(${r})` } : 0; };

  const first = 2;
  cols.forEach((c, i) => {
    const rn = first + i;
    const r = ws.addRow([
      (c.kind || 'equip') === 'graphic' ? (c.category || '그래픽·부대시설')
                                        : (c.category || '기타비품'),
      c.code || '', c.name_ko || '', c.name_en || '', c.spec || '',
      num(c.price_krw) || null,
    ]);
    r.getCell(7).value = sum(refs.all, i);
    r.getCell(8).value = sum(refs.base, i);
    r.getCell(9).value = sum(refs.extra, i);
    /* 몇 곳이 신청했나 — 수량이 적힌 칸을 센다. 발주 전에 «이 품목은 세 곳뿐인데
       왜 40개인가»를 되짚을 때 쓰는 숫자다. */
    const rg = range(refs.all, i);
    r.getCell(10).value = rg ? { formula: `COUNTIF(${rg},">0")` } : 0;
    r.getCell(11).value = { formula: `F${rn}*G${rn}` };
    r.eachCell({ includeEmpty: true }, (cell, ci) => {
      cell.font      = FONT;
      cell.border    = { bottom: BORDER };
      cell.alignment = { vertical: 'middle', horizontal: ci <= 2 ? 'center' : 'left', wrapText: ci >= 3 && ci <= 5 };
    });
    [6, 7, 8, 9, 10, 11].forEach(ci => {
      const cell = r.getCell(ci);
      cell.numFmt    = ci === 11 ? NUM_FMT : '#,##0';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    });
    r.getCell(7).font = { ...FONT, bold: true };   // 발주 수량 — 이 표에서 제일 많이 보는 칸
  });

  const last = first + cols.length - 1;
  const tot = ws.addRow(['합계']);
  [7, 8, 9, 11].forEach(ci => {
    tot.getCell(ci).value  = { formula: `SUM(${L(ci)}${first}:${L(ci)}${last})` };
    tot.getCell(ci).numFmt = ci === 11 ? NUM_FMT : '#,##0';
  });
  for(let ci = 1; ci <= 11; ci++){
    const cell = tot.getCell(ci);
    cell.font      = { ...FONT, bold: true };
    cell.fill      = fill(C_TOTROW);
    cell.border    = { top: { style: 'medium', color: { argb: C_HEAD } }, bottom: BORDER };
    cell.alignment = { vertical: 'middle', horizontal: ci >= 6 ? 'right' : 'left' };
  }
  /* 금액 합계는 품목별 금액의 합이지 대장 총액이 아니다 — 카탈로그 밖 품목과
     분담분이 여기엔 없다. 아래 주석에 적어 둔다. */

  if(cols.length) ws.autoFilter = {
    from: { row: 1, column: 1 }, to: { row: last, column: 11 },
  };

  const notes = [
    `※ ${meta.eventLabel} · 품목 한 줄에 전체·기본·추가 수량을 적은 발주용 표입니다. 「전체」가 렌탈사에 넘기는 수량입니다(기본 제공 + 추가 신청).`,
    '※ 수량은 대장 시트를 세로로 더한 수식입니다 — 대장에서 수량을 고치면 여기도 따라 바뀝니다. 어느 기업이 신청했는지는 대장 시트에서 그 품목 열을 보세요.',
    '※ 「금액」은 단가 × 전체 수량입니다. 기본 제공분까지 들어 있어 청구액이 아니고, 카탈로그 밖 품목·분담분도 빠져 있어 대장의 총 신청금액과 다릅니다.',
  ];
  notes.forEach((t, i) => {
    const cell = ws.getRow(last + 3 + i).getCell(1);
    cell.value     = t;
    cell.font      = { ...FONT, color: { argb: 'FF808080' } };
    cell.alignment = { vertical: 'top' };
  });
  return ws;
}

/* 교차표에 자리가 없는 항목 — 조용히 빠지면 발주에서 통째로 누락된다. */
function drawOffCatalogSheet(wb, offCatalog){
  const ws = wb.addWorksheet('카탈로그 외 신청내역', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { width: 9 }, { width: 24 }, { width: 26 }, { width: 10 }, { width: 34 },
    { width: 8 }, { width: 12 }, { width: 12 }, { width: 8 }, { width: 30 },
  ];
  const head = ws.addRow(['부스번호', '업체명(국문)', '업체명(영문)', '분류', '항목명',
    '수량', '단가', '금액', '통화', '비고']);
  head.eachCell(c => Object.assign(c, headStyle(C_HEAD), { border: { bottom: BORDER } }));
  head.height = 20;

  offCatalog.forEach(({ x, i }) => {
    const n = exhNames(x);
    const note = [
      i.note || '',
      String(i.shared_ref || '').trim() ? '비용 분담(실물은 상대 기업 주문)' : '',
      isBillable(i) ? '' : '청구 제외',
    ].filter(Boolean).join(' · ');
    const r = ws.addRow([
      x.booth_no || '', n.ko || '', n.en || '', CAT_LABEL[i.category] || i.category || '',
      i.name || '', num(i.qty) || null, num(i.unit_price) || null, num(i.amount) || null,
      i.currency || 'KRW', note,
    ]);
    r.eachCell({ includeEmpty: true }, cell => {
      cell.font      = FONT;
      cell.border    = { bottom: BORDER };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    [7, 8].forEach(c => {
      r.getCell(c).numFmt    = '#,##0';
      r.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' };
    });
  });
  return ws;
}


/* ══════════════════════════════════════════
   기업리스트 — 화면에 보이는 진행표 그대로

   진행 현황은 회의 자료로 자주 나간다. 그때마다 화면을 보며 손으로 옮겨 적으면
   그 순간의 숫자가 아니라 «옮겨 적은 사람이 본 숫자»가 되고, 한 곳이라도 빠지면
   회의에서 없는 문제를 이야기하게 된다. 화면과 같은 규칙으로 그대로 찍는다.

   칸의 뜻도 화면과 같다 — ✓ 완료 / ◐ 진행 / ! 확인 필요 / — 아직 / · 해당 없음.
   색까지 같이 입혀 인쇄해서 나란히 놓아도 같은 표로 보이게 한다.
══════════════════════════════════════════ */
const STATE_MARK = {
  done: { mark: '✓', label: '완료',      bg: 'FFDCFCE7', fg: 'FF166534' },
  part: { mark: '◐', label: '진행',      bg: 'FFFEF3C7', fg: 'FF92400E' },
  warn: { mark: '!', label: '확인 필요', bg: 'FFFEE2E2', fg: 'FF991B1B' },
  todo: { mark: '—', label: '아직',      bg: null,       fg: 'FF9CA3AF' },
  na:   { mark: '·', label: '해당 없음', bg: null,       fg: 'FFD1D5DB' },
};

/* 표 머리글의 <br>은 화면에서 두 줄로 세우려고 넣은 것이라 엑셀에서는 걷는다 */
const stepLabel = (s) => String(s.label || '').replace(/<br>/g, ' ');

/* 부스 수량 — 실제 들어오는 부스 수. 적어 둔 부스 수(booth_qty)가 먼저, 없으면 부스 항목 수량 합 */
function boothQtyOf(x){
  const q = Number(String(x.booth_qty ?? '').replace(/[^0-9.]/g, ''));
  if(q) return q;
  const sum = liveItemsFor(x.id).filter(i => i.category === 'booth' && !isBoothRecord(i)).reduce((a, i) => a + (Number(i.qty) || 0), 0);
  return sum || null;
}

/* 비고 — 부스를 실제 수보다 적게 청구하면(정산 «청구 수량») «청구 4부스 (실제 6부스)» */
function billQtyNote(x){
  const b = boothQtyInfo(x);
  return b.differs ? `청구 ${b.billed}부스 (실제 ${b.actual}부스)${x.booth_qty_note ? ' — ' + x.booth_qty_note : ''}` : '';
}

function drawChecklistSheet(wb, exhs, meta){
  const ws = wb.addWorksheet('참가기업 진행현황', { views: [{ state: 'frozen', xSplit: 4, ySplit: 2 }] });

  const INFO = ['신청순', '부스', '기업명(국문)', '기업명(영문)', '부스 타입', '부스 수량', '담당자', '이메일', '전화', '진행률'];
  const TAIL = ['열린 문의', '청구액', '입금액', '잔액', '통화', '비고'];
  const cStep0 = INFO.length + 1;
  const cStep1 = INFO.length + STEPS.length;
  const cTail0 = cStep1 + 1;
  const last   = cStep1 + TAIL.length;

  ws.columns = [
    { width: 7 }, { width: 9 }, { width: 26 }, { width: 26 }, { width: 16 }, { width: 8 },
    { width: 12 }, { width: 24 }, { width: 15 }, { width: 8 },
    ...STEPS.map(() => ({ width: 13 })),
    { width: 9 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 7 }, { width: 22 },
  ];

  /* 1행 — 묶음 머리글. 단계가 열한 개라 어디부터가 진행 단계인지 눈으로 잡아 준다 */
  const r1 = ws.getRow(1);
  r1.getCell(1).value = '기업 정보';
  r1.getCell(cStep0).value = '진행 단계';
  r1.getCell(cTail0).value = '문의 · 정산';
  for(let c = 1; c <= last; c++) Object.assign(r1.getCell(c), headStyle(C_GROUP));
  ws.mergeCells(1, 1, 1, INFO.length);
  ws.mergeCells(1, cStep0, 1, cStep1);
  ws.mergeCells(1, cTail0, 1, last);
  r1.height = 20;

  const r2 = ws.getRow(2);
  [...INFO, ...STEPS.map(stepLabel), ...TAIL].forEach((v, i) => { r2.getCell(i + 1).value = v; });
  for(let c = 1; c <= last; c++) Object.assign(r2.getCell(c), headStyle(C_HEAD));
  r2.height = 26;

  const first = 3;
  exhs.forEach((x, idx) => {
    const rn = first + idx;
    const r = ws.getRow(rn);
    const n = exhNames(x);
    const pc = exhContact(x);
    const st = settleState(x);

    const vals = [
      num(x.apply_order) || null, x.booth_no || '', n.ko || '', n.en || '', x.booth_type || '', boothQtyOf(x),
      pc.name || '', pc.email || '', pc.phone || '', progressOf(x) / 100,
    ];
    vals.forEach((v, i) => { r.getCell(i + 1).value = v; });
    r.getCell(INFO.indexOf('진행률') + 1).numFmt = '0%';

    STEPS.forEach((s, i) => {
      const c = cellState(x, s);
      const m = STATE_MARK[c.state] || STATE_MARK.todo;
      const cell = r.getCell(cStep0 + i);
      /* 표시와 내용을 한 칸에 담는다 — «✓ 완료 · 2026-09-10»처럼. 칸을 둘로
         나누면 열이 스물두 개가 되어 한 화면에 안 들어온다. */
      /* 해당 없는 칸에 적힌 말(«청구 없음» 같은)은 그 자체가 까닭이라, 「해당 없음」을
         앞에 또 붙이면 «· 해당 없음 · 청구 없음»이 된다. 까닭이 있으면 까닭만 적는다. */
      cell.value = c.state === 'na' && c.text ? `· ${c.text}`
        : [`${m.mark} ${m.label}`, c.text ? String(c.text) : ''].filter(Boolean).join(' · ');
      cell.font = { ...FONT, color: { argb: m.fg }, bold: c.state === 'done' || c.state === 'warn' };
      if(m.bg) cell.fill = fill(m.bg);
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });

    const openN = openInquiriesFor(x.id).length;
    r.getCell(cTail0).value = openN || null;
    if(openN) Object.assign(r.getCell(cTail0), {
      font: { ...FONT, bold: true, color: { argb: 'FF991B1B' } }, fill: fill('FFFEE2E2') });
    r.getCell(cTail0 + 1).value = billedAmount(x.id) || null;
    r.getCell(cTail0 + 2).value = paidAmount(x.id) || null;
    /* «완납 처리»한 곳은 남은 돈을 더 받지 않기로 닫았다 — 화면(settleState)처럼
       잔액 0으로 찍는다. 수식으로 두면 화면은 완납인데 엑셀엔 미수로 남는다. */
    r.getCell(cTail0 + 3).value = st.state === 'settled' ? 0
      : { formula: `${colLetter(cTail0 + 1)}${rn}-${colLetter(cTail0 + 2)}${rn}` };
    if(st.state === 'settled') r.getCell(cTail0 + 3).note = '완납 처리' + (x.settled_note ? ' — ' + x.settled_note : '');
    r.getCell(cTail0 + 4).value = st.cur || currencyOf(x.id);
    r.getCell(cTail0 + 5).value = billQtyNote(x);
    [cTail0 + 1, cTail0 + 2, cTail0 + 3].forEach(c => {
      r.getCell(c).numFmt = '#,##0';
      r.getCell(c).alignment = { horizontal: 'right', vertical: 'middle' };
    });

    for(let c = 1; c <= last; c++){
      const cell = r.getCell(c);
      const nameCol = c === 3 || c === 4;
      if(!cell.font) cell.font = FONT;
      cell.border = { bottom: BORDER, right: BORDER };
      if(!cell.alignment) cell.alignment = {
        vertical: 'middle', horizontal: nameCol || c === 7 ? 'left' : 'center', wrapText: nameCol };
    }
  });

  const lastRow = first + exhs.length - 1;
  if(exhs.length) ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: lastRow, column: last } };

  const notes = [
    `※ ${meta.eventLabel} · CRM 「전시 → 기업리스트」 화면을 ${meta.stamp}에 그대로 옮긴 표입니다. 화면에서 보는 것과 같은 규칙으로 셉니다.`,
    '※ 칸의 뜻 — ✓ 완료 / ◐ 진행 중 / ! 확인 필요 / — 아직 / · 해당 없음(그 기업에는 없는 단계입니다. 진행률 분모에서도 빠집니다).',
    '※ 진행률은 «해당 없음»을 뺀 단계 중 완료된 비율입니다.',
    '※ 잔액은 청구액 − 입금액 수식입니다(«완납 처리»한 기업은 0). 통화가 다른 기업이 섞여 있으므로 세로로 더하지 마세요 — 통화 열을 보고 갈라 세야 합니다.',
    ...(meta.hiddenBook ? [`※ 협력사 ${meta.hiddenBook}곳 제외 — 화면에서 숨겨 둔 채 받았습니다. 넣으려면 기업리스트에서 «보기»를 켜고 다시 받으세요.`] : []),
    ...(meta.conf ? [`※ «${meta.conf.label}» 기업만 담았습니다(${meta.conf.rest ? meta.conf.rest + ' 제외' : '제외한 곳 없음'}). 모두 넣으려면 «전체»를 누르고 다시 받으세요. «부스 참여»는 부스 번호가 있거나 배정 확정한 기업, «기타»는 부스 진행 안함·공동 부스에 함께 있는 곳입니다.`] : []),
  ];
  notes.forEach((t, i) => {
    const cell = ws.getRow(lastRow + 2 + i).getCell(1);
    cell.value = t;
    cell.font = { ...FONT, color: { argb: 'FF808080' } };
    cell.alignment = { vertical: 'top' };
  });
  return ws;
}

/* 기업리스트 내보내기 — 지금 화면에 보이는 목록 그대로.
   거르개를 걸어 둔 채 누르면 걸러진 것만 나간다(보이는 것과 받는 것이 같아야
   «왜 스물두 곳뿐이지»를 되묻지 않는다). */
export async function exportChecklist(){
  const evKey = exhEvent;
  if(!evKey) return showSaveErrorToast('행사를 먼저 고르세요');
  const rows = visibleList();
  const hidN = hiddenBookCount();   // 기업리스트에서 숨긴 협력사 — 파일 아래 안내에 «N곳 제외»로 적는다
  if(!rows.length) return showSaveErrorToast(hidN ? `협력사 ${hidN}곳이 숨겨져 있어요 — «보기»를 켜고 받아 주세요` : '내보낼 기업이 없어요');

  const btn = document.getElementById('exh-list-export-btn');
  const label = btn ? btn.innerHTML : '';
  if(btn){ btn.disabled = true; btn.textContent = '만드는 중…'; }
  try {
    const ExcelJS = await loadExcelJs();
    const ev = EVENT_LIST.find(e => e.key === evKey);
    const evLabel = (ev && (ev.short || ev.key)) || evKey;
    const stamp = stampNow();

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bloom CRM';
    wb.created = new Date();
    drawChecklistSheet(wb, rows, { eventLabel: evLabel, stamp: stamp.text, hiddenBook: hidN, conf: confCut() });

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${evLabel}_참가기업 진행현황_${stamp.file}.xlsx`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);

    trackAction('export', '기업리스트', evKey, `참가기업 ${rows.length}곳의 진행현황을 엑셀로 내려받았어요`);
  } catch(err){
    console.error('[exh] 기업리스트 내보내기 실패:', err);
    showSaveErrorToast(err.message || '엑셀을 만들지 못했어요');
  } finally {
    if(btn){ btn.disabled = false; btn.innerHTML = label; }
  }
}

/* ══════════════════════════════════════════
   내보내기
══════════════════════════════════════════ */

/* 워크북 만들기 — 브라우저 API를 쓰지 않는다(그래서 그대로 검증할 수 있다).
   내려받기(Blob·앵커)는 아래 exportEquipLedger가 맡는다. */
export function buildWorkbook(ExcelJS, evKey, meta){
  const data = buildLedger(evKey);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bloom CRM';
  wb.created = meta.now || new Date();

  /* 카탈로그 시트를 먼저 만든다 — 대장의 단가 보조행이 이 시트의 행 번호를
     참조하므로, 두 시트가 같은 배열(data.cols)을 같은 순서로 써야 한다. */
  drawCatalogSheet(wb, data.cols);
  /* 전체 → 추가 → 기본 순. 청구에 쓰는 「추가」를 앞에 둔다.
     한쪽이 아예 없는 행사(기본 제공을 안 쓰는 행사)는 그 시트를 만들지 않는다 —
     빈 표가 한 장 늘면 어느 시트를 봐야 하는지 헷갈린다. */
  const sumWs = wb.addWorksheet('품목별 합계', { views: [{ state: 'frozen', ySplit: 1 }] });
  const refs = { all: drawLedgerSheet(wb, data, meta, LEDGER_VIEWS.all) };
  if(data.extra.length) refs.extra = drawLedgerSheet(wb, data, meta, { ...LEDGER_VIEWS.extra, rows: data.extra });
  if(data.base.length)  refs.base  = drawLedgerSheet(wb, data, meta, { ...LEDGER_VIEWS.base,  rows: data.base });
  /* 품목별 합계는 대장을 더하는 수식이라 내용은 대장을 그린 뒤에 채운다.
     시트 자리는 먼저 잡아 둔다 — 발주서를 쓸 때 제일 먼저 펴는 장이다. */
  drawSummarySheet(sumWs, data, refs, meta);
  if(data.offCatalog.length) drawOffCatalogSheet(wb, data.offCatalog);
  return { wb, data };
}

function stampNow(){
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  return {
    text: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`,
    file: `${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}`,
  };
}

export async function exportEquipLedger(){
  const evKey = exhEvent;
  if(!evKey) return showSaveErrorToast('행사를 먼저 고르세요');

  const data = buildLedger(evKey);
  if(!data.exhs.length) return showSaveErrorToast('이 행사에 참가기업이 없어 내보낼 게 없어요');
  if(!data.cols.length) return showSaveErrorToast('이 행사의 품목표가 비어 있어요 — 설정에서 비품 카탈로그를 먼저 등록하세요');

  /* 만드는 동안 두 번 눌리면 파일이 두 개 떨어진다. 누른 버튼을 잠근다. */
  const btn = document.getElementById('exh-export-btn');
  const label = btn ? btn.innerHTML : '';
  if(btn){ btn.disabled = true; btn.textContent = '만드는 중…'; }

  try {
    const ExcelJS = await loadExcelJs();
    const ev = EVENT_LIST.find(e => e.key === evKey);
    const evLabel = (ev && (ev.short || ev.key)) || evKey;
    const stamp = stampNow();

    const { wb } = buildWorkbook(ExcelJS, evKey, { eventLabel: evLabel, stamp: stamp.text });
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evLabel}_비품 신청 종합관리대장_${stamp.file}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    trackAction('add', '비품 대장 내보내기', evLabel,
      `${data.exhs.length}개사 · ${data.cols.length}품목`
      + (data.offCatalog.length ? ` · 카탈로그 외 ${data.offCatalog.length}건` : ''));
  } catch(err){
    console.error('[exh-export] 내보내기 실패', err);
    showSaveErrorToast('내보내기 실패: ' + (err && err.message ? err.message : err));
  } finally {
    if(btn){ btn.disabled = false; btn.innerHTML = label; }
  }
}

window.exportEquipLedger = exportEquipLedger;

/* ══════════════════════════════════════════
   렌탈 업체 전달용 — 금액 없이 «무엇을 어느 부스에 몇 개»만

   종합관리대장은 우리가 청구·정산까지 보는 표라 단가·소계·기타 금액이 들어
   있다. 그대로 렌탈사에 보내면 우리 청구액이 업체에 넘어가고, 금액 열을 손으로
   지우다 숨긴 단가 행(3행)이나 카탈로그 시트를 빠뜨리기 쉽다. 그래서 처음부터
   금액이 없는 표를 따로 찍는다.

     · 금액·단가는 아예 담지 않는다(숨긴 행·참조 시트도 없다)
     · 신청이 들어온 기업만, 신청이 들어온 품목만 싣는다 — 빈 줄·빈 열 80개는
       업체가 읽을 이유가 없다
     · 부스 번호순 — 업체는 부스를 따라 설치하러 다닌다

   수량은 대장의 「전체」(기본 제공 + 추가 신청)와 같다 — 업체가 실제로 가져다
   놓는 숫자다. 집계 규칙(공동 부스 분담분 제외 등)은 buildLedger를 그대로 쓴다.
══════════════════════════════════════════ */

/* 부스 번호순 — «44-46»은 44로, 번호가 없는 기업은 맨 뒤로 */
function boothOrder(a, b){
  const na = String(a.x.booth_no ?? '').match(/\d+/), nb = String(b.x.booth_no ?? '').match(/\d+/);
  if(!na !== !nb) return na ? -1 : 1;
  if(na && nb && +na[0] !== +nb[0]) return +na[0] - +nb[0];
  return String(a.x.booth_no ?? '').localeCompare(String(b.x.booth_no ?? ''), 'ko', { numeric: true });
}

export function buildRentalWorkbook(ExcelJS, evKey, meta){
  const data = buildLedger(evKey);
  const rows = data.rows.filter(r => r.qty.size).sort(boothOrder);
  const total = new Map();
  rows.forEach(r => r.qty.forEach((q, id) => total.set(id, (total.get(id) || 0) + q)));
  const cols = data.cols.filter(c => total.get(c.id));
  /* 카탈로그 밖 신청 — 교차표에 열이 없지만 발주에서 빠지면 안 된다.
     비용만 나눠 낸 줄(실물은 상대 기업이 주문)은 업체가 가져올 물건이 아니다. */
  const off = data.offCatalog
    .filter(({ i }) => !String(i.shared_ref || '').trim())
    .sort(boothOrder);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bloom CRM';
  wb.created = meta.now || new Date();

  const styleBody = (r, last, leftCols = []) => {
    for(let c = 1; c <= last; c++){
      const cell = r.getCell(c);
      cell.font      = FONT;
      cell.border    = { bottom: BORDER, right: BORDER };
      cell.alignment = { vertical: 'middle', horizontal: leftCols.includes(c) ? 'left' : 'center', wrapText: leftCols.includes(c) };
    }
  };
  const styleTotal = (r, last) => {
    for(let c = 1; c <= last; c++){
      const cell = r.getCell(c);
      cell.font   = { ...FONT, bold: true };
      cell.fill   = fill(C_TOTROW);
      cell.border = { top: { style: 'medium', color: { argb: C_HEAD } }, bottom: BORDER };
      cell.alignment = { vertical: 'middle', horizontal: c === 1 ? 'left' : 'center' };
    }
  };
  const writeNotes = (ws, from, notes) => notes.forEach((t, i) => {
    const cell = ws.getRow(from + i).getCell(1);
    cell.value = t;
    cell.font  = { ...FONT, color: { argb: 'FF808080' } };
  });

  /* ── 1. 품목별 수량 — 업체가 창고에서 챙길 숫자 ── */
  const sum = wb.addWorksheet('품목별 수량', { views: [{ state: 'frozen', ySplit: 1 }] });
  sum.columns = [{ width: 14 }, { width: 10 }, { width: 26 }, { width: 26 }, { width: 22 }, { width: 9 }, { width: 10 }];
  const sh = sum.addRow(['분류', '품목코드', '품명(국문)', '품명(영문)', '규격', '수량', '신청 부스']);
  sh.eachCell(c => Object.assign(c, headStyle(C_HEAD), { border: { bottom: BORDER } }));
  sh.height = 20;
  cols.forEach(c => {
    const r = sum.addRow([
      (c.kind || 'equip') === 'graphic' ? (c.category || '그래픽·부대시설') : (c.category || '기타비품'),
      c.code || '', c.name_ko || '', c.name_en || '', c.spec || '',
      total.get(c.id), rows.filter(rw => rw.qty.get(c.id)).length,
    ]);
    styleBody(r, 7, [3, 4, 5]);
    r.getCell(6).font = { ...FONT, bold: true };
  });
  const sFirst = 2, sLast = 1 + cols.length;
  const st = sum.addRow(['합계']);
  if(cols.length) st.getCell(6).value = { formula: `SUM(F${sFirst}:F${sLast})` };
  styleTotal(st, 7);
  if(cols.length) sum.autoFilter = { from: { row: 1, column: 1 }, to: { row: sLast, column: 7 } };
  writeNotes(sum, sLast + 3, [
    `※ ${meta.eventLabel} · ${meta.stamp} 기준 비품·그래픽 신청 수량입니다(부스 기본 제공 + 추가 신청 합계).`,
    '※ 부스별 내역은 「부스별 신청」 시트에 부스 번호순으로 있습니다.',
  ]);

  /* ── 2. 부스별 신청 — 부스 번호순 교차표 ── */
  const ws = wb.addWorksheet('부스별 신청');
  const INFO = 5;
  const L = colLetter;
  [5, 14, 10, 26, 28].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.getColumn(3).numFmt = '@';   // «44-46» 때문에 부스번호는 텍스트로 통일
  const isGra = (c) => (c.kind || 'equip') === 'graphic';
  cols.forEach((c, i) => { ws.getColumn(INFO + 1 + i).width = isGra(c) ? 14 : 8; });
  const lastCol = INFO + cols.length;

  const h = ws.getRow(1);
  ['No.', '부스타입', '부스번호', '업체명(국문)', '업체명(영문)'].forEach((v, i) => { h.getCell(i + 1).value = v; });
  /* 신청이 들어온 품목만 열로 세우니 수가 적다 — 코드 아래 품명까지 적어
     카탈로그 시트 없이도 무엇인지 읽히게 한다. */
  cols.forEach((c, i) => { h.getCell(INFO + 1 + i).value = `${c.code || ''}\n${c.name_ko || c.name_en || ''}`; });
  for(let c = 1; c <= lastCol; c++) Object.assign(h.getCell(c), headStyle(C_HEAD));
  h.height = 46;

  const first = 2;
  rows.forEach((row, idx) => {
    const n = exhNames(row.x);
    const r = ws.getRow(first + idx);
    r.getCell(1).value = idx + 1;
    r.getCell(2).value = row.x.booth_type || '';
    r.getCell(3).value = String(row.x.booth_no ?? '');
    r.getCell(4).value = n.ko || '';
    r.getCell(5).value = n.en || '';
    cols.forEach((c, i) => { const q = row.qty.get(c.id); if(q) r.getCell(INFO + 1 + i).value = q; });
    styleBody(r, lastCol, [4, 5]);
  });
  const last = first + rows.length - 1;
  const tr = ws.getRow(last + 1);
  tr.getCell(1).value = '합계';
  for(let c = INFO + 1; c <= lastCol; c++) tr.getCell(c).value = { formula: `SUM(${L(c)}${first}:${L(c)}${last})` };
  styleTotal(tr, lastCol);
  if(rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: lastCol } };
  ws.views = [{ state: 'frozen', xSplit: INFO, ySplit: 1 }];
  writeNotes(ws, last + 3, [
    `※ ${meta.eventLabel} · ${meta.stamp} 기준. 신청이 들어온 부스만 부스 번호순으로 담았습니다.`,
    '※ 공동 부스는 실물을 주문한 한 기업 줄에만 수량이 있습니다 — 같은 물건을 두 번 세지 않았습니다.',
    off.length ? '※ 품목표에 없는 신청은 「기타 신청」 시트에 따로 있습니다.' : '',
  ].filter(Boolean));

  /* ── 3. 기타 신청 — 품목표에 없는 항목(있을 때만) ── */
  if(off.length){
    const ows = wb.addWorksheet('기타 신청', { views: [{ state: 'frozen', ySplit: 1 }] });
    ows.columns = [{ width: 10 }, { width: 24 }, { width: 26 }, { width: 10 }, { width: 34 }, { width: 8 }, { width: 30 }];
    const oh = ows.addRow(['부스번호', '업체명(국문)', '업체명(영문)', '분류', '항목명', '수량', '비고']);
    oh.eachCell(c => Object.assign(c, headStyle(C_HEAD), { border: { bottom: BORDER } }));
    oh.height = 20;
    off.forEach(({ x, i }) => {
      const n = exhNames(x);
      const r = ows.addRow([String(x.booth_no ?? ''), n.ko || '', n.en || '',
        CAT_LABEL[i.category] || i.category || '', i.name || '', num(i.qty) || null, i.note || '']);
      styleBody(r, 7, [2, 3, 5, 7]);
    });
  }

  return { wb, rows, cols, off };
}

export async function exportRentalOrder(){
  const evKey = exhEvent;
  if(!evKey) return showSaveErrorToast('행사를 먼저 고르세요');

  const btn = document.getElementById('exh-rental-export-btn');
  const label = btn ? btn.innerHTML : '';
  if(btn){ btn.disabled = true; btn.textContent = '만드는 중…'; }

  try {
    const ExcelJS = await loadExcelJs();
    const ev = EVENT_LIST.find(e => e.key === evKey);
    const evLabel = (ev && (ev.short || ev.key)) || evKey;
    const stamp = stampNow();

    const { wb, rows, cols, off } = buildRentalWorkbook(ExcelJS, evKey, { eventLabel: evLabel, stamp: stamp.text });
    if(!rows.length && !off.length) return showSaveErrorToast('아직 신청이 들어온 부스가 없어 내보낼 게 없어요');
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evLabel}_비품 신청 내역_렌탈업체 전달용_${stamp.file}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    trackAction('add', '렌탈업체용 비품 내보내기', evLabel,
      `${rows.length}개 부스 · ${cols.length}품목` + (off.length ? ` · 기타 ${off.length}건` : ''));
  } catch(err){
    console.error('[exh-export] 렌탈업체용 내보내기 실패', err);
    showSaveErrorToast('내보내기 실패: ' + (err && err.message ? err.message : err));
  } finally {
    if(btn){ btn.disabled = false; btn.innerHTML = label; }
  }
}

window.exportRentalOrder = exportRentalOrder;

/* ══════════════════════════════════════════
   부스 현황 내보내기

   화면에 보이던 표를 그대로 한 장으로 받는다 — 같은 순서(부스 번호순), 같은
   거르기(타입 탭·검색). 대장처럼 수식을 걸 일은 없어서 값만 담는다.
   부스번호는 «44-46»이 섞여 있어 전부 텍스트로 굳히고, 정렬용 숫자 열을
   옆에 둔다(비품 대장과 같은 이유).
══════════════════════════════════════════ */
export async function exportBoothStatus(){
  const evKey = exhEvent;
  if(!evKey) return showSaveErrorToast('행사를 먼저 고르세요');
  const { rows, dupBooth, typeFil } = boothViewRows();
  if(!rows.length) return showSaveErrorToast('내보낼 부스 현황이 없어요');

  const btn = document.getElementById('booth-export-btn');
  const label = btn ? btn.innerHTML : '';
  if(btn){ btn.disabled = true; btn.textContent = '만드는 중…'; }

  try {
    /* 카테고리 칸의 신청서 분야 — 받기가 끝날 때까지 기다린다(받기 전·받는 중에 눌러도 기업DB만 담기지 않게).
       못 받았으면 아래 안내 줄에 적는다 */
    const catReady = await exhCategoriesReady(evKey);
    const ExcelJS = await loadExcelJs();
    const ev = EVENT_LIST.find(e => e.key === evKey);
    const evLabel = (ev && (ev.short || ev.key)) || evKey;
    const stamp = stampNow();

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bloom CRM';
    wb.created = new Date();
    const ws = wb.addWorksheet('부스 현황', { views: [{ state: 'frozen', ySplit: 1, xSplit: 4 }] });
    /* 층 없는 행사(EVK 등)는 층 열을 뺀다 — 화면 부스 현황 표와 같은 기준(eventUsesFloor) */
    const useFloor = eventUsesFloor(evKey);
    const COLS = boothStatusCols(useFloor);   // 칸 구성 정본 — domain/booth-xlsx-cols.js(«업체명(영문)» 뒤 «카테고리», 12-16)
    ws.columns = COLS.map(([, w]) => ({ width: w }));
    ws.getColumn(2).numFmt = '@';
    const head = ws.addRow(COLS.map(([h]) => h));
    head.eachCell(c => Object.assign(c, headStyle(C_HEAD), { border: { bottom: BORDER } }));
    head.height = 20;

    rows.forEach(x => {
      const n = exhNames(x);
      const b = parseBooth(x.booth_no);
      const self = isSelfBuild(x);
      const shared = isSharedBooth(x);
      const r = ws.addRow([
        x.apply_order ? (Number(x.apply_order) || String(x.apply_order)) : null,
        String(x.booth_no ?? ''),
        b.first === Infinity ? null : b.first,
        n.ko || '', n.en || '',
        boothCategoryCell(exhCategory(x).list),   // 화면 부스 표 «카테고리» 칸과 같은 값(신청서 참여분야, 없으면 기업DB 섹터)
        ...(useFloor ? [x.booth_floor || ''] : []),
        boothTypeText(x.booth_type),
        shared || b.kind === 'none' ? null : b.count,
        x.booth_qty ? (Number(String(x.booth_qty).replace(/[^0-9.]/g, '')) || String(x.booth_qty)) : null,
        shared ? '공동' : (dupBooth.has(String(x.booth_no || '').trim()) ? '번호 겹침' : ''),
        x.grade || '',
        (x.booth_confirmed === 'yes' || x.booth_confirmed_at) ? '확정' : '미확정',
        self ? (x.builder || '') : '',
        self ? (x.builder_contact || '') : '',
        self ? (x.builder_mobile || x.builder_tel || '') : '',
        self ? boothDesignState(x).text : '',
        self ? (x.booth_design_received_at || '') : '',
        (() => { const h = hostOf(x, rows); return h ? exhNames(h).ko : ''; })(),
      ]);
      r.eachCell({ includeEmpty: true }, (cell, ci) => {
        cell.font = FONT;
        cell.border = { bottom: BORDER, right: BORDER };
        const h = COLS[ci - 1]?.[0];   // 층 열이 빠지면 번호가 밀리므로 열 이름으로 본다
        const wrap = h === '업체명(국문)' || h === '업체명(영문)' || h === '카테고리';
        const left = wrap || h === '부스 타입' || h === '시공사';
        cell.alignment = { vertical: 'middle', horizontal: left ? 'left' : 'center', wrapText: wrap };
      });
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: COLS.length } };

    const notes = [
      `※ ${evLabel} · CRM 「전시 → 부스 현황」을 ${stamp.text}에 받은 표입니다${typeFil ? ` (부스 타입 «${boothTypeText(typeFil)}»만)` : ''}.`,
      '※ 「부스 정렬」은 부스번호의 첫 숫자입니다 — 부스번호 열은 «44-46» 같은 값 때문에 텍스트라, 부스 순서로 정렬할 때는 이 열을 쓰세요.',
      '※ 「칸 수」는 부스번호에서 읽은 칸 수입니다. 공동 부스는 부스 수에서 빠지므로 비워 두었습니다.',
      '※ 「카테고리」는 참가신청서에 고른 참여 분야이고, 없으면 기업DB 섹터입니다(화면 부스 표 «카테고리» 칸과 같은 값). 여러 개면 « | »로 이었고, 둘 다 없으면 비워 두었습니다.',
      boothCategoryFailNote(catReady),   // 신청서 분야를 못 받았으면 «신청서 분야 확인 못 함 — 기업DB 섹터만 담김 (사유)»
    ].filter(Boolean);
    notes.forEach((t, i) => {
      const cell = ws.getRow(rows.length + 3 + i).getCell(1);
      cell.value = t;
      cell.font = { ...FONT, color: { argb: 'FF808080' } };
    });

    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evLabel}_부스 현황${typeFil ? '_' + typeFil : ''}_${stamp.file}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    trackAction('add', '부스 현황 내보내기', evLabel, `${rows.length}개사${typeFil ? ' · ' + typeFil : ''}`);
  } catch(err){
    console.error('[exh-export] 부스 현황 내보내기 실패', err);
    showSaveErrorToast('내보내기 실패: ' + (err && err.message ? err.message : err));
  } finally {
    if(btn){ btn.disabled = false; btn.innerHTML = label; }
  }
}

window.exportBoothStatus = exportBoothStatus;
window.exportChecklist   = exportChecklist;

/* ══════════════════════════════════════════
   부스 비치용 비품 목록 — 기업 한 곳 = A4 한 장, 영문

   현장에서 각 부스에 넣어 두는 종이다. 기업 담당자가 «우리가 신청한 게 다
   왔나»를 부스 안에서 맞춰 보는 용도라, 해외 기업도 읽도록 영문만 쓴다.

     · 비품(equip)과 X배너만 싣는다. 그래픽 중 X배너는 부스 안에 세워 두는
       낱개 물건이라 비품처럼 «왔나»를 맞춰 본다. 랩핑·족자봉·폼보드는 벽에
       붙어 나가는 시공물이라 기업이 셀 일이 없어 뺀다
     · 금액은 신청한 통화 그대로(KRW·USD). 원화로 바꾸면 기업이 낸 숫자와
       달라 보여 되묻는다. 통화가 섞이면 합계를 통화별로 둔다
     · 부스 기본 제공은 «Included», 무상 제공은 «Complimentary» — 청구하지
       않는 줄에 단가가 찍혀 있으면 돈을 내야 하는 줄로 읽힌다
     · 미납액이 남은 기업은 합계 옆에 «*», 아래에 남은 금액을 통화별로 적는다 —
       현장 데스크가 그 부스에서 얼마를 받을지 바로 알게 한다. 부스비까지 합친
       기업 전체 잔액이다(정산 화면과 같은 숫자)
     · 공동 부스에서 비용만 나눠 낸 줄은 뺀다 — 실물은 상대 기업 줄에 있다

   엑셀이 아니라 인쇄 창으로 낸다. 받는 사람이 고칠 표가 아니라 바로 뽑아
   넣을 종이라서, 파일을 열어 인쇄 영역을 맞추는 걸음을 없앤다.
══════════════════════════════════════════ */

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g,
  ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function fmtCur(v, cur){
  const n = num(v);
  return cur === 'KRW'
    ? n.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* 기업 한 곳의 인쇄 줄 — 비품만, 비용만 나눈 줄은 빼고 */
/* X배너인가 — 품목표 분류(«X-배너»)로 보고, 품목표에 잇지 못한 줄은 이름으로 본다
   («X배너», «X-Banner», «엑스배너»처럼 적혀 들어온다) */
const X_BANNER = /(^|[^a-z])x\s*-?\s*(배너|banner)|엑스\s*배너/i;
function isXBanner(i, cat){
  if(cat) return /x\s*-?\s*배너/i.test(cat.category || '') || X_BANNER.test(cat.name_en || '') || X_BANNER.test(cat.name_ko || '');
  return X_BANNER.test(i.name || '');
}

export function boothSheetRows(x){
  return liveItemsFor(x.id)
    .filter(i => !String(i.shared_ref || '').trim())
    .map(i => ({ i, cat: i.catalog_id ? catalogItem(i.catalog_id) : null }))
    .filter(({ i, cat }) => (i.category || '') === 'equip'
      || ((i.category || '') === 'graphic' && isXBanner(i, cat)))
    .map(({ i, cat }) => {
      const cur = String(i.currency || 'KRW').toUpperCase();
      const qty = num(i.qty) || 1;
      const amount = num(i.amount);
      const unit = num(i.unit_price) || (amount && qty ? amount / qty : 0);
      const charge = isBoothGiven(i) ? 'included' : !isBillable(i) ? 'free' : 'billed';
      return {
        code: (cat && cat.code) || '',
        /* 카탈로그 영문명을 쓴다. 카탈로그 밖 항목은 기업이 적어 보낸 이름 그대로 —
           다만 X배너는 «X배너 추가»처럼 국문으로 적혀 오는 일이 많아 영문으로 바꾼다 */
        name: (cat && (cat.name_en || cat.name_ko))
          || ((i.category || '') === 'graphic' ? 'X-Banner' : i.name) || '',
        spec: (cat && cat.spec) || '',
        qty, unit, amount, cur, charge, booth: isBoothGiven(i),
      };
    })
    /* 기본 제공을 먼저, 그다음 추가 신청 — 부스에 놓인 순서대로 맞춰 보게 */
    /* 카탈로그 밖 항목(코드 없음)은 맨 뒤 */
    .sort((a, b) => (b.booth - a.booth) || (!a.code - !b.code)
      || String(a.code).localeCompare(String(b.code), 'en', { numeric: true }));
}

/* 남은 금액 — 기업 전체(부스비 포함), 통화마다 모두.
   settleState는 대표 통화 하나만 보므로, 원화는 다 냈는데 달러가 남은 기업이
   «완납»으로 빠진다. 통화별 잔액을 다 본다(«완납 처리»한 기업은 0으로 닫혀 있다). */
function outstandingOf(x){
  return Object.entries(settleByCurrency(x.id))
    .filter(([, v]) => v.balance > 0)
    .map(([cur, v]) => `${cur} ${fmtCur(v.balance, cur)}`);
}

function boothSheetHtml(x, rows, evLabel){
  const n = exhNames(x);
  const company = n.en || n.ko;
  const dues = outstandingOf(x);
  const owing = dues.length > 0;
  const totals = new Map();
  rows.filter(r => r.charge === 'billed')
    .forEach(r => totals.set(r.cur, (totals.get(r.cur) || 0) + r.amount));

  const body = rows.map((r, idx) => {
    const money = r.charge === 'billed'
      ? `<td class="r">${r.cur} ${fmtCur(r.unit, r.cur)}</td><td class="r">${r.cur} ${fmtCur(r.amount, r.cur)}</td>`
      : `<td class="r muted" colspan="2">${r.charge === 'included' ? 'Included in booth package' : 'Complimentary'}</td>`;
    return `<tr><td class="c">${idx + 1}</td><td class="c">${escHtml(r.code)}</td>
      <td>${escHtml(r.name)}</td><td class="muted">${escHtml(r.spec)}</td>
      <td class="c">${r.qty}</td>${money}<td class="c chk">&#9744;</td></tr>`;
  }).join('');

  const totalRows = [...totals].map(([cur, v]) =>
    `<tr class="tot"><td colspan="6" class="r">Total (${cur})</td>
      <td class="r">${cur} ${fmtCur(v, cur)}${owing ? '<span class="star">*</span>' : ''}</td><td></td></tr>`).join('');

  return `<section class="sheet">
    <header>
      <div class="ev">${escHtml(evLabel)}</div>
      <h1>Rental Equipment List</h1>
    </header>
    <table class="info">
      <tr><th>Booth No.</th><td class="booth">${escHtml(x.booth_no || '-')}</td></tr>
      <tr><th>Company</th><td>${escHtml(company)}</td></tr>
    </table>
    <table class="items">
      <thead><tr><th style="width:6%">No.</th><th style="width:10%">Code</th><th>Item</th>
        <th style="width:17%">Specification</th><th style="width:6%">Qty</th>
        <th style="width:14%">Unit Price</th><th style="width:15%">Amount</th><th style="width:6%">Check</th></tr></thead>
      <tbody>${body}${totalRows}</tbody>
    </table>
    ${owing ? `<p class="note due">* Outstanding balance: <b>${escHtml(dues.join(' + '))}</b> — please visit the Organizer Office.</p>` : ''}
    <p class="note">Please check that all items above are in your booth. For missing or damaged items, contact the Organizer Office.</p>
  </section>`;
}

const SHEET_CSS = `
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 10.5pt; }
  .sheet { page-break-after: always; break-after: page; }
  .sheet:last-child { page-break-after: auto; break-after: auto; }
  header { border-bottom: 2px solid #1F3864; padding-bottom: 6px; margin-bottom: 12px; }
  .ev { font-size: 10pt; color: #555; }
  h1 { margin: 2px 0 0; font-size: 18pt; color: #1F3864; }
  table { width: 100%; border-collapse: collapse; }
  .info { margin-bottom: 14px; }
  .info th { width: 22%; text-align: left; background: #F2F2F2; padding: 7px 10px; border: 1px solid #ccc; }
  .info td { padding: 7px 10px; border: 1px solid #ccc; font-size: 12pt; font-weight: bold; }
  .info .booth { font-size: 16pt; }
  .items th { background: #305496; color: #fff; padding: 6px 5px; font-size: 9.5pt; border: 1px solid #305496; }
  .items td { padding: 6px 5px; border: 1px solid #ccc; vertical-align: middle; }
  .items tr { page-break-inside: avoid; }
  .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
  .muted { color: #666; font-size: 9.5pt; }
  .chk { font-size: 13pt; }
  .tot td { font-weight: bold; background: #F2F2F2; }
  .star { color: #C00000; font-size: 13pt; margin-left: 3px; }
  .note { font-size: 9pt; color: #444; margin: 8px 0 0; }
  .note.due { font-size: 10.5pt; color: #C00000; }
  @media screen { body { background: #888; } .sheet { background: #fff; width: 210mm; min-height: 297mm;
    margin: 12px auto; padding: 14mm; } }
`;

/* 부스 비치용 비품 목록 인쇄 — 비품 신청이 있는 기업만, 부스 번호순.
   exhId를 주면 그 기업 한 장만(기업 드로어에서 부른다) */
export function printBoothEquipSheets(exhId){
  const one = exhId ? getExhibitorById(exhId) : null;
  if(exhId && !one) return showSaveErrorToast('기업을 찾지 못했어요');
  const evKey = one ? one.event_id : exhEvent;
  if(!evKey) return showSaveErrorToast('행사를 먼저 고르세요');
  const ev = EVENT_LIST.find(e => e.key === evKey);
  const evLabel = (ev && ev.key) || evKey;

  const list = (one ? [one] : activeExhibitors(evKey))
    .map(x => ({ x, rows: boothSheetRows(x) }))
    .filter(s => s.rows.length)
    .sort(boothOrder);
  if(!list.length) return showSaveErrorToast(one
    ? '이 기업은 출력할 비품·X배너 신청이 없어요'
    : '비품 신청이 들어온 기업이 없어 출력할 게 없어요');

  /* 누른 순간 연다 — await 뒤에 열면 팝업 차단에 걸린다 */
  const w = window.open('', '_blank');
  if(!w) return showSaveErrorToast('팝업이 막혀 있어요 — 이 사이트의 팝업을 허용해 주세요');
  w.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <title>${escHtml(evLabel)} - Rental Equipment List</title><style>${SHEET_CSS}</style></head>
    <body>${list.map(s => boothSheetHtml(s.x, s.rows, evLabel)).join('')}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);

  const owing = list.filter(s => outstandingOf(s.x).length).length;
  trackAction('add', '부스 비치용 비품 목록 출력', evLabel,
    (one ? exhNames(one).ko : `${list.length}개사`) + (owing ? ` · 미납 ${owing}곳(*)` : ''));
}

window.printBoothEquipSheets = printBoothEquipSheets;
