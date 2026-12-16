/* ══════════════════════════════════════════════════════════════
   contact-report.js — 컨택 › 보고

   엑셀 «총괄표»를 옮긴 것이다. 발주처에 매일 보내던 숫자를 기록에서 바로 센다.
     차수별    행사의 차수마다 명단·연락한 곳·반응·목표·진행률
     명단별    고른 차수의 명단(«2022 전시 국내» …)마다 같은 숫자 + 기준일·이번 주 진행 수
     담당자별  누가 기준일·이번 주·누계로 몇 건 했나 (엑셀의 «계인_», «예지_»)
     날짜별    최근 14일 진행 수
     일일보고  위 숫자를 문장으로 — 복사해서 메일·메신저에 붙인다

   기준일을 바꾸면 그날 저녁 기준으로 다시 센다 — 그날 이후 기록은 빼고,
   반응은 그날까지의 마지막 반응으로 본다. 지난 보고를 다시 만들 때 쓴다.
══════════════════════════════════════════════════════════════ */
import { CONTACT_ROUNDS, CONTACT_ATTEMPTS } from '../state.js';
import { REACTIONS, currentRoundId, tagsOf, goalOf, withGoalIndex } from './contact-tab.js';
import { peopleOf } from '../domain/rounds.js';
import { roundById, membersOf, attemptsOf, memberName, evLabel, repOf, ownerOf, callerOf, statCell, chKey, CHANNEL_KEYS } from '../domain/rounds.js';   // 담당·건 사람 정본
import { orgStats } from '../domain/contact-stats.js';   // 기업 수·대상(분모 규칙 BASE_RULE) 정본
import { goalBy } from '../domain/contact-org-rows.js';   // 목표 달성 기준 정본(lineGoal) — 전시표에 있으면 배정 확정, 날짜는 확정일
import { statusRounds, excludedRounds, isStatusExcluded } from '../domain/round-status.js';   // 보고에 드는 차수 정본 — 메모 «[현황 제외]» 차수는 뺀다(오너 12-16)
import { BUCKET } from './contact-grid.js';
import { escapeHtml, escAttr, td } from '../utils.js';
import { trackAction } from '../core/audit-log.js';

const BUCKETS = ['관심 상', '관심 중·하', '부정', '미연결'];
const WD = ['일', '월', '화', '수', '목', '금', '토'];
let repDate = null;   // 기준일 — 비면 오늘

const dayOf = (a) => String(a.at || '').slice(0, 10);
const fmtDay = (d) => { const x = new Date(d + 'T00:00'); return `${d.slice(5).replace('-', '/')}(${WD[x.getDay()]})`; };
function shift(d, n){
  const x = new Date(d + 'T00:00'); x.setDate(x.getDate() + n);
  const p = (v) => String(v).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}
/* 이번 주 = 기준일이 든 주의 월요일부터 */
const mondayOf = (d) => { const w = new Date(d + 'T00:00').getDay(); return shift(d, -((w + 6) % 7)); };
const pct = (a, b) => (b ? Math.round(a / b * 100) : 0);

/* 이 기간(from ≤ 달성일 ≤ d)에 달성한 줄 — 달성일을 모르는 곳은 어느 주인지 몰라 넣지 않는다 */
const goalsIn = (ms, from, d) => ms.filter(m => { const { day } = goalOf(m); return day && day >= from && day <= d; });

