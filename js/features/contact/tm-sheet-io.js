/* ══════════════════════════════════════════════════════════════
   tm-sheet-io.js — 컨택 차수 «TM 작업 엑셀 받기» · «엑셀 올리기» (12-14 오너 «엑셀에서 TM, 취합해 올리기 한 번»)

   자리: 차수 머리 «⬇ 오늘 TM 결과 내려받기» 메뉴(contact-tab.js) — 새 단추를 따로 두지 않는다.
   양식·판정은 domain/tm-sheet.js(node --test로 돈다). 여기는 화면 데이터를 이어 붙이고 창을 그린다.
     줄    지금 차수 명단 중 끝내지 않은 줄 — 담당 영업(정본 ownerOf) → 기업명 순서
     칸    할당(오늘·다음 날)·업종(기업DB 섹터, 기업명 옆)·데이터 출처(명단 출처 m.source, 연락처 옆) — 필터용. 기업명·대표 전화(repOf)·담당자(personCells, 현황표 엑셀과 같다)·1차 기록 요약(phaseAttempts.prev — «2차 TM» 줄)
     결과  열마다 1 — 긍정(관심 상)·보류(관심 중)·부정·부재중(RESULT_COLS, 12-15 오너). 옛 «결과» 칸(REACTIONS 글자) 파일도 읽는다
     사람  영업담당 목록(code_lists sales_rep, repChoices — 담당 고르기와 같은 후보)
   올리기는 기존 «엑셀 기록 가져오기»(contact-import.js)와 같은 길 — addAttempts 한 번 + 명단 줄 saveRoundMember.
   연락처(contacts)는 건드리지 않는다. 미리보기에는 건수와 파일명·행 번호만 — 기업명·전화번호는 찍지 않는다.
══════════════════════════════════════════════════════════════ */
import { CONTACT_ATTEMPTS, ROUND_MEMBERS, API_BASE_URL, currentUser } from '../../state.js';
import { REACTIONS, renderRoundNav, interestOf } from '../../modules/contact-tab.js';
import { personCells } from '../../modules/contact-grid.js';
import { loadExcelJs } from '../../modules/exh-export.js';
import { roundById, membersOf, evLabel, coOf, coName, repOf, ownerOf, callerOf, phaseAttempts, attemptsOf, peopleOf, isTm2, isTmAtt } from '../../domain/rounds.js';
import { repChoices } from '../../domain/sales-reps.js';
import { RESULT_KEYS, WRONGNUM_RULE, SOURCE_COL, sourceTag, SHEET_IN, buildTmWorkbook, orderTmRows, DAY_QUOTA, planUpload, memberPatches, maxCallDay, freshPlan } from '../../domain/tm-sheet.js';
import { addAttempts, saveRoundMember, deleteAttempt, reloadContactData } from '../../api/exh-save.js';
import { showSaveErrorToast } from '../../api.js';
import { escapeHtml, nowStamp } from '../../utils.js';
import { trackAction } from '../../core/audit-log.js';
import { seoulDay } from '../../domain/today-tm.js';   // 오늘 = 서울 날짜(«오늘 TM 결과»와 같은 기준)

const results = () => RESULT_KEYS.map(key => ({ key, label: REACTIONS[key].label }));
const md = (at) => String(at || '').slice(5, 10).replace('-', '/');

/* 1차 기록 요약 — «2차 TM» 줄의 1차 기록, 최근 3건. 날짜 결과(건 사람) 메모 */
export function prevSummary(m){
  const { prev } = phaseAttempts(m, attemptsOf(m.id));
  const L = prev.slice(0, 3).map(a => `${md(a.at)} ${REACTIONS[a.reaction]?.label || a.reaction || ''}(${callerOf(a)})${a.note ? ` ${a.note}` : ''}`);
  if(prev.length > 3) L.push(`… 외 ${prev.length - 3}건`);
  return L.join('\n');
}

