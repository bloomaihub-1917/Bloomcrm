/* 전시 참가 범위(exhibitors.scope) 정본 — 부스 없이 프로그램북에만 실리는 기업을 가리는 기준과 그 이름.
   DB 정본: exhibitors.scope = 'book'(프로그램북에만) | ''(전체). 드로어 «참가 범위»에서 바꾼다.
   기업리스트·부스·요약의 «협력사 숨기기» 필터가 같은 함수를 쓴다(12-15). 기업리스트만 기본 숨김(12-16, 값은 exh-ui.js hideBookList). */

/* 화면에 보이는 이름 — 배지·필터·요약·드로어가 모두 이 값을 읽는다. 화면마다 글자로 적지 않는다(오너 12-16 «협력사»로만 표기).
   이름만 바뀐 것이라 저장값('book')과 판정 기준은 그대로다. */
export const BOOK_ONLY_LABEL = '협력사';

/* «전시 기업 리스트에서 빼기»(6단계, 오너 12-16) — exhibitors.status의 셋째 값. 새 칸이 없다.
   참가 취소('취소')와 다르다: 취소는 참가하려다 접은 것이라 환불·취소 수로 따로 세고, 빼기는 애초에 참가기업으로 세지 말아야 할
   줄(잘못 넣음·겹침·문의만 함)이라 어느 숫자에도 넣지 않는다. 지우지 않고 감추는 것이라 언제든 되돌린다.
   exhibitorsForEvent(state.js)가 이 기업을 걸러 준다 — 화면마다 따로 거르지 않는다. */
export const REMOVED = '제외';
export const REMOVED_LABEL = '리스트에서 뺌';
export const isRemoved = (x) => !!x && x.status === REMOVED;

export const isBookOnly = (x) => !!x && x.scope === 'book';

/* hide가 켜져 있으면 협력사를 뺀 목록, 아니면 그대로 */
export const withoutBookOnly = (list, hide) => (hide ? list.filter((x) => !isBookOnly(x)) : list);

/* 참가 취소 — exhibitors.status의 값. 정본 이름은 exh-calc.js CANCELLED(같은 값을 다시 내보낸다) */
export const CANCELLED = '취소';

/* 부스 진행 안함(booth_type 'No Booth')·공동 부스(booth_shared) — 판별 정본. 이름·설명은 modules/exh-tab.js가 다시 내보낸다.
   «부스 참여» 판정(domain/exh-done.js exhParticipation)이 쓰려고 여기로 옮겼다(12-17) */
export const NO_BOOTH_TYPE = 'No Booth';
export const isNoBooth = (x) => !!x && x.booth_type === NO_BOOTH_TYPE;
export const isSharedBooth = (x) => !!x && x.booth_shared === 'yes';
