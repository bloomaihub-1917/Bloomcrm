/* 국내·해외 판정 정본(js/domain/country.js) — node --test backend-node/test/country.test.js
   오너 12-24: 국가 칸이 정본, «-»·빈 값은 미확인, 전화는 제안만. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/country.js')).href);

test('국가 칸 하나로 국내·해외·미확인', async () => {
  const { countryRegion, orgRegion, isHomeCountry, isAbroadCountry } = await load();
  for(const v of ['대한민국', '한국', 'Korea', 'KR', 'kor', 'Republic of Korea', ' korea(south) ']) assert.strictEqual(countryRegion(v), 'home', v);
  for(const v of ['중국', 'China', 'US', '미국', '헝가리']) assert.strictEqual(countryRegion(v), 'abroad', v);
  for(const v of ['', '-', ' - ', null, undefined]) assert.strictEqual(countryRegion(v), 'unknown', String(v));
  /* 본사(hq)는 보지 않는다 — 본사 «-»가 해외로 세던 버그 */
  assert.strictEqual(orgRegion({ country: '', hq: '-' }), 'unknown');
  assert.strictEqual(orgRegion({ country: '', hq: '미국' }), 'unknown');
  assert.strictEqual(isHomeCountry('-'), false);
  assert.strictEqual(isAbroadCountry('-'), false);
});

test('전화 국가번호 제안 — 국가가 빌 때만, 해외 번호만', async () => {
  const { phoneCountrySuggestion, suggestionText } = await load();
  const s = phoneCountrySuggestion('', ['+86 138 0000 0000', '010-0000-0000', '+86-21-0000-0000 / +82 2 000 0000']);
  assert.deepStrictEqual(s, { country: '중국', count: 2, others: [] });
  assert.strictEqual(suggestionText(s), '국가를 중국으로 둘까요?');
  assert.strictEqual(suggestionText({ country: '싱가포르' }), '국가를 싱가포르로 둘까요?');
  assert.strictEqual(suggestionText({ country: '일본' }), '국가를 일본으로 둘까요?');
  assert.strictEqual(phoneCountrySuggestion('중국', ['+86 1']), null);     // 이미 적혀 있으면 묻지 않는다
  assert.strictEqual(phoneCountrySuggestion('-', ['+82 10 0000 0000', '02-000-0000']), null);   // 한국 번호뿐
  assert.strictEqual(phoneCountrySuggestion('', []), null);
});
