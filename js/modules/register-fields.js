/* ══════════════════════════════════════════════════════════════
   register-fields.js — 등록 링크 «받을 항목» 편집 창 (등록 링크 창의 «✏️ 받을 항목 (N)»)

   링크마다 신청서(/r/<열쇠>)에 받을 항목을 고친다 — 추가·빼기(숨김)·순서·라벨(국·영)·필수·입력 형태·선택지.
   저장하면 register_links.fields(JSON)에 들어가고, 그 링크의 신청서·접수 완료 표·확정 때 참가 메모가 이 목록을 따른다.
   한 번도 저장하지 않은 링크는 예전 기본 칸 그대로다(서버 routes/register.js FIELDS).

   잠금 — «보내는 이름»(key)은 홈페이지 폼(CRM_TOKENS)과 엑셀이 칸을 맞추는 이름이다.
     · 기본 5칸(name·org·title·email·phone)과 응답이 이미 들어온 칸은 key를 못 바꾸고, 지우는 대신 숨긴다
       (옛 응답의 값과 라벨이 신청 대기·참가 메모에 그대로 남게)
     · 이름·소속·이메일은 늘 보이고 필수(연락처를 만들 수 있어야 한다)
   미리 보기는 서버가 실제 /r/ 페이지와 같은 함수로 그린 것을 그대로 보여 준다(저장 전 목록으로).
══════════════════════════════════════════════════════════════ */
import { loadRegisterFields, saveRegisterFields, previewRegisterFields } from '../api/share-register.js';
import { escapeHtml } from '../utils.js';
import { trackAction } from '../core/audit-log.js';

const KIND = { text: '한 줄', area: '여러 줄', select: '하나 선택', multi: '복수 선택', check: '체크(동의)', number: '숫자', note: '안내 글' };
const BASE_KIND = { email: '이메일', phone: '전화' };
/* hint·hintEn = 칸 아래 도움말(비면 안 보냄 — 안 쓴 링크의 저장 모양은 예전 그대로) */
const strip = (it) => ({ k: it.k, ko: it.ko, en: it.en || '', type: it.type, need: it.type === 'note' ? false : !!it.need, hidden: !!it.hidden,
  opts: it.opts || [], ...(it.type !== 'note' && String(it.hint || '').trim() ? { hint: String(it.hint).trim() } : {}),
  ...(it.type !== 'note' && String(it.hintEn || '').trim() ? { hintEn: String(it.hintEn).trim() } : {}), ...(it.base ? { base: true } : {}) });
const optsText = (opts) => (opts || []).map((o) => (o.en ? `${o.ko} | ${o.en}` : o.ko)).join('\n');
const parseOpts = (s) => String(s || '').split('\n').map((l) => l.split('|')).map(([ko, en]) => ({ ko: (ko || '').trim(), en: (en || '').trim() })).filter((o) => o.ko);

/* 복수 선택 값은 쉼표로 이어 저장한다 — 선택지에 쉼표가 있으면 다시 읽을 때 갈라진다(서버 cleanItems도 거절) */
const COMMA_MSG = '복수 선택의 선택지에는 쉼표(,)를 쓸 수 없어요 — 가운뎃점(·)이나 «/»로 바꿔 주세요';
const hasComma = (it) => it.type === 'multi' && (it.opts || []).some((o) => o.ko.includes(','));

let ed = null;   // { token, link, evKey, items, answered, total, fixed, saved, onSaved, lang, previewOn }

export async function openRegisterFields(link, evKey, onSaved){
  if(!link || !link.token){ alert('이 링크는 열쇠가 없어 항목을 고칠 수 없어요(시험 계정)'); return; }
  const r = await loadRegisterFields(link.token);
  if(!r.ok){ alert(r.error || '항목을 불러오지 못했어요'); return; }
  ed = { token: link.token, link, evKey, onSaved, answered: r.answered || {}, total: r.total || 0,
    fixed: new Set(r.fixedKeys || []), maxItems: r.maxItems || 28, lang: 'ko', previewOn: false,
    items: (r.items || []).map((it) => ({ ...strip(it), _saved: true })) };
  ed.saved = JSON.stringify(ed.items.map(strip));
  let el = document.getElementById('reg-fields');
  if(!el){
    el = document.createElement('div');
    el.id = 'reg-fields';
    el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1200;display:flex;align-items:center;justify-content:center;padding:12px';
    el.addEventListener('click', onClick);
    el.addEventListener('input', onInput);
    el.addEventListener('change', onInput);
    document.body.appendChild(el);
  }
  render();
}

