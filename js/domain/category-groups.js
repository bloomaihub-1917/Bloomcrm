/* ══════════════════════════════════════════════════════════════
   domain/category-groups.js — 참가 분야 이름 묶기 (표시할 때만)

   참가신청서의 «참여분야»와 기업DB 섹터(orgs.sectors)는 같은 분야를 다르게 적는다
   («판촉/굿즈» ↔ «판촉(기념품,굿즈)»). 그대로 세면 요약에서 한 분야가 두 줄로 나뉜다(2026-12-11).
   여기 표 하나로 신청서 이름을 기업DB 섹터 이름에 맞춘다. 원본 값(신청서·기업DB)은 바꾸지 않는다 —
   부스 탭·요약 탭이 보여 주고 셀 때만 이 이름을 쓴다.

   - 띄어쓰기·대소문자만 다른 이름(«LED/LCD디스플레이»)은 표에 없어도 한 이름으로 본다(groupKey).
   - 새로 나뉘어 보이는 이름이 생기면 여기에 한 줄 더한다. 왼쪽 = 신청서에 적힌 이름, 오른쪽 = 기업DB 섹터 이름.
   - 초안: 운영 READ ONLY로 본 EVK 신청서 분야 13개·참가기업 기업DB 섹터 이름(2026-12-11)에서 만들었다.
═══════════════════════════════════════════════════════════════ */

export const CATEGORY_GROUPS = {
  '판촉/굿즈': '판촉(기념품,굿즈)',
  '이벤트 부스': '부스/무대/구조물',
  'LED/LCD디스플레이': 'LED/LCD 디스플레이',
};

/* 같은 이름인지 볼 때 쓰는 열쇠 — 띄어쓰기·대소문자 무시 */
export const groupKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

const BY_KEY = new Map(Object.entries(CATEGORY_GROUPS).map(([from, to]) => [groupKey(from), to]));

/* 보여 줄 이름 — 표에 있으면 묶인 이름, 없으면 그대로 */
export function groupCategory(name){
  const s = String(name || '').trim();
  return BY_KEY.get(groupKey(s)) || s;
}

/* 여러 이름을 묶고, 묶여서 같아진 것은 하나만 남긴다(순서 유지) */
export function groupCategories(list){
  const seen = new Set(), out = [];
  (list || []).forEach(n => {
    const g = groupCategory(n), k = groupKey(g);
    if(g && !seen.has(k)){ seen.add(k); out.push(g); }
  });
  return out;
}

/* ── 신청서 «기타» → 그 기업의 기업DB 분야 (오너 12-13) ──
   신청서에서 «기타»를 고른 곳은 기업DB 섹터로 센다(예: 법무법인 → «이벤트·MICE 기타», 케이터링 업체 → «케이터링»).
   보여 주고 셀 때만이다 — 신청서·기업DB 값은 그대로 둔다.
   - 기업DB 분야가 없으면(또는 기업DB도 그냥 «기타»면) «기타» 그대로.
   - 기업DB 분야가 여럿이면 묶기와 같은 규칙(적힌 순서대로, 앞이 이긴다)으로 하나 — 기업DB에 적힌 첫 분야(대표 분야)를 쓰되,
     그 기업이 신청서에서 따로 고른 분야와 같은 것은 건너뛴다(«기타»를 고른 뜻은 그 밖의 분야라서). 모두 같으면 첫 분야.
   appList = 신청서에 적힌 분야 이름[], orgList = 기업DB 섹터 이름[]
   → { list: 묶인 이름[](groupCategories), etc: «기타» 대신 쓴 기업DB 분야 이름(안 바꿨으면 '') } */
export const ETC_NAME = '기타';
const isEtc = (n) => groupKey(n) === groupKey(ETC_NAME);
export function resolveEtc(appList, orgList){
  const app = (appList || []).map(n => String(n || '').trim()).filter(Boolean);
  let etc = '';
  if(app.some(isEtc)){
    const others = new Set(app.filter(n => !isEtc(n)).map(n => groupKey(groupCategory(n))));
    const org = groupCategories(orgList).filter(n => !isEtc(n));   // 기업DB도 그냥 «기타»면 바꿀 것이 없다
    etc = org.find(n => !others.has(groupKey(n))) || org[0] || '';
  }
  return { list: groupCategories(etc ? app.map(n => isEtc(n) ? etc : n) : app), etc };
}
