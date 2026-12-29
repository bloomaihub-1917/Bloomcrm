/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-floor-xlsx.js — 배치도 «⬇ 엑셀 다운로드» (오너 12-29)

   배치도 화면(exh-floor-plan.js)이 넘기는 값(floorPlanXlsxData — 화면 도면과 같은 함수로 만든 칸 상태·묶음·목록)과
   수량 정본(boothQtyInfo, 합계는 exhSummary().qty)을 모아 domain/booth-plan-xlsx.js로 통합문서를 만들고 내려받는다.
   부스 위치·번호·기업 값은 읽기만 한다 — 저장·변경 없음. 담당자·연락처·금액은 넣지 않는다.
   도면 «고정»·«수정» 상태와 상관없이 받을 수 있다. app.js가 읽고, 스스로 window에 건다.
═══════════════════════════════════════════════════════════════ */

import { exhEvent, evShort } from '../../state.js';
import { showSaveErrorToast } from '../../api.js';
import { trackAction } from '../../core/audit-log.js';
import { loadExcelJs } from '../../modules/exh-export.js';
import { exhNames, exhSummary, boothTypeText } from '../../modules/exh-tab.js';
import { isBookOnly, isSharedBooth } from '../../domain/exh-scope.js';
import { boothQtyInfo } from './exh-calc.js';
import { exhCategory, exhCategoriesReady } from './exh-category.js';
import { boothCategoryCell, boothCategoryFailNote } from '../../domain/booth-xlsx-cols.js';
import { floorPlanXlsxData, BOOTH_STATES } from './exh-floor-plan.js';
import { buildBoothPlanWorkbook, boothPlanFileName, boothSizeText } from '../../domain/booth-plan-xlsx.js';

/* 화면 색(BOOTH_STATES의 var(--ad) 등)을 지금 문서의 실제 값(#EEF2FF)으로 — 색 정본은 styles/tokens.css 하나 */
function cssColor(v){
  const m = String(v || '').match(/var\((--[\w-]+)\)/);
  return m ? getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() : String(v || '');
}
function palette(){
  const states = Object.fromEntries(Object.entries(BOOTH_STATES).map(([k, v]) =>
    [k, { label: v.label, fill: cssColor(v.fill), stroke: cssColor(v.stroke), dash: !!v.dash }]));
  return { states, zone: { fill: cssColor('var(--pb)'), stroke: cssColor('var(--pu)') }, dup: cssColor('var(--re)'), text: { empty: '빈 부스' } };
}

/* 시트2 한 줄 — 수량은 boothQtyInfo 그대로. 공동 부스·협력사는 exhSummary처럼 부스 수에서 빼고(빈칸) 비고에 적는다 */
function listRow(x, cellsOf, onPlan){
  const zero = isSharedBooth(x) || isBookOnly(x);
  const q = zero ? null : boothQtyInfo(x);
  const no = String(x.booth_no || '').trim();
  const note = [
    isSharedBooth(x) ? '공동 부스 — 부스 수에서 빠짐' : '',
    isBookOnly(x) ? '협력사 — 부스 수에서 빠짐' : '',
    q && q.actual === null ? '실제 수량 미입력' : '',
    q && q.billed !== null && q.differs ? `청구≠실제${q.source === 'line' ? '(정산 줄 기준)' : ''}` : '',
    !onPlan && no ? `번호 «${no}» 칸이 도면에 없음` : '',
  ].filter(Boolean).join(' · ');
  return {
    no, name: exhNames(x).ko, category: boothCategoryCell(exhCategory(x).list), type: boothTypeText(x.booth_type),
    size: boothSizeText(cellsOf(x)), actual: q ? q.actual : null, billed: q ? q.billed : null, note,
  };
}
/* 합계 — exhSummary(목록).qty.total 그대로(새 계산 없음). rows = 줄 수, zero = 부스 수에서 뺀 곳 */
function totalOf(list){
  const t = exhSummary(list).qty.total;
  return { ...t, rows: list.length, zero: list.filter(x => isSharedBooth(x) || isBookOnly(x)).length };
}

/* 화면 없이 확인할 때도 쓰는 «넘길 값 만들기» — 내려받기와 같은 값 */
export async function boothPlanXlsxInput(){
  const snap = floorPlanXlsxData();
  if(!snap) return null;
  const catReady = await exhCategoriesReady(exhEvent);
  const evName = evShort(exhEvent) || exhEvent;
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  const totalBooths = snap.plans.reduce((a, q) => a + q.booths.length, 0);
  const catNote = boothCategoryFailNote(catReady);
  return {
    evName,
    data: {
      title: `${evName} 전시 배치도`,
      subtitle: `홀 ${snap.plans.length}개 · 부스 ${totalBooths}칸 · 배정 기업 ${snap.placed.length}곳 · 미배정 ${snap.waiting.length}곳 — ${stamp} 기준 (BloomCrm 배치도에서 내려받음)`,
      palette: palette(),
      legend: snap.legend,
      plans: snap.plans,
      notes: ['※ 색은 화면 배치도와 같아요 — 확정(배정 확정)·미정(기업은 넣었지만 확정 전)·빈 부스·보류·주최측·배정불가. 칸 글자는 엑셀에서 고칠 수 있어요(CRM에는 반영되지 않아요).'],
      list: {
        placed: snap.placed.map(x => listRow(x, snap.cellsOf, true)),
        waiting: snap.waiting.map(x => listRow(x, snap.cellsOf, false)),
        totals: { placed: totalOf(snap.placed), waiting: totalOf(snap.waiting), all: totalOf([...snap.placed, ...snap.waiting]) },
      },
      listTitle: `${evName} 부스 목록 — ${stamp} 기준`,
      listNotes: [
        '※ 실제 부스 수량·청구 부스 수량은 CRM 부스 수(실제)·청구 부스 수 칸 그대로예요. 합계는 요약 화면과 같은 방식(공동 부스·협력사 제외)으로 셉니다.',
        '※ 크기는 배치도 칸 크기(가로×세로 m)예요. 미배정 기업은 도면 칸이 없어 비어 있어요.',
        catNote,
      ].filter(Boolean),
    },
  };
}

async function fpExportXlsx(){
  const btn = document.getElementById('fp-xlsx-btn');
  const label = btn ? btn.innerHTML : '';
  if(btn){ btn.disabled = true; btn.textContent = '만드는 중…'; }
  try {
    const input = await boothPlanXlsxInput();
    if(!input) return showSaveErrorToast('배치도를 아직 불러오는 중이에요 — 잠시 뒤 다시 눌러 주세요');
    const ExcelJS = await loadExcelJs();
    const { wb } = buildBoothPlanWorkbook(ExcelJS, input.data);
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = boothPlanFileName(input.evName);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const L = input.data.list;
    trackAction('add', '배치도 엑셀 내려받기', input.evName, `홀 ${input.data.plans.length}개 · 기업 ${L.placed.length + L.waiting.length}곳`);
  } catch(err){
    console.error('[exh-floor-xlsx] 배치도 엑셀 실패', err);
    showSaveErrorToast('배치도 엑셀 만들기 실패: ' + (err && err.message ? err.message : err));
  } finally {
    if(btn){ btn.disabled = false; btn.innerHTML = label; }
  }
}

Object.assign(window, { fpExportXlsx });
