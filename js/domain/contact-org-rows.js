/* ══════════════════════════════════════════════════════════════
   domain/contact-org-rows.js — 행사 전체 컨택 «전체 기업» 한 줄 (12-16 오너 «전체 컨택이 하나에» · «기록까지»)

   한 행사의 모든 차수를 기업(org_id)으로 묶는다. 화면에서만 묶고 명단 줄(round_members)은 합치지 않는다 —
   기록은 늘 명단 줄 하나에 남아 차수별 숫자·보고가 두 번 세지 않는다.

     상태    끝남(목표 달성·연락 안 함·모든 줄이 끝남) → 기다림(안 끝난 줄 하나라도 기다림)
             → 다시 걸 차례(이번 기록이 하나라도) → 처음 걸 차례
     관심도  모든 차수의 이번 기록 중 가장 최근 관심 반응
     부정    이번 기록(없으면 접어 둔 1차 기록)의 관심도가 부정, 또는 연락 안 함. 목표 달성이면 부정이 아니다
     정렬    연락처 없음은 맨 아래, 부정은 그 위. 나머지는 차수 명단과 같은 순서
   차수 하나의 상태·순서는 contact-tab.js memberState·renderToday가 정본 — 여기서는 그 결과(cell.st)를 받아 쓴다.
   «목표 달성(끝남)» 기준은 아래 lineGoal 하나 — 차수 화면·전체 기업·사이드바·현황표가 모두 contact-tab.js isGoal을 거쳐 이 기준을 쓴다.
   DOM·state를 읽지 않는다(node --test로 돈다).
══════════════════════════════════════════════════════════════ */
import { boothConfirmed } from './exh-done.js';
import { isBookOnly } from './exh-scope.js';

/* 전시표 줄이 «확정 전»인가 — 배정 확정(booth_confirmed 또는 확정일)이 없다. 협력사(프로그램북만)는 부스가 없어 확정을 따지지 않는다 */
export const exhPending = (x) => !!x && !isBookOnly(x) && !boothConfirmed(x);
/* 이 기업의 전시표 줄이 여럿이면 대표 하나 — 확정된 줄 › 확정 전 줄 › 협력사 줄 */
export const pickExh = (list) => list.find(x => !isBookOnly(x) && boothConfirmed(x)) || list.find(exhPending) || list[0] || null;
/* 명단 줄이 목표 달성인가 — exh = 목표가 «전시 참가기업 등록»인 차수에서 찾은 전시표 줄(취소·리스트에서 뺌은 부르는 쪽이 거른다).
   전시표에 있으면 확정됐을 때만 달성이다. 확정 전이면 «등록» 단추로 적힌 목표 달성일(goal_at)이 있어도 전화 차례에 남긴다(오너 12-16).
   전시표에 없으면 손으로 누른 목표 달성일을 따른다 */
export const lineGoal = (m, exh) => (exh ? !exhPending(exh) : !!m.goal_at);
/* 한국 날짜(YYYY-MM-DD) — 확정일은 화면이 td()(서울 날짜)로 적어 «2026-12-10» 꼴이다(운영 57건 모두, 12-16 확인).
   시각이 붙은 ISO(«…T15:30:00Z»·«+09:00»)가 들어오면 앞 10자는 UTC 날짜라 하루 어긋나므로 서울 시각으로 바꿔 날짜를 뗀다 */
const SEOUL = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
export function kstDay(v){
  const s = String(v ?? '').trim();
  if(/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(s)){ const t = new Date(s); if(!isNaN(t)) return SEOUL.format(t); }
  return s.slice(0, 10);
}
/* 달성일(YYYY-MM-DD) — 전시표에 있으면 배정 확정일, 없으면 손으로 누른 날. 달성이 아니면 ''.
   확정은 했는데 확정일이 비었으면 ''로 둔다 — 등록일(goal_at)을 확정일처럼 보이지 않는다. 확정을 따지지 않는 협력사만 goal_at으로 메운다 */
export const lineGoalDay = (m, exh) => {
  if(!lineGoal(m, exh)) return '';
  const at = exh ? exh.booth_confirmed_at || (isBookOnly(exh) ? m.goal_at : '') : m.goal_at;
  return kstDay(at);
};
/* 기준일(d) 저녁까지 달성했나 — 달성일을 모르면(확정일 빈칸) 누계에는 센다. 주간처럼 기간으로 셀 때는 달성일이 있는 것만 센다 */
export const goalBy = (g, d) => g.goal && (!g.day || g.day <= d);

/* 기록을 최근 것부터 — 차수가 달라도 한 줄기로. 같은 시각이면 넘긴 순서(newestFirst가 정한 줄 안 순서)를 지킨다 */
export const mergeAttempts = (lists) => lists.flat().sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));

/* 기록이 어느 기업 것인가 — 명단 줄이 있으면 그 줄의 기업(기업 합치기 뒤에도 맞게), 없으면 기록에 적힌 기업.
   «연락 기록 › 기업별»도 이 기준으로 묶는다(전에는 명단 줄마다 묶어 두 차수에 든 기업이 두 줄이었다) */
export const attemptOrgKey = (a, mById) => String(mById.get(a.member_id)?.org_id ?? a.org_id ?? '');

/* 기업 상태 — cells = [{ st, goal, dnc, cur }] */
export function orgState(cells){
  if(cells.some(c => c.goal || c.dnc) || cells.every(c => c.st === 'done')) return 'done';
  if(cells.some(c => c.st === 'wait')) return 'wait';   // 한 차수에서 «금요일에 다시»라고 한 곳에 다른 차수에서 오늘 걸지 않게
  return cells.some(c => c.cur.length) ? 'again' : 'todo';
}

