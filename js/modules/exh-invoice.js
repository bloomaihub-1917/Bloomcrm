/* ══════════════════════════════════════════════════════════════
   exh-invoice.js — 참가기업 인보이스 내보내기

   정산 탭에서 인보이스를 한 줄 만들면 금액과 발송일·입금 기한은 CRM에 남는다.
   그런데 기업에 실제로 보내는 것은 양식에 맞춰 찍은 엑셀 한 장이고, 그 한 장은
   그동안 사람이 만들었다 — 양식 파일을 복사해 열고, 기업명·부스번호·인보이스
   번호를 적고, 품목을 한 줄씩 옮겨 적고, 단가를 다시 두드렸다. 59개사면 59번이다.

   옮겨 적는 동안 숫자는 갈라진다. CRM에서 항목 하나를 고쳐도 이미 만든 엑셀은
   따라오지 않고, 어느 쪽이 맞는지는 두 개를 나란히 놓고 대조해야만 알 수 있다.

   그래서 정산의 금액 항목에서 그대로 찍어낸다. 양식은 쓰던 것을 그대로 쓴다 —
   Data/인보이스_양식.xlsx를 읽어서 빈 칸만 채운다. 로고·직인·계좌 안내·인쇄
   설정은 손대지 않는다. 처음부터 그려내면 그 한 장이 조용히 다른 문서가 된다.
   (양식 파일 자체는 저장소에 없다 — 직인과 계좌번호가 박혀 있고 이 저장소는
   공개다. 아래 loadTemplate 참고.)

   ── 국문·영문 두 장 ──
   양식에는 국문·영문 시트가 함께 있다. 둘 다 같은 내용으로 채운다 — 국문 시트는
   국문 상호와 품목명을, 영문 시트는 영문 상호와 카탈로그 영문 품명을 쓴다.
   보낼 때 필요한 쪽을 골라 쓰던 방식 그대로다.

   ── 통화 ──
   한 기업 안에서 부스는 달러, 비품은 원화로 갈리는 일이 실제로 있다. 인보이스
   한 장에 두 통화를 담을 수는 없으므로 그 인보이스의 통화와 같은 항목만 싣고,
   빠진 항목이 있으면 알린다(실제로 원화·달러를 따로 발행해 왔다).

   ── 왜 행을 넣거나 빼지 않나 ──
   남는 줄은 지우지 않고 숨긴다 — ExcelJS의 행 삭제는 병합·그림·수식을 따라
   옮기지 못해서 양식 아래쪽(TOTAL·계좌 안내·직인)이 통째로 어긋난다. 숨긴 줄은
   화면에도 인쇄에도 나오지 않으니 3줄짜리 인보이스는 손으로 만든 것과 같은
   모습이 된다.

   항목 칸이 몇 줄인지는 코드에 박지 않고 양식에서 읽는다(B열의 TOTAL을 찾는다).
   받은 원본 양식은 국문 9줄·영문 11줄이고, scripts/build-invoice-template.js로
   24줄까지 늘려 쓸 수도 있다 — 어느 쪽이든 그대로 채운다.

   ── 금액 칸은 값이 아니라 수식으로 ──
   금액을 값으로 박아 넣으면 받은 사람이 수량 한 칸을 고쳤을 때 합계가 따라오지
   않는다. 양식이 쓰던 대로 `=단가×수량`을 남기고 TOTAL은 SUM으로 둔다. 다만
   CRM의 금액이 수량×단가와 맞지 않는 줄(금액만 적어 둔 항목 등)은 청구액이
   기준이므로 금액을 그대로 적는다 — 없는 단가를 만들어 넣지 않는다.
═══════════════════════════════════════════════════════════════ */

import {
  getExhibitorById, invoicesFor, liveItemsFor, catalogItem, findCatalogByName,
  EXH_INVOICES, EVENT_LIST, exhEvent,
} from '../state.js';
import { exhNames } from './exh-tab.js';
import { REISSUE_LABEL, currencyOf, diffItems, fmtMoney, isBillable, issueAmounts, lineBillQty, ourBillableItems, reissueKind, reissuePlan } from '../features/exhibition/exh-calc.js';
import { isDiscountLine } from '../features/exhibition/exh-discount.js';
import { PRICE_ORIGIN, tierOf } from '../features/exhibition/exh-booth-price.js';
import { createInvoiceRow, setInvField, voidReplaced } from '../features/exhibition/exh-dr-actions.js';
import { exhDrUi } from '../features/exhibition/exh-drawer-ui.js';
import {
  supported, pickFolder, delHandle, readyFolder, folderLabel, subFolder, writeFile, getHandle,
} from './local-folder.js';
import { showSaveErrorToast } from '../api.js';
import { trackAction } from '../core/audit-log.js';

const EXCELJS_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
const TEMPLATE_URL = 'Data/인보이스_양식.xlsx';

/* 항목 칸은 9행에서 시작한다(머리글이 8행). 어디서 끝나는지는 양식마다 달라서
   코드에 박지 않고 읽는다 — 아래 sheetBounds 참고. */
const FIRST_ROW = 9;

/* 두 시트의 차이는 단위·기한 문구·언어뿐이다. 품명 칸(C:E)과 TOTAL 위치,
   계좌 안내는 두 장이 같다. */
const SHEETS = [
  { name: '국문', lang: 'ko', unit: '개',  duePrefix: '납입기한: ', discount: '특별할인' },
  { name: '영문', lang: 'en', unit: 'EA', duePrefix: 'Due Date: ', discount: 'Special Discount' },
];

/* 부스 줄 비고 — 조기·사전 구간 단가로 받는 부스에만 적는다(오너 지시 2026-12-08: 문구만, 할인율은 적지 않음).
   일반 구간은 비워 둔다. */
const TIER_NOTE = {
  early: { ko: '조기등록 할인', en: 'Early Registration Discount' },
  pre:   { ko: '사전등록 할인', en: 'Pre-Registration Discount' },
};
/* 구간은 부스 단가 자동 줄이거나 기업에 구간을 직접 정해 둔 경우만 믿는다 —
   손으로 넣은 부스 줄(협찬·특가 등)은 단가가 구간표와 무관할 수 있다. */
function tierNote(i, x){
  if(!x || i.category !== 'booth') return null;
  if(i.origin !== PRICE_ORIGIN && !x.price_tier) return null;
  return TIER_NOTE[tierOf(x).tier] || null;
}

