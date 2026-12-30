import {
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  type PDFPage,
  PDFRadioGroup,
  PDFRef,
  PDFSignature,
  PDFString,
  PDFTextField,
  StandardFonts,
  rgb,
  type PDFField,
} from "pdf-lib";
import { viewMatrix } from "./annotate";

/** The kinds of field that can be added here or switched between. A date is a text box that asks for a date. */
export type FieldKind = "text" | "date" | "checkbox" | "dropdown";
/** A box in page points measured from the top-left corner of the page as shown on screen. */
export type ViewRect = { x: number; y: number; w: number; h: number };

export type FieldInfo = {
  index: number;
  /** Dotted path of the groups this field sits in, without its own name. */
  parent: string;
  name: string;
  type: string;
  label: string;
  /** Present only for text boxes, the one kind whose content can be edited here. */
  value?: string;
  /** Which of the kinds offered here this field is; null for the rest (choice groups, lists, signatures, buttons). */
  kind: FieldKind | null;
  /** Signature-like text boxes and native signature widgets are handled with image stamps. */
  purpose: "signature" | "initials" | null;
  /** The ids of the field's boxes on the pages, as pdf.js reports them. */
  ids: string[];
  /** A field with exactly one box can be switched to another kind. */
  canConvert: boolean;
  /** Present only for dropdowns: the choices offered. */
  options?: string[];
};

export type FieldPurpose = "signature" | "initials";

/** Reads common field names and accessible labels used for signature and initials boxes. */
export function identifyFieldPurpose(name: string, label = ""): FieldPurpose | null {
  const words = new Set(
    `${name} ${label}`
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  if (["initial", "initials", "init"].some((word) => words.has(word))) return "initials";
  if (
    ["signature", "signatures", "sign", "signed", "signer", "sig"].some((word) => words.has(word))
  )
    return "signature";
  return null;
}

export type FieldEdit = {
  index: number;
  name?: string;
  label?: string;
  value?: string;
  options?: string[];
};

const DATE_SCRIPT = "mm/dd/yyyy";

function isDate(field: PDFField): boolean {
  const aa = field.acroField.dict.lookup(PDFName.of("AA"));
  const format = aa instanceof PDFDict ? aa.lookup(PDFName.of("F")) : undefined;
  const js = format instanceof PDFDict ? format.lookup(PDFName.of("JS")) : undefined;
  return (
    (js instanceof PDFString || js instanceof PDFHexString) && js.decodeText().includes("AFDate")
  );
}

function setDate(doc: PDFDocument, field: PDFField, on: boolean) {
  const key = PDFName.of("AA");
  if (!on) return void field.acroField.dict.delete(key);
  const script = (fn: string) => ({
    S: "JavaScript",
    JS: PDFHexString.fromText(`${fn}("${DATE_SCRIPT}");`),
  });
  field.acroField.dict.set(
    key,
    doc.context.obj({ F: script("AFDate_FormatEx"), K: script("AFDate_KeystrokeEx") }),
  );
}

function kindOf(field: PDFField): FieldKind | null {
  if (field instanceof PDFTextField) return isDate(field) ? "date" : "text";
  if (field instanceof PDFCheckBox) return "checkbox";
  if (field instanceof PDFDropdown) return "dropdown";
  return null;
}

function refIndex(doc: PDFDocument): Map<unknown, PDFRef> {
  const index = new Map<unknown, PDFRef>();
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) index.set(object, ref);
  return index;
}

function typeOf(field: PDFField): string {
  if (field instanceof PDFTextField) return "Text box";
  if (field instanceof PDFCheckBox) return "Checkbox";
  if (field instanceof PDFDropdown) return "Dropdown";
  if (field instanceof PDFRadioGroup) return "Choice group";
  if (field instanceof PDFOptionList) return "List";
  if (field instanceof PDFSignature) return "Signature";
  if (field instanceof PDFButton) return "Button";
  return "Field";
}

function labelOf(field: PDFField): string {
  const tu = field.acroField.dict.lookup(PDFName.of("TU"));
  return tu instanceof PDFString || tu instanceof PDFHexString ? tu.decodeText() : "";
}

