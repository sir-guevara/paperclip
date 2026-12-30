import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import type { Mark } from "@/lib/pdf/annotate";
import { readFile } from "@/lib/pdf/download";
import { setFieldValues, type FieldFill, type FieldTarget } from "@/lib/pdf/fields";
import { countPages } from "@/lib/pdf/merge";

/**
 * `rev` goes up each time the contents change. `shown` goes up only when the pages need to be read
 * and drawn again; filling in a field on the page doesn't need that, the page already shows it.
 */
export type WorkingDoc = { name: string; bytes: Uint8Array; rev: number; shown: number };

type Workspace = {
  /** The one PDF every tool works on. `rev` goes up each time its contents change. */
  doc: WorkingDoc | null;
  /** Text, drawings, highlights and signatures added in the editor; kept editable until download. */
  marks: Mark[];
  setMarks: Dispatch<SetStateAction<Mark[]>>;
  open: (file: File) => Promise<boolean>;
  replace: (bytes: Uint8Array, marks?: Mark[]) => void;
  /**
   * Applies a change to the newest contents; changes made in quick succession run one after another.
   * A change that moves pages also says how the marks follow their pages.
   */
  update: (change: (bytes: Uint8Array) => Promise<Uint8Array | Changed>) => Promise<void>;
  /**
   * Notes a field filled in on the page. The page shows it at once; it is written into the
   * document a moment later, together with any others, so quick clicks stay quick.
   */
  fill: (target: FieldTarget, value: string | boolean) => void;
  /** Writes pending fills now and resolves with the newest contents. Use before reading `doc.bytes` for a file to hand out. */
  settle: () => Promise<Uint8Array | null>;
  close: () => void;
};

export type Changed = { bytes: Uint8Array; marks: (marks: Mark[]) => Mark[] };

const Ctx = createContext<Workspace | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [doc, setDoc] = useState<WorkingDoc | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const latest = useRef<Uint8Array | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const fills = useRef<FieldFill[]>([]);
  const timer = useRef<number | undefined>(undefined);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const batch = fills.current;
    if (!batch.length) return queue.current;
    fills.current = [];
    queue.current = queue.current.then(async () => {
      const before = latest.current;
      if (!before) return;
      try {
        const out = await setFieldValues(before, batch);
        if (latest.current !== before) return;
        latest.current = out.bytes;
        setDoc((d) => (d ? { ...d, bytes: out.bytes, rev: d.rev + 1 } : d));
        if (out.failed.length)
          toast.error(`Couldn't save what you filled in for: ${out.failed.join(", ")}`);
      } catch {
        toast.error("Couldn't save what you filled in to the document.");
      }
    });
    return queue.current;
  }, []);

  const fill = useCallback(
    (target: FieldTarget, value: string | boolean) => {
      fills.current.push({ target, value });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 700);
    },
    [flush],
  );

  const settle = useCallback(async () => {
    await flush();
    await queue.current;
    return latest.current;
  }, [flush]);

  const open = useCallback(async (file: File) => {
    try {
      const bytes = await readFile(file);
      await countPages(bytes);
      setMarks([]);
      latest.current = bytes;
      fills.current = [];
      setDoc((d) => ({
        name: file.name,
        bytes,
        rev: (d?.rev ?? 0) + 1,
        shown: (d?.shown ?? 0) + 1,
      }));
      return true;
    } catch {
      toast.error(`Couldn't open ${file.name}. It may be password-protected or damaged.`);
      return false;
    }
  }, []);

  const replace = useCallback((bytes: Uint8Array, next?: Mark[]) => {
    latest.current = bytes;
    fills.current = [];
    setDoc((d) => (d ? { ...d, bytes, rev: d.rev + 1, shown: d.shown + 1 } : d));
    if (next) setMarks(next);
  }, []);

  const update = useCallback(
    (change: (bytes: Uint8Array) => Promise<Uint8Array | Changed>) => {
      void flush();
      queue.current = queue.current.then(async () => {
        const before = latest.current;
        if (!before) return;
        try {
          const result = await change(before);
          if (latest.current !== before) return; // the document was closed or swapped meanwhile
          const out = result instanceof Uint8Array ? result : result.bytes;
          latest.current = out;
          setDoc((d) => (d ? { ...d, bytes: out, rev: d.rev + 1, shown: d.shown + 1 } : d));
          if (!(result instanceof Uint8Array)) setMarks(result.marks);
        } catch (error) {
          console.error("Couldn't save that change to the document.", error);
          const detail =
            error instanceof Error ? error.message : typeof error === "string" ? error : "";
          toast.error(
            detail
              ? `Couldn't save that change: ${detail}`
              : "Couldn't save that change to the document.",
          );
        }
      });
      return queue.current;
    },
    [flush],
  );

  const close = useCallback(() => {
    window.clearTimeout(timer.current);
    fills.current = [];
    latest.current = null;
    setDoc(null);
    setMarks([]);
  }, []);

  const value = useMemo(
    () => ({ doc, marks, setMarks, open, replace, update, fill, settle, close }),
    [doc, marks, open, replace, update, fill, settle, close],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): Workspace {
  const ws = useContext(Ctx);
  if (!ws) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ws;
}
