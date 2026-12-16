/* ══════════════════════════════════════════════════════════════
   contact-ai-ask.js — 컨택 카드 «✨ AI에게 묻기»와 «결과 고르기 도움»(TM 결과 규칙표)

   ① 통화한 내용을 적는다 → ② 화면이 먼저 가린 «AI에 보낼 글»을 보여 준다(domain/ai-mask.js)
   → ③ 사람이 확인하고 «제안 받기» → 서버 POST /api/ai/contact-advice(읽기 전용) → ④ «제안 카드»
   (칸 · 지금 값 → 바꿀 값 · 이유) → ⑤ 사람이 체크한 줄만 «반영» — 저장은 전부 기존 함수(새 저장 경로 없음):
     받을 사람 pickContactPerson · 메모 칸(contactMemo) · 결과+다음 연락 recordContact / 다음 연락만 setContactNext ·
     관심도 setMemberInterest · 다음 단계 toggleContactDeal·toggleContactGoal·moveToDnc · 상담 메모 saveContactDeal.
     새 담당자·주의사항·통화 시간·보류일·담당은 폼에 채워 주기만 하고 «추가»·«저장»은 사람이 누른다(aiFillOf).
   가림표 → 원래 값 대응표(map)와 친 글(raw)은 이 파일의 메모리(ask)에만 있다 — 서버·로그·저장소로 보내지 않고,
   반영하거나 닫으면 지운다. 활동 로그에는 «어느 칸을 반영했는지»만 남긴다(글은 남기지 않는다).

   이 파일은 컨택 탭(modules/contact-tab.js)을 import하지 않는다 — 탭이 이 파일을 import해 카드에 그리고,
   카드 상태는 탭이 setAiAskContext로 넘긴다. 저장 함수는 화면 onclick과 같은 window 이름으로 부른다(고리 없음).
══════════════════════════════════════════════════════════════ */
import { escapeHtml, escAttr } from '../../utils.js';
import { trackAction } from '../../core/audit-log.js';
import { aiContactAdvice, aiStatus } from '../../api/ai.js';
import { judgeTm, tmRulesForAi } from '../../domain/tm-rules.js';
import { maskForAi, leftovers, unmask } from '../../domain/ai-mask.js';
import { today, memberName, fullContacts, DEAL_FIELDS } from '../../domain/rounds.js';

const MAX_RAW = 500;
const ask = {};        // 명단 줄 id → { raw, step:'write'|'preview'|'loading'|'card'|'done', masked, map, hits, left, res, on:Set, error, done }
const fill = {};       // 명단 줄 id → { edit:{caution,…}, person:{name,…} } — 폼에 채워 둔 AI 제안(저장은 사람이)
let ctxOf = () => null;
/* 컨택 탭이 카드 상태를 넘긴다 — { m, r, ch, atts, people, co, pick, reactions:[{key,label,pickNext}], REACTIONS, state, interest,
   exh, goalExh, goalDone, deal, dnc, editOpen, personForm, memo } */
export function setAiAskContext(fn){ ctxOf = fn; }
const rerender = () => window.renderToday?.();

/* AI 설정(설정 › AI 설정)에서 «컨택 통화 내용 → 반영 제안»이 꺼져 있거나 서버에 키가 없으면 «AI에게 묻기» 단추를 숨긴다.
   /api/ai/status를 5분에 한 번만 묻는다. 묻는 중이거나 못 물었으면(오프라인) 단추는 보인다 — 보내면 서버가 같은 설정으로 막는다 */
const status = { on: true, at: 0, asking: false };
function checkAiOn(){
  if(status.asking || Date.now() - status.at < 5 * 60 * 1000) return;
  status.asking = true;
  aiStatus().then(r => {
    status.asking = false;
    if(!r || r.offline || r.ok === false) return;
    status.at = Date.now();
    const on = r.enabled !== false && r.features?.['contact-advice'] !== false;
    if(on !== status.on){ status.on = on; rerender(); }
  });
}

