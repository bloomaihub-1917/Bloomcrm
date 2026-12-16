/* ══════════════════════════════════════════════════════════════
   public.js — 웹디렉토리 (프로그램북 게재 정보의 공개 화면)

   프로그램북은 인쇄물이라 한 번 넘기면 고칠 수 없고, 지면이 좁아 회사소개를
   잘라 싣는다. 같은 정보를 웹에 두면 QR로 바로 열 수 있고, 오탈자나 바뀐
   연락처도 인쇄 뒤에 고칠 수 있다. 그래서 프로그램북에는 이 URL만 싣는다.

     GET /d/2026-kic       기업 목록 (한 페이지)
     GET /d/2026-kic.json  같은 내용의 JSON
     GET /d/2026-kic/program  연사 프로그램 (CRM «외부 공유»에서 켠 행사만, share.js)

   화면 글자는 전부 영어다. 국제 컨퍼런스라 참가기업 절반이 해외 법인이고,
   게재 정보(주소·연락처·회사소개)도 처음부터 영문으로 받았다. 기업명만 DB에
   국문으로 들어 있어 orgs.name_en을 끌어다 쓴다.

   인증을 걸지 않는다 — 인쇄물의 QR을 찍은 사람이 곧 관람객이다. 대신 내보내는
   칸을 book_* 여섯 개와 부스번호로 못박아, CRM의 진행 상황(입금·세금계산서·
   담당자 연락처)이 실수로 새어 나갈 자리를 만들지 않는다.

   화면은 서버가 HTML로 다 만들어 내려준다. 스크립트가 죽거나 느린 네트워크에서도
   글이 먼저 보여야 하고(행사장 와이파이), 검색은 목록이 이미 손에 있으니
   브라우저에서 거르기만 하면 된다.
══════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const express = require('express');
const pool = require('../db/pool');
const { shareBySlug } = require('./share');
const { programPage } = require('./share-pages');

const router = express.Router();

/* ── 로고 ──────────────────────────────────────────────────────
   로고 원본은 OneDrive에 ai·eps·jpg가 뒤섞여 있고, 브라우저는 ai도 eps도
   못 읽는다. db/oneoff/import-directory-logos.js가 래스터만 골라 웹용으로 줄여
   여기에 넣는다(파일명은 도록 순번 — 로고 폴더의 번호가 아니다. 두 번호는
   어긋나서, 그쪽 스크립트가 이름으로 짝지어 정한다).

     assets/logos/<행사슬러그>/<도록순번>.<확장자>
       예: assets/logos/2026-kic/1.png

   이 프로젝트는 Vercel의 express 프리셋으로 빌드되고, 프리셋이 루트 폴더를
   함수와 함께 담는다 — vercel.json에 includeFiles를 적을 필요가 없다(적었다가
   빌드가 죽었다: functions의 'api/index.js' 패턴이 프리셋이 만드는 함수와 맞지
   않아 설정 검증에서 실패한다). 배포본이 이 폴더를 보고 있는지는 /health가
   행사별 장수로 알려준다.

   화면에서는 크기가 같은 상자에 담아 그 안에서만 맞춘다(일반 30px, 스폰서 40px
   높이). 비율은 건드리지 않으므로 납작한 로고든 홀쭉한 로고든 찌그러지지 않고,
   차지하는 자리가 같아 이름과 배지가 줄줄이 맞는다.

   파일이 없는 기업은 자리를 비우지 않고 아예 넣지 않는다 — 빈 사각형이 늘어선
   화면은 "아직 안 받았다"를 관람객에게 보여주는 것과 같다. 파일을 폴더에 넣으면
   코드를 고치지 않아도 다음 요청부터 뜬다. */
const LOGO_ROOT = path.join(__dirname, '..', 'assets', 'logos');

/* 요청마다 폴더를 훑지 않는다 — 목록 한 장에 카드가 수십 개라 그만큼
   readdir을 부르게 된다. 한 번 읽어 두고 짧게 재사용한다(페이지 캐시와 같은
   5분). 파일을 새로 넣었을 때 늦어도 5분 뒤에는 뜬다. */
const logoCache = new Map();
function logoSet(slug) {
  const hit = logoCache.get(slug);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.set;
  let set = new Set();
  try {
    set = new Set(fs.readdirSync(path.join(LOGO_ROOT, slug))
      .filter((f) => /\.(png|svg|webp|jpe?g)$/i.test(f)));
  } catch (e) { /* 폴더가 아직 없다 — 로고 없이 낸다 */ }
  logoCache.set(slug, { at: Date.now(), set });
  return set;
}

/* 도록 순번으로 파일을 찾는다. 확장자는 무엇으로 넣어도 받아들인다.
   같은 순번에 확장자만 다른 파일이 둘 있으면(20.jpg와 20.png) 이름순으로
   골라 늘 같은 것이 뜨게 한다 — 폴더를 읽는 순서에 맡기면 서버마다 다른
   로고가 뜰 수 있다. */
