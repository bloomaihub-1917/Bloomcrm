/* ══════════════════════════════════════════════════════════════
   features/conference/conf-session-match.js — 엑셀 올리기의 «이 줄은 어느 세션인가»

   미리보기(확인 창)·저장·배정이 모두 이 파일 하나로 세션을 찾는다. 전에는 세 곳이
   같은 규칙을 따로 적어 확인 창은 «새로 3»인데 실제로는 1개가 생겼다.

   규칙
   - 일반 세션: «세션명|일자|시작»이 모두 같을 때만 같은 세션이다. 세션명은 국문·영문 둘 다 본다.
     Water Korea 2027처럼 세션마다 «개회사»«환영사»가 따로 있는 행사에서, 이름으로만 찾았더니
     둘째 «개회사» 줄이 첫째 세션의 일자·시간·장소를 덮어써 세션이 하나만 남았다(2026-12-22).
   - 일자·시작을 비운 줄은 이름으로 찾는다. 같은 이름 세션이 둘 이상이면 고르지 않는다(«모름»).
     한쪽만 적었으면 적은 칸만 맞춰 본다.
   - 같은 이름의 기존 세션이 하나뿐이고 그 세션의 일자·시작이 비어 있으면, 파일 값과 맞는 것으로 보고
     빈 칸을 파일 값으로 채운다(«채움»). 채워져 있는데 다르면 새 세션 + 시간 변경 경고 그대로.
     한 번 채운 세션은 채운 값으로 본다 — 뒷줄이 같은 세션을 또 채워 덮지 않게.
   - 식사·휴식(종류가 있는 줄)은 그대로 «종류|일자|시작»으로 찾는다.
   - 배정 시트는 세션명으로 찾는다. «세션 일자»«세션 시작»을 적었으면 그 세션과 맞아야 한다 —
     어긋나면 같은 이름 세션이 하나뿐이어도 건너뛴다(reason 'nomatch'). 비우면 이름으로만 찾고,
     같은 이름이 여럿이면 못 고른다(reason 'ambiguous').

   화면·저장소를 모른다 — 값만 받고 값만 돌려준다(노드 테스트: scripts/test-conf-session-match.mjs).
═══════════════════════════════════════════════════════════════ */

export const sessKey = (t) => String(t || '').trim().toLowerCase();

/* 엑셀이 시각을 0.4687500…으로 바꿔 놓는 일이 잦다. 되돌려 준다 —
   여기서 안 받아 주면 «시간이 다 비어서 들어왔다»가 된다. */
