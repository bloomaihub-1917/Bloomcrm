/* 컨택 «AI에게 묻기»·TM 결과 규칙표 — 리뷰에서 고친 것이 되돌아가지 않게(335, 2026-12-13). node --test backend-node/test/contact-ai-ask.test.js
   - 규칙표(js/domain/tm-rules.js judgeTm): 참가 어려움·세텍 안 옴 범위, 지난 예문표 전부
   - 오너 규칙(12-13 «거절은 참여 안 하겠다는 거고»): 거절·불참 + 재연락 말 → 부정 + 메모 제안, 거절 말 없는 «다음 주에 다시»는 부정 아님
   - 엑셀 가져오기 짐작(js/modules/contact-import.js guessReaction — 브라우저 모듈이라 함수 본문만 떼어 돌린다)
   - 같은 기록 판정(tm-rules.js freshAttempts): 같은 날 TM 칸 두 개, 시트가 고쳐진 재가져오기, 규칙 메모만 달라진 재가져오기
   - 화면 가리기(js/domain/ai-mask.js): «님» 붙은 이름·직함은 남기기·지난 예문 10개
   - 서버 한 번 더 가리기(routes/ai.js /contact-advice scrubAsk): 실제 라우터를 가짜 express·Claude·DB로 불러 프롬프트에 들어간 글을 본다
   예문은 모두 지어낸 글이다(실제 고객·통화 아님). DB·Claude API에 닿지 않는다 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const esm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const L = { noanswer: '부재중', hold: '관심 중', negative: '부정', positive: '관심 상', low: '관심 하', bounce: '반송', '': '비움' };

/* ── 1) 규칙표 ── [말, 결과, 규칙 key(없으면 '')] */
const RULE_CASES = [
  // 리뷰 🔴1 — 참가 어려움은 다시 부정, 통화 어려움은 비움
  ['참가 어려움', 'negative', 'hard'],
  ['참가가 어려움', 'negative', 'hard'],
  ['참여 어려움 (예산)', 'negative', 'hard'],
  ['출품 힘듦', 'negative', 'hard'],
  ['참가는 좀 어려울 것 같다', 'negative', 'hard'],
  ['올해는 출전이 어렵다', 'negative', 'hard'],
  ['지금 통화 어려울 것 같다, 오후에 다시', '', ''],
  // 리뷰 🟡3 — 세텍 «안 와서·안 가본·안 가능·안 오프라인·안 올해»는 부정 아님, «안 온다·못 와요·안 나간다·가지 않는다»는 부정
  ['세텍 안내 문자가 안 와서', '', ''],
  ['세텍 안 가본 곳', '', ''],
  ['세텍 참가 신청 안 가능', '', ''],
  ['세텍 안 오프라인 부스', '', ''],
  ['세텍 부스 안 올해는 쉼', '', ''],
  ['세텍에서 하는 건 알겠고 예산이 확정되지 않았다', '', ''],
  ['세텍 안내 메일 받았음', '', ''],
  ['세텍엔 안 온다', 'negative', 'setec'],
  ['세텍까지는 못 와요', 'negative', 'setec'],
  ['세텍 행사엔 안 나간다', 'negative', 'setec'],
  ['세텍엔 가지 않는다', 'negative', 'setec'],
  // 재리뷰2 — 명사형 끝(옴·감·나옴·나감)과 «오네요·오고·갈래요»는 다시 부정
  ['세텍 안 옴', 'negative', 'setec'],
  ['세텍 안옴', 'negative', 'setec'],
  ['세텍 안 감', 'negative', 'setec'],
  ['세텍 안 나옴', 'negative', 'setec'],
  ['세텍 안 나감', 'negative', 'setec'],
  ['세텍 안 오네요', 'negative', 'setec'],
  ['세텍엔 안 오고', 'negative', 'setec'],
  ['세텍엔 안 오고 온라인으로만 본다고 함', 'negative', 'setec'],
  ['세텍엔 안 갈래요', 'negative', 'setec'],
  // 명사형·«오고»를 더해도 계속 비움 — 뒤가 낱말로 이어지면 «세텍 안(안쪽)»이다
  ['세텍 안 오고가는 동선 확인', '', ''],
  ['세텍 안 감독실 위치 문의', '', ''],
  // 지난 예문표(report-build2.md)
  ['대표님께 확인하겠다', '', ''],
  ['거절', 'negative', 'refuse'],
  ['참가 의사 없음', 'negative', 'refuse'],
  ['이번엔 불참, 내년에 다시 연락', 'negative', 'mixed'],   // 예전 비움(판단 안 됨) → 12-13 오너 규칙으로 부정 + 메모
  ['운전 중', 'noanswer', 'driving'],
  ['회의 중', 'noanswer', 'meeting'],
  ['없는 번호', 'noanswer', 'nonum'],
  ['메일 확인하겠다고 함', 'hold', 'review'],
  ['검토하겠습니다', 'hold', 'review'],
  ['보류', 'hold', 'hold'],
  ['엑셀 관심 상', 'hold', 'high'],
  ['참가하겠다', 'hold', 'high'],
  // 12-13 오너 답 — «신청했다·참가 예정»은 관심 상. 엑셀 «관심 상» 글은 그대로 관심 중(12-12)
  ['신청했음', 'positive', 'applied'],
  ['참가 신청 완료', 'positive', 'applied'],
  ['등록했습니다', 'positive', 'applied'],
  ['참가 예정', 'positive', 'applied'],
  ['내년에도 참여 예정', 'positive', 'applied'],
  // 12-13 오너 «거절은 참여 안 하겠다는 것» — 신청 + 부속 프로그램(바이어·상담회·부스 추가 …)만 거절은 관심 상(지난 예문표 report-build6의 신청+거절 줄 전부)
  ['신청 했음 + 바이어 건 거절', 'positive', 'applied'],
  // 12-13 B 리뷰 🔴 — 참가 자체를 거절·불참하면 신청·예정 낱말이 있어도 부정(«참가 예정 없음»은 예전 관심 상)
  ['참가 예정 없음', 'negative', 'refuse'],
  ['참가 예정이 없음', 'negative', 'refuse'],
  ['참여 예정 x', 'negative', 'refuse'],
  ['신청했으나 불참', 'negative', 'refuse'],
  ['참가 예정이었는데 불참하기로 함', 'negative', 'refuse'],
  ['참여 예정 의사 없음', 'negative', 'refuse'],
  ['참가 신청 완료 불참', 'negative', 'refuse'],
  ['등록 완료, 근데 세텍 안 옴', 'negative', 'setec'],
  // 부속 프로그램만 거절은 그대로 관심 상
  ['상담회 참가 예정 없음, 신청은 했음', 'positive', 'applied'],
  // 12-13 B 재리뷰 🟡 — «참가 예정 없음» 속 «참가 예정»은 신청이 아니다. 부속 프로그램 예정 없음 + 신청 말 없음 → 판단 안 됨(예전 관심 상)
  ['바이어 상담회 참가 예정 없음', '', ''],
  ['세미나 참가 예정 없음', '', ''],
  ['부스 추가 참가 예정 없음', '', ''],
  ['상담회 참가 예정 없음, 신청했음', 'positive', 'applied'],
  ['신청했음, 상담회 참가 예정 없음', 'positive', 'applied'],
  // 12-13 배포 뒤 리뷰 🟡 — 맨 «상담»은 통화 상담일 수 있어 부속 프로그램이 아니다(부속 프로그램은 상담회·바이어 상담·매칭).
  // 참가 자체의 «참가 예정 없음»이라 부정(예전 판단 안 됨 — «상담»이 부속 프로그램으로 걸렸다)
  ['상담 후 참가 예정 없음', 'negative', 'refuse'],
  ['전화 상담: 참가 예정 없음', 'negative', 'refuse'],
  // 부속 프로그램이 아닌 거절은 그대로 부정
  ['세미나 불참', 'negative', 'refuse'],
  ['참가 신청했는데 바이어 상담은 거절', 'positive', 'applied'],
  ['참가 예정인데 상담회는 불참', 'positive', 'applied'],
  ['참가 신청 완료했으나 부스 추가는 어렵다', 'positive', 'applied'],
  ['참가 신청 완료, 상담회 참가는 어려움', 'positive', 'applied'],   // 예전 부정(hard)
  ['신청했고 매칭은 원치 않음', 'positive', 'applied'],
  ['신청했지만 내년에 다시 연락', 'positive', 'applied'],           // 거절 말 없음 — 메모 제안도 없음(예전 그대로)
  // 참가 자체를 거절·불참하면 신청이 있어도 부정(예전 관심 상)
  ['신청했지만 불참', 'negative', 'refuse'],
  ['신청했는데 참가 의사 없음', 'negative', 'refuse'],
  // 신청이 없으면 부속 프로그램 거절이라도 예전 그대로 부정
  ['바이어 건은 거절', 'negative', 'refuse'],
  // 메모 글 속 «긍정» — 엑셀 «긍정» 칸과 같이 관심 상(12-13 오너 답). «관심 상» 글은 관심 중 그대로
  ['긍정', 'positive', 'yes'],
  ['반응 긍정적', 'positive', 'yes'],
  ['긍정적으로 검토하겠다', 'hold', 'review'],
  ['참가 안내 드렸음', '', ''],
  ['참가 안내 메일 확인하겠다', 'hold', 'review'],
  ['통화했음 좋았음', '', ''],
];

