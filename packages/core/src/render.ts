import { getLayout, getMode, layoutStamps, type LayoutId, type Placement } from "./modes.js";
import { compose, mul, rotate, translate, type Mat } from "./matrix.js";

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
  /** Opacity applied to subsequent draws, 0..1. Used by the morph fade. */
  globalAlpha: number;
  fillRect(x: number, y: number, w: number, h: number): void;
  createPattern(image: never, repetition: Repetition): unknown;
  /** "source-over" by default; the morph fade masks with "destination-in". */
  globalCompositeOperation: string;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): GradientLike;
}

/** The part of a canvas gradient the morph fade needs. */
export interface GradientLike {
  addColorStop(offset: number, color: string): void;
}

/**
 * Narrower than `string` on purpose: canvas implementations type this as a
 * union, and a wider parameter here would make them fail to satisfy
 * `Context2DLike`.
 */
export type Repetition = "repeat" | "repeat-x" | "repeat-y" | "no-repeat" | null;

export type CreateCanvas = (width: number, height: number) => CanvasLike;

/**
 * The largest canvas an engine will really allocate. Past these it does not
 * throw — it hands back a surface with no backing store, so every draw is
 * silently discarded and the result reads as a blank canvas.
 *
 * These are Blink's documented maxima; Gecko and desktop Safari are the same
 * or larger. Mobile Safari's area limit is far lower (~16.7 Mpx), so a caller
 * targeting it should pass its own `limits`.
 */
export const CANVAS_AREA_LIMIT = 268_435_456;
export const CANVAS_DIM_LIMIT = 65_535;

/** Overrides for the safe output size. Anything omitted keeps its default. */
export interface OutputLimits {
  maxWidth?: number;
  maxHeight?: number;
  maxPixels?: number;
}

/**
 * Uniform factor (≤ 1) that brings a `w` × `h` output inside `limits`. Uniform
 * so the pattern keeps its aspect; the size limits are not negotiable and a
 * squashed tile is worse than a smaller one.
 */
export function fitOutputScale(w: number, h: number, limits: OutputLimits = {}): number {
  const maxW = limits.maxWidth ?? CANVAS_DIM_LIMIT;
  const maxH = limits.maxHeight ?? CANVAS_DIM_LIMIT;
  const maxPixels = limits.maxPixels ?? CANVAS_AREA_LIMIT;
  return Math.min(1, maxW / w, maxH / h, Math.sqrt(maxPixels / (w * h)));
}

export interface RenderTileOptions {
  /** Source image (HTMLImageElement, canvas, ImageBitmap, ...). */
  source: unknown;
  /** Sample region in source-image pixels. */
  region: Region;
  /** Tiling mode id, e.g. "hex-kaleido". */
  mode: string;
  /** Lattice stagger applied on top of the mode. Default "grid". */
  layout?: LayoutId;
  /**
   * Radians to rotate the source content under the (fixed) selection box.
   * Content that rotates in from outside the region is filled by mirroring,
   * so the sample never has empty corners. Default 0.
   */
  rotation?: number;
  createCanvas: CreateCanvas;
  /**
   * Also draw every placement shifted by ±N tile periods in x and y.
   * With a correct mode definition this is a no-op on the visible tile —
   * the seamlessness tests exploit exactly that invariant. Default 0.
   */
  wrapRings?: number;
  /**
   * Ceiling on the output size. A tile that would exceed it is rendered at a
   * uniformly reduced scale, so the same pattern comes back smaller instead of
   * as the blank surface an over-sized canvas silently produces. Defaults to
   * the engine maxima in `CANVAS_AREA_LIMIT` / `CANVAS_DIM_LIMIT`.
   */
  limits?: OutputLimits;
}

/**
 * Push clip vertices outward from the polygon centroid so adjacent clipped
 * copies overlap by a hair instead of meeting at an antialiased seam.
 */
const CLIP_OUTSET = 0.75;

