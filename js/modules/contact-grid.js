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
import { CONTACT_ROUNDS, CONTACT_ATTEMPTS, ROUND_MEMBERS, crmV } from '../state.js';
import { saveRoundMember } from '../api/exh-save.js';
import { REACTIONS, memberState, currentRoundId, isGoal, goalOf, interestOf, INTEREST } from './contact-tab.js';
import { roundById, membersOf, attemptsOf, memberName, peopleOf, coOf, fullContacts, evLabel, repOf, mailListAoa, MAIL_LIST_COLS, DEAL, isDeal, ownerOf, callerOf, isDmAtt, isDmAtt as isMailLine, isTmAtt, statCell, orgStats, callerCounts, NO_OWNER, canonicalSector, isTm2, phaseAttempts, coName } from '../domain/rounds.js';   // 담당·건 사람·채널·숫자 정본(domain/contact-stats.js)
import { loadExcelJs } from './exh-export.js';
import { showSaveErrorToast } from '../api.js';
import { escapeHtml, escAttr } from '../utils.js';
import { repLabel } from '../domain/sales-reps.js';   // 담당은 보이는 이름으로 묶는다 — 설정에서 이름을 바꿔도 한 사람이 한 줄
import { trackAction } from '../core/audit-log.js';
import { STATUS_BASE_COLS, statusBaseValues } from '../domain/status-xlsx-cols.js';   // 현황표 시트 기본 칸(카테고리·직함)
import { dayOf, weekOf, weekdayOf, periodCounts, sumCounts, NO_DATE, inPeriod, periodLabel, periodChoices } from '../domain/tm-period.js';   // 주차별·일자별 요약(월요일 시작, 건수는 callerCounts)
import { emptyFilter, ownerChoices, withOwner, withPick, syncFilter } from '../domain/grid-filter.js';   // 담당자 고르기·숫자 거르기 상태 하나
import { statusRounds } from '../domain/round-status.js';   // 현황에 드는 차수 정본 — 메모 «[현황 제외]» 차수는 뺀다(오너 12-16)
import { countryRegion } from '../domain/country.js';   // 국내·해외 판정 정본
import { hasTmRecord } from '../domain/contact-stats.js';   // TM 기록 판정 정본 — «오늘 TM 결과 내려받기»·비교 요약과 같은 것

/* 반응을 보고서 칸으로 묶는다 — TM 관심 상·중·하에 맞춰 관심 상 / 관심 중·하 / 부정 / 미연결 (DM 회신은 관심 상) */
export const BUCKET = {
  positive: '관심 상', reply: '관심 상', hold: '관심 중·하', low: '관심 중·하', negative: '부정',
  noanswer: '미연결', wrongnum: '미연결', bounce: '미연결', sent: '보냄',
};
const BUCKETS = ['관심 상', '관심 중·하', '부정', '미연결', '보냄'];

/* ── 이 행사의 차수와 기업별 줄 ── */
export function gridData(evKey){
  const rounds = statusRounds(CONTACT_ROUNDS, evKey)   // 현황 제외 차수는 뺀다 — 네 탭·엑셀이 이 줄에서 받는다
    .sort((a, b) => String(a.date_from || a.created_at || '').localeCompare(String(b.date_from || b.created_at || '')));
  const byOrg = new Map();
  rounds.forEach(r => membersOf(r.id).forEach(m => {
    if(!byOrg.has(m.org_id)) byOrg.set(m.org_id, { org_id: m.org_id, name: memberName(m), sources: new Set(), cells: {} });
    const row = byOrg.get(m.org_id);
    if(m.source) row.sources.add(m.source);
    const atts = attemptsOf(m.id);
    row.cells[r.id] = { m, atts, st: memberState(m, atts), sc: statCell(m, atts) };   // sc = 숫자 세기 꼴(이번 차수 기록 cur · 1차 prev)
  }));
  const rows = [...byOrg.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  rows.forEach(row => {
    const all = Object.values(row.cells).flatMap(c => c.atts);
    row.total = all.length;
    row.last = all.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0] || null;
  });
  return { rounds, rows };
}

/* ── 진행률은 TM·DM 따로 (12-06 오너 «진행율에 TM이랑 DM은 별도로») — 세는 것은 domain/contact-stats.js orgStats 하나 ──
   12-14 오너 «진행해»(담당자 비교 기준 통일):
     · 지금 차수 기록만 센다 — «2차 TM» 줄은 2차 기록(카드·칩 phaseAttempts와 같다). 1차는 prevTm(«1차 참고»)으로 따로
     · 단위는 기업 수 — 한 기업이 여러 차수에 있어도 1곳(사이드바 orgCountOf와 같다)
     · 분모(tmN·dmN = base) = 기업 수에서 «이번 차수 기록 없이 끝냄·부정인 곳»을 뺀 수
     · TM = 전화 기록, DM = 메일 기록. 문자는 둘 다 아니다(연락함에만 든다)
   차수 하나 안에서는 기업이 겹치지 않으니 기업 수 = 명단 줄 수 */
const progOf = (t, n) => n ? t / n : null;   // 진행률 숫자 — 대상이 없으면 null(화면 «-», 엑셀 빈칸)
const pctOf = (t, n) => n ? Math.round(t / n * 100) : 0;
const negOf = (a) => BUCKET[a.reaction] === '부정';
const STAT_OPTS = { bucketOf: (k) => BUCKET[k], negOf, isGoal: (m) => isGoal(m), isDeal: (m) => isDeal(m), buckets: BUCKETS };
/* 한 기업이 두 파트에서 같은 분에 기록됐으면 «마지막 반응»이 넘긴 순서로 갈린다 — 탭마다 숫자가 달라지지 않게
   담당자별 표·엑셀 «요약»이 원래 쓰던 순서(담당 → 파트 이름)로 늘 맞춰 넘긴다(12-15) */
const byMember = (a, b) => { const x = ownerOf(a.m), y = ownerOf(b.m);
  return (x === NO_OWNER) - (y === NO_OWNER) || x.localeCompare(y, 'ko') || String(roundById(a.m.round_id)?.name || '').localeCompare(String(roundById(b.m.round_id)?.name || ''), 'ko'); };
const statOf = (cells) => orgStats(cells.slice().sort(byMember).map(c => c.sc), STAT_OPTS);

/* 차수 하나의 숫자 — 명단(members = 기업 수)·연락한 곳·최근 반응별·목표·진행(tmT/tmN · dmT/dmN) · attempts(모든 기록 수) */
export function roundStats(r, rows){
  const cells = rows.map(row => row.cells[r.id]).filter(Boolean);
  const s = statOf(cells);
  return { ...s, members: s.total, attempts: cells.reduce((n, c) => n + c.atts.length, 0) };
}

/* 파트별 — 고른 차수 한 곳의 관심도·최근 반응·횟수·최근 연락·1~3회차(날짜 | 내용)를 칸으로 펼친다
   관심도는 상·중·하만 — 드롭다운으로 고치면 round_members.interest에 남고, 비어 있으면 기록의 마지막 관심 반응 */
export const INT3 = ['상', '중', '하'];
const INT_FROM = { positive: '상', hold: '중', low: '하' };
export const interest3 = (m, atts) => INT3.includes(m.interest) ? m.interest : (INT_FROM[interestOf(atts)] || '');
export const PART_HEAD = ['관심도', '최근 반응', '횟수', '최근 연락', '1회차 날짜', '1회차 내용', '2회차 날짜', '2회차 내용', '3회차 날짜', '3회차 내용'];
const tmOf = (atts, r) => atts.filter(a => !isDmAtt(a, r));
function partCells(c, r, td){
  if(!c) return `<td colspan="${PART_HEAD.length}" style="${td};color:var(--i5)">—</td>`;
  const cur = c.sc.cur, a = cur[0];         // 최근 반응·횟수·최근 연락은 이번 차수 기록만(숫자 탭과 같다)
  const R = a && REACTIONS[a.reaction];
  const it = interest3(c.m, c.atts);
  const lastTm = tmOf(cur, r)[0];          // 최근 연락 — TM 회차의 가장 최근 날짜만
  const asc = c.atts.slice().reverse();       // 회차는 오래된 것부터
  const go = `onclick="openRoundMember('${escAttr(c.m.id)}')" style="${td};cursor:pointer`;
  const lineOf = (x) => [c.sc.prev.includes(x) ? '(1차 TM)' : '', REACTIONS[x.reaction]?.label || '', x.note || ''].filter(Boolean).join(' — ');
  return `<td style="${td}"><select onchange="setMemberInterest('${escAttr(c.m.id)}', this.value)" title="${c.m.interest ? '직접 고른 관심도' : '기록에서 나온 관심도 — 고르면 이 값으로 남아요'}"
      style="font-size:var(--fs-11_5);padding:2px 4px;border:1px solid ${it ? 'var(--a)' : 'var(--i6)'};border-radius:var(--rs);color:${it ? 'var(--a)' : 'var(--i4)'};font-weight:${c.m.interest ? 700 : 400}">
      <option value="">—</option>${INT3.map(v => `<option${v === it ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
    <td ${go}">${isGoal(c.m) ? `<span class="pill p-green">✓ ${escapeHtml(r.goal || '목표')}</span>` : c.m.closed_at ? '<span class="pill p-gray">끝냄</span>'
      : a ? `<span class="pill ${R?.cls || 'p-gray'}">${escapeHtml(R?.label || a.reaction)}</span>` : `<span style="color:var(--a);font-size:var(--fs-11)">${r.channel === 'DM' ? '보낼 차례' : '걸 차례'}</span>`}</td>
    <td ${go};text-align:center">${cur.length || ''}</td>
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
  const cur = c.sc.cur, a = cur[0];
  const R = a && REACTIONS[a.reaction];
  const head = isGoal(c.m) ? `<span class="pill p-green">✓ ${escapeHtml(r.goal || '목표')}</span>`
    : c.m.closed_at ? `<span class="pill p-gray">끝냄</span>`
    : a ? `<span class="pill ${R?.cls || 'p-gray'}">${escapeHtml(R?.label || a.reaction)}</span>`
    : `<span style="color:var(--a);font-size:var(--fs-11)">${r.channel === 'TM' ? '걸 차례' : '보낼 차례'}</span>`;
  return `<td style="${td}${bg};cursor:pointer" onclick="openRoundMember('${escAttr(c.m.id)}')" title="${escapeHtml(a?.note || '')}">
    ${head}${cur.length ? ` <span style="font-size:var(--fs-10_5);color:var(--i4)">${cur.length}번 · ${escapeHtml(String(a.at).slice(5, 10))}</span>` : ''}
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

/* ══════════════════════════════════════════
   담당자별 — 담당자 › 파트(차수) › 기업. 엑셀 TM 현황(DM 1·2차 · TM 1·2·3차 일자 · 횟수 · 반응 · 확정 · 진행 내용)과
   위에 «TM 현황» 요약표(주간누적 TM·DM · 오늘 TM 반응별 · 오늘 DM 보낸 수 · 총계 반응별 · 전체 수 · 진행률).
   담당 = 명단 줄의 담당 배정, 없으면 차수 담당.
══════════════════════════════════════════ */
const SUM_B = ['관심 상', '관심 중·하', '부정', '미연결'];
const dOf = (a) => String(a.at || '').slice(0, 10);
const md = (a) => a ? dOf(a).slice(5).replace('-', '/') : '';
/* 담당 몫 숫자(기업 수, 이번 차수 기록) + 건 사람 숫자(주간·오늘 TM·DM 건수, 오늘 TM 반응별).
   cells = 이 줄(담당 또는 담당 › 파트)에 든 명단 칸들, c = callerCounts 결과에서 이 사람 몫 */
const ZERO_CALL = { tm: 0, dm: 0 };
function staffStat(cells, week = ZERO_CALL, day = ZERO_CALL){
  const s = statOf(cells);
  s.week = week.tm; s.weekDm = week.dm; s.day = day.tm; s.dayDm = day.dm;
  SUM_B.forEach(b => { s['d' + b] = day[b] || 0; });
  return s;
}
/* 담당자별 — 담당(ownerOf) › 파트. 기업 수·진행률·관심·목표는 맡은 줄로, 주간·오늘 건수는 건 사람(callerOf)으로 센다(12-14 오너).
   그래서 맡은 줄이 없는데 전화를 건 사람도 한 줄로 나온다(건수만). 명단이 onlyOwner로 걸러졌으면(엑셀 «그 담당자 몫만») 그 사람만.
   주간·오늘 건수는 이 행사 모든 차수의 기록에서 센다 — 남의 줄에 건 것도 건 사람 몫. */
function staffData(data, day = ''){
  const t = day ? new Date(`${day}T00:00:00`) : new Date(); const p = (v) => String(v).padStart(2, '0');
  const ymd = (x) => `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  const today = ymd(t);
  const w = new Date(t); w.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const mon = ymd(w);
  const only = data.rows.owner || '';   // onlyOwner로 거른 명단이면 그 담당 한 사람
  const groups = new Map();   // 담당 → Map(차수 id → { r, items })
  data.rows.forEach(row => Object.entries(row.cells).forEach(([rid, c]) => {
    const r = roundById(rid);
    const owner = ownerOf(c.m);
    if(only && owner !== only) return;
    if(!groups.has(owner)) groups.set(owner, new Map());
    const g = groups.get(owner);
    if(!g.has(rid)) g.set(rid, { r, items: [] });
    g.get(rid).items.push({ row, c });
  }));
  /* 건 사람 숫자 — 차수마다(파트 줄)와 행사 전체(담당 줄) */
  const ev = data.rounds[0]?.event_id;
  const evRounds = ev ? statusRounds(CONTACT_ROUNDS, ev) : data.rounds;
  const chOf = new Map(evRounds.map(r => [r.id, r.channel || '']));
  const evAtts = CONTACT_ATTEMPTS.filter(a => chOf.has(a.round_id)).map(a => ({ a, ch: chOf.get(a.round_id) }));
  const cnt = (atts, from, to) => callerCounts(atts, { from, to, caller: callerOf, bucketOf: (k) => BUCKET[k], buckets: SUM_B });
  const weekAll = cnt(evAtts, mon, '9999'), dayAll = cnt(evAtts, today, today);
  const byRid = new Map();
  const ridCalls = (rid) => {
    if(!byRid.has(rid)){ const xs = evAtts.filter(x => x.a.round_id === rid); byRid.set(rid, { week: cnt(xs, mon, '9999'), day: cnt(xs, today, today) }); }
    return byRid.get(rid);
  };
  if(!only) [...weekAll.keys(), ...dayAll.keys()].forEach(k => { if(!groups.has(k)) groups.set(k, new Map()); });
  else if(!groups.has(only) && (weekAll.has(only) || dayAll.has(only))) groups.set(only, new Map());
  const list = [...groups.entries()]
    .sort((a, b) => (a[0] === NO_OWNER) - (b[0] === NO_OWNER) || a[0].localeCompare(b[0], 'ko'))
    .map(([owner, g]) => {
      const parts = [...g.values()].sort((a, b) => String(a.r?.name || '').localeCompare(String(b.r?.name || ''), 'ko'))
        .map(x => {
          const rc = ridCalls(x.r?.id);
          return { ...x, items: x.items.sort((a, b) => a.row.name.localeCompare(b.row.name, 'ko')),
            s: staffStat(x.items.map(i => i.c), rc.week.get(owner), rc.day.get(owner)) };
        });
      return { owner, parts, s: staffStat(parts.flatMap(x => x.items.map(i => i.c)), weekAll.get(owner), dayAll.get(owner)) };
    });
  return { list, today, mon };
}
/* 보이는 담당들의 합계 줄 — 기업은 겹치지 않게 다시 세고(여러 담당에 든 기업도 1곳), 건수는 더한다 */
function staffTotal(shown){
  const s = statOf(shown.flatMap(g => g.parts.flatMap(x => x.items.map(i => i.c))));
  ['week', 'weekDm', 'day', 'dayDm', ...SUM_B.map(b => 'd' + b)].forEach(k => { s[k] = shown.reduce((n, g) => n + (g.s[k] || 0), 0); });
  return s;
}
/* 한 곳의 엑셀식 칸 — DM·TM 일자는 오래된 것부터 1차·2차… 이번 차수 기록(sc.cur)만 — 위 숫자(staffStat)와 같은 기록.
   TM 칸은 전화 기록만(문자 빼기), DM 칸은 메일 기록(isDmAtt) */
