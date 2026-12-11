/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-share-view.js — 기업리스트 «현황 공유» 보기

   오너 요청(12-11, 시안 data/exh-status/mock-1-list): 팀에 보여 줄 기업리스트 한 장 —
   기업 · 부스(청구 부스 수) · 카테고리 · 진행 4칸(신청서·인보이스·세금계산서·입금) · 청구/입금 ·
   특이사항(주황)·빠진 데이터(빨강) 배지 · 진행 메모 · 영업 담당.

   새 칸을 만들지 않는다 — 모두 지금 있는 값에서 계산한다.
   - 진행 4칸은 기업리스트 «진행 단계»와 같은 cellState(기록 또는 직접 체크)
   - 손 체크는 진행 탭과 같은 칸을 같은 함수로 켜고 끈다
       인보이스·세금계산서·입금 → invoice_done_at · tax_done_at · payment_done_at (toggleExhDate, 진행 탭 «정산 확인»)
       매뉴얼 회신 → manual_replied_at (toggleExhDate, 진행 탭 «매뉴얼»)
       도록 자료 → directory_received(_at) (toggleExhFlag, 프로그램북 탭 «자료 수신»)
     신청서는 손 체크를 두지 않는다 — «신청서 수신»은 접수 이력이 정한다(exh-dr-progress.js syncAppReceived).
     칸을 누르면 그 기업의 신청서 탭이 열려 접수를 적는다. 비품·추가 신청도 같은 접수 이력이다.
   - 영업 담당은 이 행사 컨택 차수 명단(round_members.assignee, 없으면 차수 담당)

   탭(exh-tab.js)은 이 파일을 import하지 않는다 — window로만 부른다(대시보드와 같은 방식, 고리 없음).
═══════════════════════════════════════════════════════════════ */

import { CONTACT_ROUNDS, ROUND_MEMBERS, exhEvent, invoicesFor, taxInvoicesFor, openAppFor, openInquiriesFor, logsFor } from '../../state.js';
import { escAttr, escapeHtml, isMobile } from '../../utils.js';
import { isPending } from '../../shared/mail/mail-mark.js';
import { CANCELLED, boothQtyInfo, fmtMoney, invoiceGap, liveInvoices, money, needsReissue, settleState, taxNeed } from './exh-calc.js';
import { discountOf } from './exh-discount.js';
import { exhCategory, exhCategoryHtml } from './exh-category.js';
import { exhMemoText } from './exh-memo.js';
import { exhUi } from './exh-ui.js';
import { STEPS, cancelledExhibitors, cellState, exhContacts, exhNames, exhLocked, isBookOnly, shortCell } from '../../modules/exh-tab.js';

/* ── 보기 셋: 현황 공유 · 진행 단계(전부터 있던 표) · 연락처 — 고른 것은 이 브라우저에 기억 ── */
const MODE_KEY = 'crm.exhListMode';
const MODES = [['share', '현황 공유'], ['steps', '진행 단계'], ['contact', '연락처']];
export function exhListMode(){
  if(!exhUi.listMode){
    let v = '';
    try { v = localStorage.getItem(MODE_KEY) || ''; } catch(e){ v = ''; }
    exhUi.listMode = MODES.some(([k]) => k === v) ? v : 'share';
  }
  return exhUi.listMode;
}
export function setExhListMode(v){
  exhUi.listMode = v;
  try { localStorage.setItem(MODE_KEY, v); } catch(e){ /* 기억 못 해도 지금 화면은 바뀐다 */ }
  window.renderExh?.();
}
export function exhListModeBar(){
  const m = exhListMode();
  return `<div class="sec sec-bar xs-modes">${MODES.map(([k, l]) =>
    `<button class="xs-mode${m === k ? ' on' : ''}" onclick="setExhListMode('${k}')">${l}</button>`).join('')}</div>`;
}

/* ── 영업 담당 — 이 행사 컨택 차수에 이 기업이 들어 있으면 그 줄의 담당(없으면 차수 담당) ── */
export function salesRepOf(x){
  if(!x.org_id) return '';
  const names = new Set();
  CONTACT_ROUNDS.filter(r => r.event_id === x.event_id).forEach(r => {
    ROUND_MEMBERS.filter(m => m.round_id === r.id && m.org_id === x.org_id)
      .forEach(m => { const n = m.assignee || r.owner; if(n) names.add(n); });
  });
  return [...names].join(', ');
}

