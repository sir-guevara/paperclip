import { CheckCircle2, Download, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { baseName, deliverFile, formatBytes, pdfBlob } from "@/lib/pdf/download";
import { buildDownload } from "@/lib/pdf/export";
import { useWorkspace } from "./Workspace";

/** The open document's name with Download and Close, shown in the header on every page. */
export function DocBar() {
  const { doc, marks, settle, close } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [flatten, setFlatten] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);

  useEffect(() => {
    if (!open || !doc) return;
    let cancelled = false;
    setBlob(null);
    // Fields just filled in on the page are written into the document first.
    settle()
      .then((bytes) => buildDownload(bytes ?? doc.bytes, marks, flatten))
      .then((bytes) => !cancelled && setBlob(pdfBlob(bytes)))
      .catch(() => {
        if (cancelled) return;
        toast.error(flatten ? "Couldn't flatten this PDF. Try downloading without flattening." : "Couldn't prepare this PDF.");
        if (flatten) setFlatten(false);
        else setOpen(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, doc, marks, flatten]);

  if (!doc) return null;
  const filename = `${baseName(doc.name)}-${flatten ? "flattened" : "edited"}.pdf`;

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button
        size="sm"
        className="bg-background font-semibold text-foreground hover:bg-background/90"
        onClick={() => {
          (document.activeElement as HTMLElement | null)?.blur();
          setFlatten(false);
          setOpen(true);
        }}
      >
        <Download /> Download
      </Button>
      <Button size="icon-sm" variant="ghost" className="text-header-foreground hover:bg-header-foreground/15 hover:text-header-foreground" onClick={close} aria-label="Close this PDF">
        <X />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-lg overflow-y-auto p-4 sm:max-h-[calc(100dvh-2rem)] sm:w-full sm:rounded-lg sm:p-6">
          <DialogHeader>
            <DialogTitle className="pr-7 text-xl sm:text-2xl">Download your PDF</DialogTitle>
            <DialogDescription>
              Includes everything you've done so far. You can keep working afterwards.
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4">
            <Switch checked={flatten} onCheckedChange={setFlatten} className="mt-0.5" aria-label="Flatten" />
            <span className="text-sm">
              <span className="block font-medium">Flatten</span>
              <span className="block text-muted-foreground">
                Locks in filled-in fields so nobody can change them. Leave off to keep the form fillable.
              </span>
            </span>
          </label>
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
              {blob ? (
                <>
                  <CheckCircle2 className="size-4 shrink-0 text-success" />
                  <span className="truncate">
                    {filename} · {formatBytes(blob.size)}
                  </span>
                </>
              ) : (
                <>
                  <Loader2 className="size-4 animate-spin" /> Preparing…
                </>
              )}
            </p>
            <Button className="w-full shrink-0 sm:w-auto" disabled={!blob} onClick={() => blob && void deliverFile(blob, filename)}>
              <Download /> Download PDF
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
