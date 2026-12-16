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

import { CONTACT_ROUNDS, ROUND_MEMBERS, exhEvent, invoicesFor, taxInvoicesFor, openAppFor, openInquiriesFor, logsFor, liveItemsFor, appsFor } from '../../state.js';
import { escAttr, escapeHtml, isMobile } from '../../utils.js';
import { BOOK_ONLY_LABEL, REMOVED, REMOVED_LABEL, isRemoved } from '../../domain/exh-scope.js';
import { repLabel } from '../../domain/sales-reps.js';
import { isPending, isInbound } from '../../shared/mail/mail-mark.js';
import { CANCELLED, boothQtyInfo, fmtMoney, invoiceGap, isOff, liveInvoices, money, needsReissue, settleState, taxNeed } from './exh-calc.js';
import { discountOf } from './exh-discount.js';
import { exhCategory, exhCategoryTip } from './exh-category.js';
import { exhMemoText } from './exh-memo.js';
import { exhUi } from './exh-ui.js';
import { boothConfirmed, equipOrderState } from '../../domain/exh-done.js';
import { STEPS, applyCell, cancelledExhibitors, cellState, exhContacts, exhNames, exhLocked, isBookOnly, shortCell } from '../../modules/exh-tab.js';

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
  return `<div class="sec sec-bar"><div class="xs-seg" role="tablist" aria-label="기업리스트 보기">${MODES.map(([k, l]) =>
    `<button class="xs-seg-b${m === k ? ' on' : ''}" role="tab" aria-selected="${m === k}" onclick="setExhListMode('${k}')">${l}</button>`).join('')}</div></div>`;
}

