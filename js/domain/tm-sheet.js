/* ══════════════════════════════════════════════════════════════
   tm-sheet.js — «TM 작업 엑셀» 양식 만들기와 «엑셀 올리기» 판정 (12-14 오너 «내일은 엑셀에서 TM, 취합해 올리기 한 번»)

   양식(buildTmWorkbook): 시트 «입력»(한 줄 = 지금 차수 명단 한 기업) · «목록»(드롭다운 원천) · «요약»(전부 수식).
     입력 칸 다섯 개(결과·통화한 사람·통화일시·메모·다음 연락일)만 풀고 시트 보호(암호 없음).
     숨긴 열쇠 칸(차수 id·명단 줄 id·기업 id)으로 올릴 때 줄을 찾는다.
   올리기(planUpload): 파일 여러 개의 «입력» 줄을 판정 — 올릴 것 / 오류 / 건너뜀(결과 빔) / 이미 있음.
     같은 기록 = 명단 줄(없으면 기업 id) · 통화일시(분까지) · 통화한 사람 · 결과(sameCallKey).
   결과 값은 화면 TM 결과(modules/contact-tab.js REACTIONS)의 글자 그대로 — 부르는 쪽이 RESULT_KEYS의 이름을 넘긴다.
   DOM·state를 읽지 않는다(node --test로 돈다). ExcelJS는 부르는 쪽이 넘긴다(화면은 CDN, 시험은 npm).
   화면 이어 붙이기는 features/contact/tm-sheet-io.js.
══════════════════════════════════════════════════════════════ */

/* 드롭다운 결과 — 카드 TM 단추 순서(부재중 먼저). 번호 오류는 지시대로 뺐다(plan.md 열린 질문 1) */
export const RESULT_KEYS = ['noanswer', 'positive', 'hold', 'low', 'negative'];

/* 출처 칸 — contact_attempts.source (db/migrations/add-contact-attempts-source.js, 12-14 오너 승인 — 운영에 먼저 돌린 뒤 배포).
   false로 두면 서버에 이 칸을 보내지 않는다(마이그레이션 전 DB에 올릴 때) */
export const SOURCE_COL = true;
export const sourceTag = (stamp) => `xlsx:${stamp}`;