function excelCells(c, r){
  const cur = c.sc ? c.sc.cur : c.atts;
  const asc = cur.slice().reverse();
  const dm = asc.filter(a => isDmAtt(a, r)), tm = asc.filter(a => isTmAtt(a, r));
  const a0 = cur[0];
  return { dm1: md(dm[0]), dm2: md(dm[1]), tm1: md(tm[0]), tm2: md(tm[1]), tm3: md(tm[2]), tmN: tm.length,
    b: a0 ? BUCKET[a0.reaction] : '', goal: goalOf(c.m).day, note: (cur.find(a => a.note && !isMailLine(a, r)) || {}).note || '' };
}
/* «연락 x/y곳» 옆에 붙이는 TM·DM 진행 — « (TM 전화 a/b · DM 메일 c/b)», b는 대상(끝냄·부정 뺀 기업) */
const progText = (s) => {
  const t = [s.tmN ? `TM 전화 ${s.tmT}/${s.tmN}` : '', s.dmN ? `DM 메일 ${s.dmT}/${s.dmN}` : ''].filter(Boolean);
  return t.length ? ` (${t.join(' · ')})` : '';
};
/* ══════════════════════════════════════════
   화면 — 탭 넷(12-15 오너 «숫자와 목록을 함께 볼 필요가 없으면 탭으로 나눠라»)
     담당자별  담당자 › 파트 숫자. 맨 위 합계 줄이 행사 요약이다(요약 탭을 따로 두면 같은 숫자가 두 번 나온다)
     파트별    차수마다 같은 칸의 숫자
     주차별    주마다 건 사람별 TM·DM 건수(엑셀 «주차별 요약»과 같은 periodCounts)
     기업 목록 한 기업 한 줄. 숫자를 누르면 그 조건으로 여기가 열린다
   담당자 고르기는 맨 위 하나 — 네 탭과 엑셀 받기에 모두 걸린다.
   숫자는 모두 정본(contact-stats.js orgStats·callerCounts)으로 센다. 목록에 드는 기업도 같은 함수를 그 기업 하나로
   다시 불러 정하므로 누른 숫자와 목록이 어긋나지 않는다.
══════════════════════════════════════════ */
const TABS = [['staff', '담당자별'], ['part', '파트별'], ['week', '주차별'], ['list', '기업 목록']];
const TAB_KEY = 'ct-grid-tab';
let gTab = (() => { try { const v = localStorage.getItem(TAB_KEY); return TABS.some(t => t[0] === v) && v !== 'list' ? v : 'staff'; } catch(e){ return 'staff'; } })();
let gFrom = '';            // 숫자를 눌러 목록으로 왔으면 — 돌아갈 탭
let gQ = '';               // 마지막으로 본 검색어 — 새로 적으면 목록 탭을 연다
let gShape = 'base';       // 목록 칸 모양: base 기본 | rounds 회차별 | cols 차수 나란히
let gNeg = false;          // 목록 맨 아래 «부정 n곳» 펼침
let gF = emptyFilter();    // { ev, owner 담당자 고르기, pick 누른 숫자 } — domain/grid-filter.js
const isMob = () => window.matchMedia('(max-width:768px)').matches;
let gFold = null;          // 담당자별 — 파트 줄을 접어 둔 담당자. 휴대폰은 처음에 모두 접는다
export function setGridTab(v){ gTab = v; gFrom = ''; try { localStorage.setItem(TAB_KEY, v); } catch(e){} renderGrid(); gridTop(); }
const gridTop = () => { const b = document.querySelector('#v-grid .cg-body'); if(b) b.scrollTop = 0; };
export function gridBack(){ const to = gFrom || 'staff'; gFrom = ''; gTab = to; renderGrid(); }
export function setGridStaff(v){ gF = withOwner(gF, v); renderGrid(); }
/* 숫자 누르기 — 그 줄(담당·파트·주)의 그 숫자에 든 기업만 목록 탭에. 담당자 고르기는 그대로 둔다 */
export function setGridB(b, owner = '', rid = '', week = ''){
  gF = withPick(gF, b, owner, rid, week);
  gNeg = false;
  if(gTab !== 'list'){ gFrom = gTab; gTab = 'list'; }
  renderGrid(); gridTop();
}
export function clearGridPick(){ gF = withPick(gF, ''); renderGrid(); gridTop(); }
/* 목록 탭 안에서 고르기 — 누른 줄의 담당·파트는 남기고 조건만 바꾼다 */
export function setGridFil(k){ const p = gF.pick; gF = { ...gF, pick: { b: k, owner: isCallKey(p.b) ? '' : p.owner, part: p.part, week: '' } }; gNeg = false; renderGrid(); gridTop(); }
export function setGridPart(rid){ gF = { ...gF, pick: { ...gF.pick, part: rid } }; renderGrid(); gridTop(); }
export function setGridShape(v){ gShape = v; renderGrid(); }
export function toggleGridNeg(){ gNeg = !gNeg; renderGrid(); }
export function toggleGridFold(owner){
  if(owner === '*all') gFold = new Set();
  else if(owner === '*none') gFold = new Set(window.__gOwners || []);
  else gFold.has(owner) ? gFold.delete(owner) : gFold.add(owner);
  renderGrid();
}

/* 엑셀에 담을 기간 — «주차별 요약»·«일자별 요약»·«통화 전체» 시트에만 적용(다른 시트·화면 숫자는 전체).
   칸은 «담당자별 엑셀» 옆 하나, «엑셀로 내려받기»도 같은 값을 쓴다(12-15 오너 «주차·일자를 골라서 받을 수 있게») */
let gPeriod = '';
export function setGridPeriod(v){ gPeriod = v || ''; }
const evAttsOf = (evKey, owner = '') => {
  const chOf = new Map(statusRounds(CONTACT_ROUNDS, evKey).map(r => [r.id, r.channel || '']));
  return CONTACT_ATTEMPTS.filter(a => chOf.has(a.round_id) && (!owner || callerOf(a) === owner)).map(a => ({ a, ch: chOf.get(a.round_id) }));
};
function periodSelect(evKey){
  const { weeks, days } = periodChoices(evAttsOf(evKey));
  if(![...weeks, ...days].some(o => o.value === gPeriod)) gPeriod = '';   // 행사를 바꿔 없는 기간이면 전체로
  const group = (l, list) => list.length ? `<optgroup label="${l}">${list.map(o => `<option value="${o.value}"${o.value === gPeriod ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}</optgroup>` : '';
  return `<select id="grid-period" aria-label="엑셀 기간" onchange="setGridPeriod(this.value)" title="엑셀 «주차별 요약·일자별 요약·통화 전체»에 담을 기간 — 다른 시트는 늘 전체" style="font-size:var(--fs-11_5);border:1px solid var(--i6);border-radius:5px;padding:3px 5px;max-width:190px"><option value="">엑셀 기간: 전체</option>${group('주차', weeks)}${group('일자', days)}</select>`;
}
const periodFile = () => gPeriod ? `_${gPeriod.slice(2).replace(/-/g, '')}${gPeriod[0] === 'w' ? '주' : ''}` : '';   // 파일 이름 — _20261207주 · _20261214

/* 담당자 고르기 — 탭 바로 아래 이름 단추 한 줄뿐이다(12-15 오너). 네 탭과 엑셀 받기가 모두 이 값을 쓴다 */
const ownerBar = (owners) => `<div class="tbar cg-own" id="grid-owner" role="group" aria-label="담당자" title="담당자 — 네 탭과 엑셀 받기에 모두 적용돼요">${ownerChoices(gF, owners).map(o =>
  `<button class="cg-ob${o.on ? ' on' : ''}" aria-pressed="${o.on}" onclick="setGridStaff('${escAttr(o.v)}')">${escapeHtml(o.label)}</button>`).join('')}</div>`;

/* 다시 그려도 이름 줄을 밀어 둔 자리를 지키고(휴대폰), 고른 이름이 가려져 있으면 보이게 민다 */
function keepOwnerBar(bar, x){
  bar.scrollLeft = x;
  const on = bar.querySelector('.on'); if(!on) return;
  const b = bar.getBoundingClientRect(), r = on.getBoundingClientRect();
  if(r.left < b.left) bar.scrollLeft -= b.left - r.left + 12;
  else if(r.right > b.right) bar.scrollLeft += r.right - b.right + 12;
}

export function renderGrid(){
  const el = document.getElementById('v-grid');
  if(!el) return;
  const cur = roundById(currentRoundId());
  if(!cur){
    el.innerHTML = `<div class="empty" style="height:auto;padding:60px 20px"><p style="font-size:var(--fs-12)">왼쪽에서 차수를 고르거나 새로 만드세요</p>
      <button class="btn bp bs" onclick="openRoundEditor()">차수 만들기</button></div>`;
    return;
  }
  const full = gridData(cur.event_id);
  const sd = staffData(full);
  const owners = sd.list.map(g => g.owner);
  gF = syncFilter(gF, cur.event_id, owners);   // 행사를 바꿔 없는 담당자가 걸려 있으면 «전체»로
  if(!gFold) gFold = new Set(isMob() ? owners : []);
  window.__gOwners = owners;
  markExportOwner();
  const q = ((document.getElementById('crm-q') || {}).value || '').trim().toLowerCase();
  if(q && q !== gQ && gTab !== 'list'){ gFrom = gTab; gTab = 'list'; gF = withPick(gF, ''); }   // 찾는 것은 기업이다
  gQ = q;
  const ctx = { cur, full, sd, q, shown: sd.list.filter(g => !gF.owner || g.owner === gF.owner) };
  const was = el.querySelector('.cg-body'), y = was && was.dataset.tab === gTab ? was.scrollTop : 0, x = was && was.dataset.tab === gTab ? was.scrollLeft : 0;
  const ox = el.querySelector('.cg-own')?.scrollLeft || 0;
  const body = { staff: staffTab, part: partTab, week: weekTab, list: listTab }[gTab](ctx);
  el.innerHTML = `
    <div class="tbar cg-bar"><b class="cg-ev">${escapeHtml(evLabel(cur.event_id))}</b>
      <span class="cg-xl" style="display:inline-flex;gap:4px">${periodSelect(cur.event_id)}<button class="btn bs" onclick="exportStaffGrid()" title="담당자별 요약·현황·메일 명단·주차별·일자별·통화 전체 엑셀">담당자별 엑셀${gF.owner ? ` · ${escapeHtml(gF.owner)}` : ''}</button></span></div>
    <div class="tbar cg-tabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" aria-selected="${gTab === k}" class="cg-tab${gTab === k ? ' on' : ''}" onclick="setGridTab('${k}')">${l}</button>`).join('')}</div>
    ${ownerBar(owners)}
    <div class="cg-body" data-tab="${gTab}">${body}</div>`;
  keepOwnerBar(el.querySelector('.cg-own'), ox);
  const now = el.querySelector('.cg-body'); now.scrollTop = y; now.scrollLeft = x;
}