/* ── 폼 채우기 — 탭의 editForm·personFormHtml이 읽는다. 저장·닫기에서 지운다 ── */
export const aiFillOf = (mid, kind) => fill[mid]?.[kind] || null;
export function clearAiFill(mid, kind){
  if(!fill[mid]) return;
  delete fill[mid][kind];
  if(!Object.keys(fill[mid]).length) delete fill[mid];
}

/* ══════════════════════════════════════════
   결과 고르기 도움 — 메모 칸 글을 규칙표에 대 본다(TM 채널만). 카드 메모 칸 아래 한 줄
══════════════════════════════════════════ */
function ruleHintInner(mid, text, ctx){
  if(!ctx || ctx.ch !== 'TM') return '';
  const j = judgeTm(text);
  if(!j.rule) return '';
  const R = ctx.REACTIONS[j.reaction];
  if(!j.reaction) return `<span class="ct-rule-q">규칙표: ${escapeHtml(j.say)} — ${escapeHtml(j.why)}</span>`;
  return `<span>규칙표: ${escapeHtml(j.say)} → <b>${escapeHtml(R?.label || j.reaction)}</b>${j.memo ? ` + 메모 «${escapeHtml(j.memo)}»` : ''}</span>
    <button type="button" class="btn bs" onclick="applyTmRule('${escAttr(mid)}')" title="메모는 그대로 두고 이 결과로 기록해요${j.memo ? ` — 메모 끝에 «${escapeHtml(j.memo)}»를 붙여요` : ''}">${escapeHtml(R?.label || j.reaction)}으로 기록</button>`;
}
export function ruleHintHtml(mid, text, ctx){
  return `<div class="ct-rule" id="ct-rule-${escAttr(mid)}">${ruleHintInner(mid, text, ctx)}</div>`;
}
/* 메모를 칠 때마다 — 다시 그리지 않고 그 줄만 바꾼다(치던 글이 날아가지 않게) */
export function updateRuleHint(mid, text){
  const el = document.getElementById('ct-rule-' + mid);
  if(el) el.innerHTML = ruleHintInner(mid, text, ctxOf(mid));
}
export function applyTmRule(mid){
  const el = document.getElementById('ca-memo-' + mid);
  const text = el ? el.value : (ctxOf(mid)?.memo || '');
  const j = judgeTm(text);
  if(!j.reaction) return;
  if(j.memo && !text.includes(j.memo)){
    const v = [text.trim(), j.memo].filter(Boolean).join(' · ');
    if(el) el.value = v;
    window.contactMemo?.(mid, v);
  }
  window.recordContact?.(mid, j.reaction);   // 관심 중처럼 다음 연락일을 고르는 결과는 날짜 칩부터 뜬다(기존 그대로)
}

/* ══════════════════════════════════════════
   AI에게 묻기 — 카드 안 상자
══════════════════════════════════════════ */
const KIND_LABEL = {
  reaction: '결과', next_at: '다음 연락', memo: '메모', pick_person: '받을 사람', new_person: '새 담당자', interest: '관심도',
  caution: '주의사항', call_hours: '통화 가능 시간', hold_until: '이날 전엔 연락 안 함', assignee: '담당(우리 쪽)', next_step: '다음 단계',
  ...Object.fromEntries(DEAL_FIELDS.map(([k, l]) => [k, l])),   // 희망 부스·예산·결정권자·다음 할 일 — 저장은 상담 메모(HOW)
};
const NEXT_STEP_LABEL = { deal: '💬 «상담 중»으로', exh_register: '✓ 전시 참가기업으로 등록', goal: '✓ 목표 달성', dnc: '🚫 연락 안 함으로 옮기기' };
const EDIT_KINDS = ['caution', 'call_hours', 'hold_until', 'assignee'];
const DEAL_KINDS = DEAL_FIELDS.map(([k]) => k);
/* 줄마다 «저장은 어떻게» — 사람이 보는 말(함수 이름은 쓰지 않는다) */
const HOW = { reaction: '결과 기록', next_at: '다음 연락일 저장', memo: '메모 칸에 넣음 — 결과와 함께 기록돼요', pick_person: '받을 사람 바꿈',
  new_person: '담당자 칸에 채움 — «추가»는 직접', interest: '관심도 저장', next_step: '기존 단추와 같음(확인창 그대로)',
  caution: '칸에 채움 — «저장»은 직접', call_hours: '칸에 채움 — «저장»은 직접', hold_until: '칸에 채움 — «저장»은 직접', assignee: '칸에 채움 — «저장»은 직접' };
