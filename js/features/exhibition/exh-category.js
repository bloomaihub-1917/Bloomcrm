/* ══════════════════════════════════════════════════════════════
   features/exhibition/exh-category.js — 참가기업 카테고리(참여 분야) — 부스 탭 칸·요약 탭 표

   오너 «부스에서 이 기업이 어떤 카테고리인지 확인하고 싶은데, 요약에도 넣고»(2026-12-11).

   값이 있는 자리는 둘이다. exhibitors에는 카테고리 칸이 없다.
   1) 전시부스 참가신청서 — 등록 링크(역할 «전시참가기업»)로 받은 신청의 «참여분야»(홈페이지
      신청서) 또는 «업종구분»(엑셀 명단). 기업이 스스로 고른 값이라 이것을 먼저 쓴다.
      서버가 소속·분야만 골라 준다(GET /api/register/<행사>/exh-categories). 확정 때 이어진
      기업 id가 있으면 그것으로, 없으면 소속 이름으로 기업DB를 찾아 참가기업에 붙인다.
   2) 기업DB 섹터(orgs.sectors) — 신청서가 없거나(직접 넣은 참가사) 분야를 안 적었으면 이것으로
      대신하고 «기업DB»라고 붙인다. 표시가 없으면 기업이 고른 값과 우리가 붙인 값을 구분할 수 없다.

   시험 계정·서버 없는 테스트 로그인에서는 신청서를 받지 않는다(개인정보가 든 표다) — 기업DB만 보인다.
═══════════════════════════════════════════════════════════════ */

import { COMPANY_SECTORS, exhEvent, getOrgById } from '../../state.js';
import { parseSectors, sectorName } from '../../domain/sectors.js';
import { orgIdForName } from '../../domain/orgs.js';
import { normalizeCompanyKey } from '../../domain/org-names.js';
import { loadExhCategories } from '../../api/share-register.js';
import { escapeHtml } from '../../utils.js';
import { groupCategories, groupKey, resolveEtc } from '../../domain/category-groups.js';   // 신청서 이름 → 기업DB 섹터 이름, 신청서 «기타» → 기업DB 분야(표시할 때만)

/* 신청서는 «대행사, IT솔루션»처럼 쉼표로 여럿 — «판촉(기념품,굿즈)»처럼 괄호 안 쉼표는 나누지 않는다 */
const splitApp = (v) => String(v || '').split(/[,，](?![^(]*\))/).map(s => s.trim()).filter(Boolean);

/* 행사마다 한 번 받아 둔다. { byOrg: org id → 분야[], byName: 소속 키 → 분야[], error } */
const EMPTY = { byOrg: new Map(), byName: new Map(), error: '' };
const cache = new Map();     // evKey → 받은 결과(받는 중이면 null)
const loading = new Map();   // evKey → 받기가 끝나면 결과로 풀리는 Promise — exhCategoriesReady가 기다린다

function startLoad(evKey){
  if(!loading.has(evKey)){
    cache.set(evKey, null);   // 받는 중
    loading.set(evKey, loadExhCategories(evKey).then(r => {
      if(!r.ok){
        // 테스트 로그인(offline)은 원래 못 받는다. 그 밖의 실패는 요약 표·부스 현황 엑셀에 적어 둔다 — 기업DB만으로 채운 줄 모르고 믿지 않게
        cache.set(evKey, { ...EMPTY, error: r.offline ? '' : (r.error || '신청서 분야를 못 불러왔어요') });
        if(!r.offline){ console.warn('[exh-category]', r.error); rerender(evKey); }
        return cache.get(evKey);
      }
      const byOrg = new Map(), byName = new Map();
      /* 오래된 것부터 온다 — 같은 기업이 다시 내면 나중 신청서가 이긴다 */
      (r.categories || []).forEach(c => {
        const cats = splitApp(c.category);
        if(!cats.length) return;
        const oid = c.org_id || orgIdForName(c.org);
        if(oid) byOrg.set(oid, cats);
        const k = normalizeCompanyKey(c.org);
        if(k) byName.set(k, cats);
      });
      cache.set(evKey, { byOrg, byName, error: '' });
      rerender(evKey);
      return cache.get(evKey);
    }));
  }
  return loading.get(evKey);
}
/* 화면(부스 표·요약·기업리스트)은 기다리지 않는다 — 받는 동안은 기업DB로 그리고, 받으면 다시 그린다 */
function appCategories(evKey){
  if(!evKey) return EMPTY;
  startLoad(evKey);
  return cache.get(evKey) || EMPTY;
}
/* 신청서 분야 받기가 끝날 때까지 기다린다 — 아직 안 받았으면 받기 시작, 받는 중이면 그 받기를 같이 기다린다.
   풀린 값의 error가 차 있으면 받기 실패(기업DB 섹터만으로 채워짐). 테스트 로그인(offline)은 error 없음.
   부스 현황 엑셀(exh-export.js exportBoothStatus)이 내보내기 전에 부른다 — 받기 전에 눌러도 신청서 분야가 빠지지 않게(리뷰 12-16) */
