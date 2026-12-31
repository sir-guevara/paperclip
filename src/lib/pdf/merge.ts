import { degrees, PDFArray, PDFDocument, PDFName, PDFRef } from "pdf-lib";
import { openPdf, renderPageSnapshotToPng } from "./pdfjs";

export async function countPages(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPageCount();
}

/**
 * Adds other files' pages before and after the working document, in the order given.
 * The working document itself is kept as it is, so its fillable fields survive.
 * `offset` is how many pages now sit in front of its first page.
 */
export async function mergeAround(
  base: Uint8Array,
  before: Uint8Array[],
  after: Uint8Array[],
): Promise<{ bytes: Uint8Array; offset: number }> {
  const out = await PDFDocument.load(base);
  let offset = 0;
  for (const bytes of before) {
    const src = await PDFDocument.load(bytes);
    for (const page of await out.copyPages(src, src.getPageIndices()))
      out.insertPage(offset++, page);
  }
  for (const bytes of after) {
    const src = await PDFDocument.load(bytes);
    for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
  }
  return { bytes: await out.save(), offset };
}

/** Inserts other PDFs' pages into the working document so that the first of them becomes page `at` (counted from 0). */
export async function insertPages(
  base: Uint8Array,
  files: Uint8Array[],
  at: number,
): Promise<{ bytes: Uint8Array; count: number }> {
  const out = await PDFDocument.load(base);
  const start = Math.max(0, Math.min(out.getPageCount(), at));
  let count = 0;
  for (const bytes of files) {
    const src = await PDFDocument.load(bytes);
    for (const page of await out.copyPages(src, src.getPageIndices()))
      out.insertPage(start + count++, page);
  }
  return { bytes: await out.save(), count };
}

/** Moves one page to another position (both counted from 0); the page keeps its fields. */
export async function movePage(bytes: Uint8Array, from: number, to: number): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(from);
  doc.removePage(from);
  doc.insertPage(Math.max(0, Math.min(doc.getPageCount(), to)), page);
  return doc.save();
}

