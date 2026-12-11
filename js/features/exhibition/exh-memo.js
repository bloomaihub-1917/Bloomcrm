/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-memo.js — 참가사 메모(진행 탭 «기타 › 메모», exhibitors.note)를 표·카드에 그대로

   오너 «상세를 안 열어도 기업리스트·부스 탭에서 메모가 보였으면»(2026-12-11).
   예: (주)동호아크릴 «컨택 판촉에서 등록 / 제품 스폰서 요청».
   - PC 표: «더보기»로 접지 않는다. 적은 줄바꿈 그대로 2줄까지 보이고, 넘치면 …로 자른 뒤
     전체는 마우스를 올리면(title) 보인다.
   - 휴대폰 카드: 한 줄 더 — 2줄까지.
   읽기만 한다. 고치는 곳은 그대로 진행 탭 «기타 › 메모»다.
═══════════════════════════════════════════════════════════════ */

import { escapeHtml } from '../../utils.js';

/* 앞뒤 빈 줄·윈도우 줄끝만 정리한다 — 가운데 줄바꿈은 적은 사람이 나눈 것이라 둔다 */
export const exhMemoText = (x) => String(x?.note || '').replace(/\r\n?/g, '\n').trim();

/* 표 칸 — 메모가 없으면 흐린 «—». cls: 칸이 많은 표(부스 탭)는 'exh-memo-sm'으로 조금 좁게 */
export function exhMemoCell(x, cls = ''){
  const t = exhMemoText(x);
  const c = `exh-memo-td${cls ? ' ' + cls : ''}`;
  if(!t) return `<td class="${c}"><span style="color:var(--i6)">—</span></td>`;
  return `<td class="${c}" title="${escapeHtml(t)}"><div class="exh-memo">${escapeHtml(t)}</div></td>`;
}

/* 휴대폰 카드 한 줄 — 메모가 없으면 아무것도 그리지 않는다(카드마다 «메모 없음»이 붙으면 소음이다) */
export function exhMemoLine(x){
  const t = exhMemoText(x);
  return t ? `<div class="exh-memo exh-memo-card" title="${escapeHtml(t)}">📝 ${escapeHtml(t)}</div>` : '';
}
