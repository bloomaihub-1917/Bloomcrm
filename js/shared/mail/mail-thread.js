/* ══════════════════════════════════════════════════════════════
   mail-thread.js — 메일 기록 줄의 «분류» 표시와 «스레드 열기» 버튼

   2026-12-25 운영에 더한 칸 두 개를 읽어 보여 준다(db/migrations/add-mail-tag-thread.js).
     mail_tag    불참·취소·세금계산서·협찬·문의·반송 같은 분류 하나
     thread_url  행사 공용 메일함의 그 스레드 주소
   칸을 두는 표: 참가사 기록(exhibitor_logs)·연사 기록(speaker_logs)·주인 없는 메일(mail_unassigned).
   기존 category(받은 메일·회신·반송 등)는 그대로 두고, 같은 글자면 분류 표시를 다시 붙이지 않는다.
   값이 없으면 아무것도 그리지 않는다 — 예전 줄은 화면이 그대로다.
══════════════════════════════════════════════════════════════ */
import { escapeHtml } from '../../utils.js';

/* 버튼으로 열어 줄 메일 서비스 — https이고 이 주소일 때만. 나머지(javascript:, http:, 다른 사이트)는 버튼을 안 그린다.
   메일플러그 웹메일은 회사마다 주소가 달라 아직 넣지 않았다(주소가 정해지면 여기에 더한다) */
export const THREAD_HOSTS = ['mail.google.com', 'mail.worksmobile.com'];

export function safeThreadUrl(v){
  const s = String(v || '').trim();
  if(!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && THREAD_HOSTS.includes(u.hostname.toLowerCase()) ? u.href : '';
  } catch(e){ return ''; }
}

const norm = (v) => String(v || '').replace(/\s+/g, '').trim();
const TAG_TONE = { '불참': 'p-red', '취소': 'p-red', '반송': 'p-red', '세금계산서': 'p-amber', '협찬': 'p-green', '문의': 'p-blue' };

/* 분류 알약 — shown: 이 줄에 이미 보이는 글자들(category 등). 같은 뜻이면 두 번 안 그린다 */
export function mailTagHtml(l, shown = []){
  const tag = String(l && l.mail_tag || '').trim();
  if(!tag) return '';
  if(shown.some((s) => norm(s) && norm(s).split('·').includes(norm(tag)))) return '';
  return `<span class="pill ${TAG_TONE[tag] || 'p-gray'}" style="font-size:var(--fs-10)" title="메일 분류" data-mail-tag>${escapeHtml(tag)}</span>`;
}

/* «스레드 열기» — 링크가 있고 허용한 주소일 때만. 새 탭, 이 화면과 끊는다(noopener·noreferrer).
   줄을 펼치는 <summary> 안에 둘 때 누르면 펼쳐지지 않게 이벤트를 멈춘다 */
export function threadBtnHtml(l){
  const url = safeThreadUrl(l && l.thread_url);
  if(!url) return '';
  return `<a class="btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" data-thread-link
    onclick="event.stopPropagation()" style="font-size:var(--fs-10);padding:1px 7px;text-decoration:none;flex:0 0 auto"
    title="행사 공용 메일함에서 이 스레드를 새 탭으로 엽니다 — 그 메일함에 로그인한 사람만 보여요">스레드 열기 ↗</a>`;
}

/* 메일함 줄 아래 한 줄 — 분류와 «스레드 열기». 윗줄(받음·읽음·처리·제목)은 예전 그대로 두고,
   값이 있을 때만 이 줄이 생긴다(모바일에서 윗줄 알약이 늘면 제목이 눌려서 따로 뺐다) */
export function mailMetaLine(l, shown = []){
  const tag = mailTagHtml(l, shown), btn = threadBtnHtml(l);
  if(!tag && !btn) return '';
  return `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px" data-mail-meta>${tag}${btn}</div>`;
}
