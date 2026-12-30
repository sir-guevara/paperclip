import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  Combine,
  FileSignature,
  Lock,
  Minimize2,
  PenLine,
  TextCursorInput,
  Type,
} from "lucide-react";
import { FileDrop } from "@/components/FileDrop";
import { useWorkspace } from "@/components/Workspace";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Paperclip — simple PDF editor and filler" },
      {
        name: "description",
        content:
          "One simple PDF editor for everyday office work: fill in forms, type on pages, sign, initial, merge and compress. Optional accounts, files stay on your device.",
      },
      { property: "og:title", content: "Paperclip — simple PDF editor and filler" },
      {
        property: "og:description",
        content: "Fill in, edit, sign, merge and compress PDFs right in your browser.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const tools = [
  {
    to: "/edit",
    tool: "text",
    icon: Type,
    title: "Fill in and type",
    text: "Click a form field or anywhere on the page and type.",
  },
  {
    to: "/edit",
    tool: "sign",
    icon: FileSignature,
    title: "Sign and initial",
    text: "Draw or type your signature, then place it.",
  },
  {
    to: "/edit",
    tool: "highlight",
    icon: PenLine,
    title: "Mark up",
    text: "Highlight passages and draw on any page.",
  },
  {
    to: "/fields",
    icon: TextCursorInput,
    title: "Form fields",
    text: "Rename fields and change their labels.",
  },
  { to: "/merge", icon: Combine, title: "Merge", text: "Add other PDFs and put them in order." },
  {
    to: "/compress",
    icon: Minimize2,
    title: "Compress",
    text: "Make the file smaller for email or upload.",
  },
] as const;

const steps = [
  {
    n: 1,
    title: "Open your PDF",
    text: "Choose a file from your computer. It is not uploaded anywhere.",
  },
  {
    n: 2,
    title: "Do what you need",
    text: "Fill, sign, mark up, merge or compress — all on the same document.",
  },
  {
    n: 3,
    title: "Download",
    text: "Save the finished PDF. Flatten it only if you want it locked.",
  },
];

function Index() {
  const { doc, open } = useWorkspace();
  const navigate = useNavigate();
  return (
    <div>
      <section className="border-b border-border bg-primary-soft">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-center lg:py-16">
          <div>
            <h1 className="text-4xl leading-tight sm:text-5xl">
              One simple PDF editor for everyday office work
            </h1>
            <p className="mt-4 max-w-xl text-lg text-muted-foreground">
              Fill in forms, type on pages, sign, merge and compress. Open a document once and do
              everything in one place.
            </p>
            <p className="mt-5 flex items-center gap-2 text-sm font-medium">
              <Lock className="size-4 text-primary" /> Sign in is optional. Your files stay on your
              device.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4 shadow-sheet">
            {doc ? (
              <div className="p-2">
                <p className="text-sm text-muted-foreground">You are working on</p>
                <p className="mt-1 truncate text-lg font-semibold">{doc.name}</p>
                <Link
                  to="/edit"
                  className="mt-4 inline-flex h-10 items-center rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Continue editing
                </Link>
              </div>
            ) : (
              <FileDrop
                title="Open a PDF to start"
                onFiles={(f) => {
                  const first = f[0];
                  if (first)
                    void open(first).then((ok) => {
                      if (ok) void navigate({ to: "/edit" });
                    });
                }}
              />
            )}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-12">
        <h2 className="text-2xl">What you can do</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((t) => {
            const body = (
              <>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
                  <t.icon className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-lg font-semibold group-hover:underline">
                    {t.title}
                  </span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{t.text}</span>
                </span>
              </>
            );
            const cls =
              "group flex items-start gap-4 rounded-lg border border-border border-l-4 border-l-primary bg-card p-5 transition-shadow hover:shadow-sheet";
            return "tool" in t ? (
              <Link key={t.title} to={t.to} search={{ tool: t.tool }} className={cls}>
                {body}
              </Link>
            ) : (
              <Link key={t.title} to={t.to} className={cls}>
                {body}
              </Link>
            );
          })}
        </div>

        <h2 className="mt-14 text-2xl">How it works</h2>
        <ol className="mt-6 grid gap-6 sm:grid-cols-3">
          {steps.map((s) => (
            <li key={s.n} className="border-t-4 border-primary pt-4">
              <span className="text-sm font-semibold text-primary">Step {s.n}</span>
              <p className="mt-1 text-lg font-semibold">{s.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
