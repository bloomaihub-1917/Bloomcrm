/* ══════════════════════════════════════════════════════════════
   sheet-webhook.js — 등록 링크로 들어온 신청을 구글 시트(Apps Script 웹 앱)에도 보낸다 (2026-12-18, 오너 결정 A1)

   왜: 홈페이지 «참관신청» 버튼은 CRM이 직접 띄우는 신청서(/r/<열쇠>)로 연결된다. 그 신청서는
   CRM 임시 표에만 쌓고 시트로 보내는 길이 없어 12-14부터 일반 참관 신청이 시트에 하나도 안 갔다.
   이제 CRM이 접수(stage)한 뒤 서버에서 시트로 보낸다 — 홈페이지 신청서·CRM 신청서가 한 길로 간다.

   - 주소는 환경변수 SHEET_WEBHOOK_URL 하나. 코드·문서에 적지 않는다. 비어 있으면 보내지 않고 접수만 한다(오류 아님).
   - 어느 링크를 어느 type·탭으로 보낼지는 링크 설정(register_links.sheet, JSON { type, tab })에 둔다.
     비어 있으면 그 링크는 보내지 않는다 — 홈페이지가 아직 no-cors로 직접 보내는 링크까지 켜면 시트에 두 줄씩 쌓인다.
   - 보내는 칸 이름·순서는 Apps Script(eventkorea.biz 저장소 apps-script/Code.gs)의 type 분기와 같다.
     복수 선택 값은 같은 이름을 여러 번 보낸다(Code.gs가 e.parameters 배열로 읽는다).
   - 실패해도 접수는 성공이다. 실패 사실만 활동 기록·서버 로그에 남긴다 — 이름·메일·전화 같은 신청 내용과
     웹훅 주소는 남기지 않는다(링크 제목·type·탭·신청 번호·오류 종류만).
══════════════════════════════════════════════════════════════ */

/* type → 시트 탭(Code.gs 분기와 같게). 탭은 Code.gs가 type으로 고르니 여기 이름은 보여 주기·실패 기록용.
   12-18 오너 지시: 바이어 사전등록 «참관객» 탭 → «바이어», 일반 참관 사전등록은 «일반참관» 탭(«방문자» 아님) */
const SHEET_TYPES = {
  visitor:          { tab: '바이어',   label: '바이어 사전등록' },
  general:          { tab: '일반참관', label: '일반 참관 사전등록' },
  exhibitor:        { tab: '참가업체', label: '전시부스 참가신청' },
  performance:      { tab: '공연팀',   label: '공연 참가 신청' },
  lecture:          { tab: '렉처',     label: '렉처 청강' },
  advisor:          { tab: '자문위원', label: '자문위원 수락서' },
  speaker_invited:  { tab: '연사',     label: '초청 연사' },
  speaker_proposal: { tab: '연사',     label: '강연 공모' },
};

const str = (x) => String(x ?? '').trim();
const clip = (x, n) => str(x).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
/* 복수 선택은 «, »로 이어 저장돼 있다(routes/register.js cleanExtra) */
const list = (x) => str(x).split(',').map((s) => s.trim()).filter(Boolean);
/* 같은 값이 다른 이름으로 들어온 경우(홈페이지 폼 key ↔ CRM 링크 항목 key) 먼저 있는 것 */
const pick = (ex, ...keys) => { for (const k of keys) { if (str(ex[k])) return str(ex[k]); } return ''; };

/* 링크 설정 → { type, tab } 또는 null(보내지 않음).
   탭은 저장된 값이 아니라 늘 type의 탭 — 시트 탭을 실제로 고르는 건 Code.gs의 type 분기라,
   저장된 옛 탭 이름(예: 12-18 전 «방문자»·«참관객»)이 화면·실패 기록에 남아 헷갈리지 않게 */
function sheetOf(link) {
  const raw = link && link.sheet;
  if (!raw) return null;
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
  const type = str(o && o.type);
  if (!SHEET_TYPES[type]) return null;
  return { type, tab: SHEET_TYPES[type].tab };
}

/* 화면이 보낸 값 → 저장할 JSON 글자(빈 type = 끄기 → null). 모르는 type이면 error. 탭은 type의 탭으로 정한다(받은 tab은 안 씀) */
function cleanSheet(input) {
  const type = str(input && input.type);
  if (!type) return { value: null };
  if (!SHEET_TYPES[type]) return { error: `모르는 시트 type이에요: ${clip(type, 30)}` };
  return { value: JSON.stringify({ type, tab: SHEET_TYPES[type].tab }) };
}