export async function readFields(bytes: Uint8Array): Promise<FieldInfo[]> {
  const doc = await PDFDocument.load(bytes);
  const refs = refIndex(doc);
  return doc
    .getForm()
    .getFields()
    .map((field, index) => {
      const full = field.getName();
      const name = field.acroField.getPartialName() ?? full;
      const parent = full.endsWith(name)
        ? full.slice(0, full.length - name.length).replace(/\.$/, "")
        : "";
      const label = labelOf(field);
      const purpose =
        field instanceof PDFSignature ? "signature" : identifyFieldPurpose(full, label);
      const kind = purpose ? null : kindOf(field);
      const ids = field.acroField.getWidgets().flatMap((w) => {
        const ref = refs.get(w.dict);
        return ref ? [`${ref.objectNumber}R`] : [];
      });
      const info: FieldInfo = {
        index,
        parent,
        name,
        type:
          purpose === "signature"
            ? "Signature"
            : purpose === "initials"
              ? "Initials"
              : kind === "date"
                ? "Date"
                : typeOf(field),
        label,
        kind,
        purpose,
        ids,
        canConvert: purpose === null && kind !== null && ids.length === 1,
      };
      if (field instanceof PDFTextField && !purpose) {
        try {
          info.value = field.getText() ?? "";
        } catch {
          // Formatted (rich) text can't be read as plain text; leave it alone.
        }
      }
      if (field instanceof PDFDropdown) info.options = field.getOptions();
      return info;
    });
}

/** A field name must be non-empty and cannot contain a dot, which separates groups. */
export function fieldNameError(name: string): string | null {
  if (!name.trim()) return "Name can't be empty";
  if (name.includes(".")) return "Name can't contain a dot";
  return null;
}

export async function applyFieldEdits(
  bytes: Uint8Array,
  edits: FieldEdit[],
): Promise<{ bytes: Uint8Array; skipped: string[] }> {
  const doc = await PDFDocument.load(bytes);
  const fields = doc.getForm().getFields();
  const skipped: string[] = [];
  for (const edit of edits) {
    const field = fields[edit.index];
    if (!field) continue;
    if (edit.value !== undefined && field instanceof PDFTextField) {
      try {
        field.setText(edit.value === "" ? undefined : edit.value);
      } catch {
        skipped.push(field.getName());
      }
    }
    if (edit.options !== undefined && field instanceof PDFDropdown) {
      const chosen = field.getSelected().filter((o) => edit.options?.includes(o));
      field.setOptions(edit.options);
      if (chosen[0]) field.select(chosen[0]);
      else field.clear();
    }
    if (edit.label !== undefined) {
      const key = PDFName.of("TU");
      if (edit.label === "") field.acroField.dict.delete(key);
      else field.acroField.dict.set(key, PDFHexString.fromText(edit.label));
    }
    if (edit.name !== undefined && !fieldNameError(edit.name)) {
      field.acroField.setPartialName(edit.name.trim());
    }
  }
  return { bytes: await doc.save(), skipped };
}

/** One box of a field on a page: the field's full name and, when known, the box's own id as pdf.js reports it. */
export type FieldTarget = { name: string; id?: string };

const OFF = PDFName.of("Off");
/** Field flag (bit 26): choice buttons with the same answer are switched on and off together. */
const RADIOS_IN_UNISON = 1 << 25;

function refOf(id: string | undefined): PDFRef | null {
  const m = id ? /^(\d+)R(\d+)?$/.exec(id) : null;
  return m ? PDFRef.of(Number(m[1]), Number(m[2] ?? 0)) : null;
}

/** Finds the field a box belongs to. A box that sits on a page but is missing from the form's list is added to it. */
function locate(doc: PDFDocument, target: FieldTarget): { field: PDFField; box?: PDFDict } {
  const form = doc.getForm();
  const ref = refOf(target.id);
  const box = ref ? doc.context.lookup(ref) : undefined;
  if (ref && box instanceof PDFDict) {
    const find = () =>
      form
        .getFields()
        .find(
          (f) => f.acroField.dict === box || f.acroField.getWidgets().some((w) => w.dict === box),
        );
    let field = find();
    if (!field) {
      let top = ref;
      for (let i = 0; i < 20; i++) {
        const node = doc.context.lookup(top);
        const parent = node instanceof PDFDict ? node.get(PDFName.of("Parent")) : undefined;
        if (!(parent instanceof PDFRef) || !(doc.context.lookup(parent) instanceof PDFDict)) break;
        top = parent;
      }
      form.acroForm.addField(top);
      field = find();
    }
    if (field) return { field, box };
  }
  const field = form.getFieldMaybe(target.name);
  if (!field) throw new Error("This field could not be found in the document");
  return { field };
}

