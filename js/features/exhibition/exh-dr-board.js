/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-dr-board.js — 상세 › 신청항목 맨 위 «한눈에 보기»(읽기 전용, 오너 1안 2026-12-16)

   값은 한 곳에서만 넣는다 — 여기에는 입력 칸도 체크도 두지 않는다. 칸을 누르면 그 값을 넣는 자리로 갈 뿐이다.
   완료·주의 판정은 진행 단계(cellState)를 그대로 쓴다 — 따로 계산하면 기업리스트와 다른 말을 하게 된다.
═══════════════════════════════════════════════════════════════ */
import { STEPS, bookMissing, boothTypeText, cellState, isBookOnly, isNoBooth } from '../../modules/exh-tab.js';
import { appsFor, liveItemsFor, openAppFor, taxInvoicesFor } from '../../state.js';
import { boothNoText } from '../../domain/exh-done.js';
import { boothKindOf } from '../../domain/booth-kind.js';
import { escapeHtml } from '../../utils.js';
import { boothQtyInfo, fmtMoney, invoiceGap, liveInvoices, settleState } from './exh-calc.js';

const ST = { done: ['완료', 'done'], part: ['진행 중', 'part'], warn: ['확인', 'warn'], todo: ['아직', 'todo'], na: ['해당 없음', 'na'] };
const won = (rows) => {
  const by = {};
  rows.forEach(r => { const c = r.currency || 'KRW'; by[c] = (by[c] || 0) + (Number(String(r.amount ?? '').replace(/[^0-9.-]/g, '')) || 0); });
  return Object.entries(by).filter(([, v]) => v).map(([c, v]) => fmtMoney(v, c)).join(' + ');
};

/* [이름, 단계 키, 값 한 줄, 넣는 자리(탭, 탭 안 제목), 상태 글] */
function boardRows(x){
  const items = (cat) => liveItemsFor(x.id).filter(i => (i.category || '') === cat);
  const apps = appsFor(x.id), invs = liveInvoices(x.id), s = settleState(x), gap = invoiceGap(x.id);
  const eq = items('equip'), gr = items('graphic').filter(i => !['booth', 'booth-exc'].includes(String(i.origin || '')));
  const q = boothQtyInfo(x), miss = bookMissing(x), self = boothKindOf(x.booth_type) === 'self';
  const book = ['프로그램북', 'directory_received_at', `${x.directory_received_at ? '자료 받음 · ' : ''}${miss.length ? `빈 칸 ${miss.length}개 — ${miss.join(', ')}` : '게재 정보 다 채움'}`, 'book'];
  if(isBookOnly(x)) return [book];
  return [
    ['신청서', 'app_received_at', [x.app_received_at && String(x.app_received_at).slice(0, 10), apps.length && `접수 ${apps.length}건`, openAppFor(x.id) && '반영 중 있음'].filter(Boolean).join(' · ') || '받은 기록 없음', 'apply', '신청서 접수 이력'],
    ['부스', 'booth_confirmed_at', [boothTypeText(x.booth_type) || '타입 미지정', q.actual && !isNoBooth(x) && `${q.actual}부스${q.differs ? `(청구 ${q.billed})` : ''}`,
      !isNoBooth(x) && (x.booth_no ? `번호 ${x.booth_no}` : boothNoText(x))].filter(Boolean).join(' · '), 'progress', '부스 배정'],
    self ? ['부스 도면', 'calc:design', x.booth_design_received_at ? `받은 날 ${x.booth_design_received_at}` : '도면 받기 전', 'progress', '현장']
         : ['기본 시공', 'calc:base', '간판·벽면 그래픽', 'progress', '기본 시공'],
    ['비품', 'calc:equip', eq.length ? `${eq.length}종 · ${won(eq) || '금액 없음'}` : '신청 없음', 'apply', '등록된 비품'],
    ['그래픽', 'calc:graphic', gr.length ? `${gr.length}건 · 파일 받음 ${gr.filter(i => i.received_at).length}/${gr.length}` : x.graphic_ordered_at ? '주문일만 있음' : '신청 없음', 'graphic'],
    ['인보이스', 'calc:invoice', invs.length ? `${invs.length}장 · ${won(invs)}${gap ? ` · 차액 ${gap.diff > 0 ? '+' : '−'}${fmtMoney(Math.abs(gap.diff), gap.cur)}` : ''}` : '발행 전', 'apply', '인보이스'],
    ['입금', 'calc:payment', s.billed ? `${fmtMoney(s.paid, s.cur)} / ${fmtMoney(s.billed, s.cur)}` : '청구할 항목 없음', 'billing'],
    ['세금계산서', 'calc:tax', (() => { const t = taxInvoicesFor(x.id).filter(v => v.status !== 'void'); return t.length ? `${t.length}건 · ${won(t) || '금액 없음'}` : '발행 기록 없음'; })(), 'billing', '세금계산서'],
    book,
  ];
}

export function applyBoard(x){
  const rows = boardRows(x).map(([label, key, val, tab, sec = '']) => {
    const c = cellState(x, STEPS.find(s => s.key === key));
    /* 인보이스는 «나갔나»만 보는 단계라 신청이 바뀌어도 완료다 — 차액이 있으면 여기서는 ✓를 달지 않는다 */
    if(key === 'calc:invoice' && c.state === 'done' && invoiceGap(x.id)) return { label, val, tab, sec, st: 'warn', why: '다시 발행' };
    return { label, val, tab, sec, st: c.state, why: c.state === 'done' || c.state === 'na' ? '' : c.text || '' };
  });
  const live = rows.filter(r => r.st !== 'na'), done = live.filter(r => r.st === 'done').length;
  return `<div class="xb" id="exh-board">
    <div class="xb-h"><b>한눈에 보기</b><span class="pill ${done === live.length ? 'p-green' : 'p-gray'}">완료 ${done}/${live.length}</span>
      <span>보기만 해요 — 누르면 입력하는 자리로 갑니다</span></div>
    <div class="xb-g">${rows.map(r => `<button type="button" class="xb-c xb-${ST[r.st][1]}" onclick="goExhBoard('${r.tab}','${r.sec}')"
      title="${escapeHtml(`${r.label} — ${r.val}${r.why ? ` (${r.why})` : ''}`)}">
      <span class="xb-l">${r.label}<i>${r.st === 'done' ? '✓ ' : ''}${escapeHtml(r.why || ST[r.st][0])}</i></span>
      <span class="xb-v">${escapeHtml(r.val)}</span></button>`).join('')}</div>
  </div>`;
}

/* 그 탭을 열고 그 단락까지 내린다 — 값은 바꾸지 않는다 */
export function goExhBoard(tab, sec){
  if(tab !== 'apply') window.switchExhDT(tab);
  const body = document.getElementById('exh-drbd');
  const el = sec && [...(body?.querySelectorAll('.sct') || [])].find(e => e.textContent.trim().startsWith(sec));
  if(el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); else if(body) body.scrollTop = 0;
}
window.goExhBoard = goExhBoard;