/* 줄 순서 — 화면 차수 명단과 같은 큰 묶음(contact-tab.js renderRound): «2차 TM» 줄은 처음 통화(0) → 재통화(1) → 부정(2),
   전화 차수에서 대표 전화도 담당자 전화도 없는 곳은 맨 아래(noTel). 정렬은 domain/tm-sheet.js orderTmRows(담당 영업 → 묶음 → 기업명) */
const callGrp = (m, r) => {
  if(!isTm2(m)) return 0;
  const { cur, prev } = phaseAttempts(m, attemptsOf(m.id));
  const base = cur.length ? cur : prev;
  return interestOf(base) === 'negative' ? 2 : base.some(a => isTmAtt(a, r)) ? 1 : 0;
};
export function tmSheetRows(r, owner = ''){
  const telRound = (r.channel || 'TM') === 'TM';
  return orderTmRows(membersOf(r.id).filter(m => !String(m.closed_at || '').trim())
    .map(m => {
      const [person, personTel] = personCells({ m });
      const repPhone = repOf(m.org_id).phone;
      return { rid: r.id, mid: m.id, org: String(m.org_id || ''), name: coName(coOf(m.org_id)) || m.org_name || '(이름 없음)', web: String(coOf(m.org_id)?.website || ''),
        sector: sectorOf(coOf(m.org_id)), source: String(m.source || ''),
        repPhone, person, personTel, owner: ownerOf(m), prev: prevSummary(m),
        grp: callGrp(m, r), noTel: telRound && !repPhone && !peopleOf(m).some(p => p.phone1 || p.phone2) ? 1 : 0 };
    })
    .filter(x => !owner || x.owner === owner));
}
/* 업종 = 기업DB 섹터(«미분류»는 빈칸 — 현황표 엑셀 reportRow와 같다) */
const sectorOf = (co) => (co?.sector && co.sector !== '미분류' ? String(co.sector) : '');
const repList = (rows) => repChoices(rows.map(x => x.owner).filter(o => !o.startsWith('(')));

/* 담당 영업 이름들 — 메뉴 «담당자별 받기»(이 차수 끝내지 않은 줄의 지금 담당) */
export const tmSheetOwners = (r) => [...new Set(tmSheetRows(r).map(x => x.owner))];