function logoFor(slug, order) {
  const n = String(order || '').trim();
  if (!n) return null;
  const found = [...logoSet(slug)].sort().find((f) => f.replace(/\.[^.]+$/, '') === n);
  return found ? `/d/logos/${encodeURIComponent(slug)}/${encodeURIComponent(found)}` : null;
}

/* 정적 파일은 Express가 직접 흘린다. 이미지는 오래 캐시해도 안전하다 —
   내용이 바뀌면 파일을 갈아 끼우는 게 아니라 새 파일로 넣게 된다. */
router.use('/logos', express.static(LOGO_ROOT, {
  index: false,
  redirect: false,
  setHeaders: (res) => res.set('Cache-Control', 'public, max-age=604800'),
}));

/* 행사 id는 '2026 KIC'처럼 공백과 대문자가 섞여 있어 URL에 그대로 못 쓴다.
   id와 약칭을 같은 규칙으로 눌러 슬러그를 만들고, 그걸로 찾는다 —
   슬러그를 따로 저장하면 행사를 새로 만들 때마다 채워야 한다. */
const slugify = (v) => String(v || '').toLowerCase().trim()
  .replace(/[^a-z0-9가-힣]+/g, '-')
  .replace(/^-+|-+$/g, '');

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* 웹사이트 칸은 기업이 적어 준 그대로 들어온다 — 'www.x.com'처럼 스킴이 없거나
   'mailto:'·'javascript:'가 섞일 수 있다. http(s)로만 링크를 걸고 나머지는
   글자로만 보여준다(링크로 만들면 클릭 한 번에 스크립트가 도는 자리가 된다). */