/* ── 숫자 칸 — 담당자별·파트별이 같은 칸을 쓴다. [키, 이름, 묶음] (묶음 색은 엑셀 «요약»과 같은 tokens.css --sc-*) ── */
const NUM_COLS = [
  ['total', '기업', 'n'], ['touched', '연락함', 'n'],
  ['관심 상', '상', 'r'], ['관심 중·하', '중·하', 'r'], ['부정', '부정', 'r'], ['미연결', '미연결', 'r'],
  ['deal', '상담 중', 's'], ['goal', '목표', 's'],
  ['tmT', 'TM 진행률', 'p'], ['dmT', 'DM 진행률', 'p'], ['prevTm', '1차 TM', 'p'],
  ['week', 'TM', 'w'], ['weekDm', 'DM', 'w'],
  ['day', 'TM', 'd'], ['d관심 상', '상', 'd'], ['d관심 중·하', '중·하', 'd'], ['d부정', '부정', 'd'], ['d미연결', '미연결', 'd'],
  ['dayDm', 'DM', 'e'], ['sp', '특이사항', 'x'],
];
const COL_NAME = { n: '', r: '', s: '', p: '', w: '이번 주 ', d: '오늘 ', e: '오늘 ', x: '' };   // 휴대폰 카드에서는 묶음 머리가 없어 이름 앞에 붙인다
const KEY_NAME = { total: '맡은 기업', touched: '연락한 곳', deal: '상담 중', goal: '목표 달성', tmT: 'TM 전화한 곳', dmT: 'DM 메일 보낸 곳', prevTm: '1차에 TM한 곳(참고)',
  week: '이번 주 TM', weekDm: '이번 주 DM', day: '오늘 TM', dayDm: '오늘 DM', sp: '특이사항', todo: '연락 전', open: '안 끝남', 'w:tm': 'TM', 'w:dm': 'DM' };
const keyName = (k) => KEY_NAME[k] || (k.startsWith('w:') ? `TM ${k.slice(2)}` : k.startsWith('d') ? `오늘 TM ${k.slice(1)}` : k);
/* 건수로 세는 숫자(건 사람 기준) — 나머지는 기업 수(맡은 사람 기준) */
const isCallKey = (k) => ['week', 'weekDm', 'day', 'dayDm'].includes(k) || k.startsWith('w:') || (k.startsWith('d') && SUM_B.includes(k.slice(1)));
const isPick = (k, o, r, w = '') => { const p = gF.pick; return p.b === k && p.owner === o && p.part === r && p.week === w; };
const numBtn = (html, k, o, r, w = '', cls = '') => `<button class="cg-n ${cls}${isPick(k, o, r, w) ? ' on' : ''}" onclick="setGridB('${escAttr(k)}','${escAttr(o)}','${escAttr(r)}','${escAttr(w)}')" title="${escapeHtml(keyName(k))} — 누르면 기업 목록">${html}</button>`;
const NIL = '<span class="cg-0">·</span>';
const numCells = (s, o, r) => NUM_COLS.map(([k, l, g]) => {
  const v = s[k];
  const prog = k === 'tmT' ? s.tmN : k === 'dmT' ? s.dmN : null;
  const html = prog !== null ? (prog ? numBtn(`<span class="cg-bar1"><i style="width:${pctOf(v, prog)}%"></i></span>${pctOf(v, prog)}%<small>${v}/${prog}</small>`, k, o, r, '', 'pg') : NIL)
    : v ? numBtn(k === 'sp' ? `${v}건` : v, k, o, r, '', k === 'sp' ? 'sp' : k === 'prevTm' ? 'pv' : '') : NIL;
  return `<td class="c-${g}" data-l="${COL_NAME[g]}${l}">${html}</td>`;
}).join('');
const slash = (d) => d.slice(5).replace('-', '/');
const numHead = (first, { mon, today }) => `<thead><tr><th rowspan="2" class="cg-l">${first}</th><th colspan="2" class="c-n">명단</th><th colspan="4" class="c-r">이번 차수 마지막 반응</th><th colspan="2" class="c-s">결과</th>
    <th colspan="3" class="c-p">진행 (TM·DM 따로)</th><th colspan="2" class="c-w" title="건 사람 기준 건수">이번 주 ${slash(mon)}~</th><th colspan="5" class="c-d" title="건 사람 기준 — 그 사람이 건 전화 건수(누구 줄이든)">오늘 ${slash(today)} TM</th><th class="c-e">오늘</th><th rowspan="2" class="c-x">특이사항</th></tr>
  <tr>${NUM_COLS.slice(0, -1).map(([k, l, g]) => `<th class="c-${g}"${k === 'prevTm' ? ' title="«2차 TM» 줄에서 1차에 전화한 곳 — 참고만, 진행률에 안 들어요"' : ''}>${l}${k === 'prevTm' ? '<small>참고</small>' : ''}</th>`).join('')}</tr></thead>`;
const NOTE = '<p class="cg-note">숫자를 누르면 그 기업 목록이 열려요 · 명단·반응·진행률은 맡은 기업 수, 이번 주·오늘은 건 사람의 건수 · 진행률 대상은 끝냄·부정을 뺀 곳</p>';

function staffTab({ full, sd, shown }){
  const many = shown.length > 1;
  const sps = specialList(full.rows);
  const sp = (o, rid) => sps.filter(x => (!o || x.owner === o) && (!rid || x.r?.id === rid)).length;
  const tot = many ? `<tr class="cg-t"><td class="cg-l"><b>합계</b> <small>${shown.length}명</small></td>${numCells({ ...staffTotal(shown), sp: sp('') }, '', '')}</tr>` : '';
  return `<div class="cg-hd">${NOTE}<span class="cg-hb"><button class="btn bs" onclick="toggleGridFold('*all')">파트 모두 펼치기</button><button class="btn bs" onclick="toggleGridFold('*none')">모두 접기</button></span></div>
    <table class="cg-num">${numHead('담당자 › 파트', sd)}<tbody>${tot}${shown.map(g => {
      const fold = gFold.has(g.owner);
      return `<tr class="cg-o"><td class="cg-l" onclick="toggleGridFold('${escAttr(g.owner)}')" title="파트 ${fold ? '펼치기' : '접기'}"><i>${fold ? '▸' : '▾'}</i><b>${escapeHtml(g.owner)}</b></td>${numCells({ ...g.s, sp: sp(g.owner) }, g.owner, '')}</tr>`
        + (fold ? '' : g.parts.map(x => `<tr class="cg-p"><td class="cg-l">${escapeHtml(x.r?.channel || 'TM')} · ${escapeHtml(x.r?.name || '')}</td>${numCells({ ...x.s, sp: sp(g.owner, x.r?.id) }, g.owner, x.r?.id || '')}</tr>`).join(''));
    }).join('') || emptyRow(NUM_COLS.length + 1)}</tbody></table>`;
}
const emptyRow = (n, msg = '명단이 없어요') => `<tr><td colspan="${n}" class="cg-empty">${msg}</td></tr>`;

/* 파트별 — 담당자별과 같은 칸·같은 함수. 묶는 기준만 차수 */
function partTab({ full, sd }){
  const data = gF.owner ? onlyOwner(full, gF.owner) : full;
  const atts = eventAtts(full);
  const calls = (rid, from, to) => {
    const by = callerCounts(atts.filter(x => !rid || x.a.round_id === rid), { from, to, caller: callerOf, bucketOf: (k) => BUCKET[k], buckets: SUM_B });
    return gF.owner ? by.get(gF.owner) : sumCounts([...by.values()], SUM_B);
  };
  const sps = specialList(data.rows).filter(x => !gF.owner || x.owner === gF.owner);
  const line = (rid) => ({ ...staffStat(data.rows.flatMap(row => Object.entries(row.cells).filter(([k]) => !rid || k === rid).map(([, c]) => c)), calls(rid, sd.mon, '9999'), calls(rid, sd.today, sd.today)),
    sp: sps.filter(x => !rid || x.r?.id === rid).length });
  const rs = full.rounds.map(r => ({ r, s: line(r.id) })).filter(x => !gF.owner || x.s.total || x.s.week || x.s.day);
  return `<div class="cg-hd">${NOTE}</div><table class="cg-num">${numHead('파트(차수)', sd)}<tbody>${rs.length > 1 ? `<tr class="cg-t"><td class="cg-l"><b>합계</b> <small>${rs.length}개</small></td>${numCells(line(''), '', '')}</tr>` : ''}
    ${rs.map(({ r, s }) => `<tr class="cg-o"><td class="cg-l cg-nc"><b>${escapeHtml(r.channel || 'TM')} · ${escapeHtml(r.name)}</b></td>${numCells(s, '', r.id)}</tr>`).join('') || emptyRow(NUM_COLS.length + 1)}</tbody></table>`;
}
const eventAtts = (full) => { const ch = new Map(full.rounds.map(r => [r.id, r.channel || ''])); return CONTACT_ATTEMPTS.filter(a => ch.has(a.round_id)).map(a => ({ a, ch: ch.get(a.round_id) })); };

/* 주차별 — 최근 주가 위. 담당자 = 건 사람 */
function weekTab({ full }){
  const atts = eventAtts(full).filter(x => !gF.owner || callerOf(x.a) === gF.owner);
  const weeks = periodCounts(atts, 'week', { caller: callerOf, bucketOf: (k) => BUCKET[k], buckets: SUM_B }).reverse();
  const COLS = [['tm', 'TM 건수', 'w'], ...SUM_B.map(b => [b, b, 'd']), ['dm', 'DM 건수', 'e']];
  const cells = (s, o, w) => COLS.map(([k, l, g]) => `<td class="c-${g}" data-l="${l}">${s[k] ? numBtn(s[k], `w:${k}`, o, '', w) : NIL}</td>`).join('');
  return `<div class="cg-hd"><p class="cg-note">건 사람 기준 건수예요(같은 곳에 두 번 걸면 2건) · 주는 월요일~일요일 · 숫자를 누르면 그 기업 목록이 열려요</p></div>
    <table class="cg-num cg-wk"><thead><tr><th class="cg-l">주차 › 건 사람</th>${COLS.map(([, l, g]) => `<th class="c-${g}">${l}</th>`).join('')}</tr></thead>
    <tbody>${weeks.map(w => `<tr class="cg-t"><td class="cg-l"><b>${escapeHtml(w.week.label)}</b> <small>${w.week.range}</small></td>${cells(w.sum, '', w.day)}</tr>`
      + (gF.owner ? '' : w.people.map(([o, s]) => `<tr class="cg-p"><td class="cg-l">${escapeHtml(o)}</td>${cells(s, o, w.day)}</tr>`).join(''))).join('') || emptyRow(COLS.length + 1, '연락 기록이 없어요')}</tbody></table>`;
}

