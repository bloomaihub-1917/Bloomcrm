const express = require('express');
const pool = require('../db/pool');
const { okMailTag } = require('../lib/mail/thread-url');
const { readOrders, settleApplyOrders } = require('../db/apply-order');
const { maskRows } = require('../middleware/test-mask');
const { roundCategory, replaceSector, canonicalSector } = require('../lib/round-category');

const router = express.Router();

/* 기존 프론트(js/api.js)가 Google Sheets에 쓰던 것과 같은 모양의 프로토콜을
   그대로 받는다: { sheet, action, row|rows }. sheet별 테이블/컬럼 순서만
   여기서 매핑하고, 실제 저장은 Postgres에 진짜 트랜잭션/upsert로 한다.
   프론트 28개 호출 지점은 한 곳도 건드리지 않는다. */
const TABLES = {
  contacts: {
    table: 'contacts', pk: 'id', idPrefix: '',
    columns: ['id', 'nameKo', 'nameEn', 'orgKo', 'orgEn', 'titleKo', 'titleEn', 'deptKo', 'deptEn',
      'country', 'cat', 'lang', 'source', 'date', 'status', 'email1', 'email2', 'phone1', 'phone2',
      'beat', 'products', 'tags', 'org_id', 'left_at', 'moved_to_id',
      'memo1', 'memo2', 'memo3', 'prefix',
      /* 출처(ours/other/sales) — 화면은 upsertPartial로 이 칸만 보낸다.
         위치 배열 저장은 이 칸까지 오지 않으므로 덮이지 않는다 */
      'origin',
      /* 두 번째 소속(db/migrations/add-contact-org2.js) — 화면은 바꾼 칸만 객체로 보낸다 */
      'org2Ko', 'org2En', 'org2_id'],
  },
  events: {
    table: 'events', pk: 'id', idPrefix: '',
    columns: ['id', 'name', 'short', 'date_start', 'date_end', 'location', 'color',
      'host', 'organizer', 'our_role', 'theme', 'scale', 'homepage', 'summary', 'outcome',
      'domain', 'name_en', 'dom_tax_rate'],
  },
  crm_targets: {
    table: 'crm_targets', pk: 'id', idPrefix: '',
    columns: ['id', 'name', 'nameEn', 'sector', 'hq', 'event', 'role', 'status', 'priority',
      'assignee', 'currentStage', 'lastActivity', 'log'],
  },
  activity_log: {
    table: 'activity_log', pk: 'id', idPrefix: '',
    columns: ['id', 'ts', 'email', 'name', 'type', 'action', 'target', 'detail', 'link'],
  },
  settings: {
    table: 'settings', pk: 'key', idPrefix: null, // settings는 key를 클라이언트가 직접 정함
    columns: ['key', 'value'],
  },
  sectors: {
    table: 'sectors', pk: 'id', idPrefix: null, // sectors도 id(slug)를 클라이언트가 직접 정함
    columns: ['id', 'name', 'parent', 'domain', 'canonical', 'sort_order', 'group_name'],
  },
  /* companies는 내렸다 — orgs가 그 자리를 대신한다.

     companies는 "정규화된 회사 이름"이 키인 오버레이였다. 이름을 고치면 키가
     바뀌어 섹터·메모가 옛 키에 남아 사라졌고, 연락처가 없는 회사는 아예 등록할
     수 없었다. orgs로 옮긴 뒤로 화면은 이미 companies를 읽지도 쓰지도 않는다
     (js/api.js는 목록에서 뺐고, 저장은 전부 sheet:'orgs'로 간다).

     여기서까지 내려야 지금 열려 있는 통로가 없어진다. 표와 값은 그대로 두었다 —
     옮기기 전 상태를 되짚어야 할 일이 남아 있다. 다시 열 일이 없다고 확신이
     서면 그때 표를 지운다.
  */
  part_types: {
    table: 'part_types', pk: 'key', idPrefix: null,
    columns: ['key', 'label', 'cls'],
  },

  /* 화면에서 고르는 짧은 목록들 — 부스 타입·등급·분류 등. list_key로 나누고
     event_id로 행사별 덮어쓰기를 한다(schema.sql 주석 참고). */
  code_lists: {
    table: 'code_lists', pk: 'id', idPrefix: 'CD-',
    columns: ['id', 'list_key', 'event_id', 'code', 'label', 'cls', 'note', 'active', 'sort_order', 'included', 'prices'],
  },

  /* 기업 마스터. companies(정규화된 이름이 키인 오버레이)를 대신한다 —
     이름이 바뀌어도 id는 그대로라 연결이 끊기지 않는다. 컬럼이 많고 인라인
     수정이 잦아 객체형 입력(data)을 쓴다. */
  orgs: {
    table: 'orgs', pk: 'id', idPrefix: 'O-',
    columns: ['id', 'name_ko', 'name_en', 'abbr', 'aliases', 'kind', 'status', 'sectors',
      'country', 'hq', 'website', 'biz_no', 'cat_code', 'notes', 'products',
      'phone', 'email', 'address', 'intro', 'source', 'created_at', 'updated_at', 'created_by'],
  },

  /* ── 전시 참가기업 진행관리 ──
     컬럼이 많고 부분 수정(체크 하나 누르기)이 잦아 위치 배열 대신 객체형
     입력(data/dataRows)을 쓴다 — 아래 POST 핸들러 참고. */
  exhibitors: {
    table: 'exhibitors', pk: 'id', idPrefix: 'X-',
    columns: ['id', 'event_id', 'org_id', 'company_key', 'company_name', 'status', 'note', 'updated_at',
      'manual_sent_at', 'manual_replied_at',
      'app_received', 'app_received_at', 'app_complete', 'app_missing', 'extra_equipment',
      'booth_no', 'booth_floor', 'booth_type', 'booth_qty', 'billed_booth_qty', 'booth_qty_note', 'grade', 'booth_confirmed', 'booth_confirmed_at', 'price_tier',
      'booth_design_received_at', 'booth_design_checked_at', 'booth_design_result', 'booth_design_note', 'work_report_at',
      'booth_shared', 'scope', 'host_key',
      'fascia_name', 'base_recv_at', 'base_done_at', 'base_note',
      'settled', 'settled_note', 'pay_due_date', 'gap_ack', 'reissue_ack',
      'invoice_done_at', 'tax_done_at', 'payment_done_at',
      'tax_contact_name', 'tax_contact_email', 'tax_contact_phone',
      'graphic_stage', 'graphic_received_at', 'graphic_to_team_at', 'graphic_team_ok_at', 'graphic_replied_at',
      'graphic_ordered_at', 'graphic_type', 'graphic_spec_ok', 'graphic_spec_note',
      'graphic_draft_at', 'graphic_revised_at', 'graphic_final_at',
      'directory_received', 'directory_received_at', 'directory_note',
      'apply_order', 'book_order', 'book_logo', 'book_address', 'book_phone', 'book_website', 'book_intro',
      'book_name_ko', 'book_name_en',
      'movein_at', 'builder', 'builder_org_id', 'builder_contact', 'builder_tel', 'builder_mobile', 'builder_email',
      'badge_count', 'badge_issued_at', 'onsite_note',
      'created_at'],
    /* 만든 시각 — 서버가 새 id를 만들 때만 찍고, 이미 있는 줄을 고칠 때는 받지 않는다(stampCreated).
       «필터 ▾ › 오늘 추가»가 이 칸의 서울 날짜로 거른다(db/migrations/add-exhibitor-created-at.js) */
    stampCreated: true,
  },
  exhibitor_contacts: {
    table: 'exhibitor_contacts', pk: 'id', idPrefix: 'XC-',
    columns: ['id', 'exhibitor_id', 'contact_id', 'name', 'email', 'phone', 'role', 'is_primary', 'note'],
  },
  exhibitor_items: {
    table: 'exhibitor_items', pk: 'id', idPrefix: 'XI-',
    columns: ['id', 'exhibitor_id', 'category', 'name', 'qty', 'unit_price', 'amount', 'currency', 'note', 'sort_order',
      'catalog_id', 'billable', 'shared_ref', 'received_at', 'received_note', 'due_at', 'done_at',
      'app_id', 'change_kind', 'prev_qty', 'prev_amount', 'voided_at',
      'edited_at', 'edited_by', 'origin'],
  },

  /* 신청서 접수 이력. 파일로 온 것만이 아니라 메일·유선으로 받은 변경도
     한 줄이다 — 경로가 달라도 접수는 접수다. */
  exhibitor_apps: {
    table: 'exhibitor_apps', pk: 'id', idPrefix: 'XA-',
    columns: ['id', 'exhibitor_id', 'seq', 'received_at', 'channel', 'kind', 'reason',
      'file_name', 'complete', 'missing', 'handled_at', 'handler', 'summary', 'note'],
  },

  /* 지켜보는 폴더와 그 안에서 본 파일들 — schema.sql 주석 참고.
     폴더를 훑는 일은 PC에서만 되지만, 결과는 여기 있어야 휴대폰에서도 본다. */
  watch_folders: {
    table: 'watch_folders', pk: 'id', idPrefix: 'WF-',
    columns: ['id', 'event_id', 'name', 'path_hint', 'note', 'active', 'sort_order',
      'scanned_at', 'scanned_by', 'created_at', 'part'],
  },
  watch_files: {
    table: 'watch_files', pk: 'id', idPrefix: 'WFI-',
    columns: ['id', 'folder_id', 'event_id', 'rel_path', 'name', 'size', 'mtime',
      'first_seen_at', 'changed_at', 'gone_at', 'checked_at', 'checked_by', 'note'],
  },

  /* 전시장 배치도 — 도면 한 장이 한 줄. 기업 배정은 exhibitors.booth_no(정본) */
  floor_plans: {
    table: 'floor_plans', pk: 'id', idPrefix: 'FP-',
    columns: ['id', 'event_id', 'name', 'width', 'height', 'booths', 'zones', 'bg_url',
      'sort_order', 'note', 'updated_at', 'updated_by'],
  },
  /* 렌탈 비품 품목표 — 행사별로 따로 둔다(단가가 행사마다 다르다) */
  equip_catalog: {
    table: 'equip_catalog', pk: 'id', idPrefix: 'EC-',
    columns: ['id', 'event_id', 'category', 'code', 'name_ko', 'name_en', 'spec',
      'price_krw', 'price_usd', 'note', 'active', 'sort_order', 'kind', 'base_id'],
  },
  exhibitor_invoices: {
    table: 'exhibitor_invoices', pk: 'id', idPrefix: 'XV-',
    columns: ['id', 'exhibitor_id', 'title', 'created_at', 'sent_at', 'due_date', 'amount', 'currency',
      'status', 'void_note', 'note'],
  },
  /* 세금계산서 — exhibitors 한 칸짜리(tax_stage/tax_sent_at/tax_amount)였다가
     인보이스처럼 나눠·수정 발행하는 일이 있어 1:N으로 옮겼다(schema.sql 참고). */
  exhibitor_tax_invoices: {
    table: 'exhibitor_tax_invoices', pk: 'id', idPrefix: 'XT-',
    columns: ['id', 'exhibitor_id', 'title', 'stage', 'requested_at', 'to_finance_at', 'sent_at',
      'amount', 'currency', 'status', 'void_note', 'note'],
  },
  exhibitor_payments: {
    table: 'exhibitor_payments', pk: 'id', idPrefix: 'XP-',
    columns: ['id', 'exhibitor_id', 'invoice_id', 'paid_at', 'amount', 'currency', 'kind', 'method', 'note',
      'status', 'requested_at', 'reason'],
  },
  exhibitor_logs: {
    table: 'exhibitor_logs', pk: 'id', idPrefix: 'XL-',
    columns: ['id', 'exhibitor_id', 'kind', 'ts', 'direction', 'channel', 'counterpart', 'category',
      'subject', 'body', 'answered_at', 'answer', 'status', 'author_email', 'author_name',
      'read_at', 'read_by',
      'mail_tag'],   // 메일 분류 — 화면에서 고른다(js/shared/mail/mail-thread.js). thread_url은 받은메일 가져오기만 채우고 화면은 못 바꾼다 (db/migrations/add-mail-tag-thread.js가 먼저 운영에)
  },

  /* ── 컨퍼런스 · 연사 관리 ──
     사람(speakers)과 발표(session_speakers)를 나눈다. 일자·시간·트랙은
     세션(conf_sessions)에만 두고, 역할은 배정 줄에 붙는다. */
  conf_sessions: {
    table: 'conf_sessions', pk: 'id', idPrefix: 'CS-',
    columns: ['id', 'event_id', 'seq', 'title_ko', 'title_en',
      'date', 'start_at', 'end_at', 'track', 'room', 'note', 'kind'],
  },
  speakers: {
    table: 'speakers', pk: 'id', idPrefix: 'SP-',
    columns: ['id', 'event_id', 'contact_id', 'name_snapshot', 'name_en',
      'org_ko', 'org_en', 'title_ko', 'title_en',
      'nationality', 'residence_country', 'pay_basis',
      'status', 'lang_pref', 'note', 'updated_at',
      'invite_sent_at', 'invite_replied_at', 'reply_auto',
      'guide_sent_at', 'form_sent_at', 'reminded_at', 'confirmed_at',
      'bio_profile_ko', 'bio_profile_en',
      'bio_pro_ko', 'bio_pro_en', 'bio_work_ko', 'bio_work_en',
      'bio_edu_ko', 'bio_edu_en', 'bio_awards_ko', 'bio_awards_en',
      'bio_credentials_ko', 'bio_credentials_en', 'bio_teaching_ko', 'bio_teaching_en',
      'bio_affil_ko', 'bio_affil_en', 'bio_pubs_ko', 'bio_pubs_en', 'languages',
      'cv_file', 'cv_received_at',
      'profile_received_at',
      'photo_file', 'photo_received_at',
      'fee_amount', 'fee_currency', 'fee_tax_type', 'fee_paid_at', 'fee_note',
      'stay_hotel', 'stay_in', 'stay_out', 'stay_room_type', 'stay_booked', 'stay_note',
      'air_route', 'air_in_flight', 'air_in_at', 'air_out_flight', 'air_out_at',
      'air_class', 'air_ticketed_at', 'air_note',
      'consent_basic', 'consent_photo', 'consent_abstract', 'consent_slides', 'consent_video',
      'consent_at', 'consent_file', 'consent_note',
      'gala_rsvp', 'video_publish', 'video_publish_at',
      'passport_file', 'passport_received_at',
      'bank_holder', 'bank_name', 'bank_account', 'bank_swift', 'bank_iban',
      'bank_country', 'bank_address',
      'bank_holder_address', 'bank_holder_postal', 'bank_branch', 'bank_iban_kind', 'bank_code', 'bank_note',
      'bank_first_name', 'bank_last_name', 'bank_form_file', 'bank_form_received_at',
      'id_card_file', 'id_card_received_at', 'bankbook_file', 'bankbook_received_at', 'bank_mode',
      'reuse_from', 'reused_at',
      'hidden'],
  },
  session_speakers: {
    table: 'session_speakers', pk: 'id', idPrefix: 'SS-',
    columns: ['id', 'event_id', 'session_id', 'speaker_id', 'seq', 'role', 'lang',
      'start_at', 'end_at', 'duration_min',
      'keywords', 'talk_format', 'discussion',
      'title_ko', 'title_en', 'abstract_ko', 'abstract_en', 'abstract_received_at',
      'slides_file', 'slides_received_at', 'slides_version', 'note',
      // 공동 발표 — 주 발표자의 배정 id. 시간·발제·자료는 그 줄 것을 같이 쓴다(db/migrations/add-co-speaker.js)
      'lead_id'],
  },
  speaker_contacts: {
    table: 'speaker_contacts', pk: 'id', idPrefix: 'SC-',
    columns: ['id', 'speaker_id', 'contact_id', 'name', 'email', 'phone', 'kind', 'send', 'note'],
  },
  /* ── 컨택 — TM/DM 차수 (schema.sql «컨택 — TM/DM 차수» 참고) ── */
  contact_rounds: {
    table: 'contact_rounds', pk: 'id', idPrefix: 'CR-',
    columns: ['id', 'event_id', 'name', 'channel', 'purpose', 'goal', 'date_from', 'date_to',
      'noanswer_limit', 'status', 'note', 'created_at', 'created_by',
      'mail_subject_ko', 'mail_body_ko', 'mail_subject_en', 'mail_body_en', 'retry_hours', 'script_url',
      'sector', 'owner', 'goal_exh'],
  },
  round_members: {
    table: 'round_members', pk: 'id', idPrefix: 'RM-',
    columns: ['id', 'round_id', 'org_id', 'org_name', 'source', 'caution', 'hold_until', 'call_hours',
      'next_at', 'goal_at', 'closed_at', 'closed_reason', 'created_at', 'calling_by', 'calling_at',
      'assignee', 'tags', 'contact_id', 'interest',
      // 상담 메모 — «상담 중»(tags)인 줄에 적는 글 칸 4개 (db/migrations/add-round-member-deal.js — 코드보다 먼저 운영에)
      'want_booth', 'budget', 'decider', 'next_todo'],
  },
  /* 행사별 영업 DB — 한 사람 × 한 행사에 한 줄 (db/migrations/add-sales-targets.js) */
  sales_targets: {
    table: 'sales_targets', pk: 'id', idPrefix: 'ST-',
    columns: ['id', 'event_id', 'contact_id', 'created_at', 'created_by', 'note'],
  },
  contact_attempts: {
    table: 'contact_attempts', pk: 'id', idPrefix: 'CA-',
    columns: ['id', 'round_id', 'member_id', 'org_id', 'contact_id', 'contact_name', 'phone',
      'channel', 'at', 'by_email', 'by_name', 'reaction', 'note',
      'source'],   // 출처 — TM 작업 엑셀 올리기 묶음 «xlsx:…» (db/migrations/add-contact-attempts-source.js를 먼저 운영에)
  },
  speaker_logs: {
    table: 'speaker_logs', pk: 'id', idPrefix: 'SL-',
    columns: ['id', 'speaker_id', 'kind', 'ts', 'direction', 'channel', 'counterpart', 'category',
      'subject', 'body', 'answered_at', 'answer', 'status', 'author_email', 'author_name',
      'read_at', 'read_by',
      'mail_tag'],   // 메일 분류 — 화면에서 고른다(js/shared/mail/mail-thread.js). thread_url은 받은메일 가져오기만 채우고 화면은 못 바꾼다 (db/migrations/add-mail-tag-thread.js가 먼저 운영에)
  },
  /* 뉴스레터 발송 명단 — 연락처와 따로, 메일 주소 한 줄 = 한 명 (db/migrations/add-newsletter-recipients.js).
     화면은 로그인 때 읽지 않고 «뉴스레터 명단»을 열 때 읽는다 — 표가 아직 없는 DB에서도 로그인이 깨지지 않게 */
  newsletter_recipients: {
    table: 'newsletter_recipients', pk: 'id', idPrefix: 'NL-',
    columns: ['id', 'email', 'name', 'org_name', 'org_guess', 'source', 'added_at', 'added_by',
      'unsubscribed_at', 'unsubscribe_note', 'contact_id', 'org_id', 'note'],
  },
};

