/* ══════════════════════════════════════════════════════════════
   contact-grid.js — 컨택 › 현황표

   엑셀 TM 현황표를 옮긴 것이다. 한 줄에 한 기업, 열은 그 행사의 차수들
   (1차 TM | 2차 TM | DM …). 칸에는 그 차수의 최근 반응·횟수·날짜만 두고,
   누르면 «오늘 할 컨택»의 그 기업 카드로 가서 기록 전체를 본다.

   엑셀로 내려받으면 지금까지 보고하던 모양으로 나온다:
     현황표  업체 · 담당자(1)(2) · 차수마다 [최근 일자 · 반응 · 횟수 · 목표 · 진행 내용]
             진행 내용은 엑셀에 손으로 적던 «10/08 16:45 계인 부재중 · 메모»를 줄마다 한 줄
     기록    한 번 걸고 보낸 것 하나가 한 줄 — 거르고 세기 좋게

   어느 행사의 표인가는 왼쪽에서 고른 차수가 정한다(그 차수의 행사). 고른 차수
   열은 진하게 보이고, 위쪽 거르기(목표 달성·연락 전 …)도 그 차수를 기준으로 한다.
══════════════════════════════════════════════════════════════ */
import { CONTACT_ROUNDS, CONTACT_ATTEMPTS, ROUND_MEMBERS } from '../state.js';
import { saveRoundMember } from '../api/exh-save.js';
import { REACTIONS, memberState, currentRoundId, isGoal, interestOf, INTEREST } from './contact-tab.js';
import { roundById, membersOf, attemptsOf, memberName, peopleOf, coOf, fullContacts, evLabel } from '../domain/rounds.js';
import { loadExcelJs } from './exh-export.js';
import { showSaveErrorToast } from '../api.js';
import { escapeHtml, escAttr } from '../utils.js';
import { trackAction } from '../core/audit-log.js';

/* 반응을 보고서 칸으로 묶는다 — TM 관심 상·중·하에 맞춰 관심 상 / 관심 중·하 / 부정 / 미연결 (DM 회신은 관심 상) */
export const BUCKET = {
  positive: '관심 상', reply: '관심 상', hold: '관심 중·하', low: '관심 중·하', negative: '부정',
  noanswer: '미연결', wrongnum: '미연결', bounce: '미연결', sent: '보냄',
};
const BUCKETS = ['관심 상', '관심 중·하', '부정', '미연결', '보냄'];

/* 파트(차수)별로 본다 — 행사 전체 1천여 곳 × 차수 26열은 한 파트 현황을 보기 어려웠다(11-27).
   part: 왼쪽에서 고른 차수 명단·열만 / event: 행사 전체 / staff: 담당자 › 파트로 묶은 엑셀식 현황(11-30) */
let gScope = (() => { try { return localStorage.getItem('ct-grid-scope') || 'part'; } catch(e){ return 'part'; } })();
export function setGridScope(v){ gScope = v; try { localStorage.setItem('ct-grid-scope', v); } catch(e){} renderGrid(); }
let gFil = 'all';   // all | todo(이 차수 연락 전) | goal(목표 달성) | open(아직 안 끝남)

/* ── 이 행사의 차수와 기업별 줄 ── */
export function gridData(evKey){
  const rounds = CONTACT_ROUNDS.filter(r => r.event_id === evKey)
    .sort((a, b) => String(a.date_from || a.created_at || '').localeCompare(String(b.date_from || b.created_at || '')));
  const byOrg = new Map();
  rounds.forEach(r => membersOf(r.id).forEach(m => {
    if(!byOrg.has(m.org_id)) byOrg.set(m.org_id, { org_id: m.org_id, name: memberName(m), sources: new Set(), cells: {} });
    const row = byOrg.get(m.org_id);
    if(m.source) row.sources.add(m.source);
    const atts = attemptsOf(m.id);
    row.cells[r.id] = { m, atts, st: memberState(m, atts) };
  }));
  const rows = [...byOrg.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  rows.forEach(row => {
    const all = Object.values(row.cells).flatMap(c => c.atts);
    row.total = all.length;
    row.last = all.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0] || null;
  });
  return { rounds, rows };
}

/* 차수 하나의 숫자 — 명단·연락한 곳·최근 반응별·목표 */
export function roundStats(r, rows){
  const st = { members: 0, touched: 0, goal: 0, attempts: 0 };
  BUCKETS.forEach(b => { st[b] = 0; });
  rows.forEach(row => {
    const c = row.cells[r.id];
    if(!c) return;
    st.members++;
    st.attempts += c.atts.length;
    if(c.atts.length){ st.touched++; const b = BUCKET[c.atts[0].reaction]; if(b) st[b]++; }
    if(isGoal(c.m)) st.goal++;
  });
  return st;
}