/* ── 기업 목록 — 한 기업 한 줄 ── */
const FILS = [['', '전체'], ['todo', '연락 전'], ['open', '안 끝남'], ...SUM_B.map(b => [b, b]), ['deal', `💬 ${DEAL}`], ['goal', '목표 달성'], ['sp', '특이사항']];
/* 이 조건에 드는 기업 줄 [{ row, cs:[{ c, r }], hits }] 과 건수 */
function pickRows({ full, sd }){
  const p = gF.pick, k = p.b, who = p.owner || gF.owner;
  const all = full.rows.map(row => ({ row, cs: Object.entries(row.cells).map(([rid, c]) => ({ c, r: roundById(rid) })) }));
  if(k && isCallKey(k)){
    const [from, to] = k.startsWith('w:') ? [p.week, weekOf(p.week).sun] : k.startsWith('week') ? [sd.mon, '9999'] : [sd.today, sd.today];
    const f = { week: 'tm', weekDm: 'dm', day: 'tm', dayDm: 'dm' }[k] || (k.startsWith('w:') ? k.slice(2) : k.slice(1));
    const orgOf = new Map(all.flatMap(x => x.cs.map(y => [y.c.m.id, String(x.row.org_id)])));
    const by = callerCounts(eventAtts(full).filter(({ a }) => (!who || callerOf(a) === who) && (!p.part || a.round_id === p.part)),
      { from, to, caller: (a) => orgOf.get(a.member_id) || '', bucketOf: (x) => BUCKET[x], buckets: SUM_B });   // 같은 함수로 기업마다 센다
    const n = (id) => by.get(id)?.[f] || 0;
    return { rows: all.filter(x => n(String(x.row.org_id))), calls: [...by.keys()].reduce((t, id) => t + n(id), 0), lost: n('') };
  }
  const mine = all.map(x => ({ ...x, cs: x.cs.filter(y => (!who || ownerOf(y.c.m) === who) && (!p.part || y.r.id === p.part)) })).filter(x => x.cs.length);
  if(!k) return { rows: mine };
  if(k === 'sp'){
    const rows = mine.map(x => ({ ...x, notes: x.cs.map(y => specialNotes(y.c)).filter(n => n.length) })).filter(x => x.notes.length);
    return { rows, calls: rows.reduce((n, x) => n + x.notes.length, 0) };
  }
  if(k === 'todo') return { rows: mine.filter(x => x.cs.every(y => !y.c.sc.cur.length) && x.cs.some(y => !y.c.m.closed_at && !isGoal(y.c.m))) };
  if(k === 'open') return { rows: mine.filter(x => x.cs.some(y => y.c.st !== 'done')) };
  return { rows: mine.filter(x => statOf(x.cs.map(y => y.c))[k]) };
}
const LIST_HEAD = {
  base: ['No', '기업', '담당', '파트', '상대 담당자', '마지막 반응', 'DM 1·2차', 'TM 1·2·3차', 'TM 횟수', '확정', '진행 내용'],
  rounds: ['No', '기업', '담당', '파트', '상대 담당자', ...PART_HEAD],
};
function listTab(ctx){
  const { full, q } = ctx, p = gF.pick, k = p.b;
  const res = pickRows(ctx);
  const hit = (row) => { const co = coOf(row.org_id); return !q || [row.name, co?.nameEn, ...row.sources, ...fullContacts(co).flatMap(c => [c.nameKo, c.nameEn, c.phone1, c.phone2, c.email1])].filter(Boolean).join(' ').toLowerCase().includes(q); };
  const rows = res.rows.filter(x => hit(x.row)).map(x => {
    /* 여러 파트에 든 기업은 이번 차수 기록을 모아 최근 것부터 — orgStats의 «마지막 반응»과 같은 순서 */
    const cur = x.cs.map(y => y.c).sort(byMember).flatMap(c => c.sc.cur).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    return { ...x, cur, neg: !!cur[0] && negOf(cur[0]) };
  });
  const split = k !== '부정' && !k.endsWith(':부정') && k !== 'd부정';   // 부정은 맨 아래로 접는다 — 부정 숫자를 눌러 왔을 때만 그대로
  const pos = split ? rows.filter(x => !x.neg) : rows, neg = split ? rows.filter(x => x.neg) : [];
  const rounds = full.rounds.filter(r => !p.part || r.id === p.part);
  const head = gShape === 'cols' ? ['No', '기업', '담당', '상대 담당자', ...rounds.map(r => `${r.channel || 'TM'} · ${r.name}`)] : LIST_HEAD[gShape];
  const name = [p.owner, p.part && roundById(p.part)?.name, p.week && weekOf(p.week).label, k && keyName(k)].filter(Boolean).join(' › ');
  let no = 0;
  const seg = (on, v, l, fn) => `<button class="seg-b${on ? ' on' : ''}" onclick="${fn}('${escAttr(v)}')">${l}</button>`;
  return `<div class="cg-lt">
      <div class="cg-ttl">${gFrom ? `<button class="btn bs" onclick="gridBack()">← ${TABS.find(t => t[0] === gFrom)[1]}</button>` : ''}<b>${escapeHtml(name || (gF.owner ? `${gF.owner} — 맡은 기업 전체` : '기업 전체'))}</b>
        <span class="cg-cnt">${res.calls !== undefined ? `${res.calls}건 · ` : ''}${res.rows.length}곳</span>${q ? `<span class="cg-q">«${escapeHtml(q)}» 찾음 ${rows.length}곳</span>` : ''}
        ${res.lost ? `<span class="cg-q">명단에서 빠진 기록 ${res.lost}건</span>` : ''}${name ? '<button class="btn bs" onclick="clearGridPick()">✕ 조건 풀기</button>' : ''}</div>
      <div class="cg-fil"><div class="seg">${FILS.map(([v, l]) => seg(k === v, v, l, 'setGridFil')).join('')}</div>
        <select onchange="setGridPart(this.value)" title="파트(차수)" aria-label="파트"><option value="">파트 전체</option>${full.rounds.map(r => `<option value="${escapeHtml(r.id)}"${p.part === r.id ? ' selected' : ''}>${escapeHtml(r.channel || 'TM')} · ${escapeHtml(r.name)}</option>`).join('')}</select>
        <div class="seg cg-shape" title="보이는 칸만 바뀌고 기업은 그대로예요">${[['base', '기본'], ['rounds', '회차별'], ['cols', '차수 나란히']].map(([v, l]) => seg(gShape === v, v, l, 'setGridShape')).join('')}</div></div></div>
    <table class="cg-list cg-${gShape}"><thead><tr>${head.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>
      ${pos.map(x => listRow(x, ++no, rounds)).join('')}
      ${neg.length ? `<tr class="cg-neg" onclick="toggleGridNeg()"><td colspan="${head.length}">${gNeg ? '▾' : '▸'} 부정 ${neg.length}곳</td></tr>${gNeg ? neg.map(x => listRow(x, ++no, rounds)).join('') : ''}` : ''}
      ${rows.length ? '' : emptyRow(head.length, q || name ? '해당하는 곳이 없어요' : gF.owner ? `${escapeHtml(gF.owner)} — 맡은 명단은 없고 건 전화·메일 건수만 있어요` : '명단이 없어요')}</tbody></table>`;
}
function listRow(x, no, rounds){
  const { row, cs, cur } = x;
  const own = [...new Set(cs.map(y => ownerOf(y.c.m)))].join(', ');
  const p = primaryPeople(row)[0];
  const last = cur[0], at = cs.find(y => y.c.sc.cur.includes(last)) || cs[0];   // 누르면 마지막 기록이 있는 파트의 카드로
  const R = last && REACTIONS[last.reaction];
  const go = `onclick="openRoundMember('${escAttr(at.c.m.id)}')"`;
  const who = p ? escapeHtml(p.nameKo || p.nameEn || '') : '', tel = p ? escapeHtml(p.phone2 || p.phone1 || '') : '';
  const first = `<td class="l-no">${no}</td><td class="l-co" ${go}><b>${escapeHtml(row.name)}</b>${row.sources.size ? `<small>${escapeHtml([...row.sources].join(' · '))}</small>` : ''}</td><td class="l-ow">${escapeHtml(own)}</td>`;
  const person = `<td class="l-pn">${who}${p?.titleKo ? ` <small>${escapeHtml(p.titleKo)}</small>` : ''}`;
  if(gShape === 'cols') return `<tr>${first}${person} <small>${tel}</small></td>${rounds.map(r => cellHtml(cs.find(y => y.r?.id === r.id)?.c, r, false, '').replace('<td ', `<td data-l="${escapeHtml(r.name)}" `)).join('')}</tr>`;
  if(gShape === 'rounds') return `<tr>${first}<td class="l-pt">${escapeHtml(`${at.r?.channel || 'TM'} · ${at.r?.name || ''}`)}</td>${person} <small>${tel}</small></td>${partCells(at.c, at.r, '')}</tr>`;
  const e = excelCells({ m: cs.find(y => isGoal(y.c.m))?.c.m || at.c.m, sc: { cur } });
  const note = x.notes ? x.notes.flat().join(' · ') : e.note;
  const pill = (R ? `<span class="pill ${R.cls || 'p-gray'}">${escapeHtml(R.label)}</span>` : '<span class="cg-0">연락 전</span>')
    + (cs.some(y => isGoal(y.c.m)) ? '<span class="pill p-green">✓ 목표</span>' : cs.every(y => y.c.m.closed_at) ? '<span class="pill p-gray">끝냄</span>' : '') + (cs.some(y => isDeal(y.c.m)) ? `<span class="pill cg-deal">${DEAL}</span>` : '');
  const d = (v, l) => `<td class="l-d" data-l="${l}">${v}</td>`;
  const parts = cs.map(y => `<div>${escapeHtml(y.r?.channel || 'TM')} · ${escapeHtml(y.r?.name || '')}</div>`).join('');
  const days = (...v) => v.filter(Boolean).join(' · ');
  return `<tr class="cg-go" ${go}>${first.replace(` ${go}`, '')}<td class="l-pt">${parts}</td>${person}<div class="l-tel">${tel}</div><div class="l-em">${escapeHtml(p?.email1 || '')}</div></td>
    <td class="l-re">${pill}</td>${d(days(e.dm1, e.dm2), 'DM')}${d(days(e.tm1, e.tm2, e.tm3), 'TM')}<td class="l-d" data-l="TM 횟수">${e.tmN ? `${e.tmN}회` : ''}</td><td class="l-d l-goal" data-l="확정">${escapeHtml(e.goal)}</td><td class="l-nt">${escapeHtml(note)}</td></tr>`;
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
const attLine = (a) => [String(a.at || '').slice(5).replace('-', '/'), callerOf(a), a.channel,   // 건 사람 정본 — 이름 빈 기록도 메일로 이름(12-14 점검 4)
  REACTIONS[a.reaction]?.label || a.reaction, a.contact_name, a.note].filter(Boolean).join(' ');

const BASE_COLS = STATUS_BASE_COLS;   // 칸 정의·값은 domain/status-xlsx-cols.js(카테고리·직함 12-15)
const ROUND_COLS = [['최근 일자', 11], ['반응', 8], ['횟수', 6], ['목표', 10], ['진행 내용', 46]];

/* ── 발주처 보고 양식 «기업리스트(국내)·(해외)» — BK2022 전시 DM,TM 현황보고.xlsx와 같은 칸 ──
   한 줄에 한 기업, 행사의 모든 차수 기록을 합쳐 DM 1·2차 / TM 1~3차 일자, 마지막 반응(긍정·보류·부정), 신청.
   2행 묶음 머리, 3행 칸마다 개수, 4행 머리글 — 양식 그대로 */
const RPT_COLS = [
  ['No', 5], ['출처', 16], ['국가', 9], ['구분', 10], ['확인용', 22], ['회사명(영문)', 26],
  ['담당자', 10], ['직함', 12], ['연락처', 14], ['휴대전화', 14], ['이메일', 24], ['대표 전화', 14], ['대표 메일', 24],
  ['1차', 7], ['2차', 7], ['발송 수', 6], ['수신확인', 8], ['수신 수', 6],
  ['1차', 7], ['2차', 7], ['3차', 7], ['TM횟수', 6],
  ['긍정', 5], ['보류', 5], ['부정', 5], ['신청', 5], ['신청일', 9], ['진행 내용', 50],
];
/* 기업정보 7~13(담당자 다섯 칸 + 기업DB 대표 전화·대표 메일, 12-09) · DM 14~18 · TM 19~22 · 반응 23~25 · 확정 26~27 · 참고 28 */
const RPT_GROUPS = [[7, 13, '기업정보'], [14, 18, 'DM 활동 내역'], [19, 22, 'TM 활동 내역'], [23, 25, '반응'], [26, 27, '확정'], [28, 28, '참고 사항']];
const RPT_ACT = 14, RPT_TMN = 22;   // 활동 칸 시작(가운데 맞춤·3행 개수) · TM횟수 칸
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
  const gs = Object.values(row.cells).map(c => goalOf(c.m)).filter(g => g.goal), goal = gs.map(g => g.day).filter(Boolean).sort()[0] || '';   // 확정일이 빈 곳은 O만
  const sector = co?.sector && co.sector !== '미분류' ? co.sector : '';
  return [
    null, [...row.sources].join(' · '), co?.country || '', sector, row.name, co?.nameEn || '',
    /* 담당자가 없으면 기업 대표 전화·메일로 — 담당자 칸은 «대표» */
    p ? (p.nameKo || p.nameEn || '') : (co?.phone || co?.email ? '대표' : ''), p ? (p.titleKo || p.titleEn || '') : '',
    p ? (p.phone1 || '') : (co?.phone || ''), p?.phone2 || '', p ? (p.email1 || '') : (co?.email || ''),
    repOf(row.org_id).phone, repOf(row.org_id).email,
    toDate(dm[0]), toDate(dm[1]), sent.length ? 'O' : '', toDate(recv), recv ? 'O' : '',
    toDate(tm[0]), toDate(tm[1]), toDate(tm[2]), tm.length || '',
    last === '관심 상' ? 'O' : '', last === '관심 중·하' ? 'O' : '', last === '부정' ? 'O' : '',
    gs.length ? 'O' : '', ymdDate(goal),
    items.filter(x => x.a.note && !isMailLine(x.a)).map(x => `${String(x.a.at || '').slice(5, 10).replace('-', '/')} ${x.a.note}`).join('\n'),
  ];
}