/* 만든 시각 칸(stampCreated인 표만) — 서버가 id를 새로 만든 줄에만 지금 시각을 넣는다.
   id를 들고 온 줄(이미 있는 줄 고치기)은 화면이 보낸 값이 있어도 빼서 처음 찍은 시각이 덮이지 않게 한다 */
function stampCreated(def, rec, isNew) {
  if (!def.stampCreated) return;
  if (isNew) rec.created_at = new Date().toISOString();
  else delete rec.created_at;
}

let seq = 0;
function genId(prefix) {
  seq = (seq + 1) % 1000;
  /* 접두어 없는 표(contacts·crm_targets)는 화면이 id를 숫자로 읽는다(+r.id).
     '…_3' 꼴은 NaN이 되므로 숫자로 만든다 — ×1000 + 순번은 16자리 이하(CLAUDE.md) */
  if (!prefix) return String(Date.now() * 1000 + seq);
  return `${prefix}${Date.now()}_${seq}`;
}

/* 칸 이름을 따옴표로 감싼다. 안의 «"»는 두 번 써서 이름 밖으로 못 나가게 한다 —
   칸 이름이 요청에서 올 수 있는 곳(expect)이 있어 SQL에 끼어들 틈이 됐다 */
const q = (col) => `"${String(col).replace(/"/g, '""')}"`;

