/* contactUpserter put(v, { differentFrom }) — 기업DB «담당자 추가»에서 «다른 사람(새로 추가)»을 고른 경우 (2026-12-17)
   돌리기: backend-node에서 node --test test/contact-upsert-different.test.js
   DB 없이 가짜 client로 돌린다(운영 DB에 닿지 않는다). 이름·메일은 지어낸 값. */
const test = require('node:test');
const assert = require('node:assert');
const { contactUpserter } = require('../db/contact-upsert');

const ORGS = [{ id: 'O-1', name_ko: '가나바이오', name_en: 'Gana Bio', abbr: '가나', aliases: '' },
  { id: 'O-2', name_ko: '다라제약', name_en: '', abbr: '다라', aliases: '' }];
const PEOPLE = [
  { id: '1000000000000001', nameKo: '김테스트', orgKo: '가나바이오', org_id: 'O-1', email1: 'kim@gana.test', phone1: '010-1111-2222' },
  { id: '1000000000000002', nameKo: '이테스트', orgKo: '다라제약', org_id: 'O-2', email1: 'lee@dara.test', phone1: '' },
];
function fakeClient(){
  const writes = [];
  return {
    writes,
    async query(sql, args){
      if (/FROM orgs/.test(sql)) return { rows: ORGS };
      if (/max\(id::numeric\)/.test(sql)) return { rows: [{ m: '1000000000000002' }] };
      if (/FROM contacts/.test(sql)) return { rows: PEOPLE.map((p) => ({ ...p })) };
      writes.push({ sql: sql.trim().split(/\s+/).slice(0, 3).join(' '), args });
      return { rows: [] };
    },
  };
}
const org = { org_id: 'O-1', orgKo: '가나바이오', orgEn: 'Gana Bio' };
const KIM = '1000000000000001';

test('기준은 그대로 — 메일·전화·이름+소속', async () => {
  const put = await contactUpserter(fakeClient(), {});
  assert.strictEqual(put.match({ ...org, nameKo: '김테스트', email1: 'KIM@gana.test' }).by, '메일');
  assert.strictEqual(put.match({ ...org, nameKo: '김테스트', phone1: '+82 10 1111 2222' }).by, '전화');
  assert.strictEqual(put.match({ ...org, nameKo: '김테스트', email1: 'other@gana.test' }).by, '이름+소속');
});

test('«이름+소속»만 맞고 다른 사람으로 확인 → 새 사람(정해진 org_id, 16자리 id) + 의심', async () => {
  const c = fakeClient();
  const put = await contactUpserter(c, {});
  const r = await put({ ...org, nameKo: '김테스트', email1: 'other@gana.test' }, { differentFrom: KIM });
  assert.strictEqual(r.created, true);
  assert.strictEqual(String(r.suspect.id), KIM);
  assert.ok(String(r.id).length <= 16);
  const ins = c.writes.find((w) => w.sql.startsWith('INSERT INTO contacts'));
  assert.ok(ins && ins.args.includes('O-1'));
  assert.ok(!c.writes.some((w) => w.sql.startsWith('UPDATE contacts')), '김테스트는 건드리지 않는다');
  assert.strictEqual(put.stat.suspects.length, 1);
});

test('확인 없이(같은 사람) → 그 사람에 붙고 빈 칸만 채움', async () => {
  const c = fakeClient();
  const put = await contactUpserter(c, {});
  const r = await put({ ...org, nameKo: '김테스트', titleKo: '팀장' });
  assert.strictEqual(r.created, false);
  assert.strictEqual(r.by, '이름+소속');
  assert.ok(c.writes.some((w) => w.sql.startsWith('UPDATE contacts')));
});

test('메일이 맞으면 «다른 사람» 확인이 와도 같은 사람', async () => {
  const put = await contactUpserter(fakeClient(), {});
  const r = await put({ ...org, nameKo: '김테스트', email1: 'kim@gana.test' }, { differentFrom: KIM });
  assert.strictEqual(r.created, false);
  assert.strictEqual(r.by, '메일');
});

test('differentFrom이 다른 사람 id면 무시(그대로 붙음)', async () => {
  const put = await contactUpserter(fakeClient(), {});
  const r = await put({ ...org, nameKo: '김테스트' }, { differentFrom: '1000000000000002' });
  assert.strictEqual(r.created, false);
});

test('다른 기업 사람과 메일·이름이 같으면 그 사람(소속은 그대로 — 화면이 «다른 기업 소속» 경고)', async () => {
  const c = fakeClient();
  const put = await contactUpserter(c, {});
  const r = await put({ ...org, nameKo: '이테스트', email1: 'lee@dara.test' });
  assert.strictEqual(r.created, false);
  assert.strictEqual(r.id, '1000000000000002');
  const upd = c.writes.find((w) => w.sql.startsWith('UPDATE contacts'));
  assert.ok(!upd || !upd.args.includes('O-1'), 'org_id는 비어 있을 때만 채운다 — 다른 기업 사람의 org_id는 그대로');
});