/* 품명을 어느 칸에 적나 — 양식마다 다르다.

   국문 시트는 상세 칸이 C:E 한 칸이다. 영문 시트는 받은 원본에서 코드(C)와
   품명(D:E)이 갈려 있고, 24줄로 늘린 양식은 실제 발행해 온 인보이스를 따라
   C:E 한 칸으로 합쳐 두었다. 한 칸짜리 양식에 «코드 칸»을 가정하고 적으면
   품명이 7자 남짓한 칸에 들어가 잘린다(실제로 잘려 나갔다).

   그래서 9행의 병합을 보고 정한다: 품명 칸이 E까지 뻗어 있으면 거기에 다 적고,
   아니면 코드는 C에 품명은 D에 적는다. */
const COL_E = 5;
function nameLayout(ws){
  const m = Object.values(ws._merges).map(x => x.model)
    .find(d => d.top <= FIRST_ROW && d.bottom >= FIRST_ROW && d.left === 3);  // C열에서 시작하는 병합
  return (m && m.right >= COL_E) ? { name: 'C', code: null } : { name: 'D', code: 'C' };
}

/* 품목 코드 — 카탈로그 코드, 없으면 품목명 앞에 붙어 있는 코드 */
const CODE_RE = /^([A-Z]{1,2}-\d{2,4})\s+/;
function itemCode(i){
  const c = catalogItem(i.catalog_id);
  if(c && c.code) return String(c.code);
  const m = CODE_RE.exec(String(i.name || '').trim());
  return m ? m[1] : '';
}

/* 구분 칸에 적히는 이름. 설정(code_lists)의 화면 라벨을 따르지 않는다 — 화면
   라벨을 바꿨다고 기업에 나가는 인보이스의 글자가 바뀌면 곤란하다. 영문은 받은
   양식에 박혀 있던 표기 그대로. */
const GROUPS = [
  { cat: 'booth',   ko: '부스 타입',     en: 'Booth Type' },
  { cat: 'equip',   ko: '비품 임대',     en: 'Office Furniture Rental' },
  { cat: 'graphic', ko: '사인물 프린팅', en: 'Graphic' },
  { cat: 'etc',     ko: '기타',          en: 'Others' },
];
const CATS = GROUPS.map(g => g.cat);

const num = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.-]/g, '')); return isNaN(n) ? 0 : n; };
const pad2 = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date(), p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/* 품명 — 국문 시트는 CRM에 적힌 그대로, 영문 시트는 카탈로그의 영문명을 쓴다.
   카탈로그 코드는 품명 앞에 붙여 준다("C-040 Folding Chair") — 지금 발행해 온
   인보이스가 그 꼴이고, 렌탈사와 대조할 때 코드로 찾는다.

   카탈로그 연결(catalog_id)이 없는 항목이 많다. 신청서에서 손으로 옮겨 적으면
   이름만 남는데, 그 이름이 국문이면 영문 인보이스에 «C-011 디자인 체어 (화이트)»가
   그대로 실려 나간다(실제로 그렇게 나갔다). 연결이 없으면 이름으로 카탈로그를
   한 번 더 찾는다 — 코드·국문명·영문명을 모두 훑으므로 대개 걸린다. */
function itemName(i, lang){
  const raw = String(i.name || '').trim();
  if(lang === 'ko') return raw;
  if(i.name_en) return i.name_en;   // 한 줄로 낸 것(DIFF_LINE·ISSUED_LINE) — 카탈로그 품목이 아니다
  const x = getExhibitorById(i.exhibitor_id);
  const c = catalogItem(i.catalog_id) || findCatalogByName(x && x.event_id, raw);
  if(!c || !c.name_en) return raw;
  const code = String(c.code || '').trim();
  return code ? `${code} ${c.name_en}` : c.name_en;
}

/* ══════════════════════════════════════════
   인보이스 번호 — EX-{부스번호}-{발행 순번}

   예전엔 번호를 저장하지 않고 그 기업 인보이스 목록에서 몇 번째인지(무효 포함)로
   매번 셌다. 그러면 앞 줄 하나를 지우는 순간 뒤 인보이스들의 번호가 한 칸씩
   당겨져, 이미 기업에 나간 문서와 다시 뽑은 문서의 번호가 갈렸다.

   번호 칸(no)은 테이블에 없다. 발행할 때 한 번 정해 제목 앞에 적어 둔다
   («EX-01-02 부스 타입+비품 임대») — 옛 데이터에도 제목이 번호 그 자체인 줄
   (EX-39-2-01)이 있어 같은 자리를 읽으면 그 줄도 제 번호를 찾는다. 비고(note)는
   사람이 남긴 맥락이라 쓰지 않는다.
══════════════════════════════════════════ */
const NO_RE = /^(EX-\S*?-(\d+))(?=\s|$)/;
const noMatch = (inv) => String((inv && inv.title) || '').trim().match(NO_RE);
export const storedInvoiceNo = (inv) => { const m = noMatch(inv); return m ? m[1] : ''; };

/* 부스가 한 칸이면 두 자리로 맞추고(EX-01-01), 두 칸을 쓰면 그대로(EX-42-43-04) */
function boothCode(x){
  const booth = String(x.booth_no ?? '').trim();
  return /^\d+$/.test(booth) ? pad2(booth) : booth;
}

/* 새로 낼 번호 — 이 기업에 이미 있는 줄 수와 적힌 번호 중 큰 것 다음. 지운 줄의
   번호를 다시 쓰지 않고, 번호 없는 옛 줄이 위치로 받는 번호와도 겹치지 않는다. */
export function nextInvoiceNo(x){
  const invs = invoicesFor(x.id);
  const used = invs.map(i => { const m = noMatch(i); return m ? Number(m[2]) : 0; });
  const seq = Math.max(invs.length, ...used) + 1;
  return `EX-${boothCode(x) || '00'}-${pad2(seq)}`;
}

/* ══════════════════════════════════════════
   인보이스 한 장의 내용 — 엑셀을 모르는 순수 계산
══════════════════════════════════════════ */
/* 차액을 품목으로 나눠 적을 수 없을 때 쓰는 한 줄 */
export const DIFF_LINE = { name: '추가 청구 (신청 변경분)', name_en: 'Additional Charge (Application Changes)', category: 'etc' };

/* 품목을 되짚을 수 없는 장을 다시 뽑을 때 쓰는 한 줄(invoiceLines) */
export const ISSUED_LINE = { name: '부스·비품 (발행 당시 신청 내역)', name_en: 'Booth & Equipment (As Applied at Issue)', category: 'etc' };

/* 이 장에 담을 줄. 품목 합은 늘 이 장의 금액과 같아야 한다 —
   «차액 재발행» 장은 차액만 담는다(전체를 담으면 이미 청구한 것을 또 청구한다). 거꾸로 차액 장을 낸 뒤 그 앞 장을
   다시 뽑을 때는 차액 장으로 나간 품목을 뺀다. 그래도 합이 안 맞으면(수량·단가를 고친 줄) 품목을 지어내지 않고
   그 장 금액 한 줄로 낸다. 뒤에 차액 장이 없는 장은 지금 신청 내역 그대로다. */
