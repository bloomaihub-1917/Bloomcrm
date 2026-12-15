/* ══════════════════════════════════════════════════════════════
   domain/grid-filter.js — 현황표 거르기 상태 하나 (12-15 오너 «담당자별 필터가 잘 안 된다»)
     owner  담당자 고르기(탭 아래 이름 단추 한 줄) — 요약 숫자·명단·파트별·행사 전체·엑셀 받기가 모두 이 값을 쓴다
     pick   숫자를 누른 것 { b 어느 숫자, owner 그 줄 담당, part 그 줄 차수, week 그 줄 주 } — 목록만 좁힌다. 담당자 고르기는 건드리지 않는다
   전에는 숫자를 누르면 담당자 고르기까지 바뀌고 ✕를 눌러도 남았고, 담당자를 바꿔도 앞사람의 반응·파트가 남아
   명단이 비었고, 행사를 바꾸면 없는 담당자로 걸러져 «담당자 전체»인데 빈 화면이 나왔다.
   DOM·state를 읽지 않는다(node --test로 돈다).
══════════════════════════════════════════════════════════════ */
const NONE = { b: '', owner: '', part: '', week: '' };
export const emptyFilter = () => ({ ev: '', owner: '', pick: { ...NONE } });

/* 담당자 고르기 — 앞사람에게 걸어 둔 숫자 거르기는 푼다 */
export const withOwner = (f, owner) => ({ ...f, owner: owner || '', pick: { ...NONE } });

/* 이름 단추 줄 — 맨 앞 «전체», 켜진 것은 늘 하나 */
export const ownerChoices = (f, owners) => ['', ...owners].map(v => ({ v, label: v || '전체', on: v === f.owner }));

/* 숫자 누르기 — b가 비면 푼다. 같은 숫자를 다시 눌러도 그대로 그 목록이 열린다 */
export const withPick = (f, b, owner = '', part = '', week = '') =>
  ({ ...f, pick: b ? { b, owner: owner || '', part: part || '', week: week || '' } : { ...NONE } });

/* 그리기 전에 맞춘다 — 행사가 바뀌었으면 숫자 거르기를 풀고, 이 행사에 없는 담당자면 «전체»로 */
export function syncFilter(f, ev, owners){
  const moved = f.ev !== ev;
  const gone = !!f.owner && !owners.includes(f.owner);
  if(!moved && !gone) return f;
  return { ev, owner: gone ? '' : f.owner, pick: { ...NONE } };
}
