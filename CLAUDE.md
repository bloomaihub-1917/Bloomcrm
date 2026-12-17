# BloomCrm-v2 규칙

## 연락처 id는 16자리 이하 숫자로 만든다

화면(`js/api.js`)은 연락처 id를 숫자로 바꿔 쓴다(`+r.id`, `contactId: +r.cid`).
자바스크립트 숫자는 2^53(9,007,199,254,740,991, 16자리)을 넘으면 끝자리가 반올림된다.

- 2026-09-29에 가져오기 스크립트가 `${Date.now()}${순번 4자리}`(17자리)로 id를 만들었다.
  그 결과 옆 번호의 사람들이 한 사람으로 뭉개져 남의 행사 기록이 붙었고, 반올림된
  번호로 저장되면서 같은 사람이 한 번 더 생겼다. `backend-node/db/fix-unsafe-contact-ids.js`로
  158명을 다시 매기고 겹친 12쌍을 합쳤다.
- **새 연락처 id**는 직접 만들지 않고 정해진 함수로 받는다 — 화면은 `nextContactId()`(`js/state.js`),
  서버 스크립트는 `contactIdAllocator(client)`(`backend-node/db/contact-ids.js`).
  둘 다 max(지금 ms × 1000, 기존 최대 id + 1)에서 1씩 올려 1000명·1만 명을 넣어도 16자리 그대로다.
  `${Date.now()}${순번 3자리}`처럼 순번을 뒤에 붙이면 1000번째에서 17자리가 되니 쓰지 않는다.
- 연락처를 넣는 스크립트를 새로 만들면, 넣은 뒤 긴 id가 생겼는지 확인한다.
  생겼다면 `node db/fix-unsafe-contact-ids.js`(시험 실행) → `--apply`로 고친다.
- 연락처 id를 가리키는 곳: `participations.contact_id`, `exhibitor_contacts.contact_id`,
  `speakers.contact_id`, `speaker_contacts.contact_id`, `contact_attempts.contact_id`,
  `sales_targets.contact_id`, `round_members.contact_id`(컨택 받을 사람), `newsletter_recipients.contact_id`(뉴스레터 명단), `activity_log.link`(JSON 안). id를 바꿀 때는 이 아홉 곳을 같이 고친다.

## 연락처를 넣으면 기업DB에 잇는다

소속만 적고 `org_id`를 비워 넣으면 Master DB에는 있는데 기업DB에는 그 기업이 없다.
2026-11-09·11-12 두 번, 일회성 스크립트와 신청 확정(`routes/register.js`)이 이렇게 넣어 160명씩 생겼다.

- 서버 코드·스크립트는 `orgResolver(client)`(`backend-node/db/orgs.js`)로 `org_id`를 받아 같이 넣는다 —
  같은 이름(법인격·띄어쓰기 무시, 옛 이름 포함)이 있으면 잇고 없으면 만든다. 화면은 `ensureOrgsForNames`(`js/domain/orgs.js`).
- 그래도 빠진 사람은 Master DB 위 «기업DB 미연결 N명» 칩에 보이고, «기업DB에 연결»로 한 번에 잇는다.

## 연락처는 한 길(`contactUpserter`)로 넣는다

스크립트마다 «이미 있는 사람인가»를 따로 짜다 보니(메일만 / 이름+기업만 / id 직접 / org_id 빠뜨림)
긴 id·기업DB 미연결·중복 연락처가 길마다 되풀이됐다(2026-11-20 정리).

- 서버 코드·스크립트는 `backend-node/db/contact-upsert.js`를 쓴다. 같은 사람 찾기 → 빈 칸만 채우기 또는 새 id →
  `orgResolver`로 기업DB 연결까지 한 번에 한다. 연락처를 `INSERT INTO contacts`로 직접 넣지 않는다.