/* ══════════════════════════════════════════
   화면
══════════════════════════════════════════ */
export function renderGrid(){
  const el = document.getElementById('v-grid');
  if(!el) return;
  const cur = roundById(currentRoundId());
  if(!cur){
    el.innerHTML = `<div class="empty" style="height:auto;padding:60px 20px"><p style="font-size:var(--fs-12)">왼쪽에서 차수를 고르거나 새로 만드세요</p>
      <button class="btn bp bs" onclick="openRoundEditor()">차수 만들기</button></div>`;
    return;
  }
  const data = gridData(cur.event_id);
  if(gScope === 'staff') return renderStaffGrid(el, cur, data);
  const part = gScope === 'part';
  const rounds = part ? data.rounds.filter(r => r.id === cur.id) : data.rounds;
  const rows = part ? data.rows.filter(row => row.cells[cur.id]) : data.rows;
  const allStats = data.rounds.map(r => ({ r, s: roundStats(r, data.rows) }));
  const q = ((document.getElementById('crm-q') || {}).value || '').trim().toLowerCase();
  const list = rows.filter(row => {
    const c = row.cells[cur.id];
    if(gFil === 'todo' && !(c && !c.atts.length && !c.m.closed_at && !isGoal(c.m))) return false;
    if(gFil === 'goal' && !(c && isGoal(c.m))) return false;
    if(part && gB && !(c && c.atts[0] && BUCKET[c.atts[0].reaction] === gB)) return false;
    if(gFil === 'open' && !(c && c.st !== 'done')) return false;
    if(!q) return true;
    const co = coOf(row.org_id);
    return [row.name, co?.nameEn, ...row.sources, ...fullContacts(co).flatMap(p => [p.nameKo, p.nameEn, p.phone1, p.phone2])]
      .filter(Boolean).join(' ').toLowerCase().includes(q);
  });
  const stats = Object.fromEntries(rounds.map(r => [r.id, roundStats(r, rows)]));
  const seg = (k, l) => `<button class="seg-b${gFil === k ? ' on' : ''}" onclick="setGridFil('${k}')">${l}</button>`;
  const th = 'position:sticky;top:0;background:var(--i8);z-index:1;font-size:var(--fs-11);text-align:left;padding:7px 8px;border-bottom:1px solid var(--i6);white-space:nowrap';
  const td = 'padding:6px 8px;border-bottom:1px solid var(--i7);font-size:var(--fs-11_5);vertical-align:top';

  el.innerHTML = `
    <div class="tbar" style="flex-wrap:wrap;gap:8px">
      <div class="seg"><button class="seg-b${part ? ' on' : ''}" onclick="setGridScope('part')">파트별</button><button class="seg-b${part ? '' : ' on'}" onclick="setGridScope('event')">행사 전체</button><button class="seg-b" onclick="setGridScope('staff')">담당자별</button></div>
      <span style="font-size:var(--fs-13);font-weight:700">${escapeHtml(part ? cur.name : evLabel(cur.event_id))}</span>
      <span style="font-size:var(--fs-11);color:var(--i4)">${part ? `${escapeHtml(evLabel(cur.event_id))} · ${rows.length}곳` : `차수 ${rounds.length}개 · ${rows.length}곳`}</span>
      <div class="seg">${seg('all', '전체')}${seg('todo', '연락 전')}${seg('open', '안 끝남')}${seg('goal', '목표 달성')}</div>
      <span class="tct">${list.length}곳</span>
      ${part && gB ? `<span class="pill p-blue" style="cursor:pointer" onclick="setGridB('')" title="거르기 풀기">${escapeHtml(gB)}만 ✕</span>` : ''}
    </div>
    ${part ? partStrip(allStats, cur.id) : ''}
    <div class="tw"><table style="width:100%;border-collapse:collapse;min-width:${part ? 1500 : 360 + rounds.length * 150}px">
      <thead><tr>
        <th style="${th};width:34px">No</th>
        <th style="${th}">기업</th>
        <th style="${th}">담당자</th>
        ${part ? PART_HEAD.map(h => `<th style="${th}">${h}</th>`).join('') : rounds.map(r => {
          const s = stats[r.id];
          const on = r.id === cur.id;
          return `<th style="${th};${on ? 'background:var(--ad);color:var(--a)' : ''};cursor:pointer" onclick="pickRound('${escAttr(r.id)}')" title="${escapeHtml(r.purpose || '')}">
            <div>${escapeHtml(r.channel || 'TM')} · ${escapeHtml(r.name)}</div>
            <div style="font-weight:400;color:var(--i4);font-size:var(--fs-10_5);margin-top:2px">연락 ${s.touched}/${s.members} · 목표 ${s.goal}</div>
            <div style="font-weight:400;font-size:var(--fs-10_5);margin-top:1px">${BUCKETS.filter(b => s[b]).map(b => `${b} ${s[b]}`).join(' · ') || '<span style="color:var(--i5)">기록 없음</span>'}</div></th>`;
        }).join('')}
        ${part ? "" : `<th style="${th}">최근 연락</th>`}
      </tr></thead>
      <tbody>${list.length ? list.map((row, i) => {
        const p = primaryPeople(row)[0];
        return `<tr>
          <td style="${td};color:var(--i4)">${i + 1}</td>
          <td style="${td}"><div style="font-weight:600">${escapeHtml(row.name)}</div>
            ${row.sources.size ? `<div style="font-size:var(--fs-10_5);color:var(--i4)">${escapeHtml([...row.sources].join(' · '))}</div>` : ''}</td>
          <td style="${td}">${p ? `${escapeHtml(p.nameKo || p.nameEn || '')} <span style="color:var(--i4)">${escapeHtml(p.titleKo || '')}</span>
            <div style="font-size:var(--fs-10_5);color:var(--i4)">${escapeHtml(p.phone2 || p.phone1 || '')}</div>` : '<span style="color:var(--i5)">—</span>'}</td>
          ${part ? partCells(row.cells[cur.id], cur, td) : rounds.map(r => cellHtml(row.cells[r.id], r, r.id === cur.id, td)).join('')}
          ${part ? "" : `<td style="${td};white-space:nowrap;color:var(--i3)">${row.last ? `${escapeHtml(String(row.last.at).slice(5, 10))} ${escapeHtml(row.last.by_name || '')}<div style="font-size:var(--fs-10_5);color:var(--i4)">총 ${row.total}번</div>` : '<span style="color:var(--i5)">—</span>'}</td>`}
        </tr>`;
      }).join('') : `<tr><td colspan="${part ? 3 + PART_HEAD.length : 4 + rounds.length}" style="${td};text-align:center;color:var(--i4);padding:30px">${rows.length ? '해당하는 곳이 없어요' : '이 행사 차수에 명단이 아직 없어요'}</td></tr>`}</tbody>
    </table></div>`;
}

