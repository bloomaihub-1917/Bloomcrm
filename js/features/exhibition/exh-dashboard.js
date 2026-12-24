/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-dashboard.js — 전시 대시보드
   (modules/exh-tab.js에서 떼어 냈다. 이 파일은 그 탭의 도우미를 쓰지만 탭은 이 파일을
    import하지 않는다 — 화면의 onclick(window)으로만 부른다. 그래서 고리가 생기지 않는다.
    window에 거는 것은 맨 아래, 이 파일을 읽는 것은 app.js.)
═══════════════════════════════════════════════════════════════ */

import { BOOK_ONLY_LABEL } from '../../domain/exh-scope.js';
import { boothNoText } from '../../domain/exh-done.js';
import { unent } from '../../modules/audit-describe.js';
import { exhMailSteps } from '../../modules/exh-mail.js';
import { isStale, isUnread, mailCardHtml } from '../../shared/mail/mail-mark.js';
import { auditLog, exhEvent, invoicesFor, logsFor, openInquiriesFor, taxInvoicesFor } from '../../state.js';
import { escAttr, escapeHtml, leftPill, td, isMobile } from '../../utils.js';
import { GRAPHIC_STAGES, isOff, offLabel, boothQtyInfo, TAX_STAGES, billableItems, billedAmount, billedByCategory, currencyOf, daysSince, eventDeadlines, fmtMoney, money, num, paidAmount, settleByCurrency, settleState, stageAge, stageOf, taxNeed } from './exh-calc.js';
import { exhUi } from './exh-ui.js';
import { DUE_STEPS, DUE_TAB, STEPS, applyCell, bookOnlyTip, boothAlertHtml, boothTypes, cancelledExhibitors, cellState, countBy, dueInfo, exhSummary, exhContacts, exhFollowOf, exhNames, gradeCls, isBookOnly, isReturning, onsiteAddCard, prevOrgKeys, progressBar, progressOf, rawCellState, recordState, setBoothTypeFil, setStepFil, shortCell, toggleStepWarn } from '../../modules/exh-tab.js';
import { openExhCfg } from './exh-settings-modal.js';
import { exhMemoCell, exhMemoLine } from './exh-memo.js';   // 참가사 메모(진행 탭 «기타 › 메모») — 표 칸·카드 줄

/* ══════════════════════════════════════════
   대시보드 — 기업 하나하나가 아니라 행사 전체를 본다.
   "어디까지 왔나 / 돈은 얼마나 들어왔나 / 오늘 뭘 처리해야 하나" 세 가지에 답한다.
══════════════════════════════════════════ */
/* 단계 완료 수 — 해당 없는 기업(na)은 분모에서 뺀다.
   부스 도면은 독립부스에만, 그래픽은 주문한 곳에만 해당한다. 전체를 분모로
   두면 51곳 중 18곳짜리 단계가 영영 "0/51"로 남아 늘 밀린 것처럼 보인다. */
/* 집계 알약 하나 — 지금 걸려 있는 쪽을 색과 꼬리표로 알린다 */
function stepPill(s, t){
  const on = exhUi.stepFil && exhUi.stepFil.key === s.key;
  const label = escapeHtml(s.label.replace(/<br>/g, ''));
  const cls = on ? (exhUi.stepFil.mode === 'done' ? 'p-blue' : 'p-amber')
    : t.n === t.of ? 'p-green' : 'p-gray';
  const tip = on ? (exhUi.stepFil.mode === 'done' ? '완료한 곳만 보는 중 — 한 번 더 누르면 미완료만'
    : '미완료만 보는 중 — 한 번 더 누르면 전체') : '눌러서 완료한 곳만 보기';
  return `<button class="pill ${cls}" title="${escapeHtml(tip)}"
    style="border:0;cursor:pointer;font:inherit" onclick="setStepFil('${escAttr(s.key)}')">${label} ${
    on ? (exhUi.stepFil.mode === 'done' ? `${t.n}곳` : `${t.of - t.n}곳`) : `${t.n}/${t.of}`}${
    on ? `<span style="margin-left:3px">${exhUi.stepFil.mode === 'done' ? '완료' : '미완료'} ✕</span>` : ''}</button>`;
}

/* 진행 칩 묶음 — 기업리스트 위에 있던 것을 «필터 ▾» 판(exh-tab.js exhFilterChipsHtml)이 그린다(레이아웃 2단계).
   칩·onclick(setStepFil·toggleQtyDiffFil)·숫자는 전과 같다 */
function stepFilterPillsHtml(all){
  const steps = STEPS.map(s => ({ step: s, ...stepTally(all, s) })).filter(s => s.of).map(s => stepPill(s.step, s)).join('');
  const n = all.filter(x => boothQtyInfo(x).differs).length;
  const qty = n || exhUi.qtyDiffFil ? `<button class="pill ${exhUi.qtyDiffFil ? 'p-amber' : 'p-gray'}" style="border:0;cursor:pointer;font:inherit"
    title="청구 부스 수가 실제 부스 수와 다른 기업만 보기" onclick="toggleQtyDiffFil()">청구≠실제 ${n}곳${exhUi.qtyDiffFil ? ' ✕' : ''}</button>` : '';
  return steps + qty;
}
window.stepFilterPillsHtml = stepFilterPillsHtml;   // 탭(exh-tab.js)이 window로 부른다

export function stepTally(all, step){
  const live = all.filter(x => cellState(x, step).state !== 'na');
  return { n: live.filter(x => cellState(x, step).state === 'done').length, of: live.length };
}

/* all = 진행 중인 기업 전부(취소·뺀 곳 제외) — 단계별 진행·처리 필요·메일·최근 변경은 이것으로 본다(할 일은 신청 중 기업·협력사에도 있다).
   sum = summaryExhibitors(행사) — 참가기업 수·«부스 현황»·«정산 현황»·미수금은 부스 참여 기업(sum.list)만 센다(오너 12-17, 요약 맨 위와 같은 명단) */
