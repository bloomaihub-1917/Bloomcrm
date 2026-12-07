/* ══════════════════════════════════════════════════════════════
   features/mdb/newsletter.js — 뉴스레터 발송 명단 (Master DB 왼쪽 «메일링 › 뉴스레터 명단»)

   뉴스레터 받을 주소는 연락처와 따로 둔다(newsletter_recipients — 메일 주소 한 줄 = 한 명).
   업체 홍보메일에 같이 찍혀 온 주소처럼 이름·소속을 모르는 주소가 대부분이라, 연락처로 넣으면
   Master DB가 «이름 없음»으로 차고 중복 찾기를 흐린다. 아는 사람·기업이면 id만 이어 둔다.

   여기서 하는 일(최소): 보기 · 찾기 · 수신/수신거부로 거르기 · 수신거부 표시 · 엑셀로 받기.
   로그인 때 읽지 않고 이 화면을 열 때 한 번 읽는다 — 표가 아직 없는 DB에서도 로그인이 깨지지 않는다.
   시험 로그인(test/test/test)은 testdata.js의 가짜 줄을 쓴다.
═══════════════════════════════════════════════════════════════ */
import { API_BASE_URL, currentUser, getContactById } from '../../state.js';
import { authHeaders, postToSheet, safeFetch } from '../../api.js';
import { escapeHtml, escAttr, td } from '../../utils.js';

const ui = { rows: null, loading: false, failed: false, q: '', view: 'on', src: '' };
let fixtures = null;
export const setNewsletterFixtures = (rows) => { fixtures = Array.isArray(rows) ? rows : null; ui.rows = null; };

async function load(force = false){
  if(ui.rows && !force) return;
  if(fixtures){ ui.rows = fixtures.map(r => ({ ...r })); return; }
  if(!API_BASE_URL || !currentUser){ ui.rows = []; ui.failed = true; return; }
  ui.loading = true; ui.failed = false; render();
  const rows = await safeFetch(API_BASE_URL + '/api/data?sheet=newsletter_recipients', 'newsletter_recipients', 1, await authHeaders());
  ui.loading = false;
  ui.failed = !Array.isArray(rows);
  ui.rows = Array.isArray(rows) ? rows : [];
}

const isOff = (r) => !!String(r.unsubscribed_at || '').trim();
function filtered(){
  const q = ui.q.trim().toLowerCase();
  return (ui.rows || []).filter(r => (ui.view === 'all' || (ui.view === 'off' ? isOff(r) : !isOff(r)))
    && (!ui.src || r.source === ui.src)
    && (!q || [r.email, r.name, r.org_name, r.source, r.note].some(v => String(v || '').toLowerCase().includes(q))))
    .sort((a, b) => String(b.added_at || '').localeCompare(String(a.added_at || '')) || String(a.email).localeCompare(String(b.email)));
}

/* 화면 열기 — Master DB 사이드바는 그대로 두고 본문만 바꾼다. 위 «DB» 탭을 누르면 연락처 목록으로 돌아간다 */
export async function openNewsletter(){
  document.querySelectorAll('.page').forEach(p => p.classList.remove('on'));
  document.getElementById('page-news')?.classList.add('on');
  document.getElementById('mdb-news-btn')?.classList.add('on');
  if(window.innerWidth <= 768){
    window.closeSb?.();
    /* 휴대폰 머리줄은 화면마다 하나 — router.updateMobNav와 같은 방식으로 이 화면 것만 보인다 */
    document.querySelectorAll('.mob-header').forEach(h => { h.style.display = 'none'; });
    const mh = document.getElementById('mob-h-news');
    if(mh) mh.style.display = 'flex';
  }
  render();
  await load();
  render();
}
export async function reloadNewsletter(){ await load(true); render(); }

