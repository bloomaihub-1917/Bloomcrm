/* ══════════════════════════════════════════════════════════════
   contact-fulldb-export.js — 컨택 › 행사 전체 컨택 «컨택 전체 다운로드» (12-18 오너 «20261218_컨택_전체DB» 양식)

   한 행사의 모든 차수 기록을 엑셀 한 파일(시트 6장)로 받는다 — 기업 단위 / 해외 / 바이어 / 컨택 기록 전체 / 담당자 단위 / 요약.
   «해외»·«바이어»는 «기업 단위»와 같은 서식(같은 함수 companySheet) — 어느 기업이 가는지는 domain(buildFullDb).
   줄 규칙·열 이름은 domain/contact-fulldb.js가 정본이고, 여기서는 화면에 받아 둔 state를 모아 넘긴 뒤 서식만 입힌다.
   서식은 오너가 고친 기준 파일을 그대로 따른다:
     기업 단위  1행 묶음 머리(출처·기업정보·담당자·블룸·DM·TM, 병합·테마 색) / 2행 열 이름(같은 색 연하게, «담당 영업» FFFF99)
               10pt 맑은 고딕·세로 가운데 · 숨긴 열 B(행사)·D(기업 id)·I(담당자 수) · 자동 필터 B2:Z · 확대 70% · 틀 고정
               DM 칸은 날짜(MM/DD), TM 일시는 날짜·시각(MM/DD HH:MM)
     나머지     1행 열 이름 · 12pt 맑은 고딕 · 자동 필터
   오너 확정(12-18): 틀 고정 E3(기준 파일은 E252) · TM 묶음 R1:Z1(기준 파일은 R1:W1 — TM 3차 칸까지)
   DM 보낸 메일 본문은 넣지 않는다. 서버에 묻지 않는다(화면에 이미 받아 둔 기록만).
   crm-tab.js가 불러 window.exportContactFullDb를 건다 — 행사 전체 컨택 머리 단추(contact-tab.js)가 onclick으로 부른다.
══════════════════════════════════════════════════════════════ */
import { CONTACT_ROUNDS, ROUND_MEMBERS, CONTACT_ATTEMPTS, hasLeft } from '../../state.js';
import { CONTACT_ORIGINS } from '../../constants.js';
import { REACTIONS } from '../../modules/contact-tab.js';
import { loadExcelJs } from '../../modules/exh-export.js';
import { evOf, evLabel, coOf, coName, contactOf, fullContacts, callerOf, ownerOf, TM2, TM2_START, today } from '../../domain/rounds.js';
import { buildFullDb, FULLDB_COLS, COMPANY_GROUPS, DATE_COLS } from '../../domain/contact-fulldb.js';
import { showSaveErrorToast } from '../../api.js';
import { escapeHtml } from '../../utils.js';
import { trackAction } from '../../core/audit-log.js';

const KO_FONT = '맑은 고딕';
/* 묶음 색 — 기준 파일의 테마 색 번호(1행 진하게, 2행 tint 0.8) */
const GROUP_FILL = { 1: { theme: 3 }, 2: { theme: 9 }, 9: { theme: 4 }, 14: { argb: 'FFFFFF00' }, 15: { theme: 6 }, 18: { theme: 7 } };
const ROW2_FILL = { 14: { argb: 'FFFFFF99' } };
const FREEZE = 'E3';
const thin = { style: 'thin' };
const BOX = { top: thin, left: thin, bottom: thin, right: thin };

/* 'YYYY-MM-DD[ HH:mm]' → 엑셀 날짜(서울 시각 그대로 보이게 UTC로 만든다) */
function xlDate(v){
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))) : null;
}
const dateFmt = (v, year, time) => `${String(v).slice(0, 4) === year ? '' : 'yy/'}mm/dd${time ? ' hh:mm' : ''}`;
function putDate(cell, v, year, time){
  const d = xlDate(v);
  if(!d){ cell.value = v || null; return; }
  cell.value = d; cell.numFmt = dateFmt(v, year, time);
}

function companySheet(wb, name, rows, year){
  const cols = FULLDB_COLS.company;
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 4, ySplit: 2, topLeftCell: FREEZE, zoomScale: 70 }] });
  ws.columns = cols.map(([, w, center], i) => ({ width: w, hidden: [2, 4, 9].includes(i + 1),
    style: { font: { name: KO_FONT, size: 10, color: { theme: 1 } }, alignment: { vertical: 'middle', ...(center ? { horizontal: 'center' } : {}) } } }));
  const head = { name: KO_FONT, size: 10, color: { theme: 1 } };
  const mid = { vertical: 'middle', horizontal: 'center' };
  COMPANY_GROUPS.forEach(([a, b, label]) => {
    for(let c = a; c <= b; c++){
      if(c === a){   // 묶음 첫 칸만 — 병합(아래)하면 ExcelJS가 테두리를 안쪽 칸에 나눠 준다
        const h1 = ws.getCell(1, c);
        h1.font = { ...head, ...(a === 18 ? { color: { theme: 0 } } : {}) }; h1.alignment = mid;
        h1.fill = { type: 'pattern', pattern: 'solid', fgColor: GROUP_FILL[a] };
        h1.border = a === 1 ? { top: thin, left: thin, bottom: thin } : BOX;   // 기준 파일 A1은 오른쪽 테두리 없음
      }
      const h2 = ws.getCell(2, c);
      h2.value = cols[c - 1][0]; h2.font = head; h2.alignment = mid; h2.border = BOX;
      h2.fill = { type: 'pattern', pattern: 'solid', fgColor: ROW2_FILL[c] || (GROUP_FILL[a].theme != null ? { theme: GROUP_FILL[a].theme, tint: 0.8 } : GROUP_FILL[a]) };
    }
    ws.getCell(1, a).value = label;
    if(b > a) ws.mergeCells(1, a, 1, b);
  });
  rows.forEach(r => {
    const row = ws.addRow(r);
    DATE_COLS.company.dm.forEach(c => putDate(row.getCell(c), r[c - 1], year, false));
    DATE_COLS.company.tm.forEach(c => putDate(row.getCell(c), r[c - 1], year, true));
    [20, 23, 26].forEach(c => { if(String(r[c - 1] || '').includes('\n')) row.getCell(c).alignment = { vertical: 'middle', wrapText: true }; });
  });
  ws.autoFilter = { from: { row: 2, column: 2 }, to: { row: 2 + rows.length, column: cols.length } };   // 기준 파일처럼 B열부터(TM 3차 칸까지)
  return ws;
}

