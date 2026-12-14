/* ══════════════════════════════════════════════════════════════
   today-export.js — 컨택 › 오늘 할 컨택 «오늘 TM 결과 받기» (12-14 오너 «오늘 한 TM한 결과만 다운로드»)

   지금 보고 있는 차수에서 오늘(서울 날짜) 남긴 TM 기록만 엑셀(.xlsx)로 받는다.
     1장 «담당자별 요약» · 2장 «통화 기록» — 줄은 domain/today-tm.js가 만든다.
   «전체 담당자» / «내 기록만» — 내 기록은 화면 «내 기록 N건»과 같은 기준(by_email = 로그인한 사람).
   TM 기록만 — 현황표 엑셀과 같은 판정(정본 domain/contact-stats.js isTmLine)으로 DM·문자·메일 반응 줄을 뺀다.
   담당자 = 건 사람(domain/rounds.js callerOf) — 담당자 비교 요약 «오늘 TM(건 사람)»과 같은 이름·같은 건수.
   기업 담당자 칸은 현황표 엑셀과 같은 personCells를 쓴다.
   DM 보낸 내용·메일 본문은 넣지 않는다. 오늘 기록이 없으면 파일을 만들지 않고 알린다.

   이 파일은 crm-tab.js가 불러 window.exportTodayTm을 건다 — 차수 머리 단추(contact-tab.js)가 onclick으로 부른다.
   화면에 이미 받아 둔 기록(CONTACT_ATTEMPTS)만 쓴다(서버에 묻지 않는다).
══════════════════════════════════════════════════════════════ */
import { CONTACT_ATTEMPTS, ROUND_MEMBERS, currentUser } from '../../state.js';
import { REACTIONS } from '../../modules/contact-tab.js';
import { personCells } from '../../modules/contact-grid.js';
import { roundById, evLabel, coOf, coName, repOf, callerOf, ownerOf } from '../../domain/rounds.js';   // 건 사람·줄 담당 정본 — 비교 요약과 같은 이름
import { prevSummary } from './tm-sheet-io.js';   // 1차 요약 — TM 작업 엑셀과 같은 글
import { seoulDay, todayTmAttempts, todayTmAoa } from '../../domain/today-tm.js';
import { showSaveErrorToast } from '../../api.js';
import { escapeHtml } from '../../utils.js';
import { trackAction } from '../../core/audit-log.js';

/* who: 'all' 전체 담당자 | 'mine' 내 기록만 */
export function exportTodayTm(rid, who = 'all'){
  const r = roundById(rid);
  if(!r) return showSaveErrorToast('차수를 먼저 고르세요');
  if(!window.XLSX){ alert('엑셀 도구를 불러오지 못했어요. 새로고침 후 다시 해 주세요.'); return; }
  const day = seoulDay();
  const mine = who === 'mine';
  const list = todayTmAttempts(CONTACT_ATTEMPTS, { roundId: r.id, roundChannel: r.channel, day, mineEmail: mine ? (currentUser?.email || '') : null });
  const md = day.slice(5).replace('-', '/');
  if(!list.length) return showSaveErrorToast(`오늘(${md}) ${mine ? '내 ' : ''}TM 기록 없음 — 파일을 만들지 않았어요`);

  const memberOf = new Map(ROUND_MEMBERS.filter(m => m.round_id === r.id).map(m => [m.id, m]));
  const info = (a) => {
    const m = memberOf.get(a.member_id);
    const [person, personTel, personMail] = m ? personCells({ m }) : ['', '', ''];
    const rep = repOf(a.org_id || m?.org_id);
    return { org: coName(coOf(a.org_id || m?.org_id)) || m?.org_name || '(이름 없음)', owner: m ? ownerOf(m) : '', prev: m ? prevSummary(m) : '', repPhone: rep.phone, repMail: rep.email, person, personTel, personMail };
  };
  const scope = mine ? '내 기록' : '전체 담당자';
  const title = `[${evLabel(r.event_id)}] ${r.channel || 'TM'} · ${r.name} — ${day} TM 결과 (${scope})`;
  const { summary, detail, count } = todayTmAoa(list, { title, label: (k) => REACTIONS[k]?.label || k, info, caller: callerOf });

  const ss = XLSX.utils.aoa_to_sheet(summary);
  ss['!cols'] = [{ wch: 14 }, ...Array(summary[2].length - 1).fill({ wch: 8 })];
  const ds = XLSX.utils.aoa_to_sheet(detail);
  ds['!cols'] = [{ wch: 12 }, { wch: 10 }, { wch: 26 }, { wch: 9 }, { wch: 16 }, { wch: 50 }, { wch: 14 }, { wch: 24 }, { wch: 12 }, { wch: 18 }, { wch: 24 }, { wch: 40 }];
  ds['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: detail[0].length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ss, '담당자별 요약');
  XLSX.utils.book_append_sheet(wb, ds, '통화 기록');
  XLSX.writeFile(wb, `${evLabel(r.event_id)}_${r.name}_오늘 TM 결과${mine ? '_내 기록' : ''}_${day.replace(/-/g, '')}.xlsx`.replace(/[\\/:*?"<>|]/g, ''));
  trackAction('export', '컨택 오늘 TM 결과', r.name, `${escapeHtml(evLabel(r.event_id))} «${escapeHtml(r.name)}» 오늘 TM 결과(${scope}) ${count}건을 엑셀로 받았어요`);
}

Object.assign(window, { exportTodayTm });