function invoiceLines(inv, exhId, cur){
  const one = (line) => ({ ...line, exhibitor_id: exhId, amount: inv.amount, currency: cur });
  if(reissueKind(inv) === 'diff'){
    const picked = diffItems(exhId, cur, num(inv.amount), inv.id);
    return picked.length ? picked : [one(DIFF_LINE)];
  }
  const all = ourBillableItems(exhId), invs = invoicesFor(exhId), at = invs.findIndex(i => i.id === inv.id);
  /* 무효로 돌린 차액 장도 본다 — 전체로 다시 내 앞 장들이 함께 무효가 된 뒤에도 앞 장의 내용은 그때 그대로다 */
  const later = at < 0 ? [] : invs.slice(at + 1).filter(i => reissueKind(i) === 'diff' && (i.currency || 'KRW') === cur);
  if(!later.length || String(inv.amount ?? '').trim() === '') return all;
  const inCur = (i) => (i.currency || 'KRW') === cur;
  const fits = (list) => list.some(inCur) && Math.abs(list.filter(inCur).reduce((s, i) => s + num(i.amount), 0) - num(inv.amount)) < 0.005;
  if(fits(all)) return all;
  const out = new Set(later.flatMap(i => diffItems(exhId, cur, num(i.amount), i.id)).map(i => i.id));
  const rest = all.filter(i => !out.has(i.id));
  return fits(rest) ? rest : [one(ISSUED_LINE), ...all.filter(i => !inCur(i))];
}

export function invoiceDoc(inv){
  const x = inv && getExhibitorById(inv.exhibitor_id);
  if(!x) return null;
  const cur = inv.currency || currencyOf(x.id);
  /* 특별할인 줄은 품목이 아니다 — 양식의 «할인가» 칸(없으면 맨 아래 음수 한 줄)으로 간다 */
  const allLines = invoiceLines(inv, x.id, cur);
  const all = allLines.filter(i => !isDiscountLine(i));
  const mine = all.filter(i => (i.currency || 'KRW') === cur);
  const discount = Math.round(allLines.filter(isDiscountLine).filter(i => (i.currency || 'KRW') === cur)
    .reduce((s, i) => s - num(i.amount), 0) * 100) / 100;

  const rows = [];
  const groups = [];
  GROUPS.forEach(g => {
    const list = mine.filter(i => (CATS.includes(i.category) ? i.category : 'etc') === g.cat);
    if(!list.length) return;
    groups.push({ ...g, count: list.length });
    list.forEach(i => {
      const amount = num(i.amount), qty = num(i.qty), up = num(i.unit_price);
      /* 수량×단가가 청구액과 맞을 때만 수식으로 둔다 — 맞지 않으면 청구액이
         기준이다. 단가를 금액÷수량으로 꾸며 넣으면 나누어떨어지지 않는 줄에서
         합계가 청구액과 어긋난다. */
      const exact = qty > 0 && up > 0 && Math.round(qty * up) === Math.round(amount);
      /* 청구 수량 — 부스 4개 중 3개 값만 받는 줄(정산 ✎ «청구 수량»). 금액이 단가로 나누어떨어지면
         그 몫(청구 수량)을 수량으로 적는다 */
      const billQty = !exact && up > 0 && amount > 0 ? lineBillQty(i) : null;
      if(billQty){
        rows.push({ item: i, qty: billQty, up, amount, note: tierNote(i, x) });   // 인보이스는 청구하는 수만
        return;
      }
      rows.push({ item: i, qty: qty > 0 ? qty : null, up: exact ? up : null, amount, note: tierNote(i, x) });
    });
  });

  const { ko, en } = exhNames(x);
  const booth = String(x.booth_no ?? '').trim();
  /* 발행할 때 제목 앞에 적어 둔 번호가 있으면 그것이 이 인보이스의 번호다.
     없는 옛 줄만 목록 위치로 센다(예전 방식 — 앞 줄을 지우면 밀린다). */
  const seq = Math.max(invoicesFor(x.id).findIndex(i => i.id === inv.id) + 1, 1);

  return {
    exhId: x.id,
    no: storedInvoiceNo(inv) || `EX-${boothCode(x) || '00'}-${pad2(seq)}`,
    date: inv.sent_at || today(),
    due: inv.due_date || '',
    booth,
    to: { ko: ko || en, en: en || ko },
    cur, groups, rows,
    /* 할인가가 있으면 특별할인 양식으로 낸다 — 소계(정가) · 할인가 · 총계 */
    discount, kind: discount > 0 ? 'special' : 'basic',
    subtotal: rows.reduce((s, r) => s + r.amount, 0),
    /* 알려야 할 것들 — 숫자가 조용히 갈라지는 자리다 */
    itemSum: rows.reduce((s, r) => s + r.amount, 0) - discount,
    invAmount: String(inv.amount ?? '').trim() === '' ? null : num(inv.amount),
    otherCur: all.length - mine.length,
  };
}

/* ══════════════════════════════════════════
   양식 채우기 — 워크북과 문서만 받는다(브라우저 API 없음)
══════════════════════════════════════════ */

/* 항목 칸이 어디서 끝나는지 — 양식에게 묻는다.

   전에는 24줄이라고 코드에 박아 두었다. 그런데 앱을 GitHub Pages에 올리면
   Data/ 폴더가 없어서(공개 저장소라 양식을 넣지 않는다) 파일 고르기 창이 뜨고,
   거기서 받은 원본 양식(국문 9줄·영문 11줄)을 고르는 일이 실제로 있었다.
   그러면 10~24번째 «항목 줄»이 TOTAL·납입 안내·계좌 안내·직인 자리를 그대로
   덮어썼다 — 아래가 통째로 사라진 인보이스가 기업 폴더에 저장됐고, 열어보기
   전에는 아무도 몰랐다.

   그래서 줄 수를 세지 않고 B열에서 TOTAL을 찾는다. 원본 양식이든 24줄로 늘린
   양식이든 그 자리가 항목 칸의 끝이다. 못 찾으면 인보이스 양식이 아니므로
   채우지 않는다 — 망가뜨리는 것보다 거절하는 편이 낫다. */
const SCAN_LIMIT = 200;
const cellText = (ws, a) => { const v = ws.getCell(a).value;
  return String(v == null ? '' : (v.richText ? v.richText.map(t => t.text).join('') : v)).replace(/\s+/g, ' ').trim(); };
