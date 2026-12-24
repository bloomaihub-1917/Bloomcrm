/* ══════════════════════════════════════════════════════════════
   domain/country.js — 국내 / 해외 판정 (정본은 이 파일 한 곳)

   오너 결정(12-24): 국가 칸(orgs.country · contacts.country)이 정본이다.
   본사(hq)·전화·메일로 국내/해외를 가르지 않는다 — 전화는 «국가를 ○○로 둘까요?» 제안만 한다.

   전에는 다섯 곳이 따로 판정했다(기업 목록 필터, 컨택 현황표 국내·해외 시트, 컨택 카드
   «통화 가능 시간», 마스터DB 국내·해외 칩, 연사 국내·해외 서류). 한 곳은 «-»를 나라 이름으로
   읽어 본사 칸이 «-»인 기업 465곳을 해외로 셌고, 한 곳은 «kor»를 몰라 해외로 셌다.

   «-»는 비어 있는 것이다 — 불러올 때 빈 국가를 countryName이 «-»로 바꿔 둔다(화면에 찍으려고).

   DOM·state를 읽지 않는다(node --test로 돈다). constants.js와 country-signal.js만 읽는다 —
   state.js도 이 파일을 쓰므로 state·utils를 import하면 고리가 생긴다.
══════════════════════════════════════════════════════════════ */
import { COUNTRIES } from '../constants.js';
import { dialCountry } from '../country-signal.js';

export const HOME_COUNTRY = '대한민국';

/* countryName(utils.js)과 같은 정규화 — 공백·점·괄호를 지우고 소문자로 */
const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/[.\s()]/g, '');
const KR = COUNTRIES.find(c => c.code === 'KR');
const HOME_KEYS = new Set([KR.code, KR.nameKo, ...KR.aliases, 'kor'].map(norm));

/* 비어 있음 — 빈 값·공백·«-» */
export const isBlankCountry = (v) => { const s = String(v ?? '').trim(); return !s || s === '-'; };
/* 한국인가 — «대한민국»·«한국»·«Korea»·«KR»·«KOR» 등 */
export const isHomeCountry = (v) => !isBlankCountry(v) && HOME_KEYS.has(norm(v));

/* 'home' | 'abroad' | 'unknown' — 국가 칸 값 하나로만 가른다 */
export function countryRegion(v){
  if(isBlankCountry(v)) return 'unknown';
  return isHomeCountry(v) ? 'home' : 'abroad';
}
export const isAbroadCountry = (v) => countryRegion(v) === 'abroad';

/* 기업 — orgs.country(CO_DB의 c.country)만 본다. 본사(hq)는 보지 않는다 */
export const orgRegion = (org) => countryRegion(org?.country);

/* 국가 칸이 빈 기업에 «국가를 ○○로 둘까요?» 제안 — 전화 국가번호(+86 등)가 해외일 때만.
   phones: 기업 대표 전화 + 담당자 전화들. 가장 많이 나온 해외 나라 하나를 돌려준다.
   국가가 이미 적혀 있거나, 해외 번호가 없으면 null. 값을 바꾸지 않는다(제안만). */
export function phoneCountrySuggestion(country, phones){
  if(!isBlankCountry(country)) return null;
  const n = new Map();
  (phones || []).forEach(p => {
    String(p || '').split(/[/,·]/).forEach(part => {
      const k = dialCountry(part);
      if(k && k !== HOME_COUNTRY) n.set(k, (n.get(k) || 0) + 1);
    });
  });
  if(!n.size) return null;
  const [top, count] = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
  return { country: top, count, others: [...n.keys()].filter(k => k !== top) };
}

/* 제안 문구 — «국가를 중국으로 둘까요?» / «국가를 싱가포르로 둘까요?» (받침 ㄹ·받침 없음은 «로») */
export function suggestionText(sug){
  if(!sug) return '';
  const w = sug.country;
  const code = String(w).trim().slice(-1).charCodeAt(0);
  const bat = (code >= 0xAC00 && code <= 0xD7A3) ? (code - 0xAC00) % 28 : 0;
  return `국가를 ${w}${!bat || bat === 8 ? '로' : '으로'} 둘까요?`;
}
