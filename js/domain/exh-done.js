/* 전시 단계 «끝났나·해당하나» 판정 정본 — 그래픽 주문 / 비품 발주 / 부스 배정(오너 결정 2026-12-16).
   화면마다 따로 견주지 않고 여기 하나만 쓴다. 품목 목록은 부르는 쪽이 넘긴다(이 파일은 자료를 읽지 않는다). */

import { CANCELLED, isBookOnly, isNoBooth, isRemoved, isSharedBooth } from './exh-scope.js';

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

/* ── «부스 참여» — 요약 숫자·기업리스트 기본 보기의 정본(오너 12-17 «여기는 실제 부스 참여한 기업만 쓸 거야») ──
   한 기업은 아래 넷(+ off) 중 한 쪽에만 든다. 이 함수 하나만 판정하고, 요약(exh-calc.js summaryExhibitors)·
   기업리스트 보기 단추(exh-tab.js confKind)·메일 창·엑셀이 모두 이 값을 읽는다.
     booth  부스 참여        부스가 배정된 기업 — 부스 번호가 있거나 «배정 확정»(번호 없는 행사 EVK도 확정이면 참여)
     pre    신청 중(부스 전)  배정할 제 부스가 있는데 아직 번호도 확정도 없는 곳 — 신청서만 받은 곳, 아직 안 받은 곳 모두
     book   협력사          프로그램북에만 실리는 곳(scope='book') — 번호가 적혀 있어도 협력사가 먼저
     etc    기타            «부스 진행 안함»(No Booth)·공동 부스에 함께 있는 곳 — 제 부스가 없다
     off    참가 취소·리스트에서 뺌 — 어느 보기에도 세지 않는다
   전에는(12-17 오전, 949005d) «신청서를 받았거나 부스 배정»을 확정으로 셌다 — 신청서만 받은 곳이 요약에 섞여 숫자가 커 보였다.
   진행 단계·처리 필요는 이 판정과 상관없이 진행 중인 기업 전부(booth·pre·book·etc)를 본다. */
export const appReceived = (x) => on(x.app_received_at) || x.app_received === 'yes';
export const boothAssigned = (x) => boothConfirmed(x) || on(x.booth_no);
export function exhParticipation(x){
  if(x.status === CANCELLED || isRemoved(x)) return 'off';
  if(isBookOnly(x)) return 'book';
  if(isNoBooth(x) || isSharedBooth(x)) return 'etc';
  return boothAssigned(x) ? 'booth' : 'pre';
}
export const boothParticipant = (x) => exhParticipation(x) === 'booth';