/** The name of a box's "ticked" look, which is also the value the field takes when that box is chosen. */
function onState(box: PDFDict): PDFName | undefined {
  const ap = box.lookup(PDFName.of("AP"));
  const normal = ap instanceof PDFDict ? ap.lookup(PDFName.of("N")) : undefined;
  return normal instanceof PDFDict ? normal.keys().find((k) => k !== OFF) : undefined;
}

/**
 * Ticks or clears one box of a checkbox or choice group the way the PDF format defines it: the
 * field's value becomes the name of the chosen box's "on" look, and every box of the field is
 * switched to that look or to "Off". The form's own tick marks are kept, nothing is redrawn.
 * Boxes that stand for another answer are cleared, so only one answer holds. Checkboxes that share
 * an answer tick together; choice buttons do so only when the form says they act in unison.
 */
function setButton(field: PDFCheckBox | PDFRadioGroup, box: PDFDict | undefined, on: boolean) {
  const boxes = field.acroField.getWidgets().map((w) => w.dict);
  const state = onState(box ?? boxes[0] ?? field.acroField.dict);
  if (!state) {
    // The form has no tick mark of its own to show, so let pdf-lib draw one.
    if (!(field instanceof PDFCheckBox)) throw new Error("This choice can't be filled in here");
    if (on) field.check();
    else field.uncheck();
    return;
  }
  const value = on ? state : OFF;
  const unison =
    field instanceof PDFCheckBox || (field.acroField.getFlags() & RADIOS_IN_UNISON) !== 0;
  const clicked = box ?? boxes[0];
  field.acroField.dict.set(PDFName.of("V"), value);
  for (const b of boxes) {
    const chosen = on && (unison ? onState(b) === state : b === clicked);
    b.set(PDFName.of("AS"), chosen ? state : OFF);
  }
}

/**
 * Fills in one field: text for text boxes and dropdowns, true/false for a checkbox, true for one
 * answer of a choice group. Pass the box's id as well as the name when several boxes share a field.
 */
export async function setFieldValue(
  bytes: Uint8Array,
  target: string | FieldTarget,
  value: string | boolean,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  applyValue(doc, typeof target === "string" ? { name: target } : target, value);
  return doc.save();
}

export type FieldFill = { target: FieldTarget; value: string | boolean };

/** Fills in several fields in one go, in order. Returns the names of any that could not be filled. */
export async function setFieldValues(
  bytes: Uint8Array,
  fills: FieldFill[],
): Promise<{ bytes: Uint8Array; failed: string[] }> {
  const doc = await PDFDocument.load(bytes);
  const failed: string[] = [];
  for (const { target, value } of fills) {
    try {
      applyValue(doc, target, value);
    } catch {
      if (!failed.includes(target.name)) failed.push(target.name);
    }
  }
  return { bytes: await doc.save(), failed };
}

function applyValue(doc: PDFDocument, target: FieldTarget, value: string | boolean) {
  const { field, box } = locate(doc, target);
  if (field instanceof PDFTextField) {
    const max = field.getMaxLength();
    const text = max === undefined ? String(value) : String(value).slice(0, max);
    field.setText(text === "" ? undefined : text);
  } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup)
    setButton(field, box, value === true);
  else if (field instanceof PDFDropdown) field.select(String(value));
  else throw new Error("This kind of field can't be filled in here");
}

function toPageRect(page: PDFPage, r: ViewRect) {
  const box = page.getCropBox();
  const rotation = page.getRotation().angle;
  const sideways = (((rotation % 360) + 360) % 360) % 180 !== 0;
  const viewHeight = sideways ? box.width : box.height;
  const [a, b, c, d, e, f] = viewMatrix(rotation, box);
  const at = (x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
  const p1 = at(r.x, viewHeight - r.y);
  const p2 = at(r.x + r.w, viewHeight - r.y - r.h);
  return {
    x: Math.min(p1.x, p2.x),
    y: Math.min(p1.y, p2.y),
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y),
  };
}

type PageRect = ReturnType<typeof toPageRect>;
const NEW_NAMES: Record<FieldKind, string> = {
  text: "Text",
  date: "Date",
  checkbox: "Checkbox",
  dropdown: "Dropdown",
};

