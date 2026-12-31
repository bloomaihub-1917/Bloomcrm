/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-ui.js — exh-tab.js의 화면 상태

   전에는 탭 파일 안의 let 변수였다. 다른 모듈은 import한 변수에 값을 다시 넣을 수 없어서
   «상태를 고치는 구획»을 다른 파일로 떼어 낼 수 없었다. 객체 속성은 어디서 고쳐도 모두가
   같은 값을 보므로, 상태를 여기 모아 두면 구획을 떼어도 동작이 그대로다.
   화면에만 쓰는 값이다 — 서버에 저장하지 않는다.
═══════════════════════════════════════════════════════════════ */
export const exhUi = {
  exhFilter: 'all',   // all | incomplete | ready | overdue | waiting | inquiry | billing | cancelled | refund
  stepWarnOpen: '',
  stepFil: null,   // { key, mode: 'done' | 'todo' }
  exhView: 'list',   // list(첫 화면, 안 A) | dash(요약) | booth | money | equip | graphic | book | floor | onsite | watch
  inqOpen: false,   // 기업리스트 위 미답변 문의 띠를 펼쳤나
  gView: 'base',   // base(기본 제공) | item(받을 파일) | kind(품목별) | co(기업별 진행) | self(독립부스)
  gFil: 'all',   // all | todo | late | none | got
  payFil: 'all',   // all | paid | partial | unpaid | none — 금액 현황의 기업별 세부
  baseFil: '',
  baseUnconf: false,   // 기본 시공 보기 — 간판명 «미확인»만
  boothTypeFil: '',
  qtyDiffFil: false,   // 청구 부스 수 ≠ 실제 부스 수인 기업만
  hideBookList: true,   // 협력사(exhibitors.scope='book')를 «기업리스트»에서 숨김 — 기본 숨김(오너 12-16). 위쪽 숫자·카드도 같이 뺀다. 요약 탭·정산은 그대로
  hideBook: false,   // 협력사를 부스·금액·프로그램북 등 다른 보기 목록에서 숨김 — 기본은 보임(프로그램북은 협력사가 주인공이라 기업리스트 값과 나눈다)
  boothShown: { rows: [], dupBooth: new Set(), typeFil: '' },
  equipOpen: new Set(),
  equipScope: 'all',
  bookDragId: '',
  baseSel: new Set(),
  baseSelEvent: '',
  exhAddPickedOrg: '',
  listMode: '',   // 기업리스트 보기 — share(현황 공유) | steps(진행 단계) | contact(연락처). 비면 처음 그릴 때 기억해 둔 값
  confPick: null,   // 기업리스트 «부스 참여 / 신청 중 / 협력사 / 기타 / 전체»에서 고른 것 { ctx, v } — 브라우저에 기억하지 않는다(새로고침하면 «부스 참여», 오너 12-17)
  shareFil: '',   // 현황 공유 칩 — owing | issue | gap | noapp | free
  shareTag: '',   // 현황 공유 배지 하나로 거르기(특이사항·빠진 데이터 키)
  shareCx: false,   // 현황 공유에 취소 기업도
  todoOpen: false,   // «현황 공유»에서 «먼저 챙길 것» 펼침(기본 접힘)
  shareRep: '',   // 담당 영업 (__none = 담당 없음)
  shareCat: '',   // 카테고리 (__none = 없음)
};

/* 지금 화면에서 협력사 숨김을 정하는 칸 — 기업리스트(요약·파일 감시에서 검색해 명단이 대신 뜬 때도)와 나머지 보기가 따로다 */
export const hideBookKey = (view, searching = false) =>
  view === 'list' || (searching && ['dash', 'watch'].includes(view)) ? 'hideBookList' : 'hideBook';

/* ── 기업리스트 보기 — 부스 참여 / 신청 중(부스 전) / 협력사 / 기타 / 전체(오너 12-17, 12-16 «확정/미정/해당 없음»을 바꿈) ──
   한 기업이 어느 쪽인지는 domain/exh-done.js exhParticipation이 정한다(kindOf로 넘겨받는다). 현황 공유·진행 단계·연락처 셋 모두에 걸린다.
   기본은 «부스 참여». 필터·«먼저 챙길 것»·검색으로 좁힌 동안의 기본은 «전체» — 신청 중 기업의 답 안 한 문의나 검색 결과가
   말없이 빠지지 않고, 누른 숫자와 나온 줄 수가 같게. 고른 값은 고른 그 조건(ctx)에서만 산다 */
export const CONF_TABS = [['booth', '부스 참여'], ['pre', '신청 중(부스 전)'], ['book', '협력사'], ['etc', '기타'], ['all', '전체']];
export const CONF_KINDS = CONF_TABS.map(([k]) => k).filter((k) => k !== 'all');
export const confLabel = (k) => (CONF_TABS.find(([v]) => v === k) || [k, k])[1];
export const confValue = (pick, ctx, narrowed) => (pick && pick.ctx === ctx ? pick.v : narrowed ? 'all' : 'booth');
/* 한 기업은 한 쪽에만 든다. 취소·뺀 기업(off)은 어느 쪽에도 세지 않는다 */
export const splitConf = (list, v, kindOf) => (v === 'all' ? list : list.filter((x) => kindOf(x) === v));
export const countConf = (list, kindOf) => {
  const n = Object.fromEntries(CONF_KINDS.map((k) => [k, 0]));
  n.all = list.length;
  list.forEach((x) => { const k = kindOf(x); if(k in n && k !== 'all') n[k]++; });
  return n;
};
/* keep 말고 나머지 — «신청 중(부스 전) 2곳·협력사 3곳»(0곳인 쪽은 적지 않는다) */
export const confRest = (n, keep) => CONF_KINDS.filter((k) => k !== keep && n[k]).map((k) => `${confLabel(k)} ${n[k]}곳`).join('·');

/* 명단에서 협력사를 빼나 — hide: 지금 숨김 값, list: 그 값이 기업리스트 것인가, filter: 상태 필터, searching: 검색 중.
   기업리스트는 숨긴 동안에도 답 안 한 문의·메일(replyFils)과 검색 결과에는 협력사를 보인다(오너 12-16) */
export const bookDropped = ({ hide, list, filter = 'all', searching = false }, replyFils = ['reply', 'inquiry']) =>
  !!hide && !(list && (searching || replyFils.includes(filter)));
