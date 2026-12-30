import { useEffect, useRef, useState } from "react";
import type { FieldKind, ViewRect } from "@/lib/pdf/fields";
import { cn } from "@/lib/utils";

export type FieldBoxInfo = ViewRect & { id: string; name: string };

export type FieldDesign = {
  boxes: FieldBoxInfo[];
  adding: FieldKind | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onPlace: (rect: ViewRect) => void;
  onMove: (box: FieldBoxInfo, rect: ViewRect) => void;
};

const DEFAULT_SIZE: Record<FieldKind, { w: number; h: number }> = {
  text: { w: 160, h: 20 },
  date: { w: 110, h: 20 },
  dropdown: { w: 160, h: 20 },
  checkbox: { w: 14, h: 14 },
};

type Draft = ViewRect & { id: string };

/**
 * Form Fields tab: lies over a page and shows each field as a box that can be picked, dragged and
 * resized. While a new field is being added, a click or a drag on the page places it.
 */
export function FieldLayer({ design, scale }: { design: FieldDesign; scale: number }) {
  const { boxes, adding, selected, onSelect, onPlace, onMove } = design;
  const ref = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  // A finished drag stays where it was dropped until the document has been read again.
  useEffect(() => setDraft(null), [boxes]);

  const drag = (e: React.PointerEvent, at: (dx: number, dy: number) => Draft, done: (last: Draft, moved: boolean) => void) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    let last = at(0, 0);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / scale;
      const dy = (ev.clientY - sy) / scale;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      if (!moved) return;
      last = at(dx, dy);
      setDraft(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      done(last, moved);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onPage = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!adding) return onSelect(null);
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const x0 = (e.clientX - r.left) / scale;
    const y0 = (e.clientY - r.top) / scale;
    drag(
      e,
      (dx, dy) => ({ id: "new", x: Math.min(x0, x0 + dx), y: Math.min(y0, y0 + dy), w: Math.abs(dx), h: Math.abs(dy) }),
      (last) => {
        const size = DEFAULT_SIZE[adding];
        // A plain click places the field at a usual size; dragging draws it to size.
        const rect = last.w < 6 || last.h < 6 ? { x: x0, y: y0 - size.h / 2, ...size } : { x: last.x, y: last.y, w: last.w, h: last.h };
        setDraft({ id: "new", ...rect });
        onPlace(rect);
      },
    );
  };

  const place = (r: ViewRect) => ({ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale });
  const chosen = boxes.find((b) => b.id === selected);
  const chosenRect = chosen && draft?.id === chosen.id ? draft : chosen;

  return (
    <div ref={ref} className={cn("absolute inset-0 z-10 touch-none", adding ? "cursor-crosshair" : "cursor-default")} onPointerDown={onPage}>
      {boxes.map((box) => {
        const r = draft?.id === box.id ? draft : box;
        const on = box.id === selected;
        return (
          <div
            key={box.id}
            role="button"
            tabIndex={0}
            aria-label={`Field ${box.name}`}
            aria-pressed={on}
            data-field-box={box.id}
            title={box.name}
            onKeyDown={(e) => e.key === "Enter" && onSelect(box.id)}
            onPointerDown={(e) => {
              if (adding) return;
              onSelect(box.id);
              drag(
                e,
                (dx, dy) => ({ id: box.id, x: box.x + dx, y: box.y + dy, w: box.w, h: box.h }),
                (last, moved) => moved && onMove(box, last),
              );
            }}
            className={cn(
              "absolute overflow-hidden border text-field-foreground outline-primary focus-visible:outline-2",
              on ? "z-10 border-2 border-primary bg-primary-soft" : "border-primary/50 bg-field/80",
              !adding && "cursor-move",
            )}
            style={{ ...place(r), fontSize: Math.max(8, Math.min(r.h * 0.55, 11) * scale) }}
          >
            <span className="pointer-events-none block truncate px-0.5 leading-tight">{box.name.split(".").pop()}</span>
          </div>
        );
      })}
      {chosen && chosenRect && !adding && (
        <span
          role="slider"
          aria-label="Resize field"
          aria-valuenow={Math.round(chosenRect.w)}
          tabIndex={-1}
          onPointerDown={(e) =>
            drag(
              e,
              (dx, dy) => ({ id: chosen.id, x: chosen.x, y: chosen.y, w: Math.max(8, chosen.w + dx), h: Math.max(8, chosen.h + dy) }),
              (last, moved) => moved && onMove(chosen, last),
            )
          }
          className="absolute z-20 size-3.5 cursor-nwse-resize rounded-full border-2 border-card bg-primary"
          style={{ left: (chosenRect.x + chosenRect.w) * scale - 6, top: (chosenRect.y + chosenRect.h) * scale - 6 }}
        />
      )}
      {draft?.id === "new" && <div className="pointer-events-none absolute border-2 border-dashed border-primary bg-primary-soft/70" style={place(draft)} />}
    </div>
  );
}
