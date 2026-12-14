/* ══════════════════════════════════════════════════════════════
   domain/status-xlsx-cols.js — 컨택 현황표 엑셀(contact-grid.js «현황표» 시트)의 «카테고리»·«직함» 칸 (12-15 CRM 리드)
   - 카테고리 = 기업DB 업종(orgs.sectors → co-db.js가 나눈 co.sectors). 여러 개면 « | »로 잇는다.
     표시 이름은 sectors 표 정본(canon = domain/rounds.js canonicalSector)으로 맞추고, 표에 없으면 적힌 그대로.
   - 직함 = 담당자 직함(titleKo, 없으면 titleEn) — 같은 엑셀 «기업리스트» 시트 «직함» 칸과 같은 규칙.
   import 없음 — node --test로 바로 시험한다.
══════════════════════════════════════════════════════════════ */
export function categoryText(sectors, canon = () => null){
  const seen = new Set(), out = [];
  (Array.isArray(sectors) ? sectors : []).forEach(s => {
    const raw = String(s || '').trim();
    if(!raw || raw === '미분류') return;
    const name = canon(raw) || raw;
    if(seen.has(name)) return;
    seen.add(name); out.push(name);
  });
  return out.join(' | ');
}
export const personTitle = (p) => p ? String(p.titleKo || p.titleEn || '').trim() : '';

/* 현황표 시트 기본 칸 — 새 칸은 «기업명» 바로 뒤 «카테고리», «담당자(1) 성명» 바로 뒤 «직함». 나머지 칸·순서는 그대로 */
export const STATUS_BASE_COLS = [
  ['No', 5], ['명단', 14], ['국가', 9], ['기업명', 24], ['카테고리', 18],
  ['담당자(1) 성명', 10], ['직함', 12], ['부서·직위', 14], ['전화', 14], ['휴대폰', 14], ['이메일', 22],
  ['담당자(2) 성명', 10], ['전화', 14], ['이메일', 22],
  ['대표 전화', 14], ['대표 메일', 22],   // 기업DB 대표 칸(12-09) — 담당자가 없거나 메일이 없어도 연락처가 남게
];
/* 한 기업 줄의 기본 칸 값 — STATUS_BASE_COLS와 같은 순서. co = 기업DB 기업, p1·p2 = 담당자, rep = { phone, email } */
export function statusBaseValues({ no, sources, co, name, p1, p2, rep, canon }){
  return [
    no, sources, co?.country || '', name, categoryText(co?.sectors, canon),
    p1 ? (p1.nameKo || p1.nameEn || '') : '', personTitle(p1), p1 ? [p1.deptKo, p1.titleKo].filter(Boolean).join(' ') : '',
    p1?.phone1 || '', p1?.phone2 || '', p1?.email1 || '',
    p2 ? (p2.nameKo || p2.nameEn || '') : '', p2 ? (p2.phone2 || p2.phone1 || '') : '', p2?.email1 || '',
    rep?.phone || '', rep?.email || '',
  ];
}
