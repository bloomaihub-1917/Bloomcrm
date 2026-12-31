/* 공개 기록에 나가는 글에서 메일 주소 가리기
   자동 가져오기 결과는 공개 저장소의 GitHub Actions 기록에 그대로 찍힌다(.github/workflows/mail-sync.yml).
   IMAP 로그인이 실패하면 메일 서버가 돌려준 글(예: «"계정@도메인": Authentication failed»)이
   오류 문구에 섞여 행사 메일함 주소가 공개됐다(2026-12, 웍스 메일함).
   - 주소 꼴(아무개@어디, URL에 든 %40 포함)은 모두 «<메일 주소>»로 바꾼다.
   - 로그인 아이디가 @ 없는 꼴이어도 가릴 수 있게, 그 메일함의 아이디·보내는 주소를 글자 그대로 한 번 더 찾아 가린다.
   어느 메일함인지는 행사 순번과 종류(gmail·mailplug·naverworks)로 알린다 — 주소는 남기지 않는다. */
const MASK = '<메일 주소>';
const ADDR_RE = /[^\s"'`<>()[\]{},;:\\]+(?:@|%40)[^\s"'`<>()[\]{},;:\\]+/gi;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function maskMailLog(text, known = []) {
  if (text == null) return text;
  let s = String(text);
  for (const k of known) {
    const v = String(k || '').trim();
    if (v.length >= 3) s = s.replace(new RegExp(escRe(v), 'gi'), MASK);
  }
  return s.replace(ADDR_RE, MASK);
}

module.exports = { maskMailLog, MASK };
