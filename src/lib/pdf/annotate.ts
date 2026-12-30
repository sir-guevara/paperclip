import {
  BlendMode,
  LineCapStyle,
  LineJoinStyle,
  setLineJoin,
  PDFDocument,
  StandardFonts,
  concatTransformationMatrix,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from "pdf-lib";

/**
 * Marks are stored in page points measured from the top-left corner of the page
 * as it is shown on screen (after any page rotation).
 */
type Base = { id: string; page: number };
export type TextMark = Base & { kind: "text"; x: number; y: number; text: string; size: number; color: string };
export type PathMark = Base & { kind: "path"; points: { x: number; y: number }[]; color: string; width: number };
export type HighlightMark = Base & { kind: "highlight"; x: number; y: number; w: number; h: number; color: string };
export type ImageMark = Base & { kind: "image"; x: number; y: number; w: number; h: number; dataUrl: string };
export type ShapeKind = "check" | "cross" | "dot" | "rect";
/** A tick, cross, dot or rectangle. `stroke` is the line or border colour, `fill` the inside; either can be absent. */
export type ShapeMark = Base & { kind: "shape"; shape: ShapeKind; x: number; y: number; w: number; h: number; stroke: string | null; fill: string | null };
export type Mark = TextMark | PathMark | HighlightMark | ImageMark | ShapeMark;

/** Line thickness of a shape, shared by the on-screen preview and the saved file. */
export function shapeLineWidth(m: ShapeMark): number {
  if (m.shape === "check" || m.shape === "cross") return Math.max(1.2, Math.min(m.w, m.h) * 0.12);
  return 1.5;
}

/** The strokes of a tick or a cross inside its box. */
export function shapePath(m: ShapeMark): string {
  const at = (fx: number, fy: number) => `${m.x + m.w * fx} ${m.y + m.h * fy}`;
  if (m.shape === "check") return `M ${at(0.1, 0.55)} L ${at(0.38, 0.85)} L ${at(0.9, 0.15)}`;
  return `M ${at(0.12, 0.12)} L ${at(0.88, 0.88)} M ${at(0.88, 0.12)} L ${at(0.12, 0.88)}`;
}

/** Shared by the on-screen preview and the saved file so text lands in the same place. */
export const TEXT_LINE_HEIGHT = 1.2;
export const TEXT_BASELINE = 0.946;

type Box = { x: number; y: number; width: number; height: number };
type Matrix = [number, number, number, number, number, number];

/** Maps "page as shown, y up" coordinates onto the page's own coordinates. */
export function viewMatrix(rotation: number, box: Box): Matrix {
  const r = ((rotation % 360) + 360) % 360;
  if (r === 90) return [0, 1, -1, 0, box.x + box.width, box.y];
  if (r === 180) return [-1, 0, 0, -1, box.x + box.width, box.y + box.height];
  if (r === 270) return [0, -1, 1, 0, box.x, box.y + box.height];
  return [1, 0, 0, 1, box.x, box.y];
}

function color(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export function pathData(points: { x: number; y: number }[]): string {
  const [first, ...rest] = points;
  if (!first) return "";
  if (rest.length === 0) return `M ${first.x} ${first.y} L ${first.x + 0.1} ${first.y + 0.1}`;
  return `M ${first.x} ${first.y} ` + rest.map((p) => `L ${p.x} ${p.y}`).join(" ");
}

export async function applyMarks(bytes: Uint8Array, marks: Mark[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const supported = new Set(font.getCharacterSet());
  const clean = (s: string) =>
    Array.from(s, (ch) => (supported.has(ch.codePointAt(0) ?? 0) ? ch : "?")).join("");
  const images = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();

  const pages = doc.getPages();
  for (const [index, page] of pages.entries()) {
    const mine = marks.filter((m) => m.page === index);
    if (mine.length === 0) continue;
    const box = page.getCropBox();
    const rotation = page.getRotation().angle;
    const sideways = (((rotation % 360) + 360) % 360) % 180 !== 0;
    const viewHeight = sideways ? box.width : box.height;

    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...viewMatrix(rotation, box)));
    for (const m of mine) {
      if (m.kind === "text") {
        m.text.split("\n").forEach((line, i) => {
          const text = clean(line);
          if (!text) return;
          page.drawText(text, {
            x: m.x,
            y: viewHeight - (m.y + (TEXT_BASELINE + i * TEXT_LINE_HEIGHT) * m.size),
            size: m.size,
            font,
            color: color(m.color),
          });
        });
      } else if (m.kind === "path") {
        page.drawSvgPath(pathData(m.points), {
          x: 0,
          y: viewHeight,
          borderColor: color(m.color),
          borderWidth: m.width,
          borderLineCap: LineCapStyle.Round,
        });
      } else if (m.kind === "highlight") {
        page.drawRectangle({
          x: m.x,
          y: viewHeight - m.y - m.h,
          width: m.w,
          height: m.h,
          color: color(m.color),
          opacity: 0.4,
          blendMode: BlendMode.Multiply,
        });
      } else if (m.kind === "shape") {
        const border = m.stroke ? { borderColor: color(m.stroke), borderWidth: shapeLineWidth(m) } : {};
        const inside = m.fill ? { color: color(m.fill) } : {};
        if (m.shape === "rect") {
          if (m.stroke || m.fill) page.drawRectangle({ x: m.x, y: viewHeight - m.y - m.h, width: m.w, height: m.h, ...inside, ...border });
        } else if (m.shape === "dot") {
          if (m.stroke || m.fill)
            page.drawEllipse({ x: m.x + m.w / 2, y: viewHeight - m.y - m.h / 2, xScale: m.w / 2, yScale: m.h / 2, ...inside, ...border });
        } else {
          page.pushOperators(pushGraphicsState(), setLineJoin(LineJoinStyle.Round));
          page.drawSvgPath(shapePath(m), {
            x: 0,
            y: viewHeight,
            borderColor: color(m.stroke ?? "#111111"),
            borderWidth: shapeLineWidth(m),
            borderLineCap: LineCapStyle.Round,
          });
          page.pushOperators(popGraphicsState());
        }
      } else {
        let img = images.get(m.dataUrl);
        if (!img) {
          img = await doc.embedPng(m.dataUrl);
          images.set(m.dataUrl, img);
        }
        page.drawImage(img, { x: m.x, y: viewHeight - m.y - m.h, width: m.w, height: m.h });
      }
    }
    page.pushOperators(popGraphicsState());
  }
  return doc.save();
}
