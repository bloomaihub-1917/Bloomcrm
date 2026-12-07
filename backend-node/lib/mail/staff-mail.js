/* ══════════════════════════════════════════════════════════════
   staff-mail.js — 직원이 회사 계정(@13100m.net)으로 보낸 메일의 상대 찾기

   직원이 회사 계정으로 기업에 메일을 보내며 행사 공식 계정(예: eventkoreabiz@gmail.com)을
   참조로 걸면, 행사 받은메일함에는 «보낸 사람 = 직원»인 메일이 들어온다. 보낸 사람으로는
   아무도 못 찾아 «주인 없는 메일»에 쌓였다(2026-12 EVK 대기 150건 중 99건).
   이런 메일은 받는 사람(To)이 상대다 — To에서 먼저, 없으면 참조(Cc)에서 찾는다.
   우리(직원)·행사 메일함·주최사 주소는 상대가 아니다.

   자동으로 붙이는 것은 «상대가 한 곳으로 정해질 때»만이다.
     - To(또는 Cc)에 아는 주소가 한 곳(연사 1명·참가사 1곳)이고, 다른 회사 주소가 섞이지 않았을 때 → 붙임
     - 아는 상대가 둘 이상이거나, 아는 상대 말고 다른 도메인 주소가 같이 있으면 → «여러 곳» (사람이 고름)
     - 바깥 주소가 하나도 없으면 → 받는 사람을 숨은참조(BCC)로 보냈다 (사람이 고름)
     - 바깥 주소는 있는데 이 행사 연사·참가사가 아니면 → «모르는 주소» (사람이 고름)
═══════════════════════════════════════════════════════════════ */
const { isOurs, domainOf } = require('../../routes/mail-forward');
const { FREE_MAIL } = require('../../routes/mail-suggest');   // 무료 메일 도메인(screen.js와 같은 목록, DB를 안 부르는 쪽)

const norm = (v) => String(v || '').trim().toLowerCase();

/* imapflow envelope 주소 목록 → [{ name, addr }] */
const envAddrs = (list) => (list || []).map((a) => ({ name: String(a.name || '').trim(), addr: norm(a.address) })).filter((a) => a.addr);

/* 저장 칸(to_addrs·cc_addrs, JSON 글자) ↔ 배열 */
const packAddrs = (list) => (list && list.length ? JSON.stringify(list.map((a) => ({ name: a.name || '', addr: norm(a.addr) }))) : null);
function unpackAddrs(v) {
  if (!v) return [];
  try { const a = JSON.parse(v); return Array.isArray(a) ? a.filter((x) => x && x.addr).map((x) => ({ name: x.name || '', addr: norm(x.addr) })) : []; }
  catch { return String(v).split(/[,;\s]+/).filter((x) => x.includes('@')).map((addr) => ({ name: '', addr: norm(addr) })); }
}

/* 직원이 보낸 메일인가 — 우리 도메인 발신. 행사 메일함 자기 주소(우리 도메인 메일함)는 뺀다 */
const isStaffFrom = (from, self = new Set()) => !!from && isOurs(from) && !self.has(norm(from));

/* 상대 후보 — 우리·행사 메일함·주최사 주소를 뺀 바깥 주소 */
const outsiders = (list, { self = new Set(), hostDomains = [] } = {}) =>
  (list || []).filter((a) => a && a.addr && !isOurs(a.addr) && !self.has(a.addr) && !hostDomains.includes(domainOf(a.addr)));

/* 받는 사람(To) → 참조(Cc) 순으로 상대를 정한다.
   byMail: Map(주소 → { t, id }) — sync-inbox와 같은 «이 행사 연사·참가사 주소» 지도
   돌려줌: { who, addr, from:'to'|'cc' } 또는 { who:null, why:'multi'|'bcc'|'unknown', addrs } */
function matchStaffMail({ to = [], cc = [] }, byMail, opt = {}) {
  const tryList = (list) => {
    const out = outsiders(list, opt);
    if (!out.length) return { none: true, out };
    const hits = out.map((a) => ({ a, who: byMail.get(a.addr) })).filter((x) => x.who);
    const owners = [...new Map(hits.map((h) => [`${h.who.t}:${h.who.id}`, h.who])).values()];
    if (owners.length > 1) return { why: 'multi', out };
    if (!owners.length) return { why: 'unknown', out };
    // 아는 상대 말고 다른 회사 도메인이 같이 있으면 «여러 곳»으로 본다 — 같은 회사 동료는 같은 도메인.
    // gmail·naver 같은 무료 메일은 도메인이 같아도 같은 회사가 아니다 — 모르는 무료 메일 주소가 섞이면 «여러 곳»
    const known = new Set(hits.map((h) => domainOf(h.a.addr)).filter((d) => !FREE_MAIL.has(d)));
    const other = out.filter((a) => !byMail.get(a.addr) && !known.has(domainOf(a.addr)));
    if (other.length) return { why: 'multi', out };
    return { who: owners[0], addr: hits[0].a.addr, out };
  };
  const t = tryList(to);
  if (t.who) return { who: t.who, addr: t.addr, from: 'to' };
  if (t.why === 'multi') return { who: null, why: 'multi', addrs: t.out };
  // To에 아는 상대가 없을 때만 Cc를 본다. To에 모르는 바깥 주소가 있으면 Cc의 아는 주소로 붙이지 않는다 — 그 모르는 쪽이 진짜 상대일 수 있다
  if (!t.none) return { who: null, why: 'unknown', addrs: t.out };
  const c = tryList(cc);
  if (c.who) return { who: c.who, addr: c.addr, from: 'cc' };
  if (c.none) return { who: null, why: 'bcc', addrs: [] };
  return { who: null, why: c.why, addrs: c.out };
}

/* 주인 없는 메일 한 줄의 «상대 주소» — 직원 발신이면 받는 사람(없으면 참조)의 첫 바깥 주소, 아니면 보낸 사람 */
function counterOf(row, opt = {}) {
  if (!isOurs(row.from_addr)) return { addr: norm(row.from_addr), name: row.from_name || '', staff: false };
  const out = outsiders([...unpackAddrs(row.to_addrs), ...unpackAddrs(row.cc_addrs)], opt);
  return { addr: out[0] ? out[0].addr : '', name: out[0] ? out[0].name : '', staff: true, addrs: out.map((a) => a.addr) };
}

const WHY_LABEL = { multi: '받는 사람이 여러 곳', bcc: '받는 사람이 안 보임(숨은참조)', unknown: '이 행사 연사·참가사가 아닌 주소' };

module.exports = { envAddrs, packAddrs, unpackAddrs, isStaffFrom, outsiders, matchStaffMail, counterOf, WHY_LABEL };