/* 항목 칸 끝 — 기본 양식은 «TOTAL», 특별할인 국문 양식은 «소계»(그 아래 할인가 · 총계) */
const isTotalLabel = (t) => t.toUpperCase() === 'TOTAL' || t === '소계';
export function sheetBounds(ws){
  for(let y = FIRST_ROW + 1; y <= SCAN_LIMIT; y++){
    if(!isTotalLabel(cellText(ws, `B${y}`))) continue;
    /* 소계 아래 몇 줄 안에 «할인가»·«총계»가 있으면 특별할인 양식이다. 납입 안내는
       «납입일자 안내»·«Payment Due» 줄이고, 없으면(특별할인 국문) 총계 줄 오른쪽(L)이
       납입일 칸이다. 둘 다 없으면 예전처럼 TOTAL 두 줄 아래. */
    let discountRow = null, grandRow = null, labelDue = null;
    for(let k = y + 1; k <= y + 6; k++){
      const t = cellText(ws, `B${k}`);
      if(!discountRow && t.startsWith('할인가')) discountRow = k;
      else if(!grandRow && t.startsWith('총계')) grandRow = k;
      else if(!labelDue && (t.startsWith('납입') || /^payment due/i.test(t))) labelDue = k;
    }
    return { first: FIRST_ROW, last: y - 1, totalRow: y, capacity: y - FIRST_ROW,
      discountRow, grandRow, dueRow: labelDue || grandRow || y + 2 };
  }
  return null;
}

/* 항목 칸 안에 완전히 들어가는 병합을 푼다. 구분 칸을 그룹 단위로 다시 묶기
   전에 자리를 비워야 한다 — 병합이 남은 채로 아랫줄에 적으면 대표 칸이 덮여
   앞 그룹의 이름이 사라진다. */
function unmergeGroupCol(ws, b){
  Object.values(ws._merges)
    .map(m => ({ range: m.range, d: m.model }))
    .filter(x => x.d.left === 2 && x.d.top >= b.first && x.d.bottom <= b.last)
    .forEach(x => { try { ws.unMergeCells(x.range); } catch(e){} });
}

/* 양식이 맞는지 본다. 아니면 이유를 들고 거절한다 — 엉뚱한 파일을 채우면
   조용히 망가진 인보이스가 나온다. */
/* 국문·영문 말고 다른 시트(특별할인 양식의 «단가표» 같은 내부 자료)는 기업에 보내는 파일에서 뺀다 */
function dropExtraSheets(wb){
  const keep = new Set(SHEETS.map(sp => sp.name));
  wb.worksheets.filter(ws => !keep.has(ws.name)).map(ws => ws.id).forEach(id => wb.removeWorksheet(id));
}
/* 부스번호 칸 — 3행에 «Booth No.» 라벨이 있는 양식에만 L3에 적는다(EVK 국문 양식에는 부스번호 칸이 없다) */
const hasBoothSlot = (ws) => ['H3', 'I3', 'J3', 'K3'].some(a => /booth/i.test(cellText(ws, a)));

export function checkTemplate(wb){
  const bad = [];
  SHEETS.forEach(spec => {
    const ws = wb.getWorksheet(spec.name);
    if(!ws) { bad.push(`'${spec.name}' 시트가 없어요`); return; }
    if(!sheetBounds(ws)) bad.push(`'${spec.name}' 시트에서 TOTAL 줄을 찾지 못했어요`);
  });
  return bad;
}

