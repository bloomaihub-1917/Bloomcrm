/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-drawer-ui.js — exh-drawer.js의 화면 상태

   전에는 탭 파일 안의 let 변수였다. 다른 모듈은 import한 변수에 값을 다시 넣을 수 없어서
   «상태를 고치는 구획»을 다른 파일로 떼어 낼 수 없었다. 객체 속성은 어디서 고쳐도 모두가
   같은 값을 보므로, 상태를 여기 모아 두면 구획을 떼어도 동작이 그대로다.
   화면에만 쓰는 값이다 — 서버에 저장하지 않는다.
═══════════════════════════════════════════════════════════════ */
export const exhDrUi = {
  drId: null,
  drTab: 'progress',   // 처음 여는 탭(안 A — 전에는 담당자). 담당자 이름은 머리 둘째 줄에 늘 보이고 누르면 담당자 탭
  drMoreOpen: false,   // 탭 줄 «⋯ 더보기»(프로그램북·담당자)를 펼쳤나
  commLast: 'box',   // «메일·문의» 탭에서 마지막으로 본 안쪽 보기 — box(받은·보낸 메일) | logs(문의·기록) | mail(새 메일)
  taxOpenFor: '',
  editingItem: null,
  openItemGroup: '',
  lastItemCat: null,
  lastItemCur: null,
  reissue: null,   // { id, mode: 'diff'|'full' } — 인보이스 «차액만»/«전체» 중 고른 것. 처음에는 아무것도 안 골라 둔다
  exhAdvice: null,   // { id, q, loading, err, ans, saved }
  exhMailFiles: [],
  exhReply: null,
  aiExhId: '',
  exhMailStep: 'note',
  exhSkipDefault: new Set(),
  exhMailBusy: false,
};
