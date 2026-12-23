/* 엑셀 올리기의 세션 찾기(js/features/conference/conf-session-match.js) 확인 — 가짜 값만 쓴다.

   node scripts/test-conf-session-match.mjs        (실패하면 끝 코드 1)

   Water Korea 2027: 세션마다 넣은 «개회사»가 이름으로만 찾혀 하나로 합쳐지던 일(2026-12-22) */
import assert from 'node:assert/strict';
import { planSessions, sessionPlanLines } from '../js/features/conference/conf-session-match.js';

let failed = 0;
const t = (name, fn) => {
  try { fn(); console.log(`ok  - ${name}`); }
  catch (e) { failed++; console.log(`FAIL- ${name}\n      ${e.message.split('\n').join('\n      ')}`); }
};
const S = (title_ko, date, start_at, extra = {}) => ({ title_ko, title_en: extra.en || '', date, start_at, kind: extra.kind || '', ...extra });
const count = (plan, a) => plan.filter(p => p.action === a).length;
/* 저장 흉내 — conf-upload.js와 같이 새 줄은 자리표에 id를 주고 목록에 넣는다 */
const simulate = (existing, rows) => {
  const sp = planSessions(existing, rows);
  const list = [...existing];
  let id = 100;
  sp.plan.forEach(p => {
    if (p.action === 'new') { Object.assign(p.target, { id: `CS-${++id}` }); delete p.target._new; list.push(p.target); }
    else if (p.action === 'update') Object.assign(p.target, { date: p.row.date || p.target.date, start_at: p.row.start_at || p.target.start_at, room: p.row.room || p.target.room });
  });
  return { ...sp, list };
};

t('«개회사» 3줄(일자·시작이 다름) → 세션 3개, 각자 제 시간', () => {
  const rows = [
    S('개회사', '2027-03-17', '09:00', { en: 'Opening Remarks', room: 'A' }),
    S('개회사', '2027-03-17', '14:00', { en: 'Opening Remarks', room: 'B' }),
    S('개회사', '2027-03-18', '09:00', { en: 'Opening Remarks', room: 'C' }),
  ];
  const r = simulate([], rows);
  assert.equal(count(r.plan, 'new'), 3);
  assert.equal(r.list.length, 3);
  assert.deepEqual(r.list.map(x => `${x.date} ${x.start_at}`), ['2027-03-17 09:00', '2027-03-17 14:00', '2027-03-18 09:00']);
  assert.match(sessionPlanLines(r)[0], /새로 3, 이미 있는 것 0$/);
});

t('이름·일자·시작이 모두 같으면 → 세션 1개(파일 안 겹침), 확인 창 «새로 1»', () => {
  const rows = [S('환영사', '2027-03-17', '09:10', { room: 'A' }), S('환영사', '2027-03-17', '9:10', { room: 'B' })];
  const r = simulate([], rows);
  assert.equal(r.list.length, 1);
  assert.equal(r.plan[1].action, 'update');
  assert.equal(r.plan[1].target, r.plan[0].target);
  assert.equal(r.list[0].room, 'B');
  assert.match(sessionPlanLines(r)[0], /새로 1, 이미 있는 것 0, 파일 안에서 겹친 것 1/);
  assert.match(sessionPlanLines(r)[0], /뒷줄 값이 남습니다/);
});

t('기존 세션과 이름·일자·시작이 같으면 → 그 세션을 고침(새로 0)', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '2027-03-17', '09:00') }];
  const r = simulate(ex, [S('개회사', '2027-03-17', '09:00', { room: 'A' })]);
  assert.equal(r.plan[0].action, 'update');
  assert.equal(r.plan[0].target.id, 'CS-1');
  assert.equal(r.timeChanged.length, 0);
});

t('국문은 비고 영문만 같아도 같은 세션', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '2027-03-17', '09:00', { en: 'Opening Remarks' }) }];
  const r = planSessions(ex, [{ title_ko: '', title_en: 'opening remarks ', date: '2027-03-17', start_at: '09:00', kind: '' }]);
  assert.equal(r.plan[0].target?.id, 'CS-1');
});

t('일자·시작이 빈 줄 + 같은 이름 세션 2개 → 고치지 않고 «어느 세션인지 모름»', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '2027-03-17', '09:00') }, { id: 'CS-2', ...S('개회사', '2027-03-18', '09:00') }];
  const r = planSessions(ex, [S('개회사', '', '', { room: 'Z' })]);
  assert.equal(r.plan[0].action, 'ambiguous');
  const lines = sessionPlanLines(r);
  assert.ok(lines.some(l => l.includes('어느 세션인지 모름 1줄') && l.includes('«개회사»(2개)')), lines.join('\n'));
});

