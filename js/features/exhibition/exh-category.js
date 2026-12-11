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

/* 신청서는 «대행사, IT솔루션»처럼 쉼표로 여럿 — «판촉(기념품,굿즈)»처럼 괄호 안 쉼표는 나누지 않는다 */
const splitApp = (v) => String(v || '').split(/[,，](?![^(]*\))/).map(s => s.trim()).filter(Boolean);

/* 행사마다 한 번 받아 둔다. { byOrg: org id → 분야[], byName: 소속 키 → 분야[], error } */
const EMPTY = { byOrg: new Map(), byName: new Map(), error: '' };
const cache = new Map();

function appCategories(evKey){
  if(!evKey) return EMPTY;
  if(!cache.has(evKey)){
    cache.set(evKey, null);   // 받는 중
    loadExhCategories(evKey).then(r => {
      if(!r.ok){
        // 테스트 로그인(offline)은 원래 못 받는다. 그 밖의 실패는 요약 표에 적어 둔다 — 기업DB만으로 채운 줄 모르고 믿지 않게
        cache.set(evKey, { ...EMPTY, error: r.offline ? '' : (r.error || '신청서 분야를 못 불러왔어요') });
        if(!r.offline){ console.warn('[exh-category]', r.error); rerender(evKey); }
        return;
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
    });
  }
  return cache.get(evKey) || EMPTY;
}
const rerender = (evKey) => { if(evKey === exhEvent && typeof window.renderExh === 'function') window.renderExh(); };

/* 이 참가기업의 카테고리 — { list: 분야 이름[], src: 'app'(신청서) | 'org'(기업DB) | '' } */
export function exhCategory(x){
  const app = appCategories(x.event_id);
  const o = x.org_id ? getOrgById(x.org_id) : null;
  const fromApp = (x.org_id && app.byOrg.get(x.org_id))
    || [x.company_name, o && o.name_ko, o && o.name_en].map(normalizeCompanyKey).filter(Boolean).map(k => app.byName.get(k)).find(Boolean);
  if(fromApp) return { list: fromApp, src: 'app' };
  const fromOrg = o && o.sectors ? parseSectors(o.sectors).map(sectorName).filter(Boolean) : [];
  return fromOrg.length ? { list: fromOrg, src: 'org' } : { list: [], src: '' };
}

const ORG_TAG = '<span title="신청서에 참여 분야가 없어 기업DB의 섹터로 대신 보여 줘요" style="font-size:var(--fs-9);color:var(--i5);border:1px solid var(--i7);border-radius:var(--rd-4);padding:0 4px;margin-left:4px;white-space:nowrap">기업DB</span>';

/* 부스 표 칸·카드 줄에 넣는 글자 — 없으면 null(부른 쪽이 «—»를 그린다) */
export function exhCategoryHtml(x){
  const c = exhCategory(x);
  if(!c.list.length) return null;
  return `${c.list.map(escapeHtml).join(' · ')}${c.src === 'org' ? ORG_TAG : ''}`;
}

/* 요약 표 — 분야마다 기업 수·부스 수. 여러 분야를 고른 기업은 각 분야에 한 번씩 센다.
   «LED/LCD디스플레이»(신청서)와 «LED/LCD 디스플레이»(기업DB)처럼 띄어쓰기만 다른 이름은 한 줄로,
   이름은 기업DB 섹터에 같은 것이 있으면 그 이름을 쓴다. boothQty는 요약의 부스 수 계산 그대로 받는다. */
const catKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
export function categorySummary(all, boothQty){
  const rows = new Map();   // key → { name, co, booth }
  const src = { app: 0, org: 0, none: 0, noneBooth: 0 };
  all.forEach(x => {
    const c = exhCategory(x);
    if(!c.list.length){ src.none++; src.noneBooth += boothQty(x); return; }
    src[c.src]++;
    [...new Set(c.list.map(catKey))].forEach(k => {
      if(!rows.has(k)){
        const sec = COMPANY_SECTORS.find(s => catKey(s.name) === k);
        rows.set(k, { name: sec ? sec.name : c.list.find(n => catKey(n) === k), co: 0, booth: 0 });
      }
      const r = rows.get(k);
      r.co++; r.booth += boothQty(x);
    });
  });
  return {
    rows: [...rows.values()].sort((a, b) => b.co - a.co || b.booth - a.booth || a.name.localeCompare(b.name, 'ko')),
    src, multi: all.filter(x => exhCategory(x).list.length > 1).length,
    error: appCategories(all[0] && all[0].event_id).error,
  };
}