const stepOf = (key) => STEPS.find(s => s.key === key);
const blankAmt = (v) => String(v ?? '').trim() === '';
const needsReply = (x) => openInquiriesFor(x.id).length > 0 || logsFor(x.id).some(isPending);

/* ── 특이사항(주황) — 틀린 건 아니지만 알고 있어야 하는 것. why는 배지에 마우스를 올리면 보이는 한 줄 ── */
function issueTags(x){
  const t = [];
  const add = (k, label, why) => t.push({ k, label, why });
  const b = boothQtyInfo(x), s = settleState(x);
  if(x.status === CANCELLED) add('cx', '취소', '참가 취소된 기업 — 목록과 금액 집계에서 빠져요');
  if(b.differs) add('qty', '청구≠실제', `실제 ${b.actual}부스 · 청구 ${b.billed}부스${x.booth_qty_note ? ` — ${x.booth_qty_note}` : ''}`);
  if(b.actual && b.billed === 0) add('free', '무상', '부스는 있는데 청구 부스 수가 0 — 후원·무상 제공');
  if(s.state === 'unpaid' && liveInvoices(x.id).length) add('unpaid', '미입금', '인보이스가 있는데 입금 기록이 없어요');
  if(s.state === 'partial') add('partial', '부분 입금', `${fmtMoney(s.paid, s.cur)} / ${fmtMoney(s.billed, s.cur)}`);
  const tx = taxInvoicesFor(x.id).filter(v => v.status !== 'void');
  if(tx.length && (s.state === 'unpaid' || s.state === 'partial')) add('taxpre', '계산서만 발행', '세금계산서를 먼저 끊었는데 입금이 다 안 됐어요');
  if((s.state === 'paid' || s.state === 'settled') && !tx.length && taxNeed(x).kind !== 'na') add('notax', '계산서 없이 입금', '입금은 끝났는데 세금계산서 기록이 없어요');
  if(needsReissue(x.id) || invoiceGap(x.id)) add('fix', '금액 정정', '인보이스 뒤에 신청이 바뀌었거나 인보이스 금액이 청구액과 달라요');
  if(x.price_tier === 'early' || discountOf(x.id) > 0) add('early', '조기가·할인', x.price_tier === 'early' ? '조기 신청가 적용' : '특별할인 줄이 있어요');
  if(openAppFor(x.id) || needsReply(x)) add('req', '요청 미처리', '반영 안 한 접수(추가·변경·비품 신청)나 답 안 한 문의·메일이 있어요');
  return t;
}

/* ── 빠진 데이터(빨강) — 채워야 하는 칸 ── */
function gapTags(x){
  const t = [];
  const add = (k, label, why) => t.push({ k, label, why });
  const book = isBookOnly(x);
  const app = cellState(x, stepOf('app_received_at'));
  if(app.state !== 'done' && app.state !== 'na') add('noapp', '신청서', '신청서 접수 기록이 없어요');
  if(x.app_complete === 'no') add('appfix', '접수 반영', '받은 신청서에 빠진 정보가 있거나 아직 반영 중이에요');
  if(!book && !String(x.booth_qty || '').trim() && !String(x.booth_no || '').trim()) add('nobooth', '부스 미정', '부스 수량·번호가 비어 있어요');
  if(!book && !String(x.booth_type || '').trim()) add('notype', '부스 종류', '부스 타입이 비어 있어요');
  if(!exhContacts(x).length) add('nocontact', '기업 담당자', '기업 담당자가 한 명도 없어요');
  if(!salesRepOf(x)) add('norep', '영업 담당', '이 행사 컨택 차수에 담당이 없어요');
  const inv = liveInvoices(x.id), s = settleState(x);
  if(s.billed && !inv.length) add('noinv', '인보이스 없음', '청구 항목은 있는데 인보이스가 없어요');
  if(inv.some(i => !i.sent_at)) add('nosent', '발송일', '발송일이 비어 있는 인보이스가 있어요');
  if(invoicesFor(x.id).some(i => i.status !== 'void' && blankAmt(i.amount))) add('invamt', '인보이스 금액', '금액이 비어 있는 인보이스가 있어요');
  if(taxInvoicesFor(x.id).some(v => v.status !== 'void' && (blankAmt(v.amount) || !v.sent_at))) add('taxblank', '세금계산서 빈 칸', '금액이나 발행일이 비어 있는 세금계산서 줄이 있어요');
  if(boothQtyInfo(x).source === 'line') add('billedqty', '청구 부스 수 빈 칸', '칸은 비어 있고 정산 줄 금액으로 청구 부스 수를 짐작하고 있어요');
  if(!x.org_id) add('noorg', '기업DB 미연결', '기업DB 기업과 이어져 있지 않아요');
  return t;
}