/* 엑셀 머리 한 줄 — 달성·확정 날짜가 무엇인지(보고 탭 contact-report.js와 같은 기준) */
const GOAL_DAY_NOTE = '목표 달성·확정 날짜는 전시 배정 확정일 — 확정일이 빈 곳은 달성(O)으로 세고 날짜 칸은 비워 둠';
function addReportSheet(wb, name, rows, rounds){
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4, xSplit: 6 }] });
  const box = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
  RPT_COLS.forEach(([h, w], i) => { ws.getColumn(i + 1).width = w; });
  /* 머리 — 기업정보 앞 여섯 칸은 2~4행을 세로로 합친다 */
  for(let c = 1; c <= 6; c++){ ws.mergeCells(2, c, 4, c); headCell(ws.getCell(2, c), C_HEAD, RPT_COLS[c - 1][0]); }
  RPT_GROUPS.forEach(([a, b, l]) => { if(b > a) ws.mergeCells(2, a, 2, b); headCell(ws.getCell(2, a), C_GROUP, l); });
  ws.mergeCells(3, 7, 3, RPT_ACT - 1); headCell(ws.getCell(3, 7), C_HEAD, '');
  for(let c = 7; c <= RPT_COLS.length; c++) headCell(ws.getCell(4, c), C_HEAD, RPT_COLS[c - 1][0]);
  const data = rows.map(r => reportRow(r, rounds));
  data.forEach((vals, i) => {
    vals[0] = i + 1;
    const xr = ws.getRow(5 + i);
    xr.values = vals;
    xr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = FONT; cell.border = box;
      cell.alignment = { vertical: 'top', horizontal: col >= RPT_ACT && col < RPT_COLS.length ? 'center' : undefined, wrapText: col === RPT_COLS.length };
      if(cell.value instanceof Date) cell.numFmt = 'mm.dd';
    });
  });
  /* 3행 — 칸마다 개수(TM횟수는 합), 양식의 «1378개» 줄 */
  for(let c = RPT_ACT; c < RPT_COLS.length; c++){
    const cnt = c === RPT_TMN ? data.reduce((s, v) => s + (+v[RPT_TMN - 1] || 0), 0) : data.filter(v => v[c - 1] !== '' && v[c - 1] != null).length;
    headCell(ws.getCell(3, c), C_HEAD, c === RPT_TMN ? cnt : `${cnt}개`);
  }
  headCell(ws.getCell(3, RPT_COLS.length), C_HEAD, '');
  ws.getRow(2).height = 20; ws.getRow(4).height = 18;
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: RPT_COLS.length } };
}

/* ── TM 보고용 «요약»·«담당자별 현황»·«기록» (12-04) ──
   팔로업 한 줄 = 상태(걸 차례·다시 걸 차례·기다림·끝남·목표 달성) + 다음 연락일 + 마지막 반응 + 끝냄 사유.
   저장되는 값이 아니라 round_members·contact_attempts에서 그때그때 만든다(새 칸 없음). */
const ownerOfCell = (c) => ownerOf(c.m);   // 담당 정본(domain/rounds.js ownerOf) — 비교 요약·보고·엑셀이 같은 이름으로 묶는다
const SIMPLE_REACTIONS = new Set(['noanswer', 'wrongnum']);   // «기록» 시트에서만 더 뺀다(단순 반응)
const mdOf = (s) => String(s || '').slice(5, 10).replace('-', '/');

/* ── 엑셀 «진행 내용»·«기록»·«요약»에서 뺄 줄 판정 ──
   빼는 줄 = DM·메일 발송 쪽 기록. 아래 중 하나라도 맞으면 뺀다.
     1) 채널이 DM — contact_attempts.channel(비었으면 그 차수의 channel)이 'DM'
     2) 반응이 메일 발송 결과 — reaction이 sent(보냄) · bounce(반송) · reply(회신)
        (TM 차수에 잘못 남은 것도 같이 뺀다)
   남기는 줄 = TM 통화 기록(관심 상·중·하, 부정, 부재중, 번호 오류 …)과 그 메모.
   «기록» 시트는 거기에 더해 단순 반응(SIMPLE_REACTIONS: 부재중·번호 오류)도 뺀다.
   ⚠ 엑셀에 쓰는 줄만 거른다. 저장된 기록·화면·숫자 칸(차수별 합계·DM 1·2차 일자·수신 수·요약 숫자)은 그대로.
   판정 함수는 따로 두지 않는다 — isMailLine = 정본 isDmAtt(domain/contact-stats.js, 차수 채널은 rounds.js가 이어 붙임)를 import한 이름. */

/* 엑셀에 줄로 적는 기업 — TM 기록이 하나라도 있는 곳만(12-14 오너 «현황 엑셀은 TM 진행을 완료한 기업만, 지금은 너무 길어»).
   TM을 안 한 곳·DM·문자만 한 곳은 기업 줄에서 빠진다. 숫자(요약 표·담당자/파트 소계·차수별 합계의 전체 수·진행률)는
   명단 전체로 센다 — 거른 줄로 세면 «전체 수»가 줄고 TM 진행률이 늘 100%가 된다. 화면 현황표는 그대로(엑셀만).
   판정은 «오늘 TM 결과 내려받기»·비교 요약과 같은 정본 domain/contact-stats.js hasTmRecord */
const rowHasTm = (row) => Object.entries(row.cells).some(([rid, c]) => hasTmRecord(c.atts, roundById(rid)?.channel));

/* 기업 담당자 — 성명·연락처(전화·휴대폰)·이메일. 모든 시트에 둔다 */
export function personCells(c){
  const p = peopleOf(c.m)[0];
  return p ? [p.nameKo || p.nameEn || '', [...new Set([p.phone1, p.phone2].filter(Boolean))].join(' / '), p.email1 || ''] : ['', '', ''];
}

export function followUpLine(c, r){
  const m = c.m, a = c.atts.find(x => !isMailLine(x, r));   // 마지막 반응 — DM·메일 줄은 제외
  const parts = [];
  const st = memberState(m, c.atts);
  const dm = r?.channel === 'DM';
  if(isGoal(m)){ const day = goalOf(m).day; parts.push(`목표 달성${day ? ' ' + mdOf(day) : ''}`); }
  else if(m.closed_at) parts.push(`끝냄${m.closed_reason ? `(${m.closed_reason})` : ''}`);
  else parts.push(st === 'todo' ? (dm ? '보낼 차례' : '걸 차례') : st === 'again' ? (dm ? '다시 보낼 차례' : '다시 걸 차례') : '기다림');
  const next = !isGoal(m) && !m.closed_at ? (m.next_at || m.hold_until || '') : '';
  if(next) parts.push(`다음 연락 ${mdOf(next)}`);
  if(a) parts.push(`마지막 ${REACTIONS[a.reaction]?.label || a.reaction}`);
  return parts.join(' · ');
}
/* 특이사항 — 메모가 있거나, 관심 상 반응이 있거나, 주의(caution)가 적힌 곳. DM·메일 줄은 보지 않는다.
   12-06 오너: «부정은 특이사항이 아니다» — 부정 반응과 부정 기록에 단 메모는 사유로도, 문구로도 쓰지 않는다.
   그래서 부정 반응·부정 메모뿐인 곳은 목록에서 빠지고, 주의·관심 상·다른 메모가 함께 있으면 그것만 남는다.
   부정 메모 = 반응이 부정(BUCKET '부정')인 기록의 메모. 메모 글자(«관심 없음» 등)로는 가르지 않는다.
   끝냄 사유(closed_reason)는 원래 특이사항 판정에 쓰지 않는다 — 부정으로 끝난 곳도 위 기준만 따른다.
   숫자 칸(관심·부정 수, TM·DM 건수)과 저장된 기록은 그대로 */
const isNegLine = (a) => BUCKET[a.reaction] === '부정';
/* 12-06 오너 승인 — 주의 칸에 명단 출처만 적힌 것(«new DB»·«crm DB»·«2026 소싱인마켓 참가업체» …)은 특이사항이 아니다.
   패턴은 이벤트코리아 2027 명단(2,057곳) 주의사항 실제 값 18종에서 출처인 것만 골랐다:
     new DB · crm DB · «2026 소싱인마켓 참가업체» · «2026 대한민국 ESG 친환경대전 참가업체» · 둘을 쉼표로 이은 것.
   «연도 + 행사명 + 참가업체»만 출처로 본다. «영업상태: … / 비고: …»·«본사»·«네임택/명패에 소속 노출 x» 같은 것은 그대로 둔다.
   « / »·«, »로 이어 적은 칸은 출처 조각만 빼고 나머지를 남긴다(뺀 게 없으면 원문 그대로). 저장된 주의 칸은 그대로 */
const SOURCE_MEMO = [/^(new|crm)\s*db$/i, /^20\d{2}\s+[^,/:]+?(\s*,\s*20\d{2}\s+[^,/:]+?)*\s*참가업체$/];
const isSourceMemo = (t) => SOURCE_MEMO.some(re => re.test(t));
export function cautionNote(caution){
  const raw = String(caution || '').trim();
  if(!raw || isSourceMemo(raw)) return '';
  const parts = raw.split(/\s*\/\s*|,\s+/);
  const kept = parts.filter(t => t && !isSourceMemo(t));
  return kept.length === parts.length ? raw : kept.join(' / ');
}
export function specialNotes(c){
  const out = [];
  const tm = (c.sc ? c.sc.cur : c.atts).filter(a => !isMailLine(a) && !isNegLine(a));   // 이번 차수 기록만 — 1차 담당의 메모가 새 담당 몫으로 들지 않게(12-14)
  const cau = cautionNote(c.m.caution);
  if(cau) out.push(`주의: ${cau}`);
  if(tm.some(a => BUCKET[a.reaction] === '관심 상')) out.push('관심 상 반응');
  tm.filter(a => a.note).slice(0, 3).reverse().forEach(a => out.push(`${mdOf(a.at)} ${a.note}`));
  return out;
}
/* 특이사항 있는 기업 목록 — 화면 «담당자 비교 요약»과 엑셀 «요약»이 같은 함수로 센다.
   rows = gridData().rows 꼴. 줄마다 { owner, r, name, c, notes, last(마지막 TM 반응 이름) } */
