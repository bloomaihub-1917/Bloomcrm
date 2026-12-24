/* ══════════════════════════════════════════════════════════════
   domain/booth-no.js — 기업 부스 번호(exhibitors.booth_no) 읽기
   (modules/exh-tab.js에서 옮겼다 — 배치도·부스 현황·내보내기가 같은 규칙으로 읽고,
    화면 없이 node로 시험할 수 있게. 다른 파일은 그대로 exh-tab.js에서 import해도 된다)

   번호에 하이픈이 두 가지 뜻으로 쓰인다.
     10-11, 44-46  연속된 부스를 여러 개 쓴다 (2개, 3개)
     39-1, 39-2    부스 하나를 두 기업이 나눠 쓴다
   뒤 숫자가 앞보다 크면 범위, 작으면 분할 번호다. 실제 데이터가 그렇게 되어
   있고 달리 구분할 방법이 없다.
   떨어진 부스는 쉼표로 적는다 — «359, 361»(2칸), «359, 415-416»(3칸).

   전에는 숫자만 뽑아 이어 붙여서 "10-11"을 1011로 읽었다. 그래서 1 다음에
   10-11이 오고 2가 그 뒤에 오는 식으로 순서가 뒤죽박죽이었다.
═══════════════════════════════════════════════════════════════ */

/* 부스 번호를 읽는다. 부스 수(count)·정렬(first·sub)·수량 불일치·내보내기 «칸 수»가 이 값을 쓴다.
   쉼표로 떨어진 번호는 조각마다 세어 더한다(오너 12-24) — «359, 361»=2칸, «359, 415-416»=3칸.
   정렬은 첫 조각(처음 적힌 번호) 기준 — «359, 415-416»은 359, «415-416, 359»는 415 자리에 선다.
   쉼표 목록은 kind 'multi', last는 첫 조각의 끝 번호(배치도 «붙은 칸 늘리기»는 single·range만 한다) */
export function parseBooth(no){
  const parts = boothParts(no);
  if(parts.length < 2) return parseOne(no);
  const head = parseOne(parts[0]);
  /* 조각끼리 겹친 칸은 한 번만 센다(리뷰 12-24) — «359, 359»=1칸, «359, 359-360»=2칸 */
  return { first: head.first, last: head.last, sub: head.sub,
    count: new Set(parts.flatMap(cellKeys)).size, kind: 'multi' };
}

/* 조각 하나가 차지하는 칸 열쇠 — 범위는 번호마다, 분할은 «39-1» 그대로(39와 다른 칸), 숫자만은 앞 0 없이, 글자 섞인 번호는 글자 그대로 */
function cellKeys(part){
  const t = String(part || '').trim(), p = parseOne(t);
  if(p.kind === 'none') return [];
  if(p.kind === 'range') return Array.from({ length: p.count }, (_, k) => String(p.first + k));
  if(p.kind === 'split') return [`${p.first}-${p.sub}`];
  return [/^\d+$/.test(t) ? String(+t) : t];
}

/* 쉼표 번호 안에서 두 번 이상 적힌 칸 — «359, 359-360» → ['359']. 직접 입력 때 알린다 */
export function boothOverlap(no){
  const seen = new Set(), dup = new Set();
  for(const k of boothParts(no).flatMap(cellKeys)){ if(seen.has(k)) dup.add(k); seen.add(k); }
  return [...dup];
}

/* 고르기를 시작할 때 이 번호의 초안 칸(도면 칸 번호 nos 가운데) — 조각과 똑같은 칸이 도면에 있으면 그 칸만 쓴다.
   그래서 도면에 39와 39-1이 같이 있으면 «39-1» 기업 초안은 39-1 한 칸뿐이다(리뷰 12-24 — 전에는 39가 섞였다).
   똑같은 칸이 없을 때만 범위 안 번호(415-416 → 415·416)·분할의 앞 번호(39-1 → 39)로 찾는다 */
export function boothDraftCells(no, nos){
  const has = (c) => (nos.has ? nos.has(c) : nos.includes(c));
  const whole = String(no || '').trim();
  if(!whole) return [];
  if(has(whole)) return [whole];
  const out = [];
  for(const part of boothParts(whole)){
    if(has(part)){ out.push(part); continue; }
    const p = parseOne(part);
    if(p.kind === 'range') for(let i = p.first; i <= p.last; i++){ if(has(String(i))) out.push(String(i)); }
    else if(p.kind === 'split' && has(String(p.first))) out.push(String(p.first));
  }
  return [...new Set(out)];
}

