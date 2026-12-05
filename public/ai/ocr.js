// Reads uploaded PDFs and photos in the browser. Digital PDFs use their text layer;
// scanned pages and camera photos go through Tesseract OCR (runs on this device).
/* global pdfjsLib, Tesseract */

let tessWorker = null;
async function tesseract(onProgress) {
  if (!tessWorker) {
    tessWorker = await Tesseract.createWorker("eng", 1, {
      workerPath: "/vendor/tesseract/worker.min.js",
      logger: (m) => { if (m.status === "recognizing text") onProgress?.(m.progress); },
    });
  }
  return tessWorker;
}
export async function ocrImage(source, onProgress) {
  const w = await tesseract(onProgress);
  const { data } = await w.recognize(source);
  return data.text || "";
}

function pdfLib() {
  if (!window.pdfjsLib) throw new Error("The PDF reader did not load. Refresh the page.");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.js";
  return pdfjsLib;
}

/** Text of one PDF page, ordered top-to-bottom with line breaks. */
async function pageText(page) {
  const tc = await page.getTextContent();
  const lines = [];
  let line = [], lastY = null;
  for (const it of tc.items) {
    const y = Math.round(it.transform[5]);
    if (lastY !== null && Math.abs(y - lastY) > 3) { lines.push(line.join(" ")); line = []; }
    line.push(it.str);
    lastY = y;
  }
  if (line.length) lines.push(line.join(" "));
  return lines.join("\n").replace(/[ \t]+/g, " ").trim();
}

async function renderPage(page, scale = 2) {
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = vp.width; canvas.height = vp.height;
  await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
  return canvas;
}

/**
 * Read a list of files (PDF / images). Returns { text, pages:[{name, page, method, chars}] }.
 * onProgress(fraction, message)
 */
export async function readFiles(files, onProgress = () => {}) {
  const out = [];
  const list = [...files];
  for (let fi = 0; fi < list.length; fi++) {
    const f = list[fi];
    const base = fi / list.length, span = 1 / list.length;
    if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
      const pdf = await pdfLib().getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        let text = await pageText(page), method = "text";
        if (text.replace(/\s/g, "").length < 150) {
          onProgress(base + span * ((p - 1) / pdf.numPages), `OCR: ${f.name} page ${p} of ${pdf.numPages}`);
          text = await ocrImage(await renderPage(page), (x) => onProgress(base + span * ((p - 1 + x) / pdf.numPages), `OCR: ${f.name} page ${p} of ${pdf.numPages}`));
          method = "ocr";
        } else onProgress(base + span * (p / pdf.numPages), `Reading ${f.name} page ${p} of ${pdf.numPages}`);
        out.push({ name: f.name, page: p, method, text });
      }
    } else {
      onProgress(base, `OCR: ${f.name}`);
      const text = await ocrImage(f, (x) => onProgress(base + span * x, `OCR: ${f.name}`));
      out.push({ name: f.name, page: 1, method: "ocr", text });
    }
  }
  onProgress(1, "Done");
  return { text: out.map((p) => p.text).join("\n\n"), pages: out.map(({ text, ...rest }) => ({ ...rest, chars: text.length })) };
}
