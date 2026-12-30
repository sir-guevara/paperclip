import { CalendarDays } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate } from "@/lib/pdf/dates";
import {
  TEXT_LINE_HEIGHT,
  pathData,
  shapeLineWidth,
  shapePath,
  type Mark,
  type ShapeKind,
  type TextMark,
} from "@/lib/pdf/annotate";
import { renderPageToCanvas, type PdfJsDocument } from "@/lib/pdf/pdfjs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { FieldLayer, type FieldDesign } from "./FieldLayer";
import type { Stamp } from "./SignaturePad";

export type Tool = "select" | "text" | "draw" | "highlight" | "sign" | "initials" | ShapeKind;
export type ShapeStyle = { stroke: string | null; fill: string | null };
export const SHAPE_KINDS: ShapeKind[] = ["check", "cross", "dot", "rect"];
export const isShape = (t: string): t is ShapeKind => SHAPE_KINDS.some((s) => s === t);

export type EditorApi = {
  tool: Tool;
  color: string;
  textSize: number;
  selectedId: string | null;
  editingId: string | null;
  stamps: Partial<Record<"sign" | "initials", Stamp>>;
  /** The colours each kind of shape is drawn with next. */
  shapeStyles: Record<ShapeKind, ShapeStyle>;
  add: (m: Mark) => void;
  replace: (m: Mark) => void;
  remove: (id: string) => void;
  select: (id: string | null) => void;
  startEdit: (id: string) => void;
  endEdit: (id: string) => void;
  needStamp: (kind: "sign" | "initials") => void;
};

const HIGHLIGHT = "#ffe14d";
const newId = () => crypto.randomUUID();

