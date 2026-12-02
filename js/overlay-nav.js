/* ══════════════════════════════════════════════════════════════
   overlay-nav.js — 뒤로가기로 오버레이(드로어/모달/사이드바)를 닫는다

   전에는 드로어가 열린 채 뒤로가기를 누르면 앱을 통째로 벗어나서, 보던 화면과
   로그인 상태까지 날아갔다. 모바일에서는 뒤로가기가 "닫기"로 쓰이는 게
   자연스러우므로, 오버레이가 하나라도 떠 있으면 뒤로가기가 그것만 닫게 한다.

   방식(트랩 패턴):
   - 오버레이가 열리면 히스토리에 항목을 하나 밀어 넣는다.
   - 뒤로가기(popstate)가 오면 "실제로 열려 있는" 오버레이 중 가장 나중에 열린
     것을 닫는다. 아직 남은 게 있으면 항목을 다시 밀어 넣어 다음 뒤로가기도
     받는다.
   - 열린 게 하나도 없으면 아무것도 안 하고 그대로 뒤로 이동시킨다.

   열림 여부를 DOM으로 직접 확인하기 때문에, 닫기 버튼·배경 클릭·ESC 등
   우리가 가로채지 못한 경로로 닫혀도 상태가 어긋나지 않는다.
═══════════════════════════════════════════════════════════════ */

/* 각 오버레이: 열렸는지 판별 + 닫는 방법. isOpen은 DOM만 보고 판단한다. */
const byId = (id) => () => !!document.getElementById(id);
const hasOn = (id) => () => !!document.getElementById(id)?.classList.contains('on');

const OVERLAYS = [
  // 드로어
  { open: 'openExhDr',            close: 'closeExhDr',            isOpen: hasOn('exh-dr') },
  { open: 'openDr',               close: 'closeDr',               isOpen: hasOn('dr') },
  { open: 'openContactDr',        close: 'closeContactDr',        isOpen: hasOn('con-dr') },
  // 모달
  { open: 'openModal',            close: 'closeModal',            isOpen: hasOn('mw') },
  { open: 'openExhImport',        close: 'closeExhImport',        isOpen: byId('exh-import-modal') },
  { open: 'openMDBBulkEditModal', close: 'closeMDBBulkEditModal',  isOpen: byId('mdb-bulk-modal') },
  { open: 'openAddContactModal',  close: 'closeAddContactModal',   isOpen: byId('add-contact-modal') },
  { open: 'openAddOrgModal',      close: 'closeAddOrgModal',       isOpen: byId('add-org-modal') },
  { open: 'openNewCatalogItem',   close: 'closeNewCatalogItem',    isOpen: byId('new-eq-modal') },
  { open: 'openExhCfg',           close: 'closeExhCfg',           isOpen: byId('exh-cfg-modal') },
  { open: 'openNewGraphicOrder',  close: 'closeNewGraphicOrder',   isOpen: byId('new-gr-modal') },
  { open: 'openBookIntro',        close: 'closeBookIntro',         isOpen: byId('book-intro-modal') },
  { open: 'openNewContact',       close: 'closeNewContact',        isOpen: byId('new-contact-modal') },
  { open: 'openAddEvModal',       close: 'closeAddEvModal',        isOpen: byId('add-ev-modal') },
  { open: 'openAddCoEventModal',  close: 'closeAddEvModal',        isOpen: byId('add-ev-modal') },
  { open: null,                   close: 'closeCoSectorPopover',   isOpen: byId('co-sector-popover') },
  // 모바일 사이드바 (toggleSb로 열리므로 open 래핑 대신 아래에서 따로 처리)
  { open: null,                   close: 'closeSb',                isOpen: () => !!document.querySelector('.sb.sb-open') },
];

let seq = 0;                 // 열린 순서 — 가장 나중에 열린 것부터 닫는다
const order = new Map();     // close 함수 이름 → 열린 순번
let trapped = false;         // 히스토리에 우리 항목이 들어가 있나

/* 목록에 없는 팝업 — 화면 곳곳에서 body에 바로 붙이는 덮개 창(기업 정보, 메일 보내기,
   양식 보관함 …)이 20곳이 넘는다. 하나씩 등록하지 않으면 새 팝업이 생길 때마다 빠져서
   모바일 뒤로가기가 페이지를 넘겨 버렸다(2026-11-09). 그래서 body에 붙는 «화면을 다 덮는
   고정 창»은 따로 등록하지 않아도 뒤로가기로 닫히게 한다. 닫을 때는 창을 떼어 낸다 —
   이런 창은 모두 닫기 버튼도 remove()로 닫는다. */
