/* ══════════════════════════════════════════════════════════════
   api/floor-plans.js — 배치도 밑그림 — /api/floor-plans/:id/bg (backend-node/routes/floor-plans.js)

   밑그림 주소는 floor_plans.bg_url 하나다(서버가 올리기·지우기 때 같이 고친다).
   그림은 로그인 토큰이 있어야 받으므로 <image href=주소>로 바로 못 건다 — 받아서 data: 주소로 깐다.
   bg_url의 ?v=가 바뀌면(누가 갈아 끼움) 다시 받는다.

   테스트 로그인(서버 주소 없음)은 올린 그림을 이 화면에만 들고 있다 — 서버에 가지 않는다.
═══════════════════════════════════════════════════════════════ */

import { authHeaders } from '../api.js';
import { API_BASE_URL, currentUser } from '../state.js';

const cache = {};      // bg_url → { src } | { err }
const loading = {};
const online = () => !!(API_BASE_URL && currentUser);

/* 이미 받아 둔 그림(data: 주소). 없으면 null — 받는 중이거나 아직 안 받음 */
export const planBgSrc = (url) => (url && cache[url]?.src) || null;
export const planBgError = (url) => (url && cache[url]?.err) || '';

export function loadPlanBg(url){
  if(!url || cache[url]) return Promise.resolve(cache[url] || null);
  if(!online()){ cache[url] = { err: '테스트 로그인 — 서버 그림은 못 받아요' }; return Promise.resolve(cache[url]); }
  return loading[url] || (loading[url] = (async () => {
    try {
      const res = await fetch(API_BASE_URL + url.replace(/\?.*$/, ''), { headers: await authHeaders() });
      const j = await res.json().catch(() => ({}));
      cache[url] = j.ok && j.image ? { src: `data:${j.image.content_type};base64,${j.image.data}` } : { err: j.error || `밑그림을 못 받았어요 (${res.status})` };
    } catch(e){ cache[url] = { err: `밑그림을 못 받았어요: ${e.message}` }; }
    delete loading[url];
    return cache[url];
  })());
}

/* 올리기 — { file, content_type, data(base64), px_w, px_h } → { ok, bg_url } */
export async function savePlanBg(planId, rec){
  if(!online()){
    const url = `/api/floor-plans/${encodeURIComponent(planId)}/bg?v=${Date.now()}`;
    cache[url] = { src: `data:${rec.content_type};base64,${rec.data}` };
    return { ok: true, offline: true, bg_url: url };
  }
  try {
    const headers = { 'Content-Type': 'application/json', ...await authHeaders() };
    const res = await fetch(`${API_BASE_URL}/api/floor-plans/${encodeURIComponent(planId)}/bg`,
      { method: 'PUT', headers, body: JSON.stringify(rec) });
    const j = await res.json().catch(() => ({}));
    if(!res.ok || j.ok === false) return { ok: false, error: j.error || `올리기 실패 (${res.status})` };
    cache[j.bg_url] = { src: `data:${rec.content_type};base64,${rec.data}` };   // 방금 올린 것 — 다시 받지 않는다
    return { ok: true, bg_url: j.bg_url };
  } catch(e){ return { ok: false, error: `올리기 실패: ${e.message}` }; }
}

export async function deletePlanBg(planId){
  if(!online()) return { ok: true, offline: true };
  try {
    const res = await fetch(`${API_BASE_URL}/api/floor-plans/${encodeURIComponent(planId)}/bg`, { method: 'DELETE', headers: await authHeaders() });
    const j = await res.json().catch(() => ({}));
    if(!res.ok || j.ok === false) return { ok: false, error: j.error || `지우기 실패 (${res.status})` };
    return { ok: true };
  } catch(e){ return { ok: false, error: `지우기 실패: ${e.message}` }; }
}