test('규칙표 judgeTm — 예문마다 결과와 맞은 규칙', async () => {
  const { judgeTm } = await esm('js/domain/tm-rules.js');
  for (const [t, want, rule] of RULE_CASES) {
    const j = judgeTm(t);
    assert.strictEqual(j.reaction, want, `«${t}» → ${L[j.reaction]} (기대 ${L[want]}, 규칙 ${j.rule || '없음'})`);
    assert.strictEqual(j.rule, rule, `«${t}» 규칙 ${j.rule || '없음'} (기대 ${rule || '없음'})`);
  }
  assert.strictEqual(judgeTm('없는 번호').memo, '번호 확인 필요');
  assert.ok(judgeTm('통화했음 좋았음').why, '판단 안 됨에는 이유가 붙는다');
});

/* ── 1-2) 오너 규칙 12-13 «거절은 참여 안 하겠다는 거고» — 거절·불참이 섞이면 재연락 말이 있어도 부정, 재연락 말은 메모로 ──
   [말, 결과, 제안 메모] */
const RECONTACT_CASES = [
  ['이번엔 불참, 내년에 다시 연락', 'negative', '내년에 다시 연락'],
  ['불참이지만 내년에 다시 연락', 'negative', '내년에 다시 연락'],
  ['관심 없음. 다음에 연락 주세요', 'negative', '다음에 연락 주세요'],
  ['거절 — 다음에 연락 주세요', 'negative', '다음에 연락 주세요'],
  ['참가는 어렵고 내년에 다시 연락 달라고 함', 'negative', '내년에 다시 연락 달라고 함'],
  ['참가 어려움, 하반기에 재요청', 'negative', '하반기에 재요청'],
  ['불참. 관람은 함', 'negative', '관람은 함'],
  // 거절·불참 말이 없으면 부정이 아니다(지금처럼 비움 — 엑셀은 예전 짐작)
  ['지금 바빠서 다음 주에 다시', '', ''],
  ['다음에 연락 주세요', '', ''],
  // 신청 + 부속 프로그램만 거절 + 재연락 — 관심 상 + 메모(예전 부정 + 메모)
  ['신청했음, 바이어 건은 거절. 내년에 다시 연락', 'positive', '내년에 다시 연락'],
  ['참가 예정. 상담회는 불참, 다음에 연락 주세요', 'positive', '다음에 연락 주세요'],
  // 참가 자체의 거절은 신청이 있어도 부정 + 메모
  ['신청했지만 불참, 내년에 다시 연락', 'negative', '내년에 다시 연락'],
  // 12-13 B 리뷰 — 참가 거절 예문 + 재연락 → 부정 + 메모
  ['참가 예정 없음, 내년에 다시 연락', 'negative', '내년에 다시 연락'],
  ['신청했으나 불참. 내년에 다시 연락', 'negative', '내년에 다시 연락'],
  ['참가 예정이었는데 불참하기로 함, 다음에 연락 주세요', 'negative', '다음에 연락 주세요'],
  ['참여 예정 의사 없음 — 내년에 다시 연락', 'negative', '내년에 다시 연락'],
  ['참가 신청 완료 불참, 하반기에 재요청', 'negative', '하반기에 재요청'],
  ['등록 완료, 근데 세텍 안 옴. 내년에 다시 연락', 'negative', '내년에 다시 연락'],
  ['세텍 안 옴', 'negative', ''],                                     // 재연락 말 없으면 메모 없음(예전 그대로)
  // 부속 프로그램만 거절 + 재연락 → 관심 상 + 메모(spec-build7 그대로)
  ['참가 예정인데 상담회는 불참, 내년에 다시 연락', 'positive', '내년에 다시 연락'],
];
test('오너 규칙 — 거절·불참 + 재연락은 부정 + 메모 제안, 거절 말 없는 «다음 주에 다시»는 부정 아님', async () => {
  const { judgeTm, tmRulesForAi, sameAttemptKey } = await esm('js/domain/tm-rules.js');
  for (const [t, want, memo] of RECONTACT_CASES) {
    const j = judgeTm(t);
    assert.strictEqual(j.reaction, want, `«${t}» → ${L[j.reaction]} (기대 ${L[want]}, 규칙 ${j.rule || '없음'})`);
    assert.strictEqual(j.memo, memo, `«${t}» 메모 «${j.memo}» (기대 «${memo}»)`);
    if (want) assert.strictEqual(j.why, '', `«${t}» 결과가 있으면 판단 안 됨 이유는 없다`);
    assert.ok(!memo || t.includes(memo), '제안 메모는 원래 글의 한 토막 그대로');
  }
  // AI로 보내는 표 — 메모는 글자만(함수 아님), 재연락 줄은 부정 + 설명
  const ai = tmRulesForAi();
  assert.ok(ai.every((r) => typeof r.memo === 'string'), 'tmRulesForAi 메모는 글자');
  const mixed = ai.find((r) => /재연락/.test(r.say));
  assert.ok(mixed && mixed.result === 'negative' && /메모/.test(mixed.note), JSON.stringify(mixed));
  assert.ok(!ai.some((r) => r.result === ''), '규칙표에 «판단 안 됨» 줄이 남지 않는다(맞는 줄이 없을 때만 비움)');
  // 같은 기록 키 — 규칙 메모(번호 확인 필요) 떼기는 그대로
  assert.strictEqual(sameAttemptKey({ at: 'd', note: '없는 번호 · 번호 확인 필요' }), 'd|TM|없는 번호');
});

