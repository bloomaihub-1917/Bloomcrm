/* «추가 비품 신청 내역(받은 그대로)» 메모를 품목 한 건씩으로 읽는다 — «라운드 테이블 2, 접이식 체어 4개».
   쉼표·줄바꿈으로 나누고 끝에 붙은 수량만 뗀다. 애매하면 나누지 않고 그대로 둔다(«전기 3kW»의 3은 수량이 아니다). */
export function equipMemoLines(text){
  return String(text || '').split(/[\n;]|,(?!\d{3})/).map((s) => s.replace(/^\s*[-·•*]\s*/, '').trim()).filter(Boolean)
    .map((s) => {
      const m = s.match(/^(.*?[^\s\d])(?:\s*[x×*]\s*|\s+)(\d{1,4})\s*(?:개|대|ea|set|세트)?$/i);
      return m ? { name: m[1].replace(/\s+[x×*]$/i, '').trim(), qty: m[2] } : { name: s, qty: '' };
    });
}