function plainSheet(wb, name, header, rows, widths, dateCols = [], year = ''){
  const ws = wb.addWorksheet(name);
  ws.columns = header.map((h, i) => ({ width: widths ? widths[i] : 13, style: { font: { name: KO_FONT, size: 12, color: { theme: 1 } } } }));
  ws.addRow(header);
  rows.forEach(r => {
    const row = ws.addRow(r);
    dateCols.forEach(c => putDate(row.getCell(c), r[c - 1], year, false));
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + rows.length, column: header.length } };
  return ws;
}

/* 화면 state → 도메인 입력 */
export function fullDbInput(k){
  const rounds = CONTACT_ROUNDS.filter(r => r.event_id === k);
  const rids = new Set(rounds.map(r => r.id));
  const allRids = new Set(CONTACT_ROUNDS.map(r => r.id));
  const attempts = CONTACT_ATTEMPTS.filter(a => rids.has(a.round_id));
  return {
    eventLabel: evOf(k)?.name || evLabel(k), asOf: today(), tm2Tag: TM2, tm2Start: TM2_START,
    rounds, members: ROUND_MEMBERS.filter(m => rids.has(m.round_id)), attempts,
    otherAttempts: CONTACT_ATTEMPTS.filter(a => allRids.has(a.round_id) && !rids.has(a.round_id)).length,
    orgOf: (id) => { const co = coOf(id); return co ? { name: coName(co), source: co.source, kind: co.kind, sectors: co.sectors || [], phone: co.phone, email: co.email, country: co.country } : null; },
    personOf: (id) => contactOf(id),
    peopleOfOrg: (id) => fullContacts(coOf(id)).filter(c => !hasLeft(c)),
    reactLabel: (x) => REACTIONS[x]?.label || x || '',
    callerOf, ownerOf,
    originLabel: (code) => CONTACT_ORIGINS.find(o => o.key === code)?.label || '',
  };
}

/* 일반 안내 토스트 — 오류가 아닌 알림(만드는 중·기록 없음)은 빨간 저장 오류 토스트(showSaveErrorToast)와 구분한다 */
let infoTimer = null;
function infoToast(msg){
  let el = document.getElementById('fulldb-info-toast');
  if(!el){
    el = document.createElement('div');
    el.id = 'fulldb-info-toast';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:99999;max-width:90vw;text-align:center;'
      + 'background:var(--i1);color:var(--W);padding:10px 18px;border-radius:var(--r);font-size:var(--fs-13);font-weight:600;box-shadow:0 4px 16px rgba(0,0,0,.25)';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(infoTimer);
  infoTimer = setTimeout(() => { el.style.display = 'none'; }, 4000);
}

let busy = false;   // 만드는 중 — 큰 행사는 몇 초 걸려 두 번 누르면 파일이 두 번 받아진다
export async function exportContactFullDb(k){
  if(!k) return showSaveErrorToast('행사를 먼저 고르세요');
  if(busy) return infoToast('컨택 전체 파일을 만드는 중이에요 — 잠시만 기다려 주세요');
  const inp = fullDbInput(k);
  if(!inp.attempts.length) return infoToast(`${evLabel(k)} — 아직 연락 기록이 없어 파일을 만들지 않았어요`);
  busy = true;
  infoToast('컨택 전체 파일을 만드는 중…');
  try {
    const ExcelJS = await loadExcelJs();
    const data = buildFullDb(inp);
    const year = inp.asOf.slice(0, 4);
    const wb = new ExcelJS.Workbook();
    companySheet(wb, '기업 단위', data.company, year);
    companySheet(wb, '해외', data.overseas, year);
    companySheet(wb, '바이어', data.buyer, year);
    plainSheet(wb, '컨택 기록 전체', FULLDB_COLS.records, data.records, null, DATE_COLS.records, year);
    plainSheet(wb, '담당자 단위', FULLDB_COLS.people, data.people);
    const sum = FULLDB_COLS.summary;
    plainSheet(wb, '요약', sum.map(x => x[0]), data.summary, sum.map(x => x[1]));
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `${inp.asOf.replace(/-/g, '')}_컨택_전체DB_${evLabel(k)}.xlsx`.replace(/[\\/:*?"<>|]/g, '');
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    trackAction('export', '컨택 전체 다운로드', k, `${escapeHtml(evLabel(k))} 컨택 전체(기업 ${data.company.length}곳 · 해외 ${data.overseas.length}곳 · 바이어 ${data.buyer.length}곳 · 기록 ${data.records.length}건)를 엑셀로 받았어요`);
  } catch(err){
    console.error('[contact] 컨택 전체 다운로드 실패:', err);
    showSaveErrorToast(err.message || '엑셀을 만들지 못했어요');
  } finally {
    busy = false;
  }
}

Object.assign(window, { exportContactFullDb });
