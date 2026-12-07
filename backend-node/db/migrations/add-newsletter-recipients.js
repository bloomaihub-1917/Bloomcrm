/* ══════════════════════════════════════════════════════════════
   add-newsletter-recipients.js — 뉴스레터 발송 명단 표 (2026-12-07)

   뉴스레터를 보낼 주소는 연락처(contacts)와 따로 둔다. 업체 홍보메일에 같이 찍혀 온 주소처럼
   이름도 소속도 모르는 메일 주소가 대부분이라, 연락처로 넣으면 Master DB에 «이름 없음»이
   수십 명씩 생기고 중복 찾기·기업DB 미연결 점검을 흐린다. 그래서 «메일 주소 한 줄 = 한 명»으로
   여기 모으고, 이미 아는 사람·기업이면 id만 이어 둔다(contact_id·org_id).

   칸
     email           소문자로 저장, 겹치면 안 된다(UNIQUE) — 한 주소에 한 줄
     name            아는 경우만(연결된 연락처 이름 등)
     org_name        기업명 — 추정이면 org_guess에 근거(같은 도메인 기존 연락처 / 기업DB 홈페이지)
     source          어디서 왔나: «쇼올 메일 2026-12-05 수신자»
     added_at        넣은 날(YYYY-MM-DD), added_by 넣은 사람·스크립트
     unsubscribed_at 수신거부한 날 — 비어 있으면 보낸다. unsubscribe_note 사유
     contact_id      Master DB 연락처 id(있으면) — 연락처 id를 바꾸거나 합칠 때 같이 고친다(CLAUDE.md)
     org_id          기업DB id(있으면)
     note            메모

     node db/migrations/add-newsletter-recipients.js     (다시 돌려도 안전 — IF NOT EXISTS)
══════════════════════════════════════════════════════════════ */
require('dotenv').config();
const pool = require('../pool');

const SQL = `
CREATE TABLE IF NOT EXISTS newsletter_recipients (
  id               TEXT PRIMARY KEY,
  email            TEXT NOT NULL,
  name             TEXT,
  org_name         TEXT,
  org_guess        TEXT,
  source           TEXT,
  added_at         TEXT,
  added_by         TEXT,
  unsubscribed_at  TEXT,
  unsubscribe_note TEXT,
  contact_id       TEXT,
  org_id           TEXT,
  note             TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_newsletter_email ON newsletter_recipients (lower(email));
CREATE INDEX IF NOT EXISTS idx_newsletter_contact ON newsletter_recipients (contact_id);
`;

if (require.main === module) (async () => {
  try {
    await pool.query(SQL);
    const n = (await pool.query(`SELECT count(*)::int n FROM newsletter_recipients`)).rows[0].n;
    console.log(`newsletter_recipients 표 준비 완료 — 지금 ${n}줄`);
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end?.();
  }
})();

module.exports = { SQL };