/* ── 영업 담당 — 이 행사 컨택 차수에 이 기업이 들어 있으면 그 줄의 담당(없으면 차수 담당) ── */
export function salesRepOf(x){
  if(!x.org_id) return '';
  const names = new Set();
  CONTACT_ROUNDS.filter(r => r.event_id === x.event_id).forEach(r => {
    ROUND_MEMBERS.filter(m => m.round_id === r.id && m.org_id === x.org_id)
      .forEach(m => { const n = repLabel(m.assignee || r.owner); if(n) names.add(n); });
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
  if(isRemoved(x)) add('rm', REMOVED_LABEL, '참가기업으로 세지 않는 기업 — 열어서 «리스트로 되돌리기»를 누르면 돌아와요');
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
  if(!book && !boothConfirmed(x) && !String(x.booth_qty || '').trim() && !String(x.booth_no || '').trim()) add('nobooth', '부스 미정', '부스 수량·번호가 비어 있어요');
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
const DASH = '<span class="xs-dash">—</span>';   // 빈 값은 어디서나 이 한 모양

/* ── 진행 칸 배지 — 폭이 같은 알약 하나. 색이 상태를 말하고, 완료만 ✓를 붙인다(다른 기호는 쓰지 않는다) ── */
const DONE_TEXT = (c) => c.manual ? c.text : c.text ? shortCell(String(c.text).replace(/ 처리$/, '')) : '완료';   // «완납 처리» → «완납»(전체는 마우스 설명)
function stepBadge(x, key){
  const step = stepOf(key);
  const c = cellState(x, step);
  const billed = settleState(x).billed;
  if((key === 'calc:payment' || key === 'calc:invoice') && c.state === 'todo' && !billed) return '<span class="xs-b xs-na" title="청구할 항목이 없어요">청구 없음</span>';
  const cls = { done: 'xs-done', warn: 'xs-warn', todo: 'xs-todo', part: 'xs-part', na: 'xs-na' }[c.state];
  const txt = c.state === 'done' ? `✓ ${DONE_TEXT(c)}`
    : c.state === 'warn' ? shortCell(String(c.text || '확인').split(' · ')[0].replace(/\s*\(.*\)$/, ''))
    : c.state === 'part' ? `부분 ${c.text || ''}`
    : c.state === 'na' ? (c.text || '해당 없음')
    : key === 'calc:payment' ? '미입금' : '없음';
  return `<span class="xs-b ${cls}" title="${escAttr(String(c.text || txt))}">${escapeHtml(txt)}</span>`;
}

/* 손 체크 — 진행 탭과 같은 칸. 칸 자리는 늘 잡아 두어 배지가 줄마다 같은 자리에 선다 */
const MANUAL = {
  'calc:invoice': ['invoice_done_at', '인보이스 발행'],
  'calc:tax':     ['tax_done_at', '세금계산서 발행'],
  'calc:payment': ['payment_done_at', '입금 확인'],
};
function manualBox(x, key){
  const slot = '<span class="xs-ck xs-ck-slot"></span>';
  if(!MANUAL[key] || exhLocked() || isOff(x)) return slot;
  const [f, label] = MANUAL[key];
  const on = !!x[f];
  /* 기록으로 이미 끝난 칸에는 상자를 두지 않는다 — 눌러도 칸이 그대로라 헷갈린다(켜 둔 것은 풀 수 있게 남긴다) */
  if(!on && cellState(x, stepOf(key)).state === 'done') return slot;
  return `<button class="xs-ck${on ? ' on' : ''}" title="${on ? `직접 체크 ${escAttr(x[f])} — 누르면 풀어요` : `직접 체크 — 진행 탭 «${label}»과 같은 칸`}"
    onclick="event.stopPropagation();toggleExhDate('${escAttr(x.id)}','${f}','${label}')">${on ? '✓' : ''}</button>`;
}
function stepInner(x, key){ return `<span class="xs-st">${stepBadge(x, key)}${manualBox(x, key)}</span>`; }
function stepCell(x, key){
  if(key === 'app_received_at') return `<td class="xs-c" title="신청서는 접수 이력으로 정해져요 — 누르면 신청서 탭" onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','apply')">${stepInner(x, key)}</td>`;
  return `<td class="xs-c">${stepInner(x, key)}</td>`;
}

/* ── 비품 — 비품 줄(exhibitor_items, 분류 equip) 수와 반영 안 한 접수. 읽기만(입력은 신청서 탭) ── */
function equipState(x){
  const items = liveItemsFor(x.id).filter(i => (i.category || '') === 'equip'), n = items.length, o = equipOrderState(items);
  if(openAppFor(x.id)) return { cls: 'xs-warn', txt: '미반영', tip: '접수해 두고 «반영 끝»을 안 누른 추가·비품 신청이 있어요' };
  /* 초록은 발주까지 끝난 곳만 — 신청만 들어온 것을 완료로 보이지 않게(비품 완료 = 발주 완료, 오너 12-16) */
  if(n) return { cls: { done: 'xs-done', part: 'xs-part', todo: 'xs-part', na: 'xs-na' }[o.state], txt: o.state === 'done' ? `✓ ${n}건` : `${n}건`, tip: `비품 ${n}줄 · ${o.text || '발주할 것 없음'}` };
  return null;
}
function equipBadge(x){
  const e = equipState(x);
  return e ? `<span class="xs-b xs-b-sm ${e.cls}" title="${escAttr(e.tip)}">${e.txt}</span>` : DASH;
}

/* ── 팔로업 필요 — 새로 들어왔는데 아직 처리 안 한 것. 모두 기존 값, 해제도 기존 단추 ──
   새 신청서     접수 이력(exhibitor_apps)의 «최초» 접수가 «반영 완료»(handled_at) 전 → 신청서 탭 «반영 완료»로 빠진다
   새 추가·비품  «최초»가 아닌 접수(추가·변경)가 «반영 완료» 전 = 비품 칸 «미반영»과 같은 값
   새 회신 메일  받은 메일 중 «처리 완료»(status done) 안 누른 것 + 답 안 단 문의(answered_at 빈칸)
                 — 기업리스트 맨 위 «답 안 한 요청·문의»와 같은 판정. 메일 탭 «✓ 처리 완료»(setMailDone)로 빠진다 */
const openApps = (x) => appsFor(x.id).filter(a => !String(a.handled_at || '').trim());
const pendingMail = (x) => logsFor(x.id).filter(isPending).length + openInquiriesFor(x.id).filter(l => !isPending(l)).length;
export function followOf(x){
  if(isOff(x)) return [];
  const r = [];
  const apps = openApps(x);
  const first = apps.filter(a => (a.kind || '최초') === '최초').length, more = apps.length - first;
  if(first) r.push({ k: 'app', label: '새 신청서', tab: 'apply', why: '받은 신청서를 아직 «반영 완료» 안 했어요 — 신청서 탭에서 반영 완료하면 빠져요' });
  if(more) r.push({ k: 'add', label: `새 추가 요청${more > 1 ? ` ${more}` : ''}`, tab: 'apply', why: '추가·비품 신청을 아직 «반영 완료» 안 했어요 — 신청서 탭에서 반영 완료하면 빠져요' });
  const m = pendingMail(x);
  if(m) r.push({ k: 'mail', label: `새 메일${m > 1 ? ` ${m}` : ''}`, tab: 'logs', why: '받은 메일·문의를 아직 «처리 완료» 안 했어요 — 메일 탭에서 처리 완료하면 빠져요' });
  return r;
}
function followMark(x){
  const f = followOf(x);
  if(!f.length) return '';
  return `<button class="xs-new" title="${escAttr(f.map(v => `${v.label}: ${v.why}`).join('\n'))}"
    onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','${f[0].tab}')">새로</button>`;
}
/* 사유 한 줄 — 표에서는 «새로»를 이 줄 앞에 둔다(이름 옆에 두면 140px 칸에서 이름이 잘린다) */
function followLine(x, mark = false){
  const f = followOf(x);
  return f.length ? `<div class="xs-follow">${mark ? followMark(x) : ''}${f.map(v => `<span title="${escAttr(v.why)}">${escapeHtml(v.label)}</span>`).join(' · ')}</div>` : '';
}

/* 받은 것 — 신청서·메일 회신·매뉴얼·도록.
   신청서·메일은 읽기만(신청서 = 접수 이력, 메일 = 받은 메일 기록) — 누르면 그 탭이 열린다. 손 체크를 따로 두지 않는다.
   매뉴얼·도록은 진행 탭·프로그램북 탭과 같은 칸을 같은 함수로 켜고 끈다.
   상자: 초록 ✓ = 받음 · 주황 = 새로 들어와 아직 처리 전(팔로업) · 빈 상자 = 아직 없음 */
function gotItems(x){
  const lock = exhLocked() || isOff(x);
  const box = (st) => `<span class="xs-ck xs-ck-sm${st === 'on' ? ' on' : st === 'new' ? ' new' : ''}">${st === 'on' ? '✓' : ''}</span>`;
  const it = (on, label, date, fn, tip) => `<button class="xs-got${on ? ' on' : ''}"${lock ? ' disabled' : ''}
    title="${escAttr(tip)}${date ? ` · ${escAttr(date)}` : ''}" onclick="event.stopPropagation();${fn}">${box(on ? 'on' : '')}${label}</button>`;
  const view = (st, label, tab, tip) => `<button class="xs-got${st ? ' on' : ''}" title="${escAttr(tip)}"
    onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','${tab}')">${box(st)}${label}</button>`;
  const app = cellState(x, stepOf('app_received_at')).state === 'done';
  const appNew = openApps(x).some(a => (a.kind || '최초') === '최초');
  const mails = logsFor(x.id).filter(isInbound);
  const mailNew = pendingMail(x) > 0;
  const dir = x.directory_received === 'yes' || !!x.directory_received_at;
  return view(appNew ? 'new' : app ? 'on' : '', '신청서', 'apply', appNew ? '받은 신청서를 아직 «반영 완료» 안 했어요' : app ? `신청서 접수 ${x.app_received_at || ''}` : '신청서 접수 기록이 없어요')
    + view(mailNew ? 'new' : mails.length ? 'on' : '', '메일 회신', 'logs', mailNew ? '«처리 완료» 안 누른 받은 메일·문의가 있어요' : mails.length ? `받은 메일 ${mails.length}통 — 모두 처리함` : '받은 메일이 없어요')
    + it(!!x.manual_replied_at, '매뉴얼', x.manual_replied_at, `toggleExhDate('${escAttr(x.id)}','manual_replied_at','매뉴얼 회신')`, '진행 탭 «매뉴얼 회신»과 같은 칸')
    + it(dir, '도록', x.directory_received_at, `toggleExhFlag('${escAttr(x.id)}','directory_received','directory_received_at','자료 수신')`, '프로그램북 탭 «자료 수신»과 같은 칸');
}

/* 특이사항은 채운 주황, 빠진 데이터는 빨강 테두리 — 모양은 하나, «빠짐:» 같은 머리말은 붙이지 않는다 */
const tagHtml = (t, cls) => {
  TAG_LABEL[t.k] = t.label;
  const on = exhUi.shareTag === t.k;
  return `<button class="xs-tg ${cls}${on ? ' on' : ''}" title="${escAttr(t.why)} — 누르면 ${on ? '전체로' : '이 배지 있는 기업만'}"
    onclick="event.stopPropagation();setShareTag('${t.k}')">${escapeHtml(t.label)}</button>`;
};
const tagsOf = (x) => issueTags(x).filter(t => t.k !== 'cx').map(t => tagHtml(t, 'xs-is')).join('') + gapTags(x).map(t => tagHtml(t, 'xs-gap')).join('');

/* 카테고리 — 글자만. 기업DB에서 대신 가져온 값은 작은 «DB»와 마우스 설명으로(줄마다 꼬리표를 달지 않는다) */
function catText(x){
  const c = exhCategory(x);
  if(!c.list.length) return '';
  /* 묶인 이름을 보이고(부스 탭·요약과 같게) 원래 적힌 이름(신청서 «기타» 포함)은 마우스 설명으로 — 설명 글은 부스 표와 같은 exhCategoryTip */
  return `<span title="${escAttr(exhCategoryTip(c))}">${escapeHtml(c.list.join(' · '))}${c.src === 'org' ? '<sup class="xs-src">DB</sup>' : ''}</span>`;
}
function boothCell(x){
  const b = boothQtyInfo(x);
  const cat = catText(x);
  return `<td class="xs-booth"><div class="xs-ell">${b.actual ? `${b.actual}부스` : DASH}${b.differs ? ` <span class="xs-bill" title="${escAttr(x.booth_qty_note || '청구 부스 수가 실제와 달라요')}">청구 ${b.billed}</span>` : ''}${
    x.booth_type ? `<span class="xs-sub"> · ${escapeHtml(x.booth_type)}</span>` : ''}</div>
    <div class="xs-sub xs-ell">${cat || '—'}</div></td>`;
}
function moneyCell(x){
  const s = settleState(x);
  if(!s.billed) return `<td class="xs-r">${DASH}</td>`;
  const usd = s.cur === 'USD' ? '$' : '';
  return `<td class="xs-r"><div class="xs-num">${usd}${money(s.billed)}</div><div class="xs-sub xs-num">입금 ${s.paid ? usd + money(s.paid) : '—'}</div></td>`;
}
/* ── 거르기 ── 기업리스트 «필터 ▾»로 거른 목록(list) 위에서 한 번 더 거른다 */
const SHARE_FILS = {
  issue: (x) => issueTags(x).some(t => t.k !== 'cx'),
  gap:   (x) => gapTags(x).length > 0,
  follow: (x) => followOf(x).length > 0,
};
/* 4차부터 상태 칩은 없다(묶음이 대신) — 예전 onclick 이름이 남아 있어도 깨지지 않게 «전체»로만 되돌린다 */
export function setShareFil(){ exhUi.shareFil = ''; exhUi.shareTag = ''; window.renderExh?.(); }
export function setShareTag(k){ exhUi.shareTag = exhUi.shareTag === k ? '' : k; window.renderExh?.(); }
export function toggleShareCx(){ exhUi.shareCx = !exhUi.shareCx; window.renderExh?.(); }
export function setShareRep(v){ exhUi.shareRep = v; window.renderExh?.(); }
export function setShareCat(v){ exhUi.shareCat = v; window.renderExh?.(); }

/* 취소 포함이면 취소 기업도 넣는다(기업리스트 검색어는 같이 건다 — 이름만 보는 간단한 견줌) */
function baseList(list){
  if(!exhUi.shareCx || exhUi.exhFilter === 'removed') return list;
  const q = (document.getElementById('exh-q')?.value || document.getElementById('exh-q-m')?.value || '').trim().toLowerCase();
  const ids = new Set(list.map(x => x.id));
  const cx = cancelledExhibitors(exhEvent).filter(x => !ids.has(x.id)
    && (!q || [exhNames(x).ko, exhNames(x).en].some(n => String(n || '').toLowerCase().includes(q))));
  return [...list, ...cx];
}
const repsOf = (x) => salesRepOf(x).split(', ').filter(Boolean);
function applyShareFil(list){
  let l = list;
  if(exhUi.shareTag) l = l.filter(x => [...issueTags(x), ...gapTags(x)].some(t => t.k === exhUi.shareTag));
  if(exhUi.shareRep) l = l.filter(x => exhUi.shareRep === '__none' ? !repsOf(x).length : repsOf(x).includes(exhUi.shareRep));
  if(exhUi.shareCat) l = l.filter(x => exhUi.shareCat === '__none' ? !exhCategory(x).list.length : exhCategory(x).list.includes(exhUi.shareCat));
  return l;
}

/* ── 묶음 ── 필터를 누르지 않아도 할 일이 보이게 한 표를 셋으로 나눈다(위에서부터 먼저 할 것)
   follow  팔로업 필요     followOf(새 신청서·새 추가 요청·처리 안 한 받은 메일)가 하나라도 있으면
   todo    빠진 서류·미입금 그 밖에 진행 4칸(신청서·인보이스·세금계산서·입금) 중 «완료» 아닌 칸이 있으면 — 입금 칸이 미입금·부분 입금을 맡는다
   done    다 됨           진행 4칸이 모두 완료(취소 기업도 여기, 취소는 줄에 «취소» 표시)
   빠진 데이터 배지(영업 담당·부스 종류 등)는 줄에 그대로 보이고 묶음을 가르지 않는다 — 서류·돈이 끝난 기업이 «담당 없음» 하나로 위에 남지 않게 */
const stepDone = (x, k) => cellState(x, stepOf(k)).state === 'done';
const missSteps = (x) => SHARE_STEPS.filter(k => !stepDone(x, k));
function groupOf(x){
  if(followOf(x).length) return 'follow';
  if(!isOff(x) && missSteps(x).length) return 'todo';
  return 'done';
}
/* 새로 온 순 — 팔로업 묶음은 처리 안 한 접수·메일이 들어온 때, 나머지는 마지막으로 받은 것(접수·받은 메일·신청서 날짜) */
const day = (v) => String(v || '').trim();
function recentOf(x, onlyOpen){
  const apps = onlyOpen ? openApps(x) : appsFor(x.id);
  const mails = onlyOpen ? [...logsFor(x.id).filter(isPending), ...openInquiriesFor(x.id)] : logsFor(x.id).filter(isInbound);
  return [...apps.map(a => day(a.received_at)), ...mails.map(l => day(l.ts)), onlyOpen ? '' : day(x.app_received_at)]
    .reduce((m, v) => v > m ? v : m, '');
}
const GROUPS = [
  { k: 'follow', l: '팔로업 필요', tip: '새 신청서·새 추가 요청·처리 안 한 받은 메일 — 신청서 탭 «반영 완료», 메일 «✓ 처리 완료»로 빠져요', empty: '지금 팔로업할 곳이 없어요' },
  { k: 'todo', l: '빠진 서류·미입금', tip: '신청서·인보이스·세금계산서·입금 중 아직 안 끝난 칸이 있는 기업', empty: '빠진 서류·미입금 없음' },
  { k: 'done', l: '다 됨', tip: '신청서·인보이스·세금계산서·입금이 모두 끝난 기업', empty: '아직 다 끝난 곳이 없어요' },
];
/* «리스트에서 뺌» 필터에서는 할 일로 나누지 않고 한 묶음 — «다 됨»에 두면 일이 끝난 기업으로 읽힌다 */
const REMOVED_GROUP = [{ k: 'done', l: REMOVED_LABEL, tip: '참가기업으로 세지 않는 기업 — 열어서 «리스트로 되돌리기»', empty: '뺀 기업이 없어요' }];
const groupsNow = () => exhUi.exhFilter === 'removed' ? REMOVED_GROUP : GROUPS;
function groupRows(list){
  const g = { follow: [], todo: [], done: [] };
  list.forEach(x => g[groupOf(x)].push(x));
  Object.entries(g).forEach(([k, l]) => {
    const r = new Map(l.map(x => [x.id, recentOf(x, k === 'follow')]));
    l.sort((a, b) => r.get(b.id).localeCompare(r.get(a.id)));   // 같은 날짜는 원래 순서(정렬은 안정)
  });
  return g;
}
/* 묶음 머리 한 줄 요약 — 무엇 때문에 이 묶음인지 */
function groupSub(k, l){
  if(!l.length) return '';
  if(k === 'follow') return ['app', 'add', 'mail'].map(t => [t, l.filter(x => followOf(x).some(v => v.k === t)).length]).filter(([, c]) => c)
    .map(([t, c]) => `${{ app: '새 신청서', add: '새 추가 요청', mail: '새 메일' }[t]} ${c}`).join(' · ');
  if(k === 'todo') return SHARE_STEPS.map(st => [st, l.filter(x => !stepDone(x, st)).length]).filter(([, c]) => c)
    .map(([st, c]) => `${{ app_received_at: '신청서', 'calc:invoice': '인보이스', 'calc:tax': '세금계산서', 'calc:payment': '입금' }[st]} 안 됨 ${c}`).join(' · ');
  return '';
}
const groupHead = (gr, l) => `<div class="xs-grp-h"><span class="xs-grp-l">${gr.l}</span><span class="xs-grp-n">${l.length}곳</span><span class="xs-grp-s">${escapeHtml(groupSub(gr.k, l))}</span>${
  l.length > 1 ? `<span class="xs-grp-o" title="${gr.k === 'follow' ? '처리 안 한 접수·메일이 들어온 때' : '마지막으로 받은 접수·메일·신청서 날짜'}">새로 온 순</span>` : ''}</div>`;
export function scrollShareGroup(k){
  document.getElementById(`xs-grp-${k}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

/* ── 숫자 카드 ── 참가 취소는 뺀 기업 기준(진행 단계 칩과 같은 분모). 누르면 그 묶음으로 스크롤만(거르지 않는다) */
function statsHtml(all){
  const N = all.length;
  const done = (key) => all.filter(x => cellState(x, stepOf(key)).state === 'done').length;
  const sent = all.filter(x => liveInvoices(x.id).some(i => i.sent_at)).length;
  const paid = all.filter(x => ['paid', 'settled'].includes(settleState(x).state)).length;
  const part = all.filter(x => settleState(x).state === 'partial').length;
  const iss = all.filter(SHARE_FILS.issue).length, gap = all.filter(SHARE_FILS.gap).length;
  const cx = cancelledExhibitors(exhEvent).length;
  const nDone = all.filter(x => groupOf(x) === 'done').length;
  const fol = all.filter(SHARE_FILS.follow);
  const folSub = ['app', 'add', 'mail'].map(k => [k, fol.filter(x => followOf(x).some(v => v.k === k)).length])
    .filter(([, c]) => c).map(([k, c]) => `${{ app: '신청', add: '추가', mail: '메일' }[k]} ${c}`).join(' · ');
  const pct = (n) => N ? Math.round(n / N * 100) : 0;
  const card = ({ l, n, of, sub, cls = '', go = '', tip = '' }) => `<div class="xs-kpi${cls ? ' ' + cls : ''}${go ? ' xs-kpi-go' : ''}"${
      go ? ` role="button" tabindex="0" onclick="scrollShareGroup('${go}')" title="${escAttr(tip)}"` : ''}>
    <div class="xs-kpi-l">${l}</div>
    <div class="xs-kpi-n">${n}${of !== undefined ? `<small>/${of}</small>` : ''}</div>
    ${of !== undefined ? `<div class="xs-bar"><i style="width:${pct(n)}%"></i></div>` : ''}
    <div class="xs-kpi-s">${sub || '&nbsp;'}</div></div>`;
  const a = done('app_received_at'), i = done('calc:invoice'), t = done('calc:tax');
  return `<div class="sec"><div class="xs-kpis">
    ${card({ l: '팔로업 필요', n: fol.length, sub: folSub || '새로 들어온 것 없음', cls: fol.length ? 'xs-nw' : '', go: 'follow', tip: '누르면 «팔로업 필요» 묶음으로' })}
    ${card({ l: '참가사', n: N, sub: `다 됨 ${nDone}${cx ? ` · 취소 ${cx} 제외` : ''}`, go: 'done', tip: '누르면 «다 됨» 묶음으로' })}
    ${card({ l: '신청서', n: a, of: N, sub: `${pct(a)}% · 없음 ${N - a}`, go: 'todo', tip: '누르면 «빠진 서류·미입금» 묶음으로' })}
    ${card({ l: '인보이스', n: i, of: N, sub: `${pct(i)}% · 발송 ${sent}`, go: 'todo', tip: '누르면 «빠진 서류·미입금» 묶음으로' })}
    ${card({ l: '세금계산서', n: t, of: N, sub: `${pct(t)}%`, go: 'todo', tip: '누르면 «빠진 서류·미입금» 묶음으로' })}
    ${card({ l: '입금 완납', n: paid, of: N, sub: `부분 입금 ${part}`, go: 'todo', tip: '누르면 «빠진 서류·미입금» 묶음으로' })}
    ${card({ l: '특이사항', n: iss, sub: '있는 기업 · 줄마다 주황', cls: 'xs-am' })}
    ${card({ l: '빠진 데이터', n: gap, sub: '있는 기업 · 줄마다 빨강', cls: 'xs-re' })}
  </div></div>`;
}

/* 칩 줄 — 상태 칩은 묶음이 대신하고, 사람·분야로 좁히는 두 개만 남긴다(PC에서도 접지 않는다) */
function chipsHtml(base, shown){
  const reps = [...new Set(base.flatMap(repsOf))].sort((a, b) => a.localeCompare(b, 'ko'));
  const noRep = base.filter(x => !repsOf(x).length).length;
  const cats = [...new Set(base.flatMap(x => exhCategory(x).list))].sort((a, b) => a.localeCompare(b, 'ko'));
  const noCat = base.filter(x => !exhCategory(x).list.length).length;
  const sel = (fn, cur, head, opts) => `<select class="xs-chip xs-sel${cur ? ' on' : ''}" onchange="${fn}(this.value)" title="${head}">
    <option value="">${head} 전체</option>${opts.map(([v, l]) => `<option value="${escAttr(v)}"${cur === v ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`;
  const tag = exhUi.shareTag ? `<button class="xs-chip on" onclick="setShareTag('')">${escapeHtml(TAG_LABEL[exhUi.shareTag] || exhUi.shareTag)} ✕</button>` : '';
  return `<div class="sec sec-bar xs-chips">
    ${sel('setShareRep', exhUi.shareRep, '담당 영업', [...reps.map(r => [r, r]), ...(noRep ? [['__none', `담당 없음 (${noRep})`]] : [])])}
    ${sel('setShareCat', exhUi.shareCat, '카테고리', [...cats.map(c => [c, c]), ...(noCat ? [['__none', `카테고리 없음 (${noCat})`]] : [])])}
    ${tag}
    <span class="xs-legend"><i class="xs-sw xs-is"></i>특이사항 <i class="xs-sw xs-gap"></i>빠진 데이터 <i class="xs-sw xs-sw-new"></i>새로 = 처리 전</span>
    <span class="xs-chips-gap"></span>
    <span class="xs-count">${shown.length === base.length ? `${base.length}곳` : `<b>${shown.length}곳</b> / ${base.length}곳`}</span>
  </div>`;
}

function nameCell(x){
  const off = isOff(x);
  const nm = exhNames(x);
  const sp = x.grade && x.grade !== 'Exhibitor';
  return `<td class="xs-nm"><div class="xs-nm-h"><span class="xs-nm-ko${off ? ' off' : ''}" title="${escAttr(nm.ko)}">${escapeHtml(nm.ko)}</span>${
    off ? `<span class="xs-pill xs-pill-cx">${isRemoved(x) ? REMOVED : '취소'}</span>` : ''}${sp ? `<span class="xs-pill">${escapeHtml(x.grade)}</span>` : ''}${
    isBookOnly(x) ? `<span class="xs-pill">${BOOK_ONLY_LABEL}</span>` : ''}</div>${
    nm.en ? `<div class="xs-sub xs-ell">${escapeHtml(nm.en)}</div>` : ''}${followLine(x, true)}</td>`;
}

const SHARE_STEPS = ['app_received_at', 'calc:invoice', 'calc:tax', 'calc:payment'];
const STEP_HEAD = { app_received_at: '신청서', 'calc:invoice': '인보이스', 'calc:tax': '세금계산서', 'calc:payment': '입금' };

/* PC 표 — 자주 보는 칸(신청서·인보이스·세금계산서·입금·비품·특이사항)을 앞에, 참고 칸(금액·부스·받은 것·메모·담당)을 뒤에 */
function tableHtml(g){
  const row = (x) => {
    const rep = salesRepOf(x);
    const memo = exhMemoText(x);
    const tags = tagsOf(x);
    return `<tr class="${isOff(x) ? 'xs-off' : ''}" onclick="openExhDr('${escAttr(x.id)}')">
      ${applyCell(x)}
      ${nameCell(x)}
      ${SHARE_STEPS.map(k => stepCell(x, k)).join('')}
      <td class="xs-c" title="비품 줄·반영 안 한 추가 신청 — 누르면 신청서 탭" onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','apply')">${equipBadge(x)}</td>
      <td class="xs-tags">${tags ? `<div class="xs-tags-w">${tags}</div>` : DASH}</td>
      ${moneyCell(x)}
      ${boothCell(x)}
      <td class="xs-memo"${memo ? ` title="${escAttr(memo)}"` : ''}><div class="xs-got-row">${gotItems(x)}</div>${memo ? `<div class="xs-memo-t">${escapeHtml(memo)}</div>` : ''}</td>
      <td class="xs-rep">${rep ? escapeHtml(rep) : DASH}</td>
    </tr>`;
  };
  return `<div class="sec-rows"><div class="tw xs-tw"><table class="xs-tbl"><thead><tr>
      <th class="xs-r" title="등록된 순서 — 협력사·취소·뺀 기업은 번호가 없어요">신청순</th>
      <th>기업</th>
      ${SHARE_STEPS.map(k => `<th class="xs-c" title="${k === 'app_received_at' ? '접수 이력이 정해요 — 누르면 신청서 탭' : '기록 또는 직접 체크 — 옆 상자는 진행 탭과 같은 칸'}">${STEP_HEAD[k]}</th>`).join('')}
      <th class="xs-c">비품</th>
      <th title="주황 = 특이사항(알고 있을 것) · 빨강 테두리 = 빠진 데이터(채울 칸)">특이사항 · 빠진 데이터</th>
      <th class="xs-r">청구 / 입금</th><th>부스 · 카테고리</th>
      <th title="체크: 진행 탭 «매뉴얼 회신»·프로그램북 탭 «자료 수신»과 같은 칸 · 글: 진행 탭 «기타 › 메모»">받은 것 · 진행 메모</th><th>영업 담당</th>
    </tr></thead>${groupsNow().map(gr => `<tbody class="xs-grp-b xs-grp-${gr.k}">
      <tr class="xs-grp" id="xs-grp-${gr.k}"><td colspan="12" title="${escAttr(gr.tip)}">${groupHead(gr, g[gr.k])}</td></tr>
      ${g[gr.k].length ? g[gr.k].map(row).join('') : `<tr class="xs-grp-0"><td colspan="12">${gr.empty}</td></tr>`}</tbody>`).join('')}</table></div></div>`;
}

/* 휴대폰 — 기업 하나에 카드 하나: 이름·담당 → 진행 4칸(같은 폭 네 칸) → 비품·받은 것·금액 한 줄 → 배지 → 메모 */
function cardsHtml(g){
  const card = (x) => {
    const rep = salesRepOf(x);
    const memo = exhMemoText(x);
    const s = settleState(x);
    const tags = tagsOf(x);
    const b = boothQtyInfo(x);
    const nm = exhNames(x);
    const off = isOff(x);
    const meta = [b.actual ? `${b.actual}부스${b.differs ? `(청구 ${b.billed})` : ''}` : '부스 —', x.booth_type, exhCategory(x).list.join(' · ')].filter(Boolean).map(escapeHtml).join(' · ');
    const lbl = { app_received_at: '신청서', 'calc:invoice': '인보이스', 'calc:tax': '계산서', 'calc:payment': '입금' };
    return `<div class="xs-card${off ? ' xs-off' : ''}" onclick="openExhDr('${escAttr(x.id)}')">
      <div class="xs-card-h">${followMark(x)}<span class="pill p-gray" title="신청순">${escapeHtml(x.apply_order || '-')}</span><span class="xs-nm-ko${off ? ' off' : ''}">${escapeHtml(nm.ko)}</span>${
        off ? `<span class="xs-pill xs-pill-cx">${isRemoved(x) ? REMOVED : '취소'}</span>` : ''}${x.grade && x.grade !== 'Exhibitor' ? `<span class="xs-pill">${escapeHtml(x.grade)}</span>` : ''}${
        isBookOnly(x) ? `<span class="xs-pill">${BOOK_ONLY_LABEL}</span>` : ''}
        <span class="xs-card-rep">${rep ? escapeHtml(rep) : '담당 —'}</span></div>
      <div class="xs-sub xs-ell">${meta}</div>${followLine(x)}
      <div class="xs-card-st">${SHARE_STEPS.map(k => `<div class="xs-card-s"${k === 'app_received_at' ? ` onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','apply')"` : ''}>
        <div class="xs-card-l">${lbl[k]}</div>${stepInner(x, k)}</div>`).join('')}</div>
      <div class="xs-card-row">
        <span class="xs-card-k">비품</span>${equipBadge(x)}
        <span class="xs-card-amt xs-num">${s.billed ? `${fmtMoney(s.billed, s.cur)}<small>입금 ${s.paid ? fmtMoney(s.paid, s.cur) : '—'}</small>` : '청구 —'}</span>
      </div>
      <div class="xs-card-got"><span class="xs-card-k">받은 것</span>${gotItems(x)}</div>
      ${tags ? `<div class="xs-card-tags">${tags}</div>` : ''}
      ${memo ? `<div class="xs-memo-t">${escapeHtml(memo)}</div>` : ''}
    </div>`;
  };
  return `<div class="sec-rows xs-cards">${groupsNow().map(gr => `<div class="xs-grp xs-grp-c xs-grp-${gr.k}" id="xs-grp-${gr.k}" title="${escAttr(gr.tip)}">${groupHead(gr, g[gr.k])}</div>
    ${g[gr.k].length ? g[gr.k].map(card).join('') : `<div class="xs-grp-0">${gr.empty}</div>`}`).join('')}</div>`;
}

export function renderShareView(list, all){
  const base = baseList(list);
  const shown = applyShareFil(base);
  const g = groupRows(shown);
  const body = isMobile() ? cardsHtml(g) : tableHtml(g);
  return statsHtml(all) + chipsHtml(base, shown) + body;
}
/* ── 연락처 보기 — 기업마다 담당자 이름·직함·메일·전화(마스터DB에 이어진 사람은 그 값) ── */
export function renderContactView(list){
  const rows = list.map(x => {
    const cs = exhContacts(x);
    const nm = exhNames(x).ko;
    if(!cs.length) return `<tr onclick="openExhDr('${escAttr(x.id)}')"><td class="xs-nm">${escapeHtml(nm)}</td><td colspan="5"><span class="xs-dash">담당자 —</span></td></tr>`;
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
window.scrollShareGroup = scrollShareGroup;
