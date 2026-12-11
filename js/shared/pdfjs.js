/* ══════════════════════════════════════════════════════════════
   shared/pdfjs.js — PDF 읽기 도구(pdf.js)를 처음 쓸 때 한 번만 불러온다
   (features/companies/co-edit.js에서 떼어 냈다 — 소개서 PDF 요약, 배치도 밑그림이 같이 쓴다)
═══════════════════════════════════════════════════════════════ */
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let ready = null;
export function loadPdfjs(){
  return ready || (ready = new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = PDFJS + 'pdf.min.js';
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(window.pdfjsLib); };
    s.onerror = () => { ready = null; fail(new Error('PDF 읽기 도구를 못 불러왔어요')); };
    document.head.appendChild(s);
  }));
}
