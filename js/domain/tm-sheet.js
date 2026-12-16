/* ══════════════════════════════════════════════════════════════
   tm-sheet.js — «TM 작업 엑셀» 양식 만들기와 «엑셀 올리기» 판정 (12-14 오너 «내일은 엑셀에서 TM, 취합해 올리기 한 번»)

   양식(buildTmWorkbook): 시트 «입력»(한 줄 = 지금 차수 명단 한 기업) · «목록»(드롭다운 원천) · «요약»(전부 수식).
     «입력»은 보호하지 않는다(필터·행 삭제가 웹 Excel에서 되게, 12-16). 시트 보호는 없다(요약 수식도 잠그지 않음).
     숨긴 열쇠 칸(차수 id·명단 줄 id·기업 id)으로 올릴 때 줄을 찾는다.
   올리기(planUpload): 파일 여러 개의 «입력» 줄을 판정 — 올릴 것 / 오류 / 건너뜀(결과 빔) / 이미 있음.
     같은 기록 = 명단 줄(없으면 기업 id) · 통화일시(분까지) · 통화한 사람 · 결과(sameCallKey).
   결과 값은 화면 TM 결과(modules/contact-tab.js REACTIONS)의 글자 그대로 — 부르는 쪽이 RESULT_KEYS의 이름을 넘긴다.
   DOM·state를 읽지 않는다(node --test로 돈다). ExcelJS는 부르는 쪽이 넘긴다(화면은 CDN, 시험은 npm).
   화면 이어 붙이기는 features/contact/tm-sheet-io.js.
══════════════════════════════════════════════════════════════ */
import { NO_CALLER, callerOf as callerOfStat } from './contact-stats.js';

/* «1차 기록 요약» 칸 글(12-16 오너 — 결과취합과 같은 규칙). 한 줄 = «월/일 결과(건 사람) 메모», 최근 3건 + «… 외 N건».
     보냄·반송   메일 제목·주소·[첨부] 꼬리를 남기지 않는다 — 날짜·결과·건 사람만
     건 사람     메일 주소 꼴이면 이름으로 — 정본 메일→이름 표(contact-stats callerNameIndex, callerOf가 쓰는 것)에서 찾고,
                 표에 없으면 «(이름 없음)». 주소·아이디는 남기지 않는다(12-16 오너)
     통화 메모   그대로(고치거나 자르지 않는다)
   «CRM에 있음 —»·«▶ 다시 걸 차례 ·…» 같은 머리말, [..] 안내 태그는 붙이지 않는다.
   atts는 최근 것부터. labelOf(reaction) = 화면 결과 이름, callerOf(a) = 정본 건 사람(domain/rounds.js),
   nameByEmail = 정본 메일→이름 표(Map, 열쇠는 소문자 메일) — callerOf가 이미 표를 거쳤으면 안 넘겨도 된다 */
export const MAIL_NOTE_DROP = new Set(['sent', 'bounce']);
/* 글 전체가 메일 주소 꼴일 때만 이름으로 바꾼다 — 이름 중간에 @가 섞인 글은 그대로 */
const MAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const callerName = (s, nameByEmail = null) => {
  const v = String(s || '').trim();
  if(!MAIL_RE.test(v)) return v;
  const hit = String((nameByEmail && nameByEmail.get(v.toLowerCase())) || '').trim();
  return hit && !MAIL_RE.test(hit) ? hit : NO_CALLER;
};
/* 괄호 한 겹 — 정본 callerOf가 이름 없을 때 «(이름 없음)»처럼 이미 괄호를 씌워 돌려주면 겉 괄호를 벗겨 다시 한 번만 감싼다 */
const paren = (who) => { const v = String(who || '').trim().replace(/^\(([^()]*)\)$/, '$1').trim(); return v ? `(${v})` : ''; };
export function prevSummaryText(atts, { labelOf = (k) => k, nameByEmail = null, callerOf = (a) => callerOfStat(a, nameByEmail), max = 3 } = {}){
  const list = atts || [];
  const md = (at) => String(at || '').slice(5, 10).replace('-', '/');
  const L = list.slice(0, max).map(a => {
    const note = MAIL_NOTE_DROP.has(a.reaction) ? '' : String(a.note || '').trim();
    const who = callerName(callerOf(a), nameByEmail);
    return `${md(a.at)} ${labelOf(a.reaction) || a.reaction || ''}${paren(who)}${note ? ` ${note}` : ''}`;
  });
  if(list.length > max) L.push(`… 외 ${list.length - max}건`);
  return L.join('\n');
}

/* 드롭다운 결과 — 카드 TM 단추 순서(부재중 먼저). 번호 오류는 지시대로 뺐다(plan.md 열린 질문 1) */
export const RESULT_KEYS = ['noanswer', 'positive', 'hold', 'low', 'negative'];

