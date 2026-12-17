/* ══════════════════════════════════════════════════════════════
   features/companies/co-add-contact.js — 기업DB 상세에서 «담당자 추가» (2026-12-17)

   기업을 고른 채로 그 기업 담당자를 넣는다. 새 창을 만들지 않고 «사람 고르기» 창
   (features/mdb/person-picker.js)을 새로 만들기 칸으로 바로 연다 — 입력 칸도, 저장 길도 같다
   (api/contacts.js → routes/contacts.js → contactUpserter: 16자리 id·기업DB 연결).
   담당자의 정본은 마스터DB(contacts) 한 곳이다. 기업 쪽에 따로 적어 두는 자리는 없다 —
   기업 상세의 «담당자» 탭은 contacts를 org_id로 모아 보여 줄 뿐이다(domain/co-db.js).

   - 소속 칸은 묻지 않는다. 이 기업의 org_id·이름으로 넣는다(다른 기업이 새로 생기지 않는다).
   - 같은 사람 기준은 다른 «추가»와 같은 한 가지(메일+이름 → 전화+이름 → 이름+소속, contactUpserter).
     메일·전화가 맞으면 묻지 않고 그 사람에 잇고, 이 기업에 이름만 같은 사람이 있으면 저장 전에
     «같은 사람인가요?»로 묻는다(«같은 사람(정보 보충)» / «다른 사람(새로 추가)») — person-picker.js 머리 설명.
   - 단추는 기업 정보 줄(co-detail.js)의 «＋ 담당자 추가» 하나다. «담당자» 탭 위에는 두지 않는다(2026-12-17).
═══════════════════════════════════════════════════════════════ */
import { CO_DB, selCo, setCoTab } from '../../state.js';
import { buildCoDB } from '../../domain/co-db.js';
import { trackAction } from '../../core/audit-log.js';
import { escapeHtml } from '../../utils.js';
import { openPersonPicker } from '../mdb/person-picker.js';

const s = (v) => String(v ?? '').trim();
const CO_CONTACT_TAB = 2;   // 기업 상세 하위 탭 차례 — 행사 참여 이력·거래·담당자·요약 (co-detail.js)

export function openCoContactAdd(key){
  const co = CO_DB.find((x) => x.key === key);
  if(!co){ alert('기업을 찾지 못했어요. 목록에서 다시 골라 주세요.'); return; }
  const name = s(co.nameKo) || s(co.nameEn) || '(이름 없음)';
  openPersonPicker({
    title: '담당자 추가',
    sub: `${escapeHtml(name)} — 이 기업 담당자로 마스터DB에 넣어요`,
    startNew: true,
    fixedOrg: { id: co.key, nameKo: co.nameKo, nameEn: co.nameEn },
    scopeOrg: { org_id: co.key, name },
    source: `기업DB 담당자 추가 · ${name}`,
    newDefaults: { cat: 'attendee' },
    pickLabel: '추가',
    onPick: (c, extra) => afterAdd(co.key, name, c, extra),
  });
}

function afterAdd(key, orgNm, c, extra = {}){
  const who = s(c.nameKo) || s(c.nameEn) || String(c.id);
  if(extra.created){
    trackAction('add', '연락처 추가', who, `${escapeHtml(who)} / ${escapeHtml(orgNm)} 추가 — 기업DB «담당자 추가»에서`,
      { kind: 'contact', id: c.id });
  }
  buildCoDB();
  /* 보던 기업이 그대로면 «담당자» 탭으로 넘겨 방금 넣은 사람을 보여 준다 */
  if(selCo === key){
    const co = CO_DB.find((x) => x.key === key);
    if(co){ setCoTab(CO_CONTACT_TAB); window.renderCoDetail(co); }
  }
  window.renderMDB?.();
  return true;
}

window.openCoContactAdd = openCoContactAdd;