/* ── 한 차수를 기준일 저녁 기준으로 센다 ── */
export function roundReport(r, d){ return withGoalIndex(() => roundReportIn(r, d)); }   // 줄마다 전시표를 다시 훑지 않게 한 번 묶어 쓴다
function roundReportIn(r, d){
  const mon = mondayOf(d);
  const blank = () => ({ total: 0, touched: 0, goal: 0, goalNoDay: 0, day: 0, week: 0, dayOrgs: 0, ...Object.fromEntries(BUCKETS.map(b => [b, 0])) });
  const sum = blank();
  const bySrc = new Map();
  membersOf(r.id).forEach(m => {
    /* 명단에 넣은 날로 거르지 않는다 — 옛 엑셀 기록을 가져오면 명단은 오늘 생기고
       기록은 지난 날짜다. 거르면 지난 보고에서 그 기록이 통째로 빠진다. */
    const atts = attemptsOf(m.id).filter(a => dayOf(a) <= d);
    const src = m.source || '(명단 이름 없음)';
    if(!bySrc.has(src)) bySrc.set(src, blank());
    const day = atts.filter(a => dayOf(a) === d).length;
    const g = goalOf(m), got = goalBy(g, d);
    [sum, bySrc.get(src)].forEach(s => {
      s.total++;
      if(atts.length) s.touched++;
      const b = atts.length && BUCKET[atts[0].reaction];
      if(b && s[b] !== undefined) s[b]++;
      if(got){ s.goal++; if(!g.day) s.goalNoDay++; }   // 확정일이 빈 곳은 언제인지 몰라 누계에만 든다
      s.day += day;
      if(day) s.dayOrgs++;
      s.week += atts.filter(a => dayOf(a) >= mon).length;
    });
  });
  const atts = CONTACT_ATTEMPTS.filter(a => a.round_id === r.id && dayOf(a) <= d);
  const byStaff = new Map();
  atts.forEach(a => {
    const k = callerOf(a);   // 건 사람 — 이름이 빈 메일 DM은 같은 메일의 이름으로(12-14)
    if(!byStaff.has(k)) byStaff.set(k, { day: 0, week: 0, total: 0, ...Object.fromEntries(BUCKETS.map(b => [b, 0])) });
    const s = byStaff.get(k);
    s.total++;
    if(dayOf(a) >= mon) s.week++;
    if(dayOf(a) === d){ s.day++; const b = BUCKET[a.reaction]; if(s[b] !== undefined) s[b]++; }
  });
  /* 담당 배정별 — 맡은 곳 기준(누가 걸었든). 주간 회의에서 보는 숫자: 연락한 곳·메일 확보·관심 상.
     담당 = ownerOf(줄 담당, 없으면 차수 담당), 기록은 이번 차수 것만(«2차 TM» 줄은 2차) — 담당자 비교 요약과 같은 기준(12-14).
     단위는 기업 수(org_id, orgStats). 진행률 분모(base)는 분모 규칙(contact-stats.js BASE_RULE)을 따른다 */
  const own = new Map();   // 담당 → [statCell]
  membersOf(r.id).forEach(m => {
    const k = ownerOf(m);
    if(!own.has(k)) own.set(k, []);
    own.get(k).push(statCell(m, attemptsOf(m.id).filter(a => dayOf(a) <= d)));
  });
  const OPTS = { bucketOf: (k) => BUCKET[k], negOf: (a) => BUCKET[a.reaction] === '부정', buckets: BUCKETS };
  const byOwner = new Map([...own.entries()].map(([k, cells]) => {
    const s = orgStats(cells, OPTS);   // 맡은 곳·연락한 곳·반응별·대상(base) = 기업 수(org_id) — 비교 요약과 같은 함수
    const orgsWith = (f) => new Set(cells.filter(f).map(c => c.org)).size;
    s.mail = orgsWith(c => peopleOf(c.m).some(p => /@/.test(String(p.email1 || '') + String(p.email2 || ''))));
    s.eco = orgsWith(c => tagsOf(c.m).includes('특별관 후보'));
    s.week = cells.reduce((n, c) => n + c.cur.filter(a => dayOf(a) >= mon).length, 0);   // 이번 주 건 — 건수
    return [k, s];
  }));
  const trend = Array.from({ length: 14 }, (_, i) => shift(d, i - 13)).map(day => {
    const xs = atts.filter(a => dayOf(a) === day);
    return { day, n: xs.length, orgs: new Set(xs.map(a => a.member_id)).size, pos: xs.filter(a => BUCKET[a.reaction] === '관심 상').length };
  });
  // 오늘 특이사항 — 메모가 있는 관심 상·관심 중·하·부정
  const notes = atts.filter(a => dayOf(a) === d && a.note && ['관심 상', '관심 중·하', '부정'].includes(BUCKET[a.reaction]))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
  // 오늘 진행한 반응별 수 (곳이 아니라 건)
  const dayB = Object.fromEntries(BUCKETS.map(b => [b, atts.filter(a => dayOf(a) === d && BUCKET[a.reaction] === b).length]));
  return { sum, bySrc: [...bySrc.entries()].sort((a, b) => b[1].total - a[1].total), byStaff: [...byStaff.entries()].sort((a, b) => b[1].total - a[1].total), byOwner: [...byOwner.entries()].sort((a, b) => b[1].total - a[1].total), trend, notes, dayB, mon };
}

/* ── 일일보고 문장 ── */
export function dailyText(r, d, rep = roundReport(r, d)){
  const { sum, bySrc, notes, dayB, mon } = rep;
  const goal = r.goal || '목표';
  const memOf = new Map(membersOf(r.id).map(m => [m.id, m]));
  const L = [];
  L.push(`[${evLabel(r.event_id)}] ${r.name} — ${fmtDay(d)} 일일보고`);
  L.push(`· 오늘 진행 ${sum.day}건(${sum.dayOrgs}곳): ${BUCKETS.map(b => `${b} ${dayB[b]}`).join(' · ')}`);
  L.push(`· 이번 주(${fmtDay(mon)}~) ${sum.week}건`);
  L.push(`· 누계: 명단 ${sum.total}곳 중 ${sum.touched}곳 연락(${pct(sum.touched, sum.total)}%), ${goal} ${sum.goal}곳`);
  L.push(`  최근 반응 — ${BUCKETS.map(b => `${b} ${sum[b]}`).join(' · ')}`);
  if(bySrc.length > 1){
    L.push('· 명단별');
    bySrc.forEach(([src, s]) => L.push(`  - ${src}: ${s.total}곳 중 ${s.touched}곳 연락(${pct(s.touched, s.total)}%) · 관심 상 ${s['관심 상']} · 관심 중·하 ${s['관심 중·하']} · 부정 ${s['부정']} · ${goal} ${s.goal}`));
  }
  if(notes.length){
    L.push('· 특이사항');
    notes.slice(0, 12).forEach(a => {
      const m = memOf.get(a.member_id);
      L.push(`  - ${m ? memberName(m) : ''}: ${REACTIONS[a.reaction]?.label || ''} — ${a.note}`);
    });
    if(notes.length > 12) L.push(`  … 외 ${notes.length - 12}건`);
  }
  return L.join('\n');
}

/* ── 주간보고 — 모든 행사의 모든 차수를 행사별로 묶는다(명단이 있는 차수만) ── */
export function weeklyText(_r, d, ev = 'all'){ return withGoalIndex(() => weeklyTextIn(d, ev)); }
function weeklyTextIn(d, ev){
  const mon = mondayOf(d);
  const byEv = new Map();
  statusRounds(CONTACT_ROUNDS, ev === 'all' ? '' : ev).filter(x => membersOf(x.id).length)
    .sort((a, b) => String(a.date_from || a.created_at || '').localeCompare(String(b.date_from || b.created_at || '')))
    .forEach(x => { if(!byEv.has(x.event_id)) byEv.set(x.event_id, []); byEv.get(x.event_id).push(x); });
  const out = [`${fmtDay(mon)}~${fmtDay(d)} 주간보고`];
  byEv.forEach((rs, ev) => {
    out.push('', `[${evLabel(ev)}]`);
    rs.forEach(x => out.push(roundWeekText(x, d)));
  });
  if(!byEv.size) out.push('', '명단이 있는 차수가 없어요');
  return out.join('\n');
}