/* 파트별 한눈에 — 차수마다 명단·연락·진행률·목표, 누르면 그 파트로 */
function partStrip(allStats, curId){
  const cell = 'padding:5px 8px;border-bottom:1px solid var(--i7);font-size:var(--fs-11);white-space:nowrap';
  return `<div class="sec" style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;min-width:640px">
    <thead><tr style="background:var(--i8);color:var(--i3)">${['파트(차수)', '명단', '연락함', '진행률', '관심 상', '관심 중·하', '부정', '미연결', '목표 달성']
      .map((h, i) => `<th style="${cell};text-align:${i ? 'right' : 'left'};font-weight:600">${h}</th>`).join('')}</tr></thead>
    <tbody>${allStats.map(({ r, s }) => {
      const pct = s.members ? Math.round(s.touched / s.members * 100) : 0;
      const on = r.id === curId;
      return `<tr onclick="pickRound('${escAttr(r.id)}')" style="cursor:pointer;${on ? 'background:var(--ad);font-weight:700;color:var(--a)' : ''}">
        <td style="${cell}">${escapeHtml(r.channel || 'TM')} · ${escapeHtml(r.name)}</td>
        <td style="${cell};text-align:right">${s.members}</td>
        <td style="${cell};text-align:right">${s.touched}</td>
        <td style="${cell};text-align:right"><span style="display:inline-block;width:50px;height:6px;background:var(--i7);border-radius:3px;vertical-align:middle;margin-right:4px"><span style="display:block;height:6px;width:${pct}%;background:var(--a);border-radius:3px"></span></span>${pct}%</td>
        ${['관심 상', '관심 중·하', '부정', '미연결'].map(b => `<td style="${cell};text-align:right;color:${s[b] ? 'var(--a)' : 'var(--i5)'}${s[b] ? ';text-decoration:underline' : ''}${on && gB === b ? ';background:var(--a);color:#fff' : ''}"
          ${s[b] ? `onclick="event.stopPropagation();pickRound('${escAttr(r.id)}');setGridB('${escAttr(b)}',undefined,'${escAttr(r.id)}')" title="${escapeHtml(b)}인 곳만 보기"` : ''}>${s[b] || '·'}</td>`).join('')}
        <td style="${cell};text-align:right;color:var(--g);font-weight:600">${s.goal}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

/* 파트별 — 고른 차수 한 곳의 관심도·최근 반응·횟수·최근 연락·1~3회차(날짜 | 내용)를 칸으로 펼친다
   관심도는 상·중·하만 — 드롭다운으로 고치면 round_members.interest에 남고, 비어 있으면 기록의 마지막 관심 반응 */
export const INT3 = ['상', '중', '하'];
const INT_FROM = { positive: '상', hold: '중', low: '하' };
export const interest3 = (m, atts) => INT3.includes(m.interest) ? m.interest : (INT_FROM[interestOf(atts)] || '');
export const PART_HEAD = ['관심도', '최근 반응', '횟수', '최근 연락', '1회차 날짜', '1회차 내용', '2회차 날짜', '2회차 내용', '3회차 날짜', '3회차 내용'];
const tmOf = (atts, r) => atts.filter(a => String(a.channel || r?.channel || 'TM').toUpperCase() !== 'DM');
function partCells(c, r, td){
  if(!c) return `<td colspan="${PART_HEAD.length}" style="${td};color:var(--i5)">—</td>`;
  const a = c.atts[0];
  const R = a && REACTIONS[a.reaction];
  const it = interest3(c.m, c.atts);
  const lastTm = tmOf(c.atts, r)[0];          // 최근 연락 — TM 회차의 가장 최근 날짜만
  const asc = c.atts.slice().reverse();       // 회차는 오래된 것부터
  const go = `onclick="openRoundMember('${escAttr(c.m.id)}')" style="${td};cursor:pointer`;
  const lineOf = (x) => [REACTIONS[x.reaction]?.label || '', x.note || ''].filter(Boolean).join(' — ');
  return `<td style="${td}"><select onchange="setMemberInterest('${escAttr(c.m.id)}', this.value)" title="${c.m.interest ? '직접 고른 관심도' : '기록에서 나온 관심도 — 고르면 이 값으로 남아요'}"
      style="font-size:var(--fs-11_5);padding:2px 4px;border:1px solid ${it ? 'var(--a)' : 'var(--i6)'};border-radius:var(--rs);color:${it ? 'var(--a)' : 'var(--i4)'};font-weight:${c.m.interest ? 700 : 400}">
      <option value="">—</option>${INT3.map(v => `<option${v === it ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
    <td ${go}">${isGoal(c.m) ? `<span class="pill p-green">✓ ${escapeHtml(r.goal || '목표')}</span>` : c.m.closed_at ? '<span class="pill p-gray">끝냄</span>'
      : a ? `<span class="pill ${R?.cls || 'p-gray'}">${escapeHtml(R?.label || a.reaction)}</span>` : `<span style="color:var(--a);font-size:var(--fs-11)">${r.channel === 'DM' ? '보낼 차례' : '걸 차례'}</span>`}</td>
    <td ${go};text-align:center">${c.atts.length || ''}</td>
    <td ${go};white-space:nowrap;color:var(--i3)">${lastTm ? escapeHtml(String(lastTm.at).slice(5, 10).replace('-', '/')) : ''}</td>
    ${[0, 1, 2].map(i => { const x = asc[i]; return `<td ${go};white-space:nowrap;color:var(--i3)">${x ? escapeHtml(String(x.at).slice(5, 10).replace('-', '/')) : ''}</td>
      <td ${go};white-space:normal;min-width:150px;line-height:1.45">${x ? escapeHtml(lineOf(x)) : ''}${i === 2 && asc.length > 3 ? `<div style="color:var(--i4);font-size:var(--fs-10_5)">… 외 ${asc.length - 3}번</div>` : ''}</td>`; }).join('')}`;
}
export async function setMemberInterest(mid, v){
  const m = ROUND_MEMBERS.find(x => x.id === mid);
  if(!m) return;
  const before = m.interest || '';
  m.interest = INT3.includes(v) ? v : '';
  const res = await saveRoundMember({ id: m.id, interest: m.interest });
  if(!res.ok){ m.interest = before; showSaveErrorToast('관심도를 저장하지 못했어요'); }
  renderGrid();
}
function cellHtml(c, r, on, td){
  const bg = on ? ';background:var(--selb)' : '';
  if(!c) return `<td style="${td}${bg};color:var(--i5)">—</td>`;
  const a = c.atts[0];
  const R = a && REACTIONS[a.reaction];
  const head = isGoal(c.m) ? `<span class="pill p-green">✓ ${escapeHtml(r.goal || '목표')}</span>`
    : c.m.closed_at ? `<span class="pill p-gray">끝냄</span>`
    : a ? `<span class="pill ${R?.cls || 'p-gray'}">${escapeHtml(R?.label || a.reaction)}</span>`
    : `<span style="color:var(--a);font-size:var(--fs-11)">${r.channel === 'TM' ? '걸 차례' : '보낼 차례'}</span>`;
  return `<td style="${td}${bg};cursor:pointer" onclick="openRoundMember('${escAttr(c.m.id)}')" title="${escapeHtml(a?.note || '')}">
    ${head}${c.atts.length ? ` <span style="font-size:var(--fs-10_5);color:var(--i4)">${c.atts.length}번 · ${escapeHtml(String(a.at).slice(5, 10))}</span>` : ''}
    ${a?.note ? `<div style="font-size:var(--fs-10_5);color:var(--i3);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(a.note)}</div>` : ''}
  </td>`;
}

/* 담당자 — 최근에 통화한 사람이 먼저, 그다음 번호가 있는 사람 */
function primaryPeople(row){
  const anyMember = Object.values(row.cells)[0]?.m;
  if(!anyMember) return [];
  const people = peopleOf(anyMember);
  const lastCid = row.last?.contact_id;
  return people.slice().sort((a, b) => (String(b.id) === String(lastCid)) - (String(a.id) === String(lastCid)));
}

export function setGridFil(k){ gFil = k; renderGrid(); }

/* ══════════════════════════════════════════
   담당자별 — 담당자 › 파트(차수) › 기업. 엑셀 TM 현황(DM 1·2차 · TM 1·2·3차 일자 · 횟수 · 반응 · 확정 · 진행 내용)과
   위에 «TM 현황» 요약표(주간누적 TM·DM · 오늘 TM 반응별 · 오늘 DM 보낸 수 · 총계 반응별 · 전체 수 · 진행률).
   담당 = 명단 줄의 담당 배정, 없으면 차수 담당.
══════════════════════════════════════════ */
let gStaff = '';
const gFold = new Set();   // 담당자별 — 접어 둔 담당자
const gPFold = new Set();  // 담당자별 — 접어 둔 파트(담당|차수 id)
export function toggleGridFold(owner){
  if(owner === '*all') { gFold.clear(); gPFold.clear(); }
  else if(owner === '*none') { (window.__gOwners || []).forEach(o => gFold.add(o)); }
  else if(owner === '*parts') { gFold.clear(); (window.__gParts || []).forEach(k => gPFold.add(k)); }
  else gFold.has(owner) ? gFold.delete(owner) : gFold.add(owner);
  renderGrid();
}
export function toggleGridPartFold(k){ gPFold.has(k) ? gPFold.delete(k) : gPFold.add(k); renderGrid(); }
let gB = '', gPart = '';   // 반응 숫자를 누르면 — 그 반응(마지막 반응)인 곳만, 파트를 눌렀으면 그 파트만
export function setGridB(b, owner, rid){
  if(gB === b && gPart === (rid || '') && (owner === undefined || (owner || '') === gStaff)){ gB = ''; gPart = ''; }
  else { gB = b || ''; gPart = rid || ''; if(owner !== undefined) gStaff = owner || ''; }
  renderGrid();
}
export function setGridStaff(v){ gStaff = v || ''; renderGrid(); }
const SUM_B = ['관심 상', '관심 중·하', '부정', '미연결'];
const dOf = (a) => String(a.at || '').slice(0, 10);
const md = (a) => a ? dOf(a).slice(5).replace('-', '/') : '';
function staffData(data){
  const t = new Date(); const p = (v) => String(v).padStart(2, '0');
  const ymd = (x) => `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  const today = ymd(t);
  const w = new Date(t); w.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const mon = ymd(w);
  const groups = new Map();   // 담당 → Map(차수 id → { r, items })
  data.rows.forEach(row => Object.entries(row.cells).forEach(([rid, c]) => {
    const r = roundById(rid);
    const owner = c.m.assignee || r?.owner || '(담당 없음)';
    if(!groups.has(owner)) groups.set(owner, new Map());
    const g = groups.get(owner);
    if(!g.has(rid)) g.set(rid, { r, items: [] });
    g.get(rid).items.push({ row, c });
  }));
  const stat = (items) => {
    /* 오늘·주간은 TM·DM을 나눈다 — DM은 보내기만 하니 보낸 수, 관심도는 TM 반응으로 센다 */
    const s = { total: items.length, touched: 0, week: 0, weekDm: 0, day: 0, dayDm: 0, goal: 0 };
    SUM_B.forEach(b => { s[b] = 0; s['d' + b] = 0; });
    items.forEach(({ c }) => {
      const isDm = (a) => String(a.channel || roundById(c.m.round_id)?.channel || 'TM').toUpperCase() === 'DM';
      if(c.atts.length){ s.touched++; const b = BUCKET[c.atts[0].reaction]; if(s[b] !== undefined) s[b]++; }
      c.atts.filter(a => dOf(a) >= mon).forEach(a => { if(isDm(a)) s.weekDm++; else s.week++; });
      c.atts.filter(a => dOf(a) === today).forEach(a => {
        if(isDm(a)){ s.dayDm++; return; }
        s.day++; const b = BUCKET[a.reaction]; if(s['d' + b] !== undefined) s['d' + b]++;
      });
      if(isGoal(c.m)) s.goal++;
    });
    return s;
  };
  const list = [...groups.entries()]
    .sort((a, b) => (a[0] === '(담당 없음)') - (b[0] === '(담당 없음)') || a[0].localeCompare(b[0], 'ko'))
    .map(([owner, g]) => {
      const parts = [...g.values()].sort((a, b) => String(a.r?.name || '').localeCompare(String(b.r?.name || ''), 'ko'))
        .map(x => ({ ...x, items: x.items.sort((a, b) => a.row.name.localeCompare(b.row.name, 'ko')), s: stat(x.items) }));
      return { owner, parts, s: stat(parts.flatMap(x => x.items)) };
    });
  return { list, today, mon };
}
/* 한 곳의 엑셀식 칸 — DM·TM 일자는 오래된 것부터 1차·2차… */
function excelCells(c, r){
  const asc = c.atts.slice().reverse();
  const ch = (a) => String(a.channel || r?.channel || 'TM').toUpperCase();
  const dm = asc.filter(a => ch(a) === 'DM'), tm = asc.filter(a => ch(a) !== 'DM');
  const a0 = c.atts[0];
  return { dm1: md(dm[0]), dm2: md(dm[1]), tm1: md(tm[0]), tm2: md(tm[1]), tm3: md(tm[2]), tmN: tm.length,
    b: a0 ? BUCKET[a0.reaction] : '', goal: c.m.goal_at || '', note: (c.atts.find(a => a.note) || {}).note || '' };
}
function renderStaffGrid(el, cur, data){
  const { list, today, mon } = staffData(data);
  const shown = list.filter(g => !gStaff || g.owner === gStaff);
  const q = ((document.getElementById('crm-q') || {}).value || '').trim().toLowerCase();
  const th = 'position:sticky;top:0;background:var(--i8);z-index:1;font-size:var(--fs-11);padding:6px 7px;border-bottom:1px solid var(--i6);white-space:nowrap;text-align:center';
  const td = 'padding:5px 7px;border-bottom:1px solid var(--i7);font-size:var(--fs-11_5);white-space:nowrap';
  const n = (v) => v ? v : '<span style="color:var(--i5)">-</span>';
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const sl = (d) => d.slice(5).replace('-', '/');
  /* 요약 — 엑셀 «3) TM 현황» */
  const bCell = (b, v, owner, rid) => {
    const on = gB === b && gPart === (rid || '') && gStaff === (owner || '');
    return `<td style="${td};text-align:right;${v ? 'cursor:pointer;color:var(--a);text-decoration:underline' : ''}${on ? ';background:var(--ad);font-weight:700' : ''}"
      ${v ? `onclick="setGridB('${escAttr(b)}','${escAttr(owner || '')}','${escAttr(rid || '')}')" title="${escapeHtml(b)}인 곳만 아래 목록에 보기"` : ''}>${n(v)}</td>`;
  };
  const sumRow = (label, s, style = '', owner = '', rid = '') => `<tr style="${style}"><td style="${td};text-align:left">${label}</td>
    <td style="${td};text-align:right">${n(s.week)}</td><td style="${td};text-align:right">${n(s.weekDm)}</td>
    <td style="${td};text-align:right;font-weight:600">${n(s.day)}</td>
    ${SUM_B.map(b => `<td style="${td};text-align:right">${n(s['d' + b])}</td>`).join('')}
    <td style="${td};text-align:right;font-weight:600">${n(s.dayDm)}</td>
    ${SUM_B.map(b => bCell(b, s[b], owner, rid)).join('')}
    <td style="${td};text-align:right;font-weight:700">${s.touched}</td>
    <td style="${td};text-align:right">${s.total}</td><td style="${td};text-align:right;color:var(--a);font-weight:600">${pct(s.touched, s.total)}%</td>
    <td style="${td};text-align:right;color:var(--g);font-weight:600">${n(s.goal)}</td></tr>`;
  const tot = { week: 0, weekDm: 0, day: 0, dayDm: 0, touched: 0, total: 0, goal: 0 };
  SUM_B.forEach(b => { tot[b] = 0; tot['d' + b] = 0; });
  shown.forEach(g => Object.keys(tot).forEach(k => { tot[k] += g.s[k]; }));
  const summary = `<div class="sec" style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;min-width:900px">
    <thead><tr><th style="${th}" rowspan="2">구분 (담당 › 파트)</th><th style="${th}" colspan="2">주간누적 <span style="font-weight:400;color:var(--i4)">${sl(mon)}~</span></th>
      <th style="${th}" colspan="5">오늘 ${sl(today)} TM</th><th style="${th}">오늘 DM</th><th style="${th};background:var(--ad)" colspan="5">총계 (곳마다 마지막 반응)</th>
      <th style="${th}" rowspan="2">전체 수</th><th style="${th}" rowspan="2">진행률</th><th style="${th}" rowspan="2">목표 달성</th></tr>
    <tr><th style="${th}">TM</th><th style="${th}">DM</th><th style="${th}">진행</th>${SUM_B.map(b => `<th style="${th}">${b}</th>`).join('')}<th style="${th}">보낸 수</th>${SUM_B.map(b => `<th style="${th};background:var(--ad)">${b}</th>`).join('')}<th style="${th};background:var(--ad)">계</th></tr></thead>
    <tbody>${shown.map(g => sumRow(`<span style="cursor:pointer" onclick="toggleGridFold('${escAttr(g.owner)}')">${gFold.has(g.owner) ? '▸' : '▾'} <b>${escapeHtml(g.owner)}</b></span>`, g.s, 'background:var(--i9)', g.owner) +
      (gFold.has(g.owner) ? [] : g.parts).map(x => sumRow(`<span style="padding-left:14px;cursor:pointer;color:var(--a)" onclick="pickRound('${escAttr(x.r?.id || '')}')">${escapeHtml(x.r?.channel || 'TM')} · ${escapeHtml(x.r?.name || '')}</span>`, x.s, '', g.owner, x.r?.id)).join('')).join('')}
      ${shown.length > 1 ? sumRow('<b>합계</b>', tot, 'font-weight:700;background:var(--i8)') : ''}</tbody></table></div>`;
  /* 명단 — 엑셀 TM 현황 시트 */
  let no = 0;
  const hit = (row) => !q || [row.name, ...fullContacts(coOf(row.org_id)).flatMap(p => [p.nameKo, p.nameEn, p.phone1, p.phone2, p.email1])]
    .filter(Boolean).join(' ').toLowerCase().includes(q);
  const partBody = (g, x) => {
      if(gPart && x.r?.id !== gPart) return '';
      const items = x.items.filter(({ row, c }) => hit(row) && (!gB || (c.atts[0] && BUCKET[c.atts[0].reaction] === gB)));
      if(!items.length) return '';
      const pk = `${g.owner}|${x.r?.id || ''}`, pf = gPFold.has(pk);
      return `<tr><td colspan="17" style="${td};background:var(--i9);font-weight:600;padding-left:18px;cursor:pointer" onclick="toggleGridPartFold('${escAttr(pk)}')" title="${pf ? '펼치기' : '접기'}"><span style="display:inline-block;width:14px">${pf ? '▸' : '▾'}</span>${escapeHtml(x.r?.channel || 'TM')} · ${escapeHtml(x.r?.name || '')}
        <span style="font-weight:400;color:var(--i4)"> ${x.s.touched}/${x.s.total}곳</span></td></tr>` +
      (pf ? [] : items).map(({ row, c }) => {
        const e = excelCells(c, x.r);
        const p = peopleOf(c.m)[0];
        const mark = (b) => `<td style="${td};text-align:center;color:var(--a);font-weight:700">${e.b === b ? 'O' : ''}</td>`;
        return `<tr style="cursor:pointer" onclick="openRoundMember('${escAttr(c.m.id)}')">
          <td style="${td};color:var(--i4)">${++no}</td>
          <td style="${td};font-weight:600;white-space:normal">${escapeHtml(row.name)}</td>
          <td style="${td}">${escapeHtml(p ? (p.nameKo || p.nameEn || '') : '')}</td>
          <td style="${td};color:var(--i3)">${escapeHtml(p ? (p.phone2 || p.phone1 || '') : '')}</td>
          <td style="${td};color:var(--i3)">${escapeHtml(p?.email1 || '')}</td>
          <td style="${td}">${e.dm1}</td><td style="${td}">${e.dm2}</td>
          <td style="${td}">${e.tm1}</td><td style="${td}">${e.tm2}</td><td style="${td}">${e.tm3}</td>
          <td style="${td};text-align:center">${e.tmN ? e.tmN + '회' : ''}</td>
          ${SUM_B.map(mark).join('')}
          <td style="${td};color:var(--g)">${escapeHtml(e.goal)}</td>
          <td style="${td};white-space:normal;color:var(--i3);min-width:200px">${escapeHtml(e.note)}</td></tr>`;
      }).join('');
  };
  window.__gOwners = shown.map(g => g.owner);
  window.__gParts = shown.flatMap(g => g.parts.map(x => `${g.owner}|${x.r?.id || ''}`));
  const body = shown.map(g => { const fold = gFold.has(g.owner); const inner = g.parts.map(x => partBody(g, x)).join(''); return inner ? `<tr><td colspan="17" style="${td};background:var(--ad);font-weight:700;cursor:pointer" onclick="toggleGridFold('${escAttr(g.owner)}')" title="${fold ? '펼치기' : '접기'}"><span style="display:inline-block;width:14px">${fold ? '▸' : '▾'}</span>${escapeHtml(g.owner)}
      <span style="font-weight:400;color:var(--i3)"> — ${g.s.touched}/${g.s.total}곳 연락 · 목표 ${g.s.goal}</span></td></tr>` + (fold ? '' : inner) : ''; }).join('');
  el.innerHTML = `
    <div class="tbar" style="flex-wrap:wrap;gap:8px">
      <div class="seg"><button class="seg-b" onclick="setGridScope('part')">파트별</button><button class="seg-b" onclick="setGridScope('event')">행사 전체</button><button class="seg-b on" onclick="setGridScope('staff')">담당자별</button></div>
      <span style="font-size:var(--fs-13);font-weight:700">${escapeHtml(evLabel(cur.event_id))}</span>
      <select onchange="setGridStaff(this.value)" style="font-size:var(--fs-11_5);border:1px solid var(--i6);border-radius:5px;padding:3px 5px">
        <option value="">담당자 전체</option>${list.map(g => `<option value="${escAttr(g.owner)}"${gStaff === g.owner ? ' selected' : ''}>${escapeHtml(g.owner)}</option>`).join('')}</select>
      <span class="tct">${no}곳</span>
      ${gB ? `<span class="pill p-blue" style="cursor:pointer" onclick="setGridB('')" title="거르기 풀기">${escapeHtml(gB)}만${gPart ? ` · ${escapeHtml(roundById(gPart)?.name || '')}` : ''} ✕</span>` : ''}
      <span style="margin-left:auto;display:inline-flex;gap:4px"><button class="btn bs" onclick="toggleGridFold('*all')">모두 펼치기</button><button class="btn bs" onclick="toggleGridFold('*parts')">파트까지만</button><button class="btn bs" onclick="toggleGridFold('*none')">모두 접기</button></span>
      <button class="btn bs" onclick="exportStaffGrid()">엑셀로 받기</button>
    </div>
    ${summary}
    <div class="tw"><table style="width:100%;border-collapse:collapse;min-width:1200px">
      <thead><tr><th style="${th}" rowspan="2">No</th><th style="${th}" rowspan="2">기업</th><th style="${th}" colspan="3">담당자</th>
        <th style="${th}" colspan="2">DM 활동</th><th style="${th}" colspan="4">TM 활동</th><th style="${th}" colspan="4">반응</th>
        <th style="${th}" rowspan="2">확정</th><th style="${th}" rowspan="2">진행 내용</th></tr>
      <tr><th style="${th}">성명</th><th style="${th}">연락처</th><th style="${th}">이메일</th><th style="${th}">1차</th><th style="${th}">2차</th>
        <th style="${th}">1차</th><th style="${th}">2차</th><th style="${th}">3차</th><th style="${th}">TM 횟수</th>${SUM_B.map(b => `<th style="${th}">${b}</th>`).join('')}</tr></thead>
      <tbody>${body || `<tr><td colspan="17" style="${td};text-align:center;color:var(--i4);padding:30px">명단이 없어요</td></tr>`}</tbody></table></div>`;
}

/* ══════════════════════════════════════════
   엑셀
══════════════════════════════════════════ */
const FONT = { name: '맑은 고딕', size: 9 };
const C_GROUP = 'FF1F3864', C_HEAD = 'FF305496', C_CUR = 'FFD9E1F2';
const BORDER = { style: 'thin', color: { argb: 'FFD9D9D9' } };
const fillOf = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const headCell = (cell, argb, v) => {
  cell.value = v;
  cell.font = { ...FONT, bold: true, color: { argb: 'FFFFFFFF' } };
  cell.fill = fillOf(argb);
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
};
const attLine = (a) => [String(a.at || '').slice(5).replace('-', '/'), a.by_name, a.channel,
  REACTIONS[a.reaction]?.label || a.reaction, a.contact_name, a.note].filter(Boolean).join(' ');

const BASE_COLS = [
  ['No', 5], ['명단', 14], ['국가', 9], ['기업명', 24],
  ['담당자(1) 성명', 10], ['부서·직위', 14], ['전화', 14], ['휴대폰', 14], ['이메일', 22],
  ['담당자(2) 성명', 10], ['전화', 14], ['이메일', 22],
];
const ROUND_COLS = [['최근 일자', 11], ['반응', 8], ['횟수', 6], ['목표', 10], ['진행 내용', 46]];

/* ── 발주처 보고 양식 «기업리스트(국내)·(해외)» — BK2022 전시 DM,TM 현황보고.xlsx와 같은 칸 ──
   한 줄에 한 기업, 행사의 모든 차수 기록을 합쳐 DM 1·2차 / TM 1~3차 일자, 마지막 반응(긍정·보류·부정), 신청.
   2행 묶음 머리, 3행 칸마다 개수, 4행 머리글 — 양식 그대로 */
const KR_RE = /^(|한국|대한민국|korea|republic of korea|south korea|kr|kor)$/i;
const RPT_COLS = [
  ['No', 5], ['출처', 16], ['국가', 9], ['구분', 10], ['확인용', 22], ['회사명(영문)', 26],
  ['담당자', 10], ['직함', 12], ['연락처', 14], ['휴대전화', 14], ['이메일', 24],
  ['1차', 7], ['2차', 7], ['발송 수', 6], ['수신확인', 8], ['수신 수', 6],
  ['1차', 7], ['2차', 7], ['3차', 7], ['TM횟수', 6],
  ['긍정', 5], ['보류', 5], ['부정', 5], ['신청', 5], ['신청일', 9], ['진행 내용', 50],
];
const RPT_GROUPS = [[7, 11, '기업정보'], [12, 16, 'DM 활동 내역'], [17, 20, 'TM 활동 내역'], [21, 23, '반응'], [24, 25, '확정'], [26, 26, '참고 사항']];
/* 엑셀 날짜는 UTC로 적힌다 — 그 날짜 자정 UTC로 만들어야 하루 밀리지 않는다 */
const ymdDate = (s) => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3])) : ''; };
const toDate = (a) => ymdDate(a?.at);