const TAG_LABEL = {};   // k → 칩에 쓸 이름(그려 본 배지에서 모은다)

/* ── 진행 4칸 배지 ── */
const DONE_TEXT = (c) => c.manual ? c.text : c.text ? shortCell(c.text) : '';
function stepBadge(x, key){
  const step = stepOf(key);
  const c = cellState(x, step);
  if(key === 'calc:payment' && c.state === 'todo' && !settleState(x).billed) return '<span class="xs-b xs-na">청구 없음</span>';
  if(key === 'calc:invoice' && c.state === 'todo' && !settleState(x).billed) return '<span class="xs-b xs-na">청구 없음</span>';
  const cls = { done: 'xs-done', warn: 'xs-warn', todo: 'xs-todo', part: 'xs-part', na: 'xs-na' }[c.state];
  const txt = c.state === 'done' ? `✓ ${escapeHtml(DONE_TEXT(c))}`
    : c.state === 'warn' ? `! ${escapeHtml(shortCell(c.text || '확인'))}`
    : c.state === 'part' ? `부분 ${escapeHtml(c.text || '')}`
    : c.state === 'na' ? escapeHtml(c.text || '해당 없음')
    : key === 'calc:payment' ? '미입금' : '없음';
  return `<span class="xs-b ${cls}"${c.text ? ` title="${escAttr(String(c.text))}"` : ''}>${txt}</span>`;
}

/* 손 체크 — 진행 탭과 같은 칸. 잠긴 행사는 그리지 않는다(저장 가드도 막는다) */
const MANUAL = {
  'calc:invoice': ['invoice_done_at', '인보이스 발행'],
  'calc:tax':     ['tax_done_at', '세금계산서 발행'],
  'calc:payment': ['payment_done_at', '입금 확인'],
};
function manualBox(x, key){
  if(exhLocked() || x.status === CANCELLED) return '';
  const [f, label] = MANUAL[key];
  const on = !!x[f];
  /* 기록으로 이미 끝난 칸에는 상자를 두지 않는다 — 눌러도 칸이 그대로라 헷갈린다(켜 둔 것은 풀 수 있게 남긴다) */
  if(!on && cellState(x, stepOf(key)).state === 'done') return '';
  return `<button class="xs-ck${on ? ' on' : ''}" title="${on ? `직접 체크 ${escAttr(x[f])} — 누르면 풀어요` : '직접 체크 — 진행 탭 «정산 확인»과 같은 칸'}"
    onclick="event.stopPropagation();toggleExhDate('${escAttr(x.id)}','${f}','${label}')">${on ? '✓' : ''}</button>`;
}
function stepCell(x, key){
  if(key === 'app_received_at') return `<td class="xs-c" title="신청서는 접수 이력으로 정해져요 — 누르면 신청서 탭" onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','apply')">
    <span class="xs-cw">${stepBadge(x, key)}</span></td>`;
  return `<td class="xs-c"><span class="xs-cw">${stepBadge(x, key)}${manualBox(x, key)}</span></td>`;
}

/* 받은 것 — 매뉴얼 회신(서류)·도록 자료. 진행 탭·프로그램북 탭과 같은 칸 */
function gotCell(x){
  const lock = exhLocked() || x.status === CANCELLED;
  const it = (on, label, date, fn, tip) => `<button class="xs-got${on ? ' on' : ''}"${lock ? ' disabled' : ''} title="${escAttr(tip)}${date ? ` · ${escAttr(date)}` : ''}"
    onclick="event.stopPropagation();${fn}">${on ? '✓' : '☐'} ${label}</button>`;
  const dir = x.directory_received === 'yes' || !!x.directory_received_at;
  return `<td class="xs-gotc">${
    it(!!x.manual_replied_at, '매뉴얼', x.manual_replied_at, `toggleExhDate('${escAttr(x.id)}','manual_replied_at','매뉴얼 회신')`, '진행 탭 «매뉴얼 회신»과 같은 칸')}${
    it(dir, '도록', x.directory_received_at, `toggleExhFlag('${escAttr(x.id)}','directory_received','directory_received_at','자료 수신')`, '프로그램북 탭 «자료 수신»과 같은 칸')}</td>`;
}