function shift(m: Mark, dx: number, dy: number): Mark {
  if (m.kind === "path")
    return { ...m, points: m.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  return { ...m, x: m.x + dx, y: m.y + dy };
}

function TextBox({
  mark,
  scale,
  ed,
  onGrab,
}: {
  mark: TextMark;
  scale: number;
  ed: EditorApi;
  onGrab: (e: React.PointerEvent) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const editing = ed.editingId === mark.id;
  const selected = ed.selectedId === mark.id;

  useEffect(() => {
    const el = ref.current;
    if (!editing || !el) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editing]);

  const commit = () => {
    const text = (ref.current?.textContent ?? "").replace(/\n+$/, "");
    if (!text.trim()) ed.remove(mark.id);
    else if (text !== mark.text) ed.replace({ ...mark, text });
    ed.endEdit(mark.id);
  };

  return (
    <div
      ref={ref}
      data-mark="text"
      contentEditable={editing ? "plaintext-only" : false}
      suppressContentEditableWarning
      spellCheck={false}
      onBlur={editing ? commit : undefined}
      onKeyDown={(e) => {
        if (!editing) return;
        e.stopPropagation();
        if (e.key === "Escape") e.currentTarget.blur();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (editing) {
          e.stopPropagation();
          return;
        }
        if (ed.tool === "text") {
          e.stopPropagation();
          ed.select(mark.id);
          ed.startEdit(mark.id);
        } else if (ed.tool === "select") onGrab(e);
      }}
      onDoubleClick={() => ed.tool === "select" && ed.startEdit(mark.id)}
      className={cn(
        "absolute min-w-2 whitespace-pre rounded-xs outline-offset-2 outline-primary",
        editing ? "cursor-text outline-2 outline-dashed" : "touch-none select-none",
        !editing && selected && "outline-2",
        !editing && ed.tool === "select" && "cursor-move",
      )}
      style={{
        left: mark.x * scale,
        top: mark.y * scale,
        fontSize: mark.size * scale,
        lineHeight: TEXT_LINE_HEIGHT,
        color: mark.color,
        fontFamily: "Helvetica, Arial, sans-serif",
      }}
    >
      {mark.text}
    </div>
  );
}

export type PageField = {
  /** This box's own id in the PDF; several boxes can share one field name. */
  id: string;
  name: string;
  kind: "text" | "checkbox" | "radio" | "select" | "signature" | "initials";
  /** For a checkbox or choice button: the answer this box stands for. */
  option: string;
  /** Choice buttons that stand for the same answer switch together (the form's "in unison" setting). */
  unison: boolean;
  /** Whether clicking a chosen box clears it: always for a checkbox, for a choice button only if the form allows it. */
  canClear: boolean;
  /** For a text box that holds a date: how the date is written, such as "mm/dd/yyyy" (empty for the reader's usual style). */
  date: string | null;
  maxLength: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
  value: string;
  checked: boolean;
  multiline: boolean;
  options: { value: string; label: string }[];
};

type FieldProps = {
  field: PageField;
  scale: number;
  passive: boolean;
  page: number;
  ed: EditorApi;
  onFill: (field: PageField, value: string | boolean) => void;
};

/** A fillable field of the PDF, shown as a live box on top of the page. */
function FieldBox({ field, scale, passive, page, ed, onFill }: FieldProps) {
  const [value, setValue] = useState(field.value);
  const [checked, setChecked] = useState(field.checked);
  const [picking, setPicking] = useState(false);
  const focused = useRef(false);

  // Follow the document each time it is read again (for example after a change in the Form fields
  // panel, or when another answer of the same group was chosen) unless the user is typing here.
  useEffect(() => {
    if (focused.current) return;
    setValue(field.value);
    setChecked(field.checked);
  }, [field]);

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const shared = {
    "data-field": field.name,
    "aria-label": field.name,
    title: field.name,
    onPointerDown: stop,
    onMouseDown: stop,
    style: {
      left: field.x * scale,
      top: field.y * scale,
      width: field.w * scale,
      height: field.h * scale,
      fontSize: Math.max(7, Math.min(field.h * 0.62, 12)) * scale,
    },
  };
  const box = cn(
    "absolute rounded-none border-0 bg-field text-field-foreground outline-primary focus:outline-2",
    passive && "pointer-events-none",
  );
  const commit = () => {
    focused.current = false;
    if (value !== field.value) onFill(field, value);
  };

  if (field.kind === "signature" || field.kind === "initials") {
    const kind = field.kind;
    const stampKind = kind === "signature" ? "sign" : "initials";
    const stamp = ed.stamps[stampKind];
    const placeStamp = () => {
      if (!stamp) {
        ed.needStamp(stampKind);
        return;
      }
      const ratio = Math.max(stamp.ratio, 0.1);
      const maxWidth = field.w || (kind === "signature" ? 160 : 72);
      const maxHeight = field.h || (kind === "signature" ? 42 : 28);
      const width = Math.min(maxWidth, maxHeight * ratio);
      const height = width / ratio;
      const boxWidth = field.w || width;
      const boxHeight = field.h || height;
      const id = crypto.randomUUID();
      ed.add({
        id,
        page,
        kind: "image",
        x: field.x + (boxWidth - width) / 2,
        y: field.y + (boxHeight - height) / 2,
        w: width,
        h: height,
        dataUrl: stamp.dataUrl,
      });
      ed.select(id);
    };
    return (
      <button
        {...shared}
        type="button"
        onClick={placeStamp}
        className="absolute flex items-center justify-center overflow-hidden border border-dashed border-primary/70 bg-primary-soft/80 px-1 text-center font-medium text-primary hover:bg-primary-soft"
      >
        {stamp
          ? `Place ${kind === "signature" ? "signature" : "initials"}`
          : `Add ${kind === "signature" ? "signature" : "initials"}`}
      </button>
    );
  }

  if (field.kind === "checkbox" || field.kind === "radio") {
    const radio = field.kind === "radio";
    // The tick itself is the PDF's own, drawn with the page underneath; this is only the place to
    // click, tinted like the other fields.
    return (
      <button
        {...shared}
        type="button"
        role={radio ? "radio" : "checkbox"}
        aria-checked={checked}
        aria-label={field.option ? `${field.name}: ${field.option}` : field.name}
        data-option={field.option}
        onClick={() => {
          const next = checked ? !field.canClear : true;
          if (next === checked) return;
          setChecked(next);
          onFill(field, next);
        }}
        className={cn(
          "absolute cursor-pointer bg-field mix-blend-multiply outline-primary focus-visible:outline-2 active:bg-primary/40",
          radio && "rounded-full",
          passive && "pointer-events-none",
        )}
      />
    );
  }
  if (field.kind === "select")
    return (
      <Select
        value={value}
        onValueChange={(v) => {
          setValue(v);
          onFill(field, v);
        }}
      >
        <SelectTrigger {...shared} className={cn(box, "h-auto px-1 py-0 shadow-none")}>
          <SelectValue placeholder="Choose…" />
        </SelectTrigger>
        <SelectContent>
          {field.options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  if (field.multiline)
    return (
      <textarea
        {...shared}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={() => (focused.current = true)}
        onBlur={commit}
        className={cn(box, "resize-none px-1 py-0.5 leading-tight")}
      />
    );
  const input = (
    <input
      {...shared}
      type="text"
      value={value}
      maxLength={field.maxLength ?? undefined}
      onChange={(e) => setValue(e.target.value)}
      onFocus={() => (focused.current = true)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={cn(box, "px-1")}
    />
  );
  if (field.date === null) return input;
  const side = Math.min(field.h, field.w / 3) * scale;
  const pick = (day: Date | undefined) => {
    setPicking(false);
    if (!day) return;
    const text = field.date
      ? formatDate(day, field.date)
      : day.toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" });
    setValue(text);
    if (text !== field.value) onFill(field, text);
  };
  return (
    <>
      {input}
      <Popover open={picking} onOpenChange={setPicking}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Pick a date for ${field.name}`}
            data-date-for={field.name}
            onPointerDown={stop}
            onMouseDown={stop}
            className={cn(
              "absolute flex items-center justify-center text-primary outline-primary hover:bg-primary-soft focus-visible:outline-2",
              passive && "pointer-events-none",
            )}
            style={{
              left: (field.x + field.w) * scale - side,
              top: field.y * scale,
              width: side,
              height: field.h * scale,
            }}
          >
            <CalendarDays style={{ width: side * 0.7, height: side * 0.7 }} />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end" onPointerDown={stop} onMouseDown={stop}>
          <Calendar
            mode="single"
            captionLayout="dropdown"
            startMonth={new Date(1920, 0)}
            endMonth={new Date(2100, 11)}
            onSelect={pick}
          />
        </PopoverContent>
      </Popover>
    </>
  );
}

type Props = {
  doc: PdfJsDocument;
  index: number;
  size: { w: number; h: number };
  /** Goes up when something filled in on this page needs it drawn again. */
  redraw: number;
  width: number;
  marks: Mark[];
  fields: PageField[];
  onFill: (field: PageField, value: string | boolean) => void;
  /** Present in the Form Fields tab, where fields are arranged rather than filled in. */
  design?: FieldDesign | undefined;
  ed: EditorApi;
};

export function PageView({
  doc,
  index,
  size,
  redraw,
  width,
  marks,
  fields,
  onFill,
  design,
  ed,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [draft, setDraft] = useState<Mark | null>(null);
  const draftRef = useRef<Mark | null>(null);
  const scale = width / size.w;
  const height = size.h * scale;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible || !canvas) return;
    const renderScale = Math.min(2, 2400 / size.w);
    let cancelled = false;
    // Draw off screen first so the page doesn't flash blank when the document changes.
    const buffer = document.createElement("canvas");
    const stop = new AbortController();
    renderPageToCanvas(doc, index + 1, renderScale, buffer, stop.signal)
      .then(() => {
        if (cancelled) return;
        canvas.width = buffer.width;
        canvas.height = buffer.height;
        canvas.getContext("2d")?.drawImage(buffer, 0, 0);
      })
      .catch((e) => !cancelled && console.error(e));
    return () => {
      cancelled = true;
      stop.abort();
    };
  }, [visible, doc, index, size.w, redraw]);

  const point = (e: { clientX: number; clientY: number }) => {
    const r = wrapRef.current?.getBoundingClientRect();
    return r ? { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale } : { x: 0, y: 0 };
  };

  const setBoth = (m: Mark | null) => {
    draftRef.current = m;
    setDraft(m);
  };

  const grab = (e: React.PointerEvent, mark: Mark, mode: "move" | "resize") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    ed.select(mark.id);
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / scale;
      const dy = (ev.clientY - sy) / scale;
      if (mode === "resize" && mark.kind === "image") {
        const w = Math.max(16, mark.w + dx);
        ed.replace({ ...mark, w, h: w / (mark.w / mark.h) });
      } else if (mode === "resize" && mark.kind === "shape") {
        ed.replace({ ...mark, w: Math.max(6, mark.w + dx), h: Math.max(6, mark.h + dy) });
      } else ed.replace(shift(mark, dx, dy));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const p = point(e);
    const { tool } = ed;
    if (tool === "select") {
      ed.select(null);
    } else if (tool === "text") {
      const id = newId();
      ed.add({
        id,
        page: index,
        kind: "text",
        x: p.x,
        y: p.y - ed.textSize * 0.6,
        text: "",
        size: ed.textSize,
        color: ed.color,
      });
      ed.select(id);
      ed.startEdit(id);
    } else if (tool === "draw" || tool === "highlight") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setBoth(
        tool === "draw"
          ? { id: newId(), page: index, kind: "path", points: [p], color: ed.color, width: 2 }
          : {
              id: newId(),
              page: index,
              kind: "highlight",
              x: p.x,
              y: p.y,
              w: 0,
              h: 0,
              color: HIGHLIGHT,
            },
      );
    } else if (isShape(tool)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setBoth({
        id: newId(),
        page: index,
        kind: "shape",
        shape: tool,
        x: p.x,
        y: p.y,
        w: 0,
        h: 0,
        ...ed.shapeStyles[tool],
      });
    } else {
      const stamp = ed.stamps[tool];
      if (!stamp) {
        ed.needStamp(tool);
        return;
      }
      const w = tool === "sign" ? Math.min(160, size.w * 0.4) : Math.min(60, size.w * 0.2);
      const h = w / stamp.ratio;
      const id = newId();
      ed.add({
        id,
        page: index,
        kind: "image",
        x: p.x - w / 2,
        y: p.y - h / 2,
        w,
        h,
        dataUrl: stamp.dataUrl,
      });
      ed.select(id);
    }
  };

  const moveDraft = (e: React.PointerEvent) => {
    const d = draftRef.current;
    if (!d) return;
    const p = point(e);
    if (d.kind === "path") setBoth({ ...d, points: [...d.points, p] });
    else if (d.kind === "highlight" || d.kind === "shape") {
      const ox = (d as { ox?: number }).ox ?? d.x;
      const oy = (d as { oy?: number }).oy ?? d.y;
      // The draft remembers where the drag began (ox, oy) so it can grow in any direction.
      setBoth(
        Object.assign(
          {
            ...d,
            x: Math.min(ox, p.x),
            y: Math.min(oy, p.y),
            w: Math.abs(p.x - ox),
            h: Math.abs(p.y - oy),
          },
          { ox, oy },
        ),
      );
    }
  };

  const finish = () => {
    const d = draftRef.current;
    if (!d) return;
    setBoth(null);
    if (d.kind === "highlight") {
      if (d.w < 3 || d.h < 3) return;
      ed.add({
        id: d.id,
        page: d.page,
        kind: "highlight",
        x: d.x,
        y: d.y,
        w: d.w,
        h: d.h,
        color: d.color,
      });
    } else if (d.kind === "shape") {
      // A plain click places the shape at a handy size; dragging draws it to size.
      const clicked = d.w < 3 || d.h < 3;
      const w = clicked ? (d.shape === "rect" ? 120 : 14) : d.w;
      const h = clicked ? (d.shape === "rect" ? 60 : 14) : d.h;
      const x = clicked ? d.x - w / 2 : d.x;
      const y = clicked ? d.y - h / 2 : d.y;
      ed.add({
        id: d.id,
        page: d.page,
        kind: "shape",
        shape: d.shape,
        x,
        y,
        w,
        h,
        stroke: d.stroke,
        fill: d.fill,
      });
      ed.select(d.id);
    } else ed.add(d);
  };

  const all = draft ? [...marks, draft] : marks;
  const grabbable = ed.tool === "select";
  const stampTool = ed.tool === "sign" || ed.tool === "initials";

  return (
    <div
      ref={wrapRef}
      id={`page-${index + 1}`}
      data-testid={`page-${index + 1}`}
      className={cn(
        "relative mx-auto scroll-mt-32 bg-card shadow-sheet",
        ed.tool === "select"
          ? "cursor-default"
          : ed.tool === "text"
            ? "cursor-text"
            : "cursor-crosshair",
        (ed.tool === "draw" || ed.tool === "highlight" || isShape(ed.tool)) && "touch-none",
      )}
      style={{ width, height }}
      onPointerDown={down}
      onPointerMove={moveDraft}
      onPointerUp={finish}
      onPointerCancel={finish}
      onMouseDown={(e) => ed.tool === "text" && e.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 size-full"
        aria-label={`Page ${index + 1}`}
      />
      {!design &&
        fields.map((f) => (
          <FieldBox
            key={f.id}
            field={f}
            scale={scale}
            page={index}
            ed={ed}
            passive={ed.tool !== "select" && ed.tool !== "text"}
            onFill={onFill}
          />
        ))}
      <svg
        viewBox={`0 0 ${size.w} ${size.h}`}
        className="pointer-events-none absolute inset-0 size-full overflow-visible"
      >
        {all.map((m) => {
          const sel = ed.selectedId === m.id;
          if (m.kind === "highlight")
            return (
              <rect
                key={m.id}
                data-mark="highlight"
                x={m.x}
                y={m.y}
                width={m.w}
                height={m.h}
                fill={m.color}
                fillOpacity={0.4}
                className={cn(
                  "mix-blend-multiply",
                  sel && "stroke-primary",
                  grabbable && "cursor-move touch-none",
                )}
                strokeWidth={sel ? 1.5 : 0}
                style={{ pointerEvents: grabbable ? "all" : "none" }}
                onPointerDown={(e) => grab(e, m, "move")}
              />
            );
          if (m.kind === "path")
            return (
              <g
                key={m.id}
                data-mark="path"
                onPointerDown={(e) => grab(e, m, "move")}
                className={cn(grabbable && "cursor-move touch-none")}
              >
                <path
                  d={pathData(m.points)}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  style={{ pointerEvents: grabbable ? "stroke" : "none" }}
                />
                {sel && (
                  <path
                    d={pathData(m.points)}
                    fill="none"
                    className="stroke-primary"
                    strokeOpacity={0.35}
                    strokeWidth={m.width + 5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                <path
                  d={pathData(m.points)}
                  fill="none"
                  stroke={m.color}
                  strokeWidth={m.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          if (m.kind === "shape") {
            const lw = shapeLineWidth(m);
            const stroke = m.stroke ?? "none";
            const fill = m.fill ?? "none";
            const move = cn(grabbable && "cursor-move touch-none");
            // Empty shapes are grabbed by their outline, so what lies inside them stays clickable.
            const hit = {
              pointerEvents: grabbable ? (m.fill || m.shape === "dot" ? "all" : "stroke") : "none",
            } as const;
            return (
              <g
                key={m.id}
                data-mark="shape"
                data-shape={m.shape}
                onPointerDown={(e) => grab(e, m, "move")}
                className={move}
              >
                {m.shape === "rect" ? (
                  <>
                    <rect
                      x={m.x}
                      y={m.y}
                      width={m.w}
                      height={m.h}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={lw}
                    />
                    <rect
                      x={m.x}
                      y={m.y}
                      width={m.w}
                      height={m.h}
                      fill="transparent"
                      stroke="transparent"
                      strokeWidth={12}
                      style={hit}
                    />
                  </>
                ) : m.shape === "dot" ? (
                  <ellipse
                    cx={m.x + m.w / 2}
                    cy={m.y + m.h / 2}
                    rx={m.w / 2}
                    ry={m.h / 2}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={lw}
                    style={hit}
                  />
                ) : (
                  <>
                    <path
                      d={shapePath(m)}
                      fill="none"
                      stroke={m.stroke ?? "#111111"}
                      strokeWidth={lw}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <rect
                      x={m.x}
                      y={m.y}
                      width={m.w}
                      height={m.h}
                      fill="transparent"
                      style={{ pointerEvents: grabbable ? "all" : "none" }}
                    />
                  </>
                )}
              </g>
            );
          }
          return null;
        })}
      </svg>
      {marks.map((m) => {
        if (m.kind === "text")
          return (
            <TextBox key={m.id} mark={m} scale={scale} ed={ed} onGrab={(e) => grab(e, m, "move")} />
          );
        const sel = ed.selectedId === m.id;
        if (m.kind === "shape")
          return sel ? (
            <div
              key={m.id}
              className="pointer-events-none absolute outline-1 outline-offset-4 outline-primary outline-dashed"
              style={{
                left: m.x * scale,
                top: m.y * scale,
                width: m.w * scale,
                height: m.h * scale,
              }}
            >
              <span
                role="slider"
                aria-label="Resize"
                aria-valuenow={Math.round(m.w)}
                tabIndex={-1}
                onPointerDown={(e) => grab(e, m, "resize")}
                className="pointer-events-auto absolute -right-3 -bottom-3 size-4 cursor-nwse-resize touch-none rounded-full border-2 border-card bg-primary"
              />
            </div>
          ) : null;
        if (m.kind !== "image") return null;
        return (
          <div
            key={m.id}
            data-mark="image"
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => (grabbable || stampTool ? grab(e, m, "move") : undefined)}
            className={cn(
              "absolute touch-none select-none outline-offset-2 outline-primary",
              sel && "outline-2",
              (grabbable || stampTool) && "cursor-move",
            )}
            style={{ left: m.x * scale, top: m.y * scale, width: m.w * scale, height: m.h * scale }}
          >
            <img
              src={m.dataUrl}
              alt=""
              draggable={false}
              className="pointer-events-none size-full"
            />
            {sel && (
              <span
                role="slider"
                aria-label="Resize"
                aria-valuenow={Math.round(m.w)}
                tabIndex={-1}
                onPointerDown={(e) => grab(e, m, "resize")}
                className="absolute -right-2 -bottom-2 size-4 cursor-nwse-resize rounded-full border-2 border-card bg-primary"
              />
            )}
          </div>
        );
      })}
      {design && <FieldLayer design={design} scale={scale} />}
    </div>
  );
}
