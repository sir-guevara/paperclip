import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";
import { openPdf, renderPageToCanvas } from "./pdfjs";

export type CompressLevel = "smallest" | "balanced" | "best";

export const COMPRESS_LEVELS: Record<
  CompressLevel,
  { label: string; hint: string; scale: number; quality: number; maxSide: number; pageScale: number }
> = {
  smallest: { label: "Smallest file", hint: "Good for email. Softer pictures.", scale: 0.5, quality: 0.5, maxSide: 1400, pageScale: 1 },
  balanced: { label: "Balanced", hint: "Clear on screen, much smaller.", scale: 0.7, quality: 0.65, maxSide: 2000, pageScale: 1.5 },
  best: { label: "Best quality", hint: "Sharp for printing, less saving.", scale: 1, quality: 0.8, maxSide: 3000, pageScale: 2 },
};

const name = (s: string) => PDFName.of(s);

function isPlainJpeg(dict: PDFDict): boolean {
  if (dict.lookup(name("Subtype")) !== name("Image")) return false;
  if (dict.has(name("Decode")) || dict.has(name("ImageMask"))) return false;
  const filter = dict.lookup(name("Filter"));
  const only = filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter;
  if (only !== name("DCTDecode")) return false;
  // Four-ink (print) pictures can come out with wrong colours when re-saved, so leave them alone.
  const cs = dict.lookup(name("ColorSpace"));
  if (cs === name("DeviceCMYK")) return false;
  if (cs instanceof PDFArray && cs.size() > 1) {
    const profile = cs.lookup(1);
    const n = profile instanceof PDFRawStream ? profile.dict.lookup(name("N")) : undefined;
    if (n instanceof PDFNumber && n.asNumber() === 4) return false;
  }
  return true;
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode image"))), "image/jpeg", quality),
  );

/**
 * Shrinks the pictures inside the PDF and leaves everything else untouched:
 * text stays selectable and fillable fields stay fillable.
 */
export async function compressPdf(
  bytes: Uint8Array,
  level: CompressLevel,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const { scale, quality, maxSide } = COMPRESS_LEVELS[level];
  const doc = await PDFDocument.load(bytes);
  const images = doc.context
    .enumerateIndirectObjects()
    .filter(([, obj]) => obj instanceof PDFRawStream && isPlainJpeg(obj.dict));
  const canvas = document.createElement("canvas");
  let done = 0;
  for (const [ref, obj] of images) {
    const stream = obj as PDFRawStream;
    try {
      const bitmap = await createImageBitmap(new Blob([stream.contents.slice().buffer as ArrayBuffer], { type: "image/jpeg" }));
      const s = Math.min(1, scale, maxSide / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * s));
      canvas.height = Math.max(1, Math.round(bitmap.height * s));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await toJpeg(canvas, quality);
        if (blob.size < stream.contents.length * 0.9) {
          const dict = stream.dict;
          dict.set(name("Width"), PDFNumber.of(canvas.width));
          dict.set(name("Height"), PDFNumber.of(canvas.height));
          dict.set(name("ColorSpace"), name("DeviceRGB"));
          dict.set(name("BitsPerComponent"), PDFNumber.of(8));
          dict.set(name("Filter"), name("DCTDecode"));
          dict.delete(name("DecodeParms"));
          doc.context.assign(ref, PDFRawStream.of(dict, new Uint8Array(await blob.arrayBuffer())));
        }
      }
      bitmap.close();
    } catch {
      // A picture the browser can't read is simply left as it is.
    }
    onProgress?.(++done, images.length);
  }
  return doc.save();
}

const MAX_SIDE = 4000;

/**
 * Rebuilds the PDF from pictures of its pages. Much smaller for some files, but this
 * flattens the document: text can't be selected and fields can't be filled afterwards.
 */
export async function compressByFlattening(
  bytes: Uint8Array,
  level: CompressLevel,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const { pageScale, quality } = COMPRESS_LEVELS[level];
  const src = await openPdf(bytes);
  const out = await PDFDocument.create();
  const canvas = document.createElement("canvas");
  try {
    for (let n = 1; n <= src.numPages; n++) {
      const page = await src.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const s = Math.min(pageScale, MAX_SIDE / Math.max(base.width, base.height));
      await renderPageToCanvas(src, n, s, canvas);
      const jpg = await out.embedJpg(await (await toJpeg(canvas, quality)).arrayBuffer());
      const outPage = out.addPage([base.width, base.height]);
      outPage.drawImage(jpg, { x: 0, y: 0, width: base.width, height: base.height });
      onProgress?.(n, src.numPages);
    }
  } finally {
    await src.loadingTask.destroy();
  }
  return out.save();
}
