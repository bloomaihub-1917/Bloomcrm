/* 그래픽 해당·비품 발주 완료·배정 확정 판정 정본(js/domain/exh-done.js) — node --test backend-node/test/exh-done.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../js/domain/exh-done.js')).href);
const g = (o = {}) => ({ category: 'graphic', ...o });
const e = (o = {}) => ({ category: 'equip', ...o });

test('그래픽 — 추가 주문 줄이 있으면 주문일이 비어도 해당', async () => {
  const { graphicOrdered } = await load();
  assert.equal(graphicOrdered({}, [g()]), true);
  assert.equal(graphicOrdered({ graphic_ordered_at: '2026-12-01' }, []), true);   // 주문일만 등록
  assert.equal(graphicOrdered({}, []), false);
  assert.equal(graphicOrdered({}, [e()]), false);
});
test('그래픽 — 전부 취소면 주문일이 남아도 해당 없음, 하나라도 살아 있으면 해당', async () => {
  const { graphicOrdered } = await load();
  const x = { graphic_ordered_at: '2026-12-01' }, v = g({ voided_at: '2026-12-05' });
  assert.equal(graphicOrdered(x, [v]), false);
  assert.equal(graphicOrdered(x, [v, g()]), true);
});
test('그래픽 — 부스에 딸려 오는 것은 기본 시공이 센다', async () => {
  const { graphicOrdered } = await load();
  assert.equal(graphicOrdered({}, [g({ origin: 'booth' }), g({ origin: 'booth-exc' })]), false);
  assert.equal(graphicOrdered({ graphic_ordered_at: '2026-12-01' }, [g({ origin: 'booth', voided_at: 'x' })]), true);
});
test('비품 — 발주일이 다 있어야 완료, 취소·비용 분담 줄은 뺀다', async () => {
  const { equipOrderState } = await load();
  const st = (...l) => { const r = equipOrderState(l); return [r.state, r.n, r.of]; };
  const d = { done_at: '2026-12-10' };
  assert.deepEqual(st(), ['na', 0, 0]);
  assert.deepEqual(st(g(d)), ['na', 0, 0]);
  assert.deepEqual(st(e(), e({ origin: 'booth' })), ['todo', 0, 2]);
  assert.deepEqual(st(e(d), e()), ['part', 1, 2]);
  assert.deepEqual(st(e(d), e({ voided_at: 'x' }), e({ shared_ref: 'S1' })), ['done', 1, 1]);
});
test('부스 — 배정 확정이면 번호가 없어도 끝', async () => {
  const { boothConfirmed, boothNoText } = await load();
  for (const x of [{ booth_confirmed: 'yes' }, { booth_confirmed_at: '2026-12-01' }]) { assert.equal(boothConfirmed(x), true); assert.equal(boothNoText(x), '번호 없이 확정'); }
  assert.equal(boothConfirmed({ booth_no: '12' }), false);   // 번호만으로 확정으로 보지 않는다
  assert.equal(boothNoText({}), '미배정');
});