export function specialList(rows){
  const out = [];
  rows.forEach(row => Object.entries(row.cells).forEach(([rid, c]) => {
    const notes = specialNotes(c);
    if(!notes.length) return;
    const r = roundById(rid), a = (c.sc ? c.sc.cur : c.atts).find(x => !isMailLine(x, r));
    out.push({ owner: ownerOfCell(c), r, name: row.name, c, notes, last: a ? (REACTIONS[a.reaction]?.label || a.reaction) : '' });
  }));
  return out;
}
/* 담당자 한 명 몫만 — 맡은 사람(assignee, 없으면 차수 담당)이 그 사람인 줄만 남긴다 */
function onlyOwner(data, owner){
  const rows = [];
  data.rows.forEach(row => {
    const cells = {};
    Object.entries(row.cells).forEach(([rid, c]) => { if(ownerOfCell(c) === owner) cells[rid] = c; });
    if(!Object.keys(cells).length) return;
    const all = Object.values(cells).flatMap(c => c.atts).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    rows.push({ ...row, cells, total: all.length, last: all[0] || null });
  });
  const rids = new Set(rows.flatMap(r => Object.keys(r.cells)));
  rows.owner = owner;   // staffData가 그 사람 몫만 센다(건 사람 건수 포함) — 부르는 쪽이 { rounds, rows }로 풀어 넘겨도 남게 배열에 단다
  return { rounds: data.rounds.filter(r => rids.has(r.id)), rows };
}
/* 기준일 하루치만 — 그날 기록이 없는 줄은 뺀다 */
function onlyDay(rows, day){
  const out = [];
  rows.forEach(row => {
    const cells = {};
    Object.entries(row.cells).forEach(([rid, c]) => {
      const atts = c.atts.filter(a => dOf(a) === day);
      if(atts.length) cells[rid] = { ...c, atts, sc: c.sc && { ...c.sc, cur: c.sc.cur.filter(a => dOf(a) === day), prev: c.sc.prev.filter(a => dOf(a) === day), all: atts } };
    });
    if(Object.keys(cells).length) out.push({ ...row, cells });
  });
  return out;
}
const boxOf = () => ({ top: BORDER, left: BORDER, bottom: BORDER, right: BORDER });

/* ── «요약» 위쪽 표 — 화면 현황표(담당자별) 요약과 같은 열·숫자, 열 묶음마다 색을 달리한다.
   head 묶음 머리글·소계 열 / own 담당자 소계 줄 / part 파트 줄. 글자는 늘 어두운 색(대비). 총계와 진행(전체 수·진행률·목표 달성)이 가장 진하다 */
const SUM_COLOR = {
  name: { head: 'FFD0CECE', own: 'FFE7E6E6', part: null },          // 구분 — 회색
  week: { head: 'FF9DC3E6', own: 'FFDDEBF7', part: 'FFF2F8FC' },    // 주간누적 — 파랑
  dtm:  { head: 'FFA9D08E', own: 'FFE2EFDA', part: 'FFF3F9EF' },    // 오늘 TM — 초록
  ddm:  { head: 'FF8ED6CF', own: 'FFDDF3F0', part: 'FFF1FAF9' },    // 오늘 DM — 청록
  tot:  { head: 'FFFFC000', own: 'FFFFE699', part: 'FFFFF2CC' },    // 총계 — 노랑(강조)
  prog: { head: 'FFF4B183', own: 'FFF8CBAD', part: 'FFFCE4D6' },    // 진행 — 주황(강조)
};
const DARK = { argb: 'FF1F1F1F' };
const sumHead = (cell, grp, v) => {
  cell.value = v;
  cell.font = { ...FONT, bold: true, color: DARK };
  cell.fill = fillOf(SUM_COLOR[grp].head);
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  cell.border = boxOf();
};
function writeStaffSummary(ws, y0, { shown, today, mon, dayLabel }){
  const sl = (d) => d.slice(5).replace('-', '/');
  const COLS = [['name', '구분'], ['week', 'TM'], ['week', 'DM'], ['dtm', '진행'], ...SUM_B.map(b => ['dtm', b]), ['ddm', '보낸 수'],
    ...SUM_B.map(b => ['tot', b]), ['tot', '계'], ['prog', '기업 수'], ['prog', 'TM 진행률'], ['prog', 'DM 진행률'], ['prog', '목표 달성']];
  [[1, 1, 'name', '구분 (담당 › 파트)'], [2, 3, 'week', `주간누적 ${sl(mon)}~`], [4, 8, 'dtm', `${dayLabel} ${sl(today)} TM (건 사람)`], [9, 9, 'ddm', `${dayLabel} DM`],
    [10, 14, 'tot', '총계 (기업마다 이번 차수 마지막 반응)'], [15, 18, 'prog', '진행']].forEach(([a, b, g, l]) => {
    if(b > a) ws.mergeCells(y0, a, y0, b);
    if(g === 'name') ws.mergeCells(y0, 1, y0 + 1, 1);
    sumHead(ws.getCell(y0, a), g, l);
    for(let c = a + 1; c <= b; c++){ const x = ws.getCell(y0, c); x.fill = fillOf(SUM_COLOR[g].head); x.border = boxOf(); }
  });
  COLS.forEach(([g, l], i) => { if(i) sumHead(ws.getCell(y0 + 1, i + 1), g, l); });
  ws.getRow(y0).height = 20; ws.getRow(y0 + 1).height = 18;
  let y = y0 + 2;
  const put = (label, s, kind) => {
    const xr = ws.getRow(y++);
    /* 진행률 TM·DM 따로(분모 = 전체 줄) — 명단이 없으면 빈칸 */
    const pv = (t, n) => { const v = progOf(t, n); return v === null ? '' : v; };
    xr.values = [label, s.week, s.weekDm, s.day, ...SUM_B.map(b => s['d' + b]), s.dayDm, ...SUM_B.map(b => s[b]), s.touched, s.total, pv(s.tmT, s.tmN), pv(s.dmT, s.dmN), s.goal];
    COLS.forEach(([g], i) => {
      const cell = xr.getCell(i + 1);
      const fill = SUM_COLOR[g][kind];
      cell.font = { ...FONT, bold: kind === 'own' || g === 'tot' || g === 'prog', color: DARK };
      if(fill) cell.fill = fillOf(fill);
      cell.border = boxOf();
      if(i === 0 && kind === 'part') cell.alignment = { indent: 1 };
    });
    xr.getCell(16).numFmt = '0%'; xr.getCell(17).numFmt = '0%';
  };
  shown.forEach(g => {
    put(g.owner, g.s, 'own');
    g.parts.forEach(x => put(`${x.r?.channel || 'TM'} · ${x.r?.name || ''}`, x.s, 'part'));
  });
  if(shown.length > 1) put('합계', staffTotal(shown), 'own');   // 화면 합계 줄과 같은 함수 — 기업은 겹치지 않게
  [30, ...Array(17).fill(9)].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  return y;
}

/* ── 담당자별 현황 — 화면 현황표(담당자별)처럼 담당자 소계 › 파트 소계 › 기업 줄.
   열: 기업 · 담당자(성명·연락처·이메일) · DM 1·2차 · TM 1~3차 · TM 횟수 · 반응 · 확정 · 진행 내용.
   진행 내용 = TM 통화 메모(MM/DD 메모)와 마지막 줄 «▶ 팔로업». DM·메일 줄은 isMailLine으로 뺀다 */
function addStaffSheet(wb, name, { shown, title, keep = rowHasTm }){
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4, xSplit: 2 }] });
  const box = boxOf();
  /* 6·7열 기업DB 대표 전화·대표 메일(12-09) — 담당자가 없거나 메일이 없어도 연락처가 남게 */
  const H = [['No', 5], ['기업', 26], ['성명', 10], ['연락처', 20], ['이메일', 26], ['대표 전화', 14], ['대표 메일', 24], ['1차', 7], ['2차', 7], ['1차', 7], ['2차', 7], ['3차', 7], ['TM 횟수', 8],
    ...SUM_B.map(b => [b, 9]), ['확정', 11], ['진행 내용', 56]];
  H.forEach(([, w], i) => { ws.getColumn(i + 1).width = w; });
  ws.getCell(1, 1).value = title; ws.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
  const G = [[1, 2, '기업'], [3, 5, '담당자'], [6, 7, '기업 대표'], [8, 9, 'DM 활동'], [10, 13, 'TM 활동'], [14, 17, '반응'], [18, 18, '확정'], [19, 19, '진행 내용']];
  G.forEach(([a, b, l]) => {
    if(a >= 18) ws.mergeCells(3, a, 4, b);
    else if(b > a) ws.mergeCells(3, a, 3, b);
    headCell(ws.getCell(3, a), C_GROUP, l);
  });
  H.forEach(([h], i) => { if(i >= 2 && i <= 16) headCell(ws.getCell(4, i + 1), C_HEAD, h); });
  headCell(ws.getCell(4, 1), C_HEAD, 'No'); headCell(ws.getCell(4, 2), C_HEAD, '기업');
  ws.getRow(3).height = 18; ws.getRow(4).height = 18;
  let y = 5, no = 0;
  const sub = (label, s, items, fill) => {
    const xr = ws.getRow(y);
    ws.mergeCells(y, 1, y, 12);
    xr.getCell(1).value = label;
    xr.getCell(13).value = items.reduce((n, { c, r }) => n + excelCells(c, r).tmN, 0) || '';
    SUM_B.forEach((b, i) => { xr.getCell(14 + i).value = s[b] || ''; });
    xr.getCell(18).value = s.goal || '';
    xr.getCell(19).value = `연락 ${s.touched}/${s.total}곳${progText(s)}`;
    for(let c = 1; c <= 19; c++){ const cell = xr.getCell(c); cell.font = { ...FONT, bold: true }; cell.fill = fillOf(fill); cell.border = box; if(c >= 13) cell.alignment = { horizontal: c === 19 ? 'left' : 'center' }; }
    y++;
  };
  shown.forEach(g => {
    sub(g.owner, g.s, g.parts.flatMap(x => x.items.map(({ c }) => ({ c, r: x.r }))), C_CUR);
    g.parts.forEach(x => {
      sub(`   ${x.r?.channel || 'TM'} · ${x.r?.name || ''}`, x.s, x.items.map(({ c }) => ({ c, r: x.r })), 'FFF2F2F2');
      x.items.forEach(({ row: o, c }) => {
        if(!keep(o)) return;   // 기업 줄은 TM 한 곳만 — 위 소계 숫자는 그대로 명단 전체
        const e = excelCells(c, x.r);
        const tmAtts = (c.sc ? c.sc.cur : c.atts).filter(a => !isMailLine(a, x.r));   // 이번 차수 기록만(«2차 TM» 줄은 2차) — 위 숫자와 같은 기록
        const lines = tmAtts.filter(a => a.note).map(a => `${mdOf(a.at)} ${a.note}`);
        if(tmAtts.length) lines.push(`▶ ${followUpLine(c, x.r)}`);
        const xr = ws.getRow(y++);
        const rep = repOf(o.org_id);
        xr.values = [++no, o.name, ...personCells(c), rep.phone, rep.email, e.dm1, e.dm2, e.tm1, e.tm2, e.tm3, e.tmN || '', ...SUM_B.map(b => e.b === b ? 'O' : ''), e.goal, lines.join('\n')];
        xr.eachCell({ includeEmpty: true }, (cell, col) => { cell.font = FONT; cell.border = box; cell.alignment = { vertical: 'top', horizontal: col >= 8 && col <= 18 ? 'center' : undefined, wrapText: col === 19 || col === 4 }; });
      });
    });
  });
  return no;
}

function addSummarySheet(wb, { rounds, rows, listRows = rows, title, stamp, asOf }){
  const ws = wb.addWorksheet('요약');
  const box = boxOf();
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
  ws.getCell(2, 1).value = `${stamp.text} 기준${asOf ? ` · 기준일 ${asOf}(주간·오늘 칸과 아래 특이사항은 그날 기준)` : ''} · 기업 목록은 TM 한 곳만(숫자는 명단 전체) · ${GOAL_DAY_NOTE}`;
  ws.getCell(2, 1).font = { ...FONT, color: { argb: 'FF6B6860' } };
  const sd = staffData({ rounds, rows }, asOf);
  let y = writeStaffSummary(ws, 4, { shown: sd.list, today: sd.today, mon: sd.mon, dayLabel: asOf ? '기준일' : '오늘' });

  /* 특이사항 있는 기업 — 담당자 성명·연락처·이메일을 함께 */
  const scoped = asOf ? onlyDay(listRows, asOf) : listRows;   // 특이사항 기업 목록도 TM 한 곳만
  const specials = specialList(scoped);
  y += 1;
  ws.getCell(y, 1).value = `특이사항 있는 기업 ${specials.length}곳 — 메모가 있거나 · 관심 상 반응이 있거나 · 주의 표시가 있는 곳 (부정 반응·부정 메모, new DB 같은 출처 메모, DM·메일 줄은 제외)`;
  ws.getCell(y, 1).font = { ...FONT, bold: true };
  y += 1;
  /* 위 표의 좁은 열을 합쳐 쓴다 — 차수 · 담당 · 기업 · 담당자 · 연락처 · 이메일 · 진행 상황 · 특이사항 */
  const SPAN = [[1, 1], [2, 3], [4, 6], [7, 8], [9, 11], [12, 14], [15, 17], [18, 21]];
  const put = (row, vals, head) => SPAN.forEach(([c1, c2], i) => {
    if(c2 > c1) ws.mergeCells(row, c1, row, c2);
    const cell = ws.getCell(row, c1);
    if(head){ headCell(cell, C_HEAD, vals[i]); for(let c = c1 + 1; c <= c2; c++){ const x = ws.getCell(row, c); x.fill = fillOf(C_HEAD); x.border = box; } return; }
    cell.value = vals[i]; cell.font = FONT; cell.alignment = { vertical: 'top', wrapText: true };
    for(let c = c1; c <= c2; c++) ws.getCell(row, c).border = box;
  });
  put(y, ['차수', '담당', '기업', '담당자', '연락처', '이메일', '진행 상황', '특이사항'], true);
  [12, 12, 12, 12].forEach((w, i) => { ws.getColumn(18 + i).width = w; });
  specials.sort((a, b) => String(a.r?.name || '').localeCompare(String(b.r?.name || ''), 'ko') || a.owner.localeCompare(b.owner, 'ko') || a.name.localeCompare(b.name, 'ko'))
    .forEach(x => {
      const prog = followUpLine(x.c, x.r), note = x.notes.join('\n'), [pn, tel, mail] = personCells(x.c);
      put(++y, [`${x.r?.channel || 'TM'} · ${x.r?.name || ''}`, x.owner, x.name, pn, tel, mail, prog, note]);
      ws.getRow(y).height = 12.5 * Math.max(1, Math.ceil(prog.length / 24), note.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 40)), 0));
    });
}

