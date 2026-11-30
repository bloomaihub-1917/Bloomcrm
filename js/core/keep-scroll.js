/* ══════════════════════════════════════════════════════════════
   core/keep-scroll.js — 체크박스를 눌러도 스크롤 자리를 지킨다

   여러 화면이 체크박스를 누르면 목록을 innerHTML로 통째로 다시 그려
   스크롤이 맨 위로 튀었다. 화면마다 고치는 대신 여기서 한 번에:
   체크박스(또는 그걸 품은 label)를 누르는 순간 스크롤된 칸들의 자리를
   적어 두고, 잠깐(저장 응답 뒤 다시 그리기까지) 그 자리로 되돌린다.
   사람이 직접 휠·터치·키로 움직이면 바로 멈춘다.
═══════════════════════════════════════════════════════════════ */

const HOLD_MS = 1500;
let run = 0;

/* 다시 그려져도 같은 칸을 찾도록 «가장 가까운 id 조상 + 자식 순번» 경로로 적는다 */
function pathOf(el){
  if(el === document.scrollingElement) return { doc: true };
  const idx = [];
  let cur = el;
  while(cur && cur !== document.body && !cur.id){
    const p = cur.parentElement; if(!p) break;
    idx.unshift(Array.prototype.indexOf.call(p.children, cur));
    cur = p;
  }
  return { root: cur && cur.id ? cur.id : null, idx };
}
function resolve(path){
  if(path.doc) return document.scrollingElement;
  let el = path.root ? document.getElementById(path.root) : document.body;
  for(const i of path.idx){ el = el && el.children[i]; }
  return el || null;
}

function isCheckClick(t){
  if(!(t instanceof Element)) return false;
  if(t.matches('input[type="checkbox"]')) return true;
  const lb = t.closest('label');
  return !!(lb && (lb.querySelector('input[type="checkbox"]') ||
    (lb.htmlFor && document.getElementById(lb.htmlFor)?.type === 'checkbox')));
}

function snapshot(){
  const saved = [];
  const se = document.scrollingElement;
  if(se && se.scrollTop > 0) saved.push({ path: { doc: true }, top: se.scrollTop, left: se.scrollLeft });
  for(const el of document.body.querySelectorAll('*')){
    if(el.scrollTop > 0 || el.scrollLeft > 0) saved.push({ path: pathOf(el), top: el.scrollTop, left: el.scrollLeft });
  }
  return saved;
}

function hold(saved){
  if(!saved.length) return;
  const my = ++run;
  const end = performance.now() + HOLD_MS;
  const stop = () => { if(run === my) run++; };
  const opts = { capture: true, passive: true, once: true };
  ['wheel', 'touchmove', 'keydown'].forEach(ev => window.addEventListener(ev, stop, opts));
  const tick = () => {
    if(run !== my) return;
    for(const s of saved){
      const el = resolve(s.path);
      if(!el) continue;
      if(Math.abs(el.scrollTop - s.top) > 1) el.scrollTop = s.top;
      if(Math.abs(el.scrollLeft - s.left) > 1) el.scrollLeft = s.left;
    }
    if(performance.now() < end) setTimeout(tick, 16); else stop();
  };
  setTimeout(tick, 0);
}

document.addEventListener('click', (e) => {
  if(isCheckClick(e.target)) hold(snapshot());
}, true);   // 스페이스로 체크해도 click이 나므로 함께 잡힌다
