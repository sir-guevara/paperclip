import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/Workspace";
import type { Mark, ShapeKind } from "@/lib/pdf/annotate";
import type { FieldKind } from "@/lib/pdf/fields";
import { isShape, type EditorApi, type ShapeStyle, type Tool } from "./PageView";
import { SignaturePad, type Stamp } from "./SignaturePad";

export const TOOL_IDS: Tool[] = ["select", "text", "draw", "highlight", "sign", "initials", "check", "cross", "dot", "rect"];

const SHAPE_DEFAULTS: Record<ShapeKind, ShapeStyle> = {
  check: { stroke: "#111111", fill: null },
  cross: { stroke: "#111111", fill: null },
  dot: { stroke: null, fill: "#111111" },
  rect: { stroke: "#111111", fill: null },
};
type StampKind = "sign" | "initials";
export const isTool = (v: string | undefined): v is Tool => TOOL_IDS.some((t) => t === v);

type EditorState = {
  ed: EditorApi;
  selected: Mark | undefined;
  pickTool: (t: Tool) => void;
  changeColor: (value: string) => void;
  changeSize: (value: number) => void;
  /** The shape whose colours the toolbar shows: the selected one, else the shape tool in use. */
  shape: { kind: ShapeKind; style: ShapeStyle } | null;
  changeShape: (patch: Partial<ShapeStyle>) => void;
  /** Every signature and set of initials made so far; `ed.stamps` holds the one in use for each. */
  savedStamps: Record<StampKind, Stamp[]>;
  newStamp: (kind: StampKind) => void;
  useStamp: (kind: StampKind, id: string) => void;
  removeStamp: (kind: StampKind, id: string) => void;
  /** Form Fields tab: the kind of field about to be placed on the page, and the field picked on the page or in the list. */
  addingField: FieldKind | null;
  setAddingField: (kind: FieldKind | null) => void;
  selectedField: string | null;
  selectField: (id: string | null) => void;
  undo: () => void;
  canUndo: boolean;
};

const Ctx = createContext<EditorState | null>(null);

/** Editing choices shared by the side panel (where tools are picked) and the pages (where they're used). */
export function EditorStateProvider({ children }: { children: ReactNode }) {
  const { marks, setMarks } = useWorkspace();
  const [tool, setTool] = useState<Tool>("text");
  const [color, setColor] = useState("#111111");
  const [textSize, setTextSize] = useState(14);
  const [shapeStyles, setShapeStyles] = useState(SHAPE_DEFAULTS);
  const [addingField, setAddingField] = useState<FieldKind | null>(null);
  const [selectedField, selectField] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savedStamps, setSavedStamps] = useState<Record<StampKind, Stamp[]>>({ sign: [], initials: [] });
  const [stampIds, setStampIds] = useState<Partial<Record<StampKind, string>>>({});
  const stamps = useMemo(() => {
    const out: Partial<Record<StampKind, Stamp>> = {};
    for (const kind of ["sign", "initials"] as const) {
      const list = savedStamps[kind];
      const cur = list.find((s) => s.id === stampIds[kind]) ?? list[list.length - 1];
      if (cur) out[kind] = cur;
    }
    return out;
  }, [savedStamps, stampIds]);
  const [pad, setPad] = useState<"sign" | "initials" | null>(null);

  const remove = useCallback(
    (id: string) => {
      setMarks((prev) => prev.filter((m) => m.id !== id));
      setSelectedId((s) => (s === id ? null : s));
    },
    [setMarks],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.isContentEditable || t?.tagName === "INPUT" || t?.tagName === "TEXTAREA") return;
      if ((e.key === "Delete" || e.key === "Backspace") && selectedId && !editingId) {
        e.preventDefault();
        remove(selectedId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, editingId, remove]);

  const ed: EditorApi = useMemo(
    () => ({
      tool,
      color,
      textSize,
      selectedId,
      editingId,
      stamps,
      shapeStyles,
      add: (m) => setMarks((prev) => [...prev, m]),
      replace: (m) => setMarks((prev) => prev.map((x) => (x.id === m.id ? m : x))),
      remove,
      select: setSelectedId,
      startEdit: setEditingId,
      endEdit: (id) => setEditingId((cur) => (cur === id ? null : cur)),
      needStamp: setPad,
    }),
    [tool, color, textSize, selectedId, editingId, stamps, shapeStyles, remove, setMarks],
  );

  const selected = marks.find((m) => m.id === selectedId);
  const shapeKind = selected?.kind === "shape" ? selected.shape : isShape(tool) ? tool : null;
  const shape = shapeKind
    ? { kind: shapeKind, style: selected?.kind === "shape" ? { stroke: selected.stroke, fill: selected.fill } : shapeStyles[shapeKind] }
    : null;

  const value: EditorState = {
    ed,
    selected,
    pickTool: (t) => {
      setTool(t);
      setSelectedId(null);
      if ((t === "sign" || t === "initials") && !stamps[t]) setPad(t);
    },
    changeColor: (v) => {
      setColor(v);
      if (selected && (selected.kind === "text" || selected.kind === "path")) ed.replace({ ...selected, color: v });
    },
    changeSize: (v) => {
      setTextSize(v);
      if (selected?.kind === "text") ed.replace({ ...selected, size: v });
    },
    shape,
    changeShape: (patch) => {
      if (!shape) return;
      const next = { ...shape.style, ...patch };
      // A shape with neither a border nor an inside would be invisible.
      if (!next.stroke && !next.fill) return;
      setShapeStyles((s) => ({ ...s, [shape.kind]: next }));
      if (selected?.kind === "shape") ed.replace({ ...selected, ...next });
    },
    savedStamps,
    newStamp: setPad,
    useStamp: (kind, id) => setStampIds((s) => ({ ...s, [kind]: id })),
    removeStamp: (kind, id) => setSavedStamps((s) => ({ ...s, [kind]: s[kind].filter((x) => x.id !== id) })),
    addingField,
    setAddingField,
    selectedField,
    selectField,
    undo: () => setMarks((p) => p.slice(0, -1)),
    canUndo: marks.length > 0,
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <SignaturePad
        kind={pad}
        onClose={() => setPad(null)}
        onDone={(stamp) => {
          if (pad) {
            const made: Stamp = { ...stamp, id: crypto.randomUUID() };
            setSavedStamps((s) => ({ ...s, [pad]: [...s[pad], made] }));
            setStampIds((s) => ({ ...s, [pad]: made.id }));
          }
          setPad(null);
        }}
      />
    </Ctx.Provider>
  );
}

export function useEditorState(): EditorState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useEditorState must be used inside EditorStateProvider");
  return v;
}