/* opts.owner = 그 담당 줄만(파일 하나 = 한 사람 몫), opts.quota = 오늘 할당 곳 수(기본 DAY_QUOTA) */
export async function exportTmSheet(rid, opts = {}){
  const r = roundById(rid);
  if(!r) return showSaveErrorToast('차수를 먼저 고르세요');
  const owner = opts.owner || '';
  const rows = tmSheetRows(r, owner);
  if(!rows.length) return showSaveErrorToast('끝내지 않은 명단이 없어요 — 파일을 만들지 않았어요');
  let ExcelJS;
  try { ExcelJS = await loadExcelJs(); } catch(e){ alert(e.message); return; }
  const day = nowStamp().slice(0, 10);
  const title = `[${evLabel(r.event_id)}] ${r.channel || 'TM'} · ${r.name}${owner ? ` · ${owner}` : ''} — TM 작업 (${day} 받음)`;
  const { wb, protect } = buildTmWorkbook(ExcelJS, { rows, results: results(), reps: repList(tmSheetRows(r)), title,
    quota: opts.quota || DAY_QUOTA });
  await protect();
  const buf = await wb.xlsx.writeBuffer();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = `${evLabel(r.event_id)}_${r.name}${owner ? `_${owner}` : ''}_TM 작업_${day.replace(/-/g, '')}.xlsx`.replace(/[\\/:*?"<>|]/g, '');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  trackAction('export', '컨택 TM 작업 엑셀', r.name, `${escapeHtml(evLabel(r.event_id))} «${escapeHtml(r.name)}» TM 작업 엑셀${owner ? `(${escapeHtml(owner)})` : ''} ${rows.length}곳을 받았어요`);
}

/* ── 엑셀 올리기 창 ── */
let up = null;   // { rid, files: [{ name, rows }], plan, done: { ids, stamp } }
let committing = false;   // 올리는 중 — tmUploadCommit
const close = () => { if(committing){ up.msg = '올리는 중에는 닫을 수 없어요'; render(); return; } document.getElementById('tm-upload')?.remove(); up = null; };   // 올리는 중에는 닫지 않는다(up이 사라지면 저장 뒤 처리가 끊긴다)

export function openTmUpload(rid){
  if(!window.XLSX){ alert('엑셀 도구를 불러오지 못했어요. 새로고침 후 다시 해 주세요.'); return; }
  up = { rid, files: [], plan: null, done: null, msg: '' };
  render();
}

function ctxOf(r){
  const members = new Map(ROUND_MEMBERS.filter(m => m.round_id === r.id).map(m => [m.id, m]));
  return { roundId: r.id, maxDay: maxCallDay(seoulDay()), members, results: new Map(results().map(x => [x.label, x.key])), reps: new Set(repList(tmSheetRows(r))),
    existing: CONTACT_ATTEMPTS.filter(a => a.round_id === r.id).map(a => ({ ...a, by_name: callerOf(a) })) };
}

export async function tmUploadPick(input){
  if(!up) return;
  const fs = [...(input.files || [])];
  const r = roundById(up.rid);
  up.files = [];
  for(const f of fs){
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });   // cellDates 없이 — 날짜 일련번호를 시간대 없이 읽는다(readStamp)
      const ws = wb.Sheets[SHEET_IN];
      up.files.push({ name: f.name, rows: ws ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }) : [] });
    } catch(e){
      up.files.push({ name: f.name, rows: [] });
    }
  }
  up.plan = planUpload(up.files, ctxOf(r));
  up.done = null; up.msg = '';
  render();
}

