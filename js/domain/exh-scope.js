/* 전시 참가 범위(exhibitors.scope) 정본 — 부스 없이 프로그램북에만 실리는 기업을 가리는 기준과 그 이름.
   DB 정본: exhibitors.scope = 'book'(프로그램북에만) | ''(전체). 드로어 «참가 범위»에서 바꾼다.
   기업리스트·부스·요약의 «협력사 숨기기» 필터가 같은 함수를 쓴다(12-15). */

/* 화면에 보이는 이름 — 배지·필터·요약·드로어가 모두 이 값을 읽는다. 화면마다 글자로 적지 않는다(오너 12-16 «협력사»로만 표기).
   이름만 바뀐 것이라 저장값('book')과 판정 기준은 그대로다. */
export const BOOK_ONLY_LABEL = '협력사';

export const isBookOnly = (x) => !!x && x.scope === 'book';

/* hide가 켜져 있으면 협력사를 뺀 목록, 아니면 그대로 */
export const withoutBookOnly = (list, hide) => (hide ? list.filter((x) => !isBookOnly(x)) : list);
