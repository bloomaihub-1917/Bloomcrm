/* ══════════════════════════════════════════════════════════════
   floor-plans.js — 배치도 밑그림(도면 이미지)

   전시 › 배치도에서 홀마다 도면 그림을 칸 뒤에 깐다. 그림은 floor_plan_images에,
   floor_plans.bg_url에는 그 그림 주소만 적는다(db/migrations/add-floor-plan-images.js).
   밑그림 자리는 bg_url 하나다 — 다른 칸·표에 «이 도면의 그림»을 따로 적지 않는다.

     GET    /api/floor-plans/:planId/bg   그림 하나(base64) — 화면이 data: 주소로 깐다
     PUT    /api/floor-plans/:planId/bg   올리기·갈아 끼우기 { file, content_type, data, px_w, px_h }
     DELETE /api/floor-plans/:planId/bg   지우기

   그림은 도면 테두리(0,0)~(가로,세로 m)에 맞춰 자른 것을 받는다 — 화면이 PDF는 PNG로 그리고,
   홀 안쪽을 골라 잘라서 보낸다. 칸 좌표(m)는 그림 크기와 상관없이 그대로다.

   크기 한도 3MB — 응답 한 번에 그림 하나만 담아도 base64로 4MB, Vercel 응답 한도(4.5MB) 아래.
   선 도면 PNG는 보통 수십~수백 KB다.

   PUT·DELETE는 bg_url을 같은 트랜잭션에서 고친다 — 그림과 주소가 어긋나지 않게.
   시험 계정은 쓰지 못한다(사진과 같은 규칙).
══════════════════════════════════════════════════════════════ */
const express = require('express');
const pool = require('../db/pool');

const router = express.Router();

const BG_MAX = 3 * 1024 * 1024;
const bgUrl = (planId, at) => `/api/floor-plans/${encodeURIComponent(planId)}/bg?v=${Date.parse(at) || Date.now()}`;
const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);   // floor_plans.updated_at은 날짜만(td())
const b64size = (s) => Math.floor(String(s || '').length * 3 / 4);

/* 실제 그림 파일 머리인지 본다 — 화면이 data: 주소에 그대로 넣으므로 아무 글자나 받으면 안 된다 */
function imageKind(data){
  const head = Buffer.from(String(data).slice(0, 24), 'base64');
  if (head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) return 'image/jpeg';
  if (head.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47]))) return 'image/png';
  if (head.slice(0, 4).toString('latin1') === 'RIFF' && head.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

router.get('/:planId/bg', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT plan_id, file, content_type, data, px_w, px_h, updated_at FROM floor_plan_images WHERE plan_id = $1`, [req.params.planId]);
    if (!r.rows[0]) return res.status(404).json({ ok: false, error: '밑그림이 없어요' });
    res.json({ ok: true, image: r.rows[0] });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

router.put('/:planId/bg', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 올릴 수 없어요' });
  const { file, content_type, data, px_w, px_h } = req.body || {};
  if (typeof data !== 'string' || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    return res.status(400).json({ ok: false, error: '그림 데이터 형식이 아니에요' });
  }
  const kind = imageKind(data);
  if (!kind || (content_type && content_type !== kind)) {
    return res.status(400).json({ ok: false, error: '그림 파일이 아니에요 (PNG·JPG·WEBP — PDF는 화면이 PNG로 바꿔 보냅니다)' });
  }
  const size = b64size(data);
  if (size > BG_MAX) return res.status(413).json({ ok: false, error: `밑그림이 너무 커요 (${(size / 1048576).toFixed(1)}MB, 3MB까지)` });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const plan = (await client.query(`SELECT id, event_id FROM floor_plans WHERE id = $1 FOR UPDATE`, [req.params.planId])).rows[0];
    if (!plan) { await client.query('ROLLBACK'); return res.status(404).json({ ok: false, error: '도면이 없어요 — 먼저 저장된 도면에만 올릴 수 있어요' }); }
    const updated_at = new Date().toISOString();
    await client.query(
      `INSERT INTO floor_plan_images (plan_id, event_id, file, content_type, data, size, px_w, px_h, updated_at, author_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (plan_id) DO UPDATE SET event_id = $2, file = $3, content_type = $4, data = $5, size = $6,
         px_w = $7, px_h = $8, updated_at = $9, author_email = $10`,
      [plan.id, plan.event_id, String(file || '').slice(0, 200), kind, data, size,
        Number.isFinite(+px_w) ? Math.round(+px_w) : null, Number.isFinite(+px_h) ? Math.round(+px_h) : null,
        updated_at, req.user?.email || '']);
    const url = bgUrl(plan.id, updated_at);
    await client.query(`UPDATE floor_plans SET bg_url = $2, updated_at = $3, updated_by = $4 WHERE id = $1`,
      [plan.id, url, kstDay(), req.user?.email || '']);
    await client.query('COMMIT');
    res.json({ ok: true, bg_url: url, updated_at });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ ok: false, error: e.message });
  } finally { client.release(); }
});

router.delete('/:planId/bg', async (req, res) => {
  if (req.user && req.user.isTest) return res.status(403).json({ ok: false, error: '시험 계정은 지울 수 없어요' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM floor_plan_images WHERE plan_id = $1', [req.params.planId]);
    await client.query(`UPDATE floor_plans SET bg_url = '', updated_at = $2, updated_by = $3 WHERE id = $1`,
      [req.params.planId, kstDay(), req.user?.email || '']);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ ok: false, error: e.message });
  } finally { client.release(); }
});

module.exports = router;
