/* 기업리스트 보기 부스 참여/신청 중/협력사/기타/전체(오너 12-16·12-17) — node --test backend-node/test/exh-confirmed.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = (f) => import(pathToFileURL(path.join(__dirname, '../../js', f)).href);

test('기본은 부스 참여, 필터·검색으로 좁힌 동안의 기본은 전체', async () => {
  const { confValue, exhUi } = await load('features/exhibition/exh-ui.js');
  assert.equal(exhUi.confPick, null);
  assert.equal(confValue(null, 'a', false), 'booth');
  assert.equal(confValue(null, 'a', true), 'all');
});

test('고른 값은 고른 조건에서만 산다 — 다른 필터로 가면 그 조건의 기본, 돌아오면 고른 값', async () => {
  const { confValue } = await load('features/exhibition/exh-ui.js');
  const pick = { ctx: 'a', v: 'pre' };
  assert.equal(confValue(pick, 'a', false), 'pre');
  assert.equal(confValue(pick, 'b', true), 'all');
  assert.equal(confValue(pick, 'b', false), 'booth');
});

test('가르기와 세기 — 네 쪽의 합 = 전체, 한 기업은 한 쪽에만, 취소·뺀 기업(off)은 어느 쪽에도 없다', async () => {
  const { splitConf, countConf, confRest } = await load('features/exhibition/exh-ui.js');
  const list = ['booth', 'booth', 'pre', 'book', 'book', 'etc'].map((k, id) => ({ id, k }));
  const n = countConf(list, (x) => x.k);
  assert.deepEqual(n, { booth: 2, pre: 1, book: 2, etc: 1, all: 6 });
  assert.equal(n.booth + n.pre + n.book + n.etc, n.all);
  for (const k of ['booth', 'pre', 'book', 'etc', 'all']) assert.equal(splitConf(list, k, (x) => x.k).length, n[k], k);
  assert.equal(confRest(n, 'booth'), '신청 중(부스 전) 1곳·협력사 2곳·기타 1곳');
  assert.equal(confRest({ booth: 2, pre: 0, book: 0, etc: 0 }, 'booth'), '');
  assert.equal(countConf([{ k: 'off' }], (x) => x.k).booth, 0);
});