DEAL_KINDS.forEach(k => { HOW[k] = '«💬 상담 메모»에 저장'; });

export function aiAskOpen(mid){
  const ctx = ctxOf(mid);
  ask[mid] = { raw: String(ctx?.memo || '').slice(0, MAX_RAW), step: 'write' };   // 메모 칸에 쓰던 글이 있으면 가져온다
  rerender();
  setTimeout(() => document.getElementById('ct-ai-t-' + mid)?.focus(), 0);
}
export function aiAskClose(mid){ delete ask[mid]; rerender(); }
export function aiAskInput(mid, v){
  const a = ask[mid];
  if(!a) return;
  a.raw = String(v || '').slice(0, MAX_RAW);
  const c = document.getElementById('ct-ai-n-' + mid);
  if(c) c.textContent = `${a.raw.length}/${MAX_RAW}`;
}
/* 가릴 이름들 — 기업DB의 이 기업 사람 전부(퇴사 포함 — 넓게 가린다)와 기업 국·영문·옛 이름 */
function maskCtx(ctx){
  const co = ctx.co || {};
  return {
    people: [...fullContacts(ctx.co), ...ctx.people].map(p => ({ nameKo: p.nameKo, nameEn: p.nameEn })),
    orgNames: [co.nameKo, co.nameEn, ...(co.aliases || []), memberName(ctx.m)].filter(Boolean),
  };
}
export function aiAskPreview(mid){
  const a = ask[mid], ctx = ctxOf(mid);
  if(!a || !ctx) return;
  const el = document.getElementById('ct-ai-t-' + mid);
  if(el) a.raw = el.value.slice(0, MAX_RAW);
  if(!a.raw.trim()){ a.error = '통화한 내용을 적어 주세요'; rerender(); return; }
  const r = maskForAi(a.raw, maskCtx(ctx));
  Object.assign(a, { step: 'preview', masked: r.masked, map: r.map, hits: r.hits, left: leftovers(r.masked), error: '' });
  rerender();
}
export function aiAskBack(mid){ const a = ask[mid]; if(a){ a.step = 'write'; a.error = ''; } rerender(); }

export async function aiAskSend(mid){
  const a = ask[mid], ctx = ctxOf(mid);
  if(!a || !ctx || a.step !== 'preview') return;   // 미리보기를 거친 글만 보낸다
  if(a.left?.length){ a.error = '아직 번호·메일·«…님» 이름처럼 보이는 글이 남아 있어요 — «고치기»로 지우고 다시 보세요'; rerender(); return; }
  a.step = 'loading'; a.error = '';
  rerender();
  const m = ctx.m;
  const j = await aiContactAdvice({
    text: a.masked, today: today(), channel: ctx.ch,
    reactions: ctx.reactions.map(x => ({ key: x.key, label: x.label })),
    rules: ctx.ch === 'TM' ? tmRulesForAi() : [],
    state: ctx.state, interest: m.interest || ({ positive: '상', hold: '중', low: '하' })[ctx.interest] || '', next_at: m.next_at || '',
    goal: ctx.goalExh ? 'exh' : (ctx.r?.goal ? 'goal' : ''), goal_done: ctx.goalDone, exh_registered: ctx.exh,
    deal: ctx.deal, dnc: ctx.dnc, closed: !!m.closed_at,
    people: ctx.people.map((p, i) => ({ ref: `P${i + 1}`, title: p.titleKo || p.titleEn || '', picked: String(p.id) === String(ctx.pick) })),
    masks: a.map.map(x => x.tag),
  });
  if(!ask[mid]) return;   // 기다리는 사이 닫았다
  if(!j.ok){ a.step = 'preview'; a.error = j.error || 'AI 제안을 받지 못했어요'; rerender(); return; }
  a.res = j;
  /* 처음 체크 — 값이 있는 줄. 꺼진 줄(rowOff)은 체크하지 않고 숫자에서도 뺀다.
     다음 단계 중 등록·목표·연락 안 함은 무거운 일이라, 결과가 규칙표와 다르면(⚠) 사람이 보고 직접 체크한다 */
  const local = ctx.ch === 'TM' ? judgeTm(a.raw) : null;
  a.on = new Set(j.proposals.map((p, i) => [p, i]).filter(([p]) => (p.value || p.ref || p.person?.name)
    && !rowOff(p, j.proposals, ctx) && !ruleDiffers(p, local)
    && !(p.kind === 'next_step' && p.value !== 'deal')).map(([, i]) => i));
  a.step = 'card';
  rerender();
}
export function aiAskCheck(mid, i, on){
  const a = ask[mid];
  if(!a?.on) return;
  on ? a.on.add(i) : a.on.delete(i);
  const b = document.getElementById('ct-ai-go-' + mid);
  if(b){ b.textContent = `선택한 ${a.on.size}개 반영`; b.disabled = !a.on.size; }
}

