/* ══════════════════════════════════════════════════════════════
   ai-mask.js — AI에 보내기 전에 글에서 개인정보를 가림표로 바꾼다(화면에서 먼저, 서버가 한 번 더)

   철칙: 메일 본문·개인정보를 Claude API에 보내지 않는다. 컨택 «AI에게 묻기»는 오너 답(12-13)대로
   «가려서, 보내기 전에 미리보기로 사람이 확인한 뒤» 보낸다.
   가리는 것(이 순서로):
     메일 주소                         → [메일n]
     전화(구분자 없는 번호·+82 포함)     → [번호n]   날짜(2026-12-16·12/16)·수량(2부스·2kW)·금액(3,000만)은 남긴다
     기업DB의 이 기업 담당자 이름        → [담당자n]  국·영문 이름, 한글 세 글자 이름은 성 뺀 이름만 나와도
     이 기업 이름(국·영문·옛 이름)       → [이 회사]  (주)·주식회사·띄어쓰기는 무시
     직함 붙은 이름(«홍길동 대리», «김 팀장님», «Mr. Kim») → [새 이름n]
     이름 + «님»(«김철수님», «박민수 님과») → [새 이름n]   직함(«대표님께»)·이름 아닌 말(«고객님»·«담당자님»)은 남긴다
   못 가리는 것: 직함도 없고 기업DB에도 없는 이름(«지훈 씨가 한대» 중 «씨»는 잡지만 «지훈이가 한대»는 못 잡음),
   다른 회사 이름, 영업 정보(예산·결재). 그래서 미리보기로 사람이 본다.
   가림표 → 원래 값 대응표(map)는 화면 메모리에만 둔다 — 서버·로그·저장소에 보내지 않는다.
══════════════════════════════════════════════════════════════ */

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* 직함 — 이름 뒤에 붙으면 그 앞 말을 이름으로 본다. «담당자»는 «실무 담당자»처럼 이름이 아닌 말 뒤에 자주 와서 뺀다 */
const TITLES = ['대표이사', '대표', '사장', '부사장', '회장', '이사', '상무', '전무', '본부장', '센터장', '실장', '부장', '차장', '과장', '대리', '팀장',
  '주임', '사원', '매니저', '책임', '선임', '수석', '연구원', '소장', '원장', '국장', '위원', '교수', '박사', '선생', '프로', '씨'];
const TITLE_RE = `(?:${TITLES.slice().sort((a, b) => b.length - a.length).join('|')})(?:님)?`;
/* 직함 앞에 와도 이름이 아닌 말 */
const NOT_NAME = new Set(['우리', '저희', '그쪽', '이쪽', '그분', '이분', '다음', '이번', '지난', '실무', '영업', '마케팅', '홍보', '기획', '총무', '구매', '해외',
  '국내', '담당', '현장', '회사', '업체', '기업', '대표', '새로', '신임', '전임', '후임', '기존', '본인', '해당', '각', '모든', '그', '이', '저', '또', '및',
  '부서', '팀', '전시', '행사', '사업', '개발', '연구', '디자인', '생산', '품질', '경영', '전략', '관리', '인사', '재무', '회계', '법무', '마케팅팀', '영업팀']);
/* 이름 + «님»(«김철수님», «박민수 님») — 앞말이 직함(대표님·팀장님)이거나 사람 이름이 아닌 말(고객님·담당자님)이면 뺀다 */
const TITLE_END = new RegExp(`(?:${TITLES.filter(t => t !== '씨').join('|')})$`);
const NIM_NOT = new Set(['고객', '회원', '선배', '후배', '어머', '아버', '부모', '사모', '아드', '기사', '작가', '담당자', '관계자', '참가자', '신청자',
  '바이어', '셀러', '주무관', '연사', '강사', '위원장', '의원', '총장', '학장', '감독', '코치', '고객사', '귀사', '여러분', '하느', '임금', '스승',
  '언니', '누나', '오빠', '동생', '사부', '도련', '서방', '부처', '주인', '팀원', '직원', '실무자', '책임자', '대표자', '관리자', '운영자', '사용자']);
export function isNimName(name, sp = ''){
  if(NOT_NAME.has(name) || NIM_NOT.has(name) || TITLE_END.test(name)) return false;
  if(/(팀|부|실|처|본부|센터|사업|그룹|파트)$/.test(name)) return false;
  if(sp && /(는|을|를|의|에|께|면|데|며|으나|하고|해서|인데|니까)$/.test(name)) return false;
  return true;
}
const SURNAMES = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진나지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편용예봉경사부';

/* 전화 — 숫자·구분자(공백 - . ( ) +) 묶음에서 숫자가 9~13개면 번호로 본다. 8개는 «1588-1234»·«1234 5678»처럼 4-4로 끊긴 것만,
   7개는 «123-4567»처럼 3-4만. 날짜 모양(2026-12-16, 2026.12.16)은 번호가 아니다 */