const locked = (it) => !!it.base || !!ed.answered[it.k];
const lockWhy = (it) => it.base ? '기본' : `응답 ${ed.answered[it.k]}건`;

function rowHtml(it, i){
  const fixed = ed.fixed.has(it.k), lk = locked(it);
  const key = lk
    ? `<span style="display:inline-flex;align-items:center;gap:4px;min-width:0"><code style="font-size:11px;background:var(--i7);padding:2px 6px;border-radius:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px">${escapeHtml(it.k)}</code><span title="홈페이지 폼·옛 응답이 이 이름을 써서 바꿀 수 없어요" style="font-size:10.5px;color:var(--i4);white-space:nowrap">🔒 ${escapeHtml(lockWhy(it))}</span></span>`
    : `<input class="fi" data-i="${i}" data-p="k" value="${escapeHtml(it.k)}" placeholder="보내는 이름" title="홈페이지 폼·엑셀이 이 이름으로 칸을 맞춰요" style="font-size:11.5px;width:100%">`;
  if(it.hidden) return `<div class="rf-row" style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-top:1px solid var(--i7);background:var(--rb);flex-wrap:wrap">
    <div style="width:150px;flex:none;opacity:.7">${key}</div>
    <div style="flex:1;min-width:160px;color:var(--i4);text-decoration:line-through;font-size:12px">${escapeHtml(it.ko)} <span style="text-decoration:none">· 숨김${ed.answered[it.k] ? ` — 받은 응답 ${ed.answered[it.k]}건은 남아요` : ''}</span></div>
    <button class="btn" style="font-size:11px" data-act="unhide" data-i="${i}">되살리기</button></div>`;
  const kind = it.base
    ? `<span style="font-size:12px;color:var(--i3)">${BASE_KIND[it.k] || '한 줄'}</span>`
    : `<select class="fi" data-i="${i}" data-p="type" style="font-size:11.5px;width:100%">${Object.entries(KIND).map(([k, l]) => `<option value="${k}"${it.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  const hasOpts = it.type === 'select' || it.type === 'multi';
  const act = fixed ? '<span style="font-size:11px;color:var(--i4)">고정</span>'
    : lk ? `<button class="btn" style="font-size:11px" data-act="hide" data-i="${i}" title="받은 응답은 그대로 남아요">숨김</button>`
    : `<button class="btn" style="font-size:11px;color:var(--re)" data-act="del" data-i="${i}">빼기</button>`;
  const isNew = !it._saved;
  return `<div class="rf-row" style="display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-top:1px solid var(--i7);flex-wrap:wrap${isNew ? ';background:var(--gb)' : ''}">
    <div style="display:flex;flex-direction:column;gap:2px;flex:none">
      <button class="btn" style="font-size:10px;padding:1px 6px;line-height:1.2" data-act="up" data-i="${i}" title="위로"${i ? '' : ' disabled'}>▲</button>
      <button class="btn" style="font-size:10px;padding:1px 6px;line-height:1.2" data-act="down" data-i="${i}" title="아래로"${i < ed.items.length - 1 ? '' : ' disabled'}>▼</button></div>
    <div style="width:150px;flex:none;padding-top:5px">${key}</div>
    ${it.type === 'note'
      ? `<textarea class="fi" data-i="${i}" data-p="ko" rows="3" placeholder="안내 글(국문)" style="flex:2;min-width:150px;font-size:12px;resize:vertical">${escapeHtml(it.ko)}</textarea>
    <textarea class="fi" data-i="${i}" data-p="en" rows="3" placeholder="안내 글(영문)" style="flex:1.4;min-width:120px;font-size:12px;resize:vertical">${escapeHtml(it.en || '')}</textarea>`
      : `<input class="fi" data-i="${i}" data-p="ko" value="${escapeHtml(it.ko)}" placeholder="라벨(국문)" style="flex:2;min-width:150px;font-size:12px">
    <input class="fi" data-i="${i}" data-p="en" value="${escapeHtml(it.en || '')}" placeholder="라벨(영문)" style="flex:1.4;min-width:120px;font-size:12px">`}
    <div style="width:110px;flex:none;padding-top:${it.base ? 6 : 0}px">${kind}</div>
    <div class="${hasOpts ? '' : 'rf-noopt'}" style="flex:2;min-width:160px">${hasOpts
      ? `<textarea class="fi" data-i="${i}" data-p="opts" rows="${Math.min(5, Math.max(2, (it.opts || []).length))}" placeholder="한 줄에 하나 · 국문 | English" style="font-size:11.5px;width:100%;resize:vertical">${escapeHtml(optsText(it.opts))}</textarea>
        <div data-warn="${i}" style="font-size:11px;color:var(--re);margin-top:2px;display:${hasComma(it) ? 'block' : 'none'}">${COMMA_MSG}</div>`
      : '<span style="font-size:11px;color:var(--i5)">—</span>'}</div>
    <label style="display:flex;align-items:center;gap:4px;font-size:11.5px;color:var(--i3);flex:none;padding-top:5px;white-space:nowrap${it.type === 'note' ? ';visibility:hidden' : ''}">
      <input type="checkbox" data-i="${i}" data-p="need"${it.need ? ' checked' : ''}${fixed || it.type === 'note' ? ' disabled' : ''}>필수</label>
    <div style="width:58px;flex:none;text-align:right;padding-top:2px">${act}</div>
    ${it.type === 'note' ? '' : !(it.hint || it.hintEn || it._hint) ? `<div style="flex-basis:100%;padding-left:196px">
      <button class="btn" style="font-size:10.5px;padding:1px 8px" data-act="hint" data-i="${i}" title="칸 아래에 작은 글로 나오는 안내(예: 홍보영상은 30초 이내)">＋ 도움말</button></div>` : `<div style="flex-basis:100%;display:flex;gap:8px;padding-left:196px;flex-wrap:wrap">
      <input class="fi" data-i="${i}" data-p="hint" value="${escapeHtml(it.hint || '')}" placeholder="칸 아래 도움말(국문, 비워도 돼요)" style="flex:2;min-width:150px;font-size:11.5px">
      <input class="fi" data-i="${i}" data-p="hintEn" value="${escapeHtml(it.hintEn || '')}" placeholder="도움말(영문)" style="flex:1.4;min-width:120px;font-size:11.5px">
      <span style="flex:2.6;min-width:0"></span></div>`}
  </div>`;
}

function render(){
  const el = document.getElementById('reg-fields');
  if(!el || !ed) return;
  const shown = ed.items.filter((i) => !i.hidden).length;
  const keepScroll = el.querySelector('#rf-list')?.scrollTop || 0;
  el.innerHTML = `<div style="background:var(--W);border-radius:12px;width:min(${ed.previewOn ? 1400 : 1040}px,100%);max-height:94vh;display:flex;flex-direction:column;overflow:hidden">
    <div style="padding:12px 16px;border-bottom:1px solid var(--i6);display:flex;align-items:center;gap:8px">
      <div style="font-size:14px;font-weight:700;color:var(--i1)">받을 항목 — ${escapeHtml(ed.link.title || ed.link.role)}</div>
      <span class="pill p-blue" style="font-size:10px">${escapeHtml(ed.link.role)}</span>
      <span style="font-size:11px;color:var(--i4)">${shown}칸 보임</span>
      <button class="drcls" style="margin-left:auto" data-act="close">✕</button></div>
    <div style="display:flex;flex-wrap:wrap;min-height:0;flex:1;overflow:auto">
      <div id="rf-list" style="flex:1 1 640px;min-width:0;padding:12px 16px">
        <div style="font-size:11.5px;color:var(--i4);line-height:1.55;margin-bottom:10px">이 링크의 신청서(/r/…)에 이 순서대로 나와요. 저장하면 신청서·접수 완료 화면·확정 때 참가 메모가 이 목록을 따라요.
          ${ed.link.custom ? '' : '<b style="color:var(--i2)">아직 기본 칸</b>으로 받는 링크예요 — 저장하면 이 목록으로 바뀌어요.'}</div>
        ${ed.total ? `<div style="background:var(--ab);border:1px solid var(--aml);border-radius:9px;padding:9px 12px;font-size:12px;color:var(--amk);line-height:1.55;margin-bottom:10px">
          <b>이미 받은 응답 ${ed.total}건</b> — 칸을 숨겨도 받은 값은 그대로 남아요(신청 대기·참가 메모). «보내는 이름»은 홈페이지 폼이 쓰고 있어
          응답이 들어온 칸은 바꿀 수 없어요. 라벨·순서·필수는 언제든 바꿀 수 있어요.</div>` : ''}
        <div style="border:1px solid var(--i6);border-radius:9px;overflow:hidden">
          <style>@media (max-width:720px){#reg-fields .rf-head,#reg-fields .rf-noopt{display:none !important}}</style>
          <div class="rf-head" style="display:flex;gap:8px;padding:7px 10px;font-size:11px;color:var(--i4);background:var(--i8, #f8fafc);flex-wrap:wrap">
            <span style="width:30px;flex:none"></span><span style="width:150px;flex:none">보내는 이름</span><span style="flex:2;min-width:150px">라벨(국문)</span>
            <span style="flex:1.4;min-width:120px">라벨(영문)</span><span style="width:110px;flex:none">입력 형태</span><span style="flex:2;min-width:160px">선택지</span></div>
          ${ed.items.map(rowHtml).join('')}
        </div>
        <div style="font-size:11px;color:var(--i4);margin-top:8px;line-height:1.5">개인정보 수집·이용 동의는 모든 신청서 맨 아래에 고정으로 붙어요(뺄 수 없어요). 추가 동의(촬영·홍보 활용 등)는 «체크(동의)» 형태로 더해요.
          홈페이지 폼으로 받는 링크는 새 «필수» 칸을 홈페이지가 모르면 비워 와도 접수돼요(CRM 신청서에서만 필수).</div>
        <div id="rf-msg" style="font-size:12px;margin-top:6px"></div>
      </div>
      ${ed.previewOn ? `<div style="flex:0 1 430px;min-width:0;border-left:1px solid var(--i6);background:var(--i7);display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;gap:6px;padding:8px 12px;font-size:12px;color:var(--i3)">
          <b>신청서 미리 보기</b><span style="color:var(--i4)">— 저장 전 목록</span>
          <span style="margin-left:auto"></span>
          <button class="btn${ed.lang === 'ko' ? ' bp' : ''}" style="font-size:11px" data-act="lang" data-v="ko">한국어</button>
          <button class="btn${ed.lang === 'en' ? ' bp' : ''}" style="font-size:11px" data-act="lang" data-v="en">English</button>
          <button class="btn" style="font-size:11px" data-act="preview" title="고친 내용으로 다시 그리기">↻</button></div>
        <iframe id="rf-preview" sandbox="" title="신청서 미리 보기" style="flex:1;min-height:520px;width:100%;border:0;background:#f8fafc"></iframe></div>` : ''}
    </div>
    <div style="padding:10px 16px;border-top:1px solid var(--i6);display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      <button class="btn" style="font-size:11.5px" data-act="add"${ed.items.filter((i) => !i.base).length >= ed.maxItems ? ' disabled' : ''}>＋ 항목 추가</button>
      <button class="btn" style="font-size:11.5px" data-act="preview">👁 신청서 미리 보기</button>
      <button class="btn" style="font-size:11.5px" data-act="sheet" title="홈페이지 담당에게 넘길 key·라벨·필수·선택지 표">📥 홈페이지용 필드 표</button>
      <span style="flex:1"></span>
      <button class="btn" style="font-size:11.5px" data-act="close">취소</button>
      <button class="btn bp" style="font-size:11.5px" data-act="save">저장</button></div>
  </div>`;
  const list = el.querySelector('#rf-list');
  if(list) list.scrollTop = keepScroll;
  if(ed.previewOn) refreshPreview();
}

function msg(text, warn){
  const m = document.getElementById('rf-msg');
  if(m){ m.style.color = warn ? 'var(--re)' : 'var(--g)'; m.textContent = text; }
}

function onInput(e){
  const t = e.target, i = +t.dataset.i, p = t.dataset.p;
  if(!ed || !p || !ed.items[i]) return;
  const it = ed.items[i];
  if(p === 'need') it.need = t.checked;
  else if(p === 'type'){
    if(e.type !== 'change') return;
    it.type = t.value;
    /* 안내 글은 받는 값이 없다 — 필수를 끄고, 보내는 이름이 비었으면 «안내N»으로(라벨이 긴 글이라 따라가지 않는다) */
    if(it.type === 'note'){ it.need = false; if(!it.k){ let n = 1; while(ed.items.some((x) => x.k === `안내${n}`)) n++; it.k = `안내${n}`; it._auto = false; } }
    if((it.type === 'select' || it.type === 'multi') && !(it.opts || []).length) it.opts = [];
    render();
    return;
  }
  else if(p === 'opts'){
    it.opts = parseOpts(t.value);
    const w = t.closest('.rf-row')?.querySelector(`[data-warn="${i}"]`);
    if(w) w.style.display = hasComma(it) ? 'block' : 'none';
  }
  else if(p === 'k'){ it.k = t.value.trim(); it._auto = false; }
  else {
    it[p] = t.value;
    /* 새 항목의 보내는 이름은 따로 고치기 전까지 국문 라벨을 따른다(홈페이지 JSON의 extra key도 국문) */
    if(p === 'ko' && it._auto && it.type !== 'note'){
      it.k = t.value.trim().slice(0, 40);
      const kIn = t.closest('.rf-row')?.querySelector('[data-p="k"]');
      if(kIn) kIn.value = it.k;
    }
  }
}

function onClick(e){
  const el = document.getElementById('reg-fields');
  if(e.target === el){ close(); return; }
  const b = e.target.closest('[data-act]');
  if(!b || !ed) return;
  const i = +b.dataset.i, a = b.dataset.act, items = ed.items;
  if(a === 'close') return close();
  if(a === 'up' && i > 0){ [items[i - 1], items[i]] = [items[i], items[i - 1]]; render(); }
  else if(a === 'down' && i < items.length - 1){ [items[i + 1], items[i]] = [items[i], items[i + 1]]; render(); }
  else if(a === 'hide'){ items[i].hidden = true; items[i].need = false; render(); }
  else if(a === 'unhide'){ items[i].hidden = false; render(); }
  else if(a === 'hint'){ items[i]._hint = true; render(); document.querySelector(`#reg-fields [data-p="hint"][data-i="${i}"]`)?.focus(); }
  else if(a === 'del'){ items.splice(i, 1); render(); }
  else if(a === 'add'){
    items.push({ k: '', ko: '', en: '', type: 'text', need: false, hidden: false, opts: [], _auto: true });
    render();
    const list = document.getElementById('rf-list');
    if(list){ list.scrollTop = list.scrollHeight; list.querySelectorAll('[data-p="ko"]')[items.filter((x) => !x.hidden).length - 1]?.focus(); }
  }
  else if(a === 'preview'){ ed.previewOn = true; render(); }
  else if(a === 'lang'){ ed.lang = b.dataset.v; render(); }
  else if(a === 'sheet') downloadSheet();
  else if(a === 'save') save(b);
}

function close(){
  if(ed && JSON.stringify(ed.items.map(strip)) !== ed.saved && !confirm('저장하지 않은 고침이 있어요. 닫을까요?')) return;
  document.getElementById('reg-fields')?.remove();
  ed = null;
}

/* 화면에서 먼저 거르는 것 — 서버도 같은 것을 다시 본다 */
function check(){
  const seen = new Set();
  for(const it of ed.items){
    if(!it.k) return `«${it.ko || '새 항목'}»의 보내는 이름을 적어 주세요`;
    if(seen.has(it.k)) return `보내는 이름 «${it.k}»가 두 번 있어요`;
    seen.add(it.k);
    if(!it.hidden && !String(it.ko || '').trim()) return it.type === 'note' ? `«${it.k}»의 안내 글(국문)을 적어 주세요` : `«${it.k}»의 라벨(국문)을 적어 주세요`;
    if(!it.hidden && (it.type === 'select' || it.type === 'multi') && !(it.opts || []).length) return `«${it.ko}»의 선택지를 적어 주세요`;
    if(hasComma(it)) return `«${it.ko || it.k}» — ${COMMA_MSG}`;
  }
  return '';
}

let previewSeq = 0;
async function refreshPreview(){
  const f = document.getElementById('rf-preview');
  if(!f || !ed) return;
  const bad = check();
  if(bad){ f.srcdoc = `<p style="font:13px sans-serif;color:#b91c1c;padding:16px">${escapeHtml(bad)}</p>`; return; }
  const seq = ++previewSeq;
  const r = await previewRegisterFields(ed.token, ed.items.map(strip), ed.lang);
  if(seq !== previewSeq || !document.getElementById('rf-preview')) return;
  document.getElementById('rf-preview').srcdoc = r.ok ? r.html : `<p style="font:13px sans-serif;color:#b91c1c;padding:16px">${escapeHtml(r.error || '미리 보기를 못 그렸어요')}</p>`;
}

async function save(btn){
  const bad = check();
  if(bad){ msg(bad, true); return; }
  if(btn) btn.disabled = true;
  const r = await saveRegisterFields(ed.token, ed.items.map(strip));
  if(btn) btn.disabled = false;
  if(!r.ok){ msg(r.error || '저장하지 못했어요', true); return; }
  const shown = (r.link.items || []).filter((x) => !x.hidden).length;
  trackAction('edit', '등록 링크', ed.evKey, `${r.link.role}${r.link.title ? ` · ${r.link.title}` : ''} 받을 항목 저장 (${shown}칸)`);
  const done = ed.onSaved;
  ed.saved = JSON.stringify(ed.items.map(strip));
  document.getElementById('reg-fields')?.remove();
  ed = null;
  if(done) done(r.link);
}

/* 홈페이지 담당에게 넘길 표 — 보낼 key·위치(최상위/extra)·라벨·필수·종류·선택지(저장값) */
function downloadSheet(){
  const BASE = ['name', 'org', 'title', 'email', 'phone'];
  const rows = [['#', '보낼 key', '위치', '국문 라벨', '영문 라벨', '필수', '종류', '선택지(보낼 값 = 국문)', '메모']];
  ed.items.filter((it) => !it.hidden).forEach((it, n) => rows.push([n + 1, it.k, BASE.includes(it.k) ? '최상위' : 'extra', it.ko, it.en || '',
    it.need ? '필수' : '선택', it.base ? (BASE_KIND[it.k] || '한 줄') : KIND[it.type],
    (it.opts || []).map((o) => o.ko + (o.en ? ` (${o.en})` : '')).join(' / '),
    it.type === 'check' ? "체크하면 extra에 '동의'로 보냄" : it.type === 'multi' ? '배열로 보내도 됨(쉼표로 이어 저장)'
      : it.type === 'number' ? '숫자만(0~999)' : it.type === 'note' ? '안내 글 — 보내지 않음' : '']));
  rows.push([rows.length, 'consent', '최상위', '개인정보 수집·이용 동의', 'Privacy consent', '필수', '체크(동의)', '', "값 'yes'여야 접수"]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [4, 18, 8, 28, 24, 6, 12, 50, 30].map((w) => ({ wch: w }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '필드 표');
  XLSX.writeFile(wb, `${ed.evKey}_${(ed.link.title || ed.link.role).replace(/[\\/:*?"<>|]/g, '')}_필드표.xlsx`);
}