const tagHtml = (t, cls) => {
  TAG_LABEL[t.k] = t.label;
  const on = exhUi.shareTag === t.k;
  return `<button class="xs-tg ${cls}${on ? ' on' : ''}" title="${escAttr(t.why)} — 누르면 ${on ? '전체로' : '이 배지 있는 기업만'}"
    onclick="event.stopPropagation();setShareTag('${t.k}')">${cls === 'xs-gap' ? '빠짐: ' : ''}${escapeHtml(t.label)}</button>`;
};

function boothCell(x){
  const b = boothQtyInfo(x);
  const q = b.actual;
  return `<td class="xs-booth">${q ? `${q}부스` : '<span class="xs-mut">미정</span>'}${
    b.differs ? ` <b class="xs-bill">→청구 ${b.billed}</b>` : ''}
    <div class="xs-sub">${x.booth_type ? escapeHtml(x.booth_type) : '종류 —'}${x.booth_no ? ` · ${escapeHtml(x.booth_no)}` : ''}</div></td>`;
}
function moneyCell(x){
  const s = settleState(x);
  if(!s.billed) return '<td class="xs-r">—<div class="xs-sub">입금 —</div></td>';
  const usd = s.cur === 'USD' ? '$' : '';
  return `<td class="xs-r">${usd}${money(s.billed)}<div class="xs-sub">입금 ${s.paid ? usd + money(s.paid) : '—'}</div></td>`;
}

/* ── 거르기 ── 기업리스트 «필터 ▾»로 거른 목록(list) 위에서 한 번 더 거른다 */
const SHARE_FILS = {
  owing: (x) => { const st = settleState(x).state; return st === 'unpaid' || st === 'partial'; },
  issue: (x) => issueTags(x).some(t => t.k !== 'cx'),
  gap:   (x) => gapTags(x).length > 0,
  noapp: (x) => gapTags(x).some(t => t.k === 'noapp'),
  free:  (x) => !!(x.grade && x.grade !== 'Exhibitor') || issueTags(x).some(t => t.k === 'free'),
};
export function setShareFil(k){ exhUi.shareFil = exhUi.shareFil === k || k === 'all' ? '' : k; exhUi.shareTag = ''; window.renderExh?.(); }
export function setShareTag(k){ exhUi.shareTag = exhUi.shareTag === k ? '' : k; window.renderExh?.(); }
export function toggleShareCx(){ exhUi.shareCx = !exhUi.shareCx; window.renderExh?.(); }
export function setShareRep(v){ exhUi.shareRep = v; window.renderExh?.(); }
export function setShareCat(v){ exhUi.shareCat = v; window.renderExh?.(); }

/* 취소 포함이면 취소 기업도 넣는다(기업리스트 검색어는 같이 건다 — 이름만 보는 간단한 견줌) */
function baseList(list){
  if(!exhUi.shareCx) return list;
  const q = (document.getElementById('exh-q')?.value || document.getElementById('exh-q-m')?.value || '').trim().toLowerCase();
  const ids = new Set(list.map(x => x.id));
  const cx = cancelledExhibitors(exhEvent).filter(x => !ids.has(x.id)
    && (!q || [exhNames(x).ko, exhNames(x).en].some(n => String(n || '').toLowerCase().includes(q))));
  return [...list, ...cx];
}
const repsOf = (x) => salesRepOf(x).split(', ').filter(Boolean);
function applyShareFil(list){
  let l = list;
  if(exhUi.shareFil && SHARE_FILS[exhUi.shareFil]) l = l.filter(SHARE_FILS[exhUi.shareFil]);
  if(exhUi.shareTag) l = l.filter(x => [...issueTags(x), ...gapTags(x)].some(t => t.k === exhUi.shareTag));
  if(exhUi.shareRep) l = l.filter(x => exhUi.shareRep === '__none' ? !repsOf(x).length : repsOf(x).includes(exhUi.shareRep));
  if(exhUi.shareCat) l = l.filter(x => exhUi.shareCat === '__none' ? !exhCategory(x).list.length : exhCategory(x).list.includes(exhUi.shareCat));
  return l;
}