export function fillInvoiceWorkbook(wb, doc){
  const bad = checkTemplate(wb);
  if(bad.length) throw new Error(`인보이스 양식이 아닌 것 같아요 — ${bad.join(' · ')}`);

  /* 통화 표기는 양식에서 읽어 온다. 국문 시트에는 원화 기호와 원화 표시형식이,
     영문 시트에는 달러 쪽이 이미 들어 있다 — 코드에 다시 적으면 두 곳이 갈린다. */
  const src = wb.getWorksheet(doc.cur === 'USD' ? '영문' : '국문');
  const sym = src.getCell(`I${FIRST_ROW}`).value;
  const fmt = src.getCell('C6').numFmt;
  /* 두 시트의 항목 칸 길이가 다를 수 있다(원본 양식은 국문 9줄·영문 11줄) —
     짧은 쪽이 이 양식으로 담을 수 있는 줄 수다. */
  /* 할인가 칸이 없는 시트(기본 양식·영문 시트)에서는 할인을 맨 아래 음수 한 줄로 싣는다 —
     그래야 그 시트의 TOTAL도 청구 금액(정가 − 할인가)과 같다. */
  const discount = Number(doc.discount) || 0;
  const linesFor = (b) => (discount && !b.discountRow)
    ? [...doc.rows, { discount: true, qty: null, up: null, amount: -discount }] : doc.rows;
  const bounds = SHEETS.map(sp => sheetBounds(wb.getWorksheet(sp.name)));
  const capacity = Math.min(...bounds.map(b => b.capacity));
  const used = Math.min(doc.rows.length, capacity);
  const over = Math.max(...bounds.map(b => linesFor(b).length - b.capacity), 0);
  dropExtraSheets(wb);

  SHEETS.forEach(spec => {
    const ws = wb.getWorksheet(spec.name);
    const b = sheetBounds(ws);
    const { last: LAST_ROW, totalRow, dueRow } = b;
    const lines = linesFor(b).slice(0, b.capacity);
    /* 품목이 넘쳐 할인 줄이 잘리면 합계가 틀린다 — 할인 줄은 마지막 칸에 남긴다 */
    if(discount && !b.discountRow && !lines.some(l => l.discount)) lines[lines.length - 1] = linesFor(b).at(-1);
    const nc = nameLayout(ws);
    unmergeGroupCol(ws, b);

    ws.getCell('C3').value = doc.no;
    ws.getCell('C4').value = doc.date;
    ws.getCell('C5').value = doc.to[spec.lang];
    if(hasBoothSlot(ws)) ws.getCell('L3').value = doc.booth;

    for(let y = FIRST_ROW; y <= LAST_ROW; y++){
      const r = lines[y - FIRST_ROW];
      if(r && r.discount){                 // 할인 줄 — 품명만 적고 금액은 음수 값으로
        ws.getCell(`B${y}`).value = null;
        ws.getCell(`${nc.name}${y}`).value = spec.discount;
        if(nc.code) ws.getCell(`${nc.code}${y}`).value = null;
        ws.getCell(`F${y}`).value = null;
        ws.getCell(`H${y}`).value = null;
        ws.getCell(`G${y}`).value = null;
        ws.getCell(`I${y}`).value = sym;
        ws.getCell(`J${y}`).value = r.amount;
        ws.getCell(`L${y}`).value = null;
        ws.getRow(y).hidden = false;
        continue;
      }
      ws.getCell(`B${y}`).value = null;
      /* 코드 칸이 따로 있는 양식이면 코드는 코드 칸에, 품명에서는 뗀다 */
      const nm = r ? itemName(r.item, spec.lang) : null;
      const code = r && nc.code ? itemCode(r.item) : '';
      ws.getCell(`${nc.name}${y}`).value = code ? nm.replace(CODE_RE, '') : nm;
      if(nc.code) ws.getCell(`${nc.code}${y}`).value = code || null;
      ws.getCell(`F${y}`).value = r ? r.qty : null;
      ws.getCell(`H${y}`).value = r ? r.up : null;
      /* 단위와 통화 기호는 빈 줄에도 남긴다 — 양식이 원래 깔아 두는 값이고,
         줄을 늘려 쓸 때 그대로 쓰인다. */
      ws.getCell(`G${y}`).value = spec.unit;
      ws.getCell(`I${y}`).value = sym;
      ws.getCell(`J${y}`).value = r && r.up == null ? r.amount : { formula: `H${y}*F${y}` };
      /* 비고 — 조기·사전 구간 부스에만. 양식에 남아 있던 예시 문구도 같이 지운다 */
      ws.getCell(`L${y}`).value = r && r.note ? r.note[spec.lang] : null;
      ws.getRow(y).hidden = !r;
    }

    /* 그룹 이름은 그 그룹의 첫 줄에 적고, 두 줄 이상이면 병합해 한 칸으로 본다.

       정렬은 9행에서 가져온다. 양식의 구분 칸은 원래 그룹 단위로 병합돼 있어서
       둘째 줄부터는 서식이 비어 있다(병합에 먹힌 칸이다). 그 자리에 그대로 적으면
       «Office Furniture Rental»이 줄바꿈 없이 한 줄로 잘린다. */
    const bStyle = ws.getCell(`B${FIRST_ROW}`).alignment;
    const bFont = ws.getCell(`B${FIRST_ROW}`).font;   // 병합에 먹힌 칸은 글꼴도 비어 있어 크게 찍힌다
    let y = FIRST_ROW;
    doc.groups.forEach(g => {
      if(y > LAST_ROW) return;
      ws.getCell(`B${y}`).value = g[spec.lang];
      if(bStyle) ws.getCell(`B${y}`).alignment = bStyle;
      if(bFont) ws.getCell(`B${y}`).font = bFont;
      const bottom = Math.min(y + g.count - 1, LAST_ROW);
      if(bottom > y) { try { ws.mergeCells(`B${y}:B${bottom}`); } catch(e){} }
      y += g.count;
    });

    ws.getCell(`I${totalRow}`).value = sym;
    ws.getCell(`I${dueRow}`).value = sym;
    ws.getCell(`L${dueRow}`).value = doc.due ? spec.duePrefix + doc.due : null;
    /* 특별할인 양식 — 소계 = 정가 합계(수식 그대로), 할인가 칸에 금액, 총계 = 소계 − 할인가(양식 수식) */
    if(b.discountRow){
      ws.getCell(`I${b.discountRow}`).value = sym;
      ws.getCell(`J${b.discountRow}`).value = discount;
      ws.getCell(`L${b.discountRow}`).value = discount ? spec.discount : null;
      if(b.grandRow) ws.getCell(`I${b.grandRow}`).value = sym;
    }
    ws.getCell('C6').numFmt = fmt;
  });
  return { used, capacity, over };
}

/* ══════════════════════════════════════════
   내보내기
══════════════════════════════════════════ */