- 같은 사람 기준: 메일(+이름 맞음) → 전화 끝 8자리(+이름 맞음) → 이름+소속. 메일만 같고 이름이 다르거나 이름만 같으면
  «의심» — 새 사람으로 넣고 목록으로 보여 준다. 화면 엑셀 업로드(`js/modules/upload-tab.js`)도 같은 기준이니 한쪽을 바꾸면 다른 쪽도 바꾼다.
- 기준을 자리마다 따로 두지 않는다. 같은 기업 동명이인이 걱정되면 화면이 «이름+소속»만 맞을 때 «같은 사람인가요?»로 묻고,
  «다른 사람»이면 `upsertContact(raw, { differentFrom: id })`(서버 `/api/contacts/upsert-different`)로 넣는다 — 기업DB «담당자 추가»(2026-12-17).
- 일회성 가져오기는 `runImport({ name, source }, async ({ client, put }) => …)` 틀로 쓴다 — 기본 시험 실행, `--apply`로 저장,
  끝에 새로/붙임/의심/새 기업 수와 점검을 찍는다. 점검만 할 때는 `node db/contact-upsert.js`.

## 서버 스크립트(`backend-node/db/`)는 하는 일에 따라 폴더에 둔다

- `db/` 바로 아래: 여럿이 함께 쓰는 것만 — `pool.js`, `contact-ids.js`, `orgs.js`, `contact-upsert.js`, `schema.sql`, `seed.sql`, `fix-unsafe-contact-ids.js`
- `db/migrations/`: 표에 칸·표를 더하는 `add-*.js`
- `db/seeds/`: 처음 값을 넣는 `seed-*.js`
- `db/oneoff/`: 특정 행사·자료를 한 번 들여오거나 고치는 것. 짝으로 쓰는 `.py`도 같은 폴더에
- 폴더 안에서는 `require('../pool')`, `require('../contact-ids')`로 부른다. 돌릴 때는 `backend-node`에서 `node db/oneoff/<이름>.js`

## 탭 본문 단락 여백은 클래스로만 준다

탭 본문에서 위에서 아래로 쌓이는 단락(요약 카드·보기 칸·필터 줄·명단)에 `padding:12px 16px 0`처럼 px를 직접 적지 않는다.
단락마다 값을 따로 적다 보니 12·10·8·6px이 섞여 행사 DB 참가자 탭 간격이 들쭉날쭉했다(2026-11-04).

- 단락은 `class="sec"`, 버튼·검색 줄은 `class="sec sec-bar"`, 맨 아래 명단은 `class="sec-rows"`(`styles/components.css`).
  세로 간격은 `--gap-sec`, 좌우는 `--pad-x` 하나로 정한다 — 바꿀 때는 `styles/tokens.css` 값만 바꾼다.
- 요약 숫자 카드는 `stat-grid` / `stat-card`(내용 세로 가운데 — 한 줄 카드는 가장 큰 카드 높이로 늘어난다).
- 화면을 고친 뒤 `node scripts/refactor/check-spacing.js`로 직접 적은 여백이 없는지 확인한다.

## 칸을 추가하는 마이그레이션은 코드보다 먼저 운영에 돌린다

기업 목록을 읽는 코드가 새 칸을 SELECT·저장 목록에 넣는 순간, 그 칸이 아직 없는 DB에서는 목록 읽기부터 깨진다
(2026-12-02 `exhibitors.billed_booth_qty`·`booth_qty_note` 추가 때 짚음 — 코드를 먼저 배포하면 기업 목록이 안 열린다).

- 순서: `db/migrations/`의 `add-*.js`를 운영에 먼저 돌리고(`ADD COLUMN IF NOT EXISTS`라 다시 돌려도 안전) → 칸이 생겼는지 확인 → 그다음 코드 배포.
- 새 칸을 쓰는 변경을 넘길 때는 «마이그레이션 파일명과 먼저 돌릴 것»을 보고서·PR에 적는다. 배포 되돌릴 때 칸은 그대로 둔다(빈 칸은 해가 없다).