/* 접수한 신청(v = { name, org, title, email, phone, extra }) → Apps Script에 보낼 폼 본문 */
function sheetParams(cfg, v, meta = {}) {
  const p = new URLSearchParams();
  const ex = (v && v.extra) || {};
  const put = (k, x) => p.append(k, str(x));
  const many = (k, x) => list(x).forEach((s) => p.append(k, s));
  put('type', cfg.type);
  put('tab', cfg.tab);   // 지금 Code.gs는 type으로 탭을 고른다. tab은 참고로 같이 보낸다
  const t = cfg.type;
  if (t === 'visitor' || t === 'general') {
    // Code.gs «바이어»(visitor) 분기와 같은 칸: 신청일시, 이름, 소속, 전화, 메일, 참관목적, 선호분야, 문의사항, 직함
    put('name', v.name); put('company', v.org); put('phone', v.phone); put('email', v.email);
    put('purpose', ex.참관목적); many('preferredFields', ex.선호분야); put('message', ex.문의사항); put('jobTitle', v.title);
    if (t === 'general') {
      // «일반참관» 탭 뒤 8칸(a1-Code.gs general 분기). 지금 일반 참관 링크는 기본 칸이라 행사·신청언어·접수 번호만 찬다.
      // 링크 «받을 항목»에 아래 이름(보내는 이름)으로 항목을 더하면 그 칸도 찬다
      put('eventName', pick(ex, '행사', '행사선택', '행사 선택') || (meta.eventName || ''));
      put('address', pick(ex, '주소')); put('ageGroup', pick(ex, '연령', '연령대')); put('occupation', pick(ex, '직업군', '직업'));
      put('smsConsent', pick(ex, '문자수신동의', '문자·알림톡 수신동의', 'SMS수신동의'));
      put('emailConsent', pick(ex, '이메일수신동의', '메일수신동의'));
    }
  } else if (t === 'exhibitor') {
    put('companyName', v.org); put('ceoName', v.name); put('jobTitle', v.title); put('phone', v.phone); put('email', v.email);
    put('website', ex.홈페이지); many('participationFields', ex.참여분야); put('message', ex.문의사항);
    put('boothType', ex.부스형태); put('boothSize', ex.부스규모); put('boothCount', ex.부스수); put('bizNo', ex.사업자등록번호);
  } else if (t === 'performance') {
    put('track', ex.신청트랙); put('teamName', v.org); put('contactName', v.name); put('phone', v.phone); put('email', v.email);
    many('genreFields', ex.공연장르); put('introduction', ex['소개/경력']);
    str(ex.포트폴리오).split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 5).forEach((u, i) => put(`portfolioUrl${i + 1}`, u));
    put('message', ex.문의사항);
  } else if (t === 'lecture') {
    put('name', v.name); put('company', v.org); put('jobTitle', v.title); put('phone', v.phone); put('email', v.email);
    many('interestFields', ex['관심 분야']); put('question', ex['사전 질문']);
  } else if (t === 'advisor') {
    put('name', v.name); put('organization', pick(ex, '소속직함(원문)') || [v.org, v.title].filter(Boolean).join(' / '));
    put('field', ex.전문분야); put('phone', v.phone); put('email', v.email); put('address', ex.주소);
    put('publishConsent', ex.명단게재동의); put('message', ex.전하실말씀);
  } else if (t === 'speaker_invited' || t === 'speaker_proposal') {
    // 홈페이지 폼 key와 CRM 링크 항목 key가 달라 둘 다 본다
    put('name', v.name); put('nameEn', pick(ex, '이름(영문)', '성명영문')); put('company', v.org); put('jobTitle', v.title);
    put('phone', v.phone); put('email', v.email); put('bio', pick(ex, '약력', '경력')); put('career', ex['대표 경력']);
    many('field', ex['강연 분야']); put('lectureTitle', pick(ex, '강연 제목', '발제명')); put('subtitle', ex.부제);
    put('cases', pick(ex, '다룰 사례', '초록')); put('oneLiner', ex['한 줄 소개']); put('preferredDate', pick(ex, '희망 날짜', '희망강연일'));
    many('equipment', pick(ex, '필요 장비', '현장장비')); put('avUse', ex['영상·음향 사용']);
    put('proposalIntent', ex['강연 기획 의도']); put('lectureHistory', ex['강연 경력']);
  }
  // 모든 type 공통 맨 뒤 — Code.gs가 읽는 분기(general)만 시트에 적는다. 나머지는 무시된다
  put('lang', ex.신청언어); put('submissionId', meta.submissionId || '');
  return p;
}

