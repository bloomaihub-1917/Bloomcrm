/* 이벤트코리아 2027 — 메일 양식 보관함에 «전시 신청서 송부»·«전시 인보이스 송부»·«전시 신청서+인보이스 송부» 3개 추가 (2026-12-03)
   문구 정본: 오너 확정 «전시_신청서_인보이스_양식_1203.md». part=contact, scope=EVK(컨택 메일 창 «양식 불러오기»).
   단순 텍스트 메일(본문이 태그로 시작하지 않으면 텍스트로 나간다 — contact-mail.js bodyOf).
   칸: {기업} {담당자} {직함} + 맺음말 {보내는사람}(내 이름)·{보내는사람전화}(내 자리 번호, 없으면 대표번호) —
   직원 자리 번호는 settings key='staff_ext'(db/oneoff/staff-ext-1203.js).
   id가 정해져 있어 다시 돌려도 겹치지 않는다(이미 있으면 건너뜀). 기존 양식은 건드리지 않는다.
   저장 전 보관함 전체를 db/backups/mail-library-evk-exh-forms-1203-backup-<시각>.json 으로 백업(커밋 안 함).
   node db/oneoff/mail-library-evk-exh-forms-1203.js [--apply]   (기본 시험 실행 — 저장 안 함, 미리보기 JSON만 씀) */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../pool');
const BK = path.join(__dirname, '..', 'backups');   // db/backups/ — .gitignore 대상(커밋 안 함)
fs.mkdirSync(BK, { recursive: true });

const APPLY = process.argv.includes('--apply');
const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

const greet = `{기업} {담당자} {직함}님, 안녕하세요.
이벤트코리아 2027 운영사무국입니다.
전시 참가를 신청해 주셔서 감사합니다.`;
const overview = `■ 행사 개요
- 일정: 2027년 1월 26일(화) ~ 27일(수)
- 장소: SETEC 제2·3전시장
- 주최·주관: 이벤트넷, ㈜스튜디오블룸`;
const pay = `■ 결제 안내
- 입금 기한: 2026년 12월 24일(목)까지
- 입금 계좌는 첨부한 인보이스를 확인해 주세요.
- 카드 결제를 원하시면 eventexpo.biz에 회원가입하신 뒤 결제하실 수 있습니다.

■ 세금계산서
- 세금계산서는 입금 전 발행(청구)과 입금 후 발행(영수) 모두 가능합니다.
- 입금 전에 세금계산서 발행을 원하시면 담당자 연락처와 사업자등록증을 이 메일로 회신해 주세요.`;
const close = `궁금한 점은 이 메일로 회신하시거나 아래 연락처로 문의해 주세요.

이벤트코리아 2027 운영사무국 {보내는사람}
{보내는사람전화} / eventkoreabiz@gmail.com / eventkorea.biz`;
const mk = (lead, ...mid) => [greet, lead, overview, ...mid, close].join('\n\n');

const NEW = [
  { id: 'T-evk-exh-form', name: '전시 신청서 송부',
    subject_ko: '[이벤트코리아 2027] 전시 참가 신청서 송부 – {기업}',
    body_ko: mk('전시 참가 신청서를 첨부해 보내드립니다. 작성하고 날인하신 뒤 이 메일로 회신해 주세요. 신청서를 받으면 확인 후 인보이스를 보내드리겠습니다.') },
  { id: 'T-evk-exh-invoice', name: '전시 인보이스 송부',
    subject_ko: '[이벤트코리아 2027] 전시 참가 인보이스 송부 – {기업}',
    body_ko: mk('신청하신 부스 구성에 따른 인보이스를 첨부해 보내드립니다.', pay) },
  { id: 'T-evk-exh-form-invoice', name: '전시 신청서+인보이스 송부',
    subject_ko: '[이벤트코리아 2027] 전시 참가 신청서 및 인보이스 송부 – {기업}',
    body_ko: mk('전시 참가 신청서와 인보이스를 함께 첨부해 보내드립니다.\n1. 신청서를 작성하고 날인해서 회신해 주세요.\n2. 인보이스 금액을 결제해 주세요(아래 결제 안내).', pay) },
].map((t) => ({ ...t, scope: 'EVK', part: 'contact', subject_en: '', body_en: '' }));

(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query("SELECT value FROM settings WHERE key = 'mail_library'" + (APPLY ? ' FOR UPDATE' : ''));
    if (!rows.length) throw new Error("settings 'mail_library' 없음");
    const list = JSON.parse(rows[0].value || '[]');
    if (APPLY) { const bak = path.join(BK, `mail-library-evk-exh-forms-1203-backup-${Date.now()}.json`); fs.writeFileSync(bak, rows[0].value); console.log('백업:', bak); }
    const at = kst();
    for (const it of NEW) {
      if (list.some((x) => x.id === it.id)) { console.log('건너뜀(이미 있음):', it.name); continue; }
      list.push({ ...it, updated_at: at, updated_by: '스크립트' });
      console.log('추가:', it.name, '·', it.body_ko.length, '자');
    }
    if (APPLY) {
      await client.query("UPDATE settings SET value = $1 WHERE key = 'mail_library'", [JSON.stringify(list)]);
      await client.query('COMMIT'); console.log('저장했어요. 보관함 양식 수:', list.length);
    } else {
      fs.writeFileSync(path.join(BK, 'mail-library-evk-exh-forms-1203-preview.json'), JSON.stringify(NEW, null, 1));
      await client.query('ROLLBACK'); console.log('시험 실행 — 저장 안 함 (--apply). 보관함 양식 수(저장 시):', list.length);
    }
  } catch (e) { await client.query('ROLLBACK'); console.error(e.message); process.exitCode = 1; } finally { client.release(); process.exit(); }
})();
