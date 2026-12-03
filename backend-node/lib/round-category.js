/* 컨택 차수의 «분류» — 차수가 기업DB 어느 섹터를 맡는지.
   - sector 칸(contact_rounds.sector)이 있으면 그 값
   - 없으면 이름이 «[바이어] - X»일 때 X를 섹터 목록(sectors 표)에서 찾는다
   - 목록형 차수(코엑스·킨텍스 등록업체·전시 주최자·자문위원 …)는 분류가 없다(null)
   섹터 이름은 가운데 점·띄어쓰기·대소문자를 무시하고 견준다 — 차수는 «협단체», 섹터 정본은 «협∙단체».
   화면 쪽 짝: js/domain/rounds.js roundCategory·replaceSector — 한쪽을 바꾸면 다른 쪽도 바꾼다. */

const BUYER_RE = /^\s*\[바이어\]\s*-\s*(.+?)\s*$/;
const sectorKey = (s) => String(s || '').replace(/[\s∙·•ㆍ・]/g, '').toLowerCase();
const splitSectors = (v) => String(v || '').split('|').map((x) => x.trim()).filter(Boolean);

/* names — 섹터 정본 이름 목록. 찾으면 정본 표기로 돌려준다 */
function canonicalSector(name, names) {
  const k = sectorKey(name);
  if (!k) return null;
  return (names || []).find((n) => sectorKey(n) === k) || null;
}
const isBuyerRound = (r) => BUYER_RE.test(String((r && r.name) || ''));
function roundCategory(r, names) {
  if (!r) return null;
  const sec = String(r.sector || '').trim();
  if (sec) return canonicalSector(sec, names) || sec;
  const m = BUYER_RE.exec(String(r.name || ''));
  return m ? canonicalSector(m[1], names) : null;
}

/* 기업 섹터에서 «지금 차수 분류(from)»만 새 분류(to)로 갈아끼운다. 다른 섹터(바이오·건축·다른 이벤트·MICE 분류)는 그대로.
   from이 기업 섹터에 없으면(차수와 기업DB가 어긋났던 곳) to만 덧붙인다. 같은 값이 두 번 들어가지 않게 한다. */
function replaceSector(list, from, to) {
  const out = list.slice();
  const fk = sectorKey(from), tk = sectorKey(to);
  if (!tk) return out;
  const at = fk ? out.findIndex((s) => sectorKey(s) === fk) : -1;
  if (at >= 0 && fk !== tk) out[at] = to;
  else if (!out.some((s) => sectorKey(s) === tk)) out.push(to);
  const seen = new Set();
  return out.filter((s) => { const k = sectorKey(s); if (seen.has(k)) return false; seen.add(k); return true; });
}

module.exports = { BUYER_RE, sectorKey, splitSectors, canonicalSector, isBuyerRound, roundCategory, replaceSector };
