-- Bloom CRM Postgres 스키마
-- 마이그레이션 프레임워크 없이 단일 스크립트로 관리한다.
-- 실행: psql "$DATABASE_URL" -f db/schema.sql
--
-- 컬럼명은 기존 Google Sheets 헤더(SHEET_HEADERS, backend/code.gs)와 최대한 1:1로
-- 맞췄다 — 프론트(js/api.js)가 보내는 row 배열의 위치가 헤더 순서와 그대로 대응되므로
-- 변환 코드를 최소화하기 위함이다. camelCase 컬럼은 대소문자 보존을 위해 큰따옴표로
-- 정의한다(따옴표 없이 쓰면 Postgres가 전부 소문자로 접어버린다).
--
-- 참조 컬럼(event_id/contact_id/sector/parent/canonical 등)에는 의도적으로
-- FOREIGN KEY 제약을 걸지 않는다 — 원본 Google Sheets는 이런 참조 무결성을
-- 전혀 강제하지 않았고(그래서 업로드가 아직 등록 안 된 섹터 값을 자유롭게 써도
-- 됐다), 업로드/일괄 저장 순서가 뒤바뀌면(예: 아직 sectors에 없는 카테고리명을
-- companies.sector로 먼저 저장) 엄격한 FK가 정상적인 업로드까지 막아버린다.
-- 대신 자주 JOIN하는 컬럼에는 인덱스만 걸어 조회 성능을 챙긴다.

CREATE TABLE IF NOT EXISTS sectors (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  parent    TEXT,
  domain    TEXT,
  canonical TEXT,
  group_name TEXT,     -- 큰 갈래(시공·설치 / 전기·설비 …) — 메인 섹터에만. 사이드바·설정이 이 값으로 제목을 묶는다
  sort_order INTEGER   -- 화면에 줄 세우는 순서(작을수록 위). 설정에서 바꾸면 사이드바·목록·선택창이 같이 따른다
);

-- 행사. 아래 profile 계열 7개는 "어떤 행사였나"를 적어 두는 칸이다 —
-- 이름과 기간만으로는 몇 해 지난 뒤 이 행사가 무엇이었는지 아무도 모른다.
-- 기존 DB에는 db/migrations/add-event-profile.js가 같은 컬럼을 붙인다.
CREATE TABLE IF NOT EXISTS events (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  short      TEXT,
  date_start TEXT,
  date_end   TEXT,
  location   TEXT,
  color      TEXT,
  host       TEXT,   -- 주최
  organizer  TEXT,   -- 주관
  our_role   TEXT,   -- 우리가 맡은 일 (운영대행/부스시공/…)
  theme      TEXT,   -- 대주제
  scale      TEXT,   -- 규모 (참가사·관람객 등 자유 표기)
  homepage   TEXT,
  summary    TEXT,   -- 행사 성격 — 어떤 행사였나
  outcome    TEXT    -- 성과·비고 — 다음에 참고할 것
);

CREATE TABLE IF NOT EXISTS part_types (
  key   TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  cls   TEXT
);

-- ⚠ 동결(2026-09-08). orgs가 이 표를 대신한다 — 화면도 API도 더 이상 읽거나
-- 쓰지 않는다(routes/data.js에서 내렸다). 값은 옮기기 전 상태로 남겨 둔 것이라
-- 새 기업은 여기 들어오지 않는다. 기업을 다루는 코드는 orgs를 쓸 것.
CREATE TABLE IF NOT EXISTS companies (
  key          TEXT PRIMARY KEY,
  sector       TEXT,
  hq           TEXT,
  website      TEXT,
  notes        TEXT,
  "catCode"    TEXT,
  country      TEXT,
  abbr         TEXT,
  source       TEXT,
  "updatedAt"  TEXT,
  "nameKo"     TEXT,
  "nameEn"     TEXT
);

CREATE TABLE IF NOT EXISTS contacts (
  id        TEXT PRIMARY KEY,
  "nameKo"  TEXT,
  "nameEn"  TEXT,
  "orgKo"   TEXT,
  "orgEn"   TEXT,
  "titleKo" TEXT,
  "titleEn" TEXT,
  "deptKo"  TEXT,
  "deptEn"  TEXT,
  country   TEXT,
  cat       TEXT,
  lang      TEXT,
  source    TEXT,
  date      TEXT,
  status    TEXT,
  email1    TEXT,
  email2    TEXT,
  phone1    TEXT,
  phone2    TEXT,
  beat      TEXT,
  products  TEXT,
  tags      TEXT
);

-- participations: 원본 시트의 '행사명'/'소속'/'성명'/'직함'은 ev_id/cid로부터
-- 파생되는 비정규화 캐시 컬럼이라 저장하지 않는다. 읽을 때 events/contacts와
-- JOIN해서 그 자리에서 계산해 응답하면 프론트는 차이를 못 느낀다.
CREATE TABLE IF NOT EXISTS participations (
  id         TEXT PRIMARY KEY,
  event_id   TEXT,
  contact_id TEXT,
  role       TEXT,
  note       TEXT,
  matched    TEXT
);
CREATE INDEX IF NOT EXISTS idx_participations_event   ON participations(event_id);
CREATE INDEX IF NOT EXISTS idx_participations_contact ON participations(contact_id);

CREATE TABLE IF NOT EXISTS crm_targets (
  id             TEXT PRIMARY KEY,
  name           TEXT,
  "nameEn"       TEXT,
  sector         TEXT,
  hq             TEXT,
  event          TEXT,
  role           TEXT,
  status         TEXT,
  priority       TEXT,
  assignee       TEXT,
  "currentStage" TEXT,
  "lastActivity" TEXT,
  log            TEXT
);