function reportRow(row, rounds){
  const co = coOf(row.org_id);
  const [p] = primaryPeople(row);
  const items = rounds.flatMap(r => { const c = row.cells[r.id]; return c ? c.atts.map(a => ({ a, ch: String(a.channel || r.channel || 'TM').toUpperCase() })) : []; })
    .sort((x, y) => String(x.a.at || '').localeCompare(String(y.a.at || '')));
  const dm = items.filter(x => x.ch === 'DM').map(x => x.a);
  const tm = items.filter(x => x.ch !== 'DM').map(x => x.a);
  const sent = dm.filter(a => a.reaction !== 'bounce');
  const recv = dm.find(a => a.reaction === 'reply' || a.reaction === 'positive');
  const last = items.length ? BUCKET[items[items.length - 1].a.reaction] : '';
  const goal = Object.values(row.cells).map(c => c.m.goal_at).filter(Boolean).sort()[0] || '';
  const sector = co?.sector && co.sector !== '미분류' ? co.sector : '';
  return [
    null, [...row.sources].join(' · '), co?.country || '', sector, row.name, co?.nameEn || '',
    /* 담당자가 없으면 기업 대표 전화·메일로 — 담당자 칸은 «대표» */
    p ? (p.nameKo || p.nameEn || '') : (co?.phone || co?.email ? '대표' : ''), p ? (p.titleKo || p.titleEn || '') : '',
    p ? (p.phone1 || '') : (co?.phone || ''), p?.phone2 || '', p ? (p.email1 || '') : (co?.email || ''),
    toDate(dm[0]), toDate(dm[1]), sent.length ? 'O' : '', toDate(recv), recv ? 'O' : '',
    toDate(tm[0]), toDate(tm[1]), toDate(tm[2]), tm.length || '',
    last === '관심 상' ? 'O' : '', last === '관심 중·하' ? 'O' : '', last === '부정' ? 'O' : '',
    goal ? 'O' : '', ymdDate(goal),
    items.filter(x => x.a.note).map(x => `${String(x.a.at || '').slice(5, 10).replace('-', '/')} ${x.a.note}`).join('\n'),
  ];
}