/** Removes a page from the working PDF. A PDF must retain at least one page. */
export async function deletePage(bytes: Uint8Array, index: number): Promise<Uint8Array> {
  let stage = "loading the PDF";
  try {
    const doc = await PDFDocument.load(bytes);
    if (doc.getPageCount() <= 1) throw new Error("A PDF must have at least one page.");
    stage = "reading the selected page";
    const page = doc.getPage(index);
    // pdf-lib can load some PDFs whose page content refs point into unsupported object streams.
    // Saving those files drops page contents. Rebuild every retained page visually from PDF.js
    // before pdf-lib rewrites the page tree so all printed content stays aligned and visible.
    const rasterPages = doc.getPages().flatMap((candidate, pageIndex) => {
      if (pageIndex === index) return [];
      const contents = candidate.node.Contents();
      if (!contents) return [];
      const chunks =
        contents instanceof PDFArray
          ? Array.from({ length: contents.size() }, (_, i) => contents.get(i))
          : [contents];
      const unresolved = chunks.some((chunk) => {
        const stream = chunk instanceof PDFRef ? doc.context.lookup(chunk) : chunk;
        return !stream || typeof (stream as { getContents?: unknown }).getContents !== "function";
      });
      return unresolved ? [pageIndex] : [];
    });
    const backgrounds = new Map<number, Uint8Array>();
    if (rasterPages.length) {
      stage = "preserving the page backgrounds";
      const visual = await openPdf(bytes);
      try {
        for (let pageIndex = 0; pageIndex < doc.getPageCount(); pageIndex++) {
          if (pageIndex === index) continue;
          backgrounds.set(pageIndex, await renderPageSnapshotToPng(visual, pageIndex + 1));
        }
      } finally {
        await visual.loadingTask.destroy();
      }
    }
    stage = "cleaning up page form fields";
    try {
      const annotations = page.node.Annots();
      const form = doc.getForm();

      // Remove widgets from the AcroForm tree before detaching the page. Some PDFs have
      // incomplete field trees, so clean each field independently and still allow the page
      // itself to be removed if one malformed field cannot be inspected.
      for (const field of [...form.getFields()]) {
        try {
          const widgets = field.acroField.getWidgets();
          const remove = widgets.flatMap((widget, widgetIndex) => {
            const ref = doc.context.getObjectRef(widget.dict);
            const belongsToPage =
              widget.P() === page.ref ||
              (ref !== undefined && (annotations?.indexOf(ref) ?? -1) >= 0);
            return belongsToPage ? [{ widgetIndex, ref }] : [];
          });
          if (remove.length === 0) continue;

          if (remove.length === widgets.length) {
            for (const { ref } of remove) if (ref) page.node.removeAnnot(ref);
            const kids = field.acroField.normalizedEntries().Kids;
            const childRefs = Array.from({ length: kids.size() }, (_, i) => kids.get(i)).filter(
              (ref): ref is PDFRef => ref instanceof PDFRef,
            );
            form.acroForm.removeField(field.acroField);
            for (const ref of childRefs) doc.context.delete(ref);
            doc.context.delete(field.ref);
            continue;
          }

          for (const { widgetIndex, ref } of remove.sort((a, b) => b.widgetIndex - a.widgetIndex)) {
            if (ref) page.node.removeAnnot(ref);
            field.acroField.removeWidget(widgetIndex);
            if (ref && ref !== field.ref) doc.context.delete(ref);
          }
        } catch (error) {
          console.warn("Skipping an unreadable form field while deleting a PDF page.", error);
        }
      }
    } catch (error) {
      console.warn("Skipping form cleanup while deleting a PDF page.", error);
    }
    stage = "removing the page from the PDF page tree";
    doc.removePage(index);
    if (backgrounds.size) {
      stage = "restoring the page backgrounds";
      for (const [oldIndex, png] of backgrounds) {
        const pageIndex = oldIndex > index ? oldIndex - 1 : oldIndex;
        const target = doc.getPage(pageIndex);
        target.node.delete(PDFName.of("Contents"));
        const image = await doc.embedPng(png);
        target.drawImage(image, {
          x: 0,
          y: 0,
          width: target.getWidth(),
          height: target.getHeight(),
        });
      }
    }
    stage = "saving the updated PDF";
    // Deleting a page does not change field values. Avoid rebuilding every form
    // appearance here because some PDFs contain malformed appearance streams.
    return await doc.save({ updateFieldAppearances: false });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Page deletion failed while ${stage}: ${detail}`, { cause: error });
  }
}

/** Turns a page clockwise by 90 degrees. */
export async function rotatePage(bytes: Uint8Array, index: number): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(index);
  page.setRotation(degrees((page.getRotation().angle + 90) % 360));
  return doc.save();
}

/** Where page `index` ends up after the page at `from` has been moved to `to`. */
export function movedIndex(index: number, from: number, to: number): number {
  if (index === from) return to;
  if (from < to && index > from && index <= to) return index - 1;
  if (to < from && index >= to && index < from) return index + 1;
  return index;
}

export const isPdfFile = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
export const isImageFile = (f: File) =>
  f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name);

/**
 * Turns a picture into a one-page PDF, fitted on a page of the given size (US Letter by default)
 * and turned sideways for wide pictures. Runs in the browser only.
 */
export async function imageToPdf(
  file: File,
  size: { w: number; h: number } = { w: 612, h: 792 },
): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  const shrink = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * shrink));
  canvas.height = Math.max(1, Math.round(bitmap.height * shrink));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  const photo = file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name);
  if (photo) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, photo ? "image/jpeg" : "image/png", 0.9),
  );
  if (!blob) throw new Error("This picture could not be read");
  const data = new Uint8Array(await blob.arrayBuffer());

  const doc = await PDFDocument.create();
  const image = photo ? await doc.embedJpg(data) : await doc.embedPng(data);
  const long = Math.max(size.w, size.h);
  const short = Math.min(size.w, size.h);
  const wide = canvas.width > canvas.height;
  const page = doc.addPage(wide ? [long, short] : [short, long]);
  const margin = 24;
  const scale = Math.min(
    (page.getWidth() - margin * 2) / image.width,
    (page.getHeight() - margin * 2) / image.height,
  );
  const w = image.width * scale;
  const h = image.height * scale;
  page.drawImage(image, {
    x: (page.getWidth() - w) / 2,
    y: (page.getHeight() - h) / 2,
    width: w,
    height: h,
  });
  return doc.save();
}
