import { PDFDocument, PDFName } from "pdf-lib";
import { dateFormatOf, formatDate, looksLikeDate } from "@/lib/pdf/dates";
import { describe, expect, it } from "vitest";
import { applyMarks, viewMatrix } from "@/lib/pdf/annotate";
import { addField, applyFieldEdits, changeFieldType, fieldNameError, moveField, readFields, removeField, setFieldValue } from "@/lib/pdf/fields";
import { buildDownload } from "@/lib/pdf/export";
import { insertPages, mergeAround, movedIndex, movePage } from "@/lib/pdf/merge";

async function formPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  doc.getForm().createTextField("old_name").addToPage(page, { x: 10, y: 10, width: 100, height: 20 });
  return doc.save();
}

async function pdfWithPages(widths: number[]) {
  const doc = await PDFDocument.create();
  for (const w of widths) doc.addPage([w, 500]);
  return doc.save();
}

describe("merge", () => {
  it("puts other files before and after the working document, in order", async () => {
    const out = await mergeAround(await pdfWithPages([200]), [await pdfWithPages([100, 110])], [await pdfWithPages([300, 310])]);
    const doc = await PDFDocument.load(out.bytes);
    expect(doc.getPages().map((p) => p.getWidth())).toEqual([100, 110, 200, 300, 310]);
    expect(out.offset).toBe(2);
  });

  it("keeps the working document's fields fillable", async () => {
    const out = await mergeAround(await formPdf(), [await pdfWithPages([100])], []);
    expect((await readFields(out.bytes)).map((f) => f.name)).toEqual(["old_name"]);
  });
});

describe("download", () => {
  it("keeps fields fillable unless flatten is chosen", async () => {
    const form = await formPdf();
    expect(await readFields(await buildDownload(form, [], false))).toHaveLength(1);
    const flat = await buildDownload(form, [], true);
    expect(await readFields(flat)).toHaveLength(0);
    const page = (await PDFDocument.load(flat)).getPage(0);
    expect(page.node.Annots()?.size() ?? 0).toBe(0);
  });
});

describe("form fields", () => {
  it("renames a field, sets its label and its text", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);
    doc.getForm().createTextField("old_name").addToPage(page, { x: 10, y: 10, width: 100, height: 20 });
    const out = await applyFieldEdits(await doc.save(), [{ index: 0, name: "customer", label: "Customer name", value: "Ada" }]);
    const [field] = await readFields(out.bytes);
    expect(field).toMatchObject({ name: "customer", label: "Customer name", value: "Ada", type: "Text box" });
  });

  it("fills in a field typed on the page and keeps it fillable", async () => {
    const [field] = await readFields(await setFieldValue(await formPdf(), "old_name", "Typed here"));
    expect(field).toMatchObject({ name: "old_name", value: "Typed here" });
  });

  it("rejects empty names and names with a dot", () => {
    expect(fieldNameError(" ")).not.toBeNull();
    expect(fieldNameError("a.b")).not.toBeNull();
    expect(fieldNameError("total")).toBeNull();
  });
});

describe("marks", () => {
  it("maps the shown top-left corner onto the right page corner for each rotation", () => {
    const box = { x: 0, y: 0, width: 200, height: 300 };
    const at = (r: number, u: number, v: number) => {
      const [a, b, c, d, e, f] = viewMatrix(r, box);
      return [a * u + c * v + e, b * u + d * v + f];
    };
    expect(at(0, 0, 300)).toEqual([0, 300]);
    expect(at(90, 0, 200)).toEqual([0, 0]);
    expect(at(180, 0, 300)).toEqual([200, 0]);
    expect(at(270, 0, 200)).toEqual([200, 300]);
  });

  it("writes text and drawings without changing the page count", async () => {
    const out = await applyMarks(await pdfWithPages([300, 300]), [
      { id: "1", page: 1, kind: "text", x: 20, y: 20, text: "Hello ✓\nline two", size: 14, color: "#111111" },
      { id: "2", page: 0, kind: "path", points: [{ x: 1, y: 1 }, { x: 50, y: 60 }], color: "#dc2626", width: 2 },
      { id: "3", page: 0, kind: "highlight", x: 10, y: 10, w: 80, h: 12, color: "#ffe14d" },
    ]);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });
});

