/* 컨택 «상담 중» 상담 메모 칸 4개 (2026-12-13 오너 «B안대로») — 이야기가 잘된 곳을 명단 줄에 이어 적는다.
   «상담 중» 표시는 기존 tags에 한 단어(마이그레이션 없음). 여기는 글 칸만:
     want_booth  희망 부스(희망만 — 확정 부스 타입·수량은 참가 확정 뒤 전시 진행 탭 exhibitors가 정본)
     budget      예산
     decider     결정권자(글 — 연락처 id 칸이 아니다. CLAUDE.md «연락처 id를 가리키는 곳»에 더하지 않는다)
     next_todo   다음 할 일(날짜는 기존 next_at)
   코드보다 먼저 운영에 돌린다(CLAUDE.md) — 칸이 없는 DB에 새 코드가 저장하면 «컨택 명단 저장»이 실패한다.
   ADD COLUMN IF NOT EXISTS라 다시 돌려도 안전하다. 칸을 더하다 실패하거나 확인에서 빠진 칸이 있으면 종료 코드 1.
     cd backend-node && node db/migrations/add-round-member-deal.js */
require('dotenv').config();
const { Pool } = require('@neondatabase/serverless');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const COLS = ['want_booth', 'budget', 'decider', 'next_todo'];

(async () => {
  let failed = false;
  try {
    for (const c of COLS) {
      try {
        await pool.query(`ALTER TABLE round_members ADD COLUMN IF NOT EXISTS ${c} TEXT`);
      } catch (e) {
        console.error(`✗ round_members.${c} 칸을 더하지 못했어요 — ${e.message}`);
        console.error('  DATABASE_URL·권한·round_members 표가 있는지 확인하세요. 코드 배포는 멈추세요.');
        failed = true;
        break;
      }
    }
    if (!failed) {
      // 지금 접속한 스키마의 round_members만 본다 — 다른 스키마에 같은 이름 표가 있어도 «있음»으로 잘못 세지 않게
      const { rows } = await pool.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'round_members' AND column_name = ANY($1)`, [COLS]);
      const have = new Set(rows.map((r) => r.column_name));
      COLS.forEach((c) => console.log(`${have.has(c) ? '✓' : '✗'} round_members.${c}`));
      if (have.size === COLS.length) console.log('✓ 상담 메모 칸 4개 — 이제 코드를 배포해도 돼요');
      else { console.error('✗ 빠진 칸이 있어요 — 코드 배포 전에 확인하세요'); failed = true; }
    }
  } catch (e) {
    console.error(`✗ 칸 확인에 실패했어요 — ${e.message}`);
    failed = true;
  } finally {
    await pool.end();
  }
  if (failed) process.exit(1);
})();
