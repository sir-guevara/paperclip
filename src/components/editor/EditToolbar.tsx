import { Ban, CaseUpper, Check, ChevronDown, Circle, Highlighter, MousePointer2, PenLine, Plus, Shapes, Signature, Square, Trash2, Type, Undo2, X } from "lucide-react";
import { Fragment, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ShapeKind } from "@/lib/pdf/annotate";
import { cn } from "@/lib/utils";
import { isTool, useEditorState } from "./EditorState";
import type { Tool } from "./PageView";
import type { Stamp } from "./SignaturePad";

const TOOLS: { id: Tool; label: string; icon: typeof Type }[] = [
  { id: "select", label: "Move", icon: MousePointer2 },
  { id: "text", label: "Add text", icon: Type },
  { id: "draw", label: "Draw", icon: PenLine },
  { id: "highlight", label: "Highlight", icon: Highlighter },
  { id: "sign", label: "Sign", icon: Signature },
  { id: "initials", label: "Initials", icon: CaseUpper },
];

const COLORS = [
  { value: "#111111", name: "Black" },
  { value: "#1d4ed8", name: "Blue" },
  { value: "#dc2626", name: "Red" },
];
const SIZES = [10, 12, 14, 18, 24];

const SHAPES: { id: ShapeKind; label: string; icon: typeof Type }[] = [
  { id: "check", label: "Check", icon: Check },
  { id: "cross", label: "Cross", icon: X },
  { id: "dot", label: "Dot", icon: Circle },
  { id: "rect", label: "Rectangle", icon: Square },
];
const SHAPE_COLORS = [...COLORS, { value: "#15803d", name: "Green" }];
const FILL_COLORS = [...SHAPE_COLORS, { value: "#fde047", name: "Yellow" }, { value: "#ffffff", name: "White" }];

type SwatchProps = {
  label: string;
  value: string | null;
  options: { value: string; name: string }[];
  /** Offer "None"; false when the shape would otherwise disappear. */
  none: boolean;
  onPick: (value: string | null) => void;
};

/** A labelled row of colour dots, optionally with a "None" choice. */
function Swatches({ label, value, options, none, onPick }: SwatchProps) {
  const ring = (on: boolean) => cn("size-6 shrink-0 rounded-full border-2 border-card ring-2", on ? "ring-primary" : "ring-transparent");
  return (
    <div className="flex shrink-0 items-center gap-1.5" role="radiogroup" aria-label={label}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {none && (
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          aria-label={`${label}: None`}
          title="None"
          onClick={() => onPick(null)}
          className={cn(ring(value === null), "flex items-center justify-center bg-card text-muted-foreground")}
        >
          <Ban className="size-4" />
        </button>
      )}
      {options.map((c) => (
        <button
          key={c.value}
          type="button"
          role="radio"
          aria-checked={value === c.value}
          aria-label={`${label}: ${c.name}`}
          title={c.name}
          onClick={() => onPick(c.value)}
          className={cn(ring(value === c.value), "outline-1 -outline-offset-2 outline-border")}
          style={{ backgroundColor: c.value }}
        />
      ))}
    </div>
  );
}

type StampPickerProps = {
  kind: "sign" | "initials";
  list: Stamp[];
  current: string | undefined;
  onUse: (kind: "sign" | "initials", id: string) => void;
  onRemove: (kind: "sign" | "initials", id: string) => void;
  onNew: (kind: "sign" | "initials") => void;
};