const generic = new Map();   // 요소 → 열린 순번
function isCoverPopup(el){
  if(!(el instanceof HTMLElement) || el.parentNode !== document.body) return false;
  const cs = getComputedStyle(el);
  if(cs.position !== 'fixed' || cs.display === 'none') return false;
  const r = el.getBoundingClientRect();
  return r.left <= 1 && r.top <= 1 && r.width >= innerWidth - 2 && r.height >= innerHeight - 2;
}

function openOnes(){
  const reg = OVERLAYS.filter(o => { try { return o.isOpen(); } catch(e){ return false; } })
    .map(o => ({ key: o.close, n: order.get(o.close) || 0, close: () => window[o.close]?.() }));
  const gen = [...generic].filter(([el]) => el.isConnected && getComputedStyle(el).display !== 'none')
    .map(([el, n]) => ({ key: el, n, close: () => el.remove() }));
  return [...reg, ...gen].sort((a, b) => a.n - b.n);
}

/* 지금 떠 있는 창이 하나라도 있나 — 위 목록 + 드로어(.dr.on, 목록에 없는 연사 드로어 포함) +
   body에 붙은 «화면을 다 덮는 고정 창»을 지금 DOM에서 훑는다(열린 순번을 몰라도 된다).
   컨택 단축키가 창 뒤의 카드에 기록하지 않게 쓴다(modules/contact-tab.js, 12-02) */
export function anyOverlayOpen(){
  return OVERLAYS.some(o => { try { return o.isOpen(); } catch(e){ return false; } })
    || !!document.querySelector('.dr.on')
    || [...document.body.children].some(isCoverPopup);
}

/* 오버레이가 열렸을 때 — 히스토리 항목을 하나만 유지한다(중첩돼도 하나면 충분,
   닫을 때마다 다시 밀어 넣기 때문). */
function arm(closeName){
  order.set(closeName, ++seq);
  if(!trapped){
    history.pushState({ overlay: true }, '');
    trapped = true;
  }
}

export function initOverlayNav(){
  // 열기 함수: 호출된 뒤 실제로 열렸으면 히스토리를 건다
  OVERLAYS.forEach(o => {
    if(!o.open) return;
    const orig = window[o.open];
    if(typeof orig !== 'function') return;
    window[o.open] = function(...args){
      const r = orig.apply(this, args);
      // 렌더가 끝난 뒤 판단 (모달은 DOM에 붙는 시점이 함수 끝)
      if(o.isOpen()) arm(o.close);
      return r;
    };
  });

  // 사이드바는 toggle이라 호출 후 상태를 보고 판단한다
  const ts = window.toggleSb;
  if(typeof ts === 'function'){
    window.toggleSb = function(...args){
      const r = ts.apply(this, args);
      if(document.querySelector('.sb.sb-open')) arm('closeSb');
      return r;
    };
  }

  // 목록에 없는 덮개 팝업이 body에 붙으면 뒤로가기를 건다
  new MutationObserver(muts => {
    muts.forEach(m => m.addedNodes.forEach(el => {
      if(generic.has(el) || !isCoverPopup(el)) return;
      generic.set(el, ++seq);
      if(!trapped){ history.pushState({ overlay: true }, ''); trapped = true; }
    }));
    muts.forEach(m => m.removedNodes.forEach(el => generic.delete(el)));
  }).observe(document.body, { childList: true });

  window.addEventListener('popstate', () => {
    const open = openOnes();
    if(!open.length){
      // 열린 오버레이가 없다 — 평범한 뒤로가기로 두고 트랩만 해제
      trapped = false;
      return;
    }
    const top = open[open.length - 1];
    try { top.close(); } catch(e){ console.warn('[overlay-nav] 닫기 실패:', top.key, e); }
    if(typeof top.key === 'string') order.delete(top.key); else generic.delete(top.key);

    // 아직 남은 오버레이가 있으면 다음 뒤로가기도 받도록 다시 건다
    if(openOnes().length){
      history.pushState({ overlay: true }, '');
      trapped = true;
    } else {
      trapped = false;
    }
  });
}