/* ── 2) 엑셀 가져오기 짐작 — 규칙표 → 폴백(부재·반송·규칙표 isRefusal·기본 관심 중) ── */
const IMPORT_CASES = [
  ['참가 안내 드렸음', 'hold'],
  ['참가 안내 메일 확인하겠다', 'hold'],
  ['지금 통화 어려울 것 같다, 오후에 다시', 'noanswer'],
  ['대표님께 확인하겠다', 'hold'],
  ['세텍에서 하는 건 알겠고 예산이 확정되지 않았다', 'hold'],
  ['세텍 안내 문자가 안 와서', 'hold'],
  ['이번엔 불참, 내년에 다시 연락', 'negative'],      // 규칙표가 바로 부정(12-13 오너 규칙) — 예전엔 폴백 REFUSE 한 줄이 부정
  ['지금 바빠서 다음 주에 다시', 'hold'],              // 거절 말 없음 — 부정 아님(예전 짐작 그대로)
  ['참가 어려움', 'negative'],
  ['부재', 'noanswer'],
  ['반송됨', 'bounce'],
  ['거절', 'negative'],
  ['없는 번호', 'noanswer'],
  ['완료', 'hold'],
  ['신청했음', 'positive'],                            // 12-13 오너 답 — 규칙표 applied가 관심 상
  ['참가 예정', 'positive'],
  ['신청했음, 바이어 건은 거절. 내년에 다시 연락', 'positive'],   // 예전 부정
  ['신청했지만 불참', 'negative'],                    // 예전 관심 상
  ['긍정', 'positive'],                               // 예전 관심 중
  ['통화했음 좋았음', 'hold'],
  // 12-13 리드 결정 — 부속 프로그램만 «참가 예정 없음»은 가져오기에서도 부정이 아니라 기본값(관심 중). 예전 부정(폴백 REFUSE)
  ['바이어 상담회 참가 예정 없음', 'hold'],
  ['세미나 참가 예정 없음', 'hold'],
  ['부스 추가 참가 예정 없음', 'hold'],
  // 맨 «상담»(통화 상담)은 부속 프로그램이 아니다 — 참가 자체의 «참가 예정 없음»이라 부정(예전 관심 중)
  ['상담 후 참가 예정 없음', 'negative'],
  ['전화 상담: 참가 예정 없음', 'negative'],
  ['신청했음, 상담회 참가 예정 없음', 'positive'],
  // 부속 프로그램이라도 다른 거절 말·참가 자체의 «예정 없음»은 그대로 부정
  ['바이어 건은 거절', 'negative'],
  ['세미나 불참', 'negative'],
  ['참가 예정 없음', 'negative'],
];
test('엑셀 가져오기 guessReaction — 따로 노는 긍정·거절 짐작 없이 규칙표와 같은 판단', async () => {
  const rules = await esm('js/domain/tm-rules.js');
  const src = fs.readFileSync(path.join(ROOT, 'js/modules/contact-import.js'), 'utf8');
  const fn = src.match(/function guessReaction\(t\)\{[\s\S]*?\n\}/);
  assert.ok(fn, 'contact-import.js에서 guessReaction을 찾지 못함');
  // eslint-disable-next-line no-new-func
  const guessReaction = new Function('judgeTm', 'isRefusal', `${fn[0]}\nreturn guessReaction;`)(rules.judgeTm, rules.isRefusal);
  for (const [t, want] of IMPORT_CASES) assert.strictEqual(guessReaction(t), want, `«${t}» → ${L[guessReaction(t)]} (기대 ${L[want]})`);
  // 폴백에 규칙표와 따로 노는 거절·긍정 정규식이 다시 생기지 않게
  assert.ok(!/return 'positive'/.test(fn[0]), 'guessReaction 폴백이 관심 상(positive)을 내면 안 된다');
  assert.strictEqual((fn[0].match(/return 'negative'/g) || []).length, 1, '부정은 규칙표 isRefusal 한 줄에서만');
  assert.ok(/isRefusal\(s\)/.test(fn[0]) && !/REFUSE\.test/.test(fn[0]), '폴백 거절은 규칙표 isRefusal로(REFUSE를 따로 보지 않는다)');
});
test('엑셀 결과 칸 — «긍정» 칸은 관심 상, «관심 상» 칸은 관심 중(12-13·12-12 오너 답)', async () => {
  const { EXCEL_RESULT_COLS } = await esm('js/domain/tm-rules.js');
  const col = (h) => EXCEL_RESULT_COLS.find(([, re]) => re.test(h))?.[2];
  assert.strictEqual(col('긍정'), 'positive');
  assert.strictEqual(col('관심상'), 'hold');
  assert.strictEqual(col('관심중'), 'hold');
});
test('엑셀 가져오기 ruleMemo — 재연락 말은 원래 메모에 이미 있으니 메모를 그대로 둔다', async () => {
  const { judgeTm } = await esm('js/domain/tm-rules.js');
  const src = fs.readFileSync(path.join(ROOT, 'js/modules/contact-import.js'), 'utf8');
  const fn = src.match(/const ruleMemo = [^\n]*/);
  assert.ok(fn, 'contact-import.js에서 ruleMemo를 찾지 못함');
  // eslint-disable-next-line no-new-func
  const ruleMemo = new Function('judgeTm', `${fn[0]}\nreturn ruleMemo;`)(judgeTm);
  for (const t of ['이번엔 불참, 내년에 다시 연락', '관심 없음. 다음에 연락 주세요', '불참. 관람은 함']) {
    assert.strictEqual(ruleMemo(t, t), t, `«${t}» 메모가 바뀜`);
    assert.strictEqual(ruleMemo(t, `부스> ${t}`), `부스> ${t}`);
  }
  assert.strictEqual(ruleMemo('없는 번호', '없는 번호'), '없는 번호 · 번호 확인 필요', '«번호 확인 필요»는 그대로 붙는다');
});