CREATE TABLE IF NOT EXISTS activity_log (
  id     TEXT PRIMARY KEY,
  ts     TEXT,
  email  TEXT,
  name   TEXT,
  type   TEXT,
  action TEXT,
  target TEXT,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- ══════════════════════════════════════════
--  전시 참가기업 진행관리 (전시 탭)
--  기존 crm_targets(일반 영업 파이프라인)와 별개로, 전시 참가기업의
--  매뉴얼→신청서→부스→정산→그래픽→도록→현장 실무 흐름을 추적한다.
--  위 테이블들과 달리 컬럼명을 전부 snake_case로 통일했다 — 신규 테이블은
--  구글시트 헤더와 1:1로 맞출 이유가 없고, camelCase 큰따옴표 인용을 피할 수 있다.
-- ══════════════════════════════════════════

-- 기업 × 행사 1건. 체크리스트 본체(1:1 항목만 여기 둔다).
CREATE TABLE IF NOT EXISTS exhibitors (
  id           TEXT PRIMARY KEY,
  event_id     TEXT,
  company_key  TEXT,   -- CO_DB 정규화 키
  company_name TEXT,   -- 표시용 스냅샷
  status       TEXT,   -- 준비중 | 취소 | 제외(리스트에서 뺌 — 집계에서 빠지고 되돌릴 수 있다)
  note         TEXT,
  updated_at   TEXT,

  -- 기업측 담당자는 여러 명일 수 있어 exhibitor_contacts 테이블로 분리했다.
  -- 세금계산서 담당자(tax_contact_*)는 성격이 달라 아래에 그대로 둔다.

  -- 1. 매뉴얼
  manual_sent_at     TEXT,
  manual_replied_at  TEXT,

  -- 2. 신청서
  -- 관리대장에는 제출 여부가 O/X로만 있고 날짜가 없는 건이 많다. 날짜를 지어내지
  -- 않기 위해 "받았다"는 사실(app_received)과 "언제"(app_received_at)를 나눠 둔다.
  app_received       TEXT,  -- 'yes' | ''
  app_received_at    TEXT,
  app_complete       TEXT,  -- 'yes' | 'no' | ''
  app_missing        TEXT,  -- 누락 항목 메모
  extra_equipment    TEXT,  -- 추가 비품 신청 내역

  -- 3. 부스 배정
  -- 확정 참가기업 리스트에 부스가 배정돼 있으면 확정으로 본다(날짜는 기록이 없어
  -- booth_confirmed 플래그만 켜고, 알게 되면 booth_confirmed_at을 채운다).
  booth_no           TEXT,
  booth_floor        TEXT,   -- 층
  booth_type         TEXT,   -- Self-Construction | Block System A/B/C | Lighting Booth | Octanium ...
  booth_qty          TEXT,
  grade              TEXT,   -- DIA | GOLD | SILVER | BRONZE | Exhibitor (스폰서 등급)
  booth_confirmed    TEXT,   -- 'yes' | ''
  booth_confirmed_at TEXT,

  -- 4-0. 정산 마무리
  -- 해외 송금 수수료가 빠져 몇 달러 덜 들어오는 일이 흔한데, 그대로 두면 영원히
  -- 미납으로 남아 계속 독촉하게 된다. 사유를 적고 완납으로 닫을 수 있게 한다.
  settled       TEXT,  -- 'yes' | ''
  settled_note  TEXT,  -- 완납 처리 사유 (예: 송금 수수료 8 USD 차감)
  pay_due_date  TEXT,  -- 이 기업만의 입금 기한 (행사 공통 기한을 덮어씀)

  -- 4. 세금계산서 (인보이스/입금은 1:N이라 별도 테이블)
  tax_sent_at        TEXT,
  tax_amount         TEXT,
  tax_contact_name   TEXT,
  tax_contact_email  TEXT,
  tax_contact_phone  TEXT,

  -- 5. 그래픽
  graphic_ordered_at TEXT,
  graphic_type       TEXT,  -- 'design'(제작) | 'print'(출력) | ''
  graphic_spec_ok    TEXT,  -- 'yes' | 'no' | ''  (출력일 때 규격 적합 여부)
  graphic_spec_note  TEXT,
  graphic_draft_at   TEXT,  -- 초안
  graphic_revised_at TEXT,  -- 수정안
  graphic_final_at   TEXT,  -- 최종안 확정

  -- 6. 도록/디렉토리 (신청서와 같은 이유로 여부/날짜를 분리)
  directory_received    TEXT,  -- 'yes' | ''
  directory_received_at TEXT,
  directory_note        TEXT,

  -- 7. 현장
  movein_at        TEXT,
  builder          TEXT,   -- 설치업체
  badge_count      TEXT,
  badge_issued_at  TEXT,
  onsite_note      TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitors_event ON exhibitors(event_id);

-- 기업측 담당자 (여러 명). 한 기업에 실무·정산·현장 담당이 따로인 경우가 많다.
-- contact_id가 있으면 마스터DB(contacts)를 가리키고 이름/이메일/연락처는 거기서
-- 실시간으로 읽는다. 마스터DB에 없는 사람은 아래 name/email/phone에 직접 적는다.
-- is_primary='yes'인 한 명이 목록·헤더에 메인으로 표시된다.
CREATE TABLE IF NOT EXISTS exhibitor_contacts (
  id           TEXT PRIMARY KEY,
  exhibitor_id TEXT,
  contact_id   TEXT,
  name         TEXT,
  email        TEXT,
  phone        TEXT,
  role         TEXT,   -- 실무 | 정산 | 현장 | 기타
  is_primary   TEXT,   -- 'yes' | ''
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitor_contacts_exh ON exhibitor_contacts(exhibitor_id);

-- 금액 항목. 전기·인터넷·카펫처럼 예상 못 한 항목이 계속 나오므로 줄 단위로 자유 추가.
CREATE TABLE IF NOT EXISTS exhibitor_items (
  id           TEXT PRIMARY KEY,
  exhibitor_id TEXT,
  category     TEXT,  -- 'booth' | 'equip' | 'graphic' | 'etc'
  name         TEXT,
  qty          TEXT,
  unit_price   TEXT,
  amount       TEXT,
  currency     TEXT,   -- 'KRW' | 'USD' (비우면 KRW)
  note         TEXT,
  sort_order   TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitor_items_exh ON exhibitor_items(exhibitor_id);

-- 인보이스. "부스+비품 먼저, 그래픽 나중"처럼 나눠 발행하거나 한 장에 합쳐 발행하는
-- 두 방식이 다 쓰이므로 1:N으로 둔다.
CREATE TABLE IF NOT EXISTS exhibitor_invoices (
  id           TEXT PRIMARY KEY,
  exhibitor_id TEXT,
  title        TEXT,
  created_at   TEXT,
  sent_at      TEXT,
  due_date     TEXT,   -- 입금 예정일
  amount       TEXT,
  currency     TEXT,   -- 'KRW' | 'USD' (비우면 KRW)
  -- 통화 변경·금액 오류로 다시 발행하는 일이 잦다. 지우지 않고 무효로 표시해
  -- 이력은 남기되 청구액 합계에서는 뺀다(둘 다 살아있으면 합계가 2배가 된다).
  status       TEXT,   -- '' (유효) | 'void' (취소·대체됨)
  void_note    TEXT,   -- 무효 사유 (예: EX-55-01 USD → KRW로 대체)
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitor_invoices_exh ON exhibitor_invoices(exhibitor_id);

-- 입금. 분할 입금 대응 — 완납 여부는 플래그를 두지 않고 입금액 합계로 계산한다
-- (플래그와 실제 금액이 어긋나는 사고를 원천 차단).
CREATE TABLE IF NOT EXISTS exhibitor_payments (
  id           TEXT PRIMARY KEY,
  exhibitor_id TEXT,
  invoice_id   TEXT,
  paid_at      TEXT,
  amount       TEXT,
  currency     TEXT,   -- 'KRW' | 'USD' (비우면 KRW)
  kind         TEXT,   -- '' | 'in'(입금) | 'refund'(환불 — 합계에서 차감)
  method       TEXT,
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitor_payments_exh ON exhibitor_payments(exhibitor_id);

-- 문의사항 + 자유 기록. 한 테이블에 두는 이유는 기록 탭에서 둘이 시간순 한 줄기로
-- 보여야 맥락이 이어지기 때문. 미답변은 kind='inquiry' AND answered_at IS NULL로 뽑는다.
CREATE TABLE IF NOT EXISTS exhibitor_logs (
  id           TEXT PRIMARY KEY,
  exhibitor_id TEXT,
  kind         TEXT,  -- 'inquiry'(문의) | 'note'(기록)
  ts           TEXT,
  direction    TEXT,  -- 'in'(수신) | 'out'(발신) | ''
  channel      TEXT,  -- 이메일 | 전화 | 카톡 | 미팅 | 현장
  counterpart  TEXT,  -- 기업측 담당자
  category     TEXT,  -- 부스 | 비품 | 그래픽 | 정산 | 현장 | 기타
  subject      TEXT,
  body         TEXT,
  answered_at  TEXT,
  answer       TEXT,
  status       TEXT,  -- 'open' | 'hold' | 'done'
  author_email TEXT,
  author_name  TEXT,
  read_at      TEXT,   -- 받은 메일을 처음 펼쳐 본 시각 (비면 안 읽음)
  read_by      TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitor_logs_exh ON exhibitor_logs(exhibitor_id);
CREATE INDEX IF NOT EXISTS idx_exhibitor_logs_open ON exhibitor_logs(kind, answered_at);

/* ══════════════════════════════════════════════════════════════
   orgs — 기업 마스터

   전에는 기업이라는 레코드가 따로 없었다. 화면에 보이던 기업 목록은 매번
   contacts의 소속 문자열을 정규화해 묶어 만든 파생물이었고, companies 테이블은
   거기에 섹터·메모를 덧칠하는 오버레이였다. 이 구조에는 두 가지 문제가 있었다.

   - 식별자가 이름 그 자체라, 이름을 고치면 키가 바뀌어 다른 회사가 된다.
     실제로 '압타머사이언스 CRO 센터'를 '츌립앤사이언스'로 바꿨을 때 섹터와
     메모를 담고 있던 오버레이가 옛 키에 남아 화면에서 사라졌다.
   - 연락처가 없으면 기업이 존재할 수 없다. 아직 담당자를 모르는 잠재 고객사나
     시공 벤더를 미리 등록해 둘 방법이 없었다.

   그래서 기업을 이름과 무관한 안정 id를 가진 1급 레코드로 올리고, contacts와
   exhibitors가 문자열이 아니라 이 id를 가리키게 한다. 이름 스냅샷(company_name
   등)은 그대로 두되 표시는 orgs에서 읽는다 — 한 곳만 고치면 전부 따라온다.
══════════════════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS orgs (
  id          TEXT PRIMARY KEY,   -- O-xxxxx. 이름과 무관하게 고정된다
  name_ko     TEXT,
  name_en     TEXT,
  abbr        TEXT,
  -- 예전 이름·표기 흔들림을 줄바꿈으로 모아둔다. 이름이 바뀌어도 옛 이름으로
  -- 검색되고, 옛 이름으로 들어온 업로드를 같은 회사로 붙일 수 있다.
  aliases     TEXT,
  kind        TEXT,   -- 전시참가기업 | 잠재고객사 | 벤더시공사
  status      TEXT,   -- 활성 | 휴면 | 거래종료
  sectors     TEXT,   -- 복수 섹터를 구분자로 이어 붙인 값(기존 companies.sector와 동일 형식)
  country     TEXT,
  hq          TEXT,
  website     TEXT,
  biz_no      TEXT,   -- 사업자등록번호 — 세금계산서에 필요한데 지금은 적어둘 곳이 없다
  cat_code    TEXT,
  notes       TEXT,
  source      TEXT,
  created_at  TEXT,
  updated_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_orgs_kind ON orgs(kind);

-- 기존 두 테이블이 orgs를 가리키게 한다(FK는 다른 참조와 같은 이유로 걸지 않는다)
ALTER TABLE contacts   ADD COLUMN IF NOT EXISTS org_id TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS org_id TEXT;
CREATE INDEX IF NOT EXISTS idx_contacts_org   ON contacts(org_id);
CREATE INDEX IF NOT EXISTS idx_exhibitors_org ON exhibitors(org_id);

/* ── 담당자가 회사를 떠났을 때 ──
   행을 지우면 안 된다. participations는 소속·성명을 저장하지 않고 읽을 때
   contacts와 JOIN해서 만들어 내므로(위 participations 주석), 담당자를 지우면
   그 사람이 참가했던 몇 해 전 행사 명단이 통째로 빈칸이 된다. FK도 없어서
   막아주는 것도 없다.

   contacts.status는 여기 쓸 수 없다 — 그건 재직 여부가 아니라 자료 검증
   상태(verified|pending|new)라서, 섞으면 «검증됨이면서 퇴사한 사람»을 적을
   길이 사라진다.

   left_at   비어 있으면 재직, 날짜가 적혀 있으면 그날 퇴사를 확인했다는 뜻.
   moved_to_id 이직을 알아냈을 때 새로 만든 연락처 행의 id.

   이직을 org_id 교체로 처리하면 안 되는 이유도 같은 JOIN 때문이다. 소속만
   갈아끼우면 그 사람이 «예전 회사 소속으로» 참가했던 행사가 전부 새 회사
   이름으로 표시된다. 옛 행은 그대로 두고 새 행을 만들어 여기로 이어 둔다. */
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS left_at     TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS moved_to_id TEXT;
CREATE INDEX IF NOT EXISTS idx_contacts_left ON contacts(left_at);

/* ── 환불 요청 추적 ──
   환불은 "요청받았다"와 "실제로 보냈다" 사이에 시간이 뜬다. 그동안에도 합계에서
   빼버리면 아직 나가지 않은 돈이 이미 나간 것처럼 보인다 — 상태를 나눠 두고
   완료된 것만 입금액에서 차감한다. */
ALTER TABLE exhibitor_payments ADD COLUMN IF NOT EXISTS status       TEXT;  -- 'requested'(요청) | 'done'(완료)
ALTER TABLE exhibitor_payments ADD COLUMN IF NOT EXISTS requested_at TEXT;
ALTER TABLE exhibitor_payments ADD COLUMN IF NOT EXISTS reason       TEXT;  -- 환불 사유

/* ── 독립부스 시공사 ──
   자체 시공(Self-Construction) 업체는 부스를 직접 짓기 때문에 현장에서 우리가
   연락할 상대가 참가기업 담당자가 아니라 시공사다. 지금은 업체명(builder) 한 칸뿐이라
   반입 당일 연락처를 메일에서 다시 찾아야 했다. */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS builder_contact TEXT;   -- 시공 담당자
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS builder_tel     TEXT;   -- 유선번호
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS builder_mobile  TEXT;   -- 휴대폰
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS builder_email   TEXT;

/* ══════════════════════════════════════════════════════════════
   equip_catalog — 렌탈 비품 카탈로그

   참가기업이 신청하는 비품(의자·테이블·진열대·가전)의 품목표다. 지금까지는
   exhibitor_items에 이름을 손으로 적어 넣어서, 같은 의자가 "접이식 체어",
   "C-040 Folding Chair", "폴딩체어"로 제각각 들어왔다. 그러면 발주할 때
   품목별 합계가 갈라지고 단가도 매번 다시 찾아야 한다.

   행사별로 나눠 둔다(event_id). 행사마다 렌탈사가 다르고 단가도 바뀌기 때문에,
   지난 행사의 카탈로그를 그대로 두고 새 행사용을 따로 만들어야 옛 주문의 단가가
   보존된다. 새 행사를 열 때는 이전 카탈로그를 복제해 단가만 손보면 된다
   (db/clone-catalog.js).

   code는 행사 안에서만 유일하다 — 같은 C-011이 행사마다 다른 가격일 수 있다.
══════════════════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS equip_catalog (
  id         TEXT PRIMARY KEY,   -- EC-xxxxx
  event_id   TEXT,               -- 어느 행사의 품목표인가
  category   TEXT,               -- 의자 | 테이블 | 진열대 | 가전제품 | 기타비품
  code       TEXT,               -- C-011, T-030 …  (행사 안에서 유일)
  name_ko    TEXT,
  name_en    TEXT,
  spec       TEXT,               -- 규격(mm)
  price_krw  TEXT,
  price_usd  TEXT,
  note       TEXT,
  -- 단종된 품목은 지우지 않고 내린다. 지우면 이미 그 품목을 신청한 기업의
  -- 주문이 무엇을 가리키는지 알 수 없게 된다.
  active     TEXT,               -- '' | 'no'(목록에서 숨김)
  sort_order TEXT
);
CREATE INDEX IF NOT EXISTS idx_equip_catalog_event ON equip_catalog(event_id);
CREATE INDEX IF NOT EXISTS idx_equip_catalog_code  ON equip_catalog(event_id, code);

/* 신청 내역이 카탈로그의 어느 품목인지 가리킨다. 이름만 적혀 있으면 표기가
   흔들려 집계가 갈라지므로, 고른 품목의 id를 남긴다(직접 입력한 항목은 빈 값). */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS catalog_id TEXT;

/* ── 청구에서 빼는 항목 ──
   추가 배지처럼 우리가 청구하지 않는(주최 측에 따로 내는) 항목이 신청 내역에는
   남아야 한다 — 몇 장을 신청했는지는 현장에서 필요한 정보다. 다만 금액은 우리
   청구액에 들어가면 안 된다. 지우는 대신 합계에서만 뺀다. */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS billable TEXT;  -- '' | 'no'(청구 제외)

/* ── 공동 부스 분담 항목 ──
   부스 하나를 두 기업이 나눠 쓰면, 인보이스는 양쪽에 같은 품목을 적고 금액만
   반씩 청구한다. 그대로 넣으면 발주 집계에서 의자 4개가 8개가 되어 없는 의자를
   주문하게 된다.

   그래서 "실물 주문은 저쪽에 있다"는 사실을 적어 둔다. 값이 있으면 금액은 세되
   수량은 발주 집계에서 빼고, 화면에는 어느 부스와 나눠 쓰는지 보여준다. */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS shared_ref TEXT;  -- 실물 수량을 들고 있는 참가기업 id

/* ══════════════════════════════════════════════════════════════
   세금계산서 · 그래픽 진행 단계

   두 일 모두 우리 손을 떠났다 돌아오기를 반복한다. 날짜 한 칸만 있으면
   "발행했나 안 했나"는 알아도 지금 공이 누구에게 있는지 — 기업 회신을 기다리는지,
   재무팀에 넘겨 둔 건지, 우리가 회신할 차례인지 — 를 알 수 없다. 그래서 재촉할
   대상을 매번 메일함에서 되짚어야 했다.

   단계를 값으로 두고 넘어간 날짜를 각각 남긴다. 어느 단계에 며칠 머물러 있는지
   보이면 막힌 건이 저절로 드러난다.

   세금계산서 (3단계)
     requested   기업이 요청함        → 우리 차례
     to_finance  재무팀에 요청함      → 재무팀 차례
     done        재무팀이 발행 완료
   그래픽 (4단계)
     received    기업이 파일 전달함    → 우리 차례
     to_team     그래픽팀에 확인 요청  → 그래픽팀 차례
     team_ok     그래픽팀 확인 완료    → 우리 차례(회신)
     replied     기업에 확인 회신함

   세금계산서는 이후 exhibitor_tax_invoices로 1:N 전환됐다(파일 끝 참고) —
   아래 exhibitors 칼럼은 그 전환 전까지만 쓰였고 지금은 지워져 있다.
   그래픽은 인보이스처럼 나눠 발행할 일이 없어 1:N으로 옮기지 않았다.
══════════════════════════════════════════════════════════════ */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS tax_stage           TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS tax_requested_at    TEXT;  -- 기업이 요청한 날
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS tax_to_finance_at   TEXT;  -- 재무팀에 넘긴 날
-- 발행 완료일은 기존 tax_sent_at을 그대로 쓴다

ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS graphic_stage       TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS graphic_received_at TEXT;  -- 기업이 파일 보낸 날
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS graphic_to_team_at  TEXT;  -- 그래픽팀에 넘긴 날
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS graphic_team_ok_at  TEXT;  -- 그래픽팀이 확인한 날
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS graphic_replied_at  TEXT;  -- 기업에 회신한 날

/* ══════════════════════════════════════════════════════════════
   프로그램북(도록) 게재 정보

   참가기업마다 도록에 실을 정보를 따로 받아 정리한다. 지금은 자료를 받았는지
   여부(directory_received)와 메모 한 칸뿐이라, 무엇이 왔고 무엇이 비었는지
   메일을 다시 열어봐야 했다.

   회사소개는 지면이 정해져 있어 글자수가 곧 편집 가능 여부다. 넘치면 기업에
   줄여 달라고 요청해야 하므로, 저장은 원문 그대로 하고 글자수는 화면에서 센다
   — 세어 둔 숫자를 저장하면 본문을 고쳤을 때 어긋난다.
══════════════════════════════════════════════════════════════ */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_order   TEXT;  -- 게재 순서
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_logo    TEXT;  -- '' | 'yes'(받음) | 'no'(없음)
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_address TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_phone   TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_website TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_intro   TEXT;  -- 회사소개 원문

/* ══════════════════════════════════════════════════════════════
   code_lists — 화면에서 고르는 짧은 목록들

   부스 타입·스폰서 등급·비품 분류처럼 "고르는 값"이 코드에 박혀 있었다. 행사가
   바뀌면 목록도 바뀌는데(2026 KIC의 부스 타입 6종은 이 행사 것이고, DIA/GOLD/
   SILVER/BRONZE도 이 행사 등급이다) 그때마다 개발자가 코드를 고쳐야 했다.

   part_types가 이미 같은 모양(key/label/cls)으로 테이블에 있어 그 방식을 넓혔다.
   목록마다 테이블을 따로 두면 열 개가 넘으므로 list_key로 한 테이블에 담는다.

   event_id가 비어 있으면 모든 행사 공통, 값이 있으면 그 행사 전용이다. 조회할 때
   그 행사 것이 있으면 그걸 쓰고 없으면 공통을 쓴다 — 행사마다 다른 부스 타입은
   덮어쓰고, 통화처럼 안 바뀌는 건 공통 하나만 두면 된다.

   지우는 대신 active='no'로 내린다. 지우면 이미 그 값으로 저장된 데이터가
   무엇을 가리키는지 알 수 없게 된다(단종 비품과 같은 이유).
══════════════════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS code_lists (
  id         TEXT PRIMARY KEY,
  list_key   TEXT,   -- contact_cat | booth_type | grade | item_cat | contact_role | currency | org_kind | equip_cat
  event_id   TEXT,   -- '' = 공통, 값이 있으면 그 행사 전용
  code       TEXT,   -- 저장되는 값
  label      TEXT,   -- 화면에 보이는 이름
  cls        TEXT,   -- 배지 색상 (p-blue 등)
  note       TEXT,
  active     TEXT,   -- '' | 'no'(목록에서 숨김)
  sort_order TEXT
);
-- included(부스 기본 제공 품목 JSON), prices(부스 단가 JSON {early,pre,regular}×{krw,usd})는 마이그레이션으로 붙였다
ALTER TABLE code_lists ADD COLUMN IF NOT EXISTS included TEXT;
ALTER TABLE code_lists ADD COLUMN IF NOT EXISTS prices TEXT;
CREATE INDEX IF NOT EXISTS idx_code_lists_key ON code_lists(list_key, event_id);

/* 그래픽은 "무엇을 주문했나"와 "무엇을 받았나"가 따로 논다. 백월·행잉배너를
   함께 주문해도 파일은 따로, 며칠 간격으로 온다. 항목마다 받은 날을 남겨
   무엇이 아직 안 왔는지 알 수 있게 한다. 그래픽 말고도 쓸 수 있게 항목 표에 둔다. */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS received_at TEXT;    -- 받은 날 (YYYY-MM-DD)
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS received_note TEXT;  -- 받은 것 설명(파일명·형식 등)

/* 받을 것을 세어 두는 것만으로는 관리가 안 된다. "언제까지 받아야 하나"가 없으면
   미수령 목록이 그냥 길어지기만 하고, 누구부터 재촉할지 정할 근거가 없다.
   항목마다 마감(받기로 한 날)을 잡아 지난 것·임박한 것을 갈라 본다. */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS due_at TEXT;  -- 받기로 한 날 (YYYY-MM-DD)

/* 만든 날. 받는 것과 만드는 것은 다른 일이라 «디자인은 왔는데 아직 안 뽑았다»가
   제일 흔한 상태다. 기업 칸 하나(base_done_at)로 세다가, 벽면은 뽑고 인포데스크는
   아직인 기업을 담지 못해 항목 줄로 내렸다 — 발주·시공은 장 단위로 움직인다. */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS done_at TEXT;  -- 작업(제작·출력)을 끝낸 날

/* 품목표는 비품만 담다가 그래픽(사인물)까지 담게 됐다. 표를 새로 만들지 않고
   종류만 나눈다 — 고르는 화면도, 이름으로 찾는 규칙도, 설정 편집기도 같다.
   빈 값은 비품으로 본다(예전 행이 전부 비품이라 되메우지 않아도 맞다). */
ALTER TABLE equip_catalog ADD COLUMN IF NOT EXISTS kind TEXT;  -- '' | 'equip' | 'graphic'

/* 신청순 번호 — 참가 신청을 받은 순서다. 프로그램북 순번(book_order)과는 다르다.
   도록 번호는 지면 사정으로 바뀌고(서울대·분당서울대를 44/45로 나눈 것처럼),
   신청순은 사실 기록이라 바뀌지 않는다. 그래서 한 칸에 담지 않는다. */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS apply_order TEXT;

/* ══════════════════════════════════════════════════════════════
   exhibitor_apps — 신청서 접수 이력

   전에는 접수일 칸이 하나(exhibitors.app_received_at)였다. 그런데 기업은
   신청서를 한 번만 보내지 않는다 — 프로그램북 소개글을 고쳐 다시 보내고,
   전시패스를 더 달라고 메일 본문으로 알려 오고, 의자를 빼달라고 전화한다.
   칸이 하나라 덮어쓰면 최초 접수일이 사라지고, 안 고치면 변경이 안 남는다.
   실제로 변경 이력이 품목 비고에 손으로 적혀 있었다("2026-08-25 추가 신청").

   그래서 접수를 줄로 쌓는다. 파일로 온 것만이 아니라 메일·유선으로 받은
   변경도 같은 표에 한 줄이다 — 경로가 달라도 접수는 접수고, "8/28 통화로
   의자 2개 추가"가 근거로 남아야 한다.

   원본 파일은 여기 담지 않는다. 신청서는 원드라이브에 모여 있고 폴더가 곧
   접수 기록이라(같은 기업 파일이 둘이면 두 번 받은 것) 파일명만 적어 두고
   폴더를 훑어 채운다(db/oneoff/import-apply-files.js).
══════════════════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS exhibitor_apps (
  id           TEXT PRIMARY KEY,   -- XA-xxxxx
  exhibitor_id TEXT,
  seq          TEXT,   -- 몇 차 접수인가 (1, 2, 3 …)
  received_at  TEXT,   -- 받은 날
  channel      TEXT,   -- 신청서 | 메일 | 유선 | 현장
  kind         TEXT,   -- 최초 | 변경 | 취소
  reason       TEXT,   -- 왜 다시 받았나 (프북 수정 · 전시패스 추가 …)
  file_name    TEXT,   -- 원드라이브 파일명 (파일로 왔을 때만)
  complete     TEXT,   -- 'yes' | 'no' | ''  필수정보 완비
  missing      TEXT,   -- 누락 항목
  -- 비어 있으면 "아직 반영 중". 이 동안 고친 품목이 이 접수 건에 달린다.
  handled_at   TEXT,
  handler      TEXT,
  summary      TEXT,   -- 무엇이 달라졌나 (반영을 닫을 때 자동으로 만든다)
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitor_apps_exh ON exhibitor_apps(exhibitor_id);

/* 품목이 어느 접수 건으로 들어왔고 무엇이 바뀌었나.
   취소를 진짜 삭제로 하면 이미 나간 인보이스가 왜 그 금액이었는지 설명할 수
   없다. voided_at으로 내리면 발주·정산·대장에서는 빠지고 이력은 남는다. */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS app_id      TEXT;
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS change_kind TEXT;  -- 추가 | 변경 | 취소
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS prev_qty    TEXT;
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS prev_amount TEXT;
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS voided_at   TEXT;

/* ── 독립부스 도면 검토 ──
   자체 시공(Self-Construction)은 부스를 업체가 직접 짓는다. 그래서 시공사
   연락처만 있으면 될 것 같지만, 실제로는 "무엇을 지을 것인가"도 우리가 본다 —
   높이 제한, 인접 부스 가림, 통로 침범, 소방 규정. 도면을 받아 확인하고 고쳐
   달라고 하는 일이 2026 KIC만 18곳에서 벌어진다.

   그런데 그 과정을 적을 자리가 없어서 메일과 메신저로 흩어졌다. 받았는지,
   봤는지, 뭐라고 했는지를 남긴다. 오간 말은 새 표를 만들지 않고 문의·기록
   (exhibitor_logs, category='부스도면')에 담는다 — 그래픽 피드백과 같은 이유로,
   이 기업과 무슨 얘기가 오갔나를 두 군데서 보지 않게. */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS booth_design_received_at TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS booth_design_checked_at  TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS booth_design_result      TEXT;  -- 'ok'(적합) | 'fix'(수정 필요) | ''
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS booth_design_note        TEXT;  -- 확인 결과 메모
-- 독립부스 시공사는 호텔에 작업신고서를 내야 반입·시공이 된다. 안 낸 곳을 현장
-- 전에 골라 독촉하려고 낸 날짜를 적는다(빈 칸 = 아직).
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS work_report_at TEXT;

/* ── 청구 부스 수 ──
   실제 참가 부스 수(booth_qty)와 청구하는 부스 수가 다른 기업이 있다(6부스 참가·4부스 청구).
   billed_booth_qty가 비면 «실제와 같음». booth_qty_note는 차이 사유. */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS billed_booth_qty TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS booth_qty_note   TEXT;

/* ── 인보이스·세금계산서·입금 직접 체크 ──
   진행 탭에서 ✓+날짜로 직접 체크한 날(빈 칸 = 체크 없음). 정산 기록이 있으면 화면은 기록 날짜를 먼저 쓴다.
   미수금·재촉은 이 칸을 보지 않는다 (2026-12-11, db/migrations/add-exhibitor-done-dates.js) */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS invoice_done_at TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS tax_done_at     TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS payment_done_at TEXT;

/* ── 공동 부스 ──
   한 부스를 두 기관이 나눠 쓰는 일이 있다(2026 KIC 부스 39 — 서울대학교병원과
   분당서울대학교병원). 기업은 둘이지만 부스는 하나다. 그런데 각각 booth_qty=1로
   적혀 있어서 부스 수가 2로 세어졌다 — 주최사 보고에 나가는 숫자가 한 칸 늘고,
   조립부스 발주도 한 벌 더 잡힌다.

   기업 수는 그대로 둔다. 초청·등록·정산은 기업 단위로 움직이고, 실제로 두
   기관이 각자 담당자를 두고 비용을 나눠 낸다. 부스 수에서만 뺀다.

   어느 쪽을 뺄지는 사람이 정한다 — 부스를 대표해 신청한 쪽이 남고 나머지가
   빠지는데, 그건 데이터로 알 수 없다. */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS booth_shared TEXT;  -- 'yes'(부스 수 집계에서 제외) | ''
-- 참가 범위. 모기업 부스에 이름만 올리는 자회사처럼, 프로그램북 말고는
-- 주고받을 게 없는 참가가 있다. 그런 곳을 일반 참가와 같은 체크리스트에 세우면
-- 매뉴얼·신청서·인보이스·입금이 영영 미완료로 남아 "몇 곳 남았나"가 늘 틀린다.
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS scope TEXT;         -- ''(전체) | 'book'(프로그램북만)
-- 기본 제공 시공. 추가 발주와 달리 계약에 이미 들어 있어 돈을 더 받지 않는다.
-- 기본부스(Octanium)는 간판명을 받아 우리가 만들고, 블록·라이팅 부스는 디자인을
-- 받아 우리가 출력·시공한다. 무엇을 받는지는 부스 타입이 정하므로 따로 적지 않는다.
-- 도록에 실을 이름. CRM의 기업명과 다를 수 있다 — CRM은 우리가 찾기 좋게 줄여
-- 부르는 이름이고(㈜씨엔알리서치), 도록에 나가는 건 신청서에 적어 보낸 정식
-- 표기다. 간판명도 이 이름을 쓴다.
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_name_ko TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS book_name_en TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS fascia_name TEXT;   -- 간판에 넣을 상호(비우면 도록 이름)
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS base_recv_at TEXT;  -- 간판명 확정 / 디자인 수령
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS base_done_at TEXT;  -- 간판 제작 / 출력 완료
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS base_note TEXT;
-- 누구의 부스에 얹혔는지. 부스 번호만 같게 적어 두면 왜 같은지 알 수 없다.
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS host_key TEXT;      -- 대표 기업의 company_key

/* ══════════════════════════════════════════════════════════════
   세금계산서 1:N 전환

   exhibitors에 tax_stage/tax_sent_at/tax_amount 한 칸씩만 있었는데, 실제로는
   부스+비품 따로 한 장, 그래픽 나중에 한 장처럼 나눠 발행하는 일이 있고
   (exhibitor_invoices가 이미 1:N인 이유와 같다), 통화·금액을 잘못 적어 다시
   발행하는 일도 있다. 한 칸으로는 두 번째 건을 적을 곳이 없어 그때마다 첫
   건을 덮어써서 이력이 사라졌다.

   exhibitor_invoices와 같은 모양으로 1:N 테이블을 두고, 진행 단계(요청→재무팀
   →발행완료)는 인보이스에 없던 것이라 stage 계열 칼럼을 그대로 옮긴다.
   무효 처리도 인보이스와 같은 이유로 둔다(지우면 왜 두 장인지 설명이 안 된다).

   기존 값은 옮기고 exhibitors의 옛 칸은 지운다 — 담당자 정보(tax_contact_*)는
   기업당 한 명이라 그대로 둔다. */
CREATE TABLE IF NOT EXISTS exhibitor_tax_invoices (
  id            TEXT PRIMARY KEY,   -- XT-xxxxx
  exhibitor_id  TEXT,
  title         TEXT,
  stage         TEXT,   -- '' | 'requested'(기업요청) | 'to_finance'(재무팀요청) | 'done'(발행완료)
  requested_at  TEXT,
  to_finance_at TEXT,
  sent_at       TEXT,   -- 발행 완료일
  amount        TEXT,
  currency      TEXT,   -- 'KRW' | 'USD' (비우면 KRW)
  status        TEXT,   -- '' (유효) | 'void' (취소·수정 발행됨 — 잘못 발행해 다시 낸 경우)
  void_note     TEXT,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS idx_exhibitor_tax_invoices_exh ON exhibitor_tax_invoices(exhibitor_id);

-- 기존 1건짜리 값을 옮긴다(하나라도 값이 있는 기업만). id를 exhibitor_id에서
-- 고정 유도해 두 번 실행해도 같은 행에 부딪혀 중복이 생기지 않는다.
INSERT INTO exhibitor_tax_invoices (id, exhibitor_id, title, stage, requested_at, to_finance_at, sent_at, amount, currency, status)
SELECT 'XT-' || id, id, '세금계산서', tax_stage, tax_requested_at, tax_to_finance_at, tax_sent_at, tax_amount, 'KRW', ''
  FROM exhibitors
 WHERE COALESCE(tax_stage,'') <> '' OR COALESCE(tax_sent_at,'') <> '' OR COALESCE(tax_amount,'') <> ''
    OR COALESCE(tax_requested_at,'') <> '' OR COALESCE(tax_to_finance_at,'') <> ''
ON CONFLICT (id) DO NOTHING;

ALTER TABLE exhibitors DROP COLUMN IF EXISTS tax_stage;
ALTER TABLE exhibitors DROP COLUMN IF EXISTS tax_sent_at;
ALTER TABLE exhibitors DROP COLUMN IF EXISTS tax_amount;
ALTER TABLE exhibitors DROP COLUMN IF EXISTS tax_requested_at;
ALTER TABLE exhibitors DROP COLUMN IF EXISTS tax_to_finance_at;

-- ══════════════════════════════════════════
--  컨퍼런스 · 연사 관리
--
--  사람은 한 줄(speakers), 발표는 배정 줄(session_speakers)이다. 한 연사가
--  기조발표를 하고 오후 패널에도 앉는 일이 흔한데, 한 줄에 다 넣으면 그 사람을
--  두 줄 만들어야 하고 연사료·계좌·동의서가 두 벌이 된다.
--
--  일자·시간·트랙은 세션(conf_sessions)에만 둔다. 배정 줄마다 적으면 같은
--  세션의 시간이 사람마다 갈린다.
--
--  역할은 사람이 아니라 «그 세션의 그 자리»에 붙는다 — 그래서 배정 줄에 있다.
--  그 역할이 무엇을 받아야 하는지를 정한다(constants.js SPEAKER_ROLES).
-- ══════════════════════════════════════════

-- 세션 하나. 일자·시간·트랙의 정본.
CREATE TABLE IF NOT EXISTS conf_sessions (
  id        TEXT PRIMARY KEY,
  event_id  TEXT,
  seq       TEXT,
  title_ko  TEXT,
  title_en  TEXT,
  date      TEXT,
  start_at  TEXT,   -- 'HH:MM'
  end_at    TEXT,
  track     TEXT,
  room      TEXT,
  note      TEXT
);

-- 연사 한 명 × 행사 하나. 사람에 붙는 모든 것.
-- 성명·소속·직함은 contacts에서 읽는다(contact_id) — 베껴 두면 마스터DB에서
-- 고쳐도 여기는 옛 값으로 남는다. name_snapshot은 연결이 끊겼을 때의 대비다.
CREATE TABLE IF NOT EXISTS speakers (
  id            TEXT PRIMARY KEY,
  event_id      TEXT,
  contact_id    TEXT,
  name_snapshot TEXT,
  -- 영문 성명. 프로그램북·명찰·현장 안내가 국·영문을 나눠 쓰고, 해외 연사는
  -- 영문만 오고 국내 연사는 둘 다 온다. 한 칸에 몰면 영문판에서 다시 갈라야 한다.
  name_en       TEXT,
  -- 소속·직함은 «발표 당시»의 것이다. 사람이 이직하면 마스터DB는 바뀌어야
  -- 맞지만 작년 프로그램북의 소속은 그대로여야 한다 — 원래 다른 값이라
  -- 연락처에서 끌어와 여기에 굳힌다.
  org_ko        TEXT,
  org_en        TEXT,
  title_ko      TEXT,
  title_en      TEXT,
  -- 국적과 거주지는 다를 수 있고, 다를 때가 문제다. 한국 국적이지만 해외에
  -- 사는 연사는 연사료·항공을 거주지 기준으로 줄 수도 있다 — 행사마다 다르다.
  -- 한 칸에 «국가»만 두면 항공 잡는 사람은 거주지로, 정산하는 사람은 국적으로
  -- 읽는다. 어느 쪽 기준인지는 pay_basis에 적는다.
  nationality       TEXT,
  residence_country TEXT,
  pay_basis         TEXT,   -- 'residence' | 'nationality' | ''

  status        TEXT,   -- 섭외중 | 확정 | 취소 | 보류
  lang_pref     TEXT,   -- 'both' | 'en'   국가로 짐작하지 않는다
  note          TEXT,
  updated_at    TEXT,

  -- 섭외 · 프로필
  invite_sent_at      TEXT,
  invite_replied_at   TEXT,
  reply_auto          TEXT,   -- 'yes' = 받은 메일로 자동 체크한 회신, 대시보드에서 참석·불참 확인 전
  -- 보낸 것도 적는다. 일의 절반은 «무엇을 보냈나»다 — 보낸 걸 모르면
  -- 안 보내고 기다리거나 보낸 걸 또 보낸다.
  guide_sent_at       TEXT,   -- 가이드라인
  form_sent_at        TEXT,   -- 프로필 양식
  reminded_at         TEXT,   -- 마지막 독촉
  confirmed_at        TEXT,   -- 참가 확정
  -- 프로필은 넷으로 나눠 받는다. 한 칸에 몰아 받으면 프로그램북을 만들 때
  -- 사람이 다시 잘라야 하고, 자르는 기준이 매번 달라진다.
  bio_profile_ko      TEXT,   -- Professional Profile (한 문단 소개)
  bio_profile_en      TEXT,
  bio_pro_ko          TEXT,   -- Professional experience
  bio_pro_en          TEXT,
  bio_work_ko         TEXT,   -- Working experience
  bio_work_en         TEXT,
  bio_edu_ko          TEXT,   -- Education
  bio_edu_en          TEXT,
  bio_awards_ko       TEXT,   -- Awards & Recognitions
  bio_awards_en       TEXT,
  bio_credentials_ko  TEXT,   -- 자격·면허 (RA, AIA, LEED AP …) 이름 옆에 붙는다
  bio_credentials_en  TEXT,
  bio_teaching_ko     TEXT,   -- 강의·교육
  bio_teaching_en     TEXT,
  bio_affil_ko        TEXT,   -- 학회·공직
  bio_affil_en        TEXT,
  bio_pubs_ko         TEXT,   -- 출판·전시
  bio_pubs_en         TEXT,
  -- 구사 언어. lang_pref와 다르다 — lang_pref는 «우리가 어느 언어로 받나»이고
  -- 이쪽은 «이 사람이 무슨 말을 하나»다(통역을 붙일지 정할 때 본다).
  languages           TEXT,
  -- CV 원본. 4쪽짜리를 칸으로 다 쪼개지 않고, 프로그램북에 나가는 것만 칸으로
  -- 두고 나머지는 원본을 보관한다.
  cv_file             TEXT,
  cv_received_at      TEXT,
  profile_received_at TEXT,
  photo_file          TEXT,
  photo_received_at   TEXT,

  -- 연사료. 원천징수는 칸만 두고 계산하지 않는다(나중에 붙인다).
  fee_amount   TEXT,
  fee_currency TEXT,
  fee_tax_type TEXT,
  fee_paid_at  TEXT,
  fee_note     TEXT,

  -- 숙박
  stay_hotel     TEXT,
  stay_in        TEXT,
  stay_out       TEXT,
  stay_room_type TEXT,
  stay_booked    TEXT,   -- 'yes' | ''
  stay_note      TEXT,

  -- 항공. 오는 편과 가는 편이 따로다.
  air_route       TEXT,
  air_in_flight   TEXT,
  air_in_at       TEXT,
  air_out_flight  TEXT,
  air_out_at      TEXT,
  air_class       TEXT,
  air_ticketed_at TEXT,
  air_note        TEXT,

  -- 개인정보 제공 동의. 다섯 갈래로 따로 받는다 — 하나로 묶으면
  -- "사진은 안 됩니다"라는 연사를 담을 칸이 없다. 'yes' | 'no' | ''
  consent_basic    TEXT,
  consent_photo    TEXT,
  consent_abstract TEXT,
  consent_slides   TEXT,
  consent_video    TEXT,
  consent_at       TEXT,
  consent_file     TEXT,
  consent_note     TEXT,
  gala_rsvp        TEXT,   -- 갈라디너 'yes' | 'no' | ''
  -- 행사 뒤 발표 영상 게재 동의(홈페이지·교육 자료). 'yes' | 'no' | ''. add-speaker-video-publish.js
  video_publish    TEXT,
  video_publish_at TEXT,

  -- 여권은 스캔만 받는다. 번호·만료일을 칸으로 두지 않는 것이 가장 안전하다.
  passport_file        TEXT,
  passport_received_at TEXT,

  -- 계좌. 화면에서 마스킹하고 펼쳐 본 것을 activity_log에 남긴다.
  bank_holder  TEXT,
  bank_name    TEXT,
  bank_account TEXT,
  bank_swift   TEXT,
  bank_iban    TEXT,
  bank_country TEXT,
  bank_address TEXT,
  -- KIC 양식(Appendix 4)에 있는 나머지 칸. add-speaker-bank-kic.js
  bank_holder_address TEXT,
  bank_holder_postal  TEXT,
  bank_branch         TEXT,
  bank_iban_kind      TEXT,   -- 'ABA' | 'IBAN' | ''
  bank_code           TEXT,   -- Sort Code · BSB · CC 등
  bank_note           TEXT,
  bank_first_name     TEXT,   -- 여권 표기 그대로
  bank_last_name      TEXT,
  bank_form_file      TEXT,   -- 받은 Word 양식 파일명
  bank_form_received_at TEXT,
  -- 국내 연사(국적·거주지 한국)는 신분증·통장사본만 받는다
  id_card_file          TEXT,
  id_card_received_at   TEXT,
  bankbook_file         TEXT,
  bankbook_received_at  TEXT,
  bank_mode             TEXT,   -- '' 자동(국적·거주지 둘 다 한국이면 국내) | 'domestic' | 'overseas'
  -- 지난 행사에서 약력·사진·CV를 가져왔으면 어디서(행사 key, 쉼표로) 언제 가져왔나.
  -- 받은 날짜는 옮기지 않는다 — 연사가 맞다고 확인할 때 찍는다. add-speaker-reuse.js
  reuse_from            TEXT,
  reused_at             TEXT
);

-- 배정 한 줄 = 세션 × 사람 × 역할. 발제 정보가 여기 붙는다.
-- 좌장·사회는 발제 칸이 비어 있고 화면이 요구하지도 않는다.
CREATE TABLE IF NOT EXISTS session_speakers (
  id         TEXT PRIMARY KEY,
  event_id   TEXT,
  session_id TEXT,
  speaker_id TEXT,
  seq        TEXT,
  role       TEXT,   -- code_lists.speaker_role
  lang       TEXT,
  -- 세션 안에서 이 사람이 올라가는 시각. 사람이 아니라 배정에 붙는다 —
  -- 한 사람이 두 세션에서 발표하면 시간도 둘이다.
  start_at      TEXT,
  end_at        TEXT,
  duration_min TEXT,
  -- 발제에 붙는 것들. 사람이 아니라 배정에 붙는다 — 한 사람이 두 세션에서
  -- 발표하면 키워드도 형식도 다르다.
  keywords      TEXT,   -- 프로그램북 색인·트랙 배정에 쓴다
  talk_format   TEXT,   -- 예: 15분 발표 + 라운드테이블
  discussion    TEXT,   -- 라운드테이블 논의 주제

  title_ko    TEXT,
  title_en    TEXT,
  abstract_ko TEXT,
  abstract_en TEXT,
  abstract_received_at TEXT,

  slides_file        TEXT,
  slides_received_at TEXT,
  slides_version     TEXT,

  note TEXT,
  -- 공동 발표: 주 발표자의 배정 id. 시간·발제·초록·자료는 그 줄에만 적는다
  lead_id    TEXT
);

-- 연사 건마다 연락 상대를 줄로. 본인도 한 줄이다.
-- 실무진에게 보내고 연사를 참조에 넣는 것이 기본 모양이라, 발송 자리를 갖는다.
CREATE TABLE IF NOT EXISTS speaker_contacts (
  id         TEXT PRIMARY KEY,
  speaker_id TEXT,
  contact_id TEXT,
  name       TEXT,
  email      TEXT,
  phone      TEXT,
  kind       TEXT,   -- 본인 | 실무진 | 비서 | 기타
  send       TEXT,   -- 'to' 받는 사람 | 'cc' 참조 | '' 보내지 않음
  note       TEXT
);

-- 주고받은 것. exhibitor_logs와 같은 칸 구성 — 메일을 보내면 한 줄 쌓인다.
CREATE TABLE IF NOT EXISTS speaker_logs (
  id           TEXT PRIMARY KEY,
  speaker_id   TEXT,
  kind         TEXT,
  ts           TEXT,
  direction    TEXT,
  channel      TEXT,
  counterpart  TEXT,
  category     TEXT,
  subject      TEXT,
  body         TEXT,
  answered_at  TEXT,
  answer       TEXT,
  status       TEXT,
  author_email TEXT,
  author_name  TEXT,
  read_at      TEXT,   -- 받은 메일을 처음 펼쳐 본 시각 (비면 안 읽음)
  read_by      TEXT
);

CREATE INDEX IF NOT EXISTS idx_speakers_event      ON speakers(event_id);
CREATE INDEX IF NOT EXISTS idx_conf_sessions_event ON conf_sessions(event_id);
CREATE INDEX IF NOT EXISTS idx_sess_sp_session     ON session_speakers(session_id);
CREATE INDEX IF NOT EXISTS idx_sess_sp_speaker     ON session_speakers(speaker_id);
CREATE INDEX IF NOT EXISTS idx_sp_contacts_speaker ON speaker_contacts(speaker_id);
CREATE INDEX IF NOT EXISTS idx_sp_logs_speaker     ON speaker_logs(speaker_id);

-- 정산에서 직접 고친 금액 항목 — 신청서 회차를 거치지 않은 변경이다.
-- 기업이 엑스렌탈과 직접 주고받아 바뀌는 일이 있고, 그건 신청서를 안 거친다.
-- 무엇을 얼마에서 얼마로 고쳤는지는 활동 기록에 남는다(한 줄이 여러 번 바뀐다).
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS edited_at TEXT;
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS edited_by TEXT;

-- 활동 로그가 가리키는 곳(기업·연락처·세션 …). JSON 한 덩어리로 둔다 —
-- 칸을 kind/id/tab/field로 쪼개 두면 가리키는 대상이 늘 때마다 칸을 또 만들게 된다.
ALTER TABLE activity_log ADD COLUMN IF NOT EXISTS link TEXT;

-- ══════════════════════════════════════════════════════════════
-- 지켜보는 폴더 — OneDrive에 파일이 들어오면 여기에 한 줄이 쌓인다
--
-- 폴더를 훑는 일은 PC(Chrome·Edge)에서만 된다. 브라우저가 임의 경로를 읽지
-- 못하기 때문이다. 그래서 훑은 결과를 여기 남겨 둔다 — 그래야 휴대폰에서도
-- 무엇이 들어왔는지, 누가 확인했는지 볼 수 있다.
--
-- 폴더 손잡이(FileSystemDirectoryHandle) 자체는 여기 못 넣는다. 객체라서
-- 브라우저의 IndexedDB에만 산다. 여기 있는 건 "무슨 폴더를 지켜보기로 했나"
-- 라는 약속과, 훑어서 본 파일 목록이다.
CREATE TABLE IF NOT EXISTS watch_folders (
  id          TEXT PRIMARY KEY,
  event_id    TEXT,
  name        TEXT,          -- 화면에 쓰는 이름 (로고, 그래픽 …)
  path_hint   TEXT,          -- 사람이 찾아갈 수 있게 적어 두는 실제 경로
  note        TEXT,
  active      TEXT,
  sort_order  INTEGER,
  scanned_at  TEXT,          -- 마지막으로 훑은 시각
  scanned_by  TEXT,
  created_at  TEXT,
  part        TEXT           -- 'exh'(전시) | 'conf'(연사). 비어 있으면 전시
);

-- 훑어서 본 파일 한 개. 사라진 파일은 지우지 않고 gone_at을 적는다 —
-- 확인했던 파일이 조용히 없어지면 그 사실 자체가 봐야 할 일이다.
CREATE TABLE IF NOT EXISTS watch_files (
  id           TEXT PRIMARY KEY,
  folder_id    TEXT,
  event_id     TEXT,
  rel_path     TEXT,         -- 폴더 안에서의 경로 (하위 폴더 포함)
  name         TEXT,
  size         TEXT,
  mtime        TEXT,         -- 파일의 수정 시각 — 이게 바뀌면 «바뀐 파일»
  first_seen_at TEXT,
  changed_at   TEXT,         -- 내용이 바뀐 걸 마지막으로 본 시각
  gone_at      TEXT,
  checked_at   TEXT,         -- 담당자가 확인한 시각. mtime이 바뀌면 비운다
  checked_by   TEXT,
  note         TEXT
);

CREATE INDEX IF NOT EXISTS idx_watch_files_folder ON watch_files(folder_id);
CREATE INDEX IF NOT EXISTS idx_watch_files_event  ON watch_files(event_id);

/* ── 연락처 자유 메모 세 칸 ──
   업로드 파일에는 기본 항목으로 떨어지지 않는 열이 섞여 온다(AIA Number,
   Board Member, Membership Type …). 매핑하지 않으면 버려지고, 기존 «메모»에
   넣으면 그건 소속 기업의 메모라 같은 회사 사람끼리 서로의 값을 덮어썼다.
   memo1/2/3은 연락처 자신에게 붙는 칸이라 사람마다 다른 값을 가질 수 있다. */
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS memo1 TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS memo2 TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS memo3 TEXT;

/* 경칭(Mr./Dr./Prof.)은 메모가 아니라 제 칸에 둔다 — 영문 메일 호칭에 그대로
   쓰이는 값이라 자유 메모에 섞어두면 치환할 수가 없다. */
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS prefix TEXT;

/* ── 기업의 취급 품목 ──
   «전시품목»은 연락처에만 있었는데, 그건 사람이 아니라 회사에 붙는 값이다.
   담당자를 아직 못 찾은 회사는 적어 둘 데가 없어 명단의 품목 열이 버려졌다.
   섹터가 «고르는 값»이라면 이쪽은 «적는 값»이다 — 열일곱 개로 좁힌 뒤
   «통역시스템»으로 다시 찾는 두 단계가 그래서 가능해진다. */
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS products TEXT;

/* ── 기업의 대표 전화·메일 ──
   담당자 이름 없이 대표번호만 적힌 줄이 명단에 106개 있었다. 이름이 없으면
   연락처로 만들 수 없고(업로드도 그런 줄은 사람으로 만들지 않는다), 버리면
   전화 한 통이면 담당자를 알아낼 수 있는 곳을 통째로 잃는다.
   대표번호는 원래 사람이 아니라 회사의 것이다. */
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS email TEXT;

/* ── 참가 확정 ──
   행사에 «건다»는 것과 «온다»는 것은 다른 일인데 한 칸에 섞여 있었다.
   그래서 아직 열리지도 않은 행사가 109명이 참가한 것처럼 보였다.

   역할(연사·바이어·전시참가기업)로 가르면 안 된다 — 그건 «무엇으로»지
   «왔느냐»가 아니다. 바이어였다가 참가자가 되는 게 아니라, 바이어인 채로
   확정되는 것이다. 그래서 칸을 따로 둔다.

   비어 있으면 타겟(부를 후보), 날짜가 적혀 있으면 그날 참가가 확정됐다는 뜻. */
ALTER TABLE participations ADD COLUMN IF NOT EXISTS confirmed_at TEXT;
CREATE INDEX IF NOT EXISTS idx_parts_confirmed ON participations(confirmed_at);

/* ── 행사의 분야 ──
   마스터DB는 한 행사의 명단이 아니라 여러 행사에 걸쳐 쓰는 사람 창고다.
   그래서 «이 사람이 어떤 분야의 행사에 왔었나»가 다음 행사에 부를 사람을
   고르는 근거가 된다 — 건축 행사를 준비하며 건축 행사에 왔던 사람을 찾는다.

   그런데 행사에는 분야를 적을 칸이 없어서 그걸 알 길이 없었다. 기업의
   섹터로 짐작할 수는 있지만 그건 «그 회사가 무슨 일을 하나»지 «어떤 자리에
   왔었나»가 아니다. 대학 교수는 건축 행사에도 바이오 행사에도 온다.

   값은 DOMAINS의 id다(settings.domains). 한 행사가 두 분야에 걸치면
   섹터와 같은 방식으로 파이프로 잇는다. */
ALTER TABLE events ADD COLUMN IF NOT EXISTS domain TEXT;
-- 영문 행사명 — 해외 연사·참가사에게 가는 영문 메일·엑셀이 한글 행사명을 쓰지 않게 (2026-10-07)
ALTER TABLE events ADD COLUMN IF NOT EXISTS name_en TEXT;
-- 국내 연사료 세율(3.3/8.8) — 정산 화면에서 고른다. 비면 3.3%
ALTER TABLE events ADD COLUMN IF NOT EXISTS dom_tax_rate TEXT;

/* 부스 타입에 딸려 오는 기본 제공 품목 — 매뉴얼에만 있던 걸 데이터로 옮긴다.
   JSON 배열: [{cat, code, name, qty}, …]. 부스 타입은 행사별이라 품목도 함께
   행사별로 갈린다. */
ALTER TABLE code_lists ADD COLUMN IF NOT EXISTS included TEXT;

/* 이 항목이 어디서 왔나 — '' 사람이 넣은 것, 'booth' 부스 타입이 깔아 준 것.
   부스를 바꿀 때 깔아 준 것만 갈아끼우고, 기업이 자체로 신청한 추가 비품은
   그대로 둔다. 구분이 없으면 부스 한 번 바꿀 때마다 신청 내역이 날아간다. */
ALTER TABLE exhibitor_items ADD COLUMN IF NOT EXISTS origin TEXT;

/* 정산 경고를 «확인함»으로 덮어 둔 표시 — 확인한 시점의 숫자를 함께 담는다.
   그 뒤 금액이나 접수가 또 바뀌면 값이 달라져 경고가 스스로 되살아난다. */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS gap_ack TEXT;
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS reissue_ack TEXT;

/* ── 기업의 주소·회사소개 ──
   프로그램북 원고(exhibitors.book_*)에만 있던 값인데 행사가 아니라 회사에
   붙는다. 행사마다 다시 받지 않게 기업 DB에 정본을 둔다(db/migrations/add-org-profile.js). */
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS intro   TEXT;

/* ── 독립부스 시공사를 기업 DB에 잇는다 ──
   builder는 적힌 이름 그대로 두고, 기업 DB의 벤더시공사 행을 따로 가리킨다.
   그래야 «이 시공사가 어느 부스를 지었나»를 행사를 넘어 찾을 수 있다
   (db/oneoff/import-builders.js). */
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS builder_org_id TEXT;

-- 세션 종류. 비어 있으면 발표 세션이고, break·lunch·dinner는 커피 브레이크·
-- 런치·갈라 디너다. 식사·휴식도 프로그램북 시간표에 한 줄로 나가야 하지만
-- 연사를 배정할 자리는 아니다 — 그래서 세션과 같은 표에 두고 종류로 가른다.
ALTER TABLE conf_sessions ADD COLUMN IF NOT EXISTS kind TEXT;

/* ── 전체 품목표 ──
   품목은 전체 품목표(event_id = '') 하나에서 이름·규격·기본 단가를 관리하고,
   행사는 그중 쓸 품목을 골라 사본을 만든 뒤 그 행사 단가만 고친다. 사본이
   어느 품목에서 왔는지가 base_id다. 신청 내역(catalog_id)은 지금처럼 행사 사본을
   가리킨다 — 지난 행사의 단가가 그대로 남아야 옛 주문 금액이 바뀌지 않는다. */
ALTER TABLE equip_catalog ADD COLUMN IF NOT EXISTS base_id TEXT;

/* ── 메일 기본 첨부 ──
   연사 연락 단계마다 붙여 보낼 가이드·양식 파일. 매번 PC에서 찾아 붙이면
   행사마다 다른 판을 붙이는 실수가 난다. 내용은 base64로 둔다(파일당 3MB).
   routes/mail.js가 처음 쓸 때 만들기도 한다. */
CREATE TABLE IF NOT EXISTS mail_files (
  id TEXT PRIMARY KEY, event_id TEXT, step TEXT, filename TEXT, content_type TEXT,
  size INTEGER, data TEXT, created_at TEXT, author_email TEXT
);

-- 메일 원문 위치·주인 없는 메일 (2026-10-08) — routes/mail.js ensureExtra가 처음 쓸 때 만든다
-- mail_box·mail_uid: 그 기록이 메일함의 어느 메일인지(«원문 보기»가 그때 가져온다, 저장하지 않는다)
ALTER TABLE speaker_logs   ADD COLUMN IF NOT EXISTS mail_box TEXT;
ALTER TABLE speaker_logs   ADD COLUMN IF NOT EXISTS mail_uid TEXT;
ALTER TABLE exhibitor_logs ADD COLUMN IF NOT EXISTS mail_box TEXT;
ALTER TABLE exhibitor_logs ADD COLUMN IF NOT EXISTS mail_uid TEXT;
ALTER TABLE event_mailboxes ADD COLUMN IF NOT EXISTS ignore_domains TEXT;   -- «이 도메인 늘 무시»
-- 아는 사람과 주소가 안 맞은 받은 메일 — 사람이 연결하거나 무시하기 전까지 어디에도 붙지 않는다
CREATE TABLE IF NOT EXISTS mail_unassigned (
  id TEXT PRIMARY KEY, event_id TEXT, mail_box TEXT, mail_uid TEXT, ts TEXT,
  from_addr TEXT, from_name TEXT, subject TEXT, body TEXT, warnings TEXT,   -- warnings: JSON 배열(경고 문구)
  status TEXT,          -- new | linked | ignored
  linked_t TEXT, linked_id TEXT, created_at TEXT, handled_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_unassigned_uniq ON mail_unassigned (event_id, mail_box, mail_uid);
-- 받는 사람·참조 — JSON [{name,addr}]. 직원이 회사 계정(@13100m.net)으로 보내며 행사 메일함을 참조로 건 메일은
-- 보낸 사람이 아니라 이게 상대다(2026-12-07, db/migrations/add-mail-unassigned-to.js)
ALTER TABLE mail_unassigned ADD COLUMN IF NOT EXISTS to_addrs TEXT;
ALTER TABLE mail_unassigned ADD COLUMN IF NOT EXISTS cc_addrs TEXT;
-- 메일 분류·스레드 링크 (2026-12-23, db/migrations/add-mail-tag-thread.js) — 메일 1통 = 기록 줄 1개라 그 줄에만 둔다
-- mail_tag: 불참·취소·세금계산서·협찬·문의·반송 중 하나. category(받은 메일·회신·직원 발송·⚠ 확인)는 가져오기 칸이라 따로 둔다
-- thread_url: 행사 공용 메일함 스레드 링크(화면은 https·메일 서비스 주소만 «스레드 열기»로 연다 — js/shared/mail/mail-thread.js)
ALTER TABLE exhibitor_logs  ADD COLUMN IF NOT EXISTS mail_tag TEXT;
ALTER TABLE exhibitor_logs  ADD COLUMN IF NOT EXISTS thread_url TEXT;
ALTER TABLE speaker_logs    ADD COLUMN IF NOT EXISTS mail_tag TEXT;
ALTER TABLE speaker_logs    ADD COLUMN IF NOT EXISTS thread_url TEXT;
ALTER TABLE mail_unassigned ADD COLUMN IF NOT EXISTS mail_tag TEXT;
ALTER TABLE mail_unassigned ADD COLUMN IF NOT EXISTS thread_url TEXT;

/* ══════════════════════════════════════════════════════════════
   컨택 — TM/DM 차수 (2026-10-08)

   전시 참가 독려·주선신청 안내처럼 수백 곳에 차수를 정해 전화·메일을 돌리는
   일이다. 엑셀에서는 «TM일자/TM내용» 칸이 오른쪽으로 계속 늘어났고, 한 칸에
   «계인_부재중 1106 / 예지_부재중_1324»처럼 누가·몇 시에·어떻게 됐는지를 손으로
   적었다. 그 한 번 한 번을 줄로 쌓는다.

     contact_rounds     차수 — «2차 TM · 주선신청 안내». 행사마다 여러 개
     round_members      차수의 명단 한 줄 = 기업 하나. 주의사항·다음 연락일·목표 달성
     contact_attempts   한 번 걸고 한 번 보낸 기록. 사람(contact_id)에 붙는다

   협의 보드(crm_targets)와는 따로다 — 그쪽은 몇 번 만나 결정되는 소수의 건이다.
══════════════════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS contact_rounds (
  id             TEXT PRIMARY KEY,   -- CR-xxxxx
  event_id       TEXT,
  name           TEXT,   -- 2차 TM · 주선신청 안내
  channel        TEXT,   -- TM | DM | 문자 (기본 채널 — 기록마다 바꿀 수 있다)
  purpose        TEXT,   -- 무엇을 안내하나
  goal           TEXT,   -- 목표: 주선신청 · FCA 등록 …
  date_from      TEXT,
  date_to        TEXT,
  noanswer_limit TEXT,   -- 부재중이 이만큼 이어지면 «DM으로 넘길까요?»
  status         TEXT,   -- open | closed
  note           TEXT,
  created_at     TEXT,
  created_by     TEXT
);
CREATE INDEX IF NOT EXISTS idx_contact_rounds_ev ON contact_rounds(event_id);

CREATE TABLE IF NOT EXISTS round_members (
  id            TEXT PRIMARY KEY,   -- RM-xxxxx
  round_id      TEXT,
  org_id        TEXT,
  org_name      TEXT,   -- 넣을 때의 기업명 (기업이 지워져도 누구였는지 남게)
  source        TEXT,   -- 명단 이름: 2022 전시 국내 · 2025 한국전자전 참가기업 …
  caution       TEXT,   -- 주의사항: 성명 노출 원치 않음 …
  hold_until    TEXT,   -- 이날 전에는 연락하지 않는다
  call_hours    TEXT,   -- 통화 가능 시간 (해외 시차)
  next_at       TEXT,   -- 다음 연락일 — 비면 바로 «다시 걸 차례»
  goal_at       TEXT,   -- 목표 달성일
  closed_at     TEXT,   -- 끝냄 (부정·대상 아님 …)
  closed_reason TEXT,
  created_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_round_members_round ON round_members(round_id);

CREATE TABLE IF NOT EXISTS contact_attempts (
  id           TEXT PRIMARY KEY,   -- CA-xxxxx
  round_id     TEXT,
  member_id    TEXT,
  org_id       TEXT,
  contact_id   TEXT,   -- contacts.id — 바뀌면 같이 고친다(CLAUDE.md)
  contact_name TEXT,   -- 그때 통화한 사람 이름
  phone        TEXT,   -- 건 번호 / 보낸 주소
  channel      TEXT,   -- TM | DM | 문자
  at           TEXT,   -- YYYY-MM-DD HH:mm
  by_email     TEXT,
  by_name      TEXT,
  reaction     TEXT,   -- positive | hold | negative | noanswer | wrongnum | sent | bounce | reply
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_contact_attempts_member ON contact_attempts(member_id);

-- 컨택 DM 양식 (2026-10-08) — 차수마다 보낼 메일 문구. «메일 보내기» 창에서 고쳐 저장한다
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS mail_subject_ko TEXT;
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS mail_body_ko    TEXT;
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS mail_subject_en TEXT;
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS mail_body_en    TEXT;

-- 컨택 «거는 중» (2026-10-09) — 여럿이 동시에 돌릴 때 같은 곳에 두 번 걸지 않게.
-- 전화번호를 누르거나 «거는 중»을 누르면 찍히고, 반응을 남기면 지워진다. 10분 지나면 없는 것으로 본다
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS calling_by TEXT;
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS calling_at TEXT;

-- 컨택 차수별 TM 스크립트 링크 (2026-11-23)
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS script_url TEXT;

-- 컨택 기록 출처 (2026-12-14) — 비면 화면 기록, «xlsx:YYYY-MM-DD HH:mm»은 TM 작업 엑셀 올리기 묶음(되돌리기가 이 값으로 고른다)
ALTER TABLE contact_attempts ADD COLUMN IF NOT EXISTS source TEXT;

-- 컨택 담당 배정·표시 (2026-11-23) — 분야별로 나눠 맡는다(이벤트코리아 TM 계획).
-- assignee: 맡은 사람 이름, tags: 쉼표로 «특별관 후보», «소개서 상|중|하», «상담 중»(12-13)
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS assignee TEXT;
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS tags TEXT;
-- interest: 관심도 상|중|하 — 비면 기록의 마지막 관심 반응 (db/migrations/add-round-member-interest.js)
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS interest TEXT;
-- 상담 메모 (2026-12-13) — «상담 중»(tags에 한 단어)인 줄에 이어 적는 글 칸 (db/migrations/add-round-member-deal.js)
-- want_booth: 희망 부스(희망만 — 확정 부스는 exhibitors), budget: 예산, decider: 결정권자(글 — 연락처 id 아님),
-- next_todo: 다음 할 일(날짜는 next_at). 참가 확정 뒤 전시 진행 탭은 이 값을 복사하지 않고 읽기만 한다
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS want_booth TEXT;
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS budget     TEXT;
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS decider    TEXT;
ALTER TABLE round_members ADD COLUMN IF NOT EXISTS next_todo  TEXT;

-- 컨택 부재중 다시 걸 시간 (2026-10-09) — 부재중이면 몇 시간 뒤에 «다시 걸 차례». 비면 2시간
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS retry_hours TEXT;

-- 행사별 영업 DB (2026-11-06) — 이 사람을 이 행사의 영업 DB로 쓴다. 출처(contacts.origin)는 사람마다
-- 하나이고 바뀌지 않지만, 쓰임은 행사마다 다르다. 한 사람 × 한 행사에 한 줄 (docs/manual-db-axes.md)
CREATE TABLE IF NOT EXISTS sales_targets (
  id         TEXT PRIMARY KEY,
  event_id   TEXT,
  contact_id TEXT,
  created_at TEXT,
  created_by TEXT,
  note       TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_targets ON sales_targets(event_id, contact_id);

-- 네임택 발급 (2026-11-10) — 행사 DB › 네임택 탭. bizmatching nametag-package를 옮겨 왔다(routes/nametag.js)
-- 판은 행사마다 기본 하나. 출력물 한 장 = 한 줄, 찍은 값 그대로. 인쇄가 안 됐으면 voided_at으로 되돌린다
CREATE TABLE IF NOT EXISTS nametag_templates (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL, name TEXT NOT NULL,
  width_mm NUMERIC(5,1) NOT NULL, height_mm NUMERIC(5,1) NOT NULL,
  lang TEXT NOT NULL DEFAULT 'auto',                 -- auto(한글 이름이면 국문) | ko | en
  background_data TEXT, background_print BOOLEAN NOT NULL DEFAULT false,
  layout JSONB NOT NULL,                             -- 요소별 위치(mm)·글자 크기(pt)·정렬·줄 수
  print_offset JSONB NOT NULL DEFAULT '{"x":0,"y":0,"scale":100}'::jsonb,
  is_default BOOLEAN NOT NULL DEFAULT false,
  updated_at TEXT, updated_by TEXT,
  UNIQUE (event_id, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS nametag_templates_one_default ON nametag_templates (event_id) WHERE is_default;
CREATE TABLE IF NOT EXISTS nametag_prints (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL, batch_id TEXT NOT NULL, template_id TEXT,
  person_key TEXT,                                   -- c<연락처 id> | s<연사 id> | x<부스 인원 id>. 현장 신규는 NULL
  source TEXT NOT NULL CHECK (source IN ('part','speaker','exh','walk_in')),
  ref_id TEXT, contact_id TEXT,
  name TEXT NOT NULL, company TEXT, job_title TEXT, badge TEXT, lang TEXT,   -- 찍은 값 그대로
  kind TEXT NOT NULL CHECK (kind IN ('issue','reissue','walk_in')), reason TEXT,
  printed_by TEXT NOT NULL, printed_at TEXT NOT NULL,
  voided_at TEXT, voided_by TEXT,
  CONSTRAINT nametag_prints_reissue_reason CHECK (kind <> 'reissue' OR reason IS NOT NULL),
  CONSTRAINT nametag_prints_walk_in CHECK ((kind = 'walk_in') = (source = 'walk_in'))
);
CREATE INDEX IF NOT EXISTS nametag_prints_event_idx ON nametag_prints (event_id, printed_at DESC);
CREATE INDEX IF NOT EXISTS nametag_prints_person_idx ON nametag_prints (event_id, person_key);
-- 네임택 출력 종이 (2026-11-10) — a4(A4 쪽 맨 위 가운데, 기본) | fit(네임택 크기 그대로). 가로는 언제나 가운데
-- 100 × 120mm를 그 크기로 알려 주면 프린터가 안 받아 A4로 알려 주고 위쪽에만 찍는다
ALTER TABLE nametag_templates ADD COLUMN IF NOT EXISTS sheet TEXT NOT NULL DEFAULT 'a4';
ALTER TABLE nametag_templates ALTER COLUMN sheet SET DEFAULT 'a4';
-- 네임택 하단바·체크인 (2026-11-10) — db/migrations/add-nametag-checkin.js
-- 하단바 종류는 행사마다 다르다 → 판에 둔다. 사람별 하단바·현장 신규 연락처는 nametag_people,
-- 체크인은 한 번 = 한 줄(취소는 voided_at). 현장 신규의 person_key는 w<첫 발급 id>
ALTER TABLE nametag_templates ADD COLUMN IF NOT EXISTS bar_types JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE nametag_prints ADD COLUMN IF NOT EXISTS bar TEXT;
ALTER TABLE nametag_prints DROP CONSTRAINT IF EXISTS nametag_prints_walk_in;
ALTER TABLE nametag_prints ADD CONSTRAINT nametag_prints_walk_in CHECK (kind <> 'walk_in' OR source = 'walk_in');
CREATE TABLE IF NOT EXISTS nametag_people (
  event_id TEXT NOT NULL, person_key TEXT NOT NULL,
  bar TEXT, email TEXT, phone TEXT, contact_id TEXT,   -- contact_id: 현장 신규를 마스터DB에 올린 연락처
  updated_at TEXT, updated_by TEXT,
  PRIMARY KEY (event_id, person_key)
);
CREATE TABLE IF NOT EXISTS nametag_checkins (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL, person_key TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('print','desk')), print_id TEXT,   -- print: 현장 출력과 함께 · desk: 체크인 데스크에서
  checked_at TEXT NOT NULL, checked_by TEXT NOT NULL,
  voided_at TEXT, voided_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS nametag_checkins_one_live ON nametag_checkins (event_id, person_key) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS nametag_checkins_event_idx ON nametag_checkins (event_id, checked_at DESC);
-- 네임택 사람별 글자 위치·크기 (2026-11-13) — db/migrations/add-nametag-pos.js
ALTER TABLE nametag_people ADD COLUMN IF NOT EXISTS pos JSONB;   -- { name: { dx, dy, ds }, … } mm·pt, 판에서 바꾼 만큼
ALTER TABLE nametag_people ADD COLUMN IF NOT EXISTS absent_at TIMESTAMPTZ; -- 체크인 데스크 «불참» — db/migrations/add-nametag-absent.js
ALTER TABLE nametag_people ADD COLUMN IF NOT EXISTS absent_by TEXT;
ALTER TABLE nametag_people ADD COLUMN IF NOT EXISTS edits JSONB; -- { name, company, job_title, badge, lang } 데스크에서 고친 글자(줄바꿈 포함) — db/migrations/add-nametag-edits.js
-- 네임택 끊김 대비 (2026-11-10) — db/migrations/add-nametag-offline.js
-- 기록 id는 기기가 만든다(같은 기록이 두 번 와도 한 번만). synced_at = 서버가 받은 시각 — /live는 이것으로 묻는다
ALTER TABLE nametag_prints ADD COLUMN IF NOT EXISTS synced_at TEXT;
ALTER TABLE nametag_checkins ADD COLUMN IF NOT EXISTS synced_at TEXT;
CREATE INDEX IF NOT EXISTS nametag_prints_synced_idx ON nametag_prints (event_id, synced_at);
CREATE INDEX IF NOT EXISTS nametag_checkins_synced_idx ON nametag_checkins (event_id, synced_at);

ALTER TABLE participations ADD COLUMN IF NOT EXISTS registered_at TEXT;   -- 등록(신청) 시각 KST YYYY-MM-DD HH:MM — db/migrations/add-participation-registered-at.js
ALTER TABLE nametag_people ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ; -- 현장 신규 삭제 — db/migrations/add-nametag-removed.js
ALTER TABLE nametag_people ADD COLUMN IF NOT EXISTS removed_by TEXT;

-- 분야 = 차수 = 담당자 (db/migrations/add-round-owner-sector.js)
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS sector TEXT;   -- 이 분야로 들어온 새 기업이 자동으로 붙는다
ALTER TABLE contact_rounds ADD COLUMN IF NOT EXISTS owner  TEXT;   -- 분야 담당자 — 자동으로 붙은 기업의 assignee
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS created_by TEXT;         -- 기업을 넣은 사람(메일)

-- 전시장 배치도 — 행사별 도면(홀·층) 한 장이 한 줄. booths는 부스 칸 JSON [{no,x,y,w,h}](m).
-- 기업 배정은 exhibitors.booth_no가 정본이라 여기 두지 않는다. bg_url은 나중 도면 이미지·조감도 자리.
CREATE TABLE IF NOT EXISTS floor_plans (
  id TEXT PRIMARY KEY, event_id TEXT, name TEXT,
  width TEXT, height TEXT, booths TEXT, zones TEXT, bg_url TEXT,
  sort_order INTEGER, note TEXT, updated_at TEXT, updated_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_floor_plans_event ON floor_plans(event_id);

-- 배치도 밑그림 (2026-12-11) — 도면 한 장에 그림 한 장. floor_plans.bg_url에는 주소(/api/floor-plans/<id>/bg?v=…)만,
-- 그림(base64)은 여기. 도면 테두리(0,0)~(가로,세로 m)에 맞춰 자른 그림이다
-- (db/migrations/add-floor-plan-images.js · routes/floor-plans.js · 화면: 전시 › 배치도 «밑그림»)
CREATE TABLE IF NOT EXISTS floor_plan_images (
  plan_id TEXT PRIMARY KEY, event_id TEXT, file TEXT, content_type TEXT, data TEXT,
  size INTEGER, px_w INTEGER, px_h INTEGER, updated_at TEXT, author_email TEXT
);
CREATE INDEX IF NOT EXISTS idx_floor_plan_images_event ON floor_plan_images(event_id);

-- 부스 단가 구간 — 'early'|'pre'|'regular', 비우면 신청일(app_received_at)과 행사 설정 tiers 마감일로 자동
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS price_tier TEXT;

-- 뉴스레터 발송 명단 (2026-12-07) — 연락처와 따로, 메일 주소 한 줄 = 한 명. 아는 사람·기업이면 id만 잇는다.
-- unsubscribed_at이 비어 있으면 보낸다. contact_id는 연락처 id를 바꾸거나 합칠 때 같이 고친다(CLAUDE.md)
-- (db/migrations/add-newsletter-recipients.js · 화면: Master DB 왼쪽 «메일링 › 뉴스레터 명단»)
CREATE TABLE IF NOT EXISTS newsletter_recipients (
  id               TEXT PRIMARY KEY,   -- NL-xxxxx
  email            TEXT NOT NULL,      -- 소문자
  name             TEXT,
  org_name         TEXT,               -- 기업명(추정이면 org_guess에 근거)
  org_guess        TEXT,
  source           TEXT,               -- 쇼올 메일 2026-12-05 수신자 …
  added_at         TEXT,
  added_by         TEXT,
  unsubscribed_at  TEXT,               -- 수신거부한 날 — 비면 수신
  unsubscribe_note TEXT,
  contact_id       TEXT,
  org_id           TEXT,
  note             TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_newsletter_email ON newsletter_recipients (lower(email));
CREATE INDEX IF NOT EXISTS idx_newsletter_contact ON newsletter_recipients (contact_id);

-- 바깥 등록 링크·받은 신청 — routes/register.js가 처음 쓸 때 만드는 표(같은 모양)
CREATE TABLE IF NOT EXISTS register_links (
  token TEXT PRIMARY KEY, event_id TEXT, role TEXT, title TEXT, enabled TEXT,
  created_at TEXT, created_by TEXT, submits INTEGER DEFAULT 0, last_at TEXT
);
CREATE TABLE IF NOT EXISTS register_submissions (
  id TEXT PRIMARY KEY, token TEXT, event_id TEXT, role TEXT, data TEXT, status TEXT,
  created_at TEXT, decided_at TEXT, decided_by TEXT, contact_id TEXT, via TEXT
);
ALTER TABLE register_submissions ADD COLUMN IF NOT EXISTS undo TEXT;   -- 확정 취소용(무엇을 만들었나)
-- 링크마다 받을 항목 JSON [{k,ko,en,type,need,hidden,opts,base}] — 비면 기본 칸 (2026-12-09, db/migrations/add-register-link-fields.js)
ALTER TABLE register_links ADD COLUMN IF NOT EXISTS fields TEXT;
-- 링크마다 신청서 맨 위 헤더 이미지 파일 이름(assets/register-headers/) — 비면 헤더 없음 (2026-12-11, db/migrations/add-register-link-header.js)
ALTER TABLE register_links ADD COLUMN IF NOT EXISTS header TEXT;
-- 링크마다 접수 때 구글 시트에도 보내기 JSON {type, tab} — 비면 안 보냄. 주소는 환경변수 SHEET_WEBHOOK_URL (2026-12-18, db/migrations/add-register-link-sheet.js)
ALTER TABLE register_links ADD COLUMN IF NOT EXISTS sheet TEXT;
-- 진행 줄을 만든 시각(ISO, UTC) — 서버가 새 id를 만들 때만 찍는다. «필터 ▾ › 오늘 추가»가 서울 날짜로 거른다 (2026-12-14, db/migrations/add-exhibitor-created-at.js)
ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS created_at TEXT;