/* 번호 오류 규칙(12-14 오너·리드 확정) — 드롭다운은 다섯 가지 그대로, 번호 오류는 부재중 + 메모. 양식 안내·요약 시트에 한 줄로 */
export const WRONGNUM_RULE = '번호 오류(없는 번호·결번)는 «부재중»을 고르고 메모에 «번호 확인 필요»라고 적습니다.';
export const SHEET_IN = '입력', SHEET_LIST = '목록', SHEET_SUM = '요약';
/* «입력» 칸 — [머리글, 넓이, 종류]. key = 숨김 열쇠, ro = 잠금, in = 입력 */
export const COLS = [
  ['차수 id', 4, 'key'], ['명단 줄 id', 4, 'key'], ['기업 id', 4, 'key'],
  ['No', 5, 'ro'], ['기업명', 26, 'ro'], ['대표 전화', 14, 'ro'], ['담당자', 10, 'ro'], ['연락처', 18, 'ro'], ['담당 영업', 10, 'ro'], ['1차 기록 요약', 40, 'ro'],
  ['결과', 10, 'in'], ['통화한 사람', 11, 'in'], ['통화일시', 17, 'in'], ['메모', 44, 'in'], ['다음 연락일', 12, 'in'],
];
const col = (h) => COLS.findIndex(c => c[0] === h) + 1;   // 1부터
const L = (n) => { let s = ''; while(n > 0){ const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
export const C = { rid: col('차수 id'), mid: col('명단 줄 id'), org: col('기업 id'), owner: col('담당 영업'),
  res: col('결과'), who: col('통화한 사람'), at: col('통화일시'), note: col('메모'), next: col('다음 연락일') };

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

/* ── 양식 만들기 ──
   rows = [{ rid, mid, org, name, repPhone, person, personTel, owner, prev }] (담당 영업 → 기업명 순서는 부르는 쪽이)
   results = [{ key, label }] (RESULT_KEYS 순서), reps = 통화한 사람 이름들, title = 요약 맨 위 글 */
export function buildTmWorkbook(ExcelJS, { rows, results, reps, title = '' }){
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
  const n = rows.length, last = Math.max(n + 1, 2);

  const resRef = `'${SHEET_LIST}'!$A$2:$A$${1 + results.length}`;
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
    const y = 2 + i;
    const vals = [r.rid, r.mid, r.org, i + 1, r.name, r.repPhone, r.person, r.personTel, r.owner, r.prev, '', '', null, '', null];
    vals.forEach((v, k) => { const cell = ws.getCell(y, k + 1); if(v !== '' && v !== null && v !== undefined) cell.value = v; });
  });
  for(let y = 2; y <= last; y++){
    COLS.forEach(([, , kind], k) => {
      const cell = ws.getCell(y, k + 1);
      cell.font = font;
      cell.alignment = { vertical: 'top', wrapText: k + 1 === col('1차 기록 요약') || k + 1 === C.note };
      if(kind !== 'in') return;
      cell.protection = { locked: false };
      cell.fill = inFill;
    });
    ws.getCell(y, C.res).dataValidation = { type: 'list', allowBlank: true, formulae: [resRef], showErrorMessage: true,
      showInputMessage: true, promptTitle: '결과', prompt: WRONGNUM_RULE,
      errorStyle: 'stop', errorTitle: '결과', error: `목록에서 고르세요: ${results.map(r => r.label).join(' · ')}` };
    ws.getCell(y, C.who).dataValidation = { type: 'list', allowBlank: true, formulae: [repRef], showErrorMessage: true,
      errorStyle: 'stop', errorTitle: '통화한 사람', error: '영업담당 목록에서 고르세요' };
    ws.getCell(y, C.at).dataValidation = { type: 'date', operator: 'greaterThanOrEqual', allowBlank: true, formulae: [new Date(Date.UTC(2026, 0, 1))],
      showErrorMessage: true, errorStyle: 'stop', errorTitle: '통화일시', error: '날짜·시각으로 적으세요 (예: 2026-12-15 10:30)' };
    ws.getCell(y, C.at).numFmt = 'yyyy-mm-dd hh:mm';
    ws.getCell(y, C.next).dataValidation = { type: 'date', operator: 'greaterThanOrEqual', allowBlank: true, formulae: [new Date(Date.UTC(2026, 0, 1))],
      showErrorMessage: true, errorStyle: 'stop', errorTitle: '다음 연락일', error: '날짜로 적으세요 (예: 2026-12-18)' };
    ws.getCell(y, C.next).numFmt = 'yyyy-mm-dd';
  }
  ws.autoFilter = { from: { row: 1, column: col('No') }, to: { row: 1, column: COLS.length } };

  /* 요약 — 전부 수식. 범위는 입력 2행 ~ 마지막 줄 */
  const rg = (c) => `'${SHEET_IN}'!$${L(c)}$2:$${L(c)}$${last}`;
  const ss = wb.addWorksheet(SHEET_SUM);
  ss.getCell(1, 1).value = title || 'TM 요약';
  ss.getCell(1, 1).font = { ...font, size: 13, bold: true };
  ss.getCell(2, 1).value = '«입력» 시트에 결과를 고르면 아래 숫자가 저절로 바뀝니다. 진행률 = 결과를 적은 곳 ÷ 대상';
  ss.getCell(2, 1).font = { ...font, color: { argb: 'FF6B6860' } };
  ss.getCell(3, 1).value = WRONGNUM_RULE;
  ss.getCell(3, 1).font = { ...font, color: { argb: 'FFB45309' } };
  const owners = [...new Set(rows.map(r => r.owner))];
  const nr = results.length;
  /* 담당 영업별 */
  let y = 4;
  const hdr1 = ['담당 영업', '대상', ...results.map(r => r.label), '통화한 곳', '진행률'];
  hdr1.forEach((h, i) => head(ss.getCell(y, i + 1)));
  hdr1.forEach((h, i) => { ss.getCell(y, i + 1).value = h; });
  const oTop = y + 1;
  owners.forEach((o, i) => {
    const r = oTop + i;
    ss.getCell(r, 1).value = o;
    ss.getCell(r, 2).value = { formula: `COUNTIF(${rg(C.owner)},$A${r})` };
    results.forEach((_, k) => { ss.getCell(r, 3 + k).value = { formula: `COUNTIFS(${rg(C.owner)},$A${r},${rg(C.res)},${L(3 + k)}$${y})` }; });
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
  const hdr2 = ['통화한 사람', ...results.map(r => r.label), '합계'];
  hdr2.forEach((h, i) => { ss.getCell(y, i + 1).value = h; head(ss.getCell(y, i + 1), 'FFB45309'); });
  const pTop = y + 1;
  reps.forEach((p, i) => {
    const r = pTop + i;
    ss.getCell(r, 1).value = p;
    results.forEach((_, k) => { ss.getCell(r, 2 + k).value = { formula: `COUNTIFS(${rg(C.who)},$A${r},${rg(C.res)},${L(2 + k)}$${y})` }; });
    ss.getCell(r, 2 + nr).value = { formula: `SUM(${L(2)}${r}:${L(1 + nr)}${r})` };
  });
  const pEnd = pTop + reps.length - 1, pSum = pEnd + 1;
  ss.getCell(pSum, 1).value = '합계';
  for(let c = 2; c <= 2 + nr; c++) ss.getCell(pSum, c).value = { formula: reps.length ? `SUM(${L(c)}${pTop}:${L(c)}${pEnd})` : '0' };
  ss.getRow(pSum).font = { ...font, bold: true };
  ss.getCell(pSum + 1, 1).value = { formula: `"결과는 있는데 통화한 사람이 빈 줄: "&(COUNTA(${rg(C.res)})-COUNTIFS(${rg(C.res)},"<>",${rg(C.who)},"<>"))` };
  ss.getCell(pSum + 1, 1).font = { ...font, color: { argb: 'FFB91C1C' } };
  ss.getColumn(1).width = 14;
  for(let c = 2; c <= 4 + nr; c++) ss.getColumn(c).width = 10;

  /* 보호 — 입력 칸만 풀림, 암호 없음. 거르기·칸 넓히기는 된다 */
  const opt = { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true, formatRows: true, autoFilter: true, sort: false };
  /* 목록 — A 결과, B 통화한 사람 (드롭다운 원천, 맨 뒤 시트) */
  const ls = wb.addWorksheet(SHEET_LIST);
  ls.getCell(1, 1).value = '결과'; ls.getCell(1, 2).value = '통화한 사람';
  head(ls.getCell(1, 1)); head(ls.getCell(1, 2));
  results.forEach((r, i) => { ls.getCell(2 + i, 1).value = r.label; });
  reps.forEach((p, i) => { ls.getCell(2 + i, 2).value = p; });
  ls.getColumn(1).width = 12; ls.getColumn(2).width = 14;
  return { wb, protect: () => Promise.all([ws.protect('', opt), ss.protect('', opt), ls.protect('', opt)]), lastRow: last };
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
    const ix = { rid: at('차수 id'), mid: at('명단 줄 id'), org: at('기업 id'), res: at('결과'), who: at('통화한 사람'), at: at('통화일시'), note: at('메모'), next: at('다음 연락일') };
    if(Object.values(ix).some(i => i < 0)){ out.errors.push({ file: name, row: 1, why: '«입력» 시트 머리글이 양식과 다름 — CRM에서 받은 TM 작업 엑셀이 아님' }); return; }
    rows.slice(1).forEach((r, i) => {
      const row = i + 2;
      const v = (k) => (r[ix[k]] === undefined || r[ix[k]] === null ? '' : r[ix[k]]);
      const s = (k) => String(v(k)).trim();
      if(!s('rid') && !s('mid') && !s('res')) return;   // 빈 줄
      out.rows++;
      if(!s('res')){ out.skipped.push({ file: name, row, why: '결과 빔' }); return; }
      const bad = (why) => out.errors.push({ file: name, row, why });
      const reaction = ctx.results.get(s('res'));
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