/* ── 숫자 카드 ── 참가 취소는 뺀 기업 기준(진행 단계 칩과 같은 분모) */
function statsHtml(all){
  const N = all.length;
  const done = (key) => all.filter(x => cellState(x, stepOf(key)).state === 'done').length;
  const sent = all.filter(x => liveInvoices(x.id).some(i => i.sent_at)).length;
  const paid = all.filter(x => ['paid', 'settled'].includes(settleState(x).state)).length;
  const part = all.filter(x => settleState(x).state === 'partial').length;
  const iss = all.filter(SHARE_FILS.issue).length, gap = all.filter(SHARE_FILS.gap).length;
  const cx = cancelledExhibitors(exhEvent).length;
  const bar = (n) => `<div class="xs-bar"><i style="width:${N ? Math.round(n / N * 100) : 0}%"></i></div>`;
  const card = (n, l, b = '', cls = '') => `<div class="stat-card${cls ? ' ' + cls : ''}"><div class="n">${n}</div><div class="l">${l}</div>${b}</div>`;
  const a = done('app_received_at'), i = done('calc:invoice'), t = done('calc:tax');
  return `<div class="sec"><div class="stat-grid xs-stats">
    ${card(N, `참가사${cx ? ` · 취소 ${cx}` : ''}`)}
    ${card(`${a}/${N}`, '신청서', bar(a))}
    ${card(`${i}/${N}`, `인보이스(발송 ${sent})`, bar(i))}
    ${card(`${t}/${N}`, '세금계산서', bar(t))}
    ${card(`${paid}+${part}`, '완납 + 부분입금', bar(paid + part))}
    ${card(iss, '특이사항 있는 기업', '', 'xs-am')}
    ${card(gap, '빠진 데이터 있는 기업', '', 'xs-re')}
  </div></div>`;
}