function create(
  doc: PDFDocument,
  kind: FieldKind,
  name: string,
  page: PDFPage,
  rect: PageRect,
  options?: string[],
): PDFField {
  const form = doc.getForm();
  // pdf-lib draws the border outside the box it is given, so hand it a box that much smaller.
  const borderWidth = 0.75;
  const inner = {
    x: rect.x + borderWidth / 2,
    y: rect.y + borderWidth / 2,
    width: Math.max(1, rect.width - borderWidth),
    height: Math.max(1, rect.height - borderWidth),
    borderWidth,
  };
  const look = { ...inner, borderColor: rgb(0.5, 0.53, 0.6) };
  if (kind === "checkbox") {
    const box = form.createCheckBox(name);
    box.addToPage(page, inner);
    return box;
  }
  if (kind === "dropdown") {
    const list = form.createDropdown(name);
    list.setOptions(options ?? ["Option 1", "Option 2"]);
    list.addToPage(page, look);
    return list;
  }
  const text = form.createTextField(name);
  text.addToPage(page, look);
  if (kind === "date") setDate(doc, text, true);
  return text;
}

/** Adds a new fillable field to a page and returns the name it was given. */
export async function addField(
  bytes: Uint8Array,
  kind: FieldKind,
  pageIndex: number,
  rect: ViewRect,
): Promise<{ bytes: Uint8Array; name: string }> {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(pageIndex);
  const taken = new Set(
    doc
      .getForm()
      .getFields()
      .map((f) => f.getName()),
  );
  let n = 1;
  while (taken.has(`${NEW_NAMES[kind]} ${n}`)) n++;
  const name = `${NEW_NAMES[kind]} ${n}`;
  create(doc, kind, name, page, toPageRect(page, rect));
  return { bytes: await doc.save(), name };
}

/** Drops page entries that point at boxes which no longer exist, so PDF readers don't report the file as damaged. */
function pruneBoxes(doc: PDFDocument) {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const item = annots.get(i);
      if (item instanceof PDFRef && !doc.context.lookup(item)) annots.remove(i);
    }
  }
}

/** Removes a field and its boxes from the document. */
export async function removeField(bytes: Uint8Array, target: FieldTarget): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  doc.getForm().removeField(locate(doc, target).field);
  pruneBoxes(doc);
  return doc.save();
}

/** Switches a field to another kind, keeping its name, label and place on the page. What was filled in is kept only between text and date. */
export async function changeFieldType(
  bytes: Uint8Array,
  target: FieldTarget,
  kind: FieldKind,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const { field } = locate(doc, target);
  const from = kindOf(field);
  const [widget, ...more] = field.acroField.getWidgets();
  if (!from || !widget || more.length)
    throw new Error("This field can't be changed to another kind");
  if (from === kind) return bytes;
  const textual = (k: FieldKind) => k === "text" || k === "date";
  if (textual(from) && textual(kind)) {
    setDate(doc, field, kind === "date");
    return doc.save();
  }
  const ref = refIndex(doc).get(widget.dict);
  const page = doc.getPages().find((p) => ref && p.node.Annots()?.indexOf(ref) !== undefined);
  if (!page) throw new Error("This field's page could not be found");
  const name = field.getName();
  const label = field.acroField.dict.get(PDFName.of("TU"));
  const rect = widget.getRectangle();
  doc.getForm().removeField(field);
  pruneBoxes(doc);
  const made = create(doc, kind, name, page, rect);
  if (label) made.acroField.dict.set(PDFName.of("TU"), label);
  return doc.save();
}

/** Moves or resizes one box of a field on its page. */
export async function moveField(
  bytes: Uint8Array,
  target: FieldTarget,
  pageIndex: number,
  rect: ViewRect,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const { field, box } = locate(doc, target);
  const widgets = field.acroField.getWidgets();
  const widget = widgets.find((w) => w.dict === box) ?? widgets[0];
  if (!widget) throw new Error("This field has no box to move");
  const before = widget.getRectangle();
  const after = toPageRect(doc.getPage(pageIndex), rect);
  widget.setRectangle(after);
  if (Math.abs(before.width - after.width) > 0.5 || Math.abs(before.height - after.height) > 0.5) {
    // Redraw the field at its new size; without this its contents would be stretched.
    try {
      if (field instanceof PDFTextField || field instanceof PDFDropdown)
        field.defaultUpdateAppearances(await doc.embedFont(StandardFonts.Helvetica));
      else if (field instanceof PDFCheckBox) field.defaultUpdateAppearances();
    } catch {
      // Keep the stretched look rather than lose the change.
    }
  }
  return doc.save();
}