/* 꺼진 줄 — 결과를 비운 줄, «상담 중»이 아닌데 상담 메모 칸(같은 제안에 «상담 중으로»가 있으면 켠다) */
function rowOff(p, ps, ctx){
  if(p.kind === 'reaction' && !p.value) return true;
  return DEAL_KINDS.includes(p.kind) && !ctx.deal && !ps.some(q => q.kind === 'next_step' && q.value === 'deal');
}
/* AI 결과가 규칙표 판단과 다르다(⚠) — 규칙표에 맞는 줄이 있을 때만 견준다 */
const ruleDiffers = (p, local) => p.kind === 'reaction' && !!local?.rule && local.reaction !== p.value;

/* 지금 값 / 바꿀 값 — 화면에서는 가림표를 원래 값으로 되돌려 보인다(내 화면이라). 서버가 더 가린 [이름]·[번호]는 되돌릴 수 없다 */
const dash = (v) => (String(v ?? '').trim() ? String(v) : '—');
function personName(p){ return p ? [p.nameKo || p.nameEn, p.titleKo].filter(Boolean).join(' ') : ''; }
function rowView(p, ctx, a){
  const m = ctx.m, R = ctx.REACTIONS, un = (v) => unmask(v, a.map);
  switch(p.kind){
    case 'reaction': return { cur: R[ctx.atts[0]?.reaction]?.label || '—', next: p.value ? R[p.value]?.label || p.value : '결과 비움' };
    case 'next_at': case 'hold_until': return { cur: dash(m[p.kind]), next: p.value };
    case 'memo': return { cur: dash(ctx.memo), next: un(p.value) };
    case 'pick_person': return { cur: dash(personName(ctx.people.find(x => String(x.id) === String(ctx.pick)))), next: personName(ctx.people[+p.ref.slice(1) - 1]) };
    case 'new_person': { const x = p.person; return { cur: '—', next: [un(x.name), x.title, x.dept, un(x.phone), un(x.email)].filter(Boolean).join(' · ') }; }
    case 'interest': return { cur: m.interest || `기록 따라${({ positive: '(상)', hold: '(중)', low: '(하)' })[ctx.interest] || ''}`, next: p.value };
    case 'next_step': return { cur: ctx.deal ? '상담 중' : ctx.state === 'done' ? '끝남' : '컨택 중', next: NEXT_STEP_LABEL[p.value] || p.value };
    default: return { cur: dash(m[p.kind]), next: un(p.value) };
  }
}
const masked = (v) => escapeHtml(v).replace(/\[(담당자|새 이름|번호|메일|이 회사|이름)(\d*)\]/g, '<mark>[$1$2]</mark>');