export function normTime(v){
  const s = String(v || '').trim();
  if(!s) return '';
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  if(m) return `${m[1].padStart(2, '0')}:${m[2]}`;
  const n = Number(s);
  if(Number.isFinite(n) && n > 0 && n < 1){
    const mins = Math.round(n * 24 * 60);
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }
  return s;
}
export function normDate(v){
  const s = String(v || '').trim();
  if(!s) return '';
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(s);
  if(m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  /* 엑셀이 날짜 칸을 «11/19/26»(월/일/연 두 자리)로 내보내는 일이 있다.
     그대로 두면 화면이 날짜로 못 읽어 요일이 비고 정렬도 어긋난다 */
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if(us){
    const y = us[3].length === 2 ? `20${us[3]}` : us[3];
    return `${y}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  /* 엑셀 일련번호(1900 기준) */
  const n = Number(s);
  if(Number.isFinite(n) && n > 20000 && n < 80000){
    const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return s;
}

const namesOf = (x) => [...new Set([sessKey(x.title_ko), sessKey(x.title_en)].filter(Boolean))];
const breakKey = (x) => `${x.kind}|${normDate(x.date)}|${normTime(x.start_at)}`;

const whenOf = (s) => [normDate(s.date), normTime(s.start_at)].filter(Boolean).join(' ') || '일자·시작 없음';
const titleOf = (r) => `«${r.title_ko || r.title_en}»`;

/* 세션 찾기 색인. 기존 세션을 담고, 올리는 동안 새로 만들 세션(자리표)도 더한다 */
export function sessionIndex(list = []){
  const byName = new Map();   // 이름 → [세션] (국문·영문 둘 다 열쇠)
  const breaks = new Map();   // 종류|일자|시작 → 세션 (전과 같이 마지막 것)
  const add = (x) => {
    if(x.kind){ breaks.set(breakKey(x), x); return; }
    namesOf(x).forEach(n => {
      const a = byName.get(n) || [];
      if(!a.includes(x)) a.push(x);
      byName.set(n, a);
    });
  };
  const sameName = (names) => [...new Set(names.flatMap(n => byName.get(n) || []))];
  /* 이 계획에서 빈 일자·시작을 채우기로 한 기존 세션 → 채운 뒤의 값 */
  const filled = new Map();
  const dateOf = (s) => filled.get(s)?.date ?? normDate(s.date);
  const startOf = (s) => filled.get(s)?.start ?? normTime(s.start_at);
  /* 적은 칸만 맞춰 본다 — 비운 칸은 무엇이든 맞는다 */
  const fits = (s, date, start) => (!date || dateOf(s) === date) && (!start || startOf(s) === start);
  /* 세션 쪽 칸이 비어 있어도 맞는 것으로 — 같은 이름이 하나뿐인 기존 세션에만 쓴다 */
  const fitsBlank = (s, date, start) => (!date || !dateOf(s) || dateOf(s) === date) && (!start || !startOf(s) || startOf(s) === start);
  /* 이름·일자·시작으로 세션 고르기 → { hit, sameName, ambiguous, fill } (fill: 채울 칸 ['date','start_at']) */
  const pick = (names, date, start) => {
    const same = sameName(names);
    const fit = same.filter(s => fits(s, date, start));
    if(!fit.length && same.length === 1 && !same[0]._new && !filled.has(same[0]) && fitsBlank(same[0], date, start)){
      const s = same[0];
      const fill = [date && !dateOf(s) && 'date', start && !startOf(s) && 'start_at'].filter(Boolean);
      return { hit: s, sameName: same, ambiguous: false, fill };
    }
    return { hit: fit.length === 1 ? fit[0] : null, sameName: same, ambiguous: fit.length > 1, fill: [] };
  };
  list.forEach(add);
  return {
    add,
    /* 빈 일자·시작을 채우기로 한 세션 — 이후 찾기는 채운 값으로 본다 */
    dateOf, startOf,
    claimFill(s, date, start){ filled.set(s, { date: dateOf(s) || date, start: startOf(s) || start }); },
    /* 세션 시트 한 줄 → 'update'(그 세션을 고침, fill이 있으면 빈 칸 채움) / 'new' / 'ambiguous'(어느 세션인지 모름, 건너뜀) */
    findRow(r){
      if(r.kind){
        const hit = breaks.get(breakKey(r));
        return { action: hit ? 'update' : 'new', target: hit || null, sameName: [] };
      }
      const names = namesOf(r);
      if(!names.length) return { action: 'new', target: null, sameName: [] };
      const { hit, sameName: same, ambiguous, fill } = pick(names, normDate(r.date), normTime(r.start_at));
      if(hit) return { action: 'update', target: hit, sameName: same, fill };
      if(ambiguous) return { action: 'ambiguous', target: null, sameName: same };
      return { action: 'new', target: null, sameName: same };
    },
    /* 배정 시트 한 줄 → 세션. reason: 'none'(그 이름 없음) / 'nomatch'(적은 일자·시작과 맞는 세션 없음)
       / 'ambiguous'(같은 이름이 여럿인데 못 고름). 일자·시작을 적었으면 하나뿐이어도 맞춰 본다 */
    findForAssign(name, date, start){
      const names = [sessKey(name)].filter(Boolean);
      const same = sameName(names);
      if(!same.length) return { hit: null, reason: 'none' };
      const d = normDate(date), st = normTime(start);
      if(!d && !st) return same.length === 1 ? { hit: same[0], reason: '' } : { hit: null, reason: 'ambiguous' };
      const fit = same.filter(s => fits(s, d, st));
      if(fit.length === 1) return { hit: fit[0], reason: '' };
      if(fit.length > 1) return { hit: null, reason: 'ambiguous' };
      return { hit: null, reason: 'nomatch' };
    },
  };
}

/* 세션 시트 전체의 계획 — 저장하기 전에 확인 창이 이걸 세고, 저장은 이걸 그대로 따른다.
   새로 만들 줄은 자리표(target)를 색인에 넣어, 파일 안의 같은 줄이 그 자리표를 찾게 한다.
   자리표는 저장할 때 id를 받아 그 객체 그대로 목록에 들어간다(배정도 같은 객체를 가리킨다).
   돌려주는 것: { index, plan: [{ row, action, target, isNew, sameName, fill }], timeChanged: [...] }
   fill: 기존 세션의 빈 일자·시작을 이 줄 값으로 채울 칸(['date','start_at']) — 없으면 [] */
export function planSessions(existing, rows){
  const index = sessionIndex(existing);
  const before = new Set(existing);
  const plan = rows.map(row => {
    const f = index.findRow(row);
    if(f.action === 'new'){
      const target = { title_ko: row.title_ko || '', title_en: row.title_en || '', date: normDate(row.date),
        start_at: normTime(row.start_at), kind: row.kind || '', _new: true };
      index.add(target);
      return { row, action: 'new', target, isNew: true, sameName: f.sameName, fill: [] };
    }
    const fill = f.fill || [];
    const p = { row, action: f.action, target: f.target, isNew: !!f.target?._new, sameName: f.sameName, fill };
    if(fill.length){
      /* 확인 창에 보일 «지금 → 채운 뒤»를 계획할 때 적어 둔다 — 저장이 세션 값을 바꾼 뒤에도 같게 */
      p.fillFrom = whenOf(f.target);
      index.claimFill(f.target, normDate(row.date), normTime(row.start_at));
      p.fillTo = [index.dateOf(f.target), index.startOf(f.target)].filter(Boolean).join(' ');
    }
    return p;
  });
  /* 이름이 같은 기존 세션이 있는데 일자·시작이 달라 새로 만드는 줄 — 시간을 바꿔 다시 올린 것일 수 있다.
     그 기존 세션을 파일의 다른 줄이 이미 찾았다면(=그 세션은 그대로 있고 이 줄은 또 하나) 묻지 않는다 */
  const matched = new Set(plan.filter(p => p.target && before.has(p.target)).map(p => p.target));
  const timeChanged = plan
    .filter(p => p.action === 'new' && !p.row.kind)
    .map(p => ({ row: p.row, was: p.sameName.filter(s => before.has(s) && !matched.has(s)) }))
    .filter(x => x.was.length);
  return { index, plan, timeChanged };
}


/* 확인 창의 세션 줄들 — 저장할 계획을 그대로 센다 */
export function sessionPlanLines({ plan, timeChanged }){
  const c = { new: 0, edit: 0, merge: 0, ambiguous: 0 };
  const fills = [];
  plan.forEach(p => {
    if(p.action === 'new') c.new++;
    else if(p.action === 'ambiguous') c.ambiguous++;
    else if(p.isNew) c.merge++;
    else { c.edit++; if(p.fill?.length) fills.push(p); }
  });
  const lines = [`세션 ${plan.length}줄 — 새로 ${c.new}, 이미 있는 것 ${c.edit}`
    + (c.merge ? `, 파일 안에서 겹친 것 ${c.merge}(세션명·일자·시작이 앞 줄과 같아 하나로 칩니다 — 값이 다른 칸은 뒷줄 값이 남습니다)` : '')];
  if(fills.length){
    lines.push(`  · 일자·시작이 비어 있던 세션 ${fills.length}개는 파일 값으로 채웁니다 (같은 이름 세션이 하나뿐이라 그 세션으로 봤어요):`);
    fills.slice(0, 6).forEach(p => lines.push(`     ${titleOf(p.row)} 지금 ${p.fillFrom} → ${p.fillTo}`));
    if(fills.length > 6) lines.push(`     … 외 ${fills.length - 6}개`);
  }
  if(c.ambiguous){
    const names = new Map();
    plan.filter(p => p.action === 'ambiguous').forEach(p => names.set(titleOf(p.row), p.sameName.length));
    lines.push(`  ⚠ 어느 세션인지 모름 ${c.ambiguous}줄 — 같은 이름 세션이 여럿인데 일자·시작이 비어 있어 고치지 않고 건너뜁니다: `
      + [...names].slice(0, 5).map(([k, v]) => `${k}(${v}개)`).join(', '));
  }
  if(timeChanged.length){
    lines.push(`  ⚠ 이름은 같고 일자·시작만 다른 세션이 이미 있어요 (${timeChanged.length}줄) — 시간이 바뀐 것인지, 새 세션인지 확인해 주세요.`);
    timeChanged.slice(0, 6).forEach(x => lines.push(`     ${titleOf(x.row)} 지금 ${x.was.map(whenOf).join(' / ')} · 파일 ${whenOf(x.row)}`));
    if(timeChanged.length > 6) lines.push(`     … 외 ${timeChanged.length - 6}줄`);
    lines.push('     확인을 누르면 새 세션으로 만듭니다. 시간을 바꾼 것이면 취소하고, 화면에서 그 세션의 일자·시작을 먼저 고친 뒤 다시 올려 주세요.');
  }
  return lines;
}