describe("filling boxes on the page", () => {
  const stateOf = async (bytes: Uint8Array) => {
    const doc = await PDFDocument.load(bytes);
    return doc.getForm().getFields().map((f) => ({
      name: f.getName(),
      value: String(f.acroField.dict.lookup(PDFName.of("V")) ?? ""),
      boxes: f.acroField.getWidgets().map((w) => String(w.dict.lookup(PDFName.of("AS")))),
    }));
  };
  const boxIds = async (bytes: Uint8Array, name: string) => {
    const doc = await PDFDocument.load(bytes);
    return doc.getForm().getField(name).acroField.getWidgets().map((w) => `${doc.context.getObjectRef(w.dict)?.objectNumber}R`);
  };

  async function choicePdf(asCheckboxes: boolean) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);
    const group = doc.getForm().createRadioGroup("status");
    group.addOptionToPage("single", page, { x: 10, y: 10, width: 12, height: 12 });
    group.addOptionToPage("married", page, { x: 40, y: 10, width: 12, height: 12 });
    // Many official forms build "tick one" answers from checkboxes that share one field.
    if (asCheckboxes) group.acroField.dict.delete(PDFName.of("Ff"));
    return doc.save();
  }

  it("chooses one answer of a choice group and clears the other", async () => {
    let pdf = await choicePdf(false);
    const [first = "", second = ""] = await boxIds(pdf, "status");
    pdf = await setFieldValue(pdf, { name: "status", id: first }, true);
    expect((await stateOf(pdf))[0]?.boxes).toEqual(["/0", "/Off"]);
    pdf = await setFieldValue(pdf, { name: "status", id: second }, true);
    expect((await stateOf(pdf))[0]).toMatchObject({ value: "/1", boxes: ["/Off", "/1"] });
  });

  it("ticks the checkbox that was clicked when several share a field, and unticks it again", async () => {
    let pdf = await choicePdf(true);
    const [, second = ""] = await boxIds(pdf, "status");
    pdf = await setFieldValue(pdf, { name: "status", id: second }, true);
    expect((await stateOf(pdf))[0]?.boxes).toEqual(["/Off", "/1"]);
    pdf = await setFieldValue(pdf, { name: "status", id: second }, false);
    expect((await stateOf(pdf))[0]).toMatchObject({ value: "/Off", boxes: ["/Off", "/Off"] });
  });

  it("fills a box that the form's own field list leaves out", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);
    doc.getForm().createCheckBox("agree").addToPage(page, { x: 10, y: 10, width: 12, height: 12 });
    const [id = ""] = await boxIds(await doc.save(), "agree");
    doc.getForm().acroForm.dict.set(PDFName.of("Fields"), doc.context.obj([]));
    const orphan = await doc.save();
    expect(await readFields(orphan)).toHaveLength(0);
    const out = await stateOf(await setFieldValue(orphan, { name: "agree", id }, true));
    expect(out[0]).toMatchObject({ name: "agree", value: "/Yes", boxes: ["/Yes"] });
  });
});

describe("dates", () => {
  it("writes a picked date in the format the form asks for", () => {
    const day = new Date(2026, 2, 5);
    expect(formatDate(day, "mm/dd/yyyy")).toBe("03/05/2026");
    expect(formatDate(day, "d-mmm-yy")).toBe("5-Mar-26");
    expect(formatDate(day, "mmmm d, yyyy")).toBe("March 5, 2026");
  });

  it("recognises date fields from the form's scripts or their name", () => {
    expect(dateFormatOf(['AFDate_FormatEx("dd/mm/yyyy");'])).toBe("dd/mm/yyyy");
    expect(dateFormatOf(["AFDate_Format(2);"])).toBe("mm/dd/yy");
    expect(dateFormatOf(["AFNumber_Format(2, 0, 0, 0, \"\", true);"])).toBeNull();
    expect(looksLikeDate("form.Date of birth")).toBe(true);
    expect(looksLikeDate("candidate", "update_notes")).toBe(false);
  });
});

describe("adding and changing fields", () => {
  const blank = async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]);
    return doc.save();
  };
  const rectOf = async (bytes: Uint8Array, name: string) => {
    const r = (await PDFDocument.load(bytes)).getForm().getField(name).acroField.getWidgets()[0]?.getRectangle();
    return r && [r.x, r.y, r.width, r.height].map(Math.round);
  };

  it("adds a field of each kind where it was placed, with a name of its own", async () => {
    let pdf = await blank();
    for (const kind of ["text", "text", "checkbox", "dropdown", "date"] as const) {
      pdf = (await addField(pdf, kind, 0, { x: 20, y: 30, w: 100, h: 20 })).bytes;
    }
    const fields = await readFields(pdf);
    expect(fields.map((f) => [f.name, f.kind])).toEqual([
      ["Text 1", "text"],
      ["Text 2", "text"],
      ["Checkbox 1", "checkbox"],
      ["Dropdown 1", "dropdown"],
      ["Date 1", "date"],
    ]);
    // 30 from the top of a 400-high page, 20 high: the box starts 350 from the bottom.
    expect(await rectOf(pdf, "Text 1")).toEqual([20, 350, 100, 20]);
  });

  it("changes a field's type and keeps its name, label and place", async () => {
    let pdf = (await addField(await blank(), "text", 0, { x: 20, y: 30, w: 100, h: 20 })).bytes;
    pdf = (await applyFieldEdits(pdf, [{ index: 0, name: "agree", label: "Do you agree?" }])).bytes;
    pdf = await changeFieldType(pdf, { name: "agree" }, "checkbox");
    expect(await readFields(pdf)).toMatchObject([{ name: "agree", label: "Do you agree?", kind: "checkbox" }]);
    expect(await rectOf(pdf, "agree")).toEqual([20, 350, 100, 20]);
    pdf = await changeFieldType(pdf, { name: "agree" }, "date");
    pdf = await setFieldValue(pdf, "agree", "01/02/2026");
    pdf = await changeFieldType(pdf, { name: "agree" }, "text");
    expect(await readFields(pdf)).toMatchObject([{ name: "agree", kind: "text", value: "01/02/2026" }]);
  });

  it("moves a field and removes a field", async () => {
    let pdf = (await addField(await blank(), "text", 0, { x: 20, y: 30, w: 100, h: 20 })).bytes;
    pdf = await moveField(pdf, { name: "Text 1" }, 0, { x: 50, y: 100, w: 120, h: 30 });
    expect(await rectOf(pdf, "Text 1")).toEqual([50, 270, 120, 30]);
    pdf = await removeField(pdf, { name: "Text 1" });
    expect(await readFields(pdf)).toHaveLength(0);
    expect((await PDFDocument.load(pdf)).getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  });
});