function addReportSheet(wb, name, rows, rounds){
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4, xSplit: 6 }] });
  const box = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
  RPT_COLS.forEach(([h, w], i) => { ws.getColumn(i + 1).width = w; });
  /* 머리 — 기업정보 앞 여섯 칸은 2~4행을 세로로 합친다 */
  for(let c = 1; c <= 6; c++){ ws.mergeCells(2, c, 4, c); headCell(ws.getCell(2, c), C_HEAD, RPT_COLS[c - 1][0]); }
  RPT_GROUPS.forEach(([a, b, l]) => { if(b > a) ws.mergeCells(2, a, 2, b); headCell(ws.getCell(2, a), C_GROUP, l); });
  ws.mergeCells(3, 7, 3, 11); headCell(ws.getCell(3, 7), C_HEAD, '');
  for(let c = 7; c <= RPT_COLS.length; c++) headCell(ws.getCell(4, c), C_HEAD, RPT_COLS[c - 1][0]);
  const data = rows.map(r => reportRow(r, rounds));
  data.forEach((vals, i) => {
    vals[0] = i + 1;
    const xr = ws.getRow(5 + i);
    xr.values = vals;
    xr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = FONT; cell.border = box;
      cell.alignment = { vertical: 'top', horizontal: col >= 12 && col <= 25 ? 'center' : undefined, wrapText: col === RPT_COLS.length };
      if(cell.value instanceof Date) cell.numFmt = 'mm.dd';
    });
  });
  /* 3행 — 칸마다 개수(TM횟수는 합), 양식의 «1378개» 줄 */
  for(let c = 12; c <= 25; c++){
    const cnt = c === 20 ? data.reduce((s, v) => s + (+v[19] || 0), 0) : data.filter(v => v[c - 1] !== '' && v[c - 1] != null).length;
    headCell(ws.getCell(3, c), C_HEAD, c === 20 ? cnt : `${cnt}개`);
  }
  headCell(ws.getCell(3, 26), C_HEAD, '');
  ws.getRow(2).height = 20; ws.getRow(4).height = 18;
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: RPT_COLS.length } };
}