/* opts.owner — 그 담당자 몫만 / opts.asOf('YYYY-MM-DD') — «요약»·«기록»에 그날 기록만(나머지 시트는 전체 그대로) */
export function buildContactWorkbook(ExcelJS, evKey, stamp, opts = {}){
  const { owner = '', asOf = '' } = opts;
  const { rounds, rows: all } = owner ? onlyOwner(gridData(evKey), owner) : gridData(evKey);
  const rows = all.filter(rowHasTm);   // 기업 줄 — TM 한 곳만. 숫자는 all(명단 전체)로 센다
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bloom CRM';
  wb.created = new Date();
  const title = `${evLabel(evKey)} TM/DM 현황${owner ? ` — ${owner}` : ''}`;

  /* 보고 양식 시트가 맨 앞 — 국내·해외로 나눈다(판정은 domain/country.js).
     국가 칸이 빈 값·«-»(미확인)인 기업은 «기업리스트(국내)»에 둔다 — 해외 시트는 국가 칸이 해외인 곳만.
     전에는 «-»가 해외 시트로 갔다(옛 정규식이 빈 값만 국내로 봄). 12-24 운영 기준 국가 «-» 기업 0곳이라 실제로 옮겨지는 곳은 없었다 */
  const isKr = (row) => countryRegion(coOf(row.org_id)?.country) !== 'abroad';
  const kr = rows.filter(isKr), ov = rows.filter(r => !isKr(r));
  addReportSheet(wb, '기업리스트(국내)', kr, rounds);
  if(ov.length) addReportSheet(wb, '기업리스트(해외)', ov, rounds);

  addSummarySheet(wb, { rounds, rows: all, listRows: rows, title, stamp, asOf });
  addStaffSheet(wb, '담당자별 현황', { shown: staffData({ rounds, rows: all }).list, title });

  /* ── 현황표 ── 1행 제목, 2행 기준 시각, 3행 묶음 머리(차수), 4행 머리글 */
  const ws = wb.addWorksheet('현황표', { views: [{ state: 'frozen', ySplit: 4, xSplit: 4 }] });
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
  ws.getCell(2, 1).value = `${stamp.text} 기준 · TM 한 ${rows.length}곳 (명단 ${all.length}곳 중) · ${GOAL_DAY_NOTE}`;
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
  /* 맨 뒤 «1차 TM 기록(참고)» — «2차 TM» 줄은 차수 칸에 2차 기록만 나와, 1차에 통화한 결과가 통째로 빈칸이었다(12-15).
     숫자 기준(2차만)은 그대로 두고 1차 통화만 따로 적는다. 1차 기록이 하나도 없으면 열을 만들지 않는다 */
  const prevOf = (row) => rounds.flatMap(r => (row.cells[r.id]?.sc?.prev || []).filter(a => isTmAtt(a, r)))
    .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  const prevCol = rows.some(row => prevOf(row).length) ? nBase + rounds.length * ROUND_COLS.length + 1 : 0;
  if(prevCol){ headCell(ws.getCell(3, prevCol), C_GROUP, '1차 TM'); headCell(ws.getCell(4, prevCol), C_HEAD, '1차 TM 기록(참고)'); ws.getColumn(prevCol).width = 46; }
  ws.getRow(3).height = 22; ws.getRow(4).height = 18;

  rows.forEach((row, i) => {
    const co = coOf(row.org_id);
    const [p1, p2] = primaryPeople(row);
    const vals = statusBaseValues({ no: i + 1, sources: [...row.sources].join(' · '), co, name: row.name, p1, p2, rep: repOf(row.org_id), canon: canonicalSector });
    rounds.forEach(r => {
      const c = row.cells[r.id];
      if(!c){ vals.push('', '', '', '', ''); return; }
      /* 이번 차수 기록만(«2차 TM» 줄은 2차 — phaseAttempts, 12-14 점검 2) — 담당자별 현황 TM 횟수와 같은 기록 */
      const cur = c.sc ? c.sc.cur : c.atts;
      const a = cur[0];
      vals.push(a ? String(a.at).slice(0, 10) : '',
        c.m.closed_at && !c.m.goal_at ? `끝냄${c.m.closed_reason ? `(${c.m.closed_reason})` : ''}` : a ? (REACTIONS[a.reaction]?.label || a.reaction) : '',
        (String(r.channel || 'TM').toUpperCase() === 'TM' ? excelCells(c, r).tmN : cur.length) || '',
        (g => g.goal ? `달성${g.day ? ` ${g.day}` : ''}` : '')(goalOf(c.m)),
        // 엑셀에 손으로 적던 순서대로 — 오래된 것이 위
        cur.slice().reverse().filter(a => !isMailLine(a, r)).map(attLine).join('\n'));
    });
    if(prevCol) vals.push(prevOf(row).map(attLine).join('\n'));
    const xr = ws.getRow(5 + i);
    xr.values = vals;
    xr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = FONT;
      cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
      cell.alignment = { vertical: 'top', wrapText: col === prevCol || col > nBase && (col - nBase) % ROUND_COLS.length === 0 };
    });
  });
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: prevCol || nBase + rounds.length * ROUND_COLS.length } };

  /* ── 차수별 합계 ── 보고 첫 장에 붙여 넣는 숫자 */
  const ss = wb.addWorksheet('차수별 합계');
  const SH = ['차수', '채널', '기간', '목표', '명단', '연락한 곳', '기록 수', ...BUCKETS, '목표 달성', 'TM 진행률', 'DM 진행률'];
  SH.forEach((h, i) => headCell(ss.getCell(1, i + 1), C_HEAD, h));
  [24, 6, 22, 12, 7, 9, 8, 6, 6, 6, 7, 6, 9, 9, 9].forEach((w, i) => { ss.getColumn(i + 1).width = w; });
  rounds.forEach((r, i) => {
    const s = roundStats(r, all);
    const xr = ss.getRow(2 + i);
    xr.values = [r.name, r.channel || 'TM', [r.date_from, r.date_to].filter(Boolean).join(' ~ '), r.goal || '',
      s.members, s.touched, s.attempts, ...BUCKETS.map(b => s[b]), s.goal, progOf(s.tmT, s.tmN) ?? 0, progOf(s.dmT, s.dmN) ?? 0];   // 진행률 TM·DM = 그 차수 명단 중 전화한 줄·메일 보낸 줄
    xr.eachCell({ includeEmpty: true }, (cell) => { cell.font = FONT; cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER }; });
    xr.getCell(SH.length - 1).numFmt = '0%'; xr.getCell(SH.length).numFmt = '0%';
  });

  /* ── 기록 ── TM 통화 중 관심·부정 같은 의미 있는 기록 한 줄씩. 뺄 줄: DM·메일 줄(isMailLine) + 부재중·번호 오류(SIMPLE_REACTIONS).
     기업 담당자 성명·연락처·이메일은 둔다(그 줄을 건 번호·통화자 칸만 없앴다). 마지막 칸 «팔로업»은 그 기업·차수의 지금 상태 한 줄 — 마지막 기록 줄에만 */
  const ls = wb.addWorksheet('기록', { views: [{ state: 'frozen', ySplit: 1 }] });
  const LH = [['차수', 22], ['기업명', 24], ['담당자', 10], ['연락처', 20], ['이메일', 26], ['대표 전화', 14], ['대표 메일', 24], ['일시', 15], ['통화한 사람', 10], ['줄 담당', 10], ['채널', 6], ['반응', 8], ['메모', 50], ['팔로업', 44], ['통화일', 11], ['주차', 14]];   // 통화일·주차는 맨 뒤에 — 앞 칸 순서는 그대로(12-15)
  LH.forEach(([h, w], i) => { headCell(ls.getCell(1, i + 1), C_HEAD, h); ls.getColumn(i + 1).width = w; });
  const rIds = new Set(rounds.map(r => r.id));
  const nameOf = new Map(rows.map(r => [r.org_id, r.name]));
  const cellOf = new Map();
  all.forEach(row => Object.values(row.cells).forEach(c => cellOf.set(c.m.id, c)));
  const noTm = new Set(all.filter(row => !rowHasTm(row)).flatMap(row => Object.values(row.cells).map(c => c.m.id)));   // TM 안 한 곳의 줄(문자 등)은 뺀다
  const kept = CONTACT_ATTEMPTS.filter(a => rIds.has(a.round_id) && !SIMPLE_REACTIONS.has(a.reaction) && !isMailLine(a)
      && (!owner || cellOf.has(a.member_id)) && !noTm.has(a.member_id) && (!asOf || dOf(a) === asOf))
    .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  const lastOf = new Map();
  kept.forEach(a => lastOf.set(a.member_id, a));
  kept.forEach((a, i) => {
    const xr = ls.getRow(2 + i);
    const c = cellOf.get(a.member_id);
    xr.values = [roundById(a.round_id)?.name || '', nameOf.get(a.org_id) || '', ...(c ? personCells(c) : ['', '', '']), repOf(a.org_id).phone, repOf(a.org_id).email, a.at || '', callerOf(a), c ? ownerOf(c.m) : '', a.channel || '',   // 통화한 사람 = 건 사람 정본, 줄 담당 = 담당 정본(12-14 점검 3·4)
      REACTIONS[a.reaction]?.label || a.reaction || '', a.note || '', c && lastOf.get(a.member_id) === a ? followUpLine(c, roundById(a.round_id)) : '',
      ymdDate(dayOf(a)), weekOf(dayOf(a)).label];
    xr.eachCell({ includeEmpty: true }, (cell) => { cell.font = FONT; cell.border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER }; });
    xr.getCell(LH.length - 1).numFmt = 'yyyy-mm-dd';
  });
  ls.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: LH.length } };

  /* ── 메일 명단 ── 메일 받을 사람 한 줄씩(담당자 + 대표 메일) — 맨 뒤에 덧붙여 위 시트들의 순서·줄은 그대로 */
  addMailSheet(wb, rows.map(row => mailItem(row, Object.values(row.cells))));

  addPeriodSheets(wb, { evKey, owner, title, period: opts.period || '' });
  return { wb, rounds, rows, all };
}

/* ── «주차별 요약»·«일자별 요약»·«통화 전체» (12-15 오너 «진행한 일자별, 주차별로 구분», «전체로 받으면 다 안 보인다») ──
   세는 기록 = 이 행사 모든 차수의 기록(1차·2차 모두), 담당자 = 건 사람 — 화면 «주간누적·오늘 TM»(staffData)과 같은 기록·같은 함수(callerCounts).
   «통화 전체»는 TM 통화 한 건이 한 줄(부재중·번호 오류 포함) — 줄 수가 두 요약의 TM 건수 합계와 같다.
   담당자별 받기(owner)면 그 사람이 건 것만. 기준일은 적용하지 않고 고른 기간(period, 기본 전체)만 따른다. 맨 뒤에 덧붙여 위 시트 순서는 그대로 */