function renderDashboard(all, sum){
  if(!all.length) return '';
  const n = all.length;
  const S = sum ? sum.list : all;
  const inS = new Set(S.map(x => x.id));

  // 정산은 통화별로 따로 집계한다 — 섞어서 더하면 안 되는 값이다
  const cash = {};
  const byState = {};
  const overdue = [], attention = [];
  all.forEach(x => {
    const s = settleState(x);
    if(inS.has(x.id)) byState[s.state] = (byState[s.state] || 0) + 1;
    /* 통화마다 따로 센다 — 주 통화(settleState)만 보면 원화·달러가 섞인 기업의 다른 통화 몫
       (포트리아·카탈란트의 원화 비품, 프리시전·PSI의 달러 항목)이 미수금에서 빠졌다.
       «완납 처리»한 곳은 잔액 0(settleByCurrency) — 정산 탭과 같은 기준 */
    if(inS.has(x.id)) Object.entries(settleByCurrency(x.id)).forEach(([cur, v]) => {
      if(!v.billed) return;
      const m = cash[cur] || (cash[cur] = { billed:0, paid:0, due:0, n:0 });
      m.billed += v.billed; m.paid += v.paid; m.n++;
      m.due += v.balance;
    });
    if(s.overdue && s.balance > 0) overdue.push({ x, s });
    const noAmt = invoicesFor(x.id).some(i => i.status !== 'void' && String(i.amount ?? '').trim() === '');
    /* 통화가 섞인 건 처리 필요에 넣지 않는다. 인보이스는 원화로 받고 엑스렌탈은
       해외 카드로 결제하는 경우가 있어 정상이다 — 매번 처리하라고 띄우면 정작
       할 일이 묻힌다. 섞여 있다는 사실은 정산 탭과 체크리스트에 그대로 보인다. */
    if(s.state === 'over' || noAmt){
      attention.push({ x, why: s.state === 'over' ? ('초과 입금 ' + fmtMoney(-s.balance, s.cur))
        : '인보이스 금액 미입력' });
    }
    /* 못 받은 돈 중에는 세금계산서가 없어서 못 받는 것이 섞여 있다. 선발행이
       곧 청구라 «아직 안 한 일»이 아니라 이쪽이 막고 있는 일이다. 완납 뒤
       사후 발행은 여기 올리지 않는다 — 돈은 이미 들어왔고, 단계별 진행에
       숫자로 남는다. */
    const tn = taxNeed(x);
    if(tn.kind === 'pre')   attention.push({ x, why: '세금계산서 ' + tn.why + ' — 발행해야 입금됩니다' });
    if(tn.kind === 'check') attention.push({ x, why: '입금 결제 수단이 안 적혀 세금계산서 발행 여부를 못 정해요' });
  });
  overdue.sort((a, b) => daysSince(b.s.due) - daysSince(a.s.due));

  /* 마감이 걸린 단계 중 아직 못 끝낸 것. 지난 것만 "처리 필요"에 올린다 —
     아직 남은 건 재촉할 일이 아니라 단계별 진행에서 날짜로만 보여준다. */
  /* 요청해 두고 못 받은 단계 — 기다린 만큼 기다렸으면 리마인더가 우리 일이다(follow-up.js).
     요청한 단계는 마감 지남(dueMiss)으로 따로 세지 않는다 — 리마인더 하나로 본다 */
  const remind = [], asked = new Set();
  const mSteps = exhMailSteps(exhEvent);
  all.forEach(x => mSteps.forEach(s => {
    const f = exhFollowOf(x, s);
    if(!f) return;
    asked.add(`${x.id}|${s.due}`);
    if(f.state === 'nudge') remind.push({ x, s, f });
  }));
  remind.sort((a, b) => b.f.since - a.f.since);

  const dueMiss = [];
  DUE_STEPS.forEach(([key, label]) => {
    const d = dueInfo(key, exhEvent);
    if(!d || d.days >= 0) return;
    const st = STEPS.find(s => s.key === key);
    if(!st) return;
    all.forEach(x => {
      /* «처리 필요»는 재촉 목록이라 기록만 본다 — 입금을 직접 체크만 하고 기록이 없으면 그대로 남는다(리뷰 12-11) */
      const c = recordState(x, st);
      if(c.state === 'done' || c.state === 'na') return;
      if(asked.has(`${x.id}|${key}`)) return;
      dueMiss.push({ x, label, days: -d.days, date: d.date, tab: DUE_TAB[key] || 'progress' });
    });
  });
  dueMiss.sort((a, b) => b.days - a.days);

  const openInq = [];
  all.forEach(x => openInquiriesFor(x.id).forEach(l => openInq.push({ x, l })));
  openInq.sort((a, b) => String(a.l.ts || '').localeCompare(String(b.l.ts || '')));

  /* 세금계산서·그래픽에서 지금 우리가 움직여야 하는 건. 남에게 넘겨 둔 건
     (재무팀·그래픽팀 확인 중)은 여기 넣지 않는다 — 재촉은 해도 처리는
     우리 손을 떠나 있어서, 섞어 두면 정작 내가 할 일이 묻힌다. */
  const myTurn = [];
  all.forEach(x => {
    [['graphic_stage', GRAPHIC_STAGES, '그래픽']]
      .forEach(([f, defs, label]) => {
        const st = stageOf(defs, x[f]);
        if(st.who !== 'us') return;
        myTurn.push({ x, label, st, days: stageAge(x, defs, f) });
      });
    // 세금계산서는 여러 장일 수 있어 exhibitor_tax_invoices 각 줄을 본다
    taxInvoicesFor(x.id).filter(t => t.status !== 'void').forEach(t => {
      const st = stageOf(TAX_STAGES, t.stage);
      if(st.who !== 'us') return;
      myTurn.push({ x, label: '세금계산서', st, days: st.at && t[st.at] ? daysSince(t[st.at]) : null });
    });
  });
  myTurn.sort((a, b) => (b.days || 0) - (a.days || 0));

  /* 남에게 넘겨 둔 건 — 오래 머물면 재촉해야 하니 따로 센다 */
  const waiting = [];
  all.forEach(x => {
    [['graphic_stage', GRAPHIC_STAGES, '그래픽']]
      .forEach(([f, defs, label]) => {
        const st = stageOf(defs, x[f]);
        if(st.who !== 'team') return;
        waiting.push({ x, label, st, days: stageAge(x, defs, f) });
      });
    taxInvoicesFor(x.id).filter(t => t.status !== 'void').forEach(t => {
      const st = stageOf(TAX_STAGES, t.stage);
      if(st.who !== 'team') return;
      waiting.push({ x, label: '세금계산서', st, days: st.at && t[st.at] ? daysSince(t[st.at]) : null });
    });
  });
  waiting.sort((a, b) => (b.days || 0) - (a.days || 0));

  const avg = Math.round(all.reduce((s, x) => s + progressOf(x), 0) / n);
  /* 처리 안 한 받은 메일 — 담당자가 보낸 메일을 아무도 안 챙기면 놓친다(규칙은 mail-mark.js) */
  const inbox = [];
  // 처리 필요에는 3일 넘게 처리 안 한 받은 메일만 — 나머지는 «메일함» 카드
  all.forEach(x => logsFor(x.id).filter(isStale).forEach(l => inbox.push({ x, l })));
  inbox.sort((a, b) => String(a.l.ts || '').localeCompare(String(b.l.ts || '')));
  const todo = remind.length + openInq.length + overdue.length + attention.length + myTurn.length + dueMiss.length + inbox.length;
  const curs = Object.keys(cash).filter(c => cash[c].n);   // 상단 KPI(미수금)가 쓰는 값
  /* 미수금은 통화마다 따로 본다 — 원화와 달러를 더한 값으로 색을 정하면
     달러가 남았는데 원화 초과 입금에 묻혀 «다 받음»으로 보일 수 있다. */
  const dueAny = curs.some(c => cash[c].due > 0);

  const card = (label, value, sub, color) => `<div class="cosi" style="flex:1 1 128px">
    <div class="cosn" style="color:${color || 'var(--i1)'}">${value}</div>
    <div class="cosl">${label}</div>
    ${sub ? `<div style="font-size:var(--fs-9_5);color:var(--i5);margin-top:2px">${sub}</div>` : ''}</div>`;

  /* ── 돈이 어디까지 왔나 — 전체 → 청구 → 입금 ──

     전체는 신청된 금액 항목을 다 더한 것이고, 청구는 세금계산서를 발행한 금액,
     입금은 실제로 들어온 돈(환불 차감)이다. 세 숫자를 같은 자에 얹어 놓으면
     어디서 막혀 있는지가 길이로 보인다.

     세금계산서를 아직 몇 곳만 발행해서 청구가 입금보다 작을 수 있다. 그건 오류가
     아니라 사실이라 숨기지 않는다 — 대신 몇 곳 발행했는지를 옆에 적어, 작은
     숫자를 보고 계산이 틀렸다고 오해하지 않게 한다. */
  const money3 = (() => {
    const out = {};
    const put = (cur, key, v) => {
      if(!out[cur]) out[cur] = { 전체: 0, 청구: 0, 입금: 0, n: 0, taxN: 0 };
      out[cur][key] += v;
    };
    S.forEach(x => {
      billableItems(x.id).forEach(i => put(i.currency || 'KRW', '전체', num(i.amount)));
      const s = settleState(x);
      // 세금계산서는 이제 줄마다 통화를 갖는다(1:N 전환) — 각 줄 통화를 그대로 쓴다
      let taxTotal = 0;
      taxInvoicesFor(x.id).filter(t => t.status !== 'void').forEach(t => {
        const amt = num(t.amount);
        if(!amt) return;
        put(t.currency || 'KRW', '청구', amt);
        out[t.currency || 'KRW'].taxN++;
        taxTotal += amt;
      });
      // 입금도 통화마다 — 주 통화만 넣으면 섞인 기업의 다른 통화 입금이 «남은 금액»에 그대로 남았다
      Object.entries(settleByCurrency(x.id)).forEach(([cur, v]) => { if(v.paid) put(cur, '입금', v.paid); });
      if(s.billed || taxTotal) out[s.cur || 'KRW'].n++;
    });
    return out;
  })();

  const cashRow = (c) => {
    const m = money3[c];
    if(!m || !m.전체 && !m.청구 && !m.입금) return '';
    const base = Math.max(m.전체, m.청구, m.입금) || 1;   // 가장 긴 것을 100%로 삼는다
    const bar = (label, v, color, sub) => `
      <div style="display:flex;justify-content:space-between;align-items:baseline;font-size:var(--fs-11);margin-bottom:2px">
        <span style="color:var(--i4)">${label}${sub ? `<span style="color:var(--i5)"> ${sub}</span>` : ''}</span>
        <span style="font-weight:700;color:${color}">${escapeHtml(fmtMoney(v, c))}</span>
      </div>
      <div class="br" style="margin:0 0 7px">
        <div class="brt"><div class="brf" style="width:${Math.round(v / base * 100)}%;background:${color}"></div></div>
      </div>`;

    const rest = m.전체 - m.입금;
    /* 위 «미수금» 카드와 차이를 만드는 기업 — 카드는 기업별 (청구−입금)을 더하고 완납 처리한 곳은 빼지만,
       여기 «남은 금액»은 전체 항목 − 전체 입금이다. 두 계산이 기업마다 얼마나 갈리는지 보인다 */
    const gaps = [];
    S.forEach(x => {
      const v = settleByCurrency(x.id)[c];
      if(!v) return;
      const items = billableItems(x.id).filter(i => (i.currency || 'KRW') === c).reduce((a, i) => a + num(i.amount), 0);
      const restPart = items - v.paid;
      const d = Math.round((restPart - v.balance) * 100) / 100;
      if(Math.abs(d) < 0.005) return;
      const why = x.settled === 'yes' ? `완납 처리 (덜 받은 ${fmtMoney(v.billed - v.paid, c)})`
        : items !== v.billed ? `청구액(${fmtMoney(v.billed, c)})이 항목 합과 다름` : '';
      gaps.push({ x, d, why });
    });
    gaps.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    const gapHtml = gaps.length ? `<details style="margin-top:4px;font-size:var(--fs-10_5)">
        <summary style="cursor:pointer;color:var(--i4)">위 «미수금» 카드와 다른 까닭 — ${gaps.length}곳 · 차이 ${escapeHtml(fmtMoney(gaps.reduce((a, g) => a + g.d, 0), c))}</summary>
        ${gaps.map(g => `<div onclick="openExhDr('${escAttr(g.x.id)}','billing')" style="display:flex;gap:6px;padding:3px 0;cursor:pointer;border-top:1px solid var(--i7)">
          <span style="flex:0 0 40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700">${escapeHtml(exhNames(g.x).ko)}</span>
          <span style="flex:1;color:var(--i4)">${escapeHtml(g.why)}</span>
          <span style="flex:none;font-weight:700">${escapeHtml(fmtMoney(g.d, c))}</span></div>`).join('')}
      </details>` : '';
    return `<div style="margin-bottom:12px">
      <div style="font-size:var(--fs-10_5);color:var(--i4);margin-bottom:4px">${escapeHtml(c)} · ${m.n}곳</div>
      ${bar('전체 금액', m.전체, 'var(--i5)')}
      ${bar('청구한 금액', m.청구, 'var(--a)', `세금계산서 ${m.taxN}곳`)}
      ${bar('입금 완료', m.입금, 'var(--g)')}
      <div style="font-size:var(--fs-10_5);color:${rest > 0 ? 'var(--am)' : 'var(--g)'}">
        ${rest > 0 ? '남은 금액 ' + escapeHtml(fmtMoney(rest, c)) : '전액 입금'}</div>
      ${gapHtml}
    </div>`;
  };

  /* of는 그 단계에 해당하는 기업 수다. 부스 도면은 독립부스에만, 그래픽은
     주문한 곳에만 해당해서 전체(n)를 분모로 두면 영영 100%가 안 된다. */
  const stepRow = (label, done, warn, due, of = n, step = null, warnRows = []) => {
    const pct = of ? Math.round(done / of * 100) : 0;
    // 마감이 지났는데 다 못 끝냈으면 빨갛게, 남았으면 날짜만 조용히 붙인다
    const late = due && due.days < 0 && done < of;
    const open = step && exhUi.stepWarnOpen === step.key;
    /* 경고 숫자를 눌러 펼친 목록. 어느 기업인지, 왜 걸렸는지까지 적는다 —
       기업 이름만 있으면 열어 보기 전엔 무엇을 해야 할지 모른다. */
    const list = open && warnRows.length ? `<div style="margin:-2px 0 8px 83px">
      ${warnRows.map(({ x, text }) => `<div onclick="openExhDr('${escAttr(x.id)}','${
          escAttr(DUE_TAB[step.key] || 'progress')}')"
        style="display:flex;align-items:center;gap:7px;padding:5px 8px;border-radius:var(--rd-6);cursor:pointer;background:var(--i9);margin-bottom:3px">
        <span style="font-size:var(--fs-11_5);font-weight:700;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${
          escapeHtml(exhNames(x).ko)}</span>
        ${x.booth_no ? `<span class="pill p-gray" style="flex:0 0 auto">${escapeHtml(x.booth_no)}</span>` : ''}
        ${text ? `<span style="font-size:var(--fs-10_5);color:var(--am);flex:0 0 auto">${escapeHtml(text)}</span>` : ''}
      </div>`).join('')}
    </div>` : '';
    return `<div style="display:flex;align-items:center;gap:9px;margin-bottom:7px">
      <span style="font-size:var(--fs-11_5);color:var(--i3);flex:0 0 74px">${escapeHtml(label)}</span>
      <div style="flex:1;min-width:0">${progressBar(pct, pct === 100 ? 'var(--g)' : late ? 'var(--re)' : 'var(--a)')}</div>
      <span style="font-size:var(--fs-11);color:var(--i4);flex:0 0 48px;text-align:right">${done}/${of}</span>
      <span style="flex:0 0 66px;text-align:right;font-size:var(--fs-10);color:${late ? 'var(--re)' : 'var(--i5)'}">${
        due ? escapeHtml(due.date.slice(5)) + (late ? ` ${-due.days}일↑` : '') : ''}</span>
      ${warn ? `<span class="pill p-amber" style="flex:0 0 auto;cursor:pointer${
          open ? ';outline:2px solid var(--i5)' : ''}"
          onclick="toggleStepWarn('${escAttr(step ? step.key : '')}')"
          title="${open ? '접기' : `걸려 있는 ${warn}곳을 봅니다`}">${warn}</span>`
        : '<span style="flex:0 0 24px"></span>'}
    </div>${list}`;
  };

  const STATE_PILLS = [['완납','paid','p-green'],['완납 처리','settled','p-green'],['부분 입금','partial','p-amber'],
    ['미납','unpaid','p-gray'],['초과 입금','over','p-red'],['청구 전','none','p-gray']];

  /* ── 카드 조각 ──
     아래 격자에 순서대로 놓기 위해 각 카드를 먼저 만들어 둔다. 순서는
     한눈에 보는 것(요약 → 부스 → 단계 → 정산) 다음에 해야 할 일(처리 필요)과
     방금 무슨 일이 있었나(최근 변경)로 간다. */

  /* 부스 현황 — 층·타입은 요약 맨 위와 같은 값(exhSummary, 부스 참여 기업의 부스 수), 등급은 기업 수(오너 12-17).
     전에는 booth_type 글자대로 기업을 1씩 세어(협력사·공동 부스도 1곳) 위 칩과 같은 이름에 다른 숫자가 나왔다 */
  const bs = exhSummary(S);
  /* 칩 대신 작은 표(오너 12-24) — 모양은 옆 «정산 현황» 내역 표와 같게: 머리 줄 작은 회색, 숫자 오른쪽 맞춤, 합계 줄 굵게.
     이름이 길어도 자르지 않고 줄을 바꾼다(PC·모바일 가로 넘침 없게) */
  const miniTable = (cols, rows) => {
    const grid = `display:grid;grid-template-columns:minmax(0,1fr) repeat(${cols.length - 1}, 52px);gap:6px`;
    return `<div style="margin-bottom:10px">
      <div style="${grid};font-size:var(--fs-10);color:var(--i5);padding-bottom:2px">
        ${cols.map((c, k) => `<span${k ? ' style="text-align:right"' : ''}>${c}</span>`).join('')}</div>
      ${rows.map(r => `<div class="bs-row"${r.attr || ''} style="${grid};font-size:var(--fs-11_5);padding:3px 0${
        r.strong ? ';font-weight:800;border-bottom:1px solid var(--i7);margin-bottom:2px' : ''}${r.attr ? ';cursor:pointer' : ''}">
        <span style="color:var(--i3);min-width:0;overflow-wrap:anywhere">${r.label}</span>
        ${r.cells.map(v => `<span style="text-align:right">${v}</span>`).join('')}</div>`).join('')}
    </div>`;
  };
  const cardBooth = (() => {
    const q = bs.qty;
    /* 부스 타입 — 실제 / 청구(exhSummary().qty, 요약 맨 위 «부스» 칸과 같은 값). 첫 줄 «전체».
       수량을 모르는 곳은 0으로 숨기지 않고 «미입력 n»으로 적는다. 타입 줄을 누르면 전처럼 그 타입 기업 목록 */
    const miss = (r) => (r.noActual ? ` <span style="color:var(--am);font-size:var(--fs-9_5);font-weight:400" title="부스 수량이 비고 정산 부스 줄도 없는 곳 — 실제·청구 합에 없어요">미입력 ${r.noActual}</span>` : '');
    const qRow = (r, strong) => ({
      label: escapeHtml(r.label) + ` <span style="color:var(--i5);font-size:var(--fs-10);font-weight:400">${r.n}곳</span>` + (strong ? miss(r) : ''),   // 미입력은 «전체» 줄 한 곳에만(12-24)
      cells: [r.actual, r.billed + (r.noBilled !== r.noActual ? ` <span style="color:var(--am);font-size:var(--fs-9_5)">(빈 ${r.noBilled})</span>` : '')],
      strong,
      attr: !strong && r.key ? ` onclick="setBoothTypeFil('${escAttr(r.key)}')" title="${escapeHtml(r.key)} 부스 기업 보기 — 부스 보기 목록에는 신청 중 기업도 보여요"` : '',
    });
    const typeTbl = q.total.n ? miniTable(['부스 타입', '실제', '청구'], [qRow(q.total, true), ...q.types.map(r => qRow(r, false))]) : '';
    const byCount = (c) => Object.keys(c).sort((a, b) => c[b] - c[a]).map(k => ({ label: escapeHtml(k), cells: [c[k]] }));
    const floorTbl = Object.keys(bs.floor).length ? miniTable(['층', '부스 수'], byCount(bs.floor)) : '';
    const grade = countBy(S, x => String(x.grade || '').trim());   // 등급은 기업 수 — 전과 같은 기준
    const gradeTbl = Object.keys(grade).length ? miniTable(['등급', '기업 수'], byCount(grade)) : '';
    const body = floorTbl + typeTbl + gradeTbl;
    return `<div class="uc">
      <div class="uc-ttl">부스 현황</div>
      ${body || '<div style="font-size:var(--fs-11_5);color:var(--i5)">아직 부스 정보가 없어요</div>'}
      ${body ? `<div style="font-size:var(--fs-10);color:var(--i5)">부스 참여 ${S.length}곳 · 실제 ${q.total.actual} · 청구 ${q.total.billed}부스 — 요약 맨 위와 같은 숫자예요</div>` : ''}
    </div>`;
  })();

  /* 단계별 진행·처리 필요의 분모(오너 12-17 제안) — 위 «참가기업»(부스 참여)과 숫자가 달라 보이는 까닭을 한 줄로.
     할 일은 부스 배정 전 기업·협력사에도 있어 분모에서 빼지 않는다(오너 결정 그대로) */
  const extra = sum ? [[sum.pending.length, '신청 중'], [sum.book.length, BOOK_ONLY_LABEL], [(sum.etc || []).length, '기타']].filter(([v]) => v) : [];
  const denomNote = extra.length ? `<div style="font-size:var(--fs-10_5);color:var(--i5);margin-top:6px" title="단계별 진행과 처리 필요는 진행 중인 기업 ${n}곳(그 단계에 해당하는 곳)으로 셉니다 — 위 «참가기업»은 부스 참여 기업만이라 숫자가 달라요">분모는 진행 중인 기업 — ${
    extra.map(([v, l]) => `${l} ${v}곳`).join('·')} 포함(위 참가기업 ${S.length}곳과 달라요)</div>` : '';
  const cardSteps = `<div class="uc">
      <div class="uc-ttl">단계별 진행
        <button class="btn" onclick="openExhCfg()" style="float:right;height:24px;font-size:var(--fs-10_5);padding:0 8px">마감일 설정</button></div>
      ${STEPS.map(st => {
        const live = all.filter(x => rawCellState(x, st).state !== 'na');
        if(!live.length) return '';
        const done = live.filter(x => rawCellState(x, st).state === 'done').length;
        const warnRows = live.map(x => ({ x, c: rawCellState(x, st) }))
          .filter(r => r.c.state === 'warn')
          .map(r => ({ x: r.x, text: r.c.text || '' }));
        return stepRow(st.label.replace(/<br>/g, ''), done, warnRows.length,
          dueInfo(st.key, exhEvent), live.length, st, warnRows);
      }).join('')}
      ${Object.keys(eventDeadlines(exhEvent)).length ? '' :
        `<div style="font-size:var(--fs-10_5);color:var(--i5);margin-top:6px">마감일을 정해 두면 늦은 기업이 처리 필요에 모입니다</div>`}
      ${denomNote}
    </div>`;

  /* 분류별로 얼마어치 신청됐나 — 발주가 분류 단위로 갈린다 */
  const byCat = billedByCategory(S);
  const CAT_ROWS = [['booth', '부스'], ['equip', '비품'], ['graphic', '그래픽'], ['etc', '기타']];
  /* 분류를 세로로, 통화를 가로로 놓는다. 통화별로 표를 따로 그리면 "부스가
     원화로 얼마, 달러로 얼마"를 두 군데서 찾아 맞춰야 한다. 한 줄에서 읽힌다. */
  const catBlock = (() => {
    // 통화 순서를 고정한다 — 원화가 먼저 왔다 나중에 왔다 하면 열이 흔들린다
    const cs = ['KRW', 'USD', ...Object.keys(byCat)]
      .filter((c, i, a) => a.indexOf(c) === i && byCat[c] && byCat[c].합계);
    if(!cs.length) return '';
    const rows = CAT_ROWS.filter(([k]) => cs.some(c => byCat[c][k]));
    const cell = (v, c) => v
      ? escapeHtml(fmtMoney(v, c))
      : '<span style="color:var(--i6)">-</span>';
    const line = (label, get, strong) => `
      <div style="display:grid;grid-template-columns:44px repeat(${cs.length}, 1fr);gap:6px;
        font-size:var(--fs-11_5);padding:3px 0${strong ? ';font-weight:800;border-top:1px solid var(--i7);margin-top:2px' : ''}">
        <span style="color:var(--i3)">${label}</span>
        ${cs.map(c => `<span style="text-align:right">${get(c)}</span>`).join('')}
      </div>`;

    return `<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--i8)">
      <div style="display:grid;grid-template-columns:44px repeat(${cs.length}, 1fr);gap:6px;
        font-size:var(--fs-10);color:var(--i5);padding-bottom:2px">
        <span>내역</span>${cs.map(c => `<span style="text-align:right">${escapeHtml(c)}</span>`).join('')}
      </div>
      ${rows.map(([k, l]) => line(l, (c) => cell(byCat[c][k], c))).join('')}
      ${line('합계', (c) => cell(byCat[c].합계, c), true)}
    </div>`;
  })();

  /* 부스 타입별 부스 금액 — 시공은 타입 단위로 발주한다. "Block System A가
     몇 곳"까지는 부스 현황에서 보이는데 그게 얼마인지는 어디에도 없었다.
     부스 분류 항목만 센다. 비품·그래픽까지 더하면 타입과 무관한 돈이 섞인다. */
  const boothByType = (() => {
    const t = {};
    S.forEach(x => {
      const k = String(x.booth_type || '').trim() || '(타입 미지정)';
      billableItems(x.id).filter(i => i.category === 'booth').forEach(i => {
        const cur = i.currency || 'KRW';
        if(!t[k]) t[k] = { n: 0, cur: {} };
        t[k].cur[cur] = (t[k].cur[cur] || 0) + num(i.amount);
      });
      if(t[k]) t[k].n = (t[k].n || 0);
    });
    // 기업 수는 금액이 있든 없든 그 타입을 쓰는 곳 전부로 센다
    S.forEach(x => {
      const k = String(x.booth_type || '').trim() || '(타입 미지정)';
      if(t[k]) t[k].n++;
    });
    return t;
  })();

  const typeBlock = (() => {
    /* 금액 큰 순이 아니라 부스 타입 순으로 늘어놓는다. 순서는 설정값의 부스 타입
       목록을 따른다 — 화면마다 순서가 다르면 같은 표를 다시 읽게 되고, 순서를
       바꾸고 싶을 때 코드를 고치지 않아도 된다.
       목록에 없는 타입(옛 데이터)은 뒤에 이름순으로 붙인다. */
    const order = boothTypes(exhEvent).map(t => t.code);
    const rank = (k) => { const i = order.indexOf(k); return i < 0 ? 999 : i; };
    const ks = Object.keys(boothByType).sort((a, b) =>
      rank(a) - rank(b) || a.localeCompare(b, 'ko'));
    if(!ks.length) return '';
    return `<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--i8)">
      <div style="font-size:var(--fs-10_5);color:var(--i4);margin-bottom:4px">부스 타입별 부스 금액</div>
      ${ks.map(k => {
        const m = boothByType[k];
        // 통화 순서를 고정한다 — 줄마다 원화가 먼저 왔다 나중에 왔다 하면 읽기 어렵다
        const amt = ['KRW', 'USD', ...Object.keys(m.cur)]
          .filter((c, i, a) => a.indexOf(c) === i && m.cur[c])
          .map(c => escapeHtml(fmtMoney(m.cur[c], c))).join(' + ') || '-';
        // 타입이 안 정해진 곳은 눌러도 걸 필터가 없다 — 누르는 시늉만 하면 안 된다
        const on = k !== '(타입 미지정)';
        return `<div${on ? ` onclick="setBoothTypeFil('${escAttr(k)}')" title="${escapeHtml(k)} 기업만 보기" style="cursor:pointer;` : ' style="'}${
          'display:flex;justify-content:space-between;gap:6px;font-size:var(--fs-11_5);padding:2px 0"'}>
          <span style="color:var(--i3);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(k)}
            <span style="color:var(--i5);font-size:var(--fs-10)">${m.n}곳</span></span>
          <span style="flex:0 0 auto">${amt}</span>
        </div>`;
      }).join('')}
    </div>`;
  })();

  /* 부스 참여 밖(신청 중·협력사·기타)에 걸린 금액 — 정산 현황에서 빠진 만큼을 적어 둔다. 금액이 사라진 것으로 읽히지 않게 */
  const outMoney = (() => {
    const out = all.filter(x => !inS.has(x.id)), by = {};
    let co = 0;
    out.forEach(x => { const it = billableItems(x.id); if(it.length) co++; it.forEach(i => { const c = i.currency || 'KRW'; by[c] = (by[c] || 0) + num(i.amount); }); });
    const txt = Object.keys(by).sort().filter(c => by[c]).map(c => escapeHtml(fmtMoney(by[c], c))).join(' · ');
    return txt ? `<div style="font-size:var(--fs-10_5);color:var(--i5);margin-top:6px" title="정산 현황은 부스 참여 기업만 셉니다 — 신청 중·${BOOK_ONLY_LABEL}·기타 기업의 금액은 기업마다 정산 탭에 그대로 있어요">신청 중·${BOOK_ONLY_LABEL}·기타 ${co}곳 금액 ${txt}은 빼고 셌어요</div>` : '';
  })();

  const cardCash = `<div class="uc">
      <div class="uc-ttl">정산 현황</div>
      ${(() => { const ks = Object.keys(money3).filter(c => money3[c].전체 || money3[c].입금);
        return ks.length ? ks.sort().map(cashRow).join('')
          : '<div style="font-size:var(--fs-11_5);color:var(--i5)">아직 금액 내역이 없어요</div>'; })()}
      ${catBlock}
      ${typeBlock}
      ${outMoney}
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px">
        ${STATE_PILLS.filter(p => byState[p[1]]).map(p => `<span class="pill ${p[2]}">${p[0]} ${byState[p[1]]}</span>`).join('')}
      </div>
    </div>`;

  const cardTodo = todo ? `<div class="uc" style="border-left:3px solid var(--am)">
      <div class="uc-ttl">처리 필요 <span class="pill p-amber">${todo}건</span></div>
      ${remind.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:2px 0 6px">${[...new Set(remind.map(o => o.s.key))].map(k => {
          const r = remind.filter(o => o.s.key === k);
          return `<button class="btn" style="font-size:var(--fs-10_5)" onclick="openExhBulkMail('${escAttr(k)}')"
            title="리마인더 보낼 때가 된 기업을 골라 둔 채로 엽니다">📨 ${escapeHtml(r[0].s.label)} 리마인더 ${r.length}곳 한 번에</button>`; }).join('')}</div>` : ''}
      ${remind.slice(0, 8).map(o => `<div onclick="openExhDr('${escAttr(o.x.id)}','mail');exhAdviceAct('mail','${escAttr(o.s.key)}')"
        style="display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:var(--rd-6);cursor:pointer;background:var(--i9);margin-bottom:4px" title="리마인더 초안 열기">
        <span style="flex:0 0 128px;font-weight:700;font-size:var(--fs-11_5);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(exhNames(o.x).ko)}</span>
        <span class="pill p-amber" style="flex:0 0 auto">🔔 ${escapeHtml(o.s.label)}</span>
        <span style="font-size:var(--fs-11_5);color:var(--i3);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(o.f.text.replace(/^리마인더 보낼 때 · /, ''))}</span>
      </div>`).join('')}
      ${myTurn.slice(0, 5).map(o => attnRow(o.x, o.label, o.st.action, o.days, o.label === '그래픽' ? 'graphic' : 'billing')).join('')}
      ${inbox.slice(0, 5).map(o => attnRow(o.x, isUnread(o.l) ? '● 안 읽은 메일 3일+' : '받은 메일 3일+', o.l.subject || '', daysSince(o.l.ts), 'box')).join('')}
      ${openInq.slice(0, 5).map(o => attnRow(o.x, '미답변 문의', o.l.subject || o.l.body || '', daysSince(o.l.ts), 'logs')).join('')}
      ${overdue.slice(0, 5).map(o => attnRow(o.x, '입금 기한', fmtMoney(o.s.balance, o.s.cur) + ' 미납', daysSince(o.s.due), 'billing')).join('')}
      ${dueMiss.slice(0, 8).map(o => attnRow(o.x, o.label + ' 마감', `${o.date} 마감 · 아직 안 됨`, o.days, o.tab)).join('')}
      ${attention.slice(0, 5).map(o => attnRow(o.x, '정산 확인', o.why, null, 'billing')).join('')}
      ${todo > 20 ? `<div style="font-size:var(--fs-11);color:var(--i4);padding:6px 2px">외 ${todo - 20}건 — 왼쪽 필터에서 전체를 볼 수 있어요</div>` : ''}
      ${waiting.length ? `<div style="font-size:var(--fs-10_5);color:var(--i4);margin-top:8px;padding-top:7px;border-top:1px solid var(--i8)">
        넘겨 둔 일 ${waiting.length}건 — ${waiting.slice(0, 3).map(w =>
          `${escapeHtml(exhNames(w.x).ko)} ${escapeHtml(w.label)}${w.days ? ` ${w.days}일째` : ''}`).join(' · ')}
        ${waiting.length > 3 ? ` 외 ${waiting.length - 3}건` : ''}</div>` : ''}
    </div>` : `<div class="uc" style="border-left:3px solid var(--g)">
      <div class="uc-ttl">처리 필요</div>
      <div style="font-size:var(--fs-12);color:var(--g)">지금 처리할 게 없어요</div></div>`;

  const cardRecent = (() => {
    // 누가 무엇을 고쳤는지 — 계정 기준으로 최근 변경을 보여준다
    const names = new Set(all.map(x => x.company_name).filter(Boolean));
    const recent = auditLog.filter(l => names.has(l.target))
      .sort((a, b) => new Date(b.ts) - new Date(a.ts)).slice(0, 8);
    if(!recent.length) return `<div class="uc"><div class="uc-ttl">최근 변경</div>
      <div style="font-size:var(--fs-11_5);color:var(--i5)">아직 변경 이력이 없어요</div></div>`;
    return `<div class="uc">
      <div class="uc-ttl">최근 변경</div>
      ${recent.map(l => `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--i8)">
        <span style="width:22px;height:22px;border-radius:50%;background:${escAttr(l.color || '#9C9890')};color:var(--on);font-size:var(--fs-9);font-weight:700;display:flex;align-items:center;justify-content:center;flex:0 0 auto">${escapeHtml((l.name || '?').slice(0,2))}</span>
        <span style="font-size:var(--fs-11);color:var(--i3);flex:0 0 auto">${escapeHtml(l.name || '')}</span>
        <span style="font-size:var(--fs-11_5);color:var(--i2);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(unent((l.detail || '').replace(/<[^>]+>/g, '')))}</span>
        <span style="font-size:var(--fs-10);color:var(--i5);flex:0 0 auto">${escapeHtml(String(l.ts || '').slice(5,10))}</span>
      </div>`).join('')}
      <div style="font-size:var(--fs-10_5);color:var(--i5);margin-top:7px">전체 이력은 <b>로그</b> 탭에서 볼 수 있어요</div>
    </div>`;
  })();

  /* ── 배치 ──
     세로로만 쌓으면 넓은 화면에서 오른쪽이 통째로 비고, 부스·단계·정산처럼
     짧은 요약 카드를 보려고 스크롤을 계속 내려야 한다. 12칸 격자에 올려
     중요도와 내용 길이에 따라 폭을 다르게 준다(exh-dash-* 클래스는
     components.css에서 폭에 따라 3분할 → 2분할 → 1단으로 접힌다).

     화면 폭이 아니라 이 영역 자신의 폭을 봐야 한다 — 사이드바를 접거나
     너비를 조절하면 화면 크기는 그대로인데 이 안쪽만 넓어지기 때문이다. */
  return `<div class="exh-dash">

    <div class="cost exh-dash-kpi" style="margin:0">
      ${card('참가기업', S.length + '곳', ['부스 참여', sum && sum.pending.length ? `신청 중 ${sum.pending.length}` : '',
        sum && sum.book.length ? `${BOOK_ONLY_LABEL} ${sum.book.length}` : '', sum && sum.etc && sum.etc.length ? `기타 ${sum.etc.length}` : '',
        cancelledExhibitors(exhEvent).length ? '취소 ' + cancelledExhibitors(exhEvent).length : ''].filter(Boolean).join(' · '))}
      ${card('평균 진행률', avg + '%', `진행 중 ${n}곳 기준`)}
      ${card('미수금', curs.length ? curs.map(c => fmtMoney(cash[c].due, c)).join(' · ') : '-',
        '', dueAny ? 'var(--am)' : 'var(--g)')}
      ${card('처리 필요', todo + '건',
        '문의 ' + openInq.length + ' · 기한 ' + overdue.length + ' · 정산 ' + attention.length
        + (myTurn.length ? ' · 내 차례 ' + myTurn.length : '')
        + (dueMiss.length ? ' · 마감 지남 ' + dueMiss.length : ''),
        todo ? 'var(--re)' : 'var(--g)')}
    </div>

    <div class="exh-dash-third">${cardBooth}</div>
    <div class="exh-dash-third">${cardSteps}</div>
    <div class="exh-dash-third">${cardCash}</div>
    ${(() => { const c = onsiteAddCard(all); return c ? `<div class="exh-dash-wide">${c}</div>` : ''; })()}
    <div class="exh-dash-wide">${mailCardHtml(exhEvent, 'exh')}</div>
    <div class="exh-dash-wide">${cardTodo}</div>
    <div class="exh-dash-side">${cardRecent}</div>
  </div>`;
}

/* 처리 필요 목록의 한 줄 — 눌러서 바로 그 기업의 해당 탭으로 간다 */
function attnRow(x, kind, text, days, tab){
  return `<div onclick="openExhDr('${escAttr(x.id)}','${tab}')"
    style="display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:var(--rd-6);cursor:pointer;background:var(--i9);margin-bottom:4px">
    <span style="flex:0 0 128px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
      <span style="font-weight:700;font-size:var(--fs-11_5)">${escapeHtml(exhNames(x).ko)}</span>${
      exhNames(x).en ? `<span style="font-size:var(--fs-10);color:var(--i4);margin-left:4px">${escapeHtml(exhNames(x).en)}</span>` : ''}</span>
    <span class="pill p-gray" style="flex:0 0 auto">${escapeHtml(kind)}</span>
    <span style="font-size:var(--fs-11_5);color:var(--i3);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(text)}</span>
    ${days !== null && days > 0 ? `<span class="pill ${days >= 3 ? 'p-amber' : 'p-gray'}" style="flex:0 0 auto">${days}일</span>` : ''}
  </div>`;
}

/* 모바일 — 기업당 카드 하나. 진행률과 "지금 뭐가 걸려있나"가 먼저 보이게 한다. */
function renderChecklistCards(list, all){
  const keys = prevOrgKeys();
  const backBadge = (x) => isReturning(x, keys)
    ? '<span class="pill p-teal" style="font-size:var(--fs-9)">재참가</span>' : '';
  const stat = (x, s) => {
    const c = cellState(x, s);
    if(c.state === 'na') return '';
    const label = s.label.replace(/<br>/g, '');
    const map = {
      done: 'background:var(--gb);color:var(--g)',
      part: 'background:var(--ab);color:var(--am)',
      warn: 'background:var(--rb);color:var(--re)',
      todo: 'background:var(--i8);color:var(--i5)',
    }[c.state];
    const mark = { done: '✓', part: '◐', warn: '!', todo: '' }[c.state];
    return `<span style="${map};font-size:var(--fs-10);font-weight:600;padding:3px 7px;border-radius:var(--rs);white-space:nowrap">${
      mark ? mark + ' ' : ''}${escapeHtml(label)}</span>`;
  };

  /* 엑셀·여러 기업에 메일 단추는 필터 줄로 옮겼다(exhListActionsHtml, 필터 정리 12-06) */
  return `<div style="padding:10px 12px 16px">
    ${boothAlertHtml(all)}
    ${list.map(x => {
      const p = progressOf(x);
      const openN = openInquiriesFor(x.id).length;
      const billed = billedAmount(x.id), paid = paidAmount(x.id);
      const cur = currencyOf(x.id);
      const pc = exhContacts(x)[0];
      const off = isOff(x);
      return `<div onclick="openExhDr('${escAttr(x.id)}')"
        style="background:var(--W);border:1px solid var(--i7);border-radius:var(--rd-10);padding:12px 13px;margin-bottom:8px;cursor:pointer${off ? ';opacity:.55' : ''}">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span class="pill p-gray">${escapeHtml(x.apply_order || '-')}</span>
          <span style="font-size:var(--fs-14);font-weight:700${off ? ';text-decoration:line-through' : ''}">${escapeHtml(exhNames(x).ko)}</span>${
            isBookOnly(x) ? `<span class="pill p-teal">${BOOK_ONLY_LABEL}</span>` : ''}${
            exhNames(x).en ? `<span style="font-size:var(--fs-11);color:var(--i4);font-weight:400">${escapeHtml(exhNames(x).en)}</span>` : ''}
          ${off ? `<span class="pill p-gray">${offLabel(x)}</span>` : ''}
          ${backBadge(x)}
          ${x.grade && x.grade !== 'Exhibitor' ? `<span class="pill ${gradeCls(x.grade)}">${escapeHtml(x.grade)}</span>` : ''}
          ${openN ? `<span class="pill p-amber" style="margin-left:auto"
            onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','logs')">문의 ${openN}</span>` : ''}
        </div>
        <div style="font-size:var(--fs-11_5);color:var(--i4);margin-top:3px">
          ${x.booth_no ? `부스 ${escapeHtml(x.booth_no)}${x.booth_floor ? `·${escapeHtml(x.booth_floor)}층` : ''}${x.booth_type ? ` · ${escapeHtml(x.booth_type)}` : ''}` : `부스 ${boothNoText(x)}${x.booth_type ? ` · ${escapeHtml(x.booth_type)}` : ''}`}
          ${pc && (pc.name || pc.email) ? ` · ${escapeHtml(pc.name || pc.email)}${leftPill(pc)}` : ''}
        </div>
        ${exhMemoLine(x)}
        <div style="display:flex;align-items:center;gap:8px;margin:9px 0 8px">
          <div style="flex:1">${progressBar(p, p === 100 ? 'var(--g)' : 'var(--a)')}</div>
          <span style="font-size:var(--fs-11);font-weight:700;color:var(--i3);min-width:32px;text-align:right">${p}%</span>
          <span style="font-size:var(--fs-10_5);color:${nextStepLabel(x) ? 'var(--am)' : 'var(--g)'};white-space:nowrap">${
            nextStepLabel(x) ? '다음: ' + escapeHtml(nextStepLabel(x)) : '준비 완료'}</span>
        </div>
        ${(() => {
          if(!billed) return '';
          // 통화가 둘이면 줄을 나눠 둘 다, 하나면 그대로 한 줄
          const st = settleByCurrency(x.id);
          const sc = Object.keys(st).filter(c => st[c].billed || st[c].paid).sort();
          if(sc.length < 2) return `<div style="font-size:var(--fs-11_5);margin-bottom:7px">
            입금 <b style="color:${paid >= billed ? 'var(--g)' : 'var(--am)'}">${fmtMoney(paid, cur)}</b>
            <span style="color:var(--i5)"> / ${fmtMoney(billed, cur)}</span></div>`;
          return `<div style="font-size:var(--fs-11_5);margin-bottom:7px">
            ${sc.map(c => `<div>입금 <b style="color:${st[c].balance <= 0 ? 'var(--g)' : 'var(--am)'}">${fmtMoney(st[c].paid, c)}</b>
              <span style="color:var(--i5)"> / ${fmtMoney(st[c].billed, c)}</span></div>`).join('')}
            <div style="font-size:var(--fs-10);color:var(--i5)">결제 수단이 달라 통화가 갈렸어요</div>
          </div>`;
        })()}
        <div style="display:flex;flex-wrap:wrap;gap:4px">${STEPS.map(s => stat(x, s)).join('')}</div>
      </div>`;
    }).join('')}
    ${!list.length ? '<div class="empty" style="padding:30px;text-align:center;font-size:var(--fs-12);color:var(--i4)">조건에 맞는 기업이 없어요</div>' : ''}
  </div>`;
}

/* ── 기업리스트 열 정본(안 A, item 131) ──
   18열이라 긴 기업명이면 «신청순·기업·담당자» 3열만 화면에 남고 진행·입금은 오른쪽 밖이었다.
   기본은 10열(신청순·기업·담당자·진행·신청서·인보이스·세금계산서·입금·입금/청구·문의), 나머지(진행 단계)는 «열 더 보기»에서 켠다 —
   지우지 않고 옮겼다. 켠 열은 이 브라우저에 기억한다(사람마다). 엑셀(exportChecklist)은 화면 열과 상관없이 전체 열 그대로.
   key: 'apply' | 'name' | 'contact' | 'progress' | 'step:<STEPS.key>' | 'money' | 'inq' */
const EXH_COLS_KEY = 'crm.exhListCols';
const BASE_STEP = 'app_received_at';   // 신청서 — 늘 보이는 단계(끌 수 없음)
/* 인보이스·세금계산서·입금은 기본으로 켜 둔다(item 253, 12-09 오너: PC에서는 «더보기»로 접지 않는다).
   12-06에 «열 더 보기»로 숨겼더니 진행 상황이 안 보인다고 했다. 끌 수는 있다(켠 열 목록에 든 것과 같다). */
const DEFAULT_ON = ['step:calc:invoice', 'step:calc:tax', 'step:calc:payment', 'apply'];
/* 열 설정 판 — 2: 인보이스·세금계산서·입금, 3: 신청순(오너 12-16)을 한 번씩 켜 줬다. 그 뒤에 사용자가 끈 것은 다시 켜지 않는다 */
const EXH_COLS_VER_KEY = 'crm.exhListCols.v';
const EXH_COLS_VER = '3';
const readCols = () => { try { const v = JSON.parse(localStorage.getItem(EXH_COLS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch(e){ return []; } };
const writeCols = (arr) => { try { localStorage.setItem(EXH_COLS_KEY, JSON.stringify(arr)); } catch(e){ /* 기억 못 해도 지금 화면은 바뀐다 */ } };
const readVer = () => { try { return localStorage.getItem(EXH_COLS_VER_KEY) || ''; } catch(e){ return ''; } };
/* 판이 옛것이면 그 판 뒤에 기본이 된 칸만 한 번 켜고(판 2인 사람은 «신청순»만) 판을 적는다.
   저장소를 못 쓰는 브라우저는 판을 못 읽으니 매번 켠 채로 시작한다(그 화면 안에서 끈 것은 지켜짐). */
function loadCols(){
  const on = new Set(readCols());
  if(readVer() !== EXH_COLS_VER){
    (readVer() === '2' ? ['apply'] : DEFAULT_ON).forEach(k => on.add(k));
    writeCols([...on]);
    try { localStorage.setItem(EXH_COLS_VER_KEY, EXH_COLS_VER); } catch(e){ /* 위와 같음 */ }
  }
  return on;
}
let extraCols = null;   // 켠 열(기본 켬 + «더 보기») — 처음 그릴 때 읽는다
const colsOn = () => (extraCols || (extraCols = loadCols()));
const moreSteps = () => STEPS.filter(s => s.key !== BASE_STEP);

export function exhListCols(){
  const on = colsOn();
  return [
    on.has('apply') && { key: 'apply', label: '신청순' },
    { key: 'name', label: '기업' },
    { key: 'contact', label: '기업 담당자' },
    { key: 'memo', label: '메모' },   // 늘 보인다 — «열 더 보기»에 넣지 않는다(오너: 접지 말 것)
    { key: 'progress', label: '진행' },
    ...STEPS.filter(s => s.key === BASE_STEP || on.has('step:' + s.key)).map(s => ({ key: 'step:' + s.key, label: s.label, step: s })),
    { key: 'money', label: '입금/청구' },
    { key: 'inq', label: '문의' },
  ].filter(Boolean);
}
export function toggleExhCol(key){
  const on = colsOn();
  if(on.has(key)) on.delete(key); else on.add(key);
  writeCols([...on]); window.renderExh?.();
}
/* «진행 단계 N칸 한꺼번에» — 다 켜져 있으면 다 끈다(신청서는 늘 보인다) */
export function toggleExhAllSteps(){
  const on = colsOn();
  const keys = moreSteps().map(s => 'step:' + s.key);
  const all = keys.every(k => on.has(k));
  keys.forEach(k => (all ? on.delete(k) : on.add(k)));
  writeCols([...on]); window.renderExh?.();
}
function exhColsMenuHtml(){
  const on = colsOn();
  /* 숫자는 기본 밖에서 더 켠 열 수 — 기본 칸만 켜진 처음 상태에 «3»이 붙으면 뭘 켠 줄 안다 */
  const n = [...on].filter(k => !DEFAULT_ON.includes(k)).length;
  const allSteps = moreSteps().every(s => on.has('step:' + s.key));
  /* 다시 그려도 판이 열린 채로 — 칸을 하나씩 켜는데 매번 닫히면 번거롭다 */
  const open = !!document.querySelector('#exh-body details.exh-cols[open]');
  const ck = (label, checked, fn) => `<label class="exh-cols-it"><input type="checkbox"${checked ? ' checked' : ''}
    onchange="${fn}"> ${label}</label>`;
  return `<details class="exh-cols"${open ? ' open' : ''}><summary class="btn bs">열 더 보기${n ? ` <span class="exh-cols-n">${n}</span>` : ''} ▾</summary>
    <div class="exh-cols-menu">
      <div class="exh-cols-t"><b>열 더 보기</b> <span>켜 둔 열은 다음에도 그대로</span></div>
      ${ck('신청순', on.has('apply'), "toggleExhCol('apply')")}
      ${ck(`<b>진행 단계 ${STEPS.length}칸 한꺼번에</b>`, allSteps, 'toggleExhAllSteps()')}
      <div class="exh-cols-t"><span>단계 하나씩</span></div>
      <div class="exh-cols-grid">${moreSteps().map(s => ck(escapeHtml(s.label.replace(/<br>/g, ' ')),
        on.has('step:' + s.key), `toggleExhCol('step:${escAttr(s.key)}')`)).join('')}</div>
    </div></details>`;
}

/* 진행 칸의 «다음: ○○» — 아직 안 끝난 첫 단계(해당 없는 단계는 건너뜀) */
export function nextStepLabel(x){
  const s = STEPS.find(st => !['done', 'na'].includes(cellState(x, st).state));
  return s ? s.label.replace(/<br>/g, '') : '';
}

function renderChecklistTable(list, all){
  /* 지난 행사에도 왔던 곳에만 배지를 단다. 신규에는 달지 않는다 —
     51줄 중 20줄에 배지가 붙으면 배지가 아니라 배경이 된다. */
  const keys = prevOrgKeys();
  const backBadge = (x) => isReturning(x, keys)
    ? `<span class="pill p-teal" style="font-size:var(--fs-9)" title="${escapeHtml(keys.prev)}에도 참가한 기업이에요">재참가</span>` : '';
  const cell = (x, s) => {
    const c = cellState(x, s);
    const map = {
      done: { bg: 'var(--gb)', fg: 'var(--g)',  mark: '✓' },
      part: { bg: 'var(--ab)', fg: 'var(--am)', mark: '◐' },
      warn: { bg: 'var(--rb)', fg: 'var(--re)', mark: '!' },
      todo: { bg: 'transparent', fg: 'var(--i5)', mark: '—' },
      na:   { bg: 'transparent', fg: 'var(--i6)', mark: '·' },
    }[c.state];
    const tip = c.text ? escAttr(String(c.text)) : '';
    return `<td style="text-align:center;padding:5px 3px" title="${tip}">
      <div style="display:inline-flex;flex-direction:column;align-items:center;gap:1px;min-width:44px;padding:3px 4px;border-radius:var(--rs);background:${map.bg}">
        <span style="font-size:var(--fs-12);font-weight:800;color:${map.fg};line-height:1">${map.mark}</span>
        ${c.text ? `<span style="font-size:var(--fs-9);color:${map.fg};line-height:1.1">${escapeHtml(shortCell(c.text))}</span>` : ''}
      </div></td>`;
  };

  const cols = exhListCols();
  const TH = {
    apply: '<th style="min-width:44px;text-align:right">신청순</th>',
    name: '<th class="exh-c-name">기업</th>',
    contact: '<th style="min-width:88px">기업 담당자</th>',
    memo: '<th class="exh-memo-td" title="진행 탭 «기타 › 메모» — 전체는 마우스를 올리면 보여요">메모</th>',
    progress: '<th style="min-width:110px">진행</th>',
    money: '<th style="text-align:right;min-width:110px">입금/청구</th>',
    inq: '<th style="text-align:center;min-width:50px">문의</th>',
  };
  const head = (c) => c.step ? `<th style="text-align:center;font-size:var(--fs-10);line-height:1.2">${c.step.label}</th>` : TH[c.key];
  const row = (x) => {
    const p = progressOf(x);
    const openN = openInquiriesFor(x.id).length;
    const off = isOff(x);
    const nx = nextStepLabel(x);
    const CELL = {
      apply: () => applyCell(x),
      name: () => `<td class="exh-c-name"><div class="exh-nm">
              <span class="exh-nm-ko"${off ? ' style="text-decoration:line-through"' : ''} title="${escAttr(exhNames(x).ko)}">${escapeHtml(exhNames(x).ko)}</span>
              ${off ? `<span class="pill p-gray">${offLabel(x)}</span>` : ''}
              ${isBookOnly(x) ? `<span class="pill p-teal" title="${escapeHtml(bookOnlyTip(x))}">${BOOK_ONLY_LABEL}</span>` : ''}
              ${backBadge(x)}
              ${x.grade && x.grade !== 'Exhibitor' ? `<span class="pill ${gradeCls(x.grade)}">${escapeHtml(x.grade)}</span>` : ''}
            </div>
            ${exhNames(x).en ? `<div class="exh-nm-en" title="${escAttr(exhNames(x).en)}">${escapeHtml(exhNames(x).en)}</div>` : ''}
            ${x.booth_no || x.booth_type || x.booth_qty || boothQtyInfo(x).differs ? `<div class="exh-nm-sub">${
              x.booth_no ? `부스 ${escapeHtml(x.booth_no)}` : `부스 ${boothNoText(x)}`}${
              x.booth_floor ? ` · ${escapeHtml(x.booth_floor)}층` : ''}${
              x.booth_type ? ` · ${escapeHtml(x.booth_type)}` : ''}${
              x.booth_qty ? ` · <b style="color:var(--i2)">${escapeHtml(x.booth_qty)}부스</b>` : ''}${(() => { const b = boothQtyInfo(x); return b.differs
                ? ` <span class="pill p-amber" style="font-size:var(--fs-9)" title="${escapeHtml(x.booth_qty_note || '청구 부스 수가 실제와 달라요')}">청구 ${b.billed} / 실제 ${b.actual}</span>` : ''; })()}</div>` : ''}</td>`,
      contact: () => (() => {
          const all = exhContacts(x);
          const p = all[0];
          const label = p ? (p.name || p.email || '-') : '-';
          const tip = all.map(c => [c.role, c.name, c.title, c.email, c.phone].filter(Boolean).join(' · ')).join('\n');
          return `<td style="font-size:var(--fs-11);color:var(--i3);max-width:130px" title="${escapeHtml(tip)}">
            <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(label)}</div>
            ${p ? leftPill(p) : ''}
            ${all.length > 1 ? `<div style="font-size:var(--fs-9_5);color:var(--i5)">외 ${all.length - 1}명</div>` : ''}</td>`;
        })(),
      memo: () => exhMemoCell(x),
      progress: () => `<td><div style="display:flex;align-items:center;gap:5px">${progressBar(p, p === 100 ? 'var(--g)' : 'var(--a)', '52px')}
            <span style="font-size:var(--fs-10);color:var(--i4)">${p}%</span></div>
            <div style="font-size:var(--fs-10);color:${nx ? 'var(--am)' : 'var(--g)'};white-space:nowrap">${nx ? '다음: ' + escapeHtml(nx) : '준비 완료'}</div></td>`,
      money: () => (() => {
          const s = settleState(x);
          if(!s.billed) return '<td style="text-align:right;font-size:var(--fs-11);color:var(--i6)">-</td>';
          const col = (s.state==='paid'||s.state==='settled') ? 'var(--g)'
            : (s.state==='over' ? 'var(--re)' : 'var(--i2)');
          /* 통화가 둘이면 둘 다 적는다. 하나면 통화 표시 없이 그대로 둔다 —
             대부분이 원화라, 다 붙이면 읽을 게 늘기만 한다. */
          const st = settleByCurrency(x.id);
          const sc = Object.keys(st).filter(c => st[c].billed || st[c].paid).sort();
          const two = sc.length > 1;
          return `<td style="text-align:right;font-size:var(--fs-11)">
            ${two ? sc.map(c => `<div><span style="font-size:var(--fs-9);color:var(--i5);margin-right:2px">${escapeHtml(c)}</span>
                <span style="font-weight:700;color:${st[c].balance <= 0 ? 'var(--g)' : 'var(--i2)'}">${money(st[c].paid)}</span>
                <span style="color:var(--i5)"> / ${money(st[c].billed)}</span></div>`).join('')
            : `<span style="font-weight:700;color:${col}">${s.cur==='USD'?'$':''}${money(s.paid)}</span>
            <span style="color:var(--i5)"> / ${money(s.billed)}</span>`}
            ${s.state==='over' ? `<div style="font-size:var(--fs-9_5);color:var(--re)">초과 ${fmtMoney(-s.balance, s.cur)}</div>` : ''}
            ${s.state==='settled' ? '<div style="font-size:var(--fs-9_5);color:var(--g)">완납 처리</div>' : ''}
            ${s.overdue && s.balance>0 ? `<div style="font-size:var(--fs-9_5);color:var(--am)">기한 ${daysSince(s.due)}일 지남</div>` : ''}
            ${two ? '<div title="인보이스는 원화로 받고 엑스렌탈은 해외 카드로 결제해 통화가 갈릴 수 있어요 — 정상입니다" style="font-size:var(--fs-9);color:var(--i5)">결제 수단이 달라요</div>' : ''}
          </td>`;
        })(),
      inq: () => `<td style="text-align:center" onclick="event.stopPropagation();openExhDr('${escAttr(x.id)}','logs')">
          ${openN ? `<span class="pill p-amber">${openN}</span>` : '<span style="color:var(--i6)">·</span>'}</td>`,
    };
    return `<tr style="cursor:pointer${off ? ';opacity:.5' : ''}" onclick="openExhDr('${escAttr(x.id)}')">
      ${cols.map(c => c.step ? cell(x, c.step) : CELL[c.key]()).join('')}
    </tr>`;
  };

  /* 내보내기는 exh-export.js 소관 — 순환 참조를 피해 window 경유로 부른다.
     부스 현황과 같은 자리·같은 이름으로 둔다(화면마다 다른 곳에 있으면 찾는다). */
  return `<div class="sec-rows">
    <div class="tw"><table class="exh-list-tbl"><thead><tr>
      ${cols.map(head).join('')}
    </tr></thead><tbody>
    ${list.map(row).join('')}
    </tbody></table></div>
    ${!list.length ? '<div class="empty" style="padding:30px;text-align:center;font-size:var(--fs-12);color:var(--i4)">조건에 맞는 기업이 없어요</div>' : ''}
  </div>`;
}


/* 화면의 onclick이 부르는 것 */
window.renderDashboard = renderDashboard;   // 탭(exh-tab.js)이 window로 부른다
window.renderChecklistCards = renderChecklistCards;
/* 기업리스트 단추(열 더 보기·엑셀·여러 기업에 메일) — 표 위에 따로 한 줄이던 것을 필터 줄 오른쪽 끝으로(필터 정리, 12-06).
   기업DB 화면처럼 «필터 ▾ · 칩 · 몇 곳 · 단추»가 한 줄. 단추·onclick·id(exh-list-export-btn)는 그대로. 휴대폰 카드에는 열 고르기가 없다 */
function exhListActionsHtml(list){
  return `<span class="exh-ff-act">${isMobile() ? '' : exhColsMenuHtml()}
    ${list.length ? `<button class="btn bs" id="exh-list-export-btn" onclick="exportChecklist()"
      title="지금 보이는 ${list.length}곳의 진행현황을 엑셀로 받습니다(화면에 안 보이는 열까지 전부)">엑셀 다운로드</button>
    <button class="btn bs" onclick="openExhBulkMail()" title="지금 보이는 기업 중 골라 같은 안내를 기업마다 한 통씩 보냅니다">✉ 여러 기업에 메일</button>` : ''}</span>`;
}
window.exhListActionsHtml = exhListActionsHtml;   // 탭(exh-tab.js) 필터 줄이 window로 부른다   // 탭(exh-tab.js)이 window로 부른다
window.renderChecklistTable = renderChecklistTable;   // 탭(exh-tab.js)이 window로 부른다
window.toggleExhCol = toggleExhCol;
window.toggleExhAllSteps = toggleExhAllSteps;