/* ── 3) 같은 기록 판정 ── */
test('같은 기록 — (a) 같은 파일 안 같은 날 TM 칸 두 개(부재중 → 관심 중)는 둘 다 들어간다', async () => {
  const { freshAttempts } = await esm('js/domain/tm-rules.js');
  const file = [
    { at: '2026-12-01 00:00', channel: 'TM', reaction: 'noanswer', note: '' },
    { at: '2026-12-01 00:00', channel: 'TM', reaction: 'hold', note: '' },
  ];
  const got = freshAttempts([], file);
  assert.deepStrictEqual(got.map((x) => x.reaction), ['noanswer', 'hold']);
  // 같은 파일을 그대로 다시 가져오면 0건
  assert.strictEqual(freshAttempts(got, file).length, 0);
});
test('같은 기록 — (b) 시트가 고쳐져 같은 날 결과가 바뀐 파일을 다시 가져오면 새 결과가 들어간다', async () => {
  const { freshAttempts } = await esm('js/domain/tm-rules.js');
  const before = [{ at: '2026-12-01 00:00', channel: 'TM', reaction: 'noanswer', note: '' }];
  const after = [{ at: '2026-12-01 00:00', channel: 'TM', reaction: 'negative', note: '' }];
  assert.deepStrictEqual(freshAttempts(before, after).map((x) => x.reaction), ['negative']);
});
test('같은 기록 — 규칙 메모만 달라진 재가져오기는 두 번 들어가지 않는다', async () => {
  const { freshAttempts } = await esm('js/domain/tm-rules.js');
  // 규칙표 전(04cac57 전)에 넣은 기록: 없는 번호 → 번호 오류, 메모 원문
  const old = [{ at: '2026-12-01 10:00', channel: 'TM', reaction: 'wrongnum', note: 'TM1> 없는 번호' },
    { at: '2026-12-02 00:00', channel: 'TM', reaction: 'positive', note: '참가 신청 완료' }];
  const again = [{ at: '2026-12-01 10:00', channel: 'TM', reaction: 'noanswer', note: 'TM1> 없는 번호 · 번호 확인 필요' },
    { at: '2026-12-02 00:00', channel: 'TM', reaction: 'hold', note: '참가 신청 완료' }];
  assert.strictEqual(freshAttempts(old, again).length, 0);
  // 메모가 다르면 다른 기록, 채널이 다르면 다른 기록
  assert.strictEqual(freshAttempts(old, [{ at: '2026-12-01 10:00', channel: 'TM', reaction: 'noanswer', note: 'TM1> 운전 중' }]).length, 1);
  assert.strictEqual(freshAttempts(old, [{ at: '2026-12-01 10:00', channel: 'DM', reaction: 'sent', note: 'TM1> 없는 번호' }]).length, 1);
});

