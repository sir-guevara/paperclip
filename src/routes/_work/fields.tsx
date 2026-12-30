import { createFileRoute } from "@tanstack/react-router";
import { CalendarDays, ListChecks, Loader2, SquareCheck, TextCursorInput, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FileDrop } from "@/components/FileDrop";
import { ToolPage } from "@/components/ToolPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useEditorState } from "@/components/editor/EditorState";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/Workspace";
import {
  applyFieldEdits,
  changeFieldType,
  fieldNameError,
  readFields,
  removeField,
  type FieldEdit,
  type FieldInfo,
  type FieldKind,
} from "@/lib/pdf/fields";

export const Route = createFileRoute("/_work/fields")({
  head: () => ({
    meta: [
      { title: "Add and edit PDF form fields — Paperclip" },
      { name: "description", content: "Add fillable fields to a PDF, move them, change their type, name and label." },
      { property: "og:title", content: "Add and edit PDF form fields — Paperclip" },
      { property: "og:description", content: "Add fillable fields to a PDF and change their type, name and label." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: FieldsPage,
});

type Row = FieldInfo & { newName: string; newLabel: string; newValue: string; newOptions: string };

const KINDS: { id: FieldKind; label: string; icon: typeof Loader2 }[] = [
  { id: "text", label: "Text box", icon: TextCursorInput },
  { id: "checkbox", label: "Checkbox", icon: SquareCheck },
  { id: "dropdown", label: "Dropdown", icon: ListChecks },
  { id: "date", label: "Date", icon: CalendarDays },
];

const fullName = (r: FieldInfo) => (r.parent ? `${r.parent}.${r.name}` : r.name);
const choices = (text: string) => text.split("\n").map((o) => o.trim()).filter(Boolean);

function FieldsPage() {
  const { doc, open, replace, update } = useWorkspace();
  const { addingField, setAddingField, selectedField, selectField } = useEditorState();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef<Row[]>([]);
  latest.current = rows ?? [];

  // Leaving the tab ends "add a field".
  useEffect(() => () => setAddingField(null), [setAddingField]);

  // Read the fields from the shared document, and again whenever it changes. Edits that are typed
  // in but not applied yet survive a change made on the page (adding, moving, changing a type).
  useEffect(() => {
    if (!doc) {
      setRows(null);
      return;
    }
    let cancelled = false;
    readFields(doc.bytes)
      .then((fields) => {
        if (cancelled) return;
        const before = new Map(latest.current.map((r) => [fullName(r), r]));
        setRows(
          fields.map((x) => {
            const old = before.get(fullName(x));
            const options = (x.options ?? []).join("\n");
            return {
              ...x,
              newName: old && old.newName !== old.name ? old.newName : x.name,
              newLabel: old && old.newLabel !== old.label ? old.newLabel : x.label,
              newValue: old && old.value !== undefined && old.newValue !== old.value ? old.newValue : (x.value ?? ""),
              newOptions: old && old.options && old.newOptions !== old.options.join("\n") ? old.newOptions : options,
            };
          }),
        );
      })
      .catch(() => !cancelled && setRows([]));
    return () => {
      cancelled = true;
    };
  }, [doc]);

  // Bring the field picked on the page into view in the list.
  useEffect(() => {
    if (selectedField) document.querySelector(`[data-field-row~="${selectedField}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedField, rows]);

  const list = rows ?? [];
  const patch = (index: number, p: Partial<Row>) =>
    setRows((prev) => (prev ?? []).map((r) => (r.index === index ? { ...r, ...p } : r)));

  const errorFor = (row: Row): string | null => {
    const basic = fieldNameError(row.newName);
    if (basic) return basic;
    const clash = list.some(
      (r) => r.index !== row.index && r.parent === row.parent && r.newName.trim() === row.newName.trim(),
    );
    if (clash) return "Another field already has this name";
    return row.options && choices(row.newOptions).length === 0 ? "A dropdown needs at least one choice" : null;
  };

  const edits: FieldEdit[] = list.flatMap((r) => {
    const e: FieldEdit = { index: r.index };
    if (r.newName.trim() !== r.name) e.name = r.newName;
    if (r.newLabel !== r.label) e.label = r.newLabel;
    if (r.value !== undefined && r.newValue !== r.value) e.value = r.newValue;
    if (r.options && choices(r.newOptions).join("\n") !== r.options.join("\n")) e.options = choices(r.newOptions);
    return Object.keys(e).length > 1 ? [e] : [];
  });
  const hasErrors = list.some((r) => errorFor(r) !== null);

  const save = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      const out = await applyFieldEdits(doc.bytes, edits);
      if (out.skipped.length) toast.warning(`Couldn't change the text in: ${out.skipped.join(", ")}`);
      else toast.success("Fields updated in your document.");
      latest.current = [];
      replace(out.bytes);
    } catch {
      toast.error("Something went wrong while saving. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const undo = () =>
    setRows((prev) =>
      (prev ?? []).map((r) => ({ ...r, newName: r.name, newLabel: r.label, newValue: r.value ?? "", newOptions: (r.options ?? []).join("\n") })),
    );

  const target = (row: Row) => {
    const id = row.ids[0];
    return id ? { name: fullName(row), id } : { name: fullName(row) };
  };
  const pick = (row: Row) => {
    const id = row.ids[0];
    if (!id) return;
    selectField(id);
    document.querySelector(`[data-field-box="${id}"]`)?.scrollIntoView({ block: "center" });
  };

  return (
    <ToolPage title="Form fields" intro="Add fields, drag them on the page to move or resize, and change their type, name and label.">
      {!doc ? (
        <FileDrop onFiles={(f) => f[0] && void open(f[0])} title="Choose a PDF" />
      ) : rows === null ? (
        <div className="flex items-center justify-center gap-2 rounded-md border border-border bg-card py-16 text-muted-foreground">
          <Loader2 className="animate-spin" /> Reading fields…
        </div>
      ) : (
        <div className="space-y-4">
          <section aria-label="Add a field" className="rounded-md border border-border bg-card p-3">
            <h2 className="text-sm font-semibold">Add a field</h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {KINDS.map((k) => (
                <Button
                  key={k.id}
                  size="sm"
                  variant={addingField === k.id ? "default" : "outline"}
                  aria-pressed={addingField === k.id}
                  className="justify-start"
                  onClick={() => setAddingField(addingField === k.id ? null : k.id)}
                >
                  <k.icon /> {k.label}
                </Button>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {addingField ? "Now click on the page where it should go, or drag to draw its size." : "Pick a kind, then click on the page."}
            </p>
          </section>

          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{doc.name}</span> ·{" "}
            {rows.length === 0 ? "no fields yet" : `${rows.length} ${rows.length === 1 ? "field" : "fields"}`}
          </p>
          <ul className="space-y-3">
            {rows.map((row) => {
              const err = errorFor(row);
              const on = !!selectedField && row.ids.includes(selectedField);
              return (
                <li
                  key={row.index}
                  data-field-row={row.ids.join(" ")}
                  aria-current={on ? "true" : undefined}
                  className={cn("rounded-md border bg-card p-4", on ? "border-primary ring-1 ring-primary" : "border-border")}
                >
                  <div className="mb-3 flex items-center gap-2 text-xs">
                    {row.canConvert && row.kind ? (
                      <Select
                        value={row.kind}
                        onValueChange={(v) => {
                          const kind = KINDS.find((k) => k.id === v)?.id;
                          if (kind) void update((b) => changeFieldType(b, target(row), kind));
                        }}
                      >
                        <SelectTrigger size="sm" aria-label="Field type" className="h-7 w-36 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {KINDS.map((k) => (
                            <SelectItem key={k.id} value={k.id}>
                              {k.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="rounded-sm bg-primary-soft px-2 py-1 font-medium text-primary">{row.type}</span>
                    )}
                    {row.parent && <span className="min-w-0 truncate text-muted-foreground">in {row.parent}</span>}
                    <div className="ml-auto flex shrink-0 gap-1">
                      {row.ids.length > 0 && (
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => pick(row)}>
                          Show
                        </Button>
                      )}
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Remove field ${row.name}`}
                        title="Remove this field"
                        onClick={() => void update((b) => removeField(b, target(row)))}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  <div className="grid gap-3">
                    <label className="block text-sm">
                      <span className="mb-1 block font-medium">Field name</span>
                      <Input
                        value={row.newName}
                        aria-invalid={!!err}
                        onFocus={() => row.ids[0] && selectField(row.ids[0])}
                        onChange={(e) => patch(row.index, { newName: e.target.value })}
                      />
                      {err && <span className="mt-1 block text-destructive">{err}</span>}
                    </label>
                    <label className="block text-sm">
                      <span className="mb-1 block font-medium">Label</span>
                      <Input
                        value={row.newLabel}
                        placeholder="Shown when hovering the field"
                        onChange={(e) => patch(row.index, { newLabel: e.target.value })}
                      />
                    </label>
                    {row.options && (
                      <label className="block text-sm">
                        <span className="mb-1 block font-medium">Choices (one per line)</span>
                        <Textarea rows={3} value={row.newOptions} onChange={(e) => patch(row.index, { newOptions: e.target.value })} />
                      </label>
                    )}
                    {row.value !== undefined && (
                      <label className="block text-sm">
                        <span className="mb-1 block font-medium">Filled-in text</span>
                        <Input value={row.newValue} onChange={(e) => patch(row.index, { newValue: e.target.value })} />
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.length > 0 && (
            <div className="sticky bottom-2 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card p-3 shadow-sheet">
              <p className="text-sm text-muted-foreground">
                {edits.length === 0 ? "No changes yet" : `${edits.length} ${edits.length === 1 ? "field" : "fields"} changed`}
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={undo} disabled={edits.length === 0}>
                  Undo changes
                </Button>
                <Button disabled={busy || hasErrors || edits.length === 0} onClick={() => void save()}>
                  {busy && <Loader2 className="animate-spin" />} Apply changes
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </ToolPage>
  );
}