t('일자·시작이 빈 줄 + 같은 이름 세션 1개 → 지금처럼 그 세션', () => {
  const ex = [{ id: 'CS-1', ...S('기조강연', '2027-03-17', '10:00') }];
  const r = planSessions(ex, [S('기조강연', '', '', { room: 'Z' })]);
  assert.equal(r.plan[0].target?.id, 'CS-1');
});

t('파일 안 «개회사» 2개 뒤에 일자·시작 빈 «개회사» 줄 → 모름(파일 안 중복도 반영)', () => {
  const r = planSessions([], [S('개회사', '2027-03-17', '09:00'), S('개회사', '2027-03-18', '09:00'), S('개회사', '', '')]);
  assert.deepEqual(r.plan.map(p => p.action), ['new', 'new', 'ambiguous']);
});

t('식사·휴식은 그대로 «종류|일자|시작» (이름 «오찬»이 날마다 있어도 따로)', () => {
  const ex = [{ id: 'CS-1', ...S('오찬', '2027-03-17', '12:00', { kind: 'lunch' }) }];
  const r = planSessions(ex, [S('오찬', '2027-03-17', '12:00', { kind: 'lunch' }), S('오찬', '2027-03-18', '12:00', { kind: 'lunch' })]);
  assert.deepEqual(r.plan.map(p => p.action), ['update', 'new']);
  assert.equal(r.timeChanged.length, 0);
});

t('배정: 이름 하나면 일자·시작 없이 / 여럿이면 «세션 일자»«세션 시작»으로 / 못 고르면 건너뜀', () => {
  const r = simulate([], [
    S('개회사', '2027-03-17', '09:00'), S('개회사', '2027-03-18', '14:00'), S('기조강연', '2027-03-17', '10:00'),
  ]);
  const ix = r.index;
  assert.equal(ix.findForAssign('기조강연', '', '').hit.id, r.list[2].id);
  assert.equal(ix.findForAssign('개회사', '2027-03-18', '14:00').hit.id, r.list[1].id);
  assert.equal(ix.findForAssign('개회사', '2027.3.17', '').hit.id, r.list[0].id);  // 일자만으로 갈리면 그걸로
  assert.equal(ix.findForAssign('개회사', '', '').reason, 'ambiguous');
  assert.equal(ix.findForAssign('개회사', '2027-03-19', '09:00').reason, 'nomatch');
  assert.equal(ix.findForAssign('없는 세션', '', '').reason, 'none');
});

t('기존 «개회사» 1개(합쳐진 것) + 파일 3줄 → 맞는 1줄은 고침, 2줄은 새로·시간 확인 줄 없음(기존 것은 다른 줄이 찾음)', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '2027-03-18', '09:00') }];
  const r = planSessions(ex, [S('개회사', '2027-03-17', '09:00'), S('개회사', '2027-03-17', '14:00'), S('개회사', '2027-03-18', '09:00')]);
  assert.deepEqual(r.plan.map(p => p.action), ['new', 'new', 'update']);
  assert.equal(r.timeChanged.length, 0);
});

t('같은 이름의 기존 세션이 있고 일자·시작만 다르면 → 확인 창에 «시간이 바뀐 것인지, 새 세션인지»', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '2027-03-17', '09:00', { en: 'Opening Remarks' }) }];
  const r = planSessions(ex, [S('개회사', '2027-03-17', '09:30', { en: 'Opening Remarks' })]);
  assert.equal(r.plan[0].action, 'new');
  assert.equal(r.timeChanged.length, 1);
  const lines = sessionPlanLines(r);
  console.log('      ── 확인 창 세션 줄(가짜 값) ──\n' + lines.map(l => '      ' + l).join('\n'));
  assert.ok(lines.some(l => l.includes('시간이 바뀐 것인지, 새 세션인지')));
  assert.ok(lines.some(l => l.includes('«개회사» 지금 2027-03-17 09:00 · 파일 2027-03-17 09:30')));
});

t('엑셀 일련번호·소수 시각도 같은 값으로 본다', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '2027-03-17', '09:00') }];
  const r = planSessions(ex, [S('개회사', '46463', '0.375')]);
  assert.equal(r.plan[0].target?.id, 'CS-1');
});

t('기존 세션 1개의 일자·시작이 비어 있으면 → 그 세션을 채움(새로 0, 시간 경고 없음)', () => {
  const ex = [{ id: 'CS-1', ...S('기조강연', '', '') }];
  const r = simulate(ex, [S('기조강연', '2027-03-17', '10:00', { room: 'A' })]);
  assert.equal(r.plan[0].action, 'update');
  assert.equal(r.plan[0].target.id, 'CS-1');
  assert.deepEqual(r.plan[0].fill, ['date', 'start_at']);
  assert.equal(r.timeChanged.length, 0);
  assert.equal(r.list.length, 1);
  assert.equal(`${r.list[0].date} ${r.list[0].start_at}`, '2027-03-17 10:00');
  const lines = sessionPlanLines(r);
  console.log('      ── 확인 창 세션 줄(가짜 값) ──\n' + lines.map(l => '      ' + l).join('\n'));
  assert.match(lines[0], /새로 0, 이미 있는 것 1$/);
  assert.ok(lines.some(l => l.includes('비어 있던 세션 1개는 파일 값으로 채웁니다')), lines.join('\n'));
  assert.ok(lines.some(l => l.includes('«기조강연» 지금 일자·시작 없음 → 2027-03-17 10:00')), lines.join('\n'));
});