/* ── 4) 화면 가리기 ── */
const CTX = { people: [{ nameKo: '가상철', nameEn: 'Sangchul Ga' }, { nameKo: '나예림' }, { nameEn: 'Tom Fakeson' }],
  orgNames: ['(주)가나다전자', 'Ganada Electronics Co., Ltd.', '가나다전기'] };
/* [글, 남으면 안 되는 값] */
const MASK_CASES = [
  ['가상철 과장 통화함. 올해 2부스 생각 중. 다음 주 대표님 결재. 앞으로는 홍길동 대리(010-0000-1111)가 실무 맡음. 전기 2kW.', ['가상철', '홍길동', '010-0000-1111']],
  ['상철 과장님 운전 중이라 다시 연락 달라고 함. 휴대폰 01099998888', ['상철', '01099998888']],
  ['예림 씨가 메일 확인하겠다고 함 — yerim.na@ganada-fake.co.kr 로 보내 달라', ['예림', 'yerim.na@ganada-fake.co.kr']],
  ['가나다 전자 대표번호 02-1234-5678 말고 내선 02)987-6543 으로', ['가나다 전자', '02-1234-5678', '02)987-6543']],
  ['Ganada Electronics 쪽 Tom Fakeson said they will review. Mr. Brown handles booth. +82 10 2222 3333', ['Ganada Electronics', 'Tom Fakeson', 'Brown', '+82 10 2222 3333']],
  ['김영수 팀장님 회의 중. 오후 3시에 다시. 직통 010.3333.4444', ['김영수', '010.3333.4444']],
  ['보류. 예산 3,000만 원 정도, 12/16(수) 다시 통화. 담당 박 차장 010 5555 6666', ['010 5555 6666']],
  ['없는 번호 — 0311234567 확인 필요. 가나다전기 총무팀 이수진 주임에게 전달', ['0311234567', '가나다전기', '이수진']],
  ['나예림 대리 휴가, 대신 최민호 사원이 받음 minho@ganada-fake.co.kr / 010-7777-8888', ['나예림', '최민호', 'minho@ganada-fake.co.kr', '010-7777-8888']],
  ['(주)가나다전자 시절부터 거래. 세텍에는 안 온다고 함. 오세진 부장 010-1212-3434', ['가나다전자', '오세진', '010-1212-3434']],
  // «님» 꼴(리뷰 🔴1, 74a2567)
  ['김철수님이 부스 2개 검토한다고 함', ['김철수']],
  ['박민수 님과 통화, 다음 주에 다시', ['박민수']],
  ['대표님께 확인하고 연락 준다고 함 — 실무는 이영희님', ['이영희']],
  ['남궁민수님 휴가, 대신 최지원 님이 받음', ['남궁민수', '최지원']],
  ['나예림님이 메일 확인하겠다고 함', ['나예림']],
];
/* 가리면 안 되는 말 */
const KEEP_CASES = [
  ['대표님께 확인하겠다고 함', ['대표님께']],
  ['팀장님 회의 중, 사장님은 출장', ['팀장님', '사장님']],
  ['고객님 응대 중이라 담당자님 연결 어렵다고 함', ['고객님', '담당자님']],
  ['선생님·교수님 일정 확인 후 회신', ['선생님', '교수님']],
  ['12/16(수) 2부스, 예산 3,000만 원, 전기 2kW', ['12/16', '2부스', '3,000만', '2kW']],
];
test('화면 가리기 maskForAi — 이름·번호·메일·회사·«님» 이름이 남지 않는다', async () => {
  const { maskForAi, leftovers, unmask } = await esm('js/domain/ai-mask.js');
  for (const [t, must] of MASK_CASES) {
    const r = maskForAi(t, CTX);
    for (const v of must) assert.ok(!r.masked.includes(v), `«${v}»가 남음: ${r.masked}`);
    assert.deepStrictEqual(leftovers(r.masked), [], `경고가 남음: ${r.masked}`);
    assert.ok(unmask(r.masked, r.map).length > 0);
  }
});
test('화면 가리기 — 직함·이름 아닌 말·날짜·금액은 그대로 둔다', async () => {
  const { maskForAi, leftovers } = await esm('js/domain/ai-mask.js');
  for (const [t, keep] of KEEP_CASES) {
    const r = maskForAi(t, CTX);
    for (const v of keep) assert.ok(r.masked.includes(v), `«${v}»를 가림: ${r.masked}`);
    assert.deepStrictEqual(leftovers(r.masked), [], `잘못 경고: ${r.masked}`);
  }
});
test('화면 가리기 — 앞말에 붙어 못 가린 «…님» 이름은 leftovers가 잡아 보내기를 막는다', async () => {
  const { maskForAi, leftovers } = await esm('js/domain/ai-mask.js');
  const r = maskForAi('통화한김철수님 말로는 예산 미정', CTX);
  assert.ok(leftovers(r.masked).some((x) => x.includes('김철수')), `경고 없음: ${r.masked}`);
});

