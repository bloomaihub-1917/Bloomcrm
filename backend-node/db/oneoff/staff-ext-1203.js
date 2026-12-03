/* 직원 자리 번호(내선) 등록 — settings key='staff_ext' (2026-12-03)
   { <로그인 메일 앞부분>: { name, title, ext } } 한 줄. 메일 칸 {보내는사람}·{보내는사람전화}가 읽는다.
   휴대폰 번호는 넣지 않는다. 이미 있는 키는 이 목록 값으로 덮고, 목록에 없는 키는 그대로 둔다.
   저장 전 settings 'staff_ext' 한 줄을 db/backups/staff-ext-1203-backup-<시각>.json 으로 백업(없으면 null) — 커밋 안 함.
   node db/oneoff/staff-ext-1203.js [--apply]   (기본 시험 실행) */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../pool');
const BK = path.join(__dirname, '..', 'backups');   // db/backups/ — .gitignore 대상(커밋 안 함)
fs.mkdirSync(BK, { recursive: true });

const APPLY = process.argv.includes('--apply');
const STAFF = {
  idea: ['류제원', '대표', '02-2631-7702'], qoo: ['이해존', '이사', '070-7772-7055'], twins: ['강장원', '이사', '070-7772-8066'],
  snl: ['이시내', '실장', '070-7772-7054'], cdakyo: ['정다교', '차장', '070-7772-6098'], hk: ['정회경', '차장', '070-7772-7052'],
  hycho: ['조형윤', '차장', '070-7772-6096'], goo: ['이병연', '과장', '070-7772-8068'], '0207tpgus': ['백세현', '팀장', '070-7772-8067'],
  mingji: ['우지안', '주임', '070-7772-7051'], jryu: ['류재영', '사원', '070-7772-6832'], hisong73: ['송혜인', '사원', '070-7772-6833'],
  kisumin: ['이수민', '사원', '070-7772-6097'],
};

(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query("SELECT value FROM settings WHERE key = 'staff_ext'" + (APPLY ? ' FOR UPDATE' : ''));
    const cur = rows.length ? JSON.parse(rows[0].value || '{}') : {};
    if (APPLY) { const bak = path.join(BK, `staff-ext-1203-backup-${Date.now()}.json`); fs.writeFileSync(bak, rows.length ? rows[0].value : 'null'); console.log('백업:', bak); }
    const next = { ...cur };
    for (const [k, [name, title, ext]] of Object.entries(STAFF)) {
      if (!/^\d{2,3}-\d{3,4}-\d{4}$/.test(ext) || /^01[016789]/.test(ext)) throw new Error('자리 번호 형식 이상(휴대폰 금지): ' + k + ' ' + ext);
      console.log((cur[k] ? '고침' : '추가') + ':', k, name, title, ext);
      next[k] = { name, title, ext };
    }
    if (APPLY) {
      if (rows.length) await client.query("UPDATE settings SET value = $1 WHERE key = 'staff_ext'", [JSON.stringify(next)]);
      else await client.query("INSERT INTO settings (key, value) VALUES ('staff_ext', $1)", [JSON.stringify(next)]);
      await client.query('COMMIT'); console.log('저장했어요. 직원 수:', Object.keys(next).length);
    } else { await client.query('ROLLBACK'); console.log('시험 실행 — 저장 안 함 (--apply). 저장 시 직원 수:', Object.keys(next).length); }
  } catch (e) { await client.query('ROLLBACK'); console.error(e.message); process.exitCode = 1; } finally { client.release(); process.exit(); }
})();