// Postgres 바인드 파라미터 상한(65535)에 안전하게 걸치지 않도록 청크 단위로 나눠 처리한다.
const CHUNK_SIZE = 500;
function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/* 위치 배열은 자기가 실제로 덮는 칸까지만 책임진다.
   전에는 배열 끝을 넘어선 컬럼도 전부 null로 채웠는데, 그러면 나중에 뒤에
   컬럼을 하나 붙이는 순간 옛 프론트가 보내던 짧은 배열이 그 컬럼을 매번
   지워버린다(contacts에 org_id를 붙이면서 실제로 그럴 뻔했다). 배열 길이만큼만
   컬럼을 잡아 두면 새 컬럼은 저장 대상에서 빠져 기존 값이 그대로 남는다. */
function columnsCoveredBy(columns, row) {
  return columns.slice(0, Math.max(1, Math.min(columns.length, (row || []).length)));
}

function rowToRecord(columns, row) {
  const rec = {};
  columns.forEach((col, i) => { rec[col] = row[i] === undefined ? null : row[i]; });
  return rec;
}

/* 한 건씩 왕복하면 수백 건짜리 업로드가 Vercel 함수 실행시간 제한(기본 10초)을
   넘겨 항상 실패한다 — 청크당 한 번의 다중 행 INSERT로 왕복 횟수를 확 줄인다.
   같은 청크 안에 pk가 중복되면 "ON CONFLICT DO UPDATE cannot affect row a
   second time" 에러가 나므로, 청크에 넣기 전에 pk 기준으로 먼저 중복 제거한다
   (뒤에 온 값이 이긴다 — 일반적인 upsert 기대 동작과 동일). */