/* 오류는 고정 문구로만 남긴다 — 활동 기록·로그에 남기므로. Apps Script 오류 글(error.toString())에는
   신청값이 섞일 수 있어 그대로 옮기지 않는다. 남기는 것: HTTP 상태 숫자, 오류 종류(영문 이름 모양일 때만) */
const ERR_MAX = 60;
const NAME = /^[A-Za-z_]{1,40}$/;
function appsScriptError(j) {
  if (!j || typeof j !== 'object') return '응답 형식 아님';
  const m = String(j.message || '');
  if (/^sheet_not_found\b|^시트를 찾을 수 없습니다/.test(m)) return 'Apps Script 오류(탭 없음)';
  const k = /^script_error:\s*(.*)$/.exec(m);
  if (k && NAME.test(k[1].trim())) return `Apps Script 오류(${k[1].trim()})`;
  return 'Apps Script 오류';
}
function netError(e) {
  if (e && e.name === 'AbortError') return '시간 초과';
  const code = String((e && e.cause && e.cause.code) || '');
  return NAME.test(code) ? `연결 실패(${code})` : '연결 실패';
}
const fixed = (s) => String(s || '전송 실패').slice(0, ERR_MAX);

/* 시트 응답을 기다리는 최대 시간 — 접수 응답이 이만큼 늦어질 수 있다 */
const TIMEOUT_MS = 3000;

/* 보낸다. 돌려주는 것: { sent:false, reason:'off'|'no-url' } 또는 { sent:true, ok, error? }
   opts.url / opts.fetch / opts.timeoutMs — 시험용 */
async function sendToSheet(link, v, opts = {}) {
  const cfg = sheetOf(link);
  if (!cfg) return { sent: false, reason: 'off' };
  const url = str(opts.url !== undefined ? opts.url : process.env.SHEET_WEBHOOK_URL);
  if (!url) return { sent: false, reason: 'no-url' };
  const doFetch = opts.fetch || fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || TIMEOUT_MS);
  try {
    // Apps Script 웹 앱은 302로 결과 주소를 돌려준다 — 따라가서 JSON { result } 를 읽는다
    const r = await doFetch(url, { method: 'POST', body: sheetParams(cfg, v || {}, { eventName: (link && link.event_name) || '', submissionId: opts.submissionId || '' }), redirect: 'follow', signal: ctrl.signal });
    const text = await r.text();
    if (!r.ok) return { sent: true, ok: false, cfg, error: fixed(`HTTP ${Number(r.status) || '?'}`) };
    let j = null;
    try { j = JSON.parse(text); } catch (e) { /* JSON이 아니면 아래에서 실패로 */ }
    if (!j || j.result !== 'success') return { sent: true, ok: false, cfg, error: fixed(appsScriptError(j)) };
    return { sent: true, ok: true, cfg };
  } catch (e) {
    return { sent: true, ok: false, cfg, error: fixed(netError(e)) };
  } finally { clearTimeout(timer); }
}

/* 접수 뒤 부른다 — 보내고, 실패하면 활동 기록에 남긴다. 어떤 경우에도 throw하지 않는다(접수는 이미 됐다) */
async function sheetAfterStage(pool, link, v, subId, opts = {}) {
  let res;
  try { res = await sendToSheet(link, v, { ...opts, submissionId: subId }); } catch (e) { res = { sent: true, ok: false, error: '전송 오류' }; }
  if (!res.sent || res.ok) return res;
  const cfg = res.cfg || sheetOf(link) || { type: '?', tab: '?' };
  const detail = `${clip(link && link.title, 80) || '(제목 없음)'} · ${cfg.type} → «${cfg.tab}» 탭 · 신청 ${subId || '?'} · ${res.error}`;
  console.warn('[register] 구글 시트 전송 실패 (접수는 됨):', detail);
  try {
    const id = 'L-' + Date.now() + Math.random().toString(16).slice(2, 8);
    await pool.query(`INSERT INTO activity_log (id, ts, email, name, type, action, target, detail, link)
      VALUES ($1,$2,'','등록 링크','edit','구글 시트 전송 실패',$3,$4,$5)`,
    [id, new Date().toISOString(), (link && link.event_id) || '', detail,
      '']);
  } catch (e) { console.warn('[register] 시트 실패 기록도 못 남김:', e.message); }
  return res;
}

module.exports = { TIMEOUT_MS, SHEET_TYPES, sheetOf, cleanSheet, sheetParams, sendToSheet, sheetAfterStage };
