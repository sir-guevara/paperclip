import { createFileRoute, Outlet, useLocation } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { DocumentView } from "@/components/editor/DocumentView";
import { EditorStateProvider } from "@/components/editor/EditorState";
import { EditToolbar } from "@/components/editor/EditToolbar";
import { FileDrop } from "@/components/FileDrop";
import { useWorkspace } from "@/components/Workspace";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_work")({
  component: WorkLayout,
});

const INTRO: Record<string, { title: string; intro: string }> = {
  "/edit": { title: "Edit & sign a PDF", intro: "Type on the page, fill in fields, draw, highlight, and add your signature or initials." },
  "/fields": { title: "Form fields", intro: "Add fields to a PDF, move and resize them, change their type, name and label." },
  "/merge": { title: "Merge PDFs", intro: "Start with one PDF, then add others and put them in order." },
  "/compress": { title: "Compress a PDF", intro: "Shrink a file so it's quick to email or upload." },
};

function WorkLayout() {
  const { doc, open, settle } = useWorkspace();
  const path = useLocation({ select: (l) => l.pathname });
  const [panel, setPanel] = useState(true);
  const editing = path.startsWith("/edit");

  // Switching tabs always brings that tab's panel back.
  useEffect(() => setPanel(true), [path]);
  // Other tools read the document itself, so write what was filled in on the page before they do.
  useEffect(() => void settle(), [path, settle]);

  if (!doc) {
    const info = INTRO[path] ?? INTRO["/edit"];
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
        <h1 className="text-3xl sm:text-4xl">{info?.title}</h1>
        <p className="mt-3 max-w-xl text-muted-foreground">{info?.intro}</p>
        <div className="mt-8">
          <FileDrop onFiles={(f) => f[0] && void open(f[0])} />
        </div>
      </div>
    );
  }

  return (
    <EditorStateProvider>
      {editing && <EditToolbar />}
      <div className="flex flex-col bg-desk md:flex-row">
        <DocumentView editing={editing} designing={path.startsWith("/fields")} />
        <aside
          aria-label="Tool options"
          className={cn(
            "relative order-first shrink-0 border-b border-border bg-background md:sticky md:top-14 md:order-last md:h-[calc(100vh-3.5rem)] md:border-b-0 md:border-l",
            editing && "hidden",
            panel ? "md:w-[340px]" : "md:w-0",
          )}
        >
          <div hidden={!panel} className="max-h-[55vh] overflow-y-auto md:h-full md:max-h-none">
            <Outlet />
          </div>
          <button
            type="button"
            onClick={() => setPanel(!panel)}
            aria-label={panel ? "Hide panel" : "Show panel"}
            aria-expanded={panel}
            className="absolute top-1/2 -left-3 z-10 hidden h-10 w-6 -translate-y-1/2 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-sm hover:text-foreground md:flex"
          >
            {panel ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
          </button>
        </aside>
      </div>
    </EditorStateProvider>
  );
}