function webLink(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  const url = /^https?:\/\//i.test(v) ? v : (/^[\w.-]+\.[a-z]{2,}/i.test(v) ? `https://${v}` : null);
  if (!url) return null;
  return { href: url, text: v.replace(/^https?:\/\//i, '').replace(/\/$/, '') };
}

/* 도록 순번은 글자 칸이라 '10'이 '9'보다 앞에 온다. 숫자로 읽어 세우고,
   번호가 없는 기업은 뒤로 보낸 뒤 이름으로 정렬한다. */
function bookSort(a, b) {
  const na = parseInt(a.book_order, 10);
  const nb = parseInt(b.book_order, 10);
  const va = Number.isNaN(na) ? Infinity : na;
  const vb = Number.isNaN(nb) ? Infinity : nb;
  if (va !== vb) return va - vb;
  return String(a.name || '').localeCompare(String(b.name || ''), 'en');
}

/* 스폰서는 돈을 더 낸 자리라 프로그램북에서도 앞장에 크게 실린다. 웹에서도
   같아야 한다 — 등급 배지를 달고 카드를 도드라지게 한다.

   순번 1~9가 지금 스폰서지만 번호로 가르지 않는다. 도록 번호는 지면 사정으로
   바뀌고(서울대·분당서울대를 44/45로 나눈 것처럼), 등급이 곧 스폰서 여부다.
   Exhibitor는 등급 칸에 있지만 스폰서가 아닌 일반 참가기업이다. */
const SPONSOR_GRADES = {
  DIA: { label: 'DIAMOND', cls: 'g-dia' },
  GOLD: { label: 'GOLD', cls: 'g-gold' },
  SILVER: { label: 'SILVER', cls: 'g-silver' },
  BRONZE: { label: 'BRONZE', cls: 'g-bronze' },
};

/* 등급은 행사마다 새로 생긴다 — 2026 KIC에 Strategic Intelligence가 붙은 것처럼.
   네 개를 코드에 박아 두니 새 등급이 «스폰서 아님»으로 떨어져, 스폰서 블록
   한가운데에 Exhibitors 머리글이 찍히고 배지도 안 달렸다. 설정에서 만든 등급
   목록(code_lists.grade)을 그대로 읽는다.

   무엇이 스폰서인가는 목록에 있느냐로 정한다 — Exhibitor만 등급 칸에 있을 뿐
   스폰서가 아닌 일반 참가기업이라 따로 뺀다. 배지 색은 아는 등급은 쓰던 색을
   쓰고, 새로 생긴 등급은 공통 색(g-other)으로 낸다. 색을 고르자고 새 등급이
   배지 없이 나가는 편이 더 나쁘다. */
const PLAIN_GRADE = 'EXHIBITOR';

async function gradeMap(eventId) {
  const { rows } = await pool.query(
    `SELECT event_id, code, label FROM code_lists
      WHERE list_key = 'grade' AND COALESCE(active, '') <> 'no'`);
  const mine = rows.filter((r) => r.event_id === eventId);
  const use = mine.length ? mine : rows.filter((r) => !r.event_id);
  const map = new Map();
  use.forEach((r) => {
    const key = String(r.code || '').trim().toUpperCase();
    if (!key || key === PLAIN_GRADE) return;
    const known = SPONSOR_GRADES[key];
    map.set(key, known || { label: String(r.label || r.code).toUpperCase(), cls: 'g-other' });
  });
  // 설정에 등급 목록이 아직 없는 행사는 쓰던 네 개로 버틴다
  if (!map.size) Object.entries(SPONSOR_GRADES).forEach(([k, v]) => map.set(k, v));
  return map;
}

const sponsorWith = (grades) => (x) =>
  grades.get(String(x.grade || '').trim().toUpperCase()) || null;

/* 판정은 한 번만 하고 행에 실어 둔다 — 카드·머리글·JSON이 따로 판정하면
   한 곳만 고쳤을 때 배지와 그룹이 어긋난다. */
const sponsorOf = (x) => x.sponsor_badge || null;

/* 슬러그로 행사를 찾고 그 행사의 게재 대상을 읽는다.
   취소된 기업은 뺀다 — 인쇄물에서도 빠진 자리다. */
async function loadDirectory(slug) {
  const want = slugify(slug);
  if (!want) return null;

  const { rows: events } = await pool.query(
    'SELECT id, name, short, date_start, date_end, location, homepage FROM events');
  const event = events.find((e) => slugify(e.id) === want || slugify(e.short) === want);
  if (!event) return null;

  /* 기업명은 프로그램북 표기(book_name_en)를 가장 먼저 쓴다 — 인쇄물과 웹이
     같은 이름으로 불려야 한다(도록은 Almac, 우리 쪽은 Almac Group처럼 갈린다).
     비어 있으면 orgs.name_en, 그마저 없으면 company_name으로 물러선다.
     company_name은 전시 관리용 표시 이름이라 '㈜씨엔알리서치'처럼 국문이지만,
     이름 없이 내보내는 것보다는 낫다.

     부스번호가 없으면 대표 기업(host_key)의 것을 따라간다. 모기업 부스에 이름만
     올리는 자회사는 booth_no를 비워 두는데(그러지 않으면 부스 수가 늘어난다),
     관람객에게는 찾아갈 자리가 있어야 한다 — C&R Research의 가족사 다섯이
     부스 44-46에 함께 서는 것처럼. 대표 기업의 부스가 바뀌면 같이 따라오므로
     번호를 여섯 곳에 옮겨 적어 두는 것보다 어긋날 자리가 없다. */
  const { rows } = await pool.query(
    `SELECT COALESCE(NULLIF(TRIM(x.book_name_en), ''),
                     NULLIF(TRIM(o.name_en), ''),
                     x.company_name) AS name,
            COALESCE(NULLIF(x.booth_no, ''), h.booth_no) AS booth_no,
            x.grade, x.book_order,
            x.book_address, x.book_phone, x.book_website, x.book_intro,
            /* 화면에는 안 나오지만 검색으로 찾히게 할 이름들 — 아래 hay 참고.
               o.abbr는 넣지 않는다. 앞 두 글자를 자른 값('드림씨아이에스' →
               '드림')이 들어 있어 검색어로 쓸 만한 약칭이 아니다. */
            CONCAT_WS('|', x.company_name, x.book_name_ko, o.name_ko, o.aliases) AS ko_terms
       FROM exhibitors x
       LEFT JOIN orgs o ON o.id = x.org_id
       LEFT JOIN exhibitors h ON h.event_id = x.event_id
                             AND NULLIF(x.host_key, '') IS NOT NULL
                             AND h.company_key = x.host_key
      WHERE x.event_id = $1
        AND COALESCE(x.status, '') NOT IN ('취소', '제외')
        AND COALESCE(x.company_name, '') <> ''`,
    [event.id]);

  const grades = await gradeMap(event.id);
  const mark = sponsorWith(grades);
  rows.forEach((x) => { x.sponsor_badge = mark(x); });
  return { slug: want, event, list: rows.sort(bookSort) };
}

/* 행사 기간은 '2026-10-13'과 '2026-10-15'처럼 따로 들어 있다. 영문 화면이라
   'Oct 13–15, 2026'처럼 적고, 같은 달이면 달 이름을 한 번만 쓴다. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function periodText(a, b) {
  const parse = (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
    if (!m) return null;
    const mon = MONTHS[Number(m[2]) - 1];
    return mon ? { y: m[1], m: mon, d: String(Number(m[3])) } : null;
  };
  const s = parse(a);
  const e = parse(b);
  if (!s) return '';
  if (!e || (s.y === e.y && s.m === e.m && s.d === e.d)) return `${s.m} ${s.d}, ${s.y}`;
  if (s.y === e.y && s.m === e.m) return `${s.m} ${s.d}–${e.d}, ${s.y}`;
  if (s.y === e.y) return `${s.m} ${s.d} – ${e.m} ${e.d}, ${s.y}`;
  return `${s.m} ${s.d}, ${s.y} – ${e.m} ${e.d}, ${e.y}`;
}

/* 장소는 영문 칸이 따로 없어 '그랜드 롯데호텔 서울'처럼 국문으로 들어 있다.
   국문이 섞인 값은 내보내지 않는다 — 영문 화면 한복판에 한글 한 줄이 남는다.
   events.location을 영문으로 고치면 그때부터 저절로 나온다. */
const dropKorean = (v) => (/[가-힣㄰-㆏]/.test(String(v || '')) ? '' : String(v || '').trim());

/* 엑셀에서 온 여러 줄 값은 줄바꿈이 그대로 들어 있다. HTML은 줄바꿈을 공백
   하나로 뭉개므로 '(General Inquiries) ... (Direct Number) ...'가 한 줄에
   붙어 두 번호가 한 덩어리로 읽힌다. 원문의 줄을 그대로 살린다. */
const nl2br = (v) => esc(v).replace(/\n/g, '<br>');

/* '(General Inquiries)'는 도록 연락처에서 아예 떼기로 했다(db/oneoff/import-program-book.js
   의 stripInquiryLabel). 남은 '(Direct Number)'는 둘째 번호를 가리는 구실을 하므로
   그대로 두는데, 번호 없이 딱지만 온 줄은 여기서 거른다.

   신청서 서식이 '(General Inquiries)'와 '(Direct Number)' 두 줄을 미리 깔아 두는
   탓에, 한쪽만 적어 보낸 기업은 딱지만 남은 줄까지 함께 온다. 그대로 내보내면
   번호가 없는 '(Direct Number)'가 공개 화면에 남는다(13곳이 그렇고, 노보텍·
   파렉셀은 두 줄이 다 비어 있어 연락처 행 자체가 빠진다).

   DB는 받은 그대로 두고 화면에서만 거른다 — 무엇을 받았는지도 기록이다. */
const dropEmptyLabels = (v) => String(v || '').split('\n')
  .filter((l) => /[0-9a-zA-Z가-힣]/.test(l.replace(/\([^)]*\)/g, '')))
  .join('\n');

function card(x, logo) {
  const web = webLink(x.book_website);
  const sponsor = sponsorOf(x);
  const rows = [];
  const address = dropEmptyLabels(x.book_address);
  const phone = dropEmptyLabels(x.book_phone);
  if (address) rows.push(['Address', nl2br(address)]);
  if (phone) rows.push(['Tel', nl2br(phone)]);
  if (web) rows.push(['Website', `<a href="${esc(web.href)}" target="_blank" rel="noopener nofollow">${esc(web.text)}</a>`]);

  /* 검색은 브라우저가 이 칸의 글자로 거른다 — 이름·부스번호·소개글까지 한 번에.
     등급도 넣어 'GOLD'로 스폰서를 뽑아 볼 수 있게 한다.

     화면은 영문이지만 찾는 사람은 국문으로 친다 — 우리 팀도, 국내 참가기업
     담당자도 '셀타스퀘어'라고 입력한다. 국문 이름을 이 칸에만 넣어 두면
     'SeltaSquare' 카드가 걸린다(화면에는 영문 이름만 남는다).

     띄어쓰기는 지워서 담는다. '셀타 스퀘어'·'selta square'처럼 사람마다 다르게
     끊어 치는데, 그때마다 못 찾으면 검색이 없는 것과 같다(아래 스크립트가
     입력에서도 같은 방식으로 공백을 지워 견준다). */
  const terms = [x.name, x.ko_terms, x.booth_no, sponsor && sponsor.label,
    x.book_address, x.book_intro]
    .filter(Boolean)
    /* ko_terms는 여러 이름을 '|'로 이어 온다 — 다시 갈라 한 항목씩 담아야
       이름끼리 맞닿는 자리가 생기지 않는다 */
    .flatMap((v) => String(v).split('|'))
    .map((v) => v.toLowerCase().replace(/\s+/g, ''))
    .filter(Boolean);

  /* 항목은 '|'로 나눠 담는다. 그냥 이어 붙이면 앞 항목의 끝과 뒤 항목의 앞이
     맞닿아 없는 말이 걸린다('...셀타스퀘어' + '서울...' → '어서울').
     입력에는 '|'가 들어올 일이 없으니 경계를 넘는 검색이 생기지 않는다.
     같은 이름이 여러 칸에 들어 있는 경우가 많아(company_name과 name_ko가
     대개 같다) 중복도 지운다. */
  const hay = [...new Set(terms)].join('|');

  /* 접힌 줄은 칸을 정해 세운다(아래 CSS의 grid-template-areas).
     번호·로고·이름·배지·꺾쇠가 늘 같은 자리에서 시작해야 목록이 줄줄이 맞는다.

     로고는 비율이 제각각이다 — 1500×160처럼 납작한 것과 109×160처럼 홀쭉한 것이
     섞여 있어, 높이만 맞추면 차지하는 폭이 15px에서 150px까지 벌어진다. 그러면
     이름이 줄마다 다른 자리에서 시작한다. 그래서 크기가 같은 상자(.logobox)에
     넣고 그 안에서만 맞춘다. 로고가 없는 기업도 상자는 남겨 둔다 — 안 그러면
     그 줄만 이름이 왼쪽으로 당겨진다.

     배지는 한 묶음(.tail)으로 오른쪽에 붙여 부스번호의 끝을 맞춘다. 번호 길이가
     'Booth 20'과 'Booth 44-46'으로 달라도 오른쪽 끝은 한 줄로 선다. */
  const head = (tail) => `<span class="no">${x.book_order ? esc(x.book_order) : ''}</span>
    <span class="logobox">${logo
      ? `<img class="logo" src="${esc(logo)}" alt="${esc(x.name)}" loading="lazy">` : ''}</span>
    <h3>${esc(x.name)}</h3>
    <span class="tail">
      <span class="grade-cell">${sponsor ? `<span class="grade">${sponsor.label}</span>` : ''}</span>
      <span class="booth-cell">${x.booth_no ? `<span class="booth">Booth ${esc(x.booth_no)}</span>` : ''}</span>
    </span>
    ${tail}`;

  const body = `${x.book_intro ? `<p class="intro">${nl2br(x.book_intro)}</p>` : ''}
  ${rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : ''}`;

  const cls = `card${sponsor ? ` sponsor ${sponsor.cls}` : ''}`;

  /* 접힌 채로 내려준다. 55곳이 소개글까지 펼쳐져 있으면 한 화면에 두세 곳밖에
     안 들어와, 찾는 기업까지 한참 훑어야 한다. 로고와 이름만 세워 두면 목록을
     눈으로 한 번에 넘길 수 있다.

     <details>를 쓴다 — 여닫는 스크립트를 따로 두지 않아도 되고, 스크립트가 늦게
     오거나 죽어도 눌러서 펼쳐진다(행사장 네트워크). 키보드·스크린리더도 그대로
     동작한다.

     펼칠 내용이 없는 기업은 <article>로 낸다. 눌러도 아무 일이 없는데 손가락
     표시가 뜨면 고장으로 읽힌다 — 자료를 아직 못 받은 다섯 곳이 그렇다. */
  return body.trim()
    ? `<details class="${cls}" data-find="${esc(hay)}">
  <summary>
    ${head('<span class="chev" aria-hidden="true"></span>')}
  </summary>
  <div class="detail">
  ${body}
  </div>
</details>`
    : `<article class="${cls} flat" data-find="${esc(hay)}">
  <div class="summary-like">
    ${head('')}
  </div>
</article>`;
}

/* 스폰서와 일반 참가기업 사이에 제목을 한 줄 끼운다. 카드 모양만 달리 해도
   눈에는 들어오지만, 어디까지가 스폰서인지는 글로 적어야 분명해진다.
   순서는 도록 순번 그대로다 — 스폰서가 이미 앞번호를 받았고, 인쇄물과 웹의
   순서가 어긋나면 번호로 찾는 사람이 헤맨다. */
function listHtml(list, slug) {
  const out = [];
  let seenSponsor = false;
  let seenPlain = false;
  /* 머리글은 마지막 스폰서를 지나서야 넘긴다. 스폰서 사이에 등급 없는 기업이
     한 곳이라도 끼면(도록 순번은 등급 순이 아니다) 그 자리에서 Exhibitors가
     찍혀 스폰서 블록이 반으로 갈렸다 — 뒤따르는 GOLD·BRONZE가 «일반 참가기업»
     아래에 놓인다. 순번 자체는 그대로 둔다(인쇄물과 맞춰야 한다). */
  let lastSponsor = -1;
  list.forEach((x, i) => { if (sponsorOf(x)) lastSponsor = i; });

  list.forEach((x, i) => {
    if (sponsorOf(x)) {
      if (!seenSponsor) { out.push('<h2 class="sec">Sponsors</h2>'); seenSponsor = true; }
    } else if (!seenPlain && i > lastSponsor) {
      out.push(`<h2 class="sec">${seenSponsor ? 'Exhibitors' : 'All Exhibitors'}</h2>`);
      seenPlain = true;
    }
    out.push(card(x, logoFor(slug, x.book_order)));
  });
  return out.join('\n');
}

function page({ slug, event, list, programUrl }) {
  const title = `${event.name || event.id} — Exhibitor Directory`;
  const meta = [periodText(event.date_start, event.date_end), dropKorean(event.location)]
    .filter(Boolean).join(' · ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(`${list.length} exhibiting companies at ${event.name || event.id}`)}">
<meta property="og:title" content="${esc(title)}">
<style>
  :root { --line:#e5e7eb; --dim:#6b7280; --ink:#111827; --accent:#1d4ed8; --bg:#f8fafc; --panel:#fff; --body:#374151; --chip:#eef2ff; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink);
    font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",sans-serif; }
  .wrap { max-width:760px; margin:0 auto; padding:0 16px 64px; }
  .top { padding:28px 0 16px; }
  .top h1 { margin:0 0 6px; font-size:20px; letter-spacing:-.2px; }
  .top .meta { color:var(--dim); font-size:13px; }
  .bar { position:sticky; top:0; z-index:2; background:var(--bg); padding:12px 0;
    border-bottom:1px solid var(--line); }
  .bar input { width:100%; padding:11px 14px; font-size:16px; color:var(--ink);
    border:1px solid var(--line); border-radius:10px; background:var(--panel); }
  .bar input:focus { outline:2px solid var(--accent); outline-offset:-1px; }
  .count { margin:14px 0 8px; color:var(--dim); font-size:13px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:12px;
    padding:16px 18px; margin:0 0 10px; }
  .card h3 { margin:0; font-size:16px; letter-spacing:-.2px; font-weight:600; }

  /* 접힌 줄. summary는 기본 삼각형 표지가 붙는데 브라우저마다 자리와 모양이
     달라, 지우고 오른쪽에 꺾쇠를 직접 둔다. */
  /* 접힌 줄은 칸을 고정한다. 흐르게 두면 로고 폭에 따라 이름이 줄마다 다른
     자리에서 시작하고, 배지도 밀렸다 안 밀렸다 해서 목록이 들쭉날쭉해 보인다.
     칸을 정해 두면 번호·로고·이름·배지가 아래로 줄줄이 맞는다. */
  summary, .summary-like { display:grid; align-items:center; cursor:pointer; list-style:none;
    grid-template-columns:22px 104px 1fr auto 12px;
    grid-template-areas:'no logo name tail chev';
    column-gap:12px; }
  .no { grid-area:no; }
  .logobox { grid-area:logo; }
  .card h3 { grid-area:name; }
  .tail { grid-area:tail; }
  .chev { grid-area:chev; }

  /* 폰에서는 배지를 아랫줄로 내린다. 한 줄에 다 세우면 이름 칸이 100px 아래로
     좁아져 두세 줄로 접힌다. 번호와 로고는 두 줄에 걸쳐 가운데 선다. */
  @media (max-width: 560px) {
    summary, .summary-like {
      grid-template-columns:18px 76px 1fr 12px;
      grid-template-areas:'no logo name chev'
                          'no logo tail tail';
      column-gap:8px; row-gap:4px; }
  }
  .flat .summary-like { cursor:default; }        /* 펼칠 게 없으면 눌러도 안 열린다 */
  summary::-webkit-details-marker { display:none; }
  summary::marker { content:''; }
  summary:focus-visible { outline:2px solid var(--accent); outline-offset:4px; border-radius:4px; }

  /* 꺾쇠는 두 변만 그려 만든다 — 글꼴에 없는 글자를 쓰거나 이미지를 하나 더
     받으러 가지 않아도 된다. 펼치면 위를 향한다. */
  /* 배지도 칸을 고정한다. 오른쪽으로만 모으면 부스번호 길이에 따라('Booth 20'과
     'Booth 44-46') 그 앞의 등급 배지가 줄마다 좌우로 흔들린다. 등급 칸과 부스 칸을
     따로 잡아 두면 스폰서가 아닌 줄에서는 등급 칸이 비고, 부스는 어느 줄에서든
     같은 자리에 선다. */
  .tail { display:grid; grid-template-columns:74px 86px; column-gap:8px;
    align-items:center; justify-items:end; }
  .grade-cell, .booth-cell { display:flex; justify-content:flex-end; }
  .chev { width:7px; height:7px; flex:none;
    border-right:2px solid var(--dim); border-bottom:2px solid var(--dim);
    transform:rotate(45deg); transform-origin:60% 60%; transition:transform .15s; }
  details[open] > summary .chev { transform:rotate(-135deg); }

  /* 로고는 높이만 맞춘다 — 가로형·세로형이 섞여 있어 폭을 고정하면 찌그러진다.
     투명 배경 PNG를 받기로 했지만 흰 배경으로 오는 것도 섞일 수 있어, 다크
     모드에서는 흰 판을 깔아 로고가 어두운 바탕에 묻히지 않게 한다. */
  /* 로고는 크기가 같은 상자 안에서만 맞춘다. 원본 비율이 1500×160(납작)에서
     109×160(홀쭉)까지 벌어져, 높이만 맞추면 차지하는 폭이 15px~150px로 들쭉날쭉
     하다. 상자를 고정하고 그 안에 담으면 어떤 로고든 같은 자리를 차지한다. */
  .logobox { height:30px; display:flex; align-items:center; justify-content:center; }
  .logo { max-width:100%; max-height:100%; object-fit:contain; }
  .sponsor .logobox { height:40px; }
  @media (max-width: 560px) {
    .logobox { height:26px; }
    .sponsor .logobox { height:32px; }
  }
  .sec { margin:26px 0 10px; font-size:12px; font-weight:600; letter-spacing:.08em;
    color:var(--dim); text-transform:uppercase; }
  .sec:first-child { margin-top:6px; }

  /* 스폰서 카드 — 등급색 띠를 왼쪽에 두고 이름을 키운다. 배경까지 바꾸면
     소개글 대비가 흐려져, 테두리와 글자 크기로만 도드라지게 한다. */
  .sponsor { border-color:var(--gline); border-left:4px solid var(--gc); padding-left:15px; }
  .sponsor h3 { font-size:18px; font-weight:700; }
  .sponsor .no { color:var(--gc); font-weight:600; }
  .grade { padding:2px 8px; border-radius:4px; background:var(--gbg); color:var(--gc);
    font-size:11px; font-weight:700; letter-spacing:.06em; }
  .g-dia    { --gc:#0e7490; --gbg:#cffafe; --gline:#a5f3fc; }
  .g-gold   { --gc:#a16207; --gbg:#fef3c7; --gline:#fde68a; }
  .g-silver { --gc:#475569; --gbg:#e2e8f0; --gline:#cbd5e1; }
  .g-bronze { --gc:#9a3412; --gbg:#ffedd5; --gline:#fed7aa; }
  .g-other  { --gc:#3730a3; --gbg:#e0e7ff; --gline:#c7d2fe; }
  .no { color:var(--dim); font-size:12px; font-variant-numeric:tabular-nums; }
  .booth { padding:2px 8px; border-radius:999px;
    background:var(--chip); color:var(--accent); font-size:12px; white-space:nowrap; }
  .detail { margin-top:12px; }
  .intro { margin:0; color:var(--body); }
  dl { display:grid; grid-template-columns:64px 1fr; gap:4px 12px;
    margin:12px 0 0; padding-top:12px; border-top:1px solid var(--line); font-size:13px; }
  .intro:empty + dl, .detail > dl:first-child { margin-top:0; padding-top:0; border-top:0; }
  dt { color:var(--dim); }
  dd { margin:0; word-break:break-word; }
  a { color:var(--accent); }
  .empty { display:none; padding:24px 4px; color:var(--dim); }
  footer { margin-top:28px; color:var(--dim); font-size:12px; }
  @media (prefers-color-scheme: dark) {
    :root { --line:#27272a; --dim:#9ca3af; --ink:#f3f4f6; --accent:#93b4ff; --bg:#0b0d12;
      --panel:#14161c; --body:#d1d5db; --chip:#1b2440; }
    /* 어두운 바탕에서는 밝은 배지 배경이 눈을 찌른다 — 글자를 밝히고 배경을 눌러
       같은 등급색을 유지한다 */
    .g-dia    { --gc:#67e8f9; --gbg:#0d3b45; --gline:#155e6b; }
    .g-gold   { --gc:#fcd34d; --gbg:#42320c; --gline:#6b5210; }
    .g-silver { --gc:#cbd5e1; --gbg:#2a313b; --gline:#475569; }
    .g-bronze { --gc:#fdba74; --gbg:#452312; --gline:#7c3d1a; }
    /* 로고가 검은 글자·흰 배경으로 오는 경우가 섞인다. 흰 판을 얇게 깔아
       어느 쪽이 와도 읽히게 한다(투명 PNG도 이 판 위에서 그대로 보인다). */
    .logo { background:#fff; border-radius:3px; padding:2px 4px; }
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <h1>${esc(event.name || event.id)}</h1>
    <div class="meta">Exhibitor Directory${meta ? ` · ${esc(meta)}` : ''}</div>
    ${programUrl ? `<div style="font-size:13px;margin-top:6px"><a href="${esc(programUrl)}">Program →</a></div>` : ''}
  </div>
  <div class="bar">
    <input id="q" type="search" placeholder="Search by company, booth, or keyword" autocomplete="off" aria-label="Search exhibitors">
  </div>
  <p class="count"><span id="shown">${list.length}</span> companies</p>
  <main id="list">
${listHtml(list, slug)}
  </main>
  <p class="empty" id="empty">No matching companies.</p>
  <footer>
    ${esc(event.name || event.id)} Secretariat${event.homepage
      ? ` · <a href="${esc((webLink(event.homepage) || {}).href || '#')}" target="_blank" rel="noopener">Event website</a>` : ''}
  </footer>
</div>
<script>
/* 검색은 서버를 다시 부르지 않는다 — 목록이 이미 화면에 있고, 참가기업 규모가
   수십 개사라 글자만 견주면 즉시 걸러진다(행사장 네트워크가 느려도 반응한다). */
(function () {
  var q = document.getElementById('q');
  var nodes = Array.prototype.slice.call(document.querySelectorAll('#list > *'));
  var shown = document.getElementById('shown');
  var empty = document.getElementById('empty');
  q.addEventListener('input', function () {
    /* 담아 둔 칸이 공백을 지운 채라 입력도 같게 눌러야 견줄 수 있다 */
    var v = q.value.toLowerCase().replace(/\\s+/g, '');
    var n = 0;
    /* 뒤에서부터 훑는다 — 구역 제목은 그 아래 카드가 하나라도 남았을 때만
       보여야 하고, 그건 제목보다 뒤에 오는 카드를 이미 판정한 뒤에야 안다.
       ('스폰서' 제목만 남고 아래가 텅 비는 자리를 없앤다) */
    var groupHit = false;
    for (var i = nodes.length - 1; i >= 0; i--) {
      var el = nodes[i];
      if (el.classList.contains('sec')) {
        el.hidden = !groupHit;
        groupHit = false;
        continue;
      }
      var hit = !v || el.dataset.find.indexOf(v) >= 0;
      el.hidden = !hit;
      if (hit) { n++; groupHit = true; }
    }
    shown.textContent = n;
    empty.style.display = n ? 'none' : 'block';
  });
})();
</script>
</body>
</html>`;
}

/* 내보내는 칸을 여기서 한 번 더 고른다 — DB 행을 그대로 JSON에 흘리면
   나중에 칸이 늘어날 때 무엇이 공개되는지 아무도 모르게 된다. */
const publicShape = (x) => ({
  order: x.book_order || '',
  name: x.name || '',
  booth: x.booth_no || '',
  /* 스폰서 등급만 내보낸다 — 'Exhibitor'는 등급이 아니라 "스폰서가 아니다"는
     표시라, 그대로 흘리면 읽는 쪽이 등급으로 오해한다 */
  sponsor: sponsorOf(x) ? sponsorOf(x).label : '',
  address: x.book_address || '',
  phone: x.book_phone || '',
  website: x.book_website || '',
  intro: x.book_intro || '',
});

router.get('/:slug.json', async (req, res, next) => {
  try {
    const data = await loadDirectory(req.params.slug);
    if (!data) return res.status(404).json({ ok: false, error: 'not found' });
    res.set('Cache-Control', 'public, max-age=300, s-maxage=300');
    res.json({
      ok: true,
      event: {
        name: data.event.name || data.event.id,
        location: dropKorean(data.event.location),
        date_start: data.event.date_start || '',
        date_end: data.event.date_end || '',
      },
      count: data.list.length,
      exhibitors: data.list.map(publicShape),
    });
  } catch (e) { next(e); }
});

/* 연사 프로그램 — CRM «외부 공유»에서 켠 행사만. 확정 연사만 싣는다(share.js) */
router.get('/:slug/program', async (req, res, next) => {
  try {
    const row = await shareBySlug(req.params.slug, 'program');
    if (!row || !row.data) {
      return res.status(404).type('html').send(
        '<!doctype html><meta charset="utf-8"><title>Not found</title>'
        + '<p style="font:15px/1.6 sans-serif;padding:32px">No program for this event yet.</p>');
    }
    const dir = await loadDirectory(req.params.slug).catch(() => null);
    res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
    res.type('html').send(programPage(row, dir && dir.list.length ? `/d/${dir.slug}` : ''));
  } catch (e) { next(e); }
});

router.get('/:slug', async (req, res, next) => {
  try {
    const data = await loadDirectory(req.params.slug);
    if (!data) {
      return res.status(404).type('html').send(
        '<!doctype html><meta charset="utf-8"><title>Not found</title>'
        + '<p style="font:15px/1.6 sans-serif;padding:32px">No directory for this event.</p>');
    }
    res.set('Cache-Control', 'public, max-age=300, s-maxage=300');
    const prog = await shareBySlug(req.params.slug, 'program').catch(() => null);
    res.type('html').send(page({ ...data, programUrl: prog && prog.data ? `/d/${data.slug}/program` : '' }));
  } catch (e) { next(e); }
});

module.exports = router;