/* ── 5) 서버 한 번 더 가리기 — 실제 routes/ai.js /contact-advice ── */
test('서버 /contact-advice — 프롬프트에 «님»·직함 붙은 이름·번호·메일이 남지 않고, 직함은 남는다', async () => {
  const prompts = [];
  class APIError extends Error {}
  class FakeAnthropic { constructor() { this.beta = { messages: { create: async (args) => {
    prompts.push(String(args.messages[0].content));
    return { model: 'mock', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify({ summary: '', caution: '', proposals: [] }) }] };
  } } }; } }
  Object.assign(FakeAnthropic, { APIError, APIConnectionTimeoutError: class extends APIError {}, RateLimitError: class extends APIError {}, AuthenticationError: class extends APIError {} });
  const routes = {};
  const fakeExpress = { Router: () => {
    const r = {}; ['get', 'post', 'put', 'delete', 'use'].forEach((m) => { r[m] = (p, ...h) => { routes[`${m} ${p}`] = h[h.length - 1]; }; });
    return r;
  } };
  const fakePool = { query: async (sql) => (/COUNT\(\*\)/.test(sql) ? { rows: [{ n: 0 }] } : { rows: [] }) };
  const orig = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'express') return fakeExpress;
    if (req === '@anthropic-ai/sdk') return FakeAnthropic;
    if (req === '../db/pool' && parent && /routes[\\/]ai\.js$/.test(parent.filename)) return fakePool;
    return orig.apply(this, arguments);
  };
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test-key';
  try {
    delete require.cache[require.resolve('../routes/ai.js')];
    require('../routes/ai.js');
    const handler = routes['post /contact-advice'];
    assert.ok(handler, '/contact-advice 라우트가 없음');
    const call = (text) => new Promise((resolve) => {
      const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ code: this.statusCode, body: b }); } };
      handler({ body: { text, today: '2026-12-13', channel: 'TM', reactions: [{ key: 'hold', label: '관심 중' }], rules: [], state: 'todo', people: [], masks: [] }, user: {} }, res);
    });
    const r = await call('김철수님이 검토하겠다고 함. 박민수 님과도 통화. 대표님께 확인 후 연락. 고객님 응대 중. 이영희 과장님 휴가. 01012345678 fake@x.kr');
    assert.strictEqual(r.code, 200, JSON.stringify(r.body));
    const sent = prompts.at(-1).split('통화한 내용:\n')[1] || '';
    for (const v of ['김철수', '박민수', '이영희', '01012345678', 'fake@x.kr']) assert.ok(!sent.includes(v), `서버 프롬프트에 «${v}»: ${sent}`);
    for (const v of ['대표님께', '고객님', '과장님']) assert.ok(sent.includes(v), `직함·이름 아닌 말을 가림 «${v}»: ${sent}`);
    // 오너 규칙(12-13) — 프롬프트가 «거절·불참 + 재연락 → 부정, 재연락 말은 메모»를 말한다
    const head = prompts.at(-1).split('통화한 내용:')[0];
    assert.ok(/재연락 말이 섞여도 negative/.test(head) && /memo 줄에 그대로/.test(head), '프롬프트에 오너 규칙 문구가 없음');
    assert.ok(/참가 거절과 부속 프로그램 거절은 다릅니다/.test(head) && /부속 프로그램만 거절·불참한 말은 행사 참가 거절이 아니라 positive/.test(head), '프롬프트에 부속 프로그램 구분 문구가 없음');
    // 메일 같은 글·너무 긴 글은 거절
    assert.strictEqual((await call('보낸 사람: a\n받는 사람: b\n제목: c')).code, 400);
    assert.strictEqual((await call('가'.repeat(900))).code, 400);
  } finally {
    Module._load = orig;
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key;
  }
});