/* 도면 칸 번호를 old → nv로 바꿀 때 이 기업 번호가 어떻게 되나(리뷰 12-24)
   - { next } : 통째 같은 번호거나 쉼표 조각 하나가 그 칸과 똑같으면 그 조각만 바꾼 새 번호(«359, 361»의 361 → «359, 362»)
   - { stuck } : 범위(415-416) 안이거나 분할(39-1)의 앞 번호라 글자로 따라 바꿀 수 없다 — 바꾸면 도면과 어긋난다
   - null : 이 칸을 쓰지 않는다 */
export function renumberBooth(no, old, nv){
  const whole = String(no || '').trim(), o = String(old || '').trim(), n = String(nv || '').trim();
  if(!whole || !o || !boothHasCell(whole, o)) return null;
  if(whole === o) return { next: n };
  const parts = boothParts(whole);
  if(parts.length > 1 && parts.includes(o)) return { next: parts.map(q => (q === o ? n : q)).join(', ') };
  return { stuck: true };
}

/* 쉼표 없는 조각 하나 */
function parseOne(no){
  const t = String(no || '').trim();
  const m = t.match(/^(\d+)\s*[-~]\s*(\d+)$/);
  if(m){
    const a = +m[1], b = +m[2];
    return b > a
      ? { first: a, last: b, sub: 0, count: b - a + 1, kind: 'range' }
      : { first: a, last: a, sub: b, count: 1, kind: 'split' };
  }
  const n = parseInt(t.replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n)
    ? { first: n, last: n, sub: 0, count: 1, kind: 'single' }
    : { first: Infinity, last: Infinity, sub: 0, count: 0, kind: 'none' };
}

/* 떨어진 부스 조각들 — «359, 415-416» → ['359', '415-416']. 쉼표가 없으면 통째 한 조각.
   쉼표 없이 숫자만 띄어 쓴 «359 361»도 나눈다(«A 12»처럼 글자가 섞이면 나누지 않는다) */
export function boothParts(no){
  const t = String(no || '').trim();
  if(!t) return [];
  return t.split(/\s*[,，]\s*/).filter(Boolean)
    .flatMap(s => /^\d+(\s+\d+)+$/.test(s) ? s.split(/\s+/) : [s]);
}

/* 이 부스 번호가 덮는 배치도 칸 번호들(글자) — 통째 번호 + 조각마다 그 조각·범위 안 번호·분할 번호의 앞 번호 */
export function boothCellNos(no){
  const whole = String(no || '').trim();
  if(!whole) return [];
  const out = new Set([whole]);
  for(const part of boothParts(whole)){
    out.add(part);
    const p = parseOne(part);
    if(p.kind === 'range') for(let i = p.first; i <= p.last; i++) out.add(String(i));
    else if(p.kind === 'split') out.add(String(p.first));
  }
  return [...out];
}

/* 부스 번호(no)가 배치도 칸(cell)을 쓰는가 — 같은 번호(공동 부스), 범위(10-11) 안, 분할(39-1)의 앞 번호, 쉼표 조각 중 하나 */
export function boothHasCell(no, cell){
  const t = String(cell || '').trim();
  const whole = String(no || '').trim();
  if(!t || !whole) return false;
  if(whole === t) return true;
  const n = /^\d+$/.test(t) ? +t : null;
  return boothParts(whole).some(part => {
    if(part === t) return true;
    if(n === null) return false;
    const p = parseOne(part);
    return p.kind === 'range' ? (n >= p.first && n <= p.last) : (p.kind === 'split' && p.first === n);
  });
}

/* 배치도에서 고른 칸 번호들 → 기업 부스 번호(booth_no) 글자 하나(오너 12-24 «칸을 차례로 눌러 배정»).
   숫자 칸은 번호순으로 놓고 이어진 번호끼리 «시작-끝»으로 묶는다. 떨어진 것은 «, »로 잇는다 — «359, 361», «359, 415-416».
   도면에 번호가 비어 있으면(417·418·421·422) «417-418, 421-422»가 되어 칸 수(4)가 그대로 세어진다.
   숫자가 아닌 칸(A12·39-1·앞자리 0)은 묶지 않고 뒤에 그대로 둔다. 같은 번호는 한 번만 */
export function composeBoothNo(cells){
  const uniq = [...new Set((cells || []).map(c => String(c ?? '').trim()).filter(Boolean))];
  const isNum = (c) => /^(0|[1-9]\d*)$/.test(c);
  const nums = uniq.filter(isNum).map(Number).sort((a, b) => a - b);
  const other = uniq.filter(c => !isNum(c)).sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const runs = [];
  for(const n of nums){ const r = runs[runs.length - 1]; if(r && n === r[1] + 1) r[1] = n; else runs.push([n, n]); }
  return [...runs.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)), ...other].join(', ');
}