function render(){
  const box = document.getElementById('news-body');
  if(!box) return;
  const all = ui.rows || [];
  const on = all.filter(r => !isOff(r)).length;
  const cnt = document.getElementById('ct-news');
  if(cnt) cnt.textContent = ui.rows ? String(on) : '';
  if(!ui.rows){
    box.innerHTML = `<div class="sec" style="color:var(--i4);font-size:var(--fs-12)">${ui.loading ? '명단을 읽는 중…' : ''}</div>`;
    return;
  }
  const sources = [...new Set(all.map(r => r.source).filter(Boolean))].sort();
  const list = filtered();
  const seg = (k, label, n) => `<button class="nr${ui.view === k ? ' on' : ''}" style="width:auto" onclick="setNewsView('${k}')">${label}<span class="nbg">${n}</span></button>`;
  box.innerHTML = `
    ${ui.failed ? `<div class="sec"><div class="stat-card" style="color:var(--i3)">명단을 읽지 못했어요 — 서버에 뉴스레터 표가 아직 없거나 연결이 끊겼어요.
      <span class="s">표를 만든 뒤(db/migrations/add-newsletter-recipients.js) 다시 열어 주세요.</span></div></div>` : ''}
    <div class="sec"><div class="stat-grid">
      <div class="stat-card"><div class="n">${on}</div><div class="l">보낼 주소(수신)</div></div>
      <div class="stat-card"><div class="n">${all.length - on}</div><div class="l">수신거부</div></div>
      <div class="stat-card"><div class="n">${all.filter(r => r.contact_id).length}</div><div class="l">Master DB 연락처와 이어짐</div></div>
      <div class="stat-card"><div class="n">${sources.length}</div><div class="l">출처(명단 묶음)</div></div>
    </div></div>
    <div class="sec sec-bar">
      ${seg('on', '수신', on)}${seg('off', '수신거부', all.length - on)}${seg('all', '전체', all.length)}
      <select class="fi" style="width:auto;max-width:260px" onchange="setNewsSrc(this.value)" aria-label="출처">
        <option value="">출처 전체</option>
        ${sources.map(s => `<option value="${escAttr(s)}"${ui.src === s ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}
      </select>
      <div class="srch" style="flex:1;min-width:180px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        <input type="text" id="news-q" placeholder="메일·이름·기업 검색" value="${escAttr(ui.q)}" oninput="setNewsQ(this.value)" style="width:100%"></div>
      <button class="btn bs" onclick="exportNewsletter()" ${list.length ? '' : 'disabled'}>엑셀로 받기 (${list.length})</button>
    </div>
    <div class="sec-rows" id="news-rows">${rowsHtml(list)}</div>`;
}

function rowsHtml(list){
  if(!list.length) return `<div style="color:var(--i4);font-size:var(--fs-12)">${(ui.rows || []).length ? '조건에 맞는 주소가 없어요' : '아직 명단이 없어요'}</div>`;
  return `<div class="tw" style="padding:0"><table class="news-tbl"><thead><tr>
      <th>메일</th><th>이름</th><th>기업</th><th>출처 · 추가일</th><th>수신</th></tr></thead><tbody>
    ${list.map(r => {
      const c = r.contact_id ? getContactById(r.contact_id) : null;
      const name = r.name || (c ? (c.nameKo || c.nameEn) : '');
      const org = r.org_name
        ? (r.org_id ? `<a href="#" onclick="event.preventDefault();openCoPeekOrg('${escAttr(r.org_id)}')">${escapeHtml(r.org_name)}</a>` : escapeHtml(r.org_name))
        : '<span style="color:var(--i5)">모름</span>';
      return `<tr${isOff(r) ? ' style="opacity:.55"' : ''}>
        <td style="word-break:break-all">${escapeHtml(r.email)}</td>
        <td>${r.contact_id ? `<a href="#" onclick="event.preventDefault();openContactDr('${escAttr(r.contact_id)}')" title="Master DB 연락처 열기">${escapeHtml(name || '연락처')}</a>` : escapeHtml(name) || '<span style="color:var(--i5)">-</span>'}</td>
        <td>${org}${r.org_guess ? `<div style="font-size:var(--fs-10_5);color:var(--i5)">${escapeHtml(r.org_guess)}</div>` : r.note ? `<div style="font-size:var(--fs-10_5);color:var(--i5)">${escapeHtml(r.note)}</div>` : ''}</td>
        <td><div>${escapeHtml(r.source || '-')}</div><div style="font-size:var(--fs-10_5);color:var(--i5)">${escapeHtml(r.added_at || '')}</div></td>
        <td style="white-space:nowrap">${isOff(r)
          ? `<span class="pill p-gray" title="${escAttr(r.unsubscribe_note || '')}">거부 ${escapeHtml(r.unsubscribed_at)}</span> <button class="btn bs" onclick="toggleNewsUnsub('${escAttr(r.id)}')">되돌리기</button>`
          : `<button class="btn bs" onclick="toggleNewsUnsub('${escAttr(r.id)}')">수신거부</button>`}</td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

export function setNewsView(v){ ui.view = v; render(); }
export function setNewsSrc(v){ ui.src = v; render(); }
let qTimer = null;
export function setNewsQ(v){
  ui.q = v;
  clearTimeout(qTimer);
  qTimer = setTimeout(() => {   // 검색칸은 그대로 두고 명단만 다시 그린다(입력 중 커서를 잃지 않게)
    const el = document.getElementById('news-rows');
    if(el) el.innerHTML = rowsHtml(filtered()); else render();
  }, 150);
}

/* 수신거부 표시·되돌리기 — 지우지 않는다(다시 넣지 않게 남겨 둔다) */
export async function toggleNewsUnsub(id){
  const r = (ui.rows || []).find(x => x.id === id);
  if(!r) return;
  let patch;
  if(isOff(r)) patch = { id, unsubscribed_at: '', unsubscribe_note: '' };
  else {
    const why = prompt(`${r.email}\n수신거부로 표시할까요? 사유(선택):`, '');
    if(why === null) return;
    patch = { id, unsubscribed_at: td(), unsubscribe_note: why.trim() };
  }
  const before = { unsubscribed_at: r.unsubscribed_at, unsubscribe_note: r.unsubscribe_note };
  Object.assign(r, patch);
  render();
  const w = await postToSheet({ sheet: 'newsletter_recipients', action: 'upsertPartial', data: patch }, '뉴스레터 수신거부');
  if(!w.ok){ Object.assign(r, before); render(); }
}

/* 엑셀로 받기 — 지금 보이는 목록(거르기·검색 그대로) */
export function exportNewsletter(){
  const list = filtered();
  if(!list.length || !window.XLSX) return;
  const aoa = [['메일', '이름', '기업', '기업 추정 근거', '출처', '추가일', '수신거부일', '수신거부 사유', '연락처 id', '기업 id', '메모'],
    ...list.map(r => [r.email, r.name || '', r.org_name || '', r.org_guess || '', r.source || '', r.added_at || '',
      r.unsubscribed_at || '', r.unsubscribe_note || '', r.contact_id || '', r.org_id || '', r.note || ''])];
  const ws = window.XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 32 }, { wch: 12 }, { wch: 24 }, { wch: 22 }, { wch: 26 }, { wch: 11 }, { wch: 11 }, { wch: 16 }, { wch: 18 }, { wch: 18 }, { wch: 24 }];
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, '뉴스레터 명단');
  const tag = ui.view === 'off' ? '_수신거부' : ui.view === 'all' ? '_전체' : '';
  window.XLSX.writeFile(wb, `뉴스레터_명단${tag}_${td()}.xlsx`);
}

Object.assign(window, { openNewsletter, reloadNewsletter, setNewsView, setNewsSrc, setNewsQ, toggleNewsUnsub, exportNewsletter });
