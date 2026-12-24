/* ══════════════════════════════════════════════════════════════
   domain/contact-fulldb.js — «컨택 전체 다운로드»의 줄 규칙 (정본은 이 파일 한 곳)

   12-18 오너가 고친 «20261218_컨택_전체DB.xlsx» 양식을 화면 단추로 받게 한다(행사 전체 컨택 머리 «컨택 전체 다운로드»).
   시트 6장 — 기업 단위 / 해외 / 바이어 / 컨택 기록 전체 / 담당자 단위 / 요약. 열 이름·순서·너비·가운데 정렬은 FULLDB_COLS 한 곳.
   «바이어»는 «기업 단위»와 같은 26열 — 차수 이름이 «[바이어]-»로 시작하는 차수에 명단 줄이 있는 기업을 옮긴다(오너 12-18).
   «해외»도 같은 26열 — 바이어가 아닌 기업 중 국가 칸이 해외인 기업(판정 domain/country.js orgRegion, 오너 12-24).
   두 시트로 간 기업은 «기업 단위»에서 빠진다. 컨택 기록 전체·담당자 단위·요약 숫자는 세 시트를 합친 전체 기준.
   서식(색·병합·숨김·틀 고정)은 features/contact/contact-fulldb-export.js가 입힌다.

   규칙(기준 파일 «요약» 94~103행을 옮김):
     범위        보고 있는 행사의 차수에 달린 기록만. 다른 행사 기록은 넣지 않고 요약에 건수만
     제외        테스트 기업(스튜디오블룸) · DM 반송 말고는 기록이 없는 기업
     기업 출처    orgs.source 원문
     출처 종류    ① 비면 «(비어 있음)» ② « / »로 여러 값이면 첫 값 ③ EVENT KOREA·EVENT_KOREA·이벤트코리아·이벤트 코리아로 시작 → «이벤트 코리아»
                 ④ 맨 앞 연도(4자리) 지움 ⑤ 4자리 이상 숫자부터 끝까지(괄호 포함) 지움
     명단 출처    round_members.source 원문(그 기업의 명단 줄, 여러 개면 « / »)
     담당자 출처  contacts.source 원문 · 출처 구분 = contacts.origin → CONTACT_ORIGINS 이름
     기록 출처    contact_attempts.source «xlsx:<일시>» → «엑셀 올리기(일회성 스크립트) <일시>», 비면 빈칸
     TM/DM 구분  기록 채널 정본(contact-stats.js chKeyOf) — TM은 TM, DM·문자는 DM. «방식» 칸은 문자 채널이면 «문자»
     TM 회차     명단 줄 tags에 «2차 TM»이 있고 TM2_START 이후 기록이면 2차, 나머지 TM은 1차(rounds.js phaseAttempts와 같은 기준).
                 3차는 아직 규칙이 없어 칸만 둔다(비어 있음)
     회차 칸 값   일시·결과 = 그 회차의 마지막 기록, 메모 = 그 회차 기록 메모 문구만 오래된 순으로 줄바꿈
     DM          발송일만 — 반송·회신이 아닌 DM 기록의 날짜를 겹치지 않게 모아 1차·2차·3차(3차 = 셋째 이후 마지막 날)
     담당자 칸    기업 줄: 마지막으로 기록에 붙은 사람 › 명단 줄에 지정한 사람 › 기업 담당자 목록 첫 사람
                 기록 줄: 기록에 붙은 사람. 없으면 «추정» 칸에 명단 줄 사람 › 기업 첫 사람
   DOM·state를 읽지 않는다(node --test로 돈다). 값을 모아 넘기는 일은 export 파일이 한다.
══════════════════════════════════════════════════════════════ */
import { chKeyOf, chOfAtt, NO_OWNER } from './contact-stats.js';
import { orgRegion } from './country.js';

