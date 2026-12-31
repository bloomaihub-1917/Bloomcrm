/* 부스 타입 → 종류 정본(js/domain/booth-kind.js) — node --test backend-node/test/booth-kind.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/booth-kind.js')).href);

test('EVK 이름 — 크기가 붙어도 독립은 도면, 조립은 간판', async () => {
  const { boothKindOf, isSelfBuild } = await load();
  for (const t of ['독립부스 (3*3)', '독립부스 (2*3)', '독립부스(3*3)', '독립부스', ' 독립 부스 (3*3) ']) assert.equal(boothKindOf(t), 'self', t);
  for (const t of ['조립부스 (3*3)', '조립부스']) assert.equal(boothKindOf(t), 'fascia', t);
  assert.equal(isSelfBuild({ booth_type: '독립부스 (3*3)' }), true);
  assert.equal(isSelfBuild({ booth_type: '조립부스 (3*3)' }), false);
});

test('KIC 이름은 전과 똑같다', async () => {
  const { boothKindOf } = await load();
  assert.equal(boothKindOf('Self-Construction'), 'self');
  for (const t of ['Octanium (Standard)', 'Octanium (Black)']) assert.equal(boothKindOf(t), 'fascia');
  for (const t of ['Block System A', 'Block System B', 'Block System C', 'Lighting Booth']) assert.equal(boothKindOf(t), 'print');
});

test('미지정·부스 없음·모르는 이름은 해당 없음 — 지어내지 않는다', async () => {
  const { boothKindOf, isSelfBuild } = await load();
  for (const t of ['', null, undefined, 'No Booth', '푸드트럭', '비독립부스']) assert.equal(boothKindOf(t), '', String(t));
  assert.equal(isSelfBuild(null), false);
});

test('EVK 친환경 특별관도 간판(오너 12-31) — 크기 글자가 붙어도 같다, 다른 이름은 그대로', async () => {
  const { boothKindOf, isSelfBuild } = await load();
  for (const t of ['친환경 특별관 6㎡', '친환경 특별관', '친환경특별관 (2*3)']) assert.equal(boothKindOf(t), 'fascia', t);
  assert.equal(isSelfBuild({ booth_type: '친환경 특별관 6㎡' }), false);
  for (const t of ['특별관', '비친환경 특별관', '친환경 부스']) assert.equal(boothKindOf(t), '', t);
});
