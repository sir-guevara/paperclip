import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FilePlus2,
  Loader2,
  RotateCw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useWorkspace } from "@/components/Workspace";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { dateFormatOf, looksLikeDate } from "@/lib/pdf/dates";
import {
  addField,
  identifyFieldPurpose,
  moveField,
  setFieldValue,
  type ViewRect,
} from "@/lib/pdf/fields";
import { readFile } from "@/lib/pdf/download";
import {
  countPages,
  deletePage,
  imageToPdf,
  insertPages,
  isImageFile,
  isPdfFile,
  movedIndex,
  movePage,
  rotatePage,
} from "@/lib/pdf/merge";
import { openPdf, renderPageToCanvas, type PdfJsDocument } from "@/lib/pdf/pdfjs";
import { cn } from "@/lib/utils";
import { useEditorState } from "./EditorState";
import type { FieldBoxInfo } from "./FieldLayer";
import { PageView, type EditorApi, type PageField } from "./PageView";

/** `redraw` goes up when something filled in on the page needs it drawn again. */
type PageInfo = {
  w: number;
  h: number;
  fields: PageField[];
  boxes: FieldBoxInfo[];
  redraw: number;
};
type View = { doc: PdfJsDocument; pages: PageInfo[] };

/** What pdf.js reports about a fillable field's box on a page; only the parts used here. */
type Widget = {
  id?: string;
  subtype?: string;
  radioButton?: boolean;
  fieldFlags?: number;
  buttonValue?: string;
  alternativeText?: string;
  maxLen?: number;
  /** Scripts attached to the field, by event; pdf.js hands these over as a Map. */
  actions?: Map<string, string[]> | Record<string, string[]> | null;
  fieldType?: string;
  fieldName?: string;
  fieldValue?: unknown;
  exportValue?: string;
  rect?: number[];
  readOnly?: boolean;
  hidden?: boolean;
  checkBox?: boolean;
  combo?: boolean;
  multiLine?: boolean;
  options?: { exportValue?: string; displayValue?: string }[];
};

function toField(a: Widget, rect: number[]): PageField | null {
  if (a.subtype !== "Widget" || a.readOnly || a.hidden || !a.id) return null;
  const purpose =
    a.fieldType === "Sig" || a.fieldType === "Signature"
      ? "signature"
      : a.fieldType === "Tx"
        ? identifyFieldPurpose(a.fieldName ?? "", a.alternativeText ?? "")
        : null;
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = rect;
  const base = {
    id: a.id,
    name: a.fieldName || a.alternativeText || "Field",
    option: "",
    canClear: true,
    // Field flag (bit 26) "radios in unison".
    unison: ((a.fieldFlags ?? 0) & (1 << 25)) !== 0,
    date: null,
    maxLength: null,
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
    value: "",
    checked: false,
    multiline: false,
    options: [],
  };
  if (purpose) return { ...base, kind: purpose };
  const text = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue;
  if (a.fieldType === "Tx") {
    const acts = a.actions;
    const on = (event: string) => (acts instanceof Map ? acts.get(event) : acts?.[event]) ?? [];
    const scripts = [...on("Format"), ...on("Keystroke")];
    const declared = dateFormatOf(scripts);
    // A calendar needs room; narrow boxes (one digit each, say) stay plain text.
    const roomy = !a.multiLine && base.w >= 48;
    const date =
      declared ??
      (roomy && !scripts.length && looksLikeDate(a.fieldName, a.alternativeText) ? "" : null);
    return {
      ...base,
      kind: "text",
      value: typeof text === "string" ? text : "",
      multiline: !!a.multiLine,
      date: roomy ? date : null,
      maxLength: a.maxLen && a.maxLen > 0 ? a.maxLen : null,
    };
  }
  if (a.fieldType === "Btn" && a.checkBox)
    return {
      ...base,
      kind: "checkbox",
      option: a.exportValue ?? "",
      checked: !!a.exportValue && a.fieldValue === a.exportValue,
    };
  if (a.fieldType === "Btn" && a.radioButton)
    return {
      ...base,
      kind: "radio",
      option: a.buttonValue ?? "",
      checked: !!a.buttonValue && a.fieldValue === a.buttonValue,
      // Field flag (bit 15) "no toggle to off": one answer of the group must stay chosen.
      canClear: ((a.fieldFlags ?? 0) & (1 << 14)) === 0,
    };
  if (a.fieldType === "Ch" && a.combo) {
    const options = (a.options ?? [])
      .map((o) => ({ value: o.exportValue ?? "", label: o.displayValue ?? o.exportValue ?? "" }))
      .filter((o) => o.value !== "");
    return { ...base, kind: "select", value: typeof text === "string" ? text : "", options };
  }
  return null;
}