/* 명단 줄들을 기업 한 줄로.
   cells = [{ m, r, cur, prev, st, goal, dnc, owner, mine, until }] — cur·prev는 최근 것부터, until은 기다림이 풀리는 때(정렬되는 글자)
   o = { interestOf(기록) → 반응 키, nameOf(org_id), noTelOf(org_id, cells) → 걸 번호가 없나 } */
export function buildOrgRows(cells, o){
  const by = new Map();
  cells.forEach(c => { const k = String(c.m.org_id); if(!by.has(k)) by.set(k, []); by.get(k).push(c); });
  return [...by.entries()].map(([org, list]) => {
    const cur = mergeAttempts(list.map(c => c.cur)), prev = mergeAttempts(list.map(c => c.prev));
    const goal = list.some(c => c.goal), dnc = list.some(c => c.dnc), st = orgState(list);
    const waits = list.filter(c => c.st === 'wait').map(c => c.until || '').sort();
    return { org, cells: list, cur, prev, last: cur[0] || null, goal, dnc, st,
      name: o.nameOf(org, list), int: o.interestOf(cur),
      neg: !goal && (dnc || o.interestOf(cur.length ? cur : prev) === 'negative'),
      noTel: !!o.noTelOf(org, list),
      owners: [...new Set(list.map(c => c.owner))], mine: list.some(c => c.mine),
      until: st === 'wait' ? waits[waits.length - 1] || '' : '' };   // 기다림이 모두 풀리는 때
  });
}

/* 결과를 남길 명단 줄 — 사람이 칩으로 고른 줄 › 내 담당이고 안 끝난 줄 › 최근에 연락한 안 끝난 줄 › 안 끝난 첫 줄.
   모두 끝났으면 최근에 연락한 줄(읽기만). 내 담당 줄이 여럿이면 그중 최근에 연락한 줄 */
export function pickLine(cells, picked = ''){
  const hit = picked && cells.find(c => c.m.id === picked);
  if(hit) return hit;
  const recent = (list) => list.slice().sort((a, b) => String(b.cur[0]?.at || '').localeCompare(String(a.cur[0]?.at || '')))[0];
  const open = cells.filter(c => c.st !== 'done');
  const mine = open.filter(c => c.mine);
  return recent(mine.length ? mine : open.length ? open : cells);
}

/* 큰 묶음 — 0 나머지, 1 부정, 2 연락처 없음(부정이어도 번호가 없으면 여기) */
export const orgGroup = (x) => (x.noTel ? 2 : x.neg ? 1 : 0);
const ORDER = { again: 0, todo: 1, wait: 2, done: 3 };
const needsFix = (x) => (x.st === 'again' && ['wrongnum', 'bounce'].includes(x.last?.reaction) ? 1 : 0);
/* 차수 명단과 같은 순서 — 번호 오류·반송은 뒤로, 다시 → 처음 → 기다림 → 끝남, 팀원이 거는 중이면 그 묶음 뒤로,
   다시 걸 곳은 오래 전에 건 곳부터, 기다림은 빨리 풀리는 곳부터 */
export const compareOrgRows = (a, b) => orgGroup(a) - orgGroup(b) || needsFix(a) - needsFix(b) || ORDER[a.st] - ORDER[b.st]
  || (a.calling ? 1 : 0) - (b.calling ? 1 : 0)
  || (a.st === 'again' ? String(a.last?.at || '').localeCompare(String(b.last?.at || '')) : 0)
  || (a.st === 'wait' ? a.until.localeCompare(b.until) : 0)
  || a.name.localeCompare(b.name);

/* 거르기 — f = { st, round, owner, int }. 빈 값은 «전체» */
export const emptyOrgFilter = () => ({ st: 'all', round: '', owner: '', int: '' });
const ST_HIT = {
  all: () => true, now: (x) => x.st === 'todo' || x.st === 'again', goal: (x) => x.goal,
  todo: (x) => x.st === 'todo', again: (x) => x.st === 'again', wait: (x) => x.st === 'wait', done: (x) => x.st === 'done',
};
const INT_HIT = {
  none: (x) => !x.int, noanswer: (x) => x.last?.reaction === 'noanswer', deal: (x) => !!x.deal, dnc: (x) => x.dnc,
};
export const orgHit = (x, f) => ST_HIT[f.st](x)
  && (!f.round || x.cells.some(c => c.r.id === f.round))
  && (!f.owner || (f.owner === '__me' ? x.mine : x.owners.includes(f.owner)))
  && (!f.int || (INT_HIT[f.int] ? INT_HIT[f.int](x) : x.int === f.int));

/* 카드를 펼친 동안은 자리를 붙잡는다 — 결과를 남기는 순간 줄이 «기다림»·«부정» 묶음으로 내려가 보던 자리를 잃지 않게.
   frozen = Map(org → { i 자리, g 묶음 }) (없으면 새로 세운다). 다음에 쓸 frozen을 함께 돌려준다 */
export function orderRows(rows, frozen = null){
  const list = rows.slice().sort(compareOrgRows);
  if(frozen) list.sort((a, b) => (frozen.get(a.org)?.i ?? Infinity) - (frozen.get(b.org)?.i ?? Infinity) || 0);
  const keep = new Map(list.map((x, i) => [x.org, { i, g: frozen?.get(x.org)?.g ?? orgGroup(x) }]));
  return { list, keep };
}