/* ── 열 — [이름, 너비, 가운데 정렬] (기준 파일 그대로) ── */
export const FULLDB_COLS = {
  company: [
    ['기업 출처', 20.63], ['행사', 12.82], ['기업명', 24.18, 1], ['기업 id', 14.82], ['기업 구분', 10.82, 1], ['업종(섹터)', 22.82],
    ['대표 전화', 18.73], ['대표 메일', 24.82],
    ['담당자 수', 8.63], ['담당자 이름', 6.82], ['담당자 직함', 8.09], ['담당자 전화', 22.82], ['담당자 메일', 28.82],
    ['담당 영업', 10.82, 1],
    ['1차', 13, 1], ['2차', 13, 1], ['3차', 13, 1],
    ['TM 1차 일시', 13, 1], ['TM 1차 결과', 13, 1], ['TM 1차 메모', 50.82],
    ['TM 2차 일시', 10.82, 1], ['TM 2차 결과', 13, 1], ['TM 2차 메모', 50.82],
    ['TM 3차 일시', 10.82, 1], ['TM 3차 결과', 13, 1], ['TM 3차 메모', 50.82],
  ],
  records: ['행사', 'TM/DM 구분', '방식', '차수', '기업', '기업 출처', '기업 출처 종류', '명단 출처(차수 명단 줄)',
    '담당자 이름', '담당자 직함', '담당자 전화', '담당자 메일', '담당자 출처', '담당자 출처 구분',
    '기록에 적힌 이름(통화 당시)', '연락처(건 번호·보낸 주소)', '일시', '통화한 사람(우리)', '결과', '메모', '기록 출처',
    '추정 담당자', '추정 직함', '추정 전화', '추정 메일', '추정 근거', '기록 id'],
  people: ['연락처 id', '이름', '직함', '부서', '전화', '메일', '소속 기업', '담당자 출처', '담당자 출처 구분',
    '컨택 횟수', 'TM 횟수', 'DM 횟수', '마지막 컨택일', '퇴사'],
  summary: [['항목', 26.09], ['구분', 60.54], ['값', 18.73]],
};
/* 기업 단위 1행 묶음 머리 — [시작 열, 끝 열(1부터), 이름]. TM은 3차 칸까지 R1:Z1로 묶는다(기준 파일은 R1:W1 — 오너 12-18 확정) */
export const COMPANY_GROUPS = [[1, 1, '출처'], [2, 8, '기업정보'], [9, 13, '담당자'], [14, 14, '블룸'], [15, 17, 'DM'], [18, 26, 'TM']];
export const DATE_COLS = { company: { dm: [15, 16, 17], tm: [18, 21, 24] }, records: [17] };   // 날짜 값으로 쓰는 칸(1부터)
export const TEST_ORG = /스튜디오\s*블룸|studio\s*bloom/i;
/* 바이어 차수 — 이름이 «[바이어]-»로 시작(«[바이어] - 대행사»처럼 띄어 써도 같다) */
export const BUYER_ROUND = /^\s*\[바이어\]\s*-/;
export const isBuyerRound = (r) => BUYER_ROUND.test(String(r?.name || ''));

