type PdfJs = typeof import("pdfjs-dist");
export type PdfJsDocument = Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>;

let lib: Promise<PdfJs> | null = null;

/** pdf.js needs browser globals, so it is only ever loaded on demand in the browser. */
export function loadPdfjs(): Promise<PdfJs> {
  if (!lib) {
    lib = Promise.all([
      import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as Promise<PdfJs>,
      import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
    ]).then(([m, worker]) => {
      m.GlobalWorkerOptions.workerSrc = worker.default;
      return m;
    });
  }
  return lib;
}

export async function openPdf(bytes: Uint8Array): Promise<PdfJsDocument> {
  const pdfjs = await loadPdfjs();
  // pdf.js takes ownership of the buffer it is given, so hand it a copy.
  return pdfjs.getDocument({ data: bytes.slice() }).promise;
}

export async function renderPageToCanvas(
  doc: PdfJsDocument,
  pageNumber: number,
  scale: number,
  canvas: HTMLCanvasElement,
  /** Stops the drawing early when a newer one has replaced it. */
  signal?: AbortSignal,
): Promise<void> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Draw form fields with what has been filled in on the page since the file was opened (mode 3:
  // "use the annotation storage"), so a tick shows without reopening the document.
  const task = page.render({ canvas, canvasContext: ctx, viewport, annotationMode: 3 });
  signal?.addEventListener("abort", () => task.cancel(), { once: true });
  await task.promise;
  // Each new set of filled-in values leaves a copy of the page's drawing steps behind; drop them.
  page.cleanup();
}