const PHONE_RUN = /\+?\(?\d[\d\s().-]{5,}\d/g;
function isPhone(run){
  const t = run.trim();
  if(/^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(t)) return false;            // 날짜
  if(/^\d{1,2}[-./]\d{1,2}[-./]\d{2,4}$/.test(t)) return false;          // 12.16.2026
  const n = t.replace(/\D/g, '').length;
  if(n >= 9 && n <= 13) return true;
  if(n === 8) return /^\d{4}[\s.-]\d{4}$/.test(t);
  if(n === 7) return /^\d{3}[\s.-]\d{4}$/.test(t);
  return false;
}

/* 한 사람의 가릴 이름들 — 국·영문 이름, 한글 세 글자면 성 뺀 이름, 영문은 이름·성 각각(3글자 넘는 것) */
function nameForms(p){
  const out = new Set();
  [p.nameKo, p.nameEn].map(x => String(x || '').trim()).filter(Boolean).forEach(n => {
    out.add(n);
    if(/^[가-힣]{3}$/.test(n)) out.add(n.slice(1));
    if(/^[가-힣]{4}$/.test(n)) out.add(n.slice(2));
    if(/[A-Za-z]/.test(n)) n.split(/[\s,.]+/).filter(w => w.length >= 3).forEach(w => out.add(w));
  });
  return [...out].filter(x => x.length >= 2).sort((a, b) => b.length - a.length);
}
/* 회사 이름 → 법인격·띄어쓰기를 뺀 알맹이. 정규식은 글자 사이 띄어쓰기를 허용한다 */
const coreOf = (n) => String(n || '').replace(/\(주\)|\(사\)|\(재\)|\(유\)|주식회사|유한회사|㈜|㈔|\bco\.?,?\s*ltd\.?|\binc\.?|\bcorp\.?/gi, '').replace(/\s+/g, '').trim();
const looseRe = (core) => core.split('').map(esc).join('\\s*');

/* text → { masked, map:[{tag, value}], hits:{메일,번호,담당자,회사,새 이름} }
   ctx: { people:[{nameKo,nameEn}], orgNames:[국문·영문·옛 이름…] } */
export function maskForAi(text, ctx = {}){
  let s = String(text || '');
  const map = [];
  const byVal = new Map();
  const n = { 메일: 0, 번호: 0, 담당자: 0, '새 이름': 0 };
  const hits = { 메일: 0, 번호: 0, 담당자: 0, 회사: 0, '새 이름': 0 };
  const tagFor = (kind, keyVal, fixed, value = keyVal) => {
    const key = `${kind}|${keyVal}`;
    if(byVal.has(key)) return byVal.get(key);
    const tag = fixed || `[${kind}${++n[kind]}]`;
    byVal.set(key, tag);
    if(!map.some(x => x.tag === tag)) map.push({ tag, value });
    return tag;
  };
  // 가림표 자체는 다시 건드리지 않게 — 이미 바꾼 자리는 \u0000로 감싼다(끝에 푼다)
  const put = (tag) => `\u0000${tag}\u0001`;
  const outside = (fn) => { s = s.split(/(\u0000[^\u0001]*\u0001)/).map(part => (part.startsWith('\u0000') ? part : fn(part))).join(''); };

  // 1) 메일
  outside(p => p.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => { hits.메일++; return put(tagFor('메일', m)); }));
  // 2) 전화
  outside(p => p.replace(PHONE_RUN, (m) => {
    let lead = m.match(/^\s*/)[0], core = m.trim();
    const trail = m.match(/\s*$/)[0];
    // «대리(010-…)»의 여는 괄호는 번호가 아니다 — «(02)123-4567»처럼 지역번호를 싼 괄호만 번호로 본다
    if(core.startsWith('(') && !/^\(\d{2,3}\)/.test(core)){ lead += '('; core = core.slice(1); }
    if(!isPhone(core)) return m;
    hits.번호++;
    return lead + put(tagFor('번호', core)) + trail;
  }));
  // 3) 이 기업 담당자 이름 — 사람마다 같은 번호
  (ctx.people || []).forEach(p => {
    const forms = nameForms(p);
    if(!forms.length) return;
    const full = String(p.nameKo || p.nameEn || '').trim();
    forms.forEach(f => {
      const re = /[가-힣]/.test(f) ? new RegExp(`(?<![가-힣])${esc(f)}`, 'g') : new RegExp(`\\b${esc(f)}\\b`, 'gi');
      outside(part => part.replace(re, () => { hits.담당자++; return put(tagFor('담당자', full, byVal.get(`담당자|${full}`))); }));
    });
  });
  // 4) 이 회사 이름(국·영문·옛 이름) — (주)·주식회사도 같이 가린다
  const cores = [...new Set((ctx.orgNames || []).map(coreOf).filter(c => c.length >= 2))].sort((a, b) => b.length - a.length);
  cores.forEach(c => {
    const re = new RegExp(`(?:\\(주\\)|㈜|주식회사)?\\s*${looseRe(c)}\\s*(?:\\(주\\)|㈜|주식회사)?`, /[A-Za-z]/.test(c) ? 'gi' : 'g');
    outside(part => part.replace(re, (m) => {
      const lead = m.match(/^\s*/)[0], trail = m.match(/\s*$/)[0];
      hits.회사++;
      return lead + put(tagFor('회사', c, '[이 회사]', m.trim())) + trail;
    }));
  });
  // 5) 직함 붙은 이름 — 한글 2~4자 + 직함, 성 한 글자 + 직함(«김 팀장»), 영문 이름 + 직함, Mr./Ms. + 영문
  const newName = (name) => { hits['새 이름']++; return put(tagFor('새 이름', name)); };
  outside(p => p.replace(new RegExp(`(?<![가-힣])([가-힣]{2,4})(\\s?)(${TITLE_RE})`, 'g'), (m, name, sp, title) => {
    // 부서·팀 이름(«구매팀 과장», «영업부장»)은 이름이 아니다
    if(NOT_NAME.has(name) || /(팀|부|실|처|본부|센터|사업|그룹|파트)$/.test(name)) return m;
    /* 이름 끝에 거의 오지 않는 토씨·어미로 끝나면 앞말이다(«있으나 대표», «결재를 대표가»). 은·이·나·서처럼 이름에도 흔한 글자는
       빼지 않는다(«김지은 대리»가 새면 안 된다 — 그래서 «예산은 대표님»은 이름으로 가려진다) */
    if(sp && /(는|을|를|의|에|께|면|데|며|으나|하고|해서|인데|니까)$/.test(name)) return m;
    return newName(name) + sp + title;
  }));
  /* 성 한 글자 + 직함(«김 팀장님», «박대리») — «다음 주 대표님»의 «주»처럼 앞말에 붙은 한 글자는 성이 아니다 */
  outside(p => p.replace(new RegExp(`(?<![가-힣])([${SURNAMES}])(\\s?)(${TITLE_RE})`, 'g'), (m, sur, sp, title, off, whole) => {
    const before = whole.slice(0, off);
    if(/(다음|이번|지난|매|그|이|저|올|내|첫)\s$/.test(before)) return m;
    if(title.startsWith('씨') && !sp) return m;
    return newName(sur) + sp + title;
  }));
  /* 이름 + «님» — 직함 붙은 이름을 다 가린 뒤에 본다(«김 팀장님»·«[새 이름1] 대리님»은 이미 가려져 여기 안 온다) */
  outside(p => p.replace(/(?<![가-힣])([가-힣]{2,4})(\s?)님/g, (m, name, sp) => (isNimName(name, sp) ? newName(name) + sp + '님' : m)));
  outside(p => p.replace(new RegExp(`\\b([A-Z][a-z]+(?:\\s[A-Z][a-z]+)?)(\\s?)(${TITLE_RE})`, 'g'), (m, name, sp, title) => newName(name) + sp + title));
  outside(p => p.replace(/\b(Mr|Ms|Mrs|Miss|Dr)\.?\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/g, (m, hon, name) => `${hon}. ${newName(name)}`));

  const masked = s.replace(/\u0000([^\u0001]*)\u0001/g, '$1');
  return { masked, map, hits };
}

/* 가린 뒤에도 남은 것 같은 자리 — 미리보기에 빨갛게 보이고, 있으면 보내기 전에 한 번 더 묻는다 */
export function leftovers(masked){
  const out = [];
  const s = String(masked || '').replace(/\[[^\]]{1,12}\]/g, ' ');
  (s.match(/\d[\d\s.-]{6,}\d/g) || []).forEach(m => { if(m.replace(/\D/g, '').length >= 7 && !/^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(m.trim())) out.push(m.trim()); });
  (s.match(/\S+@\S+/g) || []).forEach(m => out.push(m));
  // «…님» 꼴 이름이 남았나 — 앞말에 붙어 가리기에서 빠진 것(«통화한김철수님»)까지 본다
  (s.match(/[가-힣]{2,4}\s?님/g) || []).forEach(m => { if(isNimName(m.replace(/\s?님$/, ''))) out.push(m); });
  return out;
}

/* AI 답의 가림표를 원래 값으로 되돌린다 — 화면에서만(메모·새 담당자 칸에 넣을 때) */
export function unmask(text, map){
  let s = String(text || '');
  (map || []).forEach(({ tag, value }) => { s = s.split(tag).join(value); });
  return s;
}