export function aiAskHtml(mid){
  const a = ask[mid];
  const id = escAttr(mid);
  checkAiOn();
  if(!a && !status.on) return '';
  if(!a) return `<div class="ct-ai-open"><a href="javascript:void(0)" onclick="aiAskOpen('${id}')" title="통화한 내용을 적으면 결과·다음 연락·담당자 칸을 어떻게 바꿀지 제안해요 — 보내기 전에 이름·번호·메일을 가려 보여 줘요">✨ AI에게 묻기</a></div>`;
  const ctx = ctxOf(mid);
  if(!ctx) return '';
  const head = (t, sub = '') => `<div class="ct-ai-h">✨ ${t}${sub ? `<span class="ct-ai-sub">${sub}</span>` : ''}<a href="javascript:void(0)" onclick="aiAskClose('${id}')">닫기</a></div>`;
  const err = a.error ? `<div class="ct-ai-err">${escapeHtml(a.error)}</div>` : '';
  if(a.step === 'write') return `<div class="ct-ai">${head('AI에게 묻기 — 통화한 내용을 그대로 적어요')}
    <textarea id="ct-ai-t-${id}" class="ct-ai-t" rows="4" maxlength="${MAX_RAW}" oninput="aiAskInput('${id}',this.value)" placeholder="예) 담당자와 통화 — 올해 2부스 생각 중, 다음 주 대표 결재. 앞으로는 다른 사람이 실무를 맡는다고 함">${escapeHtml(a.raw)}</textarea>
    ${err}
    <div class="ct-ai-f"><button type="button" class="btn bs bp" onclick="aiAskPreview('${id}')">보낼 글 보기</button>
      <span class="ct-ai-n" id="ct-ai-n-${id}">${a.raw.length}/${MAX_RAW}</span>
      <span class="ct-ai-sub">보내기 전에 이름·번호·메일을 가린 글을 먼저 보여 줘요</span></div>
    <div class="ct-ai-lock">🔒 함께 보내는 것: 채널·고를 수 있는 결과·결과 규칙표·지금 상태 코드·오늘 날짜·담당자 수와 직위. 회사명·이름·번호·메일·지난 메모는 보내지 않아요.</div>
  </div>`;
  if(a.step === 'preview' || a.step === 'loading'){
    const hit = Object.entries(a.hits || {}).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(' · ');
    return `<div class="ct-ai">${head('AI에 보낼 글', '보내기 전에 가렸어요 — 이 글만 보내요')}
      <div class="ct-ai-pv">${masked(a.masked)}</div>
      <div class="ct-ai-sub">${hit ? `가린 것: ${escapeHtml(hit)}` : '가린 것 없음'} · 가림표의 원래 값은 이 화면에만 있어요</div>
      ${a.left?.length ? `<div class="ct-ai-err">⚠ 번호·메일·«…님» 이름처럼 보이는 글이 남았어요: ${a.left.map(escapeHtml).join(', ')} — «고치기»로 지워 주세요</div>` : ''}
      <div class="ct-ai-warn">기업DB에 없는 이름이 직함 없이 나오면 가리지 못해요. 남은 이름이 있으면 «고치기»에서 지워 주세요.</div>
      ${err}
      <div class="ct-ai-f">${a.step === 'loading'
        ? '<span class="ct-ai-sub">✨ 제안을 만드는 중… (10~30초)</span>'
        : `<button type="button" class="btn bs bp" onclick="aiAskSend('${id}')"${a.left?.length ? ' disabled' : ''}>확인했어요 — 제안 받기</button>
           <button type="button" class="btn bs" onclick="aiAskBack('${id}')">고치기</button>`}</div>
    </div>`;
  }
  if(a.step === 'card' || a.step === 'applying'){
    const busy = a.step === 'applying';
    const ps = a.res.proposals;
    const local = ctx.ch === 'TM' ? judgeTm(a.raw) : null;
    const rows = ps.map((p, i) => {
      const v = rowView(p, ctx, a);
      const empty = p.kind === 'reaction' && !p.value;
      const off = rowOff(p, ps, ctx);
      const ruleNote = p.kind === 'reaction' && local?.rule
        ? (!ruleDiffers(p, local) ? `규칙표(${local.say})와 같아요${local.memo ? ` — 메모 «${local.memo}»도 붙여요` : ''}` : `⚠ 규칙표(${local.say})로는 «${local.reaction ? ctx.REACTIONS[local.reaction]?.label : '판단 안 됨'}»`)
        : '';
      const lbl = p.kind === 'reaction' ? `${ctx.ch} 결과` : KIND_LABEL[p.kind] || p.kind;
      return `<label class="ct-ai-row${off ? ' ct-ai-off' : ''}">
        <input type="checkbox" ${a.on.has(i) && !off ? 'checked' : ''}${off || busy ? ' disabled' : ''} onchange="aiAskCheck('${id}',${i},this.checked)">
        <b>${escapeHtml(lbl)}</b>
        <span class="ct-ai-v"><span class="ct-ai-cn">${empty ? '' : `<s>${escapeHtml(v.cur)}</s> → `}<span class="ct-ai-new${empty ? ' ct-ai-none' : ''}">${escapeHtml(v.next)}</span></span>
          ${p.reason ? `<span class="ct-ai-why">${escapeHtml(p.reason)}</span>` : ''}
          ${ruleNote ? `<span class="ct-ai-why${ruleNote.startsWith('⚠') ? ' warn' : ''}">${escapeHtml(ruleNote)}</span>` : ''}
          ${off && !empty ? '<span class="ct-ai-why warn">«상담 중»이 아니라 넣지 않아요 — «다음 단계 · 상담 중으로»를 같이 체크하세요</span>' : ''}
          ${empty ? '' : `<span class="ct-ai-how">${escapeHtml(HOW[p.kind] || '')}</span>`}</span>
      </label>`;
    }).join('');
    return `<div class="ct-ai ct-ai-card">${head('이렇게 반영할까요?', 'AI 제안 — 아직 저장 안 됨')}
      ${a.res.summary ? `<div class="ct-ai-sum">${escapeHtml(unmask(a.res.summary, a.map))}</div>` : ''}
      <div class="ct-ai-rows">${rows}</div>
      ${a.res.caution ? `<div class="ct-ai-warn">⚠ ${escapeHtml(unmask(a.res.caution, a.map))}</div>` : ''}
      ${err}
      <div class="ct-ai-f"><button type="button" class="btn bs bp" id="ct-ai-go-${id}" onclick="aiAskApply('${id}')"${a.on.size && !busy ? '' : ' disabled'}>${busy ? '반영하는 중…' : `선택한 ${a.on.size}개 반영`}</button>
        <button type="button" class="btn bs" onclick="aiAskClose('${id}')"${busy ? ' disabled' : ''}>닫기</button>
        <span class="ct-ai-sub">체크를 끄면 그 칸은 안 바뀌어요</span></div>
    </div>`;
  }
  if(a.step === 'done') return `<div class="ct-ai ct-ai-done">${head(a.done.saved.length || a.done.filled.length ? '반영했어요' : '반영한 것이 없어요')}
    ${a.done.saved.length ? `<div>✓ 저장: ${a.done.saved.map(escapeHtml).join(' · ')}</div>` : ''}
    ${a.done.filled.length ? `<div>✎ 칸만 채움(확인하고 직접 저장): ${a.done.filled.map(escapeHtml).join(' · ')}</div>` : ''}
    ${a.done.skipped.length ? `<div class="ct-ai-warn">안 넣음: ${a.done.skipped.map(escapeHtml).join(' · ')}</div>` : ''}
  </div>`;
  return '';
}