export function buildContactWorkbook(ExcelJS, evKey, stamp){
  const { rounds, rows } = gridData(evKey);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bloom CRM';
  wb.created = new Date();
  const title = `${evLabel(evKey)} TM/DM 현황`;

  /* 보고 양식 시트가 맨 앞 — 국내·해외로 나눈다(국가가 비면 국내) */
  const isKr = (row) => KR_RE.test(String(coOf(row.org_id)?.country || '').trim());
  const kr = rows.filter(isKr), ov = rows.filter(r => !isKr(r));
  addReportSheet(wb, '기업리스트(국내)', kr, rounds);
  if(ov.length) addReportSheet(wb, '기업리스트(해외)', ov, rounds);

  /* ── 현황표 ── 1행 제목, 2행 기준 시각, 3행 묶음 머리(차수), 4행 머리글 */
  const ws = wb.addWorksheet('현황표', { views: [{ state: 'frozen', ySplit: 4, xSplit: 4 }] });
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
  ws.getCell(2, 1).value = `${stamp.text} 기준 · ${rows.length}곳`;
  ws.getCell(2, 1).font = { ...FONT, color: { argb: 'FF6B6860' } };
  const nBase = BASE_COLS.length;
  ws.mergeCells(3, 1, 3, nBase);
  headCell(ws.getCell(3, 1), C_GROUP, '기업 · 담당자');
  BASE_COLS.forEach(([h, w], i) => { headCell(ws.getCell(4, i + 1), C_HEAD, h); ws.getColumn(i + 1).width = w; });
  rounds.forEach((r, k) => {
    const c0 = nBase + 1 + k * ROUND_COLS.length;
    ws.mergeCells(3, c0, 3, c0 + ROUND_COLS.length - 1);
    headCell(ws.getCell(3, c0), C_GROUP, `${r.channel || 'TM'} · ${r.name}${r.goal ? ` (목표: ${r.goal})` : ''}`);
    ROUND_COLS.forEach(([h, w], j) => { headCell(ws.getCell(4, c0 + j), C_HEAD, h); ws.getColumn(c0 + j).width = w; });
  });
  ws.getRow(3).height = 22; ws.getRow(4).height = 18;

  rows.forEach((row, i) => {
    const co = coOf(row.org_id);
    const [p1, p2] = primaryPeople(row);
    const vals = [
      i + 1, [...row.sources].join(' · '), co?.country || '', row.name,
      p1 ? (p1.nameKo || p1.nameEn || '') : '', p1 ? [p1.deptKo, p1.titleKo].filter(Boolean).join(' ') : '',
      p1?.phone1 || '', p1?.phone2 || '', p1?.email1 || '',
      p2 ? (p2.nameKo || p2.nameEn || '') : '', p2 ? (p2.phone2 || p2.phone1 || '') : '', p2?.email1 || '',
    ];
    rounds.forEach(r => {
      const c = row.cells[r.id];
      if(!c){ vals.push('', '', '', '', ''); return; }
      const a = c.atts[0];
      vals.push(a ? String(a.at).slice(0, 10) : '',
        c.m.closed_at && !c.m.goal_at ? `끝냄${c.m.closed_reason ? `(${c.m.closed_reason})` : ''}` : a ? (REACTIONS[a.reaction]?.label || a.reaction) : '',
        c.atts.length || '',
        c.m.goal_at ? `달성 ${c.m.goal_at}` : '',
        // 엑셀에 손으로 적던 순서대로 — 오래된 것이 위
        c.atts.slice().reverse().map(attLine).join('\n'));
    });
    const xr = ws.getRow(5 + i);
    xr.values = vals;
    xr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = FONT;
      cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
      cell.alignment = { vertical: 'top', wrapText: col > nBase && (col - nBase) % ROUND_COLS.length === 0 };
    });
  });
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: nBase + rounds.length * ROUND_COLS.length } };

  /* ── 차수별 합계 ── 보고 첫 장에 붙여 넣는 숫자 */
  const ss = wb.addWorksheet('차수별 합계');
  const SH = ['차수', '채널', '기간', '목표', '명단', '연락한 곳', '기록 수', ...BUCKETS, '목표 달성', '진행률'];
  SH.forEach((h, i) => headCell(ss.getCell(1, i + 1), C_HEAD, h));
  [24, 6, 22, 12, 7, 9, 8, 6, 6, 6, 7, 6, 9, 8].forEach((w, i) => { ss.getColumn(i + 1).width = w; });
  rounds.forEach((r, i) => {
    const s = roundStats(r, rows);
    const xr = ss.getRow(2 + i);
    xr.values = [r.name, r.channel || 'TM', [r.date_from, r.date_to].filter(Boolean).join(' ~ '), r.goal || '',
      s.members, s.touched, s.attempts, ...BUCKETS.map(b => s[b]), s.goal, s.members ? s.touched / s.members : 0];
    xr.eachCell({ includeEmpty: true }, (cell) => { cell.font = FONT; cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER }; });
    xr.getCell(SH.length).numFmt = '0%';
  });

  /* ── 기록 ── 한 번 걸고 보낸 것 하나가 한 줄 */
  const ls = wb.addWorksheet('기록', { views: [{ state: 'frozen', ySplit: 1 }] });
  const LH = [['차수', 22], ['기업명', 24], ['일시', 15], ['담당(우리)', 9], ['채널', 6], ['통화·수신자', 10], ['번호·주소', 18], ['반응', 8], ['메모', 50]];
  LH.forEach(([h, w], i) => { headCell(ls.getCell(1, i + 1), C_HEAD, h); ls.getColumn(i + 1).width = w; });
  const rIds = new Set(rounds.map(r => r.id));
  const nameOf = new Map(rows.map(r => [r.org_id, r.name]));
  CONTACT_ATTEMPTS.filter(a => rIds.has(a.round_id))
    .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
    .forEach((a, i) => {
      const xr = ls.getRow(2 + i);
      xr.values = [roundById(a.round_id)?.name || '', nameOf.get(a.org_id) || '', a.at || '', a.by_name || '', a.channel || '',
        a.contact_name || '', a.phone || '', REACTIONS[a.reaction]?.label || a.reaction || '', a.note || ''];
      xr.eachCell({ includeEmpty: true }, (cell) => { cell.font = FONT; cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER }; });
    });
  ls.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: LH.length } };
  return { wb, rounds, rows };
}