const PERIOD_HEAD = { '관심 상': '긍정(관심 상)', '관심 중·하': '보류(관심 중·하)', '부정': '부정', '미연결': '부재중·번호 오류' };
function addPeriodSheets(wb, { evKey, owner, title, period = '' }){
  const chOf = new Map(statusRounds(CONTACT_ROUNDS, evKey).map(r => [r.id, r.channel || '']));
  const atts = evAttsOf(evKey, owner).filter(x => inPeriod(dayOf(x.a), period));
  const opts = { caller: callerOf, bucketOf: (k) => BUCKET[k], buckets: SUM_B };
  const nums = (s) => [s.tm, ...SUM_B.map(b => s[b]), s.dm];
  const NUM_HEAD = [['TM 건수', 9], ...SUM_B.map(b => [PERIOD_HEAD[b], 15]), ['DM 건수', 9]];
  const sheet = (name, note, heads, xSplit) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4, xSplit }] });
    ws.getCell(1, 1).value = `${title} — ${name}`; ws.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
    ws.getCell(2, 1).value = note; ws.getCell(2, 1).font = { ...FONT, color: { argb: 'FF6B6860' } };
    heads.forEach(([h, w], i) => { headCell(ws.getCell(4, i + 1), C_HEAD, h); ws.getColumn(i + 1).width = w; });
    ws.getRow(4).height = 18;
    return ws;
  };
  const line = (ws, y, vals, { fill = '', numFrom = 99 } = {}) => {
    const xr = ws.getRow(y);
    xr.values = vals;
    xr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { ...FONT, bold: !!fill }; cell.border = boxOf();
      if(fill) cell.fill = fillOf(fill);
      if(col >= numFrom) cell.alignment = { horizontal: 'center' };
      if(cell.value instanceof Date) cell.numFmt = 'yyyy-mm-dd';
    });
  };
  const basis = `${periodLabel(period)} · 담당자 = 건 사람 · 건수 = 기록 수(같은 곳에 두 번 걸면 2건) · 1차·2차 모두`;

  const weeks = periodCounts(atts, 'week', opts);
  const total = sumCounts(weeks.map(w => w.sum), SUM_B);
  const ws = sheet('주차별 요약', `주는 월요일~일요일 · ${basis}`, [['주차', 16], ['기간', 14], ['담당자', 14], ...NUM_HEAD], 3);
  let y = 5;
  weeks.forEach(w => {
    w.people.forEach(([who, s]) => line(ws, y++, [w.week.label, w.week.range, who, ...nums(s)], { numFrom: 4 }));
    line(ws, y++, [w.week.label, w.week.range, '주 합계', ...nums(w.sum)], { numFrom: 4, fill: C_CUR });
  });
  line(ws, y, ['전체', '', '합계', ...nums(total)], { numFrom: 4, fill: SUM_COLOR.tot.own });
  if(weeks.length) ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: y - 1, column: 3 + NUM_HEAD.length } };

  const days = periodCounts(atts, 'day', opts);
  const ds = sheet('일자별 요약', basis, [['통화일', 12], ['요일', 6], ['주차', 16], ['담당자', 14], ...NUM_HEAD], 4);
  y = 5;
  days.forEach(d => {
    const head = [ymdDate(d.day) || NO_DATE, weekdayOf(d.day), d.week.label];
    d.people.forEach(([who, s]) => line(ds, y++, [...head, who, ...nums(s)], { numFrom: 5 }));
    line(ds, y++, [...head, '일 합계', ...nums(d.sum)], { numFrom: 5, fill: C_CUR });
  });
  line(ds, y, ['전체', '', '', '합계', ...nums(total)], { numFrom: 5, fill: SUM_COLOR.tot.own });
  if(days.length) ds.autoFilter = { from: { row: 4, column: 1 }, to: { row: y - 1, column: 4 + NUM_HEAD.length } };

  const CH = [['통화일', 12], ['주차', 16], ['통화 시각', 9], ['통화한 사람', 12], ['줄 담당', 12], ['차수', 22], ['1차·2차', 8], ['기업명', 24], ['담당자', 10], ['연락처', 20], ['이메일', 26], ['대표 전화', 14], ['대표 메일', 24], ['반응', 9], ['메모', 50]];
  const calls = atts.filter(x => isTmAtt(x.a, { channel: x.ch })).map(x => x.a)
    .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  const cs = sheet('통화 전체', `${periodLabel(period)} · TM 통화 ${calls.length}건 — 부재중·번호 오류까지 한 통화가 한 줄(«기록» 시트는 부재중·번호 오류를 뺀 것)`, CH, 4);
  const memOf = new Map(ROUND_MEMBERS.filter(m => chOf.has(m.round_id)).map(m => [m.id, m]));   // 남의 줄에 건 통화도 줄 담당·기업이 나오게 명단 전체에서 찾는다
  calls.forEach((a, i) => {
    const m = memOf.get(a.member_id), d = dayOf(a), rep = repOf(a.org_id);
    const phase = m && isTm2(m) ? (phaseAttempts(m, [a]).prev.length ? '1차' : '2차') : '';
    line(cs, 5 + i, [ymdDate(d) || NO_DATE, weekOf(d).label, String(a.at || '').slice(11, 16), callerOf(a), m ? ownerOf(m) : '', roundById(a.round_id)?.name || '', phase,
      m ? memberName(m) : (coName(coOf(a.org_id)) || ''), ...(m ? personCells({ m }) : ['', '', '']), rep.phone, rep.email, REACTIONS[a.reaction]?.label || a.reaction || '', a.note || '']);
    cs.getCell(5 + i, CH.length).alignment = { vertical: 'top', wrapText: true };
  });
  cs.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + calls.length, column: CH.length } };
}

/* ── «메일 명단» 시트 (12-09) — 한 기업의 담당자 메일 줄 + 겹치지 않는 대표 메일 줄(domain/rounds.js mailListRows).
   담당자가 없거나 담당자 메일이 없는 기업도 대표 메일 줄로 남고, 둘 다 없으면 «메일 없음» 한 줄 */
const mailItem = (row, cells) => ({ m: cells[0].m, source: [...row.sources].join(' · '), owner: [...new Set(cells.map(ownerOfCell))].join(', ') });
const KIND_COL = MAIL_LIST_COLS.findIndex(([h]) => h === '구분');   // «구분» 칸 위치 — 칸 순서가 바뀌어도 따라간다
function addMailSheet(wb, items){
  const ws = wb.addWorksheet('메일 명단', { views: [{ state: 'frozen', ySplit: 1, xSplit: 5 }] });
  const aoa = mailListAoa(items);
  MAIL_LIST_COLS.forEach(([h, w], i) => { headCell(ws.getCell(1, i + 1), C_HEAD, h); ws.getColumn(i + 1).width = w; });
  aoa.slice(1).forEach((vals, i) => {
    const xr = ws.getRow(2 + i);
    xr.values = vals;
    xr.eachCell({ includeEmpty: true }, (cell) => { cell.font = FONT; cell.border = boxOf(); });
    if(vals[KIND_COL] !== '담당자') xr.getCell(KIND_COL + 1).font = { ...FONT, color: { argb: 'FF8A6D00' } };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: MAIL_LIST_COLS.length } };
  return aoa.length - 1;
}

function stampNow(){
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  return {
    text: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`,
    file: `${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`,
  };
}

/* 기준일 — 위쪽 줄 날짜 칸(#crm-xl-date). 비우면 전체 기록, 넣으면 «요약»·«기록»에 그날 기록만 */
function exportDay(){
  const v = ((document.getElementById('crm-xl-date') || {}).value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
}
/* 엑셀 단추에 누구 몫인지 적는다 — 화면에서 고른 담당자가 그대로 파일에 적용된다 */
function markExportOwner(){
  const lbl = document.getElementById('crm-add-lbl');
  if(lbl && crmV === 'grid') lbl.textContent = `엑셀로 내려받기${gF.owner ? ` · ${gF.owner}` : ''}`;
}

export async function exportContactGrid(opts = {}){
  const cur = roundById(currentRoundId());
  if(!cur) return showSaveErrorToast('차수를 먼저 고르세요');
  const lbl = document.getElementById('crm-add-lbl');
  const prev = lbl ? lbl.textContent : '';
  if(lbl) lbl.textContent = '만드는 중…';
  try {
    const ExcelJS = await loadExcelJs();
    const stamp = stampNow();
    const owner = opts.owner ?? gF.owner;   // 화면 위 담당자 고르기를 그대로 — 따로 고르는 칸을 두지 않는다
    const asOf = exportDay();
    const { wb, rows, all } = buildContactWorkbook(ExcelJS, cur.event_id, stamp, { owner, asOf, period: gPeriod });
    if(!all.length) return showSaveErrorToast('내보낼 명단이 없어요');
    if(!rows.length) return showSaveErrorToast('TM 기록이 있는 기업이 없어요 — 파일을 만들지 않았어요');
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${evLabel(cur.event_id)}_TM DM 현황${owner ? '_' + owner : ''}${asOf ? '_기준일' + asOf.replace(/-/g, '') : ''}${periodFile()}_${stamp.file}.xlsx`.replace(/[\\/:*?"<>|]/g, '');
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    trackAction('export', '컨택 현황표', cur.event_id, `${escapeHtml(evLabel(cur.event_id))} TM/DM 현황표${owner ? `(${escapeHtml(owner)})` : ''}(TM 한 ${rows.length}곳)를 엑셀로 내려받았어요`);
  } catch(err){
    console.error('[contact] 현황표 내보내기 실패:', err);
    showSaveErrorToast(err.message || '엑셀을 만들지 못했어요');
  } finally {
    if(lbl) lbl.textContent = prev;
  }
}

/* 담당자별 현황을 엑셀로 — «요약»(열 묶음별 색 · 담당 › 파트) + «현황»(담당자 소계 › 파트 소계 › 기업), 담당자 하나만 골랐으면 그 사람만 */
export async function exportStaffGrid(){
  const cur = roundById(currentRoundId());
  if(!cur) return showSaveErrorToast('차수를 먼저 고르세요');
  try {
    const ExcelJS = await loadExcelJs();
    const stamp = stampNow();
    const { list, today, mon } = staffData(gridData(cur.event_id));
    const shown = list.filter(g => !gF.owner || g.owner === gF.owner);
    if(!shown.some(g => g.parts.some(x => x.items.some(({ row }) => rowHasTm(row))))) return showSaveErrorToast('TM 기록이 있는 기업이 없어요 — 파일을 만들지 않았어요');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bloom CRM';
    const title = `${evLabel(cur.event_id)} TM/DM 현황 — 담당자별${gF.owner ? ` (${gF.owner})` : ''}`;

    const ss = wb.addWorksheet('요약');
    ss.getCell(1, 1).value = title; ss.getCell(1, 1).font = { ...FONT, size: 13, bold: true };
    ss.getCell(2, 1).value = `${stamp.text} 기준 · 주간 ${mon}~ · 오늘 ${today} · «현황» 기업 줄은 TM 한 곳만(숫자는 명단 전체)`; ss.getCell(2, 1).font = FONT;
    writeStaffSummary(ss, 4, { shown, today, mon, dayLabel: '오늘' });
    const no = addStaffSheet(wb, '현황', { shown, title });
    /* 메일 명단 — 보이는 담당자 몫의 기업을 한 번씩(여러 파트에 있으면 한 줄로) */
    const byOrg = new Map();
    shown.forEach(g => g.parts.forEach(x => x.items.forEach(({ row, c }) => {
      if(!rowHasTm(row)) return;   // 현황 시트와 같게 TM 한 곳만
      if(!byOrg.has(row.org_id)) byOrg.set(row.org_id, { row, cells: [] });
      byOrg.get(row.org_id).cells.push(c);
    })));
    addMailSheet(wb, [...byOrg.values()].sort((a, b) => a.row.name.localeCompare(b.row.name, 'ko')).map(x => mailItem(x.row, x.cells)));
    addPeriodSheets(wb, { evKey: cur.event_id, owner: gF.owner, title, period: gPeriod });   // «엑셀로 내려받기»와 같은 함수·같은 기간

    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `${evLabel(cur.event_id)}_TM DM 현황_담당자별${gF.owner ? '_' + gF.owner : ''}${periodFile()}_${stamp.file}.xlsx`.replace(/[\\/:*?"<>|]/g, '');
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    trackAction('export', '컨택 현황표(담당자별)', cur.event_id, `${escapeHtml(evLabel(cur.event_id))} 담당자별 현황표(${no}곳)를 엑셀로 내려받았어요`);
  } catch(err){
    console.error('[contact] 담당자별 현황 내보내기 실패:', err);
    showSaveErrorToast(err.message || '엑셀을 만들지 못했어요');
  }
}

Object.assign(window, { renderGrid, setMemberInterest, setGridTab, gridBack, setGridStaff, setGridB, clearGridPick, setGridFil, setGridPart, setGridShape, toggleGridNeg, toggleGridFold, setGridPeriod, exportContactGrid, exportStaffGrid });
