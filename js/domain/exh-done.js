/* 전시 단계 «끝났나·해당하나» 판정 정본 — 그래픽 주문 / 비품 발주 / 부스 배정(오너 결정 2026-12-16).
   화면마다 따로 견주지 않고 여기 하나만 쓴다. 품목 목록은 부르는 쪽이 넘긴다(이 파일은 자료를 읽지 않는다). */

const on = (v) => !!String(v ?? '').trim();
const isGiven = (i) => ['booth', 'booth-exc'].includes(String(i.origin || ''));   // 부스에 딸려 오는 기본 제공(exh-tab.js BOOTH_ORIGIN·BOOTH_EXC)

/* ── 그래픽 — 이 기업에 «추가 주문» 그래픽 일이 있나 ──
   전에는 주문일(graphic_ordered_at)만 봐서, 그래픽 항목이 들어 있어도 주문일이 비면 «해당 없음»으로 빠졌다.
     살아 있는 추가 주문 줄이 있다       → 해당(주문일이 없어도)
     추가 주문 줄이 전부 취소됐다        → 해당 없음(주문일이 남아 있어도)
     줄이 하나도 없다                    → 주문일이 있으면 해당(«주문일만 등록»)
   부스에 딸려 오는 그래픽(간판·벽면)은 «기본 시공» 단계가 센다 — 여기서 또 세면 같은 일이 두 번 잡힌다. */
export function graphicOrdered(x, items){
  const extra = items.filter((i) => (i.category || '') === 'graphic' && !isGiven(i));
  return extra.length ? extra.some((i) => !on(i.voided_at)) : on(x.graphic_ordered_at);
}

/* ── 비품 — 완료 = 발주 완료 ──
   줄마다 발주한 날을 done_at에 적는다(그래픽 «우리 작업»과 같은 칸). 기본 제공도 우리가 발주하므로 함께 센다.
   취소한 줄과, 공동 부스에서 비용만 나눠 낸 줄(shared_ref — 실물은 상대 기업이 주문)은 뺀다. */
export const needsOrder = (i) => (i.category || '') === 'equip' && !on(i.voided_at) && !on(i.shared_ref);
export function equipOrderState(items){
  const l = items.filter(needsOrder);
  const n = l.filter((i) => on(i.done_at)).length;
  if(!l.length) return { state: 'na', n: 0, of: 0 };
  return n === l.length ? { state: 'done', n, of: n, text: '발주 완료' }
    : n ? { state: 'part', n, of: l.length, text: `발주 ${n}/${l.length}` }
    : { state: 'todo', n, of: l.length, text: '발주 전' };
}

/* ── 부스 — «배정 확정»을 눌렀으면 끝이다. 번호가 없는 행사(EVK)도 있어 번호를 따지지 않는다 ── */
export const boothConfirmed = (x) => x.booth_confirmed === 'yes' || on(x.booth_confirmed_at);
/* 번호가 빈 부스를 부르는 말 — 확정한 곳을 «미배정»이라 부르지 않는다 */
export const boothNoText = (x) => (boothConfirmed(x) ? '번호 없이 확정' : '미배정');

/* ── 요약 숫자의 «확정 기업»(오너 12-17) ──
   신청서를 받았거나 부스가 배정된 기업. 요약 맨 위·«부스 현황»·«정산 현황»이 모두 이 기준으로 센다
   (명단은 exh-calc.js summaryExhibitors). 취소·리스트에서 뺌·협력사는 거기서 먼저 빠진다.
   - 신청서 받음 = 진행 단계 «신청서»가 완료로 보는 것과 같다(받은 날 또는 받음 체크)
   - 부스 배정 = «배정 확정» 또는 부스 번호(요약 «부스 미배정»이 배정으로 보는 것과 같다)
   기업리스트 «진행 단계»의 확정/미정 단추(부스 배정 확정만 본다)와는 다른 기준이다 — 그 단추는 그대로 둔다. */
export const appReceived = (x) => on(x.app_received_at) || x.app_received === 'yes';
export const boothAssigned = (x) => boothConfirmed(x) || on(x.booth_no);
export const exhConfirmed = (x) => appReceived(x) || boothAssigned(x);
