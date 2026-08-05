import { getMode } from "./modes.js";
import { mul, translate, type Mat } from "./matrix.js";

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Minimal canvas surface the renderer needs. Satisfied by HTMLCanvasElement,
 * OffscreenCanvas, and @napi-rs/canvas's Canvas, so the same core runs in
 * the browser, in workers, and in Node.
 */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: "2d"): Context2DLike | null;
}

export interface Context2DLike {
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  clip(): void;
  drawImage(
    image: unknown,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  fillStyle: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  createPattern(image: unknown, repetition: string): unknown;
}

export type CreateCanvas = (width: number, height: number) => CanvasLike;

export interface RenderTileOptions {
  /** Source image (HTMLImageElement, canvas, ImageBitmap, ...). */
  source: unknown;
  /** Sample region in source-image pixels. */
  region: Region;
  /** Tiling mode id, e.g. "hex-kaleido". */
  mode: string;
  createCanvas: CreateCanvas;
  /**
   * Also draw every placement shifted by ±N tile periods in x and y.
   * With a correct mode definition this is a no-op on the visible tile —
   * the seamlessness tests exploit exactly that invariant. Default 0.
   */
  wrapRings?: number;
}

/**
 * Push clip vertices outward from the polygon centroid so adjacent clipped
 * copies overlap by a hair instead of meeting at an antialiased seam.
 */
const CLIP_OUTSET = 0.75;

function outsetPolygon(points: [number, number][]): [number, number][] {
  const n = points.length;
  // Signed area decides which side of each edge is "outward".
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % n];
    area += x1 * y2 - x2 * y1;
  }
  const sign = area >= 0 ? 1 : -1;

  // Shift every edge outward along its normal, then intersect consecutive
  // shifted edges to recover the vertices (miter offset).
  const shifted = points.map(([x1, y1], i) => {
    const [x2, y2] = points[(i + 1) % n];
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = (sign * (y2 - y1)) / len;
    const ny = (sign * -(x2 - x1)) / len;
    return {
      px: x1 + nx * CLIP_OUTSET,
      py: y1 + ny * CLIP_OUTSET,
      dx: x2 - x1,
      dy: y2 - y1,
    };
  });

  return points.map((orig, i) => {
    const prev = shifted[(i - 1 + n) % n];
    const cur = shifted[i];
    const denom = prev.dx * cur.dy - prev.dy * cur.dx;
    if (Math.abs(denom) < 1e-9) return [cur.px, cur.py];
    const t = ((cur.px - prev.px) * cur.dy - (cur.py - prev.py) * cur.dx) / denom;
    return [prev.px + t * prev.dx, prev.py + t * prev.dy];
  });
}

/**
 * Copies whose clip edge coincides with the sampled image's own border have
 * no content beyond that edge, so antialiasing lets the background bleed
 * through as a hairline seam. Redraw the region onto a canvas padded by a few
 * mirrored pixels on every side; mirroring is exactly the content the
 * adjacent symmetric copy shows, so the overlap blends invisibly.
 */
const PAD = 2;

function padSourceMirror(
  source: unknown,
  region: Region,
  createCanvas: CreateCanvas,
): CanvasLike {
  const w = Math.ceil(region.w);
  const h = Math.ceil(region.h);
  const canvas = createCanvas(w + 2 * PAD, h + 2 * PAD);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  // 3x3 grid of alternately mirrored copies centered on the real one; the
  // canvas edges clip the neighbors down to PAD-wide strips.
  for (let iy = -1; iy <= 1; iy++) {
    for (let ix = -1; ix <= 1; ix++) {
      ctx.save();
      ctx.setTransform(
        ix === 0 ? 1 : -1,
        0,
        0,
        iy === 0 ? 1 : -1,
        PAD + (ix === 1 ? 2 * region.w : 0),
        PAD + (iy === 1 ? 2 * region.h : 0),
      );
      ctx.drawImage(
        source,
        region.x,
        region.y,
        region.w,
        region.h,
        0,
        0,
        region.w,
        region.h,
      );
      ctx.restore();
    }
  }
  return canvas;
}

/**
 * Crop the region to the mode's required aspect ratio (w/h), keeping the
 * region's top-left corner.
 */
export function normalizeRegion(region: Region, aspect: number | null): Region {
  if (aspect === null) return region;
  const w = Math.min(region.w, region.h * aspect);
  return { x: region.x, y: region.y, w, h: w / aspect };
}

/** Render one seamless tile from the selected region of the source image. */
export function renderTile(opts: RenderTileOptions): CanvasLike {
  const { source, mode, createCanvas, wrapRings = 0 } = opts;
  const tilingMode = getMode(mode);
  let region = normalizeRegion(opts.region, tilingMode.aspect);
  // Fractional region sizes put copy junctions between pixels, leaving
  // antialiased gap lines. Snap to whole pixels when the mode's aspect
  // allows it; irrational aspects (hex) need the exact ratio and their
  // junctions are diagonal, which the clip outset already covers.
  if (tilingMode.aspect === null || Number.isInteger(tilingMode.aspect)) {
    region = {
      x: region.x,
      y: region.y,
      w: Math.max(1, Math.round(region.w)),
      h: Math.max(1, Math.round(region.h)),
    };
  }
  const spec = tilingMode.tile(region.w, region.h);

  // Tile periods must be whole pixels or the exported image can't repeat
  // exactly; snap the canvas size and absorb the (sub-pixel) difference by
  // scaling every placement.
  const width = Math.max(1, Math.round(spec.width));
  const height = Math.max(1, Math.round(spec.height));
  const snap: Mat = [width / spec.width, 0, 0, height / spec.height, 0, 0];

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");

  const padded = padSourceMirror(source, region, createCanvas);
  const padW = region.w + 2 * PAD;
  const padH = region.h + 2 * PAD;

  // Every placement gets a clip so the padded source can't bleed past its
  // domain. Mode-supplied polygon clips (diagonal seams) are outset by a
  // sub-pixel so adjacent copies overlap instead of leaving an antialiased
  // gap; the default rectangle stays exact — its integer-snapped edges
  // rasterize crisply, and outsetting them would only reintroduce AA.
  const domainRect: [number, number][] = [
    [0, 0],
    [region.w, 0],
    [region.w, region.h],
    [0, region.h],
  ];
  for (const placement of spec.placements) {
    const clip = placement.clip ? outsetPolygon(placement.clip) : domainRect;
    for (let oi = -wrapRings; oi <= wrapRings; oi++) {
      for (let oj = -wrapRings; oj <= wrapRings; oj++) {
        const m = mul(mul(translate(oi * width, oj * height), snap), placement.transform);
        ctx.save();
        ctx.setTransform(...m);
        if (clip) {
          ctx.beginPath();
          ctx.moveTo(clip[0][0], clip[0][1]);
          for (let i = 1; i < clip.length; i++) ctx.lineTo(clip[i][0], clip[i][1]);
          ctx.closePath();
          ctx.clip();
        }
        ctx.drawImage(padded, 0, 0, padW, padH, -PAD, -PAD, padW, padH);
        ctx.restore();
      }
    }
  }
  return canvas;
}

/** Fill a canvas of the given size by repeating the tile. */
export function renderSurface(
  tile: CanvasLike,
  width: number,
  height: number,
  createCanvas: CreateCanvas,
): CanvasLike {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  const pattern = ctx.createPattern(tile, "repeat");
  if (!pattern) throw new Error("createPattern failed");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  return canvas;
}
