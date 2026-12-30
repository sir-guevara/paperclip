import { FileUp } from "lucide-react";
import { useState } from "react";
import { isImageFile, isPdfFile } from "@/lib/pdf/merge";
import { cn } from "@/lib/utils";

type Props = {
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  title?: string;
  hint?: string;
  compact?: boolean;
  /** Also take pictures (PNG, JPEG and the like), not only PDFs. */
  images?: boolean;
};

export function FileDrop({ multiple = false, onFiles, title, hint, compact = false, images = false }: Props) {
  const [over, setOver] = useState(false);
  const take = (list: FileList | null) => {
    const files = Array.from(list ?? []).filter((f) => isPdfFile(f) || (images && isImageFile(f)));
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      }}
      className={cn(
        "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-input bg-card text-center transition-colors hover:border-primary hover:bg-primary-soft focus-within:border-primary",
        compact ? "px-6 py-6" : "px-6 py-16",
        over && "border-primary bg-primary-soft",
      )}
    >
      <input
        type="file"
        accept={images ? "application/pdf,.pdf,image/*" : "application/pdf,.pdf"}
        multiple={multiple}
        className="sr-only"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
      <span className="flex size-12 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <FileUp className="size-5" />
      </span>
      <span className="text-lg font-semibold">
        {title ?? (multiple ? "Choose PDF files" : "Choose a PDF file")}
      </span>
      <span className="text-sm text-muted-foreground">{hint ?? "or drop it here"}</span>
    </label>
  );
}