/* ── 6) 서버 날짜 거르기 — AI가 낸 next_at·hold_until은 오늘~1년 안만 남긴다(12-13 B 리뷰) ── */
test('서버 /contact-advice — 지난 날·1년 넘는 날·날짜 아닌 값의 next_at·hold_until은 버린다', async () => {
  let answer = null;
  class APIError extends Error {}
  class FakeAnthropic { constructor() { this.beta = { messages: { create: async () => ({ model: 'mock', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify(answer) }] }) } }; } }
  Object.assign(FakeAnthropic, { APIError, APIConnectionTimeoutError: class extends APIError {}, RateLimitError: class extends APIError {}, AuthenticationError: class extends APIError {} });
  const routes = {};
  const fakeExpress = { Router: () => { const r = {}; ['get', 'post', 'put', 'delete', 'use'].forEach((m) => { r[m] = (p, ...h) => { routes[`${m} ${p}`] = h[h.length - 1]; }; }); return r; } };
  const fakePool = { query: async (sql) => (/COUNT\(\*\)/.test(sql) ? { rows: [{ n: 0 }] } : { rows: [] }) };
  const orig = Module._load;
  Module._load = function (req, parent) {
    if (req === 'express') return fakeExpress;
    if (req === '@anthropic-ai/sdk') return FakeAnthropic;
    if (req === '../db/pool' && parent && /routes[\\/]ai\.js$/.test(parent.filename)) return fakePool;
    return orig.apply(this, arguments);
  };
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test-key';
  try {
    delete require.cache[require.resolve('../routes/ai.js')];
    require('../routes/ai.js');
    const handler = routes['post /contact-advice'];
    const none = { name: '', title: '', dept: '', phone: '', email: '' };
    const ask = (kind, value) => new Promise((resolve) => {
      answer = { summary: '', caution: '', proposals: [{ kind: 'reaction', value: 'hold', ref: '', reason: '', person: none }, { kind, value, ref: '', reason: '', person: none }] };
      const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve(b); } };
      handler({ body: { text: '다음 주에 다시', today: '2026-12-13', channel: 'TM', reactions: [{ key: 'hold', label: '관심 중' }], rules: [], state: 'todo', people: [], masks: [] }, user: {} }, res);
    });
    const kept = async (kind, value) => (await ask(kind, value)).proposals.some((p) => p.kind === kind);
    for (const kind of ['next_at', 'hold_until']) {
      for (const v of ['2026-12-12', '2025-12-13', '2027-12-14', '2030-01-01', '12/20', '다음 주', '']) assert.strictEqual(await kept(kind, v), false, `${kind} «${v}»를 남김`);
      for (const v of ['2026-12-13', '2026-12-20', '2027-12-13']) assert.strictEqual(await kept(kind, v), true, `${kind} «${v}»를 버림`);
    }
  } finally {
    Module._load = orig;
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key;
  }
});
