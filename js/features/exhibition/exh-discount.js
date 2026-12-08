/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-discount.js — 특별할인가 (정산 탭)

   몇몇 기업은 부스 값을 정가대로 받지 않고 «얼마를 깎아 준다»로 합의한다
   (예: 2부스 특별할인). 할인율은 기업마다 제각각이라 받지 않고, 깎아 주는
   금액(«할인가») 하나만 적는다. 금액은 받을 돈과 같은 기준 — 원화는 VAT 포함, USD는 VAT 없음.

   ── 왜 금액 항목 한 줄로 두나 ──
   청구액·잔액·재발행 알림·인보이스 발행 금액은 모두 «금액 항목 합계»를 본다.
   할인을 따로 된 칸에 두면 그 계산들을 하나하나 고쳐야 하고, 하나라도 빠지면
   화면마다 받을 돈이 달라진다. 그래서 할인은 음수 금액 줄 한 줄이다 —
   분류 «기타», origin='special_discount'. 합계가 저절로 «정가 − 할인가»가 된다.
   («부스» 분류에 두지 않는다: 부스 분류의 직접 넣은 줄은 부스 단가 자동 줄을
   걷어내는 신호다 — exh-booth-price.js isManualBooth.)

   인보이스는 이 줄을 품목으로 싣지 않고 특별할인 양식의 «할인가» 칸에 적는다
   (exh-invoice.js). 할인가가 있는 기업은 특별할인 양식으로 나간다.
═══════════════════════════════════════════════════════════════ */

import { EXH_ITEMS, getExhibitorById, liveItemsFor, nextItemSort } from '../../state.js';
import { escAttr, escapeHtml } from '../../utils.js';
import { saveExhItem, deleteExhItem } from '../../api/exh-save.js';
import { trackAction } from '../../core/audit-log.js';
import { currencyOf, fmtMoney, isBillable, num } from './exh-calc.js';
import { refreshExhViews } from '../../modules/exh-tab.js';

export const DISCOUNT_ORIGIN = 'special_discount';
export const DISCOUNT_NAME = '특별할인';
export const isDiscountLine = (i) => !!i && i.origin === DISCOUNT_ORIGIN;

const lines = (exhId) => liveItemsFor(exhId).filter(isDiscountLine);
const cents = (v) => Math.round(v * 100) / 100;

/* 이 기업의 특별할인 — 통화별로 갈릴 일은 거의 없지만 인보이스는 통화마다 한 장이라 통화를 받는다.
   amount는 양수(깎아 주는 금액). 청구 제외로 내린 줄은 세지 않는다. */
export function discountOf(exhId, cur){
  const c = cur || currencyOf(exhId);
  return cents(lines(exhId).filter(isBillable)
    .filter(i => (i.currency || 'KRW') === c)
    .reduce((s, i) => s - num(i.amount), 0));
}

/* 정가(할인 전) — 할인 줄을 뺀 청구 항목 합계 */
export function listPriceOf(exhId, cur){
  const c = cur || currencyOf(exhId);
  return cents(liveItemsFor(exhId).filter(isBillable).filter(i => !isDiscountLine(i))
    .filter(i => (i.currency || 'KRW') === c)
    .reduce((s, i) => s + num(i.amount), 0));
}