type ThumbProps = {
  doc: PdfJsDocument;
  index: number;
  count: number;
  size: PageInfo;
  active: boolean;
  /** Where a dragged page or dropped file would land relative to this page. */
  mark: "before" | "after" | null;
  onGo: () => void;
  onMove: (to: number) => void;
  onRotate: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
};

function Thumb({
  doc,
  index,
  count,
  size,
  active,
  mark,
  onGo,
  onMove,
  onRotate,
  onDelete,
  onDragStart,
  onDragEnd,
}: ThumbProps) {
  const ref = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setVisible(true),
      {
        rootMargin: "400px 0px",
      },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible || !canvas) return;
    let cancelled = false;
    const stop = new AbortController();
    const draw = () => {
      const buffer = document.createElement("canvas");
      renderPageToCanvas(doc, index + 1, 260 / size.w, buffer, stop.signal)
        .then(() => {
          if (cancelled) return;
          canvas.width = buffer.width;
          canvas.height = buffer.height;
          canvas.getContext("2d")?.drawImage(buffer, 0, 0);
        })
        .catch(() => undefined);
    };
    // After something was filled in, let the page itself be drawn first; the preview can follow.
    const wait = size.redraw > 0 ? window.setTimeout(draw, 500) : (draw(), undefined);
    return () => {
      cancelled = true;
      window.clearTimeout(wait);
      stop.abort();
    };
  }, [visible, doc, index, size.w, size.redraw]);

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const arrow =
    "rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30";
  return (
    <div ref={ref} data-thumb className="relative text-center">
      {mark && (
        <span
          aria-hidden
          className={cn(
            "absolute inset-x-0 h-1 rounded-full bg-primary",
            mark === "before" ? "-top-2.5" : "-bottom-2.5",
          )}
        />
      )}
      <div
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", `Page ${index + 1}`);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        onClick={onGo}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onGo()}
        aria-label={`Go to page ${index + 1}`}
        aria-current={active ? "page" : undefined}
        title="Click to go to this page, drag to move it"
        className="group block w-full cursor-grab outline-offset-4 outline-primary focus-visible:outline-2"
      >
        <canvas
          ref={canvasRef}
          className={cn(
            "pointer-events-none w-full bg-card shadow-sheet outline-offset-2 transition-shadow group-hover:outline-2 group-hover:outline-input",
            active && "outline-2 outline-primary group-hover:outline-primary",
          )}
          style={{ aspectRatio: `${size.w} / ${size.h}` }}
        />
      </div>
      <div className="mt-1 flex items-center justify-center gap-0.5">
        <button
          type="button"
          className={arrow}
          disabled={index === 0}
          onClick={() => onMove(index - 1)}
          aria-label={`Move page ${index + 1} up`}
        >
          <ChevronUp className="size-3.5" />
        </button>
        <span
          className={cn(
            "min-w-4 text-xs",
            active ? "font-semibold text-foreground" : "text-muted-foreground",
          )}
        >
          {index + 1}
        </span>
        <button
          type="button"
          className={arrow}
          disabled={index === count - 1}
          onClick={() => onMove(index + 1)}
          aria-label={`Move page ${index + 1} down`}
        >
          <ChevronDown className="size-3.5" />
        </button>
        <button
          type="button"
          className={arrow}
          onClick={onRotate}
          aria-label={`Rotate page ${index + 1}`}
          title="Rotate page clockwise"
        >
          <RotateCw className="size-3.5" />
        </button>
        <button
          type="button"
          className={arrow}
          disabled={count <= 1}
          onClick={onDelete}
          aria-label={`Delete page ${index + 1}`}
          title="Delete page"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/**
 * The open document: page thumbnails on the left, the pages themselves, and page/zoom controls.
 * Always on screen; `editing` decides whether clicks use the chosen editing tool.
 */
export function DocumentView({ editing, designing }: { editing: boolean; designing: boolean }) {
  const { doc: wsDoc, marks, update, fill: noteFill } = useWorkspace();
  const { ed, addingField, setAddingField, selectedField, selectField } = useEditorState();
  /** The name of a field that was just added, to pick it once the document has been read again. */
  const justAdded = useRef<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [fit, setFit] = useState(800);
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);
  const [deletingPage, setDeletingPage] = useState(false);
  const [thumbs, setThumbs] = useState(true);
  const areaRef = useRef<HTMLDivElement>(null);
  const shown = useRef<PdfJsDocument | null>(null);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFit(Math.max(240, Math.min(900, el.clientWidth - 32))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Show the shared document, and refresh it whenever a tool has changed it. The pages already
  // on screen stay until the new version is ready, so nothing blinks.
  // Filling in a field doesn't count: the page already shows it (see `fill` below).
  const shownRev = wsDoc?.shown;
  const bytesRef = useRef(wsDoc?.bytes);
  bytesRef.current = wsDoc?.bytes;
  useEffect(() => {
    const bytes = bytesRef.current;
    if (!bytes) return;
    let cancelled = false;
    (async () => {
      try {
        const doc = await openPdf(bytes);
        const pages: PageInfo[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          const vp = page.getViewport({ scale: 1 });
          const widgets = (await page.getAnnotations()) as Widget[];
          const fields: PageField[] = [];
          const boxes: FieldBoxInfo[] = [];
          for (const a of widgets) {
            if (a.subtype !== "Widget" || !a.rect || !a.id) continue;
            const [rx1 = 0, ry1 = 0, rx2 = 0, ry2 = 0] = a.rect;
            const [x1 = 0, y1 = 0] = vp.convertToViewportPoint(rx1, ry1) as number[];
            const [x2 = 0, y2 = 0] = vp.convertToViewportPoint(rx2, ry2) as number[];
            const f = toField(a, [x1, y1, x2, y2]);
            if (f) fields.push(f);
            boxes.push({
              id: a.id,
              name: a.fieldName || "Field",
              x: Math.min(x1, x2),
              y: Math.min(y1, y2),
              w: Math.abs(x2 - x1),
              h: Math.abs(y2 - y1),
            });
          }
          pages.push({ w: vp.width, h: vp.height, fields, boxes, redraw: 0 });
        }
        if (cancelled) {
          void doc.loadingTask.destroy();
          return;
        }
        const old = shown.current;
        shown.current = doc;
        setView({ doc, pages });
        const added = justAdded.current;
        const fresh = added
          ? pages.flatMap((p) => p.boxes).find((b) => b.name === added)
          : undefined;
        if (fresh) {
          justAdded.current = null;
          selectField(fresh.id);
        }
        // Give pages a moment to stop drawing from the old copy before closing it.
        if (old) setTimeout(() => void old.loadingTask.destroy(), 3000);
      } catch {
        if (!cancelled) toast.error("Couldn't show this PDF.");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownRev]);

  useEffect(() => () => void shown.current?.loadingTask.destroy(), []);

  // Track which page is in view for the thumbnails and the page counter.
  const count = view?.pages.length ?? 0;
  useEffect(() => {
    if (!count) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const mid = window.innerHeight / 2;
      for (let n = 1; n <= count; n++) {
        const r = document.getElementById(`page-${n}`)?.getBoundingClientRect();
        if (r && r.bottom > mid) {
          setCurrent(n);
          return;
        }
      }
      setCurrent(count);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [count, zoom]);

  const go = (n: number) =>
    document
      .getElementById(`page-${Math.max(1, Math.min(count, n))}`)
      ?.scrollIntoView({ block: "start" });
  const step = (by: number) => {
    const i = ZOOMS.indexOf(zoom);
    setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + by))] ?? 1);
  };

  const api: EditorApi = useMemo(() => (editing ? ed : { ...ed, tool: "select" }), [ed, editing]);
  /**
   * A field was filled in on the page. Show it at once: tell pdf.js the new value and draw just the
   * pages it sits on again, with the form's own tick marks. The document itself is updated a
   * moment later by the workspace, so clicking stays quick however large the file is.
   */
  const fill = useCallback(
    (field: PageField, value: string | boolean) => {
      const button = field.kind === "checkbox" || field.kind === "radio";
      setView((v) => {
        if (!v) return v;
        const pages = v.pages.map((page) => {
          let touched = false;
          const fields = page.fields.map((f) => {
            let next = f;
            if (f.id === field.id)
              next = button ? { ...f, checked: value === true } : { ...f, value: String(value) };
            else if (button && f.name === field.name && f.kind === field.kind) {
              // The other boxes of the same field: the same answer follows along, another answer is cleared.
              const follows =
                value === true && f.option === field.option && (f.kind === "checkbox" || f.unison);
              next = { ...f, checked: follows };
            } else if (!button && f.name === field.name && f.kind === field.kind)
              next = { ...f, value: String(value) };
            if (next === f) return f;
            touched = true;
            v.doc.annotationStorage.setValue(next.id, {
              value: button ? next.checked : next.value,
            });
            return next;
          });
          return touched ? { ...page, fields, redraw: page.redraw + 1 } : page;
        });
        return { ...v, pages };
      });
      noteFill({ name: field.name, id: field.id }, value);
    },
    [noteFill],
  );

  const place = (page: number, rect: ViewRect) => {
    const kind = addingField;
    if (!kind) return;
    setAddingField(null);
    void update(async (b) => {
      const out = await addField(b, kind, page, rect);
      justAdded.current = out.name;
      return out.bytes;
    });
  };
  const move = (page: number, box: FieldBoxInfo, rect: ViewRect) =>
    void update((b) => moveField(b, { name: box.name, id: box.id }, page, rect));

  // The page sidebar: drop PDFs or pictures to add pages, drag a page to move it.
  const [slot, setSlot] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const dragFrom = useRef<number | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);

  const addFiles = async (files: File[], at: number) => {
    const wanted = files.filter((f) => isPdfFile(f) || isImageFile(f));
    if (!wanted.length) {
      toast.error("Only PDFs and pictures can be added.");
      return;
    }
    setAdding(true);
    const first = view?.pages[0];
    const parts: Uint8Array[] = [];
    for (const file of wanted) {
      try {
        const part = isPdfFile(file)
          ? await readFile(file)
          : await imageToPdf(file, first && { w: first.w, h: first.h });
        await countPages(part);
        parts.push(part);
      } catch {
        toast.error(`Couldn't open ${file.name}. It may be password-protected or damaged.`);
      }
    }
    if (parts.length) {
      await update(async (b) => {
        const out = await insertPages(b, parts, at);
        toast.success(out.count === 1 ? "1 page added." : `${out.count} pages added.`);
        // Anything added in the editor stays on the page it was put on.
        return {
          bytes: out.bytes,
          marks: (ms) => ms.map((m) => (m.page >= at ? { ...m, page: m.page + out.count } : m)),
        };
      });
    }
    setAdding(false);
  };

  const movePageTo = (from: number, to: number) => {
    if (from === to || to < 0 || to >= count) return;
    void update(async (b) => ({
      bytes: await movePage(b, from, to),
      marks: (ms) => ms.map((m) => ({ ...m, page: movedIndex(m.page, from, to) })),
    }));
  };

  const deletePageAt = (index: number) => {
    if (count <= 1 || deletingPage) return;
    setDeleteTarget(index);
  };

  const confirmDeletePage = async () => {
    const index = deleteTarget;
    if (index === null || count <= 1 || deletingPage) return;
    setDeletingPage(true);
    try {
      await update(async (b) => ({
        bytes: await deletePage(b, index),
        marks: (ms) =>
          ms
            .filter((m) => m.page !== index)
            .map((m) => (m.page > index ? { ...m, page: m.page - 1 } : m)),
      }));
    } finally {
      setDeletingPage(false);
      setDeleteTarget(null);
    }
  };

  const rotatePageAt = (index: number) => {
    void update((b) => rotatePage(b, index));
  };

  /** The gap (0 = before the first page) nearest to where the pointer is. */
  const slotAt = (e: React.DragEvent) => {
    const thumbsEls = Array.from(navRef.current?.querySelectorAll("[data-thumb]") ?? []);
    const i = thumbsEls.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    });
    return i < 0 ? thumbsEls.length : i;
  };
  const ours = (e: React.DragEvent) =>
    dragFrom.current !== null || e.dataTransfer.types.includes("Files");

  const top = editing
    ? "md:top-[6.5rem] md:h-[calc(100vh-6.5rem)]"
    : "md:top-14 md:h-[calc(100vh-3.5rem)]";

  return (
    <div className="flex min-w-0 flex-1">
      <aside
        className={cn(
          "relative hidden shrink-0 border-r border-border bg-background md:sticky md:block",
          top,
          thumbs ? "w-44" : "w-0",
        )}
      >
        {thumbs && view && (
          <nav
            ref={navRef}
            aria-label="Pages"
            className={cn(
              "h-full space-y-4 overflow-y-auto px-6 py-5",
              slot !== null && "bg-primary-soft",
            )}
            onDragOver={(e) => {
              if (!ours(e)) return;
              e.preventDefault();
              setSlot(slotAt(e));
            }}
            onDragLeave={(e) =>
              !e.currentTarget.contains(e.relatedTarget as Node | null) && setSlot(null)
            }
            onDrop={(e) => {
              if (!ours(e)) return;
              e.preventDefault();
              const at = slotAt(e);
              const from = dragFrom.current;
              const files = Array.from(e.dataTransfer.files);
              dragFrom.current = null;
              setSlot(null);
              if (files.length) void addFiles(files, at);
              else if (from !== null) movePageTo(from, at > from ? at - 1 : at);
            }}
          >
            {view.pages.map((size, i) => (
              <Thumb
                key={`${shownRev}-${i}`}
                doc={view.doc}
                index={i}
                count={count}
                size={size}
                active={current === i + 1}
                mark={slot === i ? "before" : slot === count && i === count - 1 ? "after" : null}
                onGo={() => go(i + 1)}
                onMove={(to) => movePageTo(i, to)}
                onRotate={() => rotatePageAt(i)}
                onDelete={() => deletePageAt(i)}
                onDragStart={() => (dragFrom.current = i)}
                onDragEnd={() => {
                  dragFrom.current = null;
                  setSlot(null);
                }}
              />
            ))}
            <button
              type="button"
              disabled={adding}
              onClick={() => pickRef.current?.click()}
              className="flex w-full flex-col items-center gap-1 rounded-md border border-dashed border-input bg-card px-1 py-3 text-xs text-muted-foreground hover:border-primary hover:text-foreground"
            >
              {adding ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FilePlus2 className="size-4" />
              )}
              <span className="font-semibold text-foreground">Add pages</span>
              <span>or drop a PDF or picture here</span>
            </button>
            <input
              ref={pickRef}
              type="file"
              multiple
              accept="application/pdf,.pdf,image/*"
              aria-label="Add pages from PDFs or pictures"
              className="sr-only"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) void addFiles(files, count);
              }}
            />
          </nav>
        )}
        <button
          type="button"
          onClick={() => setThumbs(!thumbs)}
          aria-label={thumbs ? "Hide page previews" : "Show page previews"}
          aria-expanded={thumbs}
          className="absolute top-1/2 -right-3 z-10 flex h-10 w-6 -translate-y-1/2 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-sm hover:text-foreground"
        >
          {thumbs ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
      </aside>

      <div ref={areaRef} className="min-w-0 flex-1 overflow-x-auto px-4 pt-6 pb-24">
        {!view ? (
          <div className="flex items-center justify-center gap-2 py-24 text-muted-foreground">
            <Loader2 className="animate-spin" /> Opening your PDF…
          </div>
        ) : (
          <div className="w-max min-w-full space-y-6">
            {view.pages.map((size, i) => (
              <PageView
                key={`${shownRev}-${i}`}
                doc={view.doc}
                index={i}
                size={size}
                redraw={size.redraw}
                width={Math.min(fit, Math.max(240, size.w * 1.6)) * zoom}
                marks={marks.filter((m) => m.page === i)}
                fields={size.fields}
                onFill={fill}
                design={
                  designing
                    ? {
                        boxes: size.boxes,
                        adding: addingField,
                        selected: selectedField,
                        onSelect: selectField,
                        onPlace: (rect) => place(i, rect),
                        onMove: (box, rect) => move(i, box, rect),
                      }
                    : undefined
                }
                ed={api}
              />
            ))}
          </div>
        )}
      </div>

      {view && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-2">
          <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-background px-2 py-1.5 text-sm shadow-sheet">
            <button
              type="button"
              onClick={() => pickRef.current?.click()}
              disabled={adding}
              aria-label="Add pages"
              title="Add pages"
              className="rounded-md p-1.5 hover:bg-accent disabled:opacity-40 md:hidden"
            >
              {adding ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FilePlus2 className="size-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => go(current - 1)}
              disabled={current <= 1}
              aria-label="Previous page"
              className="rounded-md p-1.5 hover:bg-accent disabled:opacity-40"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="min-w-14 text-center tabular-nums" aria-live="polite">
              {current} / {count}
            </span>
            <button
              type="button"
              onClick={() => go(current + 1)}
              disabled={current >= count}
              aria-label="Next page"
              className="rounded-md p-1.5 hover:bg-accent disabled:opacity-40"
            >
              <ChevronRight className="size-4" />
            </button>
            <span className="mx-1 h-5 w-px bg-border md:hidden" />
            <button
              type="button"
              onClick={() => rotatePageAt(current - 1)}
              aria-label="Rotate current page clockwise"
              title="Rotate page clockwise"
              className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 hover:bg-accent"
            >
              <RotateCw className="size-4" />
              <span>Rotate</span>
            </button>
            <button
              type="button"
              onClick={() => deletePageAt(current - 1)}
              disabled={count <= 1}
              aria-label="Delete current page"
              title="Delete page"
              className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 hover:bg-accent disabled:opacity-40"
            >
              <Trash2 className="size-4" />
              <span>Delete</span>
            </button>
            <span className="mx-1 h-5 w-px bg-border" />
            <button
              type="button"
              onClick={() => step(-1)}
              disabled={zoom === ZOOMS[0]}
              aria-label="Zoom out"
              className="rounded-md p-1.5 hover:bg-accent disabled:opacity-40"
            >
              <ZoomOut className="size-4" />
            </button>
            <span className="min-w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => step(1)}
              disabled={zoom === ZOOMS[ZOOMS.length - 1]}
              aria-label="Zoom in"
              className="rounded-md p-1.5 hover:bg-accent disabled:opacity-40"
            >
              <ZoomIn className="size-4" />
            </button>
          </div>
        </div>
      )}

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && !deletingPage && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete page {deleteTarget === null ? "" : deleteTarget + 1}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This page will be removed from the document. You can’t undo this change.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingPage}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingPage}
              onClick={(event) => {
                event.preventDefault();
                void confirmDeletePage();
              }}
              className="inline-flex items-center gap-2 bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletingPage && <Loader2 className="size-4 animate-spin" />}
              {deletingPage ? "Deleting…" : "Delete page"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