async function bulkUpsert(client, table, pk, cols, records, { onConflict = 'update' } = {}) {
  const dedup = new Map();
  records.forEach((rec) => dedup.set(rec[pk], rec));
  const unique = [...dedup.values()];
  if (!unique.length) return;

  const colList = cols.map(q).join(', ');
  const updateSet = cols.filter((c) => c !== pk).map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ');
  const conflictClause = onConflict === 'nothing' || !updateSet
    ? `ON CONFLICT (${q(pk)}) DO NOTHING`
    : `ON CONFLICT (${q(pk)}) DO UPDATE SET ${updateSet}`;

  for (const part of chunk(unique, CHUNK_SIZE)) {
    const values = [];
    const groups = part.map((rec, ri) => {
      const placeholders = cols.map((c, ci) => {
        values.push(rec[c] ?? null);
        return `$${ri * cols.length + ci + 1}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    await client.query(
      `INSERT INTO ${table} (${colList}) VALUES ${groups.join(', ')} ${conflictClause}`,
      values,
    );
  }
}

async function upsertOne(client, def, record, opts = {}) {
  if (def.idPrefix !== null && !record[def.pk]) record[def.pk] = genId(def.idPrefix);
  await bulkUpsert(client, def.table, def.pk, def.columns, [record], opts);
  return record[def.pk];
}

/* ── 객체형 입력 (신규 exhibitor_* 테이블용) ──
   위치 배열(row/rows)은 컬럼이 30개를 넘으면 순서가 어긋나는 사고가 나기 쉽다.
   - dataRows(객체 배열): 일괄 등록용 — 줄마다 보낸 키만 쓴다(빠진 칸은 그대로 둔다)
   - data(객체 단건): 넘어온 키만 갱신하는 부분 upsert — 체크 하나 누를 때
     보내지 않은 필드가 실수로 비워지지 않게 한다 */

/* ══════════════════════════════════════════
   덮어쓰기 막기

   두 사람이 같은 기업을 열어 두고 같은 칸을 고치면, 나중에 저장한 쪽이 이기고
   앞사람 값은 소리 없이 사라졌다. 2026-09-14 오전에만 열여섯 번 났고, 그중
   하나는 «X배너 4개 내외»가 통째로 없어진 채 며칠 갔다.

   화면은 로그인할 때 읽은 사진을 계속 보고 있어서, 그 사이 남이 고친 걸 모른다.
   그래서 고치는 쪽이 «내가 본 이전 값»을 함께 보내고, 지금 DB 값과 다르면
   저장을 거절한다. 거절할 때 지금 값을 함께 돌려줘서, 부르는 쪽이 무엇과
   부딪혔는지 사람에게 보여줄 수 있게 한다.

   빈 값과 null은 같게 본다 — 화면은 빈 칸을 ''로, DB는 NULL로 들고 있어서
   그대로 견주면 아무도 안 고쳤는데 매번 부딪힌다. */
async function checkExpect(client, def, obj, expect) {
  // 그 표에 있는 칸만 견준다 — 요청이 보낸 이름을 그대로 SQL에 넣지 않는다
  const fields = Object.keys(expect || {}).filter((f) => def.columns.includes(f));
  if (!fields.length || !obj[def.pk]) return null;
  const { rows } = await client.query(
    `SELECT ${fields.map(q).join(', ')} FROM ${def.table} WHERE ${q(def.pk)} = $1`,
    [obj[def.pk]]);
  if (!rows.length) return null;          // 아직 없는 줄 — 새로 만드는 것이라 부딪힐 게 없다
  const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
  const bad = fields.filter((f) => !same(rows[0][f], expect[f]));
  if (!bad.length) return null;
  const current = {};
  bad.forEach((f) => { current[f] = rows[0][f] ?? ''; });
  return { conflict: true, fields: bad, current };
}

async function upsertPartial(client, def, obj) {
  const rec = {};
  def.columns.forEach((c) => { if (obj[c] !== undefined) rec[c] = obj[c]; });
  const isNew = !rec[def.pk];
  if (isNew) {
    if (def.idPrefix === null) throw new Error(`${def.pk} is required`);
    rec[def.pk] = genId(def.idPrefix);
  }
  stampCreated(def, rec, isNew);
  const cols = def.columns.filter((c) => rec[c] !== undefined);
  const values = cols.map((c) => rec[c] ?? null);
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
  const updateSet = cols.filter((c) => c !== def.pk).map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ');
  const conflictClause = updateSet
    ? `ON CONFLICT (${q(def.pk)}) DO UPDATE SET ${updateSet}`
    : `ON CONFLICT (${q(def.pk)}) DO NOTHING`;
  await client.query(
    `INSERT INTO ${def.table} (${cols.map(q).join(', ')}) VALUES (${placeholders}) ${conflictClause}`,
    values,
  );
  return rec[def.pk];
}

/* participations는 event_id/contact_id로 정규화하고, 원본 시트가 캐시해두던
   행사명/소속/성명/직함은 저장하지 않는다 — 읽을 때 JOIN으로 즉석 계산한다. */
async function readParticipations() {
  const { rows } = await pool.query(`
    SELECT p.id, p.event_id AS ev_id, COALESCE(e.name, '') AS "행사명",
           p.contact_id AS cid, COALESCE(c."orgKo", '') AS "소속",
           COALESCE(c."nameKo", '') AS "성명", COALESCE(c."titleKo", '') AS "직함",
           p.role AS type, p.note, p.matched, p.confirmed_at, p.registered_at
    FROM participations p
    LEFT JOIN events e ON e.id = p.event_id
    LEFT JOIN contacts c ON c.id = p.contact_id
    ORDER BY p.id
  `);
  return rows;
}

const PARTICIPATION_COLS = ['id', 'event_id', 'contact_id', 'role', 'note', 'matched', 'confirmed_at'];

function participationFromRow(row) {
  // 헤더 순서: id, ev_id, 행사명, cid, 소속, 성명, 직함, type, note, matched, confirmed_at
  return {
    id: row[0] || genId('P-'),
    event_id: row[1] || null,
    contact_id: row[3] || null,
    role: row[7] || null,
    note: row[8] || null,
    matched: row[9] || null,
    confirmed_at: row[10] === undefined ? null : row[10],
  };
}

const LOG_BODY_TABLES = new Set(['exhibitor_logs', 'speaker_logs']);
const LOG_BODY_MAX = 6000;
const LOG_BODY_CUT = '\n\n… (본문이 길어 앞부분만 보여요 — 전체는 메일함 «원문 보기»에서)';
/* 컨택 화면은 30초마다 팀원 기록을 받아 온다. 예전엔 세 표(약 1.1MB)를 매번 통째로 받아
   Neon 전송 한도를 넘겼다(2026-11-30). 이제 표마다 지문(내용 해시)만 먼저 받고, 바뀐 표만 다시 읽는다.
   updated_at 칸이 없어 내용으로 잰다 — 고침·지움·더함이 모두 잡힌다 */
const CONTACT_SIG_TABLES = ['contact_rounds', 'round_members', 'contact_attempts'];
router.get('/contact-sig', async (req, res) => {
  try {
    const out = {};
    for (const t of CONTACT_SIG_TABLES) {
      const { rows } = await pool.query(
        `SELECT count(*)::int || ':' || coalesce(md5(string_agg(md5(x::text), '' ORDER BY x.id)), '') AS s FROM ${t} x`);
      out[t] = rows[0].s;
    }
    res.json(out);
  } catch (e) {
    console.error('[data] contact-sig 실패:', e.message);
    res.status(500).json({ ok: false, error: '읽기에 실패했어요' });
  }
});

router.get('/', async (req, res) => {
  const { sheet } = req.query;
  // 시험 계정은 기업명·이름을 가리고 연락처는 통째로 지운 값을 받는다(test-mask.js)
  const send = (rows) => res.json(req.user && req.user.isTest ? maskRows(sheet, rows) : rows);
  /* Express 4는 async 처리기의 예외를 잡지 않는다 — DB가 한 번 삐끗하면 응답 없이
     멈추거나 프로세스가 죽었다. 로딩 때 26개를 한꺼번에 읽어서 더 잘 걸린다 */
  try {
    if (sheet === 'participations') return send(await readParticipations());
    const def = TABLES[sheet];
    if (!def) return res.status(400).json({ ok: false, error: 'unknown sheet' });
    /* 메일 기록은 로그인 때 통째로 내려간다. 받은 메일 본문은 인용이 쌓여 수십 KB가 되기도 해서
       표 하나가 Vercel 응답 한도(4.5MB)를 넘으면 그 표가 통째로 안 뜬다. 앞부분만 보내고 끝에 표시한다.
       DB에는 다 남아 있고, 화면은 기록 본문을 다시 저장하지 않는다(고칠 때는 바꾼 칸만 보낸다) */
    if (LOG_BODY_TABLES.has(sheet)) try {
      const { rows } = await pool.query(
        `SELECT (to_jsonb(t) - 'body') || jsonb_build_object('body',
           CASE WHEN length(t.body) > ${LOG_BODY_MAX}
             -- 끝의 «[첨부] …» 줄은 살린다 — 화면이 무엇을 붙여 보냈나를 이 줄로 읽는다
             THEN left(t.body, ${LOG_BODY_MAX}) || $1 || COALESCE(E'\\n\\n' || substring(t.body from E'(\\\\[첨부\\\\][^\\n]*)\\\\s*$'), '')
             ELSE t.body END) AS r
         FROM ${def.table} t ORDER BY t.${q(def.pk)}`, [LOG_BODY_CUT]);
      return send(rows.map((x) => x.r));
    } catch (e) {
      // 줄이는 쿼리가 틀어져도 기록이 통째로 안 뜨면 안 된다 — 예전처럼 다 읽는다
      console.error(`[data] ${sheet} 본문 줄여 읽기 실패 — 통째로 읽음:`, e.message);
    }
    const { rows } = await pool.query(`SELECT * FROM ${def.table} ORDER BY ${q(def.pk)}`);
    send(rows);
  } catch (e) {
    console.error(`[data] ${sheet} 읽기 실패:`, e.message);
    res.status(500).json({ ok: false, error: '읽기에 실패했어요' });
  }
});


/* ── 분야 = 차수 = 담당자 ──
   기업이 새로 들어오거나 분야가 바뀌면, 그 분야를 맡은 차수(contact_rounds.sector) 명단에 붙이고
   담당은 차수 담당자(owner)로 둔다. 기업DB 손 등록·엑셀 업로드·컨택 «+ 기업» 어느 길로 넣어도 여기를 지난다.
   이미 명단에 있거나(빼기 했다가 다시 저장해도) 분야가 그대로면 건드리지 않는다.
   같은 행사의 다른 차수에 이미 있는 기업도 넣지 않는다 — 코엑스·킨텍스 등록업체처럼 따로 뺀 차수가 있다(11-25). */
const splitSectors = (v) => String(v || '').split('|').map((x) => x.trim()).filter(Boolean);
function orgIdsIn({ data, dataRows, rows }) {
  if (data) return [data.id].filter(Boolean);
  if (dataRows) return dataRows.map((d) => d && d.id).filter(Boolean);
  return (rows || []).map((r) => r && r[0]).filter(Boolean);
}
/* 기업 id를 가리키는 칸(org_id·org2_id·builder_org_id 등 *org_id)이 있는 모든 표에서 건수를 센다.
   칸 목록을 DB에서 읽어 새 표가 생겨도 빠지지 않는다. */
async function orgRefCounts(client, ids) {
  const cols = (await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND column_name LIKE '%org%id' AND table_name <> 'orgs'`)).rows;
  const out = [];
  for (const { table_name: t, column_name: c } of cols) {
    const r = await client.query(`SELECT count(*)::int AS n FROM ${q(t)} WHERE ${q(c)}::text = ANY($1::text[])`, [ids]);
    if (r.rows[0].n) out.push({ table: t, column: c, n: r.rows[0].n });
  }
  return out;
}

async function orgsBefore(client, ids) {
  const m = new Map();
  if (!ids.length) return m;
  const r = await client.query('SELECT id, sectors FROM orgs WHERE id = ANY($1::text[])', [ids]);
  r.rows.forEach((x) => m.set(x.id, x.sectors || ''));
  return m;
}
async function enrollTouchedOrgs(client, user, before) {
  // 이 거래에서 넣거나 고친 줄만
  const touched = (await client.query(
    `SELECT id, name_ko, name_en, sectors, created_by FROM orgs WHERE xmin::text = (txid_current() % 4294967296)::text`)).rows;
  if (!touched.length) return 0;
  const fresh = touched.filter((o) => !before.has(o.id));
  const me = (user && user.email) || '';
  if (me && fresh.length) {
    await client.query(`UPDATE orgs SET created_by = $2 WHERE id = ANY($1::text[]) AND coalesce(created_by,'') = ''`,
      [fresh.map((o) => o.id), me]);
  }
  const changed = touched.filter((o) => !before.has(o.id) || before.get(o.id) !== (o.sectors || ''));
  if (!changed.length) return 0;
  const rounds = (await client.query(
    `SELECT id, event_id, sector, owner FROM contact_rounds WHERE coalesce(sector,'') <> '' AND coalesce(status,'') NOT IN ('끝남','closed')`)).rows;
  if (!rounds.length) return 0;
  const have = new Set((await client.query(
    `SELECT round_id || '|' || org_id k FROM round_members WHERE round_id = ANY($1::text[]) AND org_id = ANY($2::text[])`,
    [rounds.map((r) => r.id), changed.map((o) => o.id)])).rows.map((x) => x.k));
  const inEvent = new Set((await client.query(
    `SELECT DISTINCT r.event_id || '|' || m.org_id k FROM round_members m JOIN contact_rounds r ON r.id = m.round_id
      WHERE m.org_id = ANY($1::text[])`, [changed.map((o) => o.id)])).rows.map((x) => x.k));
  /* 한 기업은 한 사람이 — 같은 행사 다른 차수에서 이미 맡은 사람이 있으면 그 사람, 없으면 차수 담당자 */
  const evOf = new Map((await client.query(`SELECT id, event_id FROM contact_rounds WHERE id = ANY($1::text[])`, [rounds.map((r) => r.id)])).rows.map((x) => [x.id, x.event_id]));
  const mainBy = new Map((await client.query(
    `SELECT r.event_id || '|' || m.org_id k, max(m.assignee) a FROM round_members m JOIN contact_rounds r ON r.id = m.round_id
      WHERE m.org_id = ANY($1::text[]) AND coalesce(m.assignee,'') <> '' GROUP BY 1`, [changed.map((o) => o.id)])).rows.map((x) => [x.k, x.a]));
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const recs = [];
  changed.forEach((o) => {
    const secs = splitSectors(o.sectors);
    rounds.forEach((r) => {
      if (!secs.includes(r.sector) || have.has(r.id + '|' + o.id) || inEvent.has(r.event_id + '|' + o.id)) return;
      recs.push({ id: genId('RM-'), round_id: r.id, org_id: o.id, org_name: o.name_ko || o.name_en || '',
        source: '기업DB 등록', created_at: now, assignee: mainBy.get(evOf.get(r.id) + '|' + o.id) || r.owner || '' });
      if (!mainBy.has(evOf.get(r.id) + '|' + o.id) && r.owner) mainBy.set(evOf.get(r.id) + '|' + o.id, r.owner);
    });
  });
  if (recs.length) await bulkUpsert(client, 'round_members', 'id',
    ['id', 'round_id', 'org_id', 'org_name', 'source', 'created_at', 'assignee'], recs, { onConflict: 'nothing' });
  return recs.length;
}

const REPLACE_ALL_OK = new Set(['sectors']);

/* 같은 사람이 연락처 두 줄로 생긴 것을 하나로 합친다.
   행사에서 참가자를 넣고 연사 화면에서 또 넣으면 같은 사람이 둘이 된다.
   { keep, drop }: drop을 가리키던 곳을 모두 keep으로 옮기고, keep의 빈 칸을 drop 값으로 채운 뒤 drop을 지운다.
   연락처 id를 가리키는 곳은 CLAUDE.md의 목록과 같다(뉴스레터 명단은 아래에서 따로). 한 트랜잭션이라 중간에 실패하면 아무것도 바뀌지 않는다. */
const CONTACT_REFS = [['participations', 'contact_id'], ['exhibitor_contacts', 'contact_id'],
  ['speakers', 'contact_id'], ['speaker_contacts', 'contact_id'], ['contact_attempts', 'contact_id'],
  ['sales_targets', 'contact_id'], ['round_members', 'contact_id']];
async function mergeContacts(req, res, { keep, drop, set }) {
  keep = String(keep || ''); drop = String(drop || '');
  if (!keep || !drop || keep === drop) return res.status(400).json({ ok: false, error: '합칠 두 사람을 골라 주세요' });
  let client;
  try { client = await pool.connect(); }
  catch (e) { return res.status(503).json({ ok: false, error: '데이터베이스에 연결하지 못했어요' }); }
  try {
    await client.query('BEGIN');
    const rows = (await client.query(`SELECT * FROM contacts WHERE id = ANY($1::text[]) FOR UPDATE`, [[keep, drop]])).rows;
    const k = rows.find(r => String(r.id) === keep), d = rows.find(r => String(r.id) === drop);
    if (!k || !d) { await client.query('ROLLBACK'); return res.status(404).json({ ok: false, error: '연락처를 찾지 못했어요' }); }

    const filled = (v) => v != null && String(v).trim() !== '';
    const patch = {};
    for (const c of TABLES.contacts.columns) {
      if (c === 'id' || c === 'moved_to_id' || c === 'left_at') continue;
      if (c === 'tags') {   // 태그는 둘을 합친다
        const all = [...new Set([k.tags, d.tags].flatMap(t => String(t || '').split(',')).map(s => s.trim()).filter(Boolean))].join(',');
        if (all !== String(k.tags || '')) patch.tags = all;
      } else if (!filled(k[c]) && filled(d[c])) patch[c] = d[c];
    }
    /* 메일·전화가 다르면 비어 있는 두 번째 칸으로 옮겨 잃지 않는다 */
    for (const [a, b] of [['email1', 'email2'], ['phone1', 'phone2']]) {
      const have = [patch[a] ?? k[a], patch[b] ?? k[b]].map(v => String(v || '').trim().toLowerCase());
      const extra = [d[a], d[b]].find(v => filled(v) && !have.includes(String(v).trim().toLowerCase()));
      if (extra && !filled(patch[b] ?? k[b])) patch[b] = extra;
    }
    /* 화면에서 칸마다 고른 값(A·B·둘 다 적기) — 자동으로 채운 값보다 앞선다 */
    const SETTABLE = new Set(TABLES.contacts.columns.filter(c => !['id', 'moved_to_id', 'left_at', 'org_id', 'origin'].includes(c)));
    if (set && typeof set === 'object') for (const [c, v] of Object.entries(set)) {
      if (!SETTABLE.has(c)) continue;
      if (String(v ?? '') !== String(k[c] ?? '')) patch[c] = String(v ?? '');
      else delete patch[c];
    }
    /* 소속을 B 쪽 값으로 골랐으면 기업 연결도 B 쪽을 따른다 */
    if (set && 'orgKo' in set && String(set.orgKo || '') === String(d.orgKo || '')
      && String(d.orgKo || '') !== String(k.orgKo || '') && filled(d.org_id)) patch.org_id = d.org_id;
    const pc = Object.keys(patch);
    if (pc.length) await client.query(
      `UPDATE contacts SET ${pc.map((c, i) => `"${c}" = $${i + 2}`).join(', ')} WHERE id = $1`, [keep, ...pc.map(c => patch[c])]);

    /* 같은 행사·같은 역할의 참가 기록, 같은 행사의 영업 DB 줄은 겹치니 옮기지 않고 지운다 */
    const goneParts = (await client.query(
      `DELETE FROM participations p USING participations x
        WHERE p.contact_id = $1 AND x.contact_id = $2 AND x.event_id = p.event_id AND x.role = p.role RETURNING p.id`,
      [drop, keep])).rows.map(r => r.id);
    const goneSales = (await client.query(
      `DELETE FROM sales_targets s USING sales_targets x
        WHERE s.contact_id = $1 AND x.contact_id = $2 AND x.event_id = s.event_id RETURNING s.id`,
      [drop, keep])).rows.map(r => r.id);
    const moved = {};
    for (const [t, c] of CONTACT_REFS) {
      const r = await client.query(`UPDATE "${t}" SET "${c}" = $2 WHERE "${c}" = $1`, [drop, keep]);
      if (r.rowCount) moved[t] = r.rowCount;
    }
    /* 뉴스레터 명단 — 표가 아직 없는 DB(마이그레이션 전)에서도 합치기가 깨지지 않게 있을 때만 */
    if ((await client.query(`SELECT to_regclass('newsletter_recipients') t`)).rows[0].t) {
      const r = await client.query(`UPDATE newsletter_recipients SET contact_id = $2 WHERE contact_id = $1`, [drop, keep]);
      if (r.rowCount) moved.newsletter_recipients = r.rowCount;
    }
    await client.query(`UPDATE activity_log SET link = replace(link, $1, $2) WHERE link LIKE '%' || $1 || '%'`,
      [`"${drop}"`, `"${keep}"`]);
    await client.query(`UPDATE contacts SET moved_to_id = $2 WHERE moved_to_id = $1`, [drop, keep]);
    /* 네임택 — 발급·하단바·고친 글자·체크인은 사람 키(c<id>)로 붙어 있다. 남길 쪽에 이미 있는 하단바 줄은 두고,
       둘 다 체크인했으면 지우는 쪽 체크인은 취소로 돌린다(한 사람에 살아 있는 체크인은 하나) */
    const ck = `c${keep}`, cd = `c${drop}`;
    await client.query(`UPDATE nametag_prints SET person_key = $2 WHERE person_key = $1`, [cd, ck]);
    await client.query(`DELETE FROM nametag_people x USING nametag_people y
      WHERE x.person_key = $1 AND y.person_key = $2 AND y.event_id = x.event_id`, [cd, ck]);
    await client.query(`UPDATE nametag_people SET person_key = $2 WHERE person_key = $1`, [cd, ck]);
    await client.query(`UPDATE nametag_checkins x SET voided_at = $3, voided_by = 'merge'
      FROM nametag_checkins y WHERE x.person_key = $1 AND y.person_key = $2 AND y.event_id = x.event_id
        AND x.voided_at IS NULL AND y.voided_at IS NULL`, [cd, ck, new Date().toISOString()]);
    await client.query(`UPDATE nametag_checkins SET person_key = $2 WHERE person_key = $1`, [cd, ck]);
    await client.query(`DELETE FROM contacts WHERE id = $1`, [drop]);
    await client.query('COMMIT');
    const merged = (await pool.query(`SELECT * FROM contacts WHERE id = $1`, [keep])).rows[0];
    res.json({ ok: true, contact: merged, dropped: d, goneParts, goneSales, moved });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[data] 연락처 합치기 실패:', e.message);
    res.status(500).json({ ok: false, error: '합치지 못했어요 — 아무것도 바뀌지 않았어요' });
  } finally {
    client.release();
  }
}
/* 컨택 카드 «분류 바꾸기» — 한 트랜잭션에서
   ① 기업 섹터: 지금 차수 분류만 새 분류로 갈아끼움(lib/round-category.js replaceSector) + 소속 연락처 beat 맞춤
   ② 명단 줄을 새 분류 차수로 옮김(담당은 그대로, assignee를 보내면 그 값)
   ③ 그 줄의 연락 기록(contact_attempts.round_id)도 같이 옮김
   하나라도 실패하면 ROLLBACK — 섹터만 바뀌고 이동은 안 된 상태가 남지 않는다.
   { member_id, to_round_id?, sector_to?, assignee?, org_sectors?, expect_sectors? }
   - to_round_id가 없으면 기업 섹터만 바꾼다(이 행사에 그 분류 차수가 없을 때) — sector_to 필요
   - org_sectors: 섹터를 계산하지 않고 이 값으로 둔다(«되돌리기»). expect_sectors와 지금 값이 다르면 거절 —
     그 사이 남이 고친 섹터를 덮지 않는다 */
async function reclassifyMember(req, res, body) {
  const { member_id: mid, to_round_id: toId, sector_to: sectorTo, assignee, org_sectors: orgSectors, expect_sectors: expectSectors } = body;
  if (!mid) return res.status(400).json({ ok: false, error: '명단 줄을 골라 주세요' });
  /* 섹터를 통째로 정하는 것(되돌리기)은 «내가 본 값»과 같이 와야 한다 — 없으면 그 사이 남이 고친 섹터를 덮는다 */
  if (orgSectors !== undefined && expectSectors === undefined) {
    return res.status(400).json({ ok: false, error: '섹터를 되돌리려면 지금 값(expect_sectors)을 같이 보내야 해요' });
  }
  let client;
  try { client = await pool.connect(); }
  catch (e) { return res.status(503).json({ ok: false, error: '데이터베이스에 연결하지 못했어요' }); }
  const fail = async (status, error, extra = {}) => { await client.query('ROLLBACK'); return res.status(status).json({ ok: false, error, ...extra }); };
  try {
    await client.query('BEGIN');
    const m = (await client.query('SELECT * FROM round_members WHERE id = $1 FOR UPDATE', [mid])).rows[0];
    if (!m) return await fail(404, '명단 줄을 찾지 못했어요');
    const from = (await client.query('SELECT * FROM contact_rounds WHERE id = $1', [m.round_id])).rows[0];
    if (!from) return await fail(404, '지금 차수를 찾지 못했어요');
    const names = (await client.query('SELECT name FROM sectors')).rows.map((x) => x.name);
    /* 기업 줄을 먼저 잠근다 — 같은 기업의 두 줄을 동시에 같은 차수로 옮기면 둘 다 중복 검사를 통과해
       한 차수에 같은 기업이 두 줄 생겼다. 잠그면 뒤에 온 쪽은 앞쪽이 끝난 뒤 중복 검사를 한다 */
    const o = (await client.query('SELECT id, sectors FROM orgs WHERE id = $1 FOR UPDATE', [m.org_id])).rows[0];
    let to = null;
    if (toId && toId !== m.round_id) {
      to = (await client.query('SELECT * FROM contact_rounds WHERE id = $1', [toId])).rows[0];
      if (!to) return await fail(404, '옮길 차수를 찾지 못했어요');
      if (String(to.event_id || '') !== String(from.event_id || '')) return await fail(400, '같은 행사의 차수로만 옮길 수 있어요');
      if (['끝남', 'closed'].includes(String(to.status || ''))) return await fail(400, '종료한 차수로는 옮길 수 없어요');
      const dup = (await client.query('SELECT id FROM round_members WHERE round_id = $1 AND org_id = $2 AND id <> $3 LIMIT 1',
        [to.id, m.org_id, m.id])).rows[0];
      if (dup) return await fail(409, `«${to.name}» 명단에 이미 있는 기업이에요`, { dup_member_id: dup.id });
    }
    const fromCat = roundCategory(from, names);
    const toCat = to ? roundCategory(to, names) : canonicalSector(sectorTo, names);
    if (!toCat && orgSectors === undefined) return await fail(400, '바꿀 분류가 섹터 목록에 없어요');

    /* ① 기업 섹터 — 이름만 있는 줄(name:…)이나 기업DB에 없는 기업은 건너뛴다 */
    let org = null, beatN = 0, enrolled = 0;
    if (o) {
      const cur = o.sectors || '';
      if (expectSectors !== undefined && cur.trim() !== String(expectSectors || '').trim()) {
        return await fail(409, '그 사이 다른 사람이 이 기업의 섹터를 고쳤어요 — 새로고침한 뒤 다시 해 주세요', { conflict: true, current: { sectors: cur } });
      }
      const next = orgSectors !== undefined ? String(orgSectors || '') : replaceSector(splitSectors(cur), fromCat, toCat).join('|');
      if (next !== cur) {
        const before = new Map([[o.id, cur]]);
        await client.query('UPDATE orgs SET sectors = $2, updated_at = $3 WHERE id = $1', [o.id, next, new Date().toISOString()]);
        // 기업DB 섹터 저장(co-edit.js applyCoSectors)과 같이 소속 연락처 beat도 맞춘다
        beatN = (await client.query(`UPDATE contacts SET beat = $2 WHERE org_id = $1 AND coalesce(beat,'') <> $2`, [o.id, next])).rowCount;
        enrolled = await enrollTouchedOrgs(client, req.user, before);
      }
      org = { id: o.id, sectors: next, before: cur };
    }

    /* ② 차수 이동 ③ 기록 이동 */
    let movedAtts = 0;
    if (to) {
      const asg = assignee === undefined ? m.assignee : String(assignee || '');
      await client.query('UPDATE round_members SET round_id = $2, assignee = $3 WHERE id = $1', [m.id, to.id, asg]);
      movedAtts = (await client.query('UPDATE contact_attempts SET round_id = $2 WHERE member_id = $1', [m.id, to.id])).rowCount;
    }
    // COMMIT 뒤에 읽다 실패하면 저장은 됐는데 «아무것도 안 바뀜»으로 답하게 된다 — 커밋 전에 읽는다
    const member = (await client.query('SELECT * FROM round_members WHERE id = $1', [m.id])).rows[0];
    await client.query('COMMIT');
    res.json({ ok: true, member, org, from_round_id: from.id, from_sector: fromCat, to_sector: toCat,
      moved_attempts: movedAtts, beat_updated: beatN, enrolled });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[data] 컨택 분류 바꾸기 실패:', e.message);
    res.status(500).json({ ok: false, error: '분류를 바꾸지 못했어요 — 아무것도 바뀌지 않았어요' });
  } finally {
    client.release();
  }
}

router.post('/', async (req, res) => {
  // 시험 계정은 가린 값을 보고 있다 — 저장하면 «애크**»가 진짜 값을 덮는다
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 읽기만 할 수 있어요' });
  const { sheet, action, row, rows, data, dataRows, expect } = req.body || {};
  if (sheet !== 'participations' && !TABLES[sheet]) {
    return res.status(400).json({ ok: false, error: 'unknown sheet' });
  }
  /* «통째로 지우고 다시 넣기»는 업종 순서 저장만 쓴다. 다른 표에 열어 두면 화면 버그 하나로
     연락처·참가 기록이 비워질 수 있다 */
  if (action === 'replaceAll' && !REPLACE_ALL_OK.has(sheet)) {
    return res.status(400).json({ ok: false, error: `${sheet}는 통째로 바꿀 수 없어요` });
  }

  /* 메일 분류는 정해진 6개와 빈칸만 — 화면 버그나 손으로 보낸 값이 엉뚱한 분류를 남기지 않게(lib/mail/thread-url.js) */
  if (LOG_BODY_TABLES.has(sheet) && [data, ...(dataRows || [])].some((d) => d && typeof d === 'object' && !okMailTag(d.mail_tag))) {
    return res.status(400).json({ ok: false, error: '메일 분류는 불참·취소·세금계산서·협찬·문의·반송 중에서 골라 주세요' });
  }
  if (sheet === 'contacts' && action === 'merge') return mergeContacts(req, res, data || {});
  if (sheet === 'round_members' && action === 'reclassify') return reclassifyMember(req, res, data || {});

  let savedId = null;
  let client;
  try { client = await pool.connect(); }
  catch (e) { console.error('[data] DB 연결 실패:', e.message); return res.status(503).json({ ok: false, error: '데이터베이스에 연결하지 못했어요' }); }
  let enrolled = 0;
  let applyOrders = null;
  const savedIds = [];   // dataRows로 저장한 줄 id(새로 만든 것 포함)
  try {
    await client.query('BEGIN');
    /* 신청순 번호는 서버 한 곳에서만 붙인다(db/apply-order.js) — 저장 전 상태와 견주어 새 줄·참가↔취소·협력사 바뀜만 본다 */
    const ordersBefore = sheet === 'exhibitors' && (data || dataRows) && action !== 'delete'
      ? await readOrders(client, (dataRows || [data]).map((d) => d && d.id)) : null;
    const orgBefore = sheet === 'orgs' && action !== 'delete' ? await orgsBefore(client, orgIdsIn(req.body || {})) : null;

    if (sheet === 'participations') {
      if (action === 'delete') {
        const ids = row || [];
        await client.query('DELETE FROM participations WHERE id = ANY($1::text[])', [ids]);
      } else if (action === 'replaceAll') {
        await client.query('DELETE FROM participations');
        await bulkUpsert(client, 'participations', 'id', PARTICIPATION_COLS, (rows || []).map(participationFromRow));
      } else if (action === 'batchAppend' || action === 'batchUpsert') {
        const onConflict = action === 'batchAppend' ? 'nothing' : 'update';
        await bulkUpsert(client, 'participations', 'id', PARTICIPATION_COLS, (rows || []).map(participationFromRow), { onConflict });
      } else {
        // upsert(단건) / append(폴백)
        /* 확정일(11번째 칸)을 안 보낸 저장은 확정일을 건드리지 않는다 — 역할만
           고치는 저장이 «참가 확정»을 지우고 있었다 */
        const r = row || [];
        const cols = r.length > 10 ? PARTICIPATION_COLS : PARTICIPATION_COLS.filter((c) => c !== 'confirmed_at');
        await bulkUpsert(client, 'participations', 'id', cols, [participationFromRow(r)]);
      }
    } else {
      const def = TABLES[sheet];
      if (action === 'delete') {
        const ids = row || [];
        /* 기업을 지우기 전에 그 기업을 가리키는 줄이 남았는지 본다 — 남았는데 지우면 연락처·전시·컨택
           기록이 없는 기업을 가리킨다. 합치기(merge.js)는 다 옮긴 뒤 지우니 여기서 0건이다 */
        if (sheet === 'orgs' && ids.length) {
          const refs = await orgRefCounts(client, ids);
          if (refs.length) {
            await client.query('ROLLBACK');
            return res.json({ ok: false, error: '이 기업을 가리키는 기록이 남아 있어요', refs });
          }
        }
        await client.query(`DELETE FROM ${def.table} WHERE ${q(def.pk)} = ANY($1::text[])`, [ids]);
      } else if (dataRows) {
        /* 객체 배열 일괄 저장 — 줄마다 «보낸 칸»만 쓴다.
           전에는 전체 레코드로 취급해 빠진 칸을 null로 덮었다. 업종 빈칸 채우기가
           {id, sectors, updated_at}만 보내면서 기업 이름·웹사이트·메모를 지우고 있었다.
           보낸 칸 모양이 같은 줄끼리 묶어 한 번에 넣는다. */
        const onConflict = action === 'batchAppend' ? 'nothing' : 'update';
        const groups = new Map();   // 칸 목록 → 레코드들
        dataRows.forEach((d) => {
          const rec = {};
          def.columns.forEach((c) => { if (d && d[c] !== undefined) rec[c] = d[c]; });
          const isNew = def.idPrefix !== null && !rec[def.pk];
          if (isNew) rec[def.pk] = genId(def.idPrefix);
          savedIds.push(rec[def.pk]);
          stampCreated(def, rec, isNew);   // 새 줄·고치는 줄은 칸 모양이 달라 아래에서 다른 묶음으로 들어간다
          const cols = def.columns.filter((c) => c in rec);
          const key = cols.join(',');
          if (!groups.has(key)) groups.set(key, { cols, records: [] });
          groups.get(key).records.push(rec);
        });
        for (const g of groups.values()) await bulkUpsert(client, def.table, def.pk, g.cols, g.records, { onConflict });
      } else if (data) {
        // 객체 단건 — 넘어온 키만 갱신
        if (expect) {
          const clash = await checkExpect(client, def, data, expect);
          if (clash) { await client.query('ROLLBACK'); return res.json({ ok: false, ...clash }); }
        }
        savedId = await upsertPartial(client, def, data);
      } else if (action === 'replaceAll') {
        // 여기도 보낸 폭까지만 쓴다 — 섹터 정렬이 4컬럼만 보내면서 canonical을
        // 매번 지우고 있었다(settings-tab.js의 주석이 기대하던 동작이 이것이다).
        const widest = (rows || []).reduce((a, r) => Math.max(a, (r || []).length), 0);
        const cols = columnsCoveredBy(def.columns, { length: widest });
        await client.query(`DELETE FROM ${def.table}`);
        await bulkUpsert(client, def.table, def.pk, cols, (rows || []).map((r) => rowToRecord(cols, r)));
      } else if (action === 'batchAppend' || action === 'batchUpsert') {
        const onConflict = action === 'batchAppend' ? 'nothing' : 'update';
        // 가장 긴 행을 기준으로 컬럼 폭을 잡는다 — 뒤에 새로 붙인 컬럼은 건드리지 않는다
        const widest = (rows || []).reduce((a, r) => Math.max(a, (r || []).length), 0);
        const cols = columnsCoveredBy(def.columns, { length: widest });
        const records = (rows || []).map((r) => {
          const rec = rowToRecord(cols, r);
          if (def.idPrefix !== null && !rec[def.pk]) rec[def.pk] = genId(def.idPrefix);
          return rec;
        });
        await bulkUpsert(client, def.table, def.pk, cols, records, { onConflict });
      } else {
        // upsert(단건) / append(폴백) — 둘 다 실제로는 upsert로 처리해도 안전함
        const cols = columnsCoveredBy(def.columns, row);
        const rec = rowToRecord(cols, row || []);
        if (def.idPrefix !== null && !rec[def.pk]) rec[def.pk] = genId(def.idPrefix);
        await bulkUpsert(client, def.table, def.pk, cols, [rec]);
      }
    }

    if (ordersBefore) applyOrders = await settleApplyOrders(client, ordersBefore, savedId ? [savedId] : savedIds);
    if (orgBefore) enrolled = await enrollTouchedOrgs(client, req.user, orgBefore);

    await client.query('COMMIT');
    const out = savedId ? { ok: true, id: savedId } : { ok: true };
    if (enrolled) out.enrolled = enrolled;
    if (applyOrders && Object.keys(applyOrders).length) out.applyOrders = applyOrders;   // { id: 번호 | '' } — 화면이 바로 맞춘다
    res.json(out); // 신규 생성 시 프론트가 id를 받도록
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(`[data] ${sheet}/${action} 실패:`, e.message);
    res.status(500).json({ ok: false, error: '저장에 실패했어요' }); // 스택은 클라이언트에 노출하지 않음
  } finally {
    client.release();
  }
});

module.exports = router;