function chipsHtml(base){
  const n = (fn) => base.filter(fn).length;
  const chip = (k, label, cnt, cls = '') => `<button class="xs-chip ${cls}${exhUi.shareFil === k || (k === 'all' && !exhUi.shareFil) ? ' on' : ''}"
    onclick="setShareFil('${k}')">${label} <b>${cnt}</b></button>`;
  const reps = [...new Set(base.flatMap(repsOf))].sort((a, b) => a.localeCompare(b, 'ko'));
  const noRep = base.filter(x => !repsOf(x).length).length;
  const cats = [...new Set(base.flatMap(x => exhCategory(x).list))].sort((a, b) => a.localeCompare(b, 'ko'));
  const noCat = base.filter(x => !exhCategory(x).list.length).length;
  const sel = (fn, cur, head, opts) => `<select class="xs-chip xs-sel${cur ? ' on' : ''}" onchange="${fn}(this.value)">
    <option value="">${head} ▾</option>${opts.map(([v, l]) => `<option value="${escAttr(v)}"${cur === v ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`;
  const tag = exhUi.shareTag ? `<button class="xs-chip on" onclick="setShareTag('')">배지: ${escapeHtml(TAG_LABEL[exhUi.shareTag] || exhUi.shareTag)} ✕</button>` : '';
  return `<div class="sec sec-bar">
    ${chip('all', '전체', base.length)}
    ${chip('owing', '미입금·부분입금', n(SHARE_FILS.owing), 'xs-am')}
    ${chip('issue', '⚑ 특이사항만', n(SHARE_FILS.issue), 'xs-am')}
    ${chip('gap', '빠진 데이터만', n(SHARE_FILS.gap), 'xs-re')}
    ${chip('noapp', '신청서 없음', n(SHARE_FILS.noapp), 'xs-bl')}
    ${chip('free', '후원·무상', n(SHARE_FILS.free))}
    <button class="xs-chip${exhUi.shareCx ? ' on' : ''}" onclick="toggleShareCx()">취소 포함 <b>${cancelledExhibitors(exhEvent).length}</b></button>
    ${sel('setShareRep', exhUi.shareRep, '담당 영업', [...reps.map(r => [r, r]), ...(noRep ? [['__none', `담당 없음 (${noRep})`]] : [])])}
    ${sel('setShareCat', exhUi.shareCat, '카테고리', [...cats.map(c => [c, c]), ...(noCat ? [['__none', `카테고리 없음 (${noCat})`]] : [])])}
    ${tag}
  </div>`;
}

function nameCell(x){
  const off = x.status === CANCELLED;
  const nm = exhNames(x);
  const sp = x.grade && x.grade !== 'Exhibitor';
  return `<td class="xs-nm"><div class="xs-nm-ko${off ? ' off' : ''}" title="${escAttr(nm.ko)}">${escapeHtml(nm.ko)}</div>${
    nm.en ? `<div class="xs-sub">${escapeHtml(nm.en)}</div>` : ''}${
    off ? '<span class="xs-tg xs-cx">취소</span>' : ''}${sp ? `<span class="xs-tg xs-sp">${escapeHtml(x.grade)}</span>` : ''}${
    isBookOnly(x) ? '<span class="xs-tg xs-db">프로그램북만</span>' : ''}</td>`;
}

const SHARE_STEPS = ['app_received_at', 'calc:invoice', 'calc:tax', 'calc:payment'];

function tableHtml(list){
  const row = (x) => {
    const rep = salesRepOf(x);
    const memo = exhMemoText(x);
    const tags = issueTags(x).map(t => tagHtml(t, t.k === 'cx' ? 'xs-cx' : 'xs-is')).join('') + gapTags(x).map(t => tagHtml(t, 'xs-gap')).join('');
    return `<tr class="${x.status === CANCELLED ? 'xs-off' : ''}" onclick="openExhDr('${escAttr(x.id)}')">
      ${nameCell(x)}${boothCell(x)}
      <td class="xs-cat">${exhCategoryHtml(x) || '—'}</td>
      ${SHARE_STEPS.map(k => stepCell(x, k)).join('')}
      ${gotCell(x)}
      ${moneyCell(x)}
      <td class="xs-tags">${tags ? `<div class="xs-tags-w">${tags}</div>` : '<span class="xs-mut">—</span>'}</td>
      <td class="xs-memo"${memo ? ` title="${escAttr(memo)}"` : ''}>${memo ? `<div class="xs-memo-t">${escapeHtml(memo)}</div>` : '<span class="xs-mut">—</span>'}</td>
      <td class="xs-rep">${rep ? escapeHtml(rep) : '<span class="xs-b xs-todo">없음</span>'}</td>
    </tr>`;
  };
  return `<div class="sec-rows"><div class="tw"><table class="xs-tbl"><thead><tr>
      <th>기업</th><th>부스</th><th>카테고리</th>
      <th class="xs-c" title="접수 이력이 정해요 — 누르면 신청서 탭">신청서</th>
      <th class="xs-c" title="기록 또는 직접 체크(☐ = 진행 탭 «정산 확인»과 같은 칸)">인보이스</th>
      <th class="xs-c">세금계산서</th><th class="xs-c">입금</th>
      <th title="진행 탭 «매뉴얼 회신»·프로그램북 탭 «자료 수신»과 같은 칸">받은 것</th>
      <th class="xs-r">청구/입금</th><th>특이사항 · 빠진 데이터</th><th>진행 메모</th><th>영업 담당</th>
    </tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>
    ${!list.length ? '<div class="empty xs-empty">조건에 맞는 기업이 없어요</div>' : ''}</div>`;
}

/* 휴대폰 — 기업 하나에 카드 하나 */
function cardsHtml(list){
  const card = (x) => {
    const rep = salesRepOf(x);
    const memo = exhMemoText(x);
    const s = settleState(x);
    const tags = issueTags(x).map(t => tagHtml(t, t.k === 'cx' ? 'xs-cx' : 'xs-is')).join('') + gapTags(x).map(t => tagHtml(t, 'xs-gap')).join('');
    const b = boothQtyInfo(x);
    const lbl = { app_received_at: '신청서', 'calc:invoice': '인보이스', 'calc:tax': '계산서', 'calc:payment': '입금' };
    return `<div class="xs-card${x.status === CANCELLED ? ' xs-off' : ''}" onclick="openExhDr('${escAttr(x.id)}')">
      <div class="xs-card-h"><b class="${x.status === CANCELLED ? 'off' : ''}">${escapeHtml(exhNames(x).ko)}</b>${
        x.status === CANCELLED ? '<span class="xs-tg xs-cx">취소</span>' : ''}${x.grade && x.grade !== 'Exhibitor' ? `<span class="xs-tg xs-sp">${escapeHtml(x.grade)}</span>` : ''}
        <span class="xs-card-rep">${rep ? escapeHtml(rep) : '영업 담당 없음'}</span></div>
      <div class="xs-sub">${b.actual ? `${b.actual}부스` : '부스 미정'}${b.differs ? ` → 청구 ${b.billed}` : ''} · ${x.booth_type ? escapeHtml(x.booth_type) : '종류 —'}${
        exhCategory(x).list.length ? ` · ${escapeHtml(exhCategory(x).list.join(' · '))}` : ''}</div>
      <div class="xs-card-st">${SHARE_STEPS.map(k => `<span class="xs-card-s"${k === 'app_received_at' ? ` onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','apply')"` : ''}><small>${lbl[k]}</small>${stepBadge(x, k)}${MANUAL[k] ? manualBox(x, k) : ''}</span>`).join('')}</div>
      <div class="xs-card-got">${gotCell(x).replace(/^<td[^>]*>|<\/td>$/g, '')}</div>
      ${s.billed ? `<div class="xs-sub">청구 ${fmtMoney(s.billed, s.cur)} · 입금 ${s.paid ? fmtMoney(s.paid, s.cur) : '—'}</div>` : ''}
      ${tags ? `<div class="xs-card-tags">${tags}</div>` : ''}
      ${memo ? `<div class="xs-memo-t">${escapeHtml(memo)}</div>` : ''}
    </div>`;
  };
  return `<div class="sec-rows">${list.map(card).join('')}${!list.length ? '<div class="empty xs-empty">조건에 맞는 기업이 없어요</div>' : ''}</div>`;
}

export function renderShareView(list, all){
  const base = baseList(list);
  const shown = applyShareFil(base);
  const body = isMobile() ? cardsHtml(shown) : tableHtml(shown);
  return statsHtml(all) + chipsHtml(base) + body;
}

/* ── 연락처 보기 — 기업마다 담당자 이름·직함·메일·전화(마스터DB에 이어진 사람은 그 값) ── */
export function renderContactView(list){
  const rows = list.map(x => {
    const cs = exhContacts(x);
    const nm = exhNames(x).ko;
    if(!cs.length) return `<tr onclick="openExhDr('${escAttr(x.id)}')"><td class="xs-nm">${escapeHtml(nm)}</td><td colspan="5"><span class="xs-b xs-todo">담당자 없음</span></td></tr>`;
    return cs.map((c, i) => `<tr onclick="openExhDr('${escAttr(x.id)}')">
      <td class="xs-nm">${i ? '' : escapeHtml(nm)}</td><td>${escapeHtml(c.role || '')}</td><td>${escapeHtml(c.name || '')}${c.title ? ` <span class="xs-mut">${escapeHtml(c.title)}</span>` : ''}</td>
      <td>${escapeHtml(c.email || '')}</td><td>${escapeHtml(c.phone || '')}</td><td>${i ? '' : escapeHtml(salesRepOf(x))}</td></tr>`).join('');
  }).join('');
  return `<div class="sec-rows"><div class="tw"><table class="xs-tbl"><thead><tr><th>기업</th><th>역할</th><th>담당자</th><th>메일</th><th>전화</th><th>영업 담당</th></tr></thead>
    <tbody>${rows}</tbody></table></div>${!list.length ? '<div class="empty xs-empty">조건에 맞는 기업이 없어요</div>' : ''}</div>`;
}

window.exhListMode = exhListMode;
window.exhListModeBar = exhListModeBar;
window.setExhListMode = setExhListMode;
window.renderShareView = renderShareView;
window.renderContactView = renderContactView;
window.setShareFil = setShareFil;
window.setShareTag = setShareTag;
window.toggleShareCx = toggleShareCx;
window.setShareRep = setShareRep;
window.setShareCat = setShareCat;