const s = (v) => String(v ?? '').trim();
const EVK = /^(EVENT[\s_]*KOREA|이벤트\s*코리아)/i;
/* 기업 출처 종류 — 위 규칙 ①~⑤ */
export function srcKind(src){
  let v = s(src);
  if(!v) return '(비어 있음)';
  v = s(v.split(' / ')[0]);
  if(EVK.test(v)) return '이벤트 코리아';
  v = v.replace(/^\d{4}(?!\d)\s*/, '');
  v = v.replace(/\s*[([]?\d{4,}[\s\S]*$/, '');
  return s(v.replace(/[\s·\-–_,]+$/, '')) || '(비어 있음)';
}
/* 기록 출처 */
export function attemptSource(src){
  const v = s(src);
  if(!v) return '';
  return v.startsWith('xlsx:') ? `엑셀 올리기(일회성 스크립트) ${s(v.slice(5))}` : v;
}
const tagsOf = (m) => s(m?.tags).split(',').map(x => x.trim()).filter(Boolean);
/* TM 회차 — 1 | 2 (TM 기록이 아니면 0) */
export function tmPhase(a, m, { roundChannel = '', tm2Tag = '2차 TM', tm2Start = '2026-12-14' } = {}){
  if(chKeyOf(a, roundChannel) !== 'TM') return 0;
  return tagsOf(m).includes(tm2Tag) && s(a.at) >= tm2Start ? 2 : 1;
}
/* DM 발송 기록 — DM 칸(문자 포함)이면서 반송·회신이 아닌 것 */
export const isDmSend = (a, roundChannel = '') => chKeyOf(a, roundChannel) !== 'TM' && a.reaction !== 'bounce' && a.reaction !== 'reply';
const dayOf = (at) => s(at).slice(0, 10);
const byAt = (a, b) => s(a.at).localeCompare(s(b.at));
const phoneOf = (p) => s(p?.phone1) || s(p?.phone2);
const mailOf = (p) => s(p?.email1) || s(p?.email2);
const nameOfP = (p) => s(p?.nameKo) || s(p?.nameEn);
const titleOfP = (p) => s(p?.titleKo) || s(p?.titleEn);
const uniq = (xs) => [...new Set(xs.filter(Boolean))];

/* 전체 묶기
   in: { eventLabel, rounds, members, attempts(이 행사 차수 기록), otherAttempts(다른 행사 기록 수), orgOf(id)→{ name, source, kind, sectors[], phone, email, country },
         personOf(id)→연락처, peopleOfOrg(orgId)→재직 담당자(순서대로), reactLabel(k), callerOf(a), ownerOf(m), originLabel(code),
         tm2Tag, tm2Start, asOf('YYYY-MM-DD') }
   out: { company[][], overseas[][], buyer[][], records[][], people[][], summary[][] } — 날짜 칸은 'YYYY-MM-DD HH:mm' 문자열(서식은 export가 입힌다) */
export function buildFullDb(inp){
  const roundById = new Map(inp.rounds.map(r => [r.id, r]));
  const memberById = new Map(inp.members.map(m => [m.id, m]));
  const chOf = (a) => roundById.get(a.round_id)?.channel || '';
  const orgIdOf = (a) => s(a.org_id) || s(memberById.get(a.member_id)?.org_id);
  const orgName = (id) => s(inp.orgOf(id)?.name) || s(inp.members.find(m => m.org_id === id)?.org_name);
  const phaseOpts = { tm2Tag: inp.tm2Tag, tm2Start: inp.tm2Start };

  /* 기업별로 묶고 제외 */
  const byOrg = new Map();
  let noOrgAtts = 0;   // 기록에도 명단 줄에도 기업 id가 없어 어느 기업에도 못 붙인 기록 — 요약 «제외»에 건수만
  inp.attempts.forEach(a => { const id = orgIdOf(a); if(!id){ noOrgAtts++; return; } if(!byOrg.has(id)) byOrg.set(id, []); byOrg.get(id).push(a); });
  /* 연락 전 기업 — 이 행사 명단에는 있지만 기록이 한 건도 없는 기업(기업 단위·바이어에 넣지 않는다) */
  const notContacted = new Set(inp.members.map(m => s(m.org_id)).filter(id => id && !byOrg.has(id))).size;
  const ex = { testOrgs: 0, testAtts: 0, bounceOrgs: 0, bounceAtts: 0 };
  const orgIds = [];
  byOrg.forEach((atts, id) => {
    if(TEST_ORG.test(orgName(id))){ ex.testOrgs++; ex.testAtts += atts.length; return; }
    if(atts.every(a => a.reaction === 'bounce')){ ex.bounceOrgs++; ex.bounceAtts += atts.length; return; }
    atts.sort(byAt);
    orgIds.push(id);
  });
  const linesOf = (id) => inp.members.filter(m => m.org_id === id);
  const hasTm = (id) => byOrg.get(id).some(a => chKeyOf(a, chOf(a)) === 'TM');
  orgIds.sort((x, y) => (hasTm(y) - hasTm(x)) || orgName(x).localeCompare(orgName(y), 'ko'));

  /* 기록에 붙은 사람 / 추정 */
  const personAt = (a) => (s(a.contact_id) ? inp.personOf(a.contact_id) : null);
  const guessFor = (a) => {
    const m = memberById.get(a.member_id);
    const pm = s(m?.contact_id) ? inp.personOf(m.contact_id) : null;
    if(pm) return [pm, '명단 줄 담당자로 추정'];
    const first = inp.peopleOfOrg(orgIdOf(a))[0];
    return first ? [first, '기업 담당자 목록 첫 사람으로 추정'] : [null, '추정할 사람 없음'];
  };

  /* ── 기업 단위 ── */
  const allCo = orgIds.map(id => {
    const o = inp.orgOf(id) || {}, atts = byOrg.get(id), lines = linesOf(id);
    const people = inp.peopleOfOrg(id);
    const lastP = [...atts].reverse().map(personAt).find(Boolean);
    const lineP = lines.map(m => (s(m.contact_id) ? inp.personOf(m.contact_id) : null)).find(Boolean);
    const p = lastP || lineP || people[0] || null;
    const lastAtt = atts[atts.length - 1];
    const ownLine = memberById.get(lastAtt?.member_id) || lines[0];
    const owner = ownLine ? inp.ownerOf(ownLine) : '';
    const dmDays = uniq(atts.filter(a => isDmSend(a, chOf(a))).map(a => dayOf(a.at))).sort();
    const dm = [dmDays[0] || '', dmDays[1] || '', dmDays.length > 2 ? dmDays[dmDays.length - 1] : ''];
    const tm = [1, 2, 3].flatMap(ph => {
      const xs = atts.filter(a => tmPhase(a, memberById.get(a.member_id), { ...phaseOpts, roundChannel: chOf(a) }) === ph);
      const last = xs[xs.length - 1];
      return [last ? s(last.at) : '', last ? inp.reactLabel(last.reaction) : '', xs.map(a => s(a.note)).filter(Boolean).join('\n')];
    });
    return [s(o.source), inp.eventLabel, orgName(id), id, s(o.kind), (o.sectors || []).join(', '), s(o.phone), s(o.email),
      people.length, nameOfP(p), titleOfP(p), phoneOf(p), mailOf(p),
      owner === NO_OWNER ? '' : owner, ...dm, ...tm];
  });
  /* 바이어 — 이 행사의 바이어 차수에 명단 줄이 있는 기업은 «바이어» 시트로.
     해외 — 바이어가 아니고 국가 칸이 해외인 기업은 «해외» 시트로(국가가 비면 «기업 단위»에 남는다). 나머지는 «기업 단위» */
  const buyerIds = new Set(inp.members.filter(m => isBuyerRound(roundById.get(m.round_id))).map(m => m.org_id));
  const isAbroad = (id) => orgRegion(inp.orgOf(id)) === 'abroad';
  const buyer = allCo.filter(r => buyerIds.has(r[3]));
  const overseas = allCo.filter(r => !buyerIds.has(r[3]) && isAbroad(r[3]));
  const company = allCo.filter(r => !buyerIds.has(r[3]) && !isAbroad(r[3]));

  /* ── 컨택 기록 전체 ── */
  const cnt = { attached: 0, nameOnly: 0, none: 0, guess: {} };
  const records = orgIds.flatMap(id => byOrg.get(id).map(a => {
    const m = memberById.get(a.member_id), r = roundById.get(a.round_id), o = inp.orgOf(id) || {};
    const ch = chKeyOf(a, chOf(a));
    const how = ch === 'TM' ? 'TM' : chOfAtt(a, chOf(a)) === '문자' ? '문자' : 'DM';   // 방식 — 문자로 보낸 것은 «문자»로 남긴다
    const p = personAt(a);
    let g = [null, ''];
    if(p) cnt.attached++;
    else { if(s(a.contact_name)) cnt.nameOnly++; else cnt.none++; g = guessFor(a); cnt.guess[g[1]] = (cnt.guess[g[1]] || 0) + 1; }
    return [inp.eventLabel, ch === 'TM' ? 'TM' : 'DM', how, s(r?.name), orgName(id), s(o.source), srcKind(o.source), s(m?.source),
      nameOfP(p), titleOfP(p), phoneOf(p), mailOf(p), s(p?.source), p ? inp.originLabel(p.origin) : '',
      s(a.contact_name), s(a.phone), s(a.at), inp.callerOf(a), inp.reactLabel(a.reaction), s(a.note), attemptSource(a.source),
      nameOfP(g[0]), titleOfP(g[0]), phoneOf(g[0]), mailOf(g[0]), g[1], s(a.id)];
  }));

  /* ── 담당자 단위 — 기록에 붙은 사람 ── */
  const per = new Map();
  orgIds.forEach(id => byOrg.get(id).forEach(a => {
    const p = personAt(a); if(!p) return;
    const k = String(p.id);
    if(!per.has(k)) per.set(k, { p, n: 0, tm: 0, dm: 0, last: '' });
    const x = per.get(k); x.n++;
    if(chKeyOf(a, chOf(a)) === 'TM') x.tm++; else x.dm++;
    if(s(a.at) > x.last) x.last = s(a.at);
  }));
  const people = [...per.values()].map(({ p, n, tm, dm, last }) => [String(p.id), nameOfP(p), titleOfP(p), s(p.deptKo) || s(p.deptEn),
    phoneOf(p), mailOf(p), s(p.orgKo) || s(p.orgEn) || orgName(p.org_id), s(p.source), inp.originLabel(p.origin),
    n, tm, dm, last.slice(0, 10), s(p.left_at) ? `퇴사 ${s(p.left_at)}` : '']);

  /* ── 요약 ── */
  const tally = (xs) => { const t = new Map(); xs.forEach(v => t.set(v, (t.get(v) || 0) + 1)); return [...t.entries()].sort((a, b) => b[1] - a[1]); };
  const both = orgIds.map(id => { const xs = byOrg.get(id); const t = xs.some(a => chKeyOf(a, chOf(a)) === 'TM'), d = xs.some(a => chKeyOf(a, chOf(a)) !== 'TM'); return t && d ? 'both' : t ? 'tm' : 'dm'; });
  const n = (k) => both.filter(x => x === k).length;
  const INTEREST = ['positive', 'hold', 'low', 'negative'];
  const intOf = (id) => { const a = [...byOrg.get(id)].reverse().find(x => INTEREST.includes(x.reaction)); return a ? inp.reactLabel(a.reaction) : '(관심 반응 없음)'; };
  const closed = (id) => { const ls = linesOf(id); return ls.length && ls.every(m => s(m.closed_at) || s(m.goal_at)); };
  const C = (i) => records.map(r => r[i]);
  const summary = [
    ['기준', '', `컨택 = 이 행사 차수의 contact_attempts 1건 이상. ${inp.asOf} 화면에서 받음`],
    ['기업 수', '전체', orgIds.length], ['기업 수', 'TM만', n('tm')], ['기업 수', 'DM만', n('dm')], ['기업 수', '둘 다', n('both')],
    ['기업 수', 'TM 한 번이라도(TM만+둘 다)', n('tm') + n('both')], ['기업 수', 'DM 한 번이라도(DM만+둘 다)', n('dm') + n('both')],
    ['기업 수(시트)', '기업 단위', company.length],
    ['기업 수(시트)', '해외 — 바이어가 아니고 국가 칸이 해외인 기업', overseas.length],
    ['기업 수(시트)', '바이어 — «[바이어]-» 차수에 명단 줄이 있는 기업', buyer.length],
    ['기업 수(현재 상태)', '종료', orgIds.filter(closed).length], ['기업 수(현재 상태)', '진행', orgIds.filter(id => !closed(id)).length],
    ...['(관심 반응 없음)', ...INTEREST.slice().reverse().map(inp.reactLabel)].map(l => ['기업 수(관심도)', l, orgIds.filter(id => intOf(id) === l).length]),
    ['기업 수(담당자)', '담당자 있음', allCo.filter(r => r[8] > 0).length], ['기업 수(담당자)', '담당자 없음', allCo.filter(r => !r[8]).length],
    ['기업 수(담당자)', '컨택한 담당자 있음', orgIds.filter(id => byOrg.get(id).some(personAt)).length],
    ['기업 수(기업 출처)', '채움', allCo.filter(r => r[0]).length], ['기업 수(기업 출처)', '비어 있음', allCo.filter(r => !r[0]).length],
    ['기업 수(명단 출처)', '채움', orgIds.filter(id => linesOf(id).some(m => s(m.source))).length],
    ['기업 수(명단 출처)', '비어 있음', orgIds.filter(id => !linesOf(id).some(m => s(m.source))).length],
    ...tally(orgIds.map(id => srcKind(inp.orgOf(id)?.source))).map(([k, v]) => ['기업 수(기업 출처 종류)', k, v]),
    ['기록 수', '전체', records.length],
    ...tally(C(1)).map(([k, v]) => ['기록 수(TM/DM)', k, v]),
    ...tally(C(2)).map(([k, v]) => ['기록 수(방식)', k, v]),
    ...tally(records.map(r => `${r[1]} · ${r[18]}`)).map(([k, v]) => ['기록 수(결과)', k, v]),
    ...tally(records.map(r => `${r[2]} · ${r[18]}`)).map(([k, v]) => ['기록 수(방식×결과)', k, v]),
    ['기록 수(행사)', inp.eventLabel, records.length],
    ['기록 수(담당자)', '기록에 담당자가 붙음', cnt.attached], ['기록 수(담당자)', '담당자 없음 — 기록에 이름만 적힘', cnt.nameOnly],
    ['기록 수(담당자)', '담당자 없음 — 이름도 없음', cnt.none],
    ...['명단 줄 담당자로 추정', '기업 담당자 목록 첫 사람으로 추정', '추정할 사람 없음'].map(k => ['기록 수(추정 담당자)', k, cnt.guess[k] || 0]),
    ['기록 수(기록 출처)', '(비어 있음 — 화면 입력 등, 구분 불가)', C(20).filter(v => !v).length],
    ['기록 수(기록 출처)', '엑셀 올리기(일회성 스크립트)', C(20).filter(v => v.startsWith('엑셀 올리기')).length],
    ['담당자 수', '컨택 기록에 사람이 붙은 담당자', people.length],
    ['담당자 수(담당자 출처)', '채움', people.filter(r => r[7]).length], ['담당자 수(담당자 출처)', '비어 있음', people.filter(r => !r[7]).length],
    ...tally(people.map(r => r[8] || '(비어 있음)')).map(([k, v]) => ['담당자 수(담당자 출처 구분)', k, v]),
    ['제외', '다른 행사 기록 — 이 파일은 이 행사 차수 기록만 — 기록 수', inp.otherAttempts || 0],
    ['제외', '기업을 못 찾은 기록(기록·명단 줄 모두 기업 id 없음) — 기록 수', noOrgAtts],
    ['제외', '기업 단위·바이어는 연락 기록 1건 이상인 기업만 담음 — 연락 전 기업(명단에만 있음) 기업 수', notContacted],
    ['제외', '테스트 기업(스튜디오블룸) — 기업 수', ex.testOrgs], ['제외', '테스트 기업 — 기록 수', ex.testAtts],
    ['제외', '반송만 있는 기업(DM 반송 외 기록 없음) — 기업 수', ex.bounceOrgs], ['제외', '반송만 있는 기업 — 기록 수', ex.bounceAtts],
    ['참고', '문자 기록(DM으로 분류, 분류 애매)', C(2).filter(v => v === '문자').length],
    ['참고', 'DM 채널인데 결과가 «부정»', records.filter(r => r[1] === 'DM' && r[18] === inp.reactLabel('negative')).length],
    ['시트 규칙', '바이어', '이 행사에서 차수 이름이 «[바이어]-»로 시작하는 차수에 명단 줄이 있는 기업은 «바이어» 시트로 옮기고 «기업 단위»에서 뺀다(열·서식 같음). 다른 숫자는 세 시트를 합친 전체 기준'],
    ['시트 규칙', '해외', '바이어가 아닌 기업 중 기업DB 국가 칸이 한국이 아닌 기업은 «해외» 시트로 옮기고 «기업 단위»에서 뺀다(열·서식 같음). 국가 칸이 비면 «기업 단위»에 남는다 — 전화 국가번호로는 옮기지 않는다'],
    ['출처 규칙', '기업 출처', 'orgs.source 원문 그대로(이미 한글 문장이라 바꾸지 않음). 비어 있으면 빈칸'],
    ['출처 규칙', '기업 출처 종류', '① 비면 «(비어 있음)» ② « / »로 여러 값이면 첫 값 ③ EVENT KOREA·EVENT_KOREA·이벤트코리아·이벤트 코리아로 시작 → «이벤트 코리아» ④ 맨 앞 연도(4자리) 지움 ⑤ 끝의 연도·날짜·일련번호(4자리 이상 숫자부터 끝까지, 괄호 포함) 지움'],
    ['출처 규칙', '명단 출처(차수 명단 줄)', 'round_members.source 원문(그 기록의 차수 명단 줄)'],
    ['출처 규칙', '담당자 출처', 'contacts.source 원문 그대로'],
    ['출처 규칙', '담당자 출처 구분', 'contacts.origin 코드 → 화면 이름(js/constants.js CONTACT_ORIGINS)'],
    ['회차 규칙', 'TM 1차·2차', `명단 줄 tags에 «${inp.tm2Tag}»이 있고 ${inp.tm2Start} 이후 기록이면 TM 2차, 나머지 TM은 1차(js/domain/rounds.js TM2·TM2_START 기준). TM 3차는 아직 규칙이 없어 비어 있음`],
    ['회차 규칙', 'DM 1차·2차·3차', 'DM은 발송일만 — 반송·회신이 아닌 DM·문자 기록의 날짜를 겹치지 않게 모아 첫날 = 1차, 둘째 날 = 2차, 셋째 날 이후의 마지막 날 = 3차'],
    ['회차 규칙', '회차 칸 값', 'TM 일시·결과 = 그 회차의 마지막 기록, 메모 = 그 회차 기록 메모 문구만 오래된 순으로 줄바꿈'],
    ['날짜 표시', '', 'DM 발송일·기록 일시는 날짜 값 MM/DD, TM 일시는 MM/DD HH:MM(2026년이 아니면 앞에 YY/)'],
    ['출처 규칙', '기록 출처', 'contact_attempts.source: «xlsx:<일시>» → «엑셀 올리기(일회성 스크립트) <일시>». 비어 있으면 빈칸(화면 입력은 이 칸을 남기지 않아 구분 불가)'],
  ];
  return { company, overseas, buyer, records, people, summary };
}
