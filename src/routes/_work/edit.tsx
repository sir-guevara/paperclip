import { createFileRoute } from "@tanstack/react-router";
import { useInitialTool } from "@/components/editor/EditToolbar";

export const Route = createFileRoute("/_work/edit")({
  validateSearch: (search: Record<string, unknown>): { tool?: string } => {
    const tool = search["tool"];
    return typeof tool === "string" ? { tool } : {};
  },
  head: () => ({
    meta: [
      { title: "Edit & sign a PDF — Paperclip" },
      { name: "description", content: "Type on a PDF, draw, highlight, and add your signature or initials. Free and private." },
      { property: "og:title", content: "Edit & sign a PDF — Paperclip" },
      { property: "og:description", content: "Type on a PDF, draw, highlight, and add your signature or initials." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EditPage,
});

function EditPage() {
  const { tool } = Route.useSearch();
  // Editing happens on the page with the toolbar above it, so this tab has no side panel.
  useInitialTool(tool);
  return null;
}
