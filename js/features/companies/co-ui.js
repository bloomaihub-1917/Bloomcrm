/* ══════════════════════════════════════════════════════════════
   features/companies/co-ui.js — company-tab.js의 화면 상태

   전에는 탭 파일 안의 let 변수였다. 다른 모듈은 import한 변수에 값을 다시 넣을 수 없어서
   «상태를 고치는 구획»을 다른 파일로 떼어 낼 수 없었다. 객체 속성은 어디서 고쳐도 모두가
   같은 값을 보므로, 상태를 여기 모아 두면 구획을 떼어도 동작이 그대로다.
   화면에만 쓰는 값이다 — 서버에 저장하지 않는다.
═══════════════════════════════════════════════════════════════ */
export const coUi = {
  coSort: 'name',
  coAi: null,   // { q, plan }
  coAiMsg: '',
  coKindF: '',
  coRepF: false,   // «대표만» — 연락처 0명 · 대표 전화/메일만 있는 기업
  coMoreOpen: false,   // 상세 머리의 «상세 정보» 접힘
  coDashScroll: null,
  coDashQ: '',
  pdfjsReady: null,
  draggedCoKey: null,
};
