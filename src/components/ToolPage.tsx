import type { ReactNode } from "react";

/** One tool's controls, sized for the side panel. */
export function ToolPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="p-4">
      <h2 className="text-xl">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{intro}</p>
      <div className="mt-5">{children}</div>
    </div>
  );
}
