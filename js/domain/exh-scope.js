/* 전시 참가 범위(exhibitors.scope) 판별 정본 — 화면 어디서든 «프로그램북만»은 여기서만 가린다.
   DB 정본: exhibitors.scope = 'book'(프로그램북만) | ''(전체). 드로어 «참가 범위»에서 바꾼다.
   기업리스트·부스·요약의 «프로그램북만 숨기기» 필터가 같은 함수를 쓴다(12-15). */
export const isBookOnly = (x) => !!x && x.scope === 'book';

/* hide가 켜져 있으면 프로그램북만 기업을 뺀 목록, 아니면 그대로 */
export const withoutBookOnly = (list, hide) => (hide ? list.filter((x) => !isBookOnly(x)) : list);