/* ── 주간보고 표 — 행사 › 차수 한 줄씩 ── */
const WCOLS = ['이번 주 건', '곳', '지난주', '증감', ...BUCKETS, '새로 연락', '이번 주 목표', '누계 건', ...BUCKETS.map(b => `누계 ${b}`), '연락한 곳', '진행률', '누계 목표'];
function weekRows(d, ev){
  const mon = mondayOf(d), prevMon = shift(mon, -7), prevEnd = shift(mon, -1);
  return statusRounds(CONTACT_ROUNDS, ev === 'all' ? '' : ev).filter(x => membersOf(x.id).length)
    .sort((a, b) => String(evLabel(a.event_id)).localeCompare(String(evLabel(b.event_id))) || String(a.date_from || a.created_at || '').localeCompare(String(b.date_from || b.created_at || '')))
    .map(r => {
      const all = CONTACT_ATTEMPTS.filter(a => a.round_id === r.id && dayOf(a) <= d);
      const wk = all.filter(a => dayOf(a) >= mon);
      const prev = all.filter(a => dayOf(a) >= prevMon && dayOf(a) <= prevEnd).length;
      const first = new Map();
      all.forEach(a => { const f = first.get(a.member_id); if(!f || dayOf(a) < f) first.set(a.member_id, dayOf(a)); });
      const sum = roundReport(r, d).sum;
      const x = wk.length - prev;
      return { r, ev: evLabel(r.event_id), name: `${r.channel || 'TM'} · ${r.name}`, vals: [
        wk.length, new Set(wk.map(a => a.member_id)).size, prev, x > 0 ? `+${x}` : x < 0 ? `${x}` : '±0',
        ...BUCKETS.map(b => wk.filter(a => BUCKET[a.reaction] === b).length),
        [...first.values()].filter(v => v >= mon).length,
        goalsIn(membersOf(r.id), mon, d).length,
        all.length, ...BUCKETS.map(b => sum[b]),
        `${sum.touched}/${sum.total}`, `${pct(sum.touched, sum.total)}%`, sum.goal] };
    });
}
/* 메일·엑셀에 붙여도 표로 남게 인라인 스타일 HTML */
function weekTableHtml(d, ev, forCopy = false){
  const rows = weekRows(d, ev);
  const c = forCopy ? 'border:1px solid #ccc;padding:4px 8px;font-size:12px' : 'font-size:12px;padding:6px 8px;border-bottom:1px solid var(--i7);white-space:nowrap';
  const h = forCopy ? c + ';background:#f2f2f2;font-weight:700' : 'font-size:11px;padding:6px 8px;border-bottom:1px solid var(--i6);background:var(--i8);white-space:nowrap';
  const mon = mondayOf(d);
  if(!rows.length) return '<div style="padding:14px 12px;font-size:11.5px">명단이 있는 차수가 없어요</div>';
  const span = new Map(); rows.forEach(x => span.set(x.ev, (span.get(x.ev) || 0) + 1));
  const seen = new Set();
  return `${forCopy ? `<p><b>${escapeHtml(`${fmtDay(mon)}~${fmtDay(d)} 주간보고`)}</b></p>` : ''}<table style="width:100%;border-collapse:collapse"><thead><tr>
    <th style="${h};text-align:left">행사</th><th style="${h};text-align:left">차수</th>${WCOLS.map(k => `<th style="${h};text-align:right">${k}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(x => `<tr>${seen.has(x.ev) ? '' : (seen.add(x.ev), `<td rowspan="${span.get(x.ev)}" style="${c};text-align:left;vertical-align:top;font-weight:600;white-space:normal">${escapeHtml(x.ev)}</td>`)}
      <td style="${c};text-align:left;white-space:normal">${escapeHtml(x.name)}</td>
      ${x.vals.map((v, i) => `<td style="${c};text-align:right${i === 0 ? ';font-weight:700' : ''}">${v === 0 ? '' : escapeHtml(String(v))}</td>`).join('')}</tr>`).join('')}
    </tbody></table>`;
}

/* 한 차수의 주간 — 기준일이 든 주(월요일~기준일)를 지난주와 견준다 */
function roundWeekText(r, d){
  const mon = mondayOf(d);
  const prevMon = shift(mon, -7), prevEnd = shift(mon, -1);
  const goal = r.goal || '목표';
  const members = membersOf(r.id);
  const memOf = new Map(members.map(m => [m.id, m]));
  const all = CONTACT_ATTEMPTS.filter(a => a.round_id === r.id && dayOf(a) <= d);
  const wk = all.filter(a => dayOf(a) >= mon);
  const prev = all.filter(a => dayOf(a) >= prevMon && dayOf(a) <= prevEnd);
  const diff = (a, b) => { const x = a - b; return x > 0 ? `+${x}` : x < 0 ? `${x}` : '±0'; };
  const orgs = (xs) => new Set(xs.map(a => a.member_id)).size;
  const bk = (xs) => Object.fromEntries(BUCKETS.map(b => [b, xs.filter(a => BUCKET[a.reaction] === b).length]));
  const wB = bk(wk);
  /* 이번 주에 처음 연락한 곳 — 그 곳의 첫 기록이 이번 주 */
  const firstDay = new Map();
  all.forEach(a => { const f = firstDay.get(a.member_id); if(!f || dayOf(a) < f) firstDay.set(a.member_id, dayOf(a)); });
  const newOrgs = [...firstDay.values()].filter(x => x >= mon).length;
  const goalWk = goalsIn(members, mon, d);
  const sum = roundReport(r, d).sum;

  const L = [];
  L.push(`■ ${r.channel || 'TM'} · ${r.name}`);
  L.push(`· 이번 주 진행 ${wk.length}건(${orgs(wk)}곳) — 지난주 ${prev.length}건 대비 ${diff(wk.length, prev.length)}`);
  L.push(`  반응 — ${BUCKETS.map(b => `${b} ${wB[b]}`).join(' · ')}`);
  L.push(`· 새로 연락한 곳 ${newOrgs}곳, ${goal} ${goalWk.length}곳`);
  /* 요일별 */
  const days = [];
  for(let x = mon; x <= d; x = shift(x, 1)) days.push(x);
  L.push(`· 요일별: ${days.map(x => `${WD[new Date(x + 'T00:00').getDay()]} ${wk.filter(a => dayOf(a) === x).length}`).join(' · ')}`);
  /* 담당자별 */
  const st = new Map();
  wk.forEach(a => { const k = callerOf(a); if(!st.has(k)) st.set(k, []); st.get(k).push(a); });
  if(st.size){
    L.push('· 담당자별');
    [...st.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([k, xs]) => {
      const b = bk(xs);
      L.push(`  - ${k}: ${xs.length}건(${orgs(xs)}곳) · 관심 상 ${b['관심 상']} · 관심 중·하 ${b['관심 중·하']} · 부정 ${b['부정']}`);
    });
  }
  L.push(`· 누계 ${all.length}건: 명단 ${sum.total}곳 중 ${sum.touched}곳 연락(${pct(sum.touched, sum.total)}%), ${goal} ${sum.goal}곳`);
  L.push(`  최근 반응 — ${BUCKETS.map(b => `${b} ${sum[b]}`).join(' · ')}`);
  if(goalWk.length){
    L.push(`· 이번 주 ${goal}`);
    goalWk.slice(0, 15).forEach(m => L.push(`  - ${memberName(m)}`));
    if(goalWk.length > 15) L.push(`  … 외 ${goalWk.length - 15}곳`);
  }
  /* 관심 상 메모 — 같은 곳은 마지막 것만 */
  const hot = new Map();
  wk.filter(a => a.note && BUCKET[a.reaction] === '관심 상')
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))
    .forEach(a => hot.set(a.member_id, a));
  if(hot.size){
    L.push('· 관심 상 주요 내용');
    [...hot.values()].slice(0, 12).forEach(a => { const m = memOf.get(a.member_id); L.push(`  - ${m ? memberName(m) : ''}: ${a.note}`); });
    if(hot.size > 12) L.push(`  … 외 ${hot.size - 12}곳`);
  }
  return L.join('\n');
}

/* ── 기업별 — 그 행사의 모든 차수 명단을 합쳐, 담당자마다 곳별 컨택(최근 먼저) ──
   담당 = 명단 줄의 담당 배정, 없으면 차수 담당. */
let coStaff = '';   // 기업별 — 담당자 하나만 보기(비면 전체)
let coCh = '';      // 기업별 — 채널(TM·DM·문자) 하나만 보기(비면 전체)
/* 기록 채널 — 정본 chKey(기록 칸 → 차수 채널 → TM, 메일 결과는 DM). 채널이 빈 기록은 차수 채널을 따라 TM 쪽에 든다(12-14 점검 5) — TM + DM + 문자 = 전체 */
const coOwner = (m) => ownerOf(m);   // 담당 정본 — 비교 요약과 같은 이름
function companyRows(r, d){
  return statusRounds(CONTACT_ROUNDS, r.event_id).flatMap(x => membersOf(x.id))
    .map(m => ({ m, rn: roundById(m.round_id)?.name || '', owner: coOwner(m), atts: attemptsOf(m.id).filter(a => dayOf(a) <= d && (!coCh || chKey(a) === coCh)) }))
    .sort((a, b) => String(b.atts[0]?.at || '').localeCompare(String(a.atts[0]?.at || '')) || memberName(a.m).localeCompare(memberName(b.m)));
}
function companyGroups(r, d){
  const g = new Map();
  companyRows(r, d).forEach(x => { if(!g.has(x.owner)) g.set(x.owner, []); g.get(x.owner).push(x); });
  return [...g.entries()].sort((a, b) => (a[0] === '(담당 없음)') - (b[0] === '(담당 없음)') || a[0].localeCompare(b[0]));
}
const attLine = (a) => `${dayOf(a)} ${chKey(a)} ${REACTIONS[a.reaction]?.label || ''} (${callerOf(a)})${a.note ? ` — ${a.note}` : ''}`;
function companyText(r, d){
  const L = [`[${evLabel(r.event_id)}] 전체 차수${coCh ? ` ${coCh}` : ''} — ${fmtDay(d)} 기준 담당자별 기업 컨택`];
  companyGroups(r, d).filter(([k]) => !coStaff || k === coStaff).forEach(([k, xs]) => {
    const t = xs.filter(x => x.atts.length);
    L.push('', `▶ ${k} — ${t.length}/${xs.length}곳 연락`);
    t.forEach(({ m, rn, atts }) => {
      L.push(`■ ${memberName(m)} [${rn}] — ${atts.length}건`);
      atts.forEach(a => L.push(`  - ${attLine(a)}`));
    });
  });
  return L.join('\n');
}
function companyTableHtml(r, d, forCopy = false){
  const groups = companyGroups(r, d).filter(([k]) => !coStaff || k === coStaff);
  const c = forCopy ? 'border:1px solid #ccc;padding:4px 8px;font-size:12px;vertical-align:top' : 'font-size:12px;padding:6px 8px;border-bottom:1px solid var(--i7);vertical-align:top';
  const h = forCopy ? c + ';background:#f2f2f2;font-weight:700' : 'font-size:11px;padding:6px 8px;border-bottom:1px solid var(--i6);background:var(--i8);white-space:nowrap;text-align:left';
  const g = forCopy ? c + ';background:#e8eefc;font-weight:700' : 'font-size:12.5px;padding:8px;background:var(--ad);font-weight:700;border-bottom:1px solid var(--i6)';
  if(!groups.length) return '<div style="padding:14px 12px;font-size:11.5px">명단이 없어요</div>';
  return `<table style="width:100%;border-collapse:collapse"><thead><tr>
    <th style="${h}">기업</th><th style="${h}">차수</th><th style="${h};text-align:right">누계 건</th><th style="${h}">마지막 연락</th><th style="${h}">마지막 반응</th><th style="${h}">컨택 내용(최근 먼저)</th></tr></thead><tbody>
    ${groups.map(([k, xs]) => {
      const shown = xs.filter(x => x.atts.length);   // 기록 있는 곳만
      const t = xs.filter(x => x.atts.length).length;
      return `<tr><td colspan="6" style="${g}">${escapeHtml(k)} <span style="font-weight:400;color:#666">— ${t}/${xs.length}곳 연락 · ${xs.reduce((s, x) => s + x.atts.length, 0)}건</span></td></tr>
      ${shown.map(({ m, rn, atts }) => { const a0 = atts[0]; return `<tr>
      <td style="${c};font-weight:600">${escapeHtml(memberName(m))}</td>
      <td style="${c}">${escapeHtml(rn)}</td>
      <td style="${c};text-align:right">${atts.length || ''}</td>
      <td style="${c};white-space:nowrap">${a0 ? escapeHtml(dayOf(a0)) : ''}</td>
      <td style="${c};white-space:nowrap">${a0 ? escapeHtml(REACTIONS[a0.reaction]?.label || '') : '<span style="color:#999">연락 전</span>'}</td>
      <td style="${c};white-space:normal;line-height:1.6">${atts.map(a => escapeHtml(attLine(a))).join('<br>')}</td></tr>`; }).join('')}`; }).join('')}
    </tbody></table>`;
}
export function setCoStaff(v){ coStaff = v || ''; renderReport(); }
export function setCoCh(v){ coCh = v || ''; renderReport(); }
/* 기업별을 엑셀로 — 보고 있는 범위(담당자·채널·기준일) 그대로, 기록 있는 곳만. 컨택 내용은 한 칸에 줄바꿈 */
export function exportCompanyXlsx(){
  const r = roundById(currentRoundId());
  if(!r || !window.XLSX){ alert('엑셀 도구를 불러오지 못했어요. 새로고침 후 다시 해 주세요.'); return; }
  const d = repDate || td();
  /* 기업 옆 기업DB 대표 전화·대표 메일(12-09) */
  const rows = [['담당', '기업', '대표 전화', '대표 메일', '차수', '누계 건', '마지막 연락', '마지막 반응', '컨택 내용(최근 먼저)']];
  companyGroups(r, d).filter(([k]) => !coStaff || k === coStaff).forEach(([k, xs]) =>
    xs.filter(x => x.atts.length).forEach(({ m, rn, atts }) => rows.push([k, memberName(m), repOf(m.org_id).phone, repOf(m.org_id).email, rn, atts.length, dayOf(atts[0]),
      REACTIONS[atts[0].reaction]?.label || '', atts.map(attLine).join('\n')])));
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 10 }, { wch: 28 }, { wch: 14 }, { wch: 24 }, { wch: 18 }, { wch: 8 }, { wch: 12 }, { wch: 10 }, { wch: 90 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '기업별 컨택');
  const name = [evLabel(r.event_id), '기업별컨택', coStaff, coCh, d].filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '');
  XLSX.writeFile(wb, `${name}.xlsx`);
  trackAction('export', '컨택 기업별 엑셀', r.name, `${escapeHtml(evLabel(r.event_id))} 기업별 컨택 ${rows.length - 1}곳을 엑셀로 받았어요`);
}

let repKind = 'daily';   // 보고 — daily | weekly | company(기업별 컨택 내용)
let weekEv = null;       // 주간보고 범위 — null이면 지금 차수의 행사, 'all'이면 전체
const weekScope = (r) => weekEv || r.event_id;
const reportText = (r, d, rep) => repKind === 'weekly' ? weeklyText(r, d, weekScope(r)) : repKind === 'company' ? companyText(r, d) : dailyText(r, d, rep);
const reportName = () => repKind === 'weekly' ? '주간보고' : repKind === 'company' ? '기업별 컨택' : '일일보고';

/* ══════════════════════════════════════════
   화면
══════════════════════════════════════════ */
export function renderReport(){ withGoalIndex(renderReportIn); }   // 화면 한 번 = 묶음 한 번(차수 표·주간 표까지)
function renderReportIn(){
  const el = document.getElementById('v-report');
  if(!el) return;
  const r = roundById(currentRoundId());
  if(!r){
    el.innerHTML = `<div class="empty" style="height:auto;padding:60px 20px"><p style="font-size:12px">왼쪽에서 차수를 고르거나 새로 만드세요</p>
      <button class="btn bp bs" onclick="openRoundEditor()">차수 만들기</button></div>`;
    return;
  }
  /* 현황 제외 차수는 보고에 들지 않는다(round-status.js) — 숫자를 0으로 보여 «기록이 사라졌다»로 읽히지 않게 안내만 */
  if(isStatusExcluded(r)){
    el.innerHTML = `<div class="empty" style="height:auto;padding:60px 20px"><p style="font-size:12px">«${escapeHtml(r.name)}»은 현황·보고에서 빼 둔 차수예요</p>
      <p style="font-size:11px">기록은 그대로 있어요 — 차수 편집의 메모에서 «[현황 제외]»를 지우면 다시 세요. 다른 차수는 왼쪽에서 고르세요</p></div>`;
    return;
  }
  const d = repDate || td();
  const rep = roundReport(r, d);
  const { sum, bySrc, byStaff, byOwner, trend } = rep;
  const goal = r.goal || '목표';
  const evRounds = statusRounds(CONTACT_ROUNDS, r.event_id)
    .sort((a, b) => String(a.date_from || a.created_at || '').localeCompare(String(b.date_from || b.created_at || '')));
  const evRids = new Set(evRounds.map(x => x.id));   // 기업별 채널 고르기 — 보고에 드는 차수의 기록만
  /* 주간·기업별 — 이 보고 범위에서 빠진 차수를 위에 한 줄로(숫자는 그대로, 무엇이 빠졌는지만). 여백은 sec-bar·--gap-sec(px 직접 안 씀) */
  const exScope = repKind === 'weekly' ? (weekScope(r) === 'all' ? '' : weekScope(r)) : repKind === 'company' ? r.event_id : null;
  const exList = exScope === null ? [] : excludedRounds(CONTACT_ROUNDS, exScope);
  const exLine = exList.length ? `<div class="sec-bar rep-excluded" style="font-size:11.5px;color:var(--i3);margin-bottom:var(--gap-sec)"><span>현황 제외 차수 ${exList.length}개: ${exList.map(x => escapeHtml((exScope ? '' : `${evLabel(x.event_id)} · `) + (x.name || '(이름 없음)'))).join(', ')}</span><span style="color:var(--i4)">— 메모에 «[현황 제외]»가 있어 이 보고에 들지 않아요</span></div>` : '';
  const th = 'font-size:11px;text-align:right;padding:6px 8px;border-bottom:1px solid var(--i6);background:var(--i8);white-space:nowrap';
  const thl = th.replace('text-align:right', 'text-align:left');
  const tdc = 'font-size:12px;text-align:right;padding:6px 8px;border-bottom:1px solid var(--i7);white-space:nowrap';
  const tdl = tdc.replace('text-align:right', 'text-align:left') + ';white-space:normal';
  const box = (title, body, extra = '') => `<div style="background:var(--W);border:1px solid var(--i6);border-radius:var(--r);margin-bottom:12px;overflow:hidden">
    <div style="display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--i7)"><div style="font-size:12.5px;font-weight:700">${title}</div>${extra}</div>
    <div style="overflow:auto">${body}</div></div>`;
  const statCols = (s) => `<td style="${tdc}">${s.total}</td><td style="${tdc}">${s.touched}</td><td style="${tdc};color:var(--a);font-weight:600">${pct(s.touched, s.total)}%</td>
    ${BUCKETS.map(b => `<td style="${tdc}">${s[b] || ''}</td>`).join('')}<td style="${tdc};color:var(--g);font-weight:600">${s.goal || ''}</td>`;
  const statHead = `<th style="${th}">전체</th><th style="${th}">연락한 곳</th><th style="${th}">진행률</th>${BUCKETS.map(b => `<th style="${th}">${b}</th>`).join('')}<th style="${th}">${escapeHtml(goal)}</th>`;
  const maxN = Math.max(1, ...trend.map(t => t.n));

  el.innerHTML = `<div class="sec-rows">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <div style="font-size:15px;font-weight:700">${escapeHtml(r.name)}</div>
      <span class="pill p-gray">${escapeHtml(evLabel(r.event_id))}</span>
      <span style="margin-left:auto;font-size:11.5px;color:var(--i3);display:flex;align-items:center;gap:5px">기준일
        <input type="date" value="${escapeHtml(d)}" max="${escapeHtml(td())}" onchange="setReportDate(this.value)" style="font-size:11.5px;border:1px solid var(--i6);border-radius:5px;padding:3px 5px">
        ${repDate && repDate !== td() ? `<a href="javascript:void(0)" onclick="setReportDate('')" style="color:var(--a)">오늘로</a>` : ''}</span>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-bottom:12px">
      ${[[`${fmtDay(d)} 진행`, `${sum.day}건`, `${sum.dayOrgs}곳`],
         ['이번 주', `${sum.week}건`, `${fmtDay(rep.mon)}부터`],
         ['연락한 곳', `${sum.touched}/${sum.total}`, `진행률 ${pct(sum.touched, sum.total)}%`],
         [`${goal} 달성`, `${sum.goal}곳`, `명단의 ${pct(sum.goal, sum.total)}%${sum.goalNoDay ? ` · 확정일 빈칸 ${sum.goalNoDay}곳(이번 주 수에는 안 듦)` : ''}`]].map(([l, v, s]) => `
        <div style="background:var(--W);border:1px solid var(--i6);border-radius:var(--r);padding:9px 12px">
          <div style="font-size:10.5px;color:var(--i4)">${l}</div><div style="font-size:18px;font-weight:700">${v}</div>
          <div style="font-size:10.5px;color:var(--i4)">${s}</div></div>`).join('')}
    </div>

    ${exLine}
    ${box(`<span style="display:inline-flex;gap:4px">${[['daily', '일일보고'], ['weekly', '주간보고'], ['company', '기업별']].map(([k, l]) =>
        `<button class="btn bs${repKind === k ? ' bp' : ''}" onclick="setReportKind('${k}')">${l}</button>`).join('')}</span>
      ${repKind === 'weekly' ? `<select onchange="setWeekEvent(this.value)" style="font-size:11.5px;border:1px solid var(--i6);border-radius:5px;padding:3px 5px">
        <option value="all"${weekScope(r) === 'all' ? ' selected' : ''}>전체 행사</option>
        ${[...new Set(statusRounds(CONTACT_ROUNDS).filter(x => membersOf(x.id).length || x.id === r.id).map(x => x.event_id))].map(ev =>
          `<option value="${escAttr(ev)}"${weekScope(r) === ev ? ' selected' : ''}>${escapeHtml(evLabel(ev))}</option>`).join('')}
      </select>` : repKind === 'company' ? `<select onchange="setCoStaff(this.value)" style="font-size:11.5px;border:1px solid var(--i6);border-radius:5px;padding:3px 5px">
        <option value="">담당자 전체</option>${companyGroups(r, d).map(([k]) => `<option value="${escAttr(k)}"${coStaff === k ? ' selected' : ''}>${escapeHtml(k)}</option>`).join('')}
      </select><select onchange="setCoCh(this.value)" style="font-size:11.5px;border:1px solid var(--i6);border-radius:5px;padding:3px 5px">
        <option value="">TM·DM 전체</option>${CHANNEL_KEYS.filter(x => CONTACT_ATTEMPTS.some(a => evRids.has(a.round_id) && chKey(a) === x)).map(x => `<option value="${escAttr(x)}"${coCh === x ? ' selected' : ''}>${escapeHtml(x)}</option>`).join('')}
      </select><span style="font-size:10.5px;color:var(--i4)">${escapeHtml(evLabel(r.event_id))} 모든 차수 합침</span>` : ''}`,
      repKind === 'company' ? companyTableHtml(r, d)
      : repKind === 'weekly'
        ? `${weekTableHtml(d, weekScope(r))}<details style="padding:8px 12px;font-size:11.5px"><summary style="cursor:pointer;color:var(--i3)">문장으로 보기(특이사항·담당자별 포함)</summary>
            <pre id="rep-text" style="margin:6px 0 0;font-family:inherit;font-size:12px;line-height:1.7;white-space:pre-wrap">${escapeHtml(reportText(r, d, rep))}</pre></details>`
        : `<pre id="rep-text" style="margin:0;padding:10px 12px;font-family:inherit;font-size:12px;line-height:1.7;white-space:pre-wrap">${escapeHtml(reportText(r, d, rep))}</pre>`,
      `${repKind === 'company' ? '<button class="btn bs" style="margin-left:auto" onclick="exportCompanyXlsx()">엑셀로 받기</button>' : ''}<button id="rep-copy" class="btn bs bp" style="${repKind === 'company' ? '' : 'margin-left:auto'}" onclick="copyDailyReport()">${repKind === 'daily' ? '문장 복사' : '표 복사'}</button>`)}

    ${box('명단별', `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${thl}">명단</th>${statHead}
        <th style="${th}">${fmtDay(d)}</th><th style="${th}">이번 주</th></tr></thead><tbody>
      ${bySrc.map(([src, s]) => `<tr style="cursor:pointer" title="이 명단의 기업만 보기" onclick="openReportSource('${escAttr(src === '(명단 이름 없음)' ? '' : src)}')"><td style="${tdl};color:var(--a)">${escapeHtml(src)}</td>${statCols(s)}<td style="${tdc}">${s.day || ''}</td><td style="${tdc}">${s.week || ''}</td></tr>`).join('')}
      <tr style="font-weight:700;background:var(--i9)"><td style="${tdl}">합계</td>${statCols(sum)}<td style="${tdc}">${sum.day || ''}</td><td style="${tdc}">${sum.week || ''}</td></tr>
      </tbody></table>`, `<span style="font-size:10.5px;color:var(--i4)">반응은 곳마다 ${fmtDay(d)}까지의 마지막 반응</span>`)}

    ${byOwner.length > 1 || byOwner[0]?.[0] !== '(담당 없음)' ? box('담당 배정별', `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${thl}">담당</th>
        <th style="${th}">맡은 곳</th><th style="${th}">연락한 곳</th><th style="${th}">진행률</th><th style="${th}">메일 확보</th>${BUCKETS.map(b => `<th style="${th}">${b}</th>`).join('')}<th style="${th}">특별관 후보</th><th style="${th}">이번 주 건</th></tr></thead><tbody>
      ${byOwner.map(([k, s]) => `<tr><td style="${tdl}">${escapeHtml(k)}</td><td style="${tdc}">${s.total}</td><td style="${tdc}">${s.touched}</td>
        <td style="${tdc};color:var(--a);font-weight:600" title="대상 ${s.base}곳(끝냄·부정 뺌) 중 ${s.touched}곳">${pct(s.touched, s.base)}%</td><td style="${tdc}">${s.mail || ''}</td>
        ${BUCKETS.map(b => `<td style="${tdc}">${s[b] || ''}</td>`).join('')}<td style="${tdc}">${s.eco || ''}</td><td style="${tdc}">${s.week || ''}</td></tr>`).join('')}
      </tbody></table>`, '<span style="font-size:10.5px;color:var(--i4)">맡은 곳 기준 · 이번 차수 기록만 — 진행률 대상은 끝냄·부정 뺌, 메일 확보는 담당자 메일이 있는 곳</span>') : ''}

    ${box('담당자별', byStaff.length ? `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${thl}">담당</th>
        <th style="${th}">${fmtDay(d)}</th>${BUCKETS.map(b => `<th style="${th}">${b}</th>`).join('')}<th style="${th}">이번 주</th><th style="${th}">누계</th></tr></thead><tbody>
      ${byStaff.map(([k, s]) => `<tr><td style="${tdl}">${escapeHtml(k)}</td><td style="${tdc};font-weight:600">${s.day || ''}</td>
        ${BUCKETS.map(b => `<td style="${tdc}">${s[b] || ''}</td>`).join('')}<td style="${tdc}">${s.week || ''}</td><td style="${tdc}">${s.total}</td></tr>`).join('')}
      </tbody></table>` : '<div style="padding:14px 12px;font-size:11.5px;color:var(--i4)">아직 기록이 없어요</div>', '<span style="font-size:10.5px;color:var(--i4)">건 수 — 같은 곳에 두 번 걸면 두 건</span>')}

    ${box('최근 14일', `<div style="display:flex;align-items:flex-end;gap:4px;padding:12px 12px 6px;min-width:520px">
      ${trend.map(t => `<div style="flex:1;text-align:center" title="${escapeHtml(t.day)} · ${t.n}건 · ${t.orgs}곳 · 관심 상 ${t.pos}">
        <div style="font-size:10px;color:var(--i3);height:13px">${t.n || ''}</div>
        <div style="height:${Math.round(t.n / maxN * 70)}px;min-height:${t.n ? 2 : 0}px;background:${t.day === d ? 'var(--a)' : 'var(--i5)'};border-radius:3px 3px 0 0"></div>
        <div style="font-size:10px;color:${t.day === d ? 'var(--a)' : 'var(--i4)'};margin-top:3px;white-space:nowrap">${escapeHtml(t.day.slice(8))}</div></div>`).join('')}
      </div>`)}

    ${evRounds.length > 1 ? box('이 행사의 차수', `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${thl}">차수</th>
        <th style="${thl}">기간</th><th style="${th}">명단</th><th style="${th}">연락한 곳</th><th style="${th}">진행률</th>${BUCKETS.map(b => `<th style="${th}">${b}</th>`).join('')}<th style="${th}">목표 달성</th></tr></thead><tbody>
      ${evRounds.map(x => { const s = roundReport(x, d).sum; return `<tr style="${x.id === r.id ? 'background:var(--ad)' : ''};cursor:pointer" onclick="pickRound('${escAttr(x.id)}')">
        <td style="${tdl}">${escapeHtml(x.channel || 'TM')} · ${escapeHtml(x.name)}${x.goal ? ` <span style="color:var(--i4)">(${escapeHtml(x.goal)})</span>` : ''}</td>
        <td style="${tdl};white-space:nowrap;color:var(--i4)">${escapeHtml([x.date_from, x.date_to].filter(Boolean).join(' ~ '))}</td>
        <td style="${tdc}">${s.total}</td><td style="${tdc}">${s.touched}</td><td style="${tdc}">${pct(s.touched, s.total)}%</td>
        ${BUCKETS.map(b => `<td style="${tdc}">${s[b] || ''}</td>`).join('')}<td style="${tdc}">${s.goal || ''}</td></tr>`; }).join('')}
      </tbody></table>`) : ''}
  </div>`;
}

export function setReportDate(v){ repDate = v && v !== td() ? v : null; renderReport(); }
export function setReportKind(k){ repKind = ['weekly', 'company'].includes(k) ? k : 'daily'; renderReport(); }
/* 명단별 줄을 누르면 «오늘 할 컨택»으로 가서 그 명단의 기업만 거른다 */
export function openReportSource(src){
  window.switchCV?.('today');
  window.setContactSrc?.(src);
}
export function setWeekEvent(v){ weekEv = v || null; renderReport(); }

export async function copyDailyReport(){
  const r = roundById(currentRoundId());
  if(!r || isStatusExcluded(r)) return;   // 현황 제외 차수는 보고에 들지 않는다(화면도 안내만)
  const d = repDate || td();
  const text = reportText(r, d);
  try {
    if(repKind !== 'daily' && window.ClipboardItem){
      /* 표로 복사 — 메일·엑셀에 붙이면 표, 메신저엔 문장 */
      const html = repKind === 'company' ? companyTableHtml(r, d, true) : weekTableHtml(d, weekScope(r), true);
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    } else await navigator.clipboard.writeText(text);
  }
  catch(e){
    // 클립보드 권한이 없으면 글을 골라 두어 Ctrl+C로 가져가게 한다
    const pre = document.getElementById('rep-text');
    if(pre){ const rg = document.createRange(); rg.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg); }
    alert('자동 복사가 안 돼서 문장을 골라 두었어요. Ctrl+C로 복사하세요.');
    return;
  }
  const btn = document.getElementById('rep-copy');
  if(btn){ const t = btn.textContent; btn.textContent = '복사했어요'; setTimeout(() => { btn.textContent = t; }, 1500); }
  trackAction('export', `컨택 ${reportName()}`, r.name, `${escapeHtml(evLabel(r.event_id))} ${escapeHtml(r.name)} — ${escapeHtml(d)} ${reportName()} 문장을 복사했어요`);
}

Object.assign(window, { renderReport, setReportDate, setReportKind, setWeekEvent, setCoStaff, setCoCh, exportCompanyXlsx, openReportSource, copyDailyReport });