/* 출처 칸 — contact_attempts.source (db/migrations/add-contact-attempts-source.js, 12-14 오너 승인 — 운영에 먼저 돌린 뒤 배포).
   false로 두면 서버에 이 칸을 보내지 않는다(마이그레이션 전 DB에 올릴 때) */
export const SOURCE_COL = true;
export const sourceTag = (stamp) => `xlsx:${stamp}`;

/* 번호 오류 규칙(12-14 오너·리드 확정) — 드롭다운은 다섯 가지 그대로, 번호 오류는 부재중 + 메모. 양식 안내·요약 시트에 한 줄로 */
export const WRONGNUM_RULE = '번호 오류(없는 번호·결번)는 «부재중»에 1을 넣고(옛 양식은 «부재중»을 고르고) 메모에 «번호 확인 필요»라고 적습니다.';
/* 결과 열(12-15 오너) — 결과 칸 하나(드롭다운) 대신 열마다 1. [머리글, 화면 결과 key]. 열을 더하려면 여기 한 줄 */
export const RESULT_COLS = [['긍정', 'positive'], ['보류', 'hold'], ['부정', 'negative'], ['부재중', 'noanswer']];
export const RESULT_RULE = '결과 칸은 비우거나 1만 입력합니다 — 결과 열(긍정·보류·부정·부재중) 중 하나에만 1. 비우면 올리지 않습니다.';
/* 대신 거는 사람 파일(12-16 오너·리드 결정 ②) — «담당 영업»은 원래 담당, «통화한 사람»은 거는 사람으로 미리 채운다.
   거는 사람은 영업담당 목록 밖일 수 있어(올리기가 막힘) 올리기 전에 담당 영업 이름으로 바꾸게 요약 시트에 안내한다 */
export const CALLER_SWAP_RULE = '올릴 때 통화한 사람을 담당 영업 칸의 이름으로 바꾸기';
export const SHEET_IN = '입력', SHEET_LIST = '목록', SHEET_SUM = '요약';
/* «입력» 칸 — [머리글, 넓이, 종류]. key = 숨김 열쇠, ro = 잠금, in = 입력.
   필터로 거르는 칸(12-15 오너 «필터가 안 먹힘»): 할당(오늘·다음 날 — 구분 줄 뜻을 줄마다), 담당 영업, 업종(기업DB 섹터), 데이터 출처(명단 출처), 결과 열.
   열 자리(12-16 오너): 업종은 기업명 바로 옆(기업명 → 업종 → 홈페이지), 데이터 출처는 연락처 바로 옆. «비고» 열은 두지 않는다
   올리기는 머리글 이름으로 읽으니(planUpload) 칸을 더해도 옛 양식은 그대로 읽힌다 */