describe("pages", () => {
  const widths = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPages().map((p) => p.getWidth());

  it("adds another file's pages at the place they were dropped", async () => {
    const out = await insertPages(await pdfWithPages([100, 110, 120]), [await pdfWithPages([300]), await pdfWithPages([400, 410])], 1);
    expect(await widths(out.bytes)).toEqual([100, 300, 400, 410, 110, 120]);
    expect(out.count).toBe(3);
  });

  it("moves a page and keeps the document's fields", async () => {
    const doc = await PDFDocument.create();
    const first = doc.addPage([100, 500]);
    doc.addPage([110, 500]);
    doc.addPage([120, 500]);
    doc.getForm().createTextField("on_first").addToPage(first, { x: 10, y: 10, width: 50, height: 20 });
    const moved = await movePage(await doc.save(), 0, 2);
    expect(await widths(moved)).toEqual([110, 120, 100]);
    expect((await readFields(moved)).map((f) => f.name)).toEqual(["on_first"]);
    expect((await PDFDocument.load(moved)).getPage(2).node.Annots()?.size()).toBe(1);
    expect(await widths(await movePage(moved, 2, 0))).toEqual([100, 110, 120]);
  });

  it("keeps what was added in the editor on its page when a page moves", () => {
    expect([0, 1, 2, 3].map((p) => movedIndex(p, 0, 2))).toEqual([2, 0, 1, 3]);
    expect([0, 1, 2, 3].map((p) => movedIndex(p, 3, 1))).toEqual([0, 2, 3, 1]);
  });
});

describe("choice buttons, PDF rules", () => {
  it("clears a choice group, and ticks same-answer buttons together only when the form says so", async () => {
    const make = async (unison: boolean) => {
      const doc = await PDFDocument.create();
      const page = doc.addPage([300, 300]);
      const group = doc.getForm().createRadioGroup("copy");
      group.addOptionToPage("a", page, { x: 10, y: 10, width: 12, height: 12 });
      group.addOptionToPage("b", page, { x: 40, y: 10, width: 12, height: 12 });
      const [first, second] = group.acroField.getWidgets();
      const ap = PDFName.of("AP");
      // Give the second button the same "on" look as the first, as forms with repeated answers do.
      if (first && second) second.dict.set(ap, first.dict.get(ap)!);
      group.acroField.setFlagTo(1 << 25, unison);
      const bytes = await doc.save();
      const loaded = await PDFDocument.load(bytes);
      const ids = loaded.getForm().getField("copy").acroField.getWidgets().map((w) => `${loaded.context.getObjectRef(w.dict)?.objectNumber}R`);
      return { bytes, ids };
    };
    const looks = async (bytes: Uint8Array) =>
      (await PDFDocument.load(bytes)).getForm().getField("copy").acroField.getWidgets().map((w) => String(w.dict.lookup(PDFName.of("AS"))));

    const alone = await make(false);
    const picked = await setFieldValue(alone.bytes, { name: "copy", id: alone.ids[1] ?? "" }, true);
    expect(await looks(picked)).toEqual(["/Off", "/0"]);
    expect(await looks(await setFieldValue(picked, { name: "copy", id: alone.ids[1] ?? "" }, false))).toEqual(["/Off", "/Off"]);

    const together = await make(true);
    expect(await looks(await setFieldValue(together.bytes, { name: "copy", id: together.ids[1] ?? "" }, true))).toEqual(["/0", "/0"]);
  });
});