/* 이중 클릭 막기(12-14 리뷰 🔴1) — 올리는 동안 committing(파일 위쪽 선언). 창을 다시 그려도 단추는 꺼진 채, 실패해도 finally에서 푼다 */
export async function tmUploadCommit(){
  if(committing || !up?.plan?.ok.length) return;
  committing = true;
  render();
  try { await commitOnce(); }
  catch(e){
    /* 삼키지 않는다 — 원인은 콘솔·저장 실패 토스트로 남기고, 창에는 안내 */
    console.error('[TM 엑셀 올리기] 실패', e);
    showSaveErrorToast(`TM 작업 엑셀 올리기 실패 — ${e?.message || e}`);
    if(up) up.msg = '올리지 못했어요 — 다시 해 주세요. (원인은 오류 알림에)';
  }
  finally { committing = false; render(); }
}
async function commitOnce(){
  const r = roundById(up.rid);
  /* 올리기 직전에 서버 기록을 다시 읽어 판정 — 팀원이 그사이 올린 것과 겹치지 않게(12-14 리뷰 🟡4). 테스트 로그인은 null(화면 것 그대로) */
  const fresh = await reloadContactData();
  const how = freshPlan(fresh, !!(API_BASE_URL && currentUser));
  if(how === 'stop'){ up.msg = '최신 기록을 못 읽어 올리지 않았어요 — 잠시 뒤 다시 해 주세요'; return; }
  if(how === 'use'){
    CONTACT_ATTEMPTS.splice(0, CONTACT_ATTEMPTS.length, ...fresh.attempts);
    ROUND_MEMBERS.splice(0, ROUND_MEMBERS.length, ...fresh.members);
  }
  const plan = planUpload(up.files, ctxOf(r));
  if(!plan.ok.length){ up.plan = plan; up.msg = '올릴 것이 없어요 — 이미 다 들어 있어요'; render(); return; }
  const stamp = `${nowStamp()}:${String(new Date().getSeconds()).padStart(2, '0')}`;   // 묶음 이름 — 같은 분에 두 번 올려도 갈리게 초까지
  let seq = 0;
  const atts = plan.ok.map(x => {
    const m = ROUND_MEMBERS.find(y => y.id === x.member_id);
    const p = m ? peopleOf(m)[0] : null;
    const a = { id: `CA-${Date.now()}_${seq++}`, round_id: r.id, member_id: x.member_id, org_id: x.org_id,
      contact_id: p ? String(p.id) : '', contact_name: p ? (p.nameKo || p.nameEn || '') : '',
      phone: p ? (p.phone1 || p.phone2 || '') : String(coOf(x.org_id)?.phone || ''),
      channel: 'TM', at: x.at, by_email: '', by_name: x.by_name, reaction: x.reaction, note: x.note };
    if(SOURCE_COL) a.source = sourceTag(stamp);
    return a;
  });
  up.msg = '올리는 중…'; render();
  const res = await addAttempts(atts);
  if(!res.ok){ up.msg = '올리지 못했어요 — 아무것도 들어가지 않았어요. 다시 해 주세요.'; render(); return; }
  CONTACT_ATTEMPTS.push(...atts);
  /* 명단 줄 — 올린 기록이 그 줄의 가장 늦은 기록일 때만 다음 연락일·끝냄(카드 결과 단추와 같은 규칙) */
  const mine = new Set(atts.map(a => a.id));
  const lastAtOf = (mid) => attemptsOf(mid).filter(a => !mine.has(a.id))[0]?.at || '';
  let patchFail = 0;
  const before = [];
  for(const p of memberPatches(plan.ok, { reactions: REACTIONS, lastAtOf })){
    const m = ROUND_MEMBERS.find(y => y.id === p.id);
    if(!m) continue;
    const prev = Object.fromEntries(Object.keys(p).map(k => [k, m[k] ?? '']));
    if((await saveRoundMember(p)).ok){ before.push(prev); Object.assign(m, p); } else patchFail++;
  }
  up.done = { ids: atts.map(a => a.id), before, stamp };
  up.plan = planUpload(up.files, ctxOf(r));
  up.msg = `기록 ${atts.length}건을 올렸어요${patchFail ? ` · 명단 줄 ${patchFail}곳은 다음 연락일·끝냄을 저장 못 함` : ''}`;
  trackAction('add', '컨택 TM 엑셀 올림', r.name, `«${escapeHtml(r.name)}»에 TM 작업 엑셀 ${up.files.length}개에서 기록 ${atts.length}건을 올렸어요 (${stamp})`);
  window.renderCrm?.(); renderRoundNav();
}

/* 묶음 되돌리기 — 출처(source = «xlsx:올린 시각»)로 이 차수의 그 묶음 기록을 골라 기존 삭제(deleteAttempt)로 지운다.
   SOURCE_COL을 끄면 방금 올린 묶음만(화면이 기억한 id). 명단 줄 다음 연락일·끝냄은 방금 올린 묶음일 때만 올리기 전으로 돌린다 */