/* ExcelJS는 누를 때 한 번만 받아 온다(exh-export.js와 같은 방식) */
let excelJs = null;
function loadExcelJs(){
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

/* 양식 파일은 저장소에 넣지 않는다 — 이 저장소는 공개이고, 양식에는 직인
   이미지와 계좌번호가 박혀 있다. 그래서 다른 실데이터와 같이 Data/ 아래에 두고
   (Data/는 .gitignore에 있다) 실행할 때 읽어 온다.

   그 자리에 없으면 한 번만 파일을 고르게 한다. 없다고 기능이 통째로 막히면
   "왜 안 되나"를 찾는 데 시간이 더 든다. 고른 파일은 이 세션 동안 다시 쓴다 —
   59장을 뽑는 동안 같은 파일을 59번 받아올 이유가 없다(ExcelJS는 읽을 때
   버퍼를 소비하지 않는다). */
let templateBuf = null;
async function loadTemplate(){
  if(templateBuf) return templateBuf;
  try {
    const res = await fetch(TEMPLATE_URL, { cache: 'no-cache' });
    if(res.ok){ templateBuf = await res.arrayBuffer(); return templateBuf; }
  } catch(e){ /* 파일이 없거나 서버가 막았을 때 — 아래에서 직접 고르게 한다 */ }
  templateBuf = await pickTemplate();
  return templateBuf;
}

function pickTemplate(){
  return new Promise((resolve, reject) => {
    const el = document.createElement('input');
    el.type = 'file';
    el.accept = '.xlsx';
    el.style.display = 'none';
    /* 취소를 눌렀는지는 change가 오지 않는 것으로만 알 수 있다 — 창이 다시
       뜨면(focus) 파일이 없는지 확인해 거절한다. */
    el.onchange = () => {
      const f = el.files && el.files[0];
      el.remove();
      if(!f) return reject(new Error('양식 파일을 고르지 않았어요'));
      f.arrayBuffer().then(resolve, reject);
    };
    window.addEventListener('focus', () => setTimeout(() => {
      if(document.body.contains(el) && !(el.files && el.files.length)){
        el.remove();
        reject(new Error(`양식 파일이 없어요 — ${TEMPLATE_URL}에 두거나 파일을 고르세요`));
      }
    }, 500), { once: true });
    document.body.appendChild(el);
    el.click();
  });
}

/* 보내기 전에 봐야 하는 어긋남 — 파일은 나가지만 조용히 두면 안 되는 값들.
   통화 경고는 '발행'에서는 빼 준다: 그쪽은 통화마다 한 장씩 이미 내고 있어서
   "빠졌어요"가 사실이 아니다. */
function invoiceWarnings(doc, fit, { allCurrencies = false } = {}){
  const w = [];
  if(fit && fit.tpl) w.push(`양식: ${fit.tpl}`);
  if(fit && fit.tplNote) w.push(fit.tplNote);
  if(fit && fit.over)
    w.push(`항목이 ${doc.rows.length}건인데 이 양식은 ${fit.capacity}줄까지예요 — 뒤 ${fit.over}건이 빠졌습니다`);
  if(doc.otherCur && !allCurrencies)
    w.push(`${doc.cur}가 아닌 항목 ${doc.otherCur}건은 빠졌어요 — 통화가 다르면 따로 발행하세요`);
  if(doc.invAmount != null && Math.round(doc.invAmount) !== Math.round(doc.itemSum))
    w.push(`인보이스에 적은 금액(${doc.invAmount.toLocaleString('ko-KR')})과 항목 합계(${doc.itemSum.toLocaleString('ko-KR')})가 달라요 — 양식에는 항목 합계가 들어갑니다`);
  return w;
}

/* 파일 이름·폴더 이름 — 지금 손으로 쓰는 규칙을 따른다.
   폴더: "42-43. Parexel"  파일: "2026 KIC Exhibition Invoice_Parexel_EX-42-43-02.xlsx" */
const BAD_CHARS = /[\\/:*?"<>|]/g;
/* 인보이스의 행사는 «그 기업의 행사»다 — 지금 탭에서 고른 행사로 하면 다른 행사
   기업을 감사 로그에서 열어 발행했을 때 남의 행사 폴더·접두어로 저장됐다 */
const docEv = (doc) => getExhibitorById(doc && doc.exhId)?.event_id || exhEvent;
const evLabelOf = (key) => {
  const ev = EVENT_LIST.find(e => e.key === key);
  return (ev && (ev.short || ev.key)) || key || '';
};
function fileNames(doc){
  const name = (doc.to.en || doc.to.ko).replace(BAD_CHARS, ' ').trim();
  const ev = evLabelOf(docEv(doc));
  return {
    file: `${ev ? ev + ' ' : ''}Exhibition Invoice_${name}_${doc.no}.xlsx`,
    dir: (doc.booth ? `${doc.booth}. ${name}` : name).replace(BAD_CHARS, ' ').trim(),
    dirPrefix: doc.booth ? `${doc.booth}.` : '',
    company: name,
  };
}

/* ══════════════════════════════════════════
   행사별 양식 폴더 — 양식 원본은 OneDrive 행사 폴더에 둔다(오너 결정 2026-12-08)

   EVK 전시: OneDrive …/EVENT KOREA 2027/전시/인보이스 의
     «EVENT KOREA 2027_Invoice.xlsx»(기본) · «…_Invoice_특별할인 양식.xlsx»(특별할인)
   원본을 고치면 CRM은 다음 발행부터 그대로 읽는다 — 사본을 따로 두지 않는다.
   브라우저는 정해진 경로를 읽을 수 없어 행사마다 그 폴더를 한 번 골라 둔다(저장 폴더와 같은 방식).
   폴더를 안 고른 행사(옛 KIC 등)는 예전처럼 Data/인보이스_양식.xlsx를 쓴다.

   어느 파일인가: 이름에 «특별할인»이 있으면 특별할인, 없고 «invoice»가 있으면 기본.
   «before»가 든 백업 사본(…_before_1208.xlsx)과 엑셀 잠금 파일(~$…)은 건너뛴다.
══════════════════════════════════════════ */
const tplKey = (evKey) => `invoice-tpl:${evKey || ''}`;
const tplNames = {};
export const invoiceTemplateFolderName = (evKey) => tplNames[tplKey(evKey)] || null;

function templateKindOf(name){
  const n = String(name || '');
  if(!/\.xlsx$/i.test(n) || n.startsWith('~$') || /before/i.test(n)) return null;
  if(n.includes('특별할인')) return 'special';
  return /invoice|인보이스/i.test(n) ? 'basic' : null;
}

/* 고른 폴더에서 양식을 읽는다. 폴더를 안 골랐으면 null(예전 양식으로). 골랐는데 못 읽으면 이유를 들고 멈춘다 —
   조용히 옛 양식으로 넘어가면 다른 행사 양식으로 인보이스가 나간다. */
async function templateFromFolder(doc){
  const key = tplKey(docEv(doc));
  if(!(await getHandle(key))) return null;
  const dir = await readyFolder(key);
  if(!dir) throw new Error('양식 폴더 권한을 받지 못했어요 — 발행을 다시 누르고 권한을 허용해주세요');
  const found = {};
  for await (const [name, h] of dir.entries()){
    const k = h.kind === 'file' ? templateKindOf(name) : null;
    if(k && !found[k]) found[k] = { name, h };
  }
  const want = doc.kind === 'special' ? 'special' : 'basic';
  const pick = found[want] || (want === 'special' ? found.basic : null);
  if(!pick) throw new Error(`양식 폴더(${dir.name})에 ${want === 'special' ? '특별할인' : '기본'} 양식(.xlsx)이 없어요`);
  const file = await pick.h.getFile();
  return { buf: await file.arrayBuffer(), name: pick.name,
    note: pick === found[want] ? '' : '특별할인 양식이 없어 기본 양식에 할인을 한 줄로 넣었어요' };
}

async function refreshTemplateFolderName(evKey){
  tplNames[tplKey(evKey)] = await folderLabel(tplKey(evKey));
  return tplNames[tplKey(evKey)];
}

export async function pickInvoiceTemplateFolder(evKey){
  const ev = evKey || exhEvent;
  try {
    const h = await pickFolder(tplKey(ev));
    if(!h) return;
    await refreshTemplateFolderName(ev);
    const kinds = [];
    for await (const [name, fh] of h.entries()){ const k = fh.kind === 'file' ? templateKindOf(name) : null; if(k) kinds.push(k); }
    showSaveErrorToast(`양식 폴더를 '${h.name}'로 정했어요 — ${
      kinds.includes('basic') ? '기본' : '기본 양식 없음'} · ${kinds.includes('special') ? '특별할인' : '특별할인 양식 없음'}`);
  } catch(err){
    showSaveErrorToast('양식 폴더를 지정하지 못했어요: ' + (err && err.message ? err.message : err));
  }
  window.renderExhDr?.();
}

export async function forgetInvoiceTemplateFolder(evKey){
  const ev = evKey || exhEvent;
  await delHandle(tplKey(ev));
  await refreshTemplateFolderName(ev);
  showSaveErrorToast('양식 폴더를 해제했어요 — 이제 기본 보관 양식(Data/인보이스_양식.xlsx)을 씁니다');
  window.renderExhDr?.();
}

/* 채운 워크북을 파일 하나로 — 만드는 일과 어디에 두는 일을 갈라 둔다 */
async function buildInvoiceFile(doc){
  const ExcelJS = await loadExcelJs();
  const tpl = (await templateFromFolder(doc)) || { buf: await loadTemplate(), name: '', note: '' };
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(tpl.buf);
  const fit = fillInvoiceWorkbook(wb, doc);
  fit.tpl = tpl.name; fit.tplNote = tpl.note;
  const out = await wb.xlsx.writeBuffer();
  return { fit, blob: new Blob([out],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) };
}

function download(blob, filename){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ══════════════════════════════════════════
   저장 폴더 — 행사마다 하나
══════════════════════════════════════════ */

/* 행사 폴더 아래의 Invoice 폴더를 행사별로 기억한다. 행사가 바뀌면 경로도
   바뀌므로 한 폴더를 통째로 쓰지 않는다. */
const folderKey = (evKey) => `invoice:${evKey || ''}`;

/* 화면은 그리는 중에 기다릴 수 없어서(그리기는 동기) 폴더 이름을 미리 읽어 둔다.
   지정·해제한 뒤에 다시 읽고 화면을 다시 그린다. */
const folderNames = {};
export const invoiceFolderName = (evKey) => folderNames[folderKey(evKey)] || null;
export const folderSupported = supported;

async function refreshFolderName(evKey){
  folderNames[folderKey(evKey)] = await folderLabel(folderKey(evKey));
  return folderNames[folderKey(evKey)];
}
/* 앱이 뜨면 지금 보고 있는 행사의 폴더 이름을 한 번 읽어 둔다. 행사를 바꿀 때는
   전시 탭이 다시 그려지므로 그때 없으면 다음 그리기에서 채워진다. */
export async function initInvoiceFolder(evKey){
  await refreshFolderName(evKey);
  await refreshTemplateFolderName(evKey);
  window.renderExhDr?.();
}

export async function pickInvoiceFolder(evKey){
  const key = folderKey(evKey || exhEvent);
  try {
    const h = await pickFolder(key);
    if(!h) return;                                  // 취소
    await refreshFolderName(evKey || exhEvent);
    showSaveErrorToast(`저장 폴더를 '${h.name}'로 정했어요 — 이제 발행하면 이 폴더에 바로 저장됩니다`);
  } catch(err){
    showSaveErrorToast('폴더를 지정하지 못했어요: ' + (err && err.message ? err.message : err));
  }
  window.renderExhDr?.();
}

export async function forgetInvoiceFolder(evKey){
  const key = folderKey(evKey || exhEvent);
  await delHandle(key);
  await refreshFolderName(evKey || exhEvent);
  showSaveErrorToast('저장 폴더를 잊었어요 — 이제 다운로드로 받습니다');
  window.renderExhDr?.();
}

/* 폴더에 저장하고, 폴더가 없거나 권한을 못 받으면 다운로드로 되돌아간다.
   되돌아간 것을 조용히 두면 "폴더에 저장됐다"고 믿은 채 파일을 잃는다. */
async function putInvoiceFile(doc, blob){
  const nm = fileNames(doc);
  if(!supported()) { download(blob, nm.file); return { how: 'download', why: 'unsupported' }; }
  const dir = await readyFolder(folderKey(docEv(doc)));
  if(!dir) { download(blob, nm.file); return { how: 'download', why: 'no-folder' }; }
  try {
    const sub = await subFolder(dir, nm.dir, nm.dirPrefix);
    await writeFile(sub, nm.file, blob);
    return { how: 'folder', at: `${dir.name}/${sub.name}` };
  } catch(err){
    download(blob, nm.file);
    return { how: 'download', why: err && err.message ? err.message : String(err) };
  }
}

/* 저장 결과와 어긋남을 한 줄로 — 여러 장을 낼 때는 부르는 쪽이 모아서 한 번에
   띄운다(알림 칸이 하나뿐이라 연달아 띄우면 앞의 것이 지워진다). */
function reportSave(doc, res, fit, opts){
  const nm = fileNames(doc);
  const where = res.how === 'folder'
    ? `${res.at}에 저장`
    : res.why === 'no-folder'
      ? '저장 폴더가 없어 다운로드로 받았어요 — 폴더를 지정하면 바로 저장됩니다'
      : res.why === 'unsupported'
        ? '이 브라우저는 폴더 저장을 지원하지 않아 다운로드로 받았어요 (Chrome·Edge 데스크톱)'
        : `폴더에 쓰지 못해 다운로드로 받았어요 (${res.why})`;
  trackAction('add', '인보이스 양식', nm.company,
    `${doc.no} · ${doc.rows.length}건 · ${res.how === 'folder' ? res.at : '다운로드'}`);
  return [`${doc.no} ${where}`, ...invoiceWarnings(doc, fit, opts)].join(' · ');
}

/* 버튼을 잠근다 — 만드는 동안 두 번 눌리면 파일이 두 개 떨어진다.

   버튼만 잠그는 것으로는 모자란다: 발행은 인보이스 줄을 만들고, 그러면 화면이
   다시 그려져 잠가 둔 버튼이 새 버튼으로 갈린다. 두 번 눌리면 번호가 다른
   인보이스가 두 장 생기고, 그건 기업에 나간 뒤에야 보인다. 그래서 자물쇠를
   버튼이 아니라 여기에 둔다. */
const busy = new Set();
async function withButton(id, fn){
  if(busy.has(id)) return showSaveErrorToast('아직 만드는 중이에요 — 조금만 기다려주세요');
  busy.add(id);
  const btn = document.getElementById(id);
  const label = btn ? btn.innerHTML : '';
  if(btn){ btn.disabled = true; btn.textContent = '만드는 중…'; }
  try { return await fn(); }
  finally {
    busy.delete(id);
    const now = document.getElementById(id);   // 다시 그려져 갈렸을 수 있다
    if(now){ now.disabled = false; if(now === btn) now.innerHTML = label; }
  }
}

/* ══════════════════════════════════════════
   1) 이미 있는 인보이스 줄의 양식을 다시 뽑는다
══════════════════════════════════════════ */
export async function exportExhInvoice(invId){
  const inv = EXH_INVOICES.find(i => i.id === invId);
  if(!inv) return showSaveErrorToast('인보이스를 찾지 못했어요');
  const doc = invoiceDoc(inv);
  if(!doc) return showSaveErrorToast('참가기업을 찾지 못했어요');
  if(!doc.rows.length) return showSaveErrorToast(
    `정산에 ${doc.cur} 금액 항목이 없어요 — 항목을 먼저 넣으면 인보이스 양식에 담깁니다`);

  await withButton(`inv-xls-${invId}`, async () => {
    try {
      const { fit, blob } = await buildInvoiceFile(doc);
      showSaveErrorToast(reportSave(doc, await putInvoiceFile(doc, blob), fit));
    } catch(err){
      console.error('[exh-invoice] 내보내기 실패', err);
      showSaveErrorToast('내보내기 실패: ' + (err && err.message ? err.message : err));
    }
  });
}

/* ══════════════════════════════════════════
   2) 신청 내역만 있는 기업에서 한 번에 발행한다

   지금까지는 정산 탭에서 인보이스 줄을 만들고(금액을 손으로 넣고), 그 줄에서
   양식을 뽑고, 떨어진 파일을 폴더로 옮기는 세 걸음이었다. 신청 내역이 다 적혀
   있으면 그 세 걸음의 답은 이미 정해져 있다 — 한 번에 한다.

   통화가 섞인 기업은 통화마다 한 장이다. 어느 쪽을 낼지 사람이 고르는 게 아니라
   둘 다 내야 하는 것이라, 통화별로 인보이스 줄과 파일을 각각 만든다.
══════════════════════════════════════════ */
/* mode — 이미 낸 인보이스가 있을 때만: 'diff'(차액만, 옛 장 그대로) | 'full'(전체, 옛 장은 무효). 사람이 고르지 않으면 내지 않는다 */
export async function issueExhInvoice(exhId, mode = ''){
  const x = getExhibitorById(exhId);
  if(!x) return showSaveErrorToast('참가기업을 찾지 못했어요');

  const billable = ourBillableItems(exhId);
  if(!billable.length) return showSaveErrorToast(
    '우리가 청구할 금액 항목이 없어요 — 신청 내역을 금액 항목으로 옮겼는지, 엑스렌탈 회차 몫만 있는지 확인해주세요');

  const plan = reissuePlan(exhId);
  if(plan && !REISSUE_LABEL[mode]) return showSaveErrorToast('이미 낸 인보이스가 있어요 — «차액만»과 «전체» 중에서 먼저 골라주세요');
  if(plan && mode === 'diff' && plan.why) return showSaveErrorToast(plan.why);
  const diff = plan && mode === 'diff', full = plan && mode === 'full';
  const amounts = diff ? plan.more.map(r => ({ cur: r.cur, sum: r.diff })) : issueAmounts(exhId);   // 화면 미리보기와 같은 값
  if(plan && !confirm(`${exhNames(x).ko} — 인보이스를 «${diff ? '차액만' : '전체'}» 다시 낼까요?\n\n`
    + `새 인보이스: ${amounts.map(a => fmtMoney(a.sum, a.cur)).join(' + ')}\n`
    + (diff ? `이미 낸 ${plan.live.length}장은 그대로 둡니다.` : `이미 낸 ${plan.live.length}장은 무효로 바뀝니다(지우지 않아요).`))) return;

  await withButton(`inv-issue-${exhId}`, async () => {
    const msgs = [];
    let made = 0, lastNo = '';
    for(const { cur, sum } of amounts){
      try {
        /* 제목은 무엇이 담겼는지 — 정산 탭 목록에서 이 줄이 무슨 청구인지 알아야 한다 */
        const cats = GROUPS.filter(g => billable.some(i => !isDiscountLine(i) &&
          (i.currency || 'KRW') === cur && (CATS.includes(i.category) ? i.category : 'etc') === g.cat));
        // 번호는 여기서 한 번 정해 제목 앞에 남긴다 — 다시 뽑아도, 앞 줄을 지워도 그대로다
        const no = nextInvoiceNo(x), what = cats.map(g => g.ko).join('+') || '인보이스';
        const row = {
          title: `${no} ${diff ? REISSUE_LABEL.diff : full ? `${REISSUE_LABEL.full} · ${what}` : what}`,
          amount: String(sum),
          currency: cur,
        };
        /* 파일부터 만든다 — 양식을 못 읽어 멈추면 줄만 남아 «발행함»처럼 보였다 */
        const doc = invoiceDoc({ ...row, id: '', exhibitor_id: exhId, sent_at: '', due_date: '' });
        const { fit, blob } = await buildInvoiceFile(doc);
        const inv = await createInvoiceRow(exhId, row);
        // 저장 실패 — createInvoiceRow가 이미 알렸다. 다른 통화 인보이스는 계속 발행한다
        if(!inv){ msgs.push(`${cur} 인보이스를 저장하지 못했어요.`); continue; }
        made++; lastNo = no;
        /* 새 장이 저장된 뒤에만 옛 장을 무효로 — 순서를 바꾸면 실패했을 때 살아 있는 인보이스가 하나도 없다 */
        if(full && !await voidReplaced(plan.live.filter(v => (v.currency || 'KRW') === cur), no))
          msgs.push('옛 인보이스를 무효로 두지 못했어요 — 정산 탭에서 확인하세요');
        const res = await putInvoiceFile(doc, blob);
        /* 발송일은 파일이 실제로 폴더에 저장되거나 내려받아진 뒤에 찍는다 */
        await setInvField(inv.id, 'sent_at', doc.date);
        msgs.push(reportSave(doc, res, fit, { allCurrencies: true }));
      } catch(err){
        console.error('[exh-invoice] 발행 실패', err);
        msgs.push(`${cur} 발행 실패: ` + (err && err.message ? err.message : err));
      }
    }
    /* 통화가 바뀌어 새 장이 없는 통화의 옛 장 — 새 장이 모두 만들어졌을 때만 함께 내린다 */
    if(full && made === amounts.length) await voidReplaced(plan.live.filter(v => v.status !== 'void'), lastNo);
    if(plan && made === amounts.length){ exhDrUi.reissue = null; window.renderExhDr?.(); }
    if(msgs.length) showSaveErrorToast(
      (amounts.length > 1 ? `통화가 갈려 ${amounts.length}장으로 발행했어요 · ` : '') + msgs.join(' / '));
  });
}

window.exportExhInvoice = exportExhInvoice;
window.issueExhInvoice = issueExhInvoice;
window.pickInvoiceFolder = pickInvoiceFolder;
window.pickInvoiceTemplateFolder = pickInvoiceTemplateFolder;
window.forgetInvoiceTemplateFolder = forgetInvoiceTemplateFolder;
window.invoiceTemplateFolderName = invoiceTemplateFolderName;
window.forgetInvoiceFolder = forgetInvoiceFolder;
/* 화면(exh-drawer)이 그리는 중에 읽는다 — 그쪽이 이 파일을 import하면 순환
   참조가 되므로 window 경유로만 준다. */
window.invoiceFolderName = invoiceFolderName;
window.folderSupported = folderSupported;
window.initInvoiceFolder = initInvoiceFolder;

/* 이미 고른 행사가 있는 채로 새로고침한 경우 — 폴더 이름을 한 번 읽어 둔다.
   권한은 묻지 않는다(사람이 누르지 않았는데 권한 창이 뜨면 안 된다). */
if(exhEvent) initInvoiceFolder(exhEvent);
