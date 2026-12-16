/* ══════════════════════════════════════════════════════════════
   domain/booth-xlsx-cols.js — 부스 현황 엑셀(exh-export.js exportBoothStatus «부스 현황» 시트)의 칸 구성 (오너 12-16)
   - «업체명(영문)» 바로 뒤에 «카테고리» — 국문·영문 업체명은 붙여 두고 그 옆에 둔다. 나머지 칸·순서는 그대로.
   - 카테고리 값은 화면 부스 표 «카테고리» 칸과 같은 정본(features/exhibition/exh-category.js exhCategory().list —
     신청서 참여분야, 없으면 기업DB 섹터)을 받아 글자로만 바꾼다. 여러 개면 « | »로 잇는다 —
     컨택 현황표 엑셀 «카테고리» 칸(status-xlsx-cols.js categoryText)과 같은 표기. 없으면 빈칸.
   import는 status-xlsx-cols.js 하나뿐 — node --test로 바로 시험한다.
══════════════════════════════════════════════════════════════ */
import { categoryText } from './status-xlsx-cols.js';

/* 층 없는 행사(EVK 등)는 «층» 칸을 뺀다 — 화면 부스 현황 표와 같은 기준(eventUsesFloor) */
export function boothStatusCols(useFloor){
  return [
    ['신청순', 7], ['부스번호', 10], ['부스 정렬', 8], ['업체명(국문)', 24], ['업체명(영문)', 26], ['카테고리', 20],
    ...(useFloor ? [['층', 6]] : []), ['부스 타입', 18], ['칸 수', 6], ['수량', 6], ['공동 부스', 9], ['등급', 9],
    ['배정 확정', 9], ['시공사', 18], ['시공사 담당자', 12], ['시공사 연락처', 15],
    ['부스 도면', 14], ['도면 받은 날', 12], ['모기업', 22],
  ];
}

/* 카테고리 칸 글자 — list는 exhCategory(x).list(이미 묶인 이름). 겹침·«미분류»는 빼고 « | »로 잇는다 */
export const boothCategoryCell = (list) => categoryText(list);

/* 신청서 분야를 못 받았을 때 표 아래 안내 줄 — ready = exh-category.js exhCategoriesReady()가 풀린 값.
   받았거나 테스트 로그인(offline, error 없음)이면 null. 실패를 숨기지 않고 엑셀에 드러낸다(리뷰 12-16) */
export const CATEGORY_FAIL_NOTE = '신청서 분야 확인 못 함 — 기업DB 섹터만 담김';
export function boothCategoryFailNote(ready){
  const err = String(ready?.error || '').trim();
  return err ? `※ ${CATEGORY_FAIL_NOTE} (${err})` : null;
}