/** The saved signatures (or initials): pick which one the next click places, remove one, or add another. */
function StampPicker({ kind, list, current, onUse, onRemove, onNew }: StampPickerProps) {
  const noun = kind === "sign" ? "signature" : "initials";
  const many = kind === "sign" ? "signatures" : "initials";
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div role="radiogroup" aria-label={`Your ${many}`} className="flex items-center gap-1.5">
        {list.map((s, i) => (
          <div key={s.id} className="group relative">
            <button
              type="button"
              role="radio"
              aria-checked={s.id === current}
              aria-label={`${kind === "sign" ? "Signature" : "Initials"} ${i + 1}`}
              title={`Use ${kind === "sign" ? "signature" : "initials"} ${i + 1}`}
              onClick={() => onUse(kind, s.id)}
              className={cn(
                "flex h-8 w-20 items-center justify-center rounded-md border bg-card px-1.5",
                s.id === current ? "border-primary ring-2 ring-primary" : "border-input hover:bg-accent",
              )}
            >
              <img src={s.dataUrl} alt="" className="max-h-6 max-w-full object-contain" />
            </button>
            <button
              type="button"
              aria-label={`Remove ${kind === "sign" ? "signature" : "initials"} ${i + 1}`}
              title="Remove"
              onClick={() => onRemove(kind, s.id)}
              className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:bg-destructive hover:text-destructive-foreground"
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
      </div>
      <Button size="sm" variant="outline" className="shrink-0" onClick={() => onNew(kind)}>
        <Plus /> {list.length ? `Add another ${noun === "initials" ? "set of initials" : noun}` : `Add ${noun === "initials" ? "initials" : "a signature"}`}
      </Button>
    </div>
  );
}

const HINTS: Record<Tool, string> = {
  select: "Drag anything you added to move it. Double-click text to change it.",
  text: "Click on the page where you want to type.",
  draw: "Press and drag on the page to draw.",
  highlight: "Drag across the area you want to highlight.",
  sign: "Click on the page where your signature should go.",
  initials: "Click on the page wherever your initials should go.",
  check: "Click on the page to place a check mark, or drag to size it.",
  cross: "Click on the page to place a cross, or drag to size it.",
  dot: "Click on the page to place a dot, or drag to size it.",
  rect: "Drag on the page to draw a rectangle.",
};

/** Applies the tool a home page card asked for ("Sign & initial", "Annotate") when arriving. */
export function useInitialTool(initialTool: string | undefined) {
  const { pickTool } = useEditorState();
  useEffect(() => {
    if (isTool(initialTool)) pickTool(initialTool);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTool]);
}

/** The row of editing buttons under the top bar. */
export function EditToolbar() {
  const { ed, selected, pickTool, changeColor, changeSize, shape, changeShape, savedStamps, newStamp, useStamp, removeStamp, undo, canUndo } = useEditorState();
  const activeShape = SHAPES.find((s) => s.id === ed.tool);
  const ShapeIcon = activeShape?.icon ?? Shapes;
  const lineOnly = shape?.kind === "check" || shape?.kind === "cross";
  const { tool, color, textSize, stamps, selectedId } = ed;
  const showColor = tool === "text" || tool === "draw" || selected?.kind === "text" || selected?.kind === "path";
  const showSize = tool === "text" || selected?.kind === "text";
  const stampKind = tool === "sign" || tool === "initials" ? tool : null;

  return (
    <div className="sticky top-14 z-30 flex h-12 items-center gap-3 overflow-x-auto border-b border-border bg-background px-4">
      <div role="toolbar" aria-label="Editing tools" className="flex shrink-0 items-center gap-1">
        {TOOLS.map((t) => (
          <Fragment key={t.id}>
            <Button
              size="sm"
              variant={tool === t.id ? "default" : "outline"}
              aria-pressed={tool === t.id}
              title={HINTS[t.id]}
              onClick={() => pickTool(t.id)}
            >
              <t.icon /> {t.label}
            </Button>
            {t.id === "highlight" && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant={activeShape ? "default" : "outline"}
                    aria-pressed={!!activeShape}
                    aria-label={activeShape ? `Shapes: ${activeShape.label}` : "Shapes"}
                    title="Add a check mark, cross, dot or rectangle"
                  >
                    <ShapeIcon /> {activeShape?.label ?? "Shapes"} <ChevronDown className="opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {SHAPES.map((s) => (
                    <DropdownMenuItem key={s.id} onSelect={() => pickTool(s.id)}>
                      <s.icon /> {s.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </Fragment>
        ))}
      </div>
      {showColor && (
        <div className="flex shrink-0 items-center gap-1.5" role="radiogroup" aria-label="Colour">
          {COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={color === c.value}
              aria-label={c.name}
              onClick={() => changeColor(c.value)}
              className={cn("size-6 rounded-full border-2 border-card ring-2", color === c.value ? "ring-primary" : "ring-transparent")}
              style={{ backgroundColor: c.value }}
            />
          ))}
        </div>
      )}
      {shape && lineOnly && (
        <Swatches label="Colour" value={shape.style.stroke} options={SHAPE_COLORS} none={false} onPick={(v) => changeShape({ stroke: v })} />
      )}
      {shape && !lineOnly && (
        <>
          <Swatches label="Border" value={shape.style.stroke} options={SHAPE_COLORS} none={!!shape.style.fill} onPick={(v) => changeShape({ stroke: v })} />
          <Swatches label="Fill" value={shape.style.fill} options={FILL_COLORS} none={!!shape.style.stroke} onPick={(v) => changeShape({ fill: v })} />
        </>
      )}
      {showSize && (
        <div className="flex shrink-0 items-center gap-0.5" role="radiogroup" aria-label="Text size">
          {SIZES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={textSize === s}
              aria-label={`Text size ${s}`}
              onClick={() => changeSize(s)}
              className={cn("h-7 min-w-7 rounded-md px-1.5 text-xs", textSize === s ? "bg-accent font-semibold" : "text-muted-foreground hover:bg-accent")}
            >
              {s}
            </button>
          ))}
        </div>
      )}
      {stampKind && <StampPicker kind={stampKind} list={savedStamps[stampKind]} current={stamps[stampKind]?.id} onUse={useStamp} onRemove={removeStamp} onNew={newStamp} />}
      <p className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground xl:block">{HINTS[tool]}</p>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Button size="icon-sm" variant="ghost" disabled={!canUndo} onClick={undo} aria-label="Undo">
          <Undo2 />
        </Button>
        <Button size="icon-sm" variant="ghost" disabled={!selectedId} onClick={() => selectedId && ed.remove(selectedId)} aria-label="Delete">
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}
