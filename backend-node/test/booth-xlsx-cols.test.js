/* 부스 현황 엑셀 «카테고리» 칸(js/domain/booth-xlsx-cols.js) — node --test backend-node/test/booth-xlsx-cols.test.js
   칸 순서(업체명(영문) 뒤에 카테고리만 끼우고 나머지는 그대로) · 여러 개 « | » · 없으면 빈칸. 이름은 가짜다. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/booth-xlsx-cols.js')).href);

/* 12-16 이전 exportBoothStatus의 칸 — 층 있는 행사 기준 */
const BEFORE = ['신청순', '부스번호', '부스 정렬', '업체명(국문)', '업체명(영문)', '층', '부스 타입', '칸 수', '수량', '공동 부스', '등급',
  '배정 확정', '시공사', '시공사 담당자', '시공사 연락처', '부스 도면', '도면 받은 날', '모기업'];

test('칸 순서 — 업체명(영문) 바로 뒤 카테고리, 나머지는 예전 순서 그대로', async () => {
  const { boothStatusCols } = await load();
  const H = boothStatusCols(true).map(c => c[0]);
  assert.strictEqual(H[H.indexOf('업체명(영문)') + 1], '카테고리');
  assert.strictEqual(H[H.indexOf('업체명(국문)') + 1], '업체명(영문)');
  assert.deepStrictEqual(H.filter(h => h !== '카테고리'), BEFORE);
  assert.ok(boothStatusCols(true).every(([h, w]) => h && w > 0));
});

test('층 없는 행사 — 층 칸만 빠지고 카테고리는 그대로 업체명 옆', async () => {
  const { boothStatusCols } = await load();
  const H = boothStatusCols(false).map(c => c[0]);
  assert.ok(!H.includes('층'));
  assert.strictEqual(H[H.indexOf('업체명(영문)') + 1], '카테고리');
  assert.deepStrictEqual(H.filter(h => h !== '카테고리'), BEFORE.filter(h => h !== '층'));
});

test('카테고리 여러 개 — « | »로 잇고 겹침·미분류는 뺀다', async () => {
  const { boothCategoryCell } = await load();
  assert.strictEqual(boothCategoryCell(['대행사', 'IT솔루션']), '대행사 | IT솔루션');
  assert.strictEqual(boothCategoryCell(['판촉(기념품,굿즈)', '판촉(기념품,굿즈)', '미분류']), '판촉(기념품,굿즈)');
  assert.strictEqual(boothCategoryCell(['CRO']), 'CRO');
});

test('카테고리 없음 — 빈칸', async () => {
  const { boothCategoryCell } = await load();
  assert.strictEqual(boothCategoryCell([]), '');
  assert.strictEqual(boothCategoryCell(undefined), '');
  assert.strictEqual(boothCategoryCell(['미분류']), '');
});