export const COLS = [
  ['차수 id', 4, 'key'], ['명단 줄 id', 4, 'key'], ['기업 id', 4, 'key'],
  ['No', 5, 'ro'], ['할당', 8, 'ro'], ['기업명', 26, 'ro'], ['업종', 12, 'ro'], ['홈페이지', 22, 'ro'], ['대표 전화', 14, 'ro'], ['담당자', 10, 'ro'], ['연락처', 18, 'ro'],
  ['데이터 출처', 16, 'ro'], ['담당 영업', 10, 'ro'], ['1차 기록 요약', 40, 'ro'],
  ...RESULT_COLS.map(([h]) => [h, 8.5, 'in']), ['통화한 사람', 11, 'in'], ['통화일시', 17, 'in'], ['메모', 44, 'in'], ['다음 연락일', 12, 'in'],
];
const col = (h) => COLS.findIndex(c => c[0] === h) + 1;   // 1부터
const L = (n) => { let s = ''; while(n > 0){ const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
export const C = { rid: col('차수 id'), mid: col('명단 줄 id'), org: col('기업 id'), owner: col('담당 영업'),
  rc: RESULT_COLS.map(([h]) => col(h)), who: col('통화한 사람'), at: col('통화일시'), note: col('메모'), next: col('다음 연락일') };

const pad = (n) => String(n).padStart(2, '0');
const MIN_DAY = '2026-01-01';

/* ── 날짜 읽기 ── 엑셀 날짜 일련번호(1900 체계) 또는 «2026-12-15 10:30» 같은 글자 → 'YYYY-MM-DD HH:mm' (시각이 없으면 00:00).
   일련번호는 시간대 없이 그대로 읽는다(엑셀에 보이는 시각 = 기록 시각). 못 읽으면 '' */
export function readStamp(v){
  if(v === null || v === undefined || v === '') return '';
  if(v instanceof Date){
    if(isNaN(v)) return '';
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  }
  if(typeof v === 'number'){
    if(!(v > 1 && v < 2958466)) return '';
    const ms = Math.round((v - 25569) * 86400) * 1000;   // 1970-01-01 = 25569
    return readStamp(new Date(ms));
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  if(!m) return '';
  const [y, mo, d, h = '0', mi = '0'] = m.slice(1);
  if(+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +mi > 59) return '';
  const dt = new Date(Date.UTC(+y, +mo - 1, +d));
  if(dt.getUTCMonth() !== +mo - 1) return '';   // 2월 30일 같은 날
  return `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}`;
}

/* 같은 기록 — 기업 · 통화일시(분) · 통화한 사람 · 결과 */
/* 명단 줄 id를 먼저 — org_id가 빈 옛 기록도 같은 줄이면 같은 기록(12-14 리뷰 🟡5) */
export const sameCallKey = (x) => [x.member_id || x.org_id, String(x.at || '').slice(0, 16), String(x.by_name || '').trim(), x.reaction].join('|');
/* member_id가 없는 옛 기록 — 기업 id로도 맞춰 본다(12-14 재리뷰). 새 줄은 두 키 중 하나라도 맞으면 같은 기록 */
export const orgCallKey = (x) => ['org:' + (x.org_id || ''), String(x.at || '').slice(0, 16), String(x.by_name || '').trim(), x.reaction].join('|');

/* 올리기 직전 재조회 결과 → 할 일. fresh = reloadContactData() 결과, hasServer = API_BASE_URL && currentUser
   use: 받은 것으로 판정 / local: 서버 없는 테스트 로그인 — 화면 데이터로 / stop: 서버가 있는데 못 읽음 — 올리지 않는다 */
export const freshPlan = (fresh, hasServer) => (fresh ? 'use' : hasServer ? 'stop' : 'local');

/* ── 오늘 할당 (12-15 오너) ── 담당마다 명단 순서 앞에서 DAY_QUOTA곳이 오늘 몫. 그 뒤에 구분 줄 «오늘 할당(170곳)»·«다음 날».
   170곳이 안 되면 «오늘 할당» 구분 줄만 맨 끝에. 구분 줄은 열쇠·결과가 비어 올리기에서 빈 줄로 건너뛴다(planUpload) */
export const DAY_QUOTA = 170;
export const quotaLabel = (q = DAY_QUOTA) => `오늘 할당(${q}곳)`;
export const NEXT_DAY_LABEL = '다음 날';
export const TODAY_TAG = '오늘', DIVIDER_TAG = '구분';   // «할당» 칸 값 — 오늘 몫 / 다음 날 몫 / 구분 줄
/* rows(순서대로) → 줄마다 { today, quotaAfter(이 줄 뒤에 «오늘 할당»), nextBefore(이 줄 앞에 «다음 날») } — 담당이 바뀌면 다시 센다 */
export function quotaSlots(rows, quota = DAY_QUOTA){
  const q = Math.max(1, Math.floor(+quota) || DAY_QUOTA);
  const out = rows.map(() => ({ today: false, quotaAfter: false, nextBefore: false }));
  let i = 0;
  while(i < rows.length){
    let j = i; while(j < rows.length && rows[j].owner === rows[i].owner) j++;
    for(let k = i; k < j; k++) out[k].today = k - i < q;
    const lastToday = Math.min(i + q, j) - 1;
    out[lastToday].quotaAfter = true;
    if(lastToday + 1 < j) out[lastToday + 1].nextBefore = true;
    i = j;
  }
  return out;
}
/* 명단 순서 — 화면 차수 명단과 같은 큰 묶음: 처음 통화·재통화(grp 0·1) → 부정(2) → 전화번호 없음(noTel) 맨 아래.
   파일 안에서는 담당 영업끼리 모은다(담당별로 오늘 할당을 센다). 묶음 안은 기업명 */
export const orderTmRows = (rows) => rows.slice().sort((a, b) => String(a.owner).localeCompare(String(b.owner), 'ko')
  || (a.noTel || 0) - (b.noTel || 0) || (a.grp || 0) - (b.grp || 0) || String(a.name).localeCompare(String(b.name), 'ko'));

/* ── 양식 만들기 ──
   rows = [{ rid, mid, org, name, repPhone, person, personTel, owner, prev }] (담당 영업 → 기업명 순서는 부르는 쪽이)
   results = 옛 인자(쓰지 않음 — 결과 열은 RESULT_COLS), reps = 통화한 사람 이름들, title = 요약 맨 위 글
   quota = 오늘 할당 곳 수(기본 DAY_QUOTA). callerDefault = 통화한 사람 칸 미리 채울 이름(비우면 지금처럼 빈칸·안내 없음). rows 순서 그대로 앞에서 센다(orderTmRows). r.web = 기업 홈페이지(기업DB website) */
export function buildTmWorkbook(ExcelJS, { rows: inRows, results, reps, title = '', quota = DAY_QUOTA, callerDefault = '' }){
  const caller = String(callerDefault || '').trim();
  /* 담당끼리 모은다(처음 나온 담당 순, 담당 안은 들어온 순서 그대로) — 같은 담당 줄이 떨어져 들어와도 170 구분이 맞게(12-15 리뷰 🟡①) */
  const firstAt = new Map(); inRows.forEach((r, i) => { if(!firstAt.has(r.owner)) firstAt.set(r.owner, i); });
  const rows = inRows.map((r, i) => [r, i]).sort((a, b) => firstAt.get(a[0].owner) - firstAt.get(b[0].owner) || a[1] - b[1]).map(x => x[0]);
  const slots = quotaSlots(rows, quota);
  const Q = Math.max(1, Math.floor(+quota) || DAY_QUOTA);
  /* 줄 자리 — 점심 구분줄을 끼운다. 구분줄은 열쇠·결과가 비어 올리기에서 빈 줄로 건너뛴다(planUpload) */
  const yOf = [], quotaYs = [], nextYs = [], todayBlocks = [];   // todayBlocks = [{ owner, y1, y2 }] 담당별 오늘 몫 줄 범위
  { let y = 2; slots.forEach((sl, i) => {
    if(sl.nextBefore){ nextYs.push(y); y++; }
    yOf.push(y);
    if(sl.today){ const b = todayBlocks[todayBlocks.length - 1]; if(b && b.owner === rows[i].owner && !b.done) b.y2 = y; else todayBlocks.push({ owner: rows[i].owner, y1: y, y2: y }); }
    y++;
    if(sl.quotaAfter){ todayBlocks[todayBlocks.length - 1].done = true; quotaYs.push(y); y++; }
  }); }
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bloom CRM';
  wb.calcProperties = { fullCalcOnLoad: true };   // 열자마자 요약 수식을 계산하게
  const font = { name: '맑은 고딕', size: 10 };
  const head = (cell, argb = 'FF305496') => {
    cell.font = { ...font, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  };
  const inFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF8E1' } };
  const n = rows.length, last = Math.max(n + 1 + quotaYs.length + nextYs.length, 2);
  const isDiv = new Set([...quotaYs, ...nextYs]);   // 구분 줄(오늘 할당·다음 날) — 입력 칸 없음

  const repRef = `'${SHEET_LIST}'!$B$2:$B$${1 + Math.max(reps.length, 1)}`;

  /* 입력 */
  const ws = wb.addWorksheet(SHEET_IN, { views: [{ state: 'frozen', ySplit: 1, xSplit: col('기업명') }] });
  COLS.forEach(([h, w, kind], i) => {
    const c = ws.getColumn(i + 1);
    c.width = w;
    if(kind === 'key') c.hidden = true;
    ws.getCell(1, i + 1).value = h;
    head(ws.getCell(1, i + 1), kind === 'in' ? 'FFB45309' : undefined);
  });
  ws.getRow(1).height = 22;
  rows.forEach((r, i) => {
    const y = yOf[i];
    const vals = { '차수 id': r.rid, '명단 줄 id': r.mid, '기업 id': r.org, No: i + 1, 할당: slots[i].today ? TODAY_TAG : NEXT_DAY_LABEL, 기업명: r.name, 홈페이지: r.web,
      '대표 전화': r.repPhone, 담당자: r.person, 연락처: r.personTel, '담당 영업': r.owner, '통화한 사람': caller, 업종: r.sector, '데이터 출처': r.source, '1차 기록 요약': r.prev };
    Object.entries(vals).forEach(([h, v]) => { if(v !== '' && v !== null && v !== undefined) ws.getCell(y, col(h)).value = v; });
  });
  const divider = (y, label, text, argb) => {
    COLS.forEach((_, k) => { const cell = ws.getCell(y, k + 1); cell.font = { ...font, bold: true, color: { argb: 'FF6B6860' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; cell.alignment = { vertical: 'middle' }; });
    ws.getCell(y, col('기업명')).value = label;
    ws.getCell(y, col('홈페이지')).value = text;
    ws.getCell(y, col('할당')).value = DIVIDER_TAG;   // 필터 «할당»에서 구분 줄만 끄고 켤 수 있게
  };
  quotaYs.forEach(y => divider(y, `— ${quotaLabel(Q)} 끝 —`, '위까지 오늘 몫', 'FFDCFCE7'));
  nextYs.forEach(y => divider(y, `— ${NEXT_DAY_LABEL} —`, '아래는 다음 날 몫', 'FFE5E7EB'));
  for(let y = 2; y <= last; y++){
    if(isDiv.has(y)) continue;
    COLS.forEach(([, , kind], k) => {
      const cell = ws.getCell(y, k + 1);
      cell.font = font;
      cell.alignment = { vertical: 'top', wrapText: k + 1 === col('1차 기록 요약') || k + 1 === C.note };
      if(kind !== 'in') return;
      cell.protection = { locked: false };
      cell.fill = inFill;
    });
    C.rc.forEach(c => { ws.getCell(y, c).dataValidation = { type: 'whole', operator: 'equal', allowBlank: true, formulae: [1], showErrorMessage: true,
      showInputMessage: true, promptTitle: '결과', prompt: `${RESULT_RULE} ${WRONGNUM_RULE}`,
      errorStyle: 'stop', errorTitle: '결과', error: '1만 넣습니다 (한 줄에 한 열)' }; ws.getCell(y, c).alignment = { vertical: 'top', horizontal: 'center' }; });
    ws.getCell(y, C.who).dataValidation = { type: 'list', allowBlank: true, formulae: [repRef], showErrorMessage: true,
      errorStyle: 'stop', errorTitle: '통화한 사람', error: '영업담당 목록에서 고르세요' };
    ws.getCell(y, C.at).dataValidation = { type: 'date', operator: 'greaterThanOrEqual', allowBlank: true, formulae: [new Date(Date.UTC(2026, 0, 1))],
      showErrorMessage: true, errorStyle: 'stop', errorTitle: '통화일시', error: '날짜·시각으로 적으세요 (예: 2026-12-15 10:30)' };
    ws.getCell(y, C.at).numFmt = 'yyyy-mm-dd hh:mm';
    ws.getCell(y, C.next).dataValidation = { type: 'date', operator: 'greaterThanOrEqual', allowBlank: true, formulae: [new Date(Date.UTC(2026, 0, 1))],
      showErrorMessage: true, errorStyle: 'stop', errorTitle: '다음 연락일', error: '날짜로 적으세요 (예: 2026-12-18)' };
    ws.getCell(y, C.next).numFmt = 'yyyy-mm-dd';
  }
  /* 필터 범위 = 머리글 ~ 마지막 줄, 숨김 A~C까지 전부(12-15 «필터가 안 먹힘»).
     머리글 한 줄(D1:S1)만 적어 두면 시트 보호 아래에서 범위를 넓힐 수 없어 웹 Excel(OneDrive)에서 거르기가 안 된다.
     A열부터 잡아야 정렬·거르기 때 숨김 열쇠가 그 줄과 떨어지지 않는다. 정렬은 보호 시트에서 잠긴 칸 때문에 어차피 안 되니 끈 채로 둔다 */
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: COLS.length } };

  /* 요약 — 전부 수식. 범위는 입력 2행 ~ 마지막 줄 */
  const rg = (c) => `'${SHEET_IN}'!$${L(c)}$2:$${L(c)}$${last}`;
  const ss = wb.addWorksheet(SHEET_SUM);
  ss.getCell(1, 1).value = title || 'TM 요약';
  ss.getCell(1, 1).font = { ...font, size: 13, bold: true };
  ss.getCell(2, 1).value = '«입력» 시트에 결과를 고르면 아래 숫자가 저절로 바뀝니다. 진행률 = 결과를 적은 곳 ÷ 대상';
  ss.getCell(2, 1).font = { ...font, color: { argb: 'FF6B6860' } };
  ss.getCell(3, 1).value = `${RESULT_RULE} ${WRONGNUM_RULE}`;
  ss.getCell(3, 1).font = { ...font, color: { argb: 'FFB45309' } };
  if(caller){ ss.getCell(1, 4).value = `※ ${CALLER_SWAP_RULE}`; ss.getCell(1, 4).font = { ...font, size: 12, bold: true, color: { argb: 'FFB91C1C' } }; }
  const owners = [...new Set(rows.map(r => r.owner))];
  const RC = RESULT_COLS.map(([label], k) => ({ label, c: C.rc[k] })), nr = RC.length;
  const done = (crit) => RC.map(x => `COUNTIFS(${crit}${crit ? ',' : ''}${rg(x.c)},1)`).join('+');   // 결과 열 합계(한 줄에 1은 하나)
  /* 담당 영업별 */
  let y = 4;
  const hdr1 = ['담당 영업', '대상', ...RC.map(r => r.label), '통화한 곳', '진행률'];
  hdr1.forEach((h, i) => head(ss.getCell(y, i + 1)));
  hdr1.forEach((h, i) => { ss.getCell(y, i + 1).value = h; });
  const oTop = y + 1;
  owners.forEach((o, i) => {
    const r = oTop + i;
    ss.getCell(r, 1).value = o;
    ss.getCell(r, 2).value = { formula: `COUNTIF(${rg(C.owner)},$A${r})` };
    RC.forEach((x, k) => { ss.getCell(r, 3 + k).value = { formula: `COUNTIFS(${rg(C.owner)},$A${r},${rg(x.c)},1)` }; });
    ss.getCell(r, 3 + nr).value = { formula: `SUM(${L(3)}${r}:${L(2 + nr)}${r})` };
    ss.getCell(r, 4 + nr).value = { formula: `IF(B${r}=0,0,${L(3 + nr)}${r}/B${r})` };
    ss.getCell(r, 4 + nr).numFmt = '0%';
  });
  const oEnd = oTop + owners.length - 1, oSum = oEnd + 1;
  ss.getCell(oSum, 1).value = '합계';
  for(let c = 2; c <= 3 + nr; c++) ss.getCell(oSum, c).value = { formula: owners.length ? `SUM(${L(c)}${oTop}:${L(c)}${oEnd})` : '0' };
  ss.getCell(oSum, 4 + nr).value = { formula: `IF(B${oSum}=0,0,${L(3 + nr)}${oSum}/B${oSum})` };
  ss.getCell(oSum, 4 + nr).numFmt = '0%';
  ss.getRow(oSum).font = { ...font, bold: true };

  /* 통화한 사람별 */
  y = oSum + 2;
  const hdr2 = ['통화한 사람', ...RC.map(r => r.label), '합계'];
  hdr2.forEach((h, i) => { ss.getCell(y, i + 1).value = h; head(ss.getCell(y, i + 1), 'FFB45309'); });
  const pTop = y + 1;
  reps.forEach((p, i) => {
    const r = pTop + i;
    ss.getCell(r, 1).value = p;
    RC.forEach((x, k) => { ss.getCell(r, 2 + k).value = { formula: `COUNTIFS(${rg(C.who)},$A${r},${rg(x.c)},1)` }; });
    ss.getCell(r, 2 + nr).value = { formula: `SUM(${L(2)}${r}:${L(1 + nr)}${r})` };
  });
  const pEnd = pTop + reps.length - 1, pSum = pEnd + 1;
  ss.getCell(pSum, 1).value = '합계';
  for(let c = 2; c <= 2 + nr; c++) ss.getCell(pSum, c).value = { formula: reps.length ? `SUM(${L(c)}${pTop}:${L(c)}${pEnd})` : '0' };
  ss.getRow(pSum).font = { ...font, bold: true };
  ss.getCell(pSum + 1, 1).value = { formula: `"결과는 있는데 통화한 사람이 빈 줄: "&((${done('')})-(${done(`${rg(C.who)},"<>"`)}))` };
  ss.getCell(pSum + 1, 1).font = { ...font, color: { argb: 'FFB91C1C' } };
  /* 오늘 할당 — 담당별 오늘 몫 줄 범위 안의 결과 열 1 합계 / 할당 곳 수(아래 칸 하나를 수식이 따른다) */
  y = pSum + 3;
  ss.getCell(y, 1).value = '오늘 할당 곳 수';
  ss.getCell(y, 2).value = Q;
  ss.getCell(y, 2).font = { ...font, bold: true };
  const qRef = `$B$${y}`;
  y += 1;
  ['담당 영업', '오늘 몫', '완료', '오늘 할당 완료', '진행률'].forEach((h, i) => { ss.getCell(y, i + 1).value = h; head(ss.getCell(y, i + 1), 'FF15803D'); });
  const inRange = (c, b) => `'${SHEET_IN}'!$${L(c)}$${b.y1}:$${L(c)}$${b.y2}`;
  todayBlocks.forEach((b, i) => {
    const r = y + 1 + i;
    ss.getCell(r, 1).value = b.owner;
    ss.getCell(r, 2).value = { formula: `COUNTA(${inRange(C.mid, b)})` };
    ss.getCell(r, 3).value = { formula: RC.map(x => `COUNTIF(${inRange(x.c, b)},1)`).join('+') };
    ss.getCell(r, 4).value = { formula: `"오늘 할당 완료 "&C${r}&" / "&${qRef}` };
    ss.getCell(r, 5).value = { formula: `IF(${qRef}=0,0,C${r}/${qRef})` };
    ss.getCell(r, 5).numFmt = '0%';
  });
  ss.getColumn(2).width = 18;
  ss.getColumn(1).width = 14;
  for(let c = 3; c <= 4 + nr; c++) ss.getColumn(c).width = 10;
  ss.getColumn(4).width = 22;   // «오늘 할당 완료 N / 170» 글자

  /* 보호 없음 — 세 시트 모두(12-16 오너 결정 «OneDrive 웹에서 필터·행 삭제가 안 됨»):
     autoFilter 허용(autoFilter="0")을 적어도 보호 시트에서는 Excel이 필터 적용(COM 시험)·행 삭제(deleteRows 금지)를 막고, 웹 Excel은 더 엄격하다.
     숨김 A~C 열쇠는 올리기 판정(planUpload)이 지킨다 — 고친 열쇠는 «지금 명단에 없는 줄»·«기업 id가 명단과 다름»·«다른 차수의 줄»로 막힌다.
     입력 칸 노란 바탕·locked:false는 그대로 둔다(어디에 적는지 보이게) */
  /* 목록 — A 결과, B 통화한 사람 (드롭다운 원천, 맨 뒤 시트) */
  const ls = wb.addWorksheet(SHEET_LIST);
  ls.getCell(1, 1).value = '결과'; ls.getCell(1, 2).value = '통화한 사람';
  head(ls.getCell(1, 1)); head(ls.getCell(1, 2));
  RESULT_COLS.forEach(([h], i) => { ls.getCell(2 + i, 1).value = h; });   // 안내용(드롭다운 원천 아님)
  reps.forEach((p, i) => { ls.getCell(2 + i, 2).value = p; });
  ls.getColumn(1).width = 12; ls.getColumn(2).width = 14;
  return { wb, protect: async () => {},   /* 옛 부르는 쪽 호환 — 아무것도 잠그지 않는다 */
    lastRow: last, today: todayBlocks.length };
}

/* ── 올리기 판정 ──
   files = [{ name, rows }] — rows는 «입력» 시트를 표로(sheet_to_json header:1, raw), 첫 줄 머리글.
   ctx = { roundId, members: Map(id → { id, org_id, round_id, closed_at }), results: Map(이름 → key),
           reps: Set(이름), existing: 이미 있는 기록들(같은 기록 판정용) }
   돌려주는 것: { ok: [{ file, row, member_id, org_id, reaction, by_name, at, note, next }], errors, skipped, dup, counts } — 오류·건너뜀은 { file, row, why } (이름·번호 없음) */
export function planUpload(files, ctx){
  /* dup = 같은 기록(메모까지 같음), dupMemo = 같은 기록인데 메모만 다름 — 둘 다 건너뛴다(12-14 확정: 이미 있는 메모는 고치지 않는다) */
  const out = { ok: [], errors: [], skipped: [], dup: [], dupMemo: [], files: files.length, rows: 0 };
  const seen = new Map();
  (ctx.existing || []).forEach(x => {
    const n = String(x.note || '').trim();
    seen.set(sameCallKey(x), n);
    if(!x.member_id && x.org_id) seen.set(orgCallKey(x), n);   // 명단 줄 id가 없는 옛 기록
  });
  files.forEach(({ name, rows }) => {
    const H = (rows && rows[0] || []).map(h => String(h ?? '').replace(/\s+/g, ''));
    const at = (h) => H.indexOf(h.replace(/\s+/g, ''));
    /* 옛 양식(결과 칸 하나, 드롭다운 글자) / 새 양식(결과 열마다 1) — 머리글로 가른다 */
    const old = at('결과') >= 0;
    const rcIx = RESULT_COLS.map(([h, key]) => ({ i: at(h), key }));
    const ix = { rid: at('차수 id'), mid: at('명단 줄 id'), org: at('기업 id'), res: old ? at('결과') : (rcIx.every(x => x.i >= 0) ? 0 : -1), who: at('통화한 사람'), at: at('통화일시'), note: at('메모'), next: at('다음 연락일') };
    if(Object.values(ix).some(i => i < 0)){ out.errors.push({ file: name, row: 1, why: '«입력» 시트 머리글이 양식과 다름 — CRM에서 받은 TM 작업 엑셀이 아님' }); return; }
    rows.slice(1).forEach((r, i) => {
      const row = i + 2;
      const v = (k) => (r[ix[k]] === undefined || r[ix[k]] === null ? '' : r[ix[k]]);
      const s = (k) => String(v(k)).trim();
      const marks = old ? [] : rcIx.map(x => ({ key: x.key, v: String(r[x.i] ?? '').trim() })).filter(x => x.v !== '');
      const hasRes = old ? !!s('res') : marks.length > 0;
      if(!s('rid') && !s('mid') && !hasRes) return;   // 빈 줄(점심·17:00 이후 구분줄 포함)
      out.rows++;
      const bad = (why) => out.errors.push({ file: name, row, why });
      if(!old && marks.some(x => !/^1(\.0+)?$/.test(x.v))) return bad('결과 열에 1이 아닌 값');
      if(!hasRes){ out.skipped.push({ file: name, row, why: '결과 빔' }); return; }
      if(!old && marks.length > 1) return bad('결과 열에 1이 둘 이상');
      const reaction = old ? ctx.results.get(s('res')) : marks[0].key;
      if(!reaction) return bad(`결과 «${s('res').slice(0, 10)}»는 목록 밖 값`);
      if(s('rid') !== ctx.roundId) return bad('다른 차수의 줄');
      const m = ctx.members.get(s('mid'));
      if(!m || m.round_id !== ctx.roundId) return bad('지금 명단에 없는 줄');
      if(String(m.org_id) !== s('org')) return bad('기업 id가 명단과 다름');
      const who = s('who');
      if(!who) return bad('통화한 사람 빔');
      if(!ctx.reps.has(who)) return bad('통화한 사람이 영업담당 목록에 없음');
      const stamp = readStamp(v('at'));
      if(!stamp) return bad('통화일시가 날짜·시각이 아님');
      if(stamp.slice(0, 10) < MIN_DAY) return bad('통화일시가 2026-01-01 전');
      /* 상한 = 오늘 23:59(서울, ctx.maxDay) — 2062 같은 연도 오타·내일 날짜를 막는다. 화면마다 «오늘» 세는 기준이 같게(12-14 QA 유의 1) */
      if(ctx.maxDay && stamp.slice(0, 10) > ctx.maxDay) return bad('통화일시가 오늘보다 뒤 — 연도·날짜 오타 확인');
      let next = '';
      if(s('next')){
        next = readStamp(v('next')).slice(0, 10);
        if(!next) return bad('다음 연락일이 날짜가 아님');
        if(next < stamp.slice(0, 10)) return bad('다음 연락일이 통화일보다 앞');
        if(ctx.maxDay && next > addYear(ctx.maxDay)) return bad('다음 연락일이 오늘부터 1년 넘게 뒤 — 연도 오타 확인');   // 12-14 QA 유의 4
      }
      const x = { file: name, row, member_id: m.id, org_id: m.org_id, reaction, by_name: who, at: stamp, note: s('note'), next };
      const k = seen.has(sameCallKey(x)) ? sameCallKey(x) : seen.has(orgCallKey(x)) ? orgCallKey(x) : sameCallKey(x);
      if(seen.has(k)){
        if(seen.get(k) === x.note) out.dup.push({ file: name, row, why: '이미 있음' });
        else out.dupMemo.push({ file: name, row, why: '메모만 다른 중복 — 건너뜀' });
        return;
      }
      seen.set(k, x.note);
      out.ok.push(x);
    });
  });
  const by = (f) => out.ok.reduce((o, x) => { const k = f(x); o[k] = (o[k] || 0) + 1; return o; }, {});
  out.counts = { byResult: by(x => x.reaction), byCaller: by(x => x.by_name) };
  return out;
}

/* 명단 줄 고칠 것 — 기업(명단 줄)마다 이번에 올린 가장 늦은 기록이 이미 있는 기록보다 늦을 때만.
   결과 규칙은 카드 «결과» 단추(recordContact)와 같다: close면 끝냄, 아니면 다음 연락일(적은 날, 비면 통화일 + 기본 일수).
   reactions = REACTIONS(화면 정의), lastAtOf(mid) = 이미 있는 그 줄의 가장 늦은 기록 시각 */
export function memberPatches(ok, { reactions, lastAtOf }){
  const latest = new Map();
  ok.forEach(x => { const p = latest.get(x.member_id); if(!p || x.at > p.at) latest.set(x.member_id, x); });
  const out = [];
  latest.forEach((x, mid) => {
    if(String(lastAtOf(mid) || '') > x.at) return;
    const R = reactions[x.reaction] || {};
    const day = x.at.slice(0, 10);
    out.push(R.close ? { id: mid, closed_at: day, closed_reason: R.label || '', next_at: '' }
      : { id: mid, next_at: x.next || addDay(day, R.next || 0) });
  });
  return out;
}
const addDay = (day, n) => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* 통화일시 상한 — 오늘(YYYY-MM-DD, 서울) */
export const maxCallDay = (today) => today;   // 오늘까지(서울 날짜를 넘긴다)
/* 다음 연락일 상한 — 오늘 + 1년(2월 29일은 2월 28일로) */
export const addYear = (day) => { const [y, m, d] = day.split('-').map(Number); const t = new Date(Date.UTC(y + 1, m - 1, d)); if(t.getUTCMonth() !== m - 1) t.setUTCDate(0); return t.toISOString().slice(0, 10); };