function stampNow(){
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  return {
    text: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`,
    file: `${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`,
  };
}

export async function exportContactGrid(){
  const cur = roundById(currentRoundId());
  if(!cur) return showSaveErrorToast('차수를 먼저 고르세요');
  const lbl = document.getElementById('crm-add-lbl');
  const prev = lbl ? lbl.textContent : '';
  if(lbl) lbl.textContent = '만드는 중…';
  try {
    const ExcelJS = await loadExcelJs();
    const stamp = stampNow();
    const { wb, rows } = buildContactWorkbook(ExcelJS, cur.event_id, stamp);
    if(!rows.length) return showSaveErrorToast('내보낼 명단이 없어요');
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${evLabel(cur.event_id)}_TM DM 현황_${stamp.file}.xlsx`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    trackAction('export', '컨택 현황표', cur.event_id, `${escapeHtml(evLabel(cur.event_id))} TM/DM 현황표(${rows.length}곳)를 엑셀로 내려받았어요`);
  } catch(err){
    console.error('[contact] 현황표 내보내기 실패:', err);
    showSaveErrorToast(err.message || '엑셀을 만들지 못했어요');
  } finally {
    if(lbl) lbl.textContent = prev;
  }
}

/* 담당자별 현황을 엑셀로 — «요약»(TM 현황) + «현황»(담당 › 파트 › 기업), 담당자 하나만 골랐으면 그 사람만 */
export async function exportStaffGrid(){
  const cur = roundById(currentRoundId());
  if(!cur) return showSaveErrorToast('차수를 먼저 고르세요');
  try {
    const ExcelJS = await loadExcelJs();
    const stamp = stampNow();
    const { list, today, mon } = staffData(gridData(cur.event_id));
    const shown = list.filter(g => !gStaff || g.owner === gStaff);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bloom CRM';
    const box = (cell) => { cell.font = cell.font || FONT; cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER }; };
    const title = `${evLabel(cur.event_id)} TM/DM 현황 — 담당자별${gStaff ? ` (${gStaff})` : ''}`;

    /* 요약 */
    const ss = wb.addWorksheet('요약');
    ss.getCell(1, 1).value = title; ss.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
    ss.getCell(2, 1).value = `${stamp.text} 기준 · 주간 ${mon}~ · 오늘 ${today}`; ss.getCell(2, 1).font = FONT;
    const SH = ['구분', '주간 TM', '주간 DM', '오늘 TM 진행', ...SUM_B.map(b => `오늘 TM ${b}`), '오늘 DM 보낸 수', ...SUM_B.map(b => `총계 ${b}`), '총계 계', '전체 수', '진행률', '목표 달성'];
    SH.forEach((h, i) => { headCell(ss.getCell(4, i + 1), C_HEAD, h); ss.getColumn(i + 1).width = i ? 9 : 30; });
    let y = 5;
    const sumRow = (label, s, bold) => {
      const xr = ss.getRow(y++);
      xr.values = [label, s.week, s.weekDm, s.day, ...SUM_B.map(b => s['d' + b]), s.dayDm, ...SUM_B.map(b => s[b]), s.touched, s.total, s.total ? s.touched / s.total : 0, s.goal];
      xr.eachCell({ includeEmpty: true }, (c) => { c.font = { ...FONT, bold: !!bold }; box(c); });
      xr.getCell(SH.length - 1).numFmt = '0%';
      if(bold) xr.eachCell({ includeEmpty: true }, (c) => { c.fill = fillOf(C_CUR); });
    };
    const tot = { week: 0, weekDm: 0, day: 0, dayDm: 0, touched: 0, total: 0, goal: 0 };
    SUM_B.forEach(b => { tot[b] = 0; tot['d' + b] = 0; });
    shown.forEach(g => {
      sumRow(g.owner, g.s, true);
      g.parts.forEach(x => sumRow(`   ${x.r?.channel || 'TM'} · ${x.r?.name || ''}`, x.s));
      Object.keys(tot).forEach(k => { tot[k] += g.s[k]; });
    });
    if(shown.length > 1) sumRow('합계', tot, true);

    /* 현황 */
    const ws = wb.addWorksheet('현황', { views: [{ state: 'frozen', ySplit: 2, xSplit: 4 }] });
    const H = [['담당(우리)', 10], ['파트(차수)', 20], ['No', 5], ['기업', 26], ['성명', 10], ['연락처', 15], ['이메일', 24],
      ['DM 1차', 8], ['DM 2차', 8], ['TM 1차', 8], ['TM 2차', 8], ['TM 3차', 8], ['TM 횟수', 7],
      ...SUM_B.map(b => [b, 8]), ['확정', 11], ['진행 내용', 50]];
    ws.getCell(1, 1).value = title; ws.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
    H.forEach(([h, w], i) => { headCell(ws.getCell(2, i + 1), C_HEAD, h); ws.getColumn(i + 1).width = w; });
    let row = 3, no = 0;
    shown.forEach(g => g.parts.forEach(x => x.items.forEach(({ row: o, c }) => {
      const e = excelCells(c, x.r);
      const p = peopleOf(c.m)[0];
      const xr = ws.getRow(row++);
      xr.values = [g.owner, `${x.r?.channel || 'TM'} · ${x.r?.name || ''}`, ++no, o.name,
        p ? (p.nameKo || p.nameEn || '') : '', p ? (p.phone2 || p.phone1 || '') : '', p?.email1 || '',
        e.dm1, e.dm2, e.tm1, e.tm2, e.tm3, e.tmN || '', ...SUM_B.map(b => e.b === b ? 'O' : ''), e.goal,
        c.atts.filter(a => a.note).map(a => `${String(a.at).slice(5, 10)} ${a.note}`).join('\n')];
      xr.eachCell({ includeEmpty: true }, (cell, col) => { cell.font = FONT; box(cell); cell.alignment = { vertical: 'top', wrapText: col === H.length }; });
    })));
    ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: H.length } };

    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `${evLabel(cur.event_id)}_TM DM 현황_담당자별${gStaff ? '_' + gStaff : ''}_${stamp.file}.xlsx`.replace(/[\\/:*?"<>|]/g, '');
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    trackAction('export', '컨택 현황표(담당자별)', cur.event_id, `${escapeHtml(evLabel(cur.event_id))} 담당자별 현황표(${no}곳)를 엑셀로 내려받았어요`);
  } catch(err){
    console.error('[contact] 담당자별 현황 내보내기 실패:', err);
    showSaveErrorToast(err.message || '엑셀을 만들지 못했어요');
  }
}

Object.assign(window, { renderGrid, setMemberInterest, setGridFil, setGridScope, setGridStaff, setGridB, toggleGridFold, toggleGridPartFold, exportContactGrid, exportStaffGrid });