const batches = (rid) => {
  const by = new Map();
  CONTACT_ATTEMPTS.forEach(a => { if(a.round_id === rid && String(a.source || '').startsWith('xlsx:')) by.set(a.source, (by.get(a.source) || 0) + 1); });
  return [...by.entries()].sort((a, b) => b[0].localeCompare(a[0]));
};
export async function tmUploadUndo(tag){
  if(!up) return;
  const justNow = up.done && (!tag || tag === sourceTag(up.done.stamp));
  const ids = SOURCE_COL && tag ? CONTACT_ATTEMPTS.filter(a => a.round_id === up.rid && a.source === tag).map(a => a.id) : (up.done?.ids || []);
  /* 명단 줄 끝냄·다음 연락일은 «방금 올린» 묶음만 올리기 전으로 돌린다 — 그 전 값은 화면에만 있다(서버에 남지 않음). 다른 때 올린 묶음은 안내만(12-14 리뷰 🟡3) */
  const tail = justNow ? '' : '\n\n※ 창을 다시 연 뒤 되돌리면 명단 줄의 끝냄·다음 연락일은 그대로예요 — 카드에서 다시 정해 주세요.';
  if(!ids.length || !confirm(`${tag ? `«${tag.slice(5)}» 묶음` : '방금 올린'} 기록 ${ids.length}건을 지울까요?\n\n올린 뒤 화면에서 메모를 고친 기록도 함께 지워져요.${tail}`)) return;
  let fail = 0;
  for(const id of ids){
    const res = await deleteAttempt(id);
    if(!res.ok){ fail++; continue; }
    const i = CONTACT_ATTEMPTS.findIndex(a => a.id === id);
    if(i >= 0) CONTACT_ATTEMPTS.splice(i, 1);
  }
  if(justNow) for(const prev of up.done.before){
    const m = ROUND_MEMBERS.find(y => y.id === prev.id);
    if(m && (await saveRoundMember(prev)).ok) Object.assign(m, prev);
  }
  if(justNow) up.done = null;
  if(up.files.length) up.plan = planUpload(up.files, ctxOf(roundById(up.rid)));
  up.msg = fail ? `${ids.length - fail}건 지움 · ${fail}건은 못 지웠어요` : `${ids.length}건을 지웠어요`;
  window.renderCrm?.(); renderRoundNav();
  render();
}