export function exhCategoriesReady(evKey){
  return evKey ? startLoad(evKey) : Promise.resolve(EMPTY);
}
const rerender = (evKey) => { if(evKey === exhEvent && typeof window.renderExh === 'function') window.renderExh(); };

/* 이 참가기업의 카테고리 — { list: 분야 이름[], raw: 원래 적힌 이름[], src: 'app'(신청서) | 'org'(기업DB) | '', etc }
   부스 표·요약 카드·기업리스트(현황 공유)가 모두 이 함수 하나로 본다. */
export function exhCategory(x){
  const app = appCategories(x.event_id);
  const o = x.org_id ? getOrgById(x.org_id) : null;
  const fromApp = (x.org_id && app.byOrg.get(x.org_id))
    || [x.company_name, o && o.name_ko, o && o.name_en].map(normalizeCompanyKey).filter(Boolean).map(k => app.byName.get(k)).find(Boolean);
  const fromOrg = o && o.sectors ? parseSectors(o.sectors).map(sectorName).filter(Boolean) : [];
  /* list = 묶인 이름(부스 탭·요약에 보이는 것), raw = 원래 적힌 이름(칸에 마우스를 올리면 보인다).
     신청서에서 «기타»를 골랐으면 기업DB 분야로 센다 — etc = 대신 쓴 기업DB 분야(오너 12-13, domain/category-groups.js resolveEtc) */
  if(fromApp){ const r = resolveEtc(fromApp, fromOrg); return { list: r.list, raw: fromApp, src: 'app', etc: r.etc }; }
  return fromOrg.length ? { list: groupCategories(fromOrg), raw: fromOrg, src: 'org', etc: '' } : { list: [], raw: [], src: '', etc: '' };
}

/* 칸에 마우스를 올리면 보이는 설명 — 어디서 온 값인지, 바뀐 이름이면 원래 이름(신청서 «기타» 포함) */
export function exhCategoryTip(c){
  const raw = (c.raw || []).join(', ');
  return [c.src === 'org' ? '신청서에 참여 분야가 없어 기업DB 섹터로 대신 보여 줘요' : '참가신청서에 고른 참여 분야',
    raw && raw !== c.list.join(', ') ? `원래 이름: ${raw}` : '',
    c.etc ? '«기타»는 기업DB 분야로 셈' : ''].filter(Boolean).join(' · ');
}

/* 부스 표 칸·카드 줄에 넣는 글자 — 없으면 null(부른 쪽이 «—»를 그린다).
   옆 칸(층·타입·수량)과 같은 글자 모양으로, 기업DB에서 대신 가져온 값만 끝에 흐린 «기업DB»를 붙인다.
   묶여서 이름이 바뀐 것은 마우스를 올리면 원래 이름이 보인다. */
export function exhCategoryHtml(x){
  const c = exhCategory(x);
  if(!c.list.length) return null;
  return `<span title="${escapeHtml(exhCategoryTip(c))}">${c.list.map(escapeHtml).join(' · ')}${
    c.src === 'org' ? '<span style="color:var(--i5);margin-left:5px;white-space:nowrap">기업DB</span>' : ''}</span>`;
}

/* 요약 — 분야마다 기업 수·부스 수. 여러 분야를 고른 기업은 각 분야에 한 번씩 센다.
   이름은 domain/category-groups.js로 묶은 뒤 세고(«판촉/굿즈»=«판촉(기념품,굿즈)»), 띄어쓰기만 다른 이름도 한 줄로,
   기업DB 섹터에 같은 것이 있으면 그 이름을 쓴다. boothQty는 요약의 부스 수 계산 그대로 받는다. */
const catKey = groupKey;
export function categorySummary(all, boothQty){
  const rows = new Map();   // key → { name, co, booth, etc: 신청서 «기타»를 이 분야로 센 기업 수 }
  const src = { app: 0, org: 0, none: 0, noneBooth: 0 };
  all.forEach(x => {
    const c = exhCategory(x);
    if(!c.list.length){ src.none++; src.noneBooth += boothQty(x); return; }
    src[c.src]++;
    [...new Set(c.list.map(catKey))].forEach(k => {
      if(!rows.has(k)){
        const sec = COMPANY_SECTORS.find(s => catKey(s.name) === k);
        rows.set(k, { name: sec ? sec.name : c.list.find(n => catKey(n) === k), co: 0, booth: 0, etc: 0 });
      }
      const r = rows.get(k);
      r.co++; r.booth += boothQty(x);
      if(c.etc && catKey(c.etc) === k) r.etc++;
    });
  });
  return {
    rows: [...rows.values()].sort((a, b) => b.co - a.co || b.booth - a.booth || a.name.localeCompare(b.name, 'ko')),
    src, multi: all.filter(x => exhCategory(x).list.length > 1).length,
    error: appCategories(all[0] && all[0].event_id).error,
  };
}
