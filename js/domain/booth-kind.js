/* 부스 타입이 «어떤 일»을 부르는지 정본 — 독립부스(도면을 받는다) / 간판 / 출력·시공 / 해당 없음.
   부스 타입은 행사마다 설정에서 이름을 짓는다(code_lists.booth_type). 전에는 KIC 이름('Self-Construction' 등)과
   글자가 똑같아야만 알아봐서, EVK의 «독립부스 (3*3)»·«조립부스 (3*3)»는 도면·기본 시공 단계가 통째로 꺼졌다(2026-12-16).
   화면마다 이름을 견주지 않고 여기 하나만 쓴다. */

export const SELF_BUILD_TYPE = 'Self-Construction';

/* 그대로 맞춰 보는 이름 — 한글로 종류가 드러나지 않는 타입 */
const EXACT = {
  self:   [SELF_BUILD_TYPE],
  fascia: ['Octanium (Standard)', 'Octanium (Black)'],
  print:  ['Block System A', 'Block System B', 'Block System C', 'Lighting Booth'],
};
/* 앞머리로 알아보는 이름 — 뒤에 크기(«(3*3)», «(2*3)»)가 붙어도 같은 종류다.
   조립부스는 상호 간판이 계약에 들어 있어 간판명을 받는다.
   EVK «친환경 특별관 6㎡»도 간판이 들어간다(오너 12-31) — 이 종류는 기본 시공(간판) 단계에만 쓰이고
   부스 수·청구·무료 품목·배치도 크기는 부스 타입 글자·품목으로 따로 정해져 여기 영향을 안 받는다. */
const PREFIX = [[/^독립\s*부스/, 'self'], [/^조립\s*부스/, 'fascia'], [/^친환경\s*특별관/, 'fascia']];

/* 'self' | 'fascia' | 'print' | '' (모르는 이름·미지정·부스 없음은 '') */
export function boothKindOf(type){
  const t = String(type || '').trim();
  if(!t) return '';
  return Object.keys(EXACT).find((k) => EXACT[k].includes(t))
    || PREFIX.find(([re]) => re.test(t))?.[1] || '';
}
export const isSelfBuild = (x) => boothKindOf(x?.booth_type) === 'self';