/* 할인가 저장 — 비우거나 0이면 할인 줄을 걷는다. 한 기업에 한 줄만 둔다. */
export async function setSpecialDiscount(exhId){
  const x = getExhibitorById(exhId);
  if(!x) return;
  const el = document.getElementById(`sd-in-${exhId}`);
  const raw = String(el ? el.value : '').trim();
  const v = raw === '' ? 0 : Number(raw.replace(/[^0-9.]/g, ''));
  if(isNaN(v) || v < 0){ alert('할인가는 0 이상의 숫자로 적어주세요.'); return; }
  const cur = currencyOf(exhId);
  const list = lines(exhId);
  const before = discountOf(exhId, cur);
  if(v > 0 && v > listPriceOf(exhId, cur)){ alert('할인가가 정가 합계보다 커요 — 금액을 확인해주세요.'); return; }

  const [line, ...extra] = list;
  for(const i of extra){            // 혹시 두 줄이 되면 하나만 남긴다
    const at = EXH_ITEMS.indexOf(i); if(at >= 0) EXH_ITEMS.splice(at, 1);
    await deleteExhItem(i.id);
  }
  if(!v){
    if(line){
      const at = EXH_ITEMS.indexOf(line); if(at >= 0) EXH_ITEMS.splice(at, 1);
      refreshExhViews();
      const r = await deleteExhItem(line.id);
      if(!r.ok){ EXH_ITEMS.push(line); refreshExhViews(); alert('저장에 실패했어요. 네트워크 확인 후 다시 시도해주세요.'); return; }
    }
  } else {
    const fields = { category: 'etc', name: DISCOUNT_NAME, qty: '', unit_price: '', amount: String(-v),
      currency: line ? (line.currency || cur) : cur, billable: 'yes', origin: DISCOUNT_ORIGIN };
    const prev = line ? { ...line } : null;
    const rec = line ? Object.assign(line, fields)
      : { id: `XI-${Date.now()}_${Math.floor(Math.random() * 1000)}`, exhibitor_id: exhId, ...fields,
          note: '정산 특별할인가', sort_order: nextItemSort(exhId), catalog_id: '', app_id: '', change_kind: '' };
    if(!line) EXH_ITEMS.push(rec);
    refreshExhViews();
    const r = await saveExhItem(rec);
    if(!r.ok){
      if(prev) Object.assign(line, prev); else { const at = EXH_ITEMS.indexOf(rec); if(at >= 0) EXH_ITEMS.splice(at, 1); }
      refreshExhViews();
      alert('저장에 실패했어요. 네트워크 확인 후 다시 시도해주세요.');
      return;
    }
    if(!line && r.id && r.id !== rec.id) rec.id = r.id;
  }
  trackAction('edit', '특별할인가', x.company_name || '',
    `<b>${escapeHtml(x.company_name || '')}</b> 특별할인가 ${escapeHtml(before ? fmtMoney(before, cur) : '(없음)')} → ${escapeHtml(v ? fmtMoney(v, cur) : '(없음)')}`,
    { kind: 'exhibitor', id: exhId, tab: 'billing' });
  refreshExhViews();
}

/* 정산 탭 블록 — 정가 / 할인가 / 청구 금액(할인 후) */
export function discountBlock(x){
  const cur = currencyOf(x.id);
  const d = discountOf(x.id, cur);
  const list = listPriceOf(x.id, cur);
  const row = (label, val, style = '') => `<div style="display:flex;justify-content:space-between;font-size:var(--fs-12);padding:2px 0${style}">
      <span style="color:var(--i3)">${label}</span><span>${val}</span></div>`;
  return `
    ${d ? `<div style="padding:8px 10px;background:var(--i9);border-radius:var(--rd-7);margin-bottom:8px">
      ${row('정가 (할인 전)', escapeHtml(fmtMoney(list, cur)))}
      ${row('할인가', `<span style="color:var(--re)">−${escapeHtml(fmtMoney(d, cur))}</span>`)}
      ${row('<b>청구 금액 (할인 후)</b>', `<b>${escapeHtml(fmtMoney(list - d, cur))}</b>`, ';border-top:1px solid var(--i8);margin-top:3px')}
    </div>` : ''}
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      <label for="sd-in-${escAttr(x.id)}" style="font-size:var(--fs-11);color:var(--i4)">할인가 (${cur === 'KRW' ? 'VAT 포함, ' : ''}${escapeHtml(cur)})</label>
      <input class="fi" id="sd-in-${escAttr(x.id)}" inputmode="numeric" value="${d ? escapeHtml(String(d)) : ''}" placeholder="예: 2200000"
        style="flex:1 1 120px;min-width:0;font-size:var(--fs-11_5);padding:5px;text-align:right">
      <button class="btn bs" style="flex:0 0 auto" onclick="setSpecialDiscount('${escAttr(x.id)}')">${d ? '할인가 고치기' : '할인가 적용'}</button>
    </div>
    <div style="font-size:var(--fs-10_5);color:var(--i5);margin-top:5px">
      할인율 없이 깎아 줄 금액만 적어요. 청구 금액이 «정가 − 할인가»로 바뀌고, 인보이스는 <b>특별할인 양식</b>(소계 · 할인가 · 총계)으로 나가요.
      비우고 저장하면 할인이 빠집니다.</div>`;
}

window.setSpecialDiscount = setSpecialDiscount;
