/* ══════════════════════════════════════════════════════════════
   domain/round-status.js — 현황에 드는 차수 (정본)

   차수 메모에 «[현황 제외]»를 적은 차수는 현황·보고에서 뺀다(오너 12-16 확정).
   «관심 기업» 현황에 자문위원 회의 참석 여부 체크 차수의 관심 상이 섞여 나오던 일 때문.
     · 현황표 네 탭(담당자별·파트별·주차별·기업 목록)
     · 현황 엑셀(전체 받기·담당자별 엑셀)
     · 컨택 보고(일일·주간·기업별)
   종료/열림(status)과는 상관없다 — 종료 차수도 표식이 없으면 그대로 센다.
   차수 id는 코드에 넣지 않는다. 이 화면들은 차수를 모을 때 statusRounds 하나만 쓰고,
   메모 글자를 직접 보지 않는다(backend-node/test/round-status.test.js가 지킨다).
   차수·기록은 지우지 않는다. 메모에서 표식을 지우면 그대로 다시 센다.
══════════════════════════════════════════════════════════════ */
export const STATUS_EXCLUDE_MARK = '[현황 제외]';
const MARK_RE = /\[현황\s*제외\]/;

export const isStatusExcluded = (r) => MARK_RE.test(String(r?.note || ''));

/* 현황에 드는 차수 — 표식 단 차수를 뺀다. evKey를 주면 그 행사 것만(비면 모든 행사) */
export const statusRounds = (rounds, evKey = '') =>
  rounds.filter(r => (!evKey || r.event_id === evKey) && !isStatusExcluded(r));

/* 빠진 차수 — 보고 위 안내 줄용. evKey 규칙은 statusRounds와 같다 */
export const excludedRounds = (rounds, evKey = '') =>
  rounds.filter(r => (!evKey || r.event_id === evKey) && isStatusExcluded(r));