function render(){
  if(!up) return;
  const r = roundById(up.rid);
  let el = document.getElementById('tm-upload');
  if(!el){
    el = document.createElement('div');
    el.id = 'tm-upload';
    el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:1001;display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto';
    el.addEventListener('mousedown', e => { if(e.target === el) close(); });
    document.body.appendChild(el);
  }
  const p = up.plan;
  const lab = (k) => REACTIONS[k]?.label || k;
  const chips = (o, f = (k) => k) => Object.entries(o || {}).map(([k, n]) => `<span class="pill p-gray">${escapeHtml(f(k))} ${n}</span>`).join(' ') || '<span style="color:var(--i4)">없음</span>';
  const where = (list) => {
    const by = new Map();
    list.forEach(x => { const k = `${x.file} — ${x.why}`; if(!by.has(k)) by.set(k, []); by.get(k).push(x.row); });
    return [...by.entries()].map(([k, rows]) => `<div>${escapeHtml(k)}: ${rows.length}줄 <span style="color:var(--i4)">(행 ${rows.slice(0, 20).join(', ')}${rows.length > 20 ? ' …' : ''})</span></div>`).join('');
  };
  const stat = (label, n, color = '') => `<div class="stat-card"><div style="font-size:var(--fs-11);color:var(--i4)">${label}</div><div style="font-size:var(--fs-15);font-weight:700${color ? `;color:${color}` : ''}">${n}</div></div>`;
  el.innerHTML = `<div style="background:var(--W);border-radius:var(--rl);width:100%;max-width:720px;padding:18px 20px;box-shadow:var(--shl)">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
      <div style="font-size:var(--fs-15);font-weight:700">TM 작업 엑셀 올리기</div>
      <span class="pill p-gray">${escapeHtml(r?.name || '')}</span>
      <button class="btn bs" style="margin-left:auto" onclick="closeTmUpload()">닫기</button>
    </div>
    <div style="font-size:var(--fs-11_5);color:var(--i3);margin-bottom:10px">«TM 작업 엑셀 받기»로 받은 파일을 여러 개 한 번에 고르세요. 결과 열(긍정·보류·부정·부재중) 중 하나에 1 — 비면 건너뛰고, 1이 둘 이상이거나 1이 아닌 값은 오류예요(옛 «결과» 칸 파일도 올라가요). 같은 기록(기업·통화일시·통화한 사람·결과)은 한 번만 들어가요 — 메모만 달라도 건너뛰어요. <b>오류 줄은 올라가지 않아요</b> — 나머지만 올라가요. ${escapeHtml(WRONGNUM_RULE)}<br>엑셀로 올린 기록은 «통화한 사람» 이름으로만 남아 «오늘 TM 결과 › 내 기록만»·화면 «내 기록 N건»에는 안 잡혀요 — «전체 담당자»로 받으세요.</div>
    ${SOURCE_COL && batches(up.rid).length ? `<div style="font-size:var(--fs-11_5);color:var(--i3);margin-bottom:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center"><b>올린 묶음</b>${batches(up.rid).map(([t, n]) => `<button class="btn bs" onclick="tmUploadUndo('${escapeHtml(t)}')" title="이 묶음 기록을 지워요">${escapeHtml(t.slice(5))} · ${n}건 되돌리기</button>`).join('')}</div>` : ''}
    <label class="btn bs bp">파일 고르기 (여러 개)<input type="file" accept=".xlsx" multiple style="display:none" onchange="tmUploadPick(this)"></label>
    ${up.msg && !p ? `<div style="margin-top:8px;font-size:var(--fs-11_5);color:var(--g)">${escapeHtml(up.msg)}</div>` : ''}
    ${p ? `
    <div class="stat-grid" style="margin-top:12px">
      ${stat('파일', p.files)}${stat('읽은 줄', p.rows)}${stat('올릴 기록', p.ok.length, 'var(--g)')}${stat('오류', p.errors.length, p.errors.length ? 'var(--re)' : '')}${stat('건너뜀(결과 빔)', p.skipped.length)}${stat('이미 있음', p.dup.length)}${stat('메모만 다른 중복', p.dupMemo.length, p.dupMemo.length ? 'var(--am)' : '')}
    </div>
    <div style="font-size:var(--fs-12);margin-top:10px;line-height:1.9">
      <div><b>결과별</b> ${chips(p.counts.byResult, lab)}</div>
      <div><b>통화한 사람별</b> ${chips(p.counts.byCaller)}</div>
    </div>
    ${p.errors.length ? `<div id="tmu-err" style="margin-top:10px;font-size:var(--fs-11_5);color:var(--re);line-height:1.7"><b>오류 ${p.errors.length}줄은 올라가지 않아요 — 엑셀에서 고친 뒤 다시 고르세요</b>${where(p.errors)}</div>` : ''}
    ${p.dupMemo.length ? `<div id="tmu-dupmemo" style="margin-top:8px;font-size:var(--fs-11_5);color:var(--am);line-height:1.7"><b>메모만 다른 중복 ${p.dupMemo.length}건 — 건너뜁니다</b> (같은 기업·통화일시·통화한 사람·결과가 이미 있어요. 이미 있는 메모는 바꾸지 않아요 — 메모를 고치려면 화면에서 그 기록을 고치세요)${where(p.dupMemo)}</div>` : ''}
    ${p.dup.length ? `<div style="margin-top:8px;font-size:var(--fs-11_5);color:var(--i3);line-height:1.7"><b>이미 있음</b>${where(p.dup)}</div>` : ''}
    <div style="display:flex;align-items:center;gap:8px;margin-top:14px">
      <button id="tmu-go" class="btn bp" onclick="tmUploadCommit()"${p.ok.length && !committing ? '' : ' disabled'}>${committing ? '올리는 중…' : `올리기 (${p.ok.length}건)`}</button>
      ${up.done ? `<button class="btn bs" onclick="tmUploadUndo(${SOURCE_COL ? `'${escapeHtml(sourceTag(up.done.stamp))}'` : ''})">이 묶음 되돌리기 (${up.done.ids.length}건)</button>` : ''}
      <span style="font-size:var(--fs-11_5);color:var(--g)">${escapeHtml(up.msg || '')}</span>
    </div>` : ''}
  </div>`;
}

Object.assign(window, { exportTmSheet, openTmUpload, closeTmUpload: close, tmUploadPick, tmUploadCommit, tmUploadUndo });
