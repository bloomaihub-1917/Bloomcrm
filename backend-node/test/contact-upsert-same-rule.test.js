/* contactUpserter sameRule:'org-contact' — 기업DB «담당자 추가»의 같은 사람 기준 (2026-12-17)
   돌리기: backend-node에서 node --test test/contact-upsert-same-rule.test.js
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

test('기업+메일이 맞으면 같은 사람(빈 칸만 채움)', async () => {
  const c = fakeClient();
  const put = await contactUpserter(c, { sameRule: 'org-contact' });
  const r = await put({ ...org, nameKo: '김테스트', email1: 'KIM@gana.test', titleKo: '팀장' });
  assert.strictEqual(r.created, false);
  assert.strictEqual(r.by, '기업+메일');
  assert.ok(c.writes.some((w) => w.sql.startsWith('UPDATE contacts')));
});

test('기업+전화 끝 8자리가 맞으면 같은 사람', async () => {
  const put = await contactUpserter(fakeClient(), { sameRule: 'org-contact' });
  const m = put.match({ ...org, nameKo: '김테스트', phone1: '+82 10 1111 2222' });
  assert.strictEqual(m.by, '기업+전화');
});

test('같은 기업에 이름만 같으면 새 사람 + 의심', async () => {
  const c = fakeClient();
  const put = await contactUpserter(c, { sameRule: 'org-contact' });
  const r = await put({ ...org, nameKo: '김테스트', email1: 'other@gana.test' });
  assert.strictEqual(r.created, true);
  assert.ok(r.suspect && String(r.suspect.id) === '1000000000000001');
  assert.ok(String(r.id).length <= 16);
  const ins = c.writes.find((w) => w.sql.startsWith('INSERT INTO contacts'));
  assert.ok(ins && ins.args.includes('O-1'), '정해진 기업 org_id로 넣는다');
});

test('메일·전화 없이 이름만 같아도 새 사람(기본 기준은 «이름+소속»으로 붙였다)', async () => {
  const strict = await contactUpserter(fakeClient(), { sameRule: 'org-contact' });
  assert.ok(strict.match({ ...org, nameKo: '김테스트' }).suspect);
  const base = await contactUpserter(fakeClient(), {});
  assert.strictEqual(base.match({ ...org, nameKo: '김테스트' }).by, '이름+소속', '기본 기준은 그대로');
});

test('다른 기업 사람과 메일이 같으면 붙이지 않고 의심', async () => {
  const put = await contactUpserter(fakeClient(), { sameRule: 'org-contact' });
  const m = put.match({ ...org, nameKo: '이테스트', email1: 'lee@dara.test' });
  assert.ok(!m.contact);
  assert.match(m.why, /다른 기업/);
});

test('닮은 사람이 없으면 그냥 새 사람', async () => {
  const put = await contactUpserter(fakeClient(), { sameRule: 'org-contact' });
  const r = await put({ ...org, nameKo: '박새사람', email1: 'park@gana.test' });
  assert.strictEqual(r.created, true);
  assert.strictEqual(r.suspect, null);
});
