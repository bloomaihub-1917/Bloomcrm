/* ══════════════════════════════════════════════════════════════
   shared/overflow-more.js — 한 줄에 다 들어가면 다 펼치고, 넘칠 때만 끝에서부터 «더보기»로 접는다
   (전시 PC 펼치기, 2026-12-06)

   전시 안 A는 보기 줄·상세 탭 줄의 덜 쓰는 항목을 늘 «더보기» 안에 넣었다. 그런데 PC(1440px)에서는
   자리가 남는데도 한 번 더 눌러야 했다. 그래서 고정 중단점(768px 같은) 대신 «지금 이 줄의 폭»을 재서 정한다:
     1) 접을 수 있는 항목을 모두 줄에 펼치고 «더보기»는 숨긴다.
     2) 한 줄에 안 들어가면 «더보기»를 보이고, 접을 수 있는 항목을 끝(덜 쓰는 것)에서부터 하나씩 숨긴다.
     3) 숨긴 항목만 «더보기» 판(메뉴·펼침 줄)에 보인다.
   창 크기·사이드바 접힘·상세 창 너비를 끌어 바꾸면(ResizeObserver) 다시 잰다. 순서는 그린 순서 그대로다.

   마크업 약속(화면이 그린다 — 이 파일은 숨기고 보이기만 한다):
     data-ovf-row          한 줄로 놓이는 칸(줄 바꿈 여부·오른쪽 끝을 잰다)
     data-ovf="키"         줄 위의 접을 수 있는 항목(그린 순서 = 남기는 순서)
     data-ovf-more         «더보기» 단추/details — 숨긴 항목이 있을 때만 보인다
     data-ovf-menu="키"    «더보기» 판 안의 같은 항목 — 그 키가 줄에서 숨었을 때만 보인다
     data-ovf-panel        «더보기» 판(펼침 줄) — 숨긴 항목이 하나도 없으면 같이 숨긴다
   box(폭을 재는 바깥 칸)는 내용과 상관없이 폭이 정해지는 칸을 준다 — 내용으로 폭이 바뀌는 칸을 재면
   숨김↔펼침이 서로를 부른다.
═══════════════════════════════════════════════════════════════ */

const OFF = 'ovf-off';
const fits = new WeakMap();   // box → { row, onFit, w }

/* 보이는 항목이 모두 한 줄에 있고 오른쪽 끝이 box 안쪽 끝을 넘지 않는가 */
function rowFits(row, box){
  const vis = [...row.children].filter(el => !el.classList.contains(OFF) && !el.hasAttribute('data-ovf-panel') && el.offsetParent !== null);
  if(!vis.length) return true;
  const top = vis[0].offsetTop;
  if(vis.some(el => Math.abs(el.offsetTop - top) > 2)) return false;
  const cs = getComputedStyle(box);
  const limit = box.getBoundingClientRect().right - parseFloat(cs.paddingRight || 0) - parseFloat(cs.borderRightWidth || 0);
  const right = Math.max(...vis.map(el => el.getBoundingClientRect().right));
  return right <= limit + 0.5;
}

function fit(box){
  const st = fits.get(box);
  if(!st || !st.row.isConnected) return;
  const { row, onFit } = st;
  const items = [...row.querySelectorAll('[data-ovf]')];
  const more = row.querySelector('[data-ovf-more]');
  items.forEach(el => el.classList.remove(OFF));
  more?.classList.add(OFF);
  const hidden = [];
  if(box.clientWidth > 0 && !rowFits(row, box)){
    more?.classList.remove(OFF);
    for(let i = items.length - 1; i >= 0 && !rowFits(row, box); i--){
      items[i].classList.add(OFF);
      hidden.unshift(items[i].getAttribute('data-ovf'));
    }
  }
  const hid = new Set(hidden);
  row.querySelectorAll('[data-ovf-menu]').forEach(el => el.classList.toggle(OFF, !hid.has(el.getAttribute('data-ovf-menu'))));
  row.querySelectorAll('[data-ovf-panel]').forEach(el => el.classList.toggle(OFF, !hid.size));
  if(!hid.size && more?.tagName === 'DETAILS') more.open = false;
  onFit?.(hid);
}

const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
  entries.forEach(({ target }) => {
    const st = fits.get(target);
    if(!st || !st.row.isConnected){ ro.unobserve(target); fits.delete(target); return; }
    const w = target.clientWidth;
    if(w === st.w) return;
    st.w = w;
    fit(target);
  });
}) : null;

/* 그린 직후 부른다. onFit(숨긴 키 Set)으로 «더보기» 단추 글자(지금 보는 항목이 접혔으면 그 이름) 등을 고친다 */
export function fitOverflow(row, { box = row, onFit } = {}){
  if(!row || !box) return;
  const old = fits.get(box);
  fits.set(box, { row, onFit, w: box.clientWidth });
  if(ro && !old) ro.observe(box);
  fit(box);
  // 웹 글꼴이 늦게 오면 글자 폭이 바뀐다 — 한 번 더 잰다
  document.fonts?.ready?.then(() => fit(box));
}
