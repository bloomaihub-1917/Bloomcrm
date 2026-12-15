/* ══════════════════════════════════════════════════════════════
   domain/tm-period.js — 현황표 엑셀의 «주차별 요약»·«일자별 요약» 줄 만들기 (12-15 오너 «진행한 일자별, 주차별로 구분»)
   - 기준은 통화일시(contact_attempts.at)의 날짜. 주는 월요일에 시작해 일요일에 끝난다 — 화면 «주간누적»과 같다.
   - 주차 이름은 그 주 목요일이 든 달의 몇째 주인가(달을 걸친 주도 이름이 하나) — «2026-12 3주차» = 12/14~12/20.
   - 건수는 새로 세지 않는다. 날짜로 묶은 기록을 정본 callerCounts(contact-stats.js)에 넘긴다 —
     담당자 = 건 사람, TM = 전화 기록만. 화면 «주간·오늘 TM(건 사람)»과 같은 숫자가 나온다.
   DOM·state를 읽지 않는다(node --test로 돈다).
══════════════════════════════════════════════════════════════ */
import { callerCounts } from './contact-stats.js';

export const NO_DATE = '(날짜 없음)';
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const md = (d) => d.slice(5).replace('-', '/');

/* 통화일 — «YYYY-MM-DD HH:mm»의 앞 10자. 없는 날짜·다른 꼴이면 빈 글자 */
export function dayOf(a){
  const d = String(a?.at || '').slice(0, 10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  const ms = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(ms) && iso(ms) === d ? d : '';
}
/* 날짜 → 그 주 { mon, sun, label, range }. 시간대에 밀리지 않게 UTC로만 셈한다 */
export function weekOf(day){
  if(!day) return { mon: '', sun: '', label: NO_DATE, range: '' };
  const t = Date.parse(`${day}T00:00:00Z`);
  const m = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  const thu = iso(m + 3 * DAY), mon = iso(m), sun = iso(m + 6 * DAY);
  return { mon, sun, label: `${thu.slice(0, 7)} ${Math.ceil(+thu.slice(8) / 7)}주차`, range: `${md(mon)}~${md(sun)}` };
}
export const weekdayOf = (day) => day ? '일월화수목금토'[new Date(`${day}T00:00:00Z`).getUTCDay()] : '';

/* 기간마다 건 사람별 건수 — atts = [{ a, ch }], unit = 'week' | 'day', opts = callerCounts의 { caller, bucketOf, buckets }.
   돌려주는 것: [{ day(그 기간 첫날), week, people: [[건 사람, 건수]], sum }] 오래된 기간부터, 날짜 없는 기록은 맨 뒤.
   건수 = { tm, dm, [칸]: n }. TM·DM이 모두 0인 사람(문자만 보낸 사람)은 뺀다 */
export function periodCounts(atts, unit, opts){
  const by = new Map();
  atts.forEach(x => {
    const d = dayOf(x.a), k = unit === 'week' ? weekOf(d).mon : d;
    if(!by.has(k)) by.set(k, []);
    by.get(k).push(x);
  });
  return [...by.entries()].sort((a, b) => (a[0] === '') - (b[0] === '') || a[0].localeCompare(b[0])).map(([day, xs]) => {
    const people = [...callerCounts(xs, opts).entries()].filter(([, s]) => s.tm || s.dm).sort((a, b) => a[0].localeCompare(b[0], 'ko'));
    return { day, week: weekOf(day), people, sum: sumCounts(people.map(p => p[1]), opts.buckets) };
  }).filter(p => p.people.length);
}
export const sumCounts = (list, buckets = []) =>
  Object.fromEntries(['tm', 'dm', ...buckets].map(k => [k, list.reduce((n, s) => n + (s[k] || 0), 0)]));

/* ── 받을 기간 고르기 (12-15 오너 «주차·일자를 골라서 받을 수 있게») ──
   값: '' 전체 기간 · 'w:<그 주 월요일>' 한 주 · 'd:<YYYY-MM-DD>' 하루. 현황표 엑셀 두 받기 단추가 같은 값을 쓴다 */
export function inPeriod(day, sel = ''){
  const [k, v] = String(sel || '').split(':');
  if(!v) return true;
  return k === 'w' ? weekOf(day).mon === v : day === v;
}
export function periodLabel(sel = ''){
  const [k, v] = String(sel || '').split(':');
  if(!v) return '전체 기간';
  return k === 'w' ? `${weekOf(v).label} (${weekOf(v).range})` : `${v} (${weekdayOf(v)})`;
}
/* 기록에 있는 주·날짜만, 최근 것부터 — [{ value, label }] */
export function periodChoices(atts){
  const days = [...new Set(atts.map(x => dayOf(x.a || x)).filter(Boolean))].sort().reverse();
  const weeks = [...new Set(days.map(d => weekOf(d).mon))];
  return { weeks: weeks.map(m => ({ value: `w:${m}`, label: periodLabel(`w:${m}`) })), days: days.map(d => ({ value: `d:${d}`, label: periodLabel(`d:${d}`) })) };
}