function outsetPolygon(points: [number, number][], outset = CLIP_OUTSET): [number, number][] {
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
      px: x1 + nx * outset,
      py: y1 + ny * outset,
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

/**
 * Draw the region surrounded by mirrored copies of itself, `padX` / `padY`
 * pixels deep on each side. A 3x3 grid of alternately flipped copies centered
 * on the real one gives that: the canvas edges crop the eight neighbors down
 * to the requested strips.
 */
function mirrorPad(
  source: unknown,
  region: Region,
  padX: number,
  padY: number,
  createCanvas: CreateCanvas,
): CanvasLike {
  const canvas = createCanvas(
    Math.ceil(region.w + 2 * padX),
    Math.ceil(region.h + 2 * padY),
  );
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  for (let iy = -1; iy <= 1; iy++) {
    for (let ix = -1; ix <= 1; ix++) {
      ctx.save();
      ctx.setTransform(
        ix === 0 ? 1 : -1,
        0,
        0,
        iy === 0 ? 1 : -1,
        padX + (ix === 1 ? 2 * region.w : 0),
        padY + (iy === 1 ? 2 * region.h : 0),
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
 * Sample the region with its content rotated about the region's center.
 *
 * Rotation has to happen before the seam padding, not with it: the pad works
 * because it mirrors across the region border, and rotating that construction
 * as a unit tilts the mirror lines off the border. So sample from a mirrored
 * 3x3 expansion (wide enough that any rotation of the region stays inside it)
 * and crop back to region size, then let the caller pad the result.
 */
function sampleRotated(
  source: unknown,
  region: Region,
  rotation: number,
  createCanvas: CreateCanvas,
): CanvasLike {
  const grid = mirrorPad(source, region, region.w, region.h, createCanvas);
  const canvas = createCanvas(Math.ceil(region.w), Math.ceil(region.h));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  // Map the grid's center (which is the region's center) onto the crop's
  // center, spinning about that point.
  ctx.setTransform(
    ...compose(
      translate(region.w / 2, region.h / 2),
      rotate(rotation),
      translate(-1.5 * region.w, -1.5 * region.h),
    ),
  );
  ctx.drawImage(grid, 0, 0, grid.width, grid.height, 0, 0, grid.width, grid.height);
  return canvas;
}

function snapDimension(value: number, mustBeEven: boolean): number {
  const n = Math.max(1, Math.round(value));
  return mustBeEven && n % 2 !== 0 ? n + 1 : n;
}

/**
 * Axis-aligned bounds of a placement's own geometry, in tile space.
 *
 * The kaleidoscope and lattice modes stamp a ring of neighbours so copies
 * straddling an edge bleed in from outside; with a box that is only a few
 * cells across, most of that ring lands entirely off-canvas and is pure waste —
 * 63% of `hex-kaleido`'s placements at a typical region size.
 *
 * Measured over the clip polygon when the placement has one, else the domain
 * rectangle: the clip already bounds what gets painted and is the tighter of
 * the two for the modes that supply it.
 */
function placementBounds(
  placement: Placement,
  domain: Region,
): { minX: number; maxX: number; minY: number; maxY: number } {
  const m = placement.transform;
  const points = placement.clip ??
    ([
      [0, 0],
      [domain.w, 0],
      [domain.w, domain.h],
      [0, domain.h],
    ] as [number, number][]);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    const px = m[0] * x + m[2] * y + m[4];
    const py = m[1] * x + m[3] * y + m[5];
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Build a staggered cell by stamping a finished tile at whole-pixel offsets.
 *
 * Staggering at the lattice level rather than by shifting a mode's placements
 * keeps modes free to paint outside their own cell: `hex-kaleido` deliberately
 * stamps a ring of neighbouring hexagons so wedges bleed across every cell
 * edge, and shifting that list would drag the overflow along into the wrong
 * phase. Copying the rendered tile sidesteps that, and being pure integer
 * blits it also adds no resampling of its own.
 */
function stampStaggered(
  tile: CanvasLike,
  layout: LayoutId,
  createCanvas: CreateCanvas,
): CanvasLike {
  const { width: w, height: h } = tile;
  const { cell, offsets } = layoutStamps(layout);
  const canvas = createCanvas(cell[0] * w, cell[1] * h);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const [dx, dy] of offsets) {
    ctx.drawImage(tile, 0, 0, w, h, dx * w, dy * h, w, h);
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
  const { source, mode, createCanvas, wrapRings = 0, rotation = 0 } = opts;
  const layout = getLayout(opts.layout ?? "grid").id;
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
  const stamps = layoutStamps(layout);

  // Tile periods must be whole pixels or the exported image can't repeat
  // exactly; snap the canvas size and absorb the (sub-pixel) difference by
  // scaling every placement. A staggered layout halves one dimension when it
  // offsets neighbors, so that dimension also has to be even.
  let width = snapDimension(
    spec.width,
    spec.evenWidth === true || stamps.offsets.some(([dx]) => !Number.isInteger(dx)),
  );
  let height = snapDimension(
    spec.height,
    spec.evenHeight === true || stamps.offsets.some(([, dy]) => !Number.isInteger(dy)),
  );
  let snap: Mat = [width / spec.width, 0, 0, height / spec.height, 0, 0];

  // A region much larger than a screen can ask for a tile past what the engine
  // will allocate. It does not refuse — it returns a surface with no backing
  // store, and every draw below is discarded, leaving a blank canvas with the
  // right dimensions. Shrink the output instead, uniformly, and fold the scale
  // into the placement transform so the pattern is the same one, smaller.
  const outputScale = fitOutputScale(width, height, opts.limits);
  if (outputScale < 1) {
    // Floor, not round: rounding a side up can put the area back over the
    // limit, and the limit is the whole point.
    const scaledW = Math.max(1, Math.floor(width * outputScale));
    const scaledH = Math.max(1, Math.floor(height * outputScale));
    // Fold the per-axis ratio in rather than the nominal scale, so the geometry
    // lands exactly on the pixels that exist.
    snap = [snap[0] * (scaledW / width), 0, 0, snap[3] * (scaledH / height), 0, 0];
    width = scaledW;
    height = scaledH;
  }

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");

  // Interlocking modes clip outside the region rectangle, into content that
  // only exists because the sample is mirror-padded; they declare how deep
  // their clips reach and the pad grows to meet them.
  const pad = PAD + Math.max(0, Math.ceil(spec.pad ?? 0));
  const sample = rotation
    ? sampleRotated(source, region, rotation, createCanvas)
    : null;
  const padded = sample
    ? mirrorPad(sample, { x: 0, y: 0, w: region.w, h: region.h }, pad, pad, createCanvas)
    : mirrorPad(source, region, pad, pad, createCanvas);
  const padW = region.w + 2 * pad;
  const padH = region.h + 2 * pad;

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
  const outset = CLIP_OUTSET / outputScale;
  // The outset and the antialiased clip edge reach about a pixel past the
  // polygon, so the cull leaves that much slack rather than shaving a hairline
  // off a copy that is just barely on-canvas.
  const slack = 1 + CLIP_OUTSET;
  // Two coordinate spaces meet here and they must not be confused:
  //   - `placementBounds` is measured from the placement transform alone, so it
  //     is in the mode's own tile space (`spec.width` × `spec.height`).
  //   - The wrap translate is composed *after* `snap`, so it is in output
  //     pixels (`width` × `height`), and the period it steps by is the output
  //     period, which rounding can nudge off the nominal one.
  // The cull is a filter, so it works in the former; the draw stays in the
  // latter. Comparing unscaled bounds against the output size instead would
  // discard every copy past the down-scale and leave a hollow tile.
  const tileW = spec.width;
  const tileH = spec.height;
  for (const placement of spec.placements) {
    const clip = placement.clip ? outsetPolygon(placement.clip, outset) : domainRect;
    const bounds = placementBounds(placement, region);
    for (let oi = -wrapRings; oi <= wrapRings; oi++) {
      for (let oj = -wrapRings; oj <= wrapRings; oj++) {
        // The wrap ring shifts the copy by whole periods, so a placement that
        // falls outside the tile can still be the one that fills an edge from
        // the neighbouring cell. Test each offset, never the bare placement.
        const cx = bounds.minX + oi * tileW;
        const cy = bounds.minY + oj * tileH;
        if (
          bounds.maxX + oi * tileW < -slack ||
          cx > tileW + slack ||
          bounds.maxY + oj * tileH < -slack ||
          cy > tileH + slack
        ) {
          continue;
        }
        const m = mul(mul(translate(oi * width, oj * height), snap), placement.transform);
        ctx.save();
        ctx.setTransform(...m);
        ctx.beginPath();
        ctx.moveTo(clip[0][0], clip[0][1]);
        for (let i = 1; i < clip.length; i++) ctx.lineTo(clip[i][0], clip[i][1]);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(padded, 0, 0, padW, padH, -pad, -pad, padW, padH);
        ctx.restore();
      }
    }
  }

  return layout === "grid" ? canvas : stampStaggered(canvas, layout, createCanvas);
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
  // `createPattern` is typed against each backend's own image union, which
  // this abstraction cannot name.
  const pattern = ctx.createPattern(tile as never, "repeat");
  if (!pattern) throw new Error("createPattern failed");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  return canvas;
}
