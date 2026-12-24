# 부스 번호와 부스 수 — 어느 값이 정본인가

화면 사용법은 [manual.md](manual.md)의 «배치도»·«요약의 부스 숫자». 여기는 «어디서 읽어야 하나»만 적는다.

## 부스 번호를 읽는 곳은 하나
- 정본: `js/domain/booth-no.js`. `exhibitors.booth_no` 글자를 읽는 일(칸 수·정렬·수량 불일치·엑셀 «칸 수»·배치도 칸 찾기)은 모두 여기 함수를 쓴다(`parseBooth`·`boothParts`·`boothHasCell`·`composeBoothNo`·`renumberBooth`). 번호를 새로 읽는 정규식을 다른 파일에 만들지 않는다.
- **왜**: 하이픈이 두 뜻이다. `10-11`은 연속 부스(범위), `39-1`은 한 부스를 둘이 나눠 쓰는 분할 번호다. 뒤 숫자가 앞보다 크면 범위, 작으면 분할로 읽는 규칙이 한 곳에 있어야 화면마다 칸 수가 갈리지 않는다. 쉼표(`359, 361`)는 조각마다 세어 더하고 겹친 칸은 한 번만 센다.
- 시험: `backend-node/test/booth-no.test.js`.

## 실제·청구 부스 합계의 정본
- `js/modules/exh-tab.js`의 `exhSummary()`가 돌려주는 `qty`(기업별 `boothQtyInfo()`(`js/features/exhibition/exh-calc.js`)의 `actual`·`billed`를 더한 것). 대시보드 맨 위 «실제·청구», «부스 현황» 표(`exh-dashboard.js`)가 이 값 하나를 쓴다. 따로 더하지 않는다.
- **왜**: 번호를 센 값(`parseBooth().count`)과 수량 칸의 값은 다를 수 있다. 금액·청구는 수량 칸 기준이므로 합계도 수량 기준으로 한 곳에서 만들어, 요약과 표가 서로 다른 숫자를 내지 않게 한다. 수량을 모르는 기업(`actual` null)은 0으로 숨기지 않고 `noActual`로 따로 센다.
- 시험: `backend-node/test/booth-qty-summary.test.js`.