t('기존 세션 1개의 일자만 있고 시작이 비어 있으면 → 일자가 맞을 때만 시작을 채움', () => {
  const ex = [{ id: 'CS-1', ...S('기조강연', '2027-03-17', '') }];
  const ok = planSessions(ex, [S('기조강연', '2027-03-17', '10:00')]);
  assert.equal(ok.plan[0].target?.id, 'CS-1');
  assert.deepEqual(ok.plan[0].fill, ['start_at']);
  const ex2 = [{ id: 'CS-1', ...S('기조강연', '2027-03-17', '') }];
  const no = planSessions(ex2, [S('기조강연', '2027-03-18', '10:00')]);
  assert.equal(no.plan[0].action, 'new');
  assert.equal(no.timeChanged.length, 1);
});

t('기존 세션의 일자·시작이 채워져 있고 다르면 → 지금처럼 새 세션 + 시간 경고(채우지 않음)', () => {
  const ex = [{ id: 'CS-1', ...S('기조강연', '2027-03-17', '10:00') }];
  const r = planSessions(ex, [S('기조강연', '2027-03-17', '11:00')]);
  assert.equal(r.plan[0].action, 'new');
  assert.deepEqual(r.plan[0].fill, []);
  assert.equal(r.timeChanged.length, 1);
  assert.ok(!sessionPlanLines(r).some(l => l.includes('채웁니다')));
});

t('빈 기존 세션 1개 + 같은 이름 파일 3줄 → 첫 줄만 채우고, 다른 시간은 새로·같은 시간은 그 세션', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '', '') }];
  const r = simulate(ex, [S('개회사', '2027-03-17', '09:00'), S('개회사', '2027-03-18', '09:00'), S('개회사', '2027-03-17', '09:00', { room: 'B' })]);
  assert.deepEqual(r.plan.map(p => p.action), ['update', 'new', 'update']);
  assert.deepEqual(r.plan.map(p => p.fill.length), [2, 0, 0]);
  assert.equal(r.plan[2].target.id, 'CS-1');
  assert.equal(r.timeChanged.length, 0);
  assert.deepEqual(r.list.map(x => `${x.date} ${x.start_at}`), ['2027-03-17 09:00', '2027-03-18 09:00']);
  /* 배정도 채운 값으로 찾는다 */
  assert.equal(r.index.findForAssign('개회사', '2027-03-17', '09:00').hit.id, 'CS-1');
});

t('빈 기존 세션이 같은 이름으로 둘이면 → 채우지 않음(누구인지 모름 → 새 세션)', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '', '') }, { id: 'CS-2', ...S('개회사', '', '') }];
  const r = planSessions(ex, [S('개회사', '2027-03-17', '09:00')]);
  assert.equal(r.plan[0].action, 'new');
  assert.deepEqual(r.plan[0].fill, []);
});

t('배정: 같은 이름 세션이 하나뿐이어도 적은 일자·시작이 어긋나면 건너뜀(nomatch), 비우면 이름으로', () => {
  const ex = [{ id: 'CS-1', ...S('기조강연', '2027-03-17', '10:00') }];
  const ix = planSessions(ex, []).index;
  assert.equal(ix.findForAssign('기조강연', '2027-03-18', '').reason, 'nomatch');
  assert.equal(ix.findForAssign('기조강연', '', '11:00').reason, 'nomatch');
  assert.equal(ix.findForAssign('기조강연', '2027-03-17', '10:00').hit.id, 'CS-1');
  assert.equal(ix.findForAssign('기조강연', '2027/3/17', '').hit.id, 'CS-1');
  assert.equal(ix.findForAssign('기조강연', '', '').hit.id, 'CS-1');
});

t('배정: 같은 이름 여럿 + 적은 값으로도 둘 이상 맞음 → ambiguous(못 고름)', () => {
  const ex = [{ id: 'CS-1', ...S('개회사', '2027-03-17', '09:00') }, { id: 'CS-2', ...S('개회사', '2027-03-17', '14:00') }];
  const ix = planSessions(ex, []).index;
  assert.equal(ix.findForAssign('개회사', '2027-03-17', '').reason, 'ambiguous');
  assert.equal(ix.findForAssign('개회사', '', '').reason, 'ambiguous');
  assert.equal(ix.findForAssign('개회사', '2027-03-18', '').reason, 'nomatch');
});

console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);
