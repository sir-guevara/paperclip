import { createFileRoute } from "@tanstack/react-router";
import { FileText, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FileDrop } from "@/components/FileDrop";
import { ToolPage } from "@/components/ToolPage";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useWorkspace } from "@/components/Workspace";
import { COMPRESS_LEVELS, compressByFlattening, compressPdf, type CompressLevel } from "@/lib/pdf/compress";
import { formatBytes } from "@/lib/pdf/download";
import { buildDownload } from "@/lib/pdf/export";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_work/compress")({
  head: () => ({
    meta: [
      { title: "Compress a PDF — Paperclip" },
      { name: "description", content: "Make a PDF smaller so it's easy to email or upload. Free and private." },
      { property: "og:title", content: "Compress a PDF — Paperclip" },
      { property: "og:description", content: "Make a PDF smaller so it's easy to email or upload." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CompressPage,
});

function CompressPage() {
  const { doc, marks, open, replace } = useWorkspace();
  const [level, setLevel] = useState<CompressLevel>("balanced");
  const [flatten, setFlatten] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ before: number; after: number } | null>(null);

  const run = async () => {
    if (!doc) return;
    setProgress("Starting…");
    setOutcome(null);
    try {
      const before = doc.bytes.length;
      if (flatten) {
        const baked = await buildDownload(doc.bytes, marks, false);
        const out = await compressByFlattening(baked, level, (d, t) => setProgress(`Page ${d} of ${t}`));
        if (out.length < before) replace(out, []);
        setOutcome({ before, after: Math.min(before, out.length) });
      } else {
        const out = await compressPdf(doc.bytes, level, (d, t) => setProgress(`Picture ${d} of ${t}`));
        if (out.length < before) replace(out);
        setOutcome({ before, after: Math.min(before, out.length) });
      }
    } catch {
      toast.error("Couldn't compress this file. Please try again.");
    } finally {
      setProgress(null);
    }
  };

  const saved = outcome ? Math.round((1 - outcome.after / outcome.before) * 100) : 0;

  return (
    <ToolPage title="Compress a PDF" intro="Shrink your document so it's quick to email or upload.">
      {!doc ? (
        <FileDrop onFiles={(f) => f[0] && void open(f[0])} />
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
            <FileText className="size-5 shrink-0 text-muted-foreground" />
            <p className="min-w-0 flex-1 truncate font-medium">{doc.name}</p>
            <span className="shrink-0 text-sm text-muted-foreground">{formatBytes(doc.bytes.length)}</span>
          </div>
          <div role="radiogroup" aria-label="Compression level" className="grid gap-3">
            {(Object.keys(COMPRESS_LEVELS) as CompressLevel[]).map((key) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={level === key}
                onClick={() => setLevel(key)}
                className={cn(
                  "rounded-xl border-2 bg-card p-4 text-left transition-colors",
                  level === key ? "border-primary bg-primary-soft" : "border-border hover:border-input",
                )}
              >
                <span className="block font-semibold">{COMPRESS_LEVELS[key].label}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{COMPRESS_LEVELS[key].hint}</span>
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4">
            <Switch checked={flatten} onCheckedChange={setFlatten} className="mt-0.5" aria-label="Flatten for extra savings" />
            <span className="text-sm">
              <span className="block font-medium">Flatten for extra savings</span>
              <span className="block text-muted-foreground">
                Turns every page into a picture. Text can't be selected and fields can't be filled afterwards. Leave
                off to keep the document as it is and only shrink its pictures.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-4">
            <Button size="lg" className="w-full" onClick={() => void run()} disabled={!!progress}>
              {progress ? (
                <>
                  <Loader2 className="animate-spin" /> {progress}
                </>
              ) : (
                "Compress PDF"
              )}
            </Button>
            {outcome && (
              <p className="text-sm" role="status">
                {saved > 0 ? (
                  <>
                    <span className="font-semibold text-success">{saved}% smaller</span> — {formatBytes(outcome.before)} →{" "}
                    {formatBytes(outcome.after)}
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    This document is already about as small as it can get this way, so it was left unchanged.
                  </span>
                )}
              </p>
            )}
          </div>
        </div>
      )}
    </ToolPage>
  );
}
