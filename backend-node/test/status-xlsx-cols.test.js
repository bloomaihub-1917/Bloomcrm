/* 현황표 엑셀 «카테고리»·«직함» 칸(js/domain/status-xlsx-cols.js) — node --test backend-node/test/status-xlsx-cols.test.js
   칸 순서(새 칸만 끼우고 나머지는 그대로) · 카테고리 없음 · 직함 없음 · 업종 여러 개. 이름·번호는 가짜다. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/status-xlsx-cols.js')).href);

const BEFORE = ['No', '명단', '국가', '기업명', '담당자(1) 성명', '부서·직위', '전화', '휴대폰', '이메일', '담당자(2) 성명', '전화', '이메일', '대표 전화', '대표 메일'];

test('칸 순서 — 기업명 뒤 카테고리, 담당자(1) 성명 뒤 직함, 나머지는 예전 순서 그대로', async () => {
  const { STATUS_BASE_COLS } = await load();
  const H = STATUS_BASE_COLS.map(c => c[0]);
  assert.strictEqual(H[H.indexOf('기업명') + 1], '카테고리');
  assert.strictEqual(H[H.indexOf('담당자(1) 성명') + 1], '직함');
  assert.deepStrictEqual(H.filter(h => h !== '카테고리' && h !== '직함'), BEFORE);
});

const canon = (s) => ({ 'cro': 'CRO', '협단체': '협∙단체' })[s.toLowerCase()] || null;
const base = { no: 1, sources: '가명단', name: '가나상사', rep: { phone: '02-000-0000', email: 'info@example.com' }, canon };

test('업종 여러 개 — 정본 이름으로 « | » 연결, 겹침·미분류 빠짐', async () => {
  const { statusBaseValues, STATUS_BASE_COLS } = await load();
  const v = statusBaseValues({ ...base, co: { country: '한국', sectors: ['cro', '협단체', 'CRO', '미분류', '표에없는업종'] },
    p1: { nameKo: '홍길동', titleKo: '팀장', deptKo: '영업팀' } });
  assert.strictEqual(v.length, STATUS_BASE_COLS.length);
  const at = (h) => v[STATUS_BASE_COLS.findIndex(c => c[0] === h)];
  assert.strictEqual(at('카테고리'), 'CRO | 협∙단체 | 표에없는업종');
  assert.strictEqual(at('직함'), '팀장');
  assert.strictEqual(at('부서·직위'), '영업팀 팀장');
  assert.strictEqual(at('대표 메일'), 'info@example.com');
});

test('카테고리 없음·직함 없음·담당자 없음·기업 없음 — 빈칸, 칸 수 그대로', async () => {
  const { statusBaseValues, STATUS_BASE_COLS } = await load();
  const n = STATUS_BASE_COLS.length;
  const ci = STATUS_BASE_COLS.findIndex(c => c[0] === '카테고리'), ti = STATUS_BASE_COLS.findIndex(c => c[0] === '직함');
  for(const args of [
    { co: { sectors: [] }, p1: { nameKo: '김철수' } },
    { co: { sectors: undefined }, p1: { nameEn: 'Kim', titleEn: 'Manager' } },
    { co: null, p1: null },
    { co: undefined, p1: undefined, rep: undefined },
  ]){
    const v = statusBaseValues({ ...base, ...args });
    assert.strictEqual(v.length, n);
    assert.strictEqual(v[ci], '');
    assert.strictEqual(v[ti], args.p1?.titleEn || '');
  }
});
