/* ══════════════════════════════════════════════════════════════
   lib/mail/thread-url.js — 받은 메일의 Gmail 스레드 링크(thread_url)

   행사 공용 메일함이 Gmail이면 IMAP이 메일마다 스레드 번호(X-GM-THRID, 10진수)를 준다.
   웹 Gmail 주소는 같은 번호의 16진수다 — https://mail.google.com/mail/u/<계정>/#all/<16진수>.
   <계정>에 메일함 주소를 넣으면 여러 Google 계정에 로그인한 사람도 그 계정으로 열린다(u/0은 첫 계정).
   Gmail이 아닌 메일함(메일플러그·웍스)은 웹 주소 규칙이 없어 비운다 — 화면은 링크가 없으면 버튼을 안 그린다.
   화면 쪽 허용 주소 검사는 js/shared/mail/mail-thread.js(safeThreadUrl).
══════════════════════════════════════════════════════════════ */

/* 이 메일함에서 스레드 번호를 받을까 — Gmail이고 서버가 X-GM-EXT-1을 알릴 때만 */
const wantsThread = (box, client) => !!box && (box.provider === 'gmail' || /(^|\.)gmail\.com$/i.test(String(box.host || '')))
  && !!(client && client.capabilities && typeof client.capabilities.has === 'function' && client.capabilities.has('X-GM-EXT-1'));

function gmailThreadUrl(threadId, box) {
  const s = String(threadId ?? '').trim();
  if (!/^\d{1,20}$/.test(s)) return null;
  let hex;
  try { hex = BigInt(s).toString(16); } catch (e) { return null; }
  if (hex === '0') return null;
  const user = String((box && box.username) || '').trim().toLowerCase();
  const acct = /^[^\s@/#?]+@[^\s@/#?]+$/.test(user) ? encodeURIComponent(user).replace(/%40/g, '@') : '0';
  return `https://mail.google.com/mail/u/${acct}/#all/${hex}`;
}

/* 메일 분류(mail_tag)로 받는 값 — 화면 고르기 목록(js/shared/mail/mail-thread.js MAIL_TAGS)과 한 쌍이다. 한쪽을 바꾸면 다른 쪽도 */
const MAIL_TAGS = ['불참', '취소', '세금계산서', '협찬', '문의', '반송'];
const okMailTag = (v) => v === undefined || v === null || v === '' || MAIL_TAGS.includes(v);

module.exports = { wantsThread, gmailThreadUrl, MAIL_TAGS, okMailTag };