/* ══════════════════════════════════════════
   반영 — 체크한 줄만, 기존 저장 함수로. 순서(report.md (c)): 받을 사람 → 메모 → 결과+다음 연락 → 관심도 → 다음 단계 → 상담 메모 → 폼 채우기
══════════════════════════════════════════ */
export async function aiAskApply(mid){
  const a = ask[mid], ctx = ctxOf(mid);
  if(!a || a.step !== 'card' || !ctx) return;
  /* 두 번 누르기 막기 — 반영하는 동안 단추·체크를 끈다(저장 함수가 카드를 다시 그려도 «반영하는 중…»으로 남는다) */
  a.step = 'applying';
  const go = document.getElementById('ct-ai-go-' + mid);
  if(go){ go.disabled = true; go.textContent = '반영하는 중…'; }
  /* 저장이 중간에 멈추면(오류) 카드로 돌아가 알린다 — 이미 저장한 줄은 체크를 꺼서 다시 «반영»해도 두 번 들어가지 않게.
     오류는 삼키지 않는다(finally — 그대로 위로 올라가 콘솔에 남는다) */
  const doneIdx = new Set();
  const mark = (...ps) => ps.filter(Boolean).forEach(p => doneIdx.add(a.res.proposals.indexOf(p)));
  let finished = false;
  try {
    const un = (v) => unmask(v, a.map);
    const pick = (kind) => a.res.proposals.find((p, i) => p.kind === kind && a.on.has(i));
    const saved = [], filled = [], skipped = [];
    const L = (k) => (k === 'reaction' ? `${ctx.ch} 결과` : KIND_LABEL[k]);

    // 받을 사람
    const pp = pick('pick_person');
    const pPerson = pp && ctx.people[+pp.ref.slice(1) - 1];
    if(pPerson){ window.pickContactPerson?.(mid, String(pPerson.id)); saved.push(L('pick_person')); mark(pp); }
    // 메모 — 메모 칸을 바꾼다(결과를 기록하면 같이 저장). 규칙표 메모(«번호 확인 필요»)는 결과와 함께 붙인다
    const pr = pick('reaction');
    const rule = pr && ctx.ch === 'TM' ? judgeTm(a.raw) : null;
    let memo = pick('memo') ? un(pick('memo').value) : null;
    if(rule?.memo && rule.reaction === pr.value){ const base = memo ?? (document.getElementById('ca-memo-' + mid)?.value ?? ctx.memo ?? ''); if(!base.includes(rule.memo)) memo = [base.trim(), rule.memo].filter(Boolean).join(' · '); }
    if(memo !== null){
      window.contactMemo?.(mid, memo);
      const el = document.getElementById('ca-memo-' + mid);
      if(el) el.value = memo;
      if(!pr) filled.push(`${L('memo')}(결과 단추를 누르면 같이 기록돼요)`);
      mark(pick('memo'));
    }
    // 결과 + 다음 연락
    let pn = pick('next_at');
    /* 지난 날·틀린 형식은 넣지 않는다 — 넘기면 카드 검사(rejectNextAt)가 막는데, 그때 결과 기록까지 같이 멈추고 반영 결과엔 «저장»으로 남았다(12-13 B 리뷰).
       날짜만 빼고 결과는 날짜 없이 기록(다음 연락일을 고르는 결과면 날짜 칩부터) */
    if(pn && !(/^\d{4}-\d{2}-\d{2}$/.test(pn.value) && pn.value >= today())){
      skipped.push(`${L('next_at')} ${pn.value} — 오늘(${today()}) 이전이거나 날짜가 아니에요`);
      mark(pn);
      pn = null;
    }
    if(pr && pr.value){
      const R = ctx.REACTIONS[pr.value];
      await window.recordContact?.(mid, pr.value, pn ? pn.value : undefined);
      /* 관심 중처럼 다음 연락일을 고르는 결과에 날짜 제안이 없으면 recordContact가 날짜 칩부터 띄운다 — 칩을 골라야 기록된다 */
      if(!pn && R?.pickNext && !R.close) filled.push(`${L('reaction')} ${R.label} — 카드의 날짜 칩에서 다음 연락일을 고르면 기록돼요`);
      else saved.push(`${L('reaction')} ${R?.label || pr.value}${pn ? ` · 다음 연락 ${pn.value}` : ''}${memo !== null ? ' · 메모' : ''}`);
      mark(pr, pn);
    } else if(pn){ window.setContactNext?.(mid, pn.value); saved.push(`${L('next_at')} ${pn.value}`); mark(pn); }
    // 관심도
    const pi = pick('interest');
    if(pi){ await window.setMemberInterest?.(mid, pi.value); saved.push(`${L('interest')} ${pi.value}`); mark(pi); }
    // 다음 단계 — 기존 단추와 같은 함수(확인창 그대로)
    const ps = pick('next_step');
    let deal = ctx.deal;
    if(ps){
      if(ps.value === 'deal' && !deal){ await window.toggleContactDeal?.(mid); deal = !!ctxOf(mid)?.deal; if(deal) saved.push(NEXT_STEP_LABEL.deal); }
      else if(ps.value === 'exh_register' || ps.value === 'goal'){
        /* 제안을 받은 뒤 누가 먼저 등록했을 수 있어 지금 상태를 다시 본다 — 켜고 끄는 단추라 이미 된 곳에 누르면 거꾸로 풀린다 */
        const c = ctxOf(mid);
        if(c?.exh || c?.goalDone) skipped.push(`${NEXT_STEP_LABEL[ps.value]} — ${c.exh ? '이미 전시 참가기업으로 등록돼 있어요' : '이미 목표 달성한 곳이에요'}`);
        else if(await window.toggleContactGoal?.(mid)) saved.push(NEXT_STEP_LABEL[ps.value]);
      }
      else if(ps.value === 'dnc'){ await window.moveToDnc?.([mid]); saved.push(NEXT_STEP_LABEL.dnc); }
      mark(ps);
    }
    // 상담 메모 — «상담 중»일 때만, 상담 메모 저장(saveContactDeal) 한 길
    const dealRows = DEAL_KINDS.map(k => pick(k)).filter(Boolean);
    if(dealRows.length){
      if(deal){
        dealRows.forEach(p => window.contactDealInput?.(mid, p.kind, un(p.value)));
        rerender();
        await window.saveContactDeal?.(mid);
        saved.push(dealRows.map(p => L(p.kind)).join('·'));
        mark(...dealRows);
      } else skipped.push(`${dealRows.map(p => L(p.kind)).join('·')} — «상담 중»이 아니에요`);
    }
    // 폼 채우기 — 저장은 사람이(«저장»·«추가»)
    const editRows = EDIT_KINDS.map(k => pick(k)).filter(Boolean);
    if(editRows.length){
      fill[mid] = { ...(fill[mid] || {}), edit: Object.fromEntries(editRows.map(p => [p.kind, un(p.value)])) };
      if(!ctxOf(mid)?.editOpen) window.toggleContactEdit?.(mid);
      filled.push(`${editRows.map(p => L(p.kind)).join('·')}(«저장»)`);
    }
    const np = pick('new_person');
    if(np){
      const x = np.person;
      fill[mid] = { ...(fill[mid] || {}), person: { name: un(x.name), title: un(x.title), dept: un(x.dept), phone1: un(x.phone), email: un(x.email) } };
      const k = ctx.people.length || !(ctx.co?.phone || ctx.co?.email) ? 'new' : 'rep';
      if(ctxOf(mid)?.personForm !== k) window.openPersonForm?.(mid, k);
      else rerender();
      filled.push(`${L('new_person')}(«${k === 'rep' ? '담당자로 바꾸기' : '추가'}»)`);
    }
    const all = [...saved, ...filled];
    if(all.length) trackAction('log', '컨택 AI 제안 반영', memberName(ctx.m),
      `<b>${escapeHtml(memberName(ctx.m))}</b> · ${escapeHtml(ctx.r?.name || '')} — AI 제안 반영: ${escapeHtml([...a.on].map(i => L(a.res.proposals[i].kind)).join(' · '))}`,
      { kind: 'round_member', id: mid });
    // 친 글·가림표 대응표는 여기서 지운다 — 남는 것은 반영 결과 한 줄뿐
    ask[mid] = { step: 'done', done: { saved, filled, skipped } };
    finished = true;
    rerender();
  } finally {
    if(!finished && ask[mid] === a){
      a.step = 'card';
      a.on = new Set([...a.on].filter(i => !doneIdx.has(i)));
      a.error = `반영하다 멈췄어요${doneIdx.size ? ' — 저장된 줄은 체크를 껐어요' : ''}. 남은 줄을 확인하고 다시 «반영»을 눌러 주세요`;
      rerender();
      window.alert?.('AI 제안을 반영하다 멈췄어요. 카드에서 남은 줄을 확인해 주세요.');
    }
  }
}

Object.assign(window, { aiAskOpen, aiAskClose, aiAskInput, aiAskPreview, aiAskBack, aiAskSend, aiAskCheck, aiAskApply, applyTmRule });
