import { PDFDocument, PDFRef } from "pdf-lib";
import { applyMarks, type Mark } from "./annotate";

/** Turns fillable fields into plain page content so they can no longer be changed. */
export async function flattenForm(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const form = doc.getForm();
  if (form.getFields().length === 0) return bytes;
  form.flatten();
  // The library leaves each page pointing at the fields it just removed; drop those leftovers
  // so PDF readers don't report the file as damaged.
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const item = annots.get(i);
      if (item instanceof PDFRef && !doc.context.lookup(item)) annots.remove(i);
    }
  }
  return doc.save();
}

/**
 * Builds the file the user downloads: the working document plus everything added in the editor.
 * Fillable fields stay fillable unless `flatten` is chosen.
 */
export async function buildDownload(bytes: Uint8Array, marks: Mark[], flatten: boolean): Promise<Uint8Array> {
  const visible = marks.filter((m) => m.kind !== "text" || m.text.trim());
  const withMarks = visible.length > 0 ? await applyMarks(bytes, visible) : bytes;
  return flatten ? flattenForm(withMarks) : withMarks;
}
