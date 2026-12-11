require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const { requireAuth } = require('./middleware/auth');
const dataRoutes = require('./routes/data');
const mailRoutes = require('./routes/mail');
const publicRoutes = require('./routes/public');
const aiRoutes = require('./routes/ai');
const photoRoutes = require('./routes/photos');
const floorPlanRoutes = require('./routes/floor-plans');
const shareRoutes = require('./routes/share');
const registerRoutes = require('./routes/register');
const nametagRoutes = require('./routes/nametag');
const importRoutes = require('./routes/imports');
const contactRoutes = require('./routes/contacts');
const { supplyPage } = require('./routes/share-pages');

/* 로컬(server.js)과 Vercel 서버리스(api/index.js)가 이 app을 그대로
   공유한다 — app.listen()은 각 진입점에서 따로 한다(서버리스는 안 함). */
const app = express();

// Vercel(과 대부분의 서버리스 호스팅)은 프록시 뒤에서 실행되어 X-Forwarded-For
// 헤더로 실제 클라이언트 IP를 넘긴다. 이 설정이 없으면 express-rate-limit이
// 그 헤더를 신뢰할 수 없다며 요청 자체를 에러로 처리한다(저장이 전부 실패하던 원인).
app.set('trust proxy', 1);

const allowedOrigins = (process.env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : true }));
// 기본 100KB 제한으로는 수백 건짜리 일괄 업로드(batchAppend/batchUpsert)가
// 바로 거부된다. 넉넉하게 늘려둔다(Vercel 서버리스 함수 자체 한도 내에서 안전).
app.use(express.json({ limit: '10mb' }));

/* 웹디렉토리는 인쇄물의 QR로 들어오는 공개 화면이라 로그인이 없다. 아래 no-store
   미들웨어보다 앞에 두어 스스로 정한 캐시 지시를 지킨다 — 관람객 수백 명이 같은
   페이지를 동시에 열어도 DB를 매번 두드릴 이유가 없다.
   /api와 별도로 흐름을 막는다: 여기는 로그인한 팀원이 아니라 아무나 두드릴 수 있다. */
app.use('/d', rateLimit({ windowMs: 60 * 1000, max: 300 }), publicRoutes);

/* 연사 수급 현황 — 비밀 링크(/s/<열쇠>). 주최사에만 보낸다. 링크를 끄거나 새로 만들면 바로 막혀야 해서
   캐시하지 않고, 검색엔진에 걸리지 않게 noindex를 단다(routes/share.js) */
app.get('/s/:token', rateLimit({ windowMs: 60 * 1000, max: 60 }), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    const row = await shareRoutes.shareByToken(req.params.token);
    if (!row || !row.data) {
      return res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex">'
        + '<title>없는 링크</title><p style="font:15px/1.6 sans-serif;padding:32px">링크가 바뀌었거나 공유가 꺼졌어요. 사무국에 새 링크를 요청해 주세요.</p>');
    }
    res.type('html').send(supplyPage(row));
  } catch (e) { next(e); }
});

/* 바깥 등록 링크 — 신청서(/r/<열쇠>). 아무나 제출할 수 있으니 따로 흐름을 막는다(routes/register.js) */
app.use('/r', rateLimit({ windowMs: 60 * 1000, max: 20 }), registerRoutes.publicRouter);

// CORS 헤더는 요청 Origin에 따라 매번 달라지므로, CDN/브라우저 등 어떤 계층도
// 이 응답을 캐시해 다른 origin에 잘못된 Access-Control-Allow-Origin을
// 돌려주는 일이 없도록 명시적으로 캐시를 금지한다.
app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// 토큰 하나로 무제한 접근 가능하던 기존 문제 보완 — IP당 분당 요청 수 제한.
// 로그인 한 번에 표 30개를 읽고 사무실은 IP 하나를 같이 쓴다 — 120이면 4~5명이 함께 새로고침할 때 막혔다
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: 600 }));

/* 배포가 실제로 갈렸는지, 로고 파일이 함수와 함께 갔는지 한 번에 본다.
   화면에 로고가 안 뜰 때 코드가 문제인지 배포가 문제인지 여기서 갈린다 —
   그게 안 보여서 Vercel이 public/을 함수에서 지운다는 걸 늦게 알았다. */
app.get('/health', (req, res) => {
  let logos = null;
  try {
    const root = path.join(__dirname, 'assets', 'logos');
    logos = {};
    fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())          // 폴더 옆에 README.md가 같이 있다
      .forEach((d) => { logos[d.name] = fs.readdirSync(path.join(root, d.name)).length; });
  } catch (e) { logos = null; }   // 폴더가 배포본에 없다
  res.json({
    ok: true,
    commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || 'local',
    logos,
  });
});

app.use('/api/data', requireAuth, dataRoutes);
// 메일 발송 — 로그인한 사람만. 보낸 이력이 남아야 해서 인증을 거른다.
app.use('/api/mail', requireAuth, mailRoutes);
// Claude에게 묻는 일 — 개인정보는 보내지 않는다(routes/ai.js)
app.use('/api/ai', requireAuth, aiRoutes);
// 연사 사진 — OneDrive 원본을 줄인 사본(routes/photos.js)
app.use('/api/photos', requireAuth, photoRoutes);
// 배치도 밑그림 — 도면 이미지(routes/floor-plans.js). 주소는 floor_plans.bg_url
app.use('/api/floor-plans', requireAuth, floorPlanRoutes);
// 연사 프로그램·수급 현황 바깥 공유 — 켜고 끄기·스냅숏 올리기(routes/share.js)
app.use('/api/share', requireAuth, shareRoutes);
app.use('/api/register', requireAuth, registerRoutes);
// 네임택 발급 — 행사 DB › 네임택 탭(routes/nametag.js)
app.use('/api/nametag', requireAuth, nametagRoutes);
// 정해진 양식 엑셀 가져오기 — 시험 실행 뒤 저장(routes/imports.js)
app.use('/api/imports', requireAuth, importRoutes);
// 화면에서 연락처를 넣는 한 길 — 같은 사람 찾기·기업DB 연결(routes/contacts.js, db/contact-upsert.js)
app.use('/api/contacts', requireAuth, contactRoutes);
// 메일 자동 가져오기 — 로그인 대신 비밀 키(CRON_SECRET)로. GitHub 예약 작업이 부른다
app.use('/api/cron', mailRoutes.cron);

// 에러 스택을 클라이언트에 노출하지 않는다 (기존 code.gs:349,398 문제 보완)
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ ok: false, error: 'internal error' });
});

module.exports = app;
