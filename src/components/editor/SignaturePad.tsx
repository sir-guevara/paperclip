import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type Stamp = { id: string; dataUrl: string; ratio: number };

/** The handwriting fonts offered for a typed signature or initials (loaded in __root.tsx). */
export const SIGNATURE_FONTS = [
  { name: "Dancing Script", weight: 600 },
  { name: "Ms Madi", weight: 400 },
  { name: "Pacifico", weight: 400 },
  { name: "Playwrite IE", weight: 400 },
  { name: "Sacramento", weight: 400 },
  { name: "Waiting for the Sunrise", weight: 400 },
] as const;

const INK = "#14213d";
const W = 1000;
const H = 360;

/** Crops a canvas to its drawn pixels and returns it as a transparent PNG. */
function trim(canvas: HTMLCanvasElement): Omit<Stamp, "id"> | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad);
  y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d")?.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return { dataUrl: out.toDataURL("image/png"), ratio: out.width / out.height };
}

type Props = { kind: "sign" | "initials" | null; onClose: () => void; onDone: (stamp: Omit<Stamp, "id">) => void };

export function SignaturePad({ kind, onClose, onDone }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [tab, setTab] = useState("draw");
  const [typed, setTyped] = useState("");
  const [fontName, setFontName] = useState<string>(SIGNATURE_FONTS[0].name);
  const [empty, setEmpty] = useState(true);
  const noun = kind === "initials" ? "initials" : "signature";

  useEffect(() => {
    if (kind) {
      setTyped("");
      setEmpty(true);
      setTab("draw");
    }
  }, [kind]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };

  const clear = () => {
    const c = canvasRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
  };

  const use = async () => {
    let stamp: Omit<Stamp, "id"> | null = null;
    if (tab === "draw") {
      if (canvasRef.current) stamp = trim(canvasRef.current);
    } else {
      const text = typed.trim();
      if (!text) return;
      const face = SIGNATURE_FONTS.find((f) => f.name === fontName) ?? SIGNATURE_FONTS[0];
      const font = `${face.weight} 160px "${face.name}", "Segoe Script", cursive`;
      try {
        await document.fonts.load(font, text);
      } catch {
        // fall back to whatever cursive font the device has
      }
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.font = font;
      // These fonts have long flourishes, so leave generous room; trim() crops it afterwards.
      c.width = Math.ceil(ctx.measureText(text).width) + 320;
      c.height = 560;
      ctx.font = font;
      ctx.fillStyle = INK;
      ctx.textBaseline = "middle";
      ctx.fillText(text, 160, 280);
      stamp = trim(c);
    }
    if (stamp) onDone(stamp);
  };

  return (
    <Dialog open={kind !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{kind === "initials" ? "Add initials" : "Add a signature"}</DialogTitle>
          <DialogDescription>Draw it, or type it and pick a handwriting style. You'll place it on the page next.</DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="draw">Draw</TabsTrigger>
            <TabsTrigger value="type">Type</TabsTrigger>
          </TabsList>
          <TabsContent value="draw">
            <div className="relative">
              <canvas
                ref={canvasRef}
                width={W}
                height={H}
                aria-label={`Draw your ${noun} here`}
                className="aspect-[1000/360] w-full touch-none rounded-xl border border-input bg-card"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drawing.current = true;
                  const ctx = e.currentTarget.getContext("2d");
                  if (!ctx) return;
                  const p = point(e);
                  ctx.strokeStyle = INK;
                  ctx.lineWidth = 6;
                  ctx.lineCap = "round";
                  ctx.lineJoin = "round";
                  ctx.beginPath();
                  ctx.moveTo(p.x, p.y);
                  ctx.lineTo(p.x + 0.1, p.y + 0.1);
                  ctx.stroke();
                  setEmpty(false);
                }}
                onPointerMove={(e) => {
                  if (!drawing.current) return;
                  const ctx = e.currentTarget.getContext("2d");
                  const p = point(e);
                  ctx?.lineTo(p.x, p.y);
                  ctx?.stroke();
                }}
                onPointerUp={() => (drawing.current = false)}
                onPointerCancel={() => (drawing.current = false)}
              />
              <div className="pointer-events-none absolute inset-x-8 bottom-[22%] border-b border-dashed border-input" />
            </div>
            <Button variant="ghost" size="sm" className="mt-2" onClick={clear} disabled={empty}>
              Clear
            </Button>
          </TabsContent>
          <TabsContent value="type">
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={kind === "initials" ? "Your initials" : "Your name"}
              aria-label={kind === "initials" ? "Your initials" : "Your name"}
            />
            <div role="radiogroup" aria-label="Handwriting style" className="mt-3 grid grid-cols-2 gap-2">
              {SIGNATURE_FONTS.map((f) => (
                <button
                  key={f.name}
                  type="button"
                  role="radio"
                  aria-checked={fontName === f.name}
                  aria-label={f.name}
                  title={f.name}
                  onClick={() => setFontName(f.name)}
                  className={cn(
                    "flex h-20 items-center justify-center overflow-hidden rounded-md border bg-card px-3",
                    fontName === f.name ? "border-primary ring-2 ring-primary" : "border-input hover:bg-accent",
                  )}
                >
                  <span className="truncate text-3xl leading-[2]" style={{ color: INK, fontFamily: `"${f.name}", cursive`, fontWeight: f.weight }}>
                    {typed || (kind === "initials" ? "AB" : "Your name")}
                  </span>
                </button>
              ))}
            </div>
          </TabsContent>
        </Tabs>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void use()} disabled={tab === "draw" ? empty : !typed.trim()}>
            Use this {noun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
