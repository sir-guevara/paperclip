import { createFileRoute } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, FileText, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FileDrop } from "@/components/FileDrop";
import { ToolPage } from "@/components/ToolPage";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/components/Workspace";
import { cn } from "@/lib/utils";
import { formatBytes, readFile } from "@/lib/pdf/download";
import { countPages, imageToPdf, isImageFile, mergeAround } from "@/lib/pdf/merge";

export const Route = createFileRoute("/_work/merge")({
  head: () => ({
    meta: [
      { title: "Merge PDFs — Paperclip" },
      { name: "description", content: "Join several PDF files into one, in the order you choose. Free and private." },
      { property: "og:title", content: "Merge PDFs — Paperclip" },
      { property: "og:description", content: "Join several PDF files into one, in the order you choose." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MergePage,
});

type Item = { id: string; name: string; size: number; pages: number; bytes: Uint8Array; current?: true };

function MergePage() {
  const { doc, marks, open, replace } = useWorkspace();
  const [extra, setExtra] = useState<Item[]>([]);
  /** Where the working document sits among the added files. */
  const [pos, setPos] = useState(0);
  const [curPages, setCurPages] = useState(0);
  const [busy, setBusy] = useState(false);
  const dragged = useRef<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    void countPages(doc.bytes).then((n) => !cancelled && setCurPages(n));
    return () => {
      cancelled = true;
    };
  }, [doc]);

  const add = async (files: File[]) => {
    let rest = files;
    if (!doc) {
      const [first, ...others] = files;
      if (!first || !(await open(first))) return;
      rest = others;
    }
    for (const file of rest) {
      try {
        const bytes = isImageFile(file) ? await imageToPdf(file) : await readFile(file);
        const pages = await countPages(bytes);
        setExtra((prev) => [...prev, { id: crypto.randomUUID(), name: file.name, size: bytes.length, pages, bytes }]);
      } catch {
        toast.error(`Couldn't open ${file.name}. It may be password-protected, damaged or not a PDF or picture.`);
      }
    }
  };

  const at = Math.min(pos, extra.length);
  const items: Item[] = doc
    ? [
        ...extra.slice(0, at),
        { id: "current", name: doc.name, size: doc.bytes.length, pages: curPages, bytes: doc.bytes, current: true },
        ...extra.slice(at),
      ]
    : [];

  const apply = (next: Item[]) => {
    setPos(next.findIndex((x) => x.current));
    setExtra(next.filter((x) => !x.current));
  };

  const move = (i: number, by: number) => {
    const next = [...items];
    const a = next[i];
    const b = next[i + by];
    if (!a || !b) return;
    next[i] = b;
    next[i + by] = a;
    apply(next);
  };

  /** Drops the dragged file onto another one's place in the list. */
  const dropOn = (targetId: string) => {
    const from = items.findIndex((x) => x.id === dragged.current);
    const to = items.findIndex((x) => x.id === targetId);
    dragged.current = null;
    setOver(null);
    const item = items[from];
    if (!item || to < 0 || from === to) return;
    const next = items.filter((_, i) => i !== from);
    next.splice(to, 0, item);
    apply(next);
  };

  const merge = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      const out = await mergeAround(
        doc.bytes,
        extra.slice(0, at).map((x) => x.bytes),
        extra.slice(at).map((x) => x.bytes),
      );
      // Anything added in the editor moves along with the pages it sits on.
      replace(out.bytes, marks.map((m) => ({ ...m, page: m.page + out.offset })));
      setExtra([]);
      setPos(0);
      toast.success("Files added to your document.");
    } catch {
      toast.error("Something went wrong while merging. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolPage title="Merge files" intro="Add other PDFs or pictures to your document. Drag them, or use the arrows, to put them in order.">
      <div className="space-y-4">
        {items.length > 0 && (
          <ol className="space-y-2">
            {items.map((item, i) => (
              <li
                key={item.id}
                draggable
                onDragStart={(e) => {
                  dragged.current = item.id;
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", item.name);
                }}
                onDragEnd={() => {
                  dragged.current = null;
                  setOver(null);
                }}
                onDragOver={(e) => {
                  if (!dragged.current) return;
                  e.preventDefault();
                  setOver(item.id);
                }}
                onDrop={(e) => {
                  if (!dragged.current) return;
                  e.preventDefault();
                  dropOn(item.id);
                }}
                className={cn(
                  "grid cursor-grab grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-md border bg-card p-3",
                  over === item.id ? "border-primary ring-1 ring-primary" : "border-border",
                )}
              >
                <span className="flex size-9 items-center justify-center rounded-lg bg-primary-soft text-sm font-semibold text-primary">
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 truncate font-medium">
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{item.name}</span>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {item.current ? "Your document · " : ""}
                    {item.pages} {item.pages === 1 ? "page" : "pages"} · {formatBytes(item.size)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center">
                  <Button variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${item.name} up`}>
                    <ArrowUp />
                  </Button>
                  <Button variant="ghost" size="icon-sm" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${item.name} down`}>
                    <ArrowDown />
                  </Button>
                  {!item.current && (
                    <Button variant="ghost" size="icon-sm" onClick={() => apply(items.filter((x) => x.id !== item.id))} aria-label={`Remove ${item.name}`}>
                      <X />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
        <FileDrop
          multiple
          images
          compact={items.length > 0}
          onFiles={(f) => void add(f)}
          title={items.length > 0 ? "Add PDFs or pictures" : "Choose PDF files"}
          hint="or drop them here"
        />
        {items.length > 0 && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {extra.length === 0 ? "Add a file to merge it into your document." : `${items.reduce((n, i) => n + i.pages, 0)} pages in total`}
            </p>
            <Button size="lg" className="w-full" disabled={extra.length === 0 || busy} onClick={() => void merge()}>
              {busy && <Loader2 className="animate-spin" />} Merge {items.length} files
            </Button>
          </div>
        )}
      </div>
    </ToolPage>
  );
}
