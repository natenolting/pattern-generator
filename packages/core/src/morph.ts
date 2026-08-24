import { getMode, type LayoutId } from "./modes.js";
import {
  normalizeRegion,
  renderTile,
  type CanvasLike,
  type CreateCanvas,
  type Region,
} from "./render.js";

/** One end of a morph: what the sample looks like at that end of the cycle. */
export interface MorphStop {
  region: Region;
  /** Radians of source rotation under the selection box. Default 0. */
  rotation?: number;
}

export interface RenderMorphOptions {
  source: unknown;
  /** The sample the cycle starts and ends on. */
  from: MorphStop;
  /** The sample it reaches halfway through. */
  to: MorphStop;
  mode: string;
  layout?: LayoutId;
  /**
   * Cells in one full from → to → from cycle. Rounded to an even number of at
   * least 2, so the cycle can turn around on a cell boundary. Default 6.
   */
  steps?: number;
  /** Lattice direction the morph runs along. Default "x". */
  axis?: "x" | "y";
  createCanvas: CreateCanvas;
}

/**
 * How much of the `to` tile shows at cycle position `u` (in cells, 0..steps).
 *
 * A symmetric plateau-and-ramp profile: fully `from` for the cell-wide band
 * centered on u = 0 (which the wrap makes contiguous in the repeating strip),
 * fully `to` for the band centered on u = steps/2, linear cross-fade between.
 * The plateaus are what make the two chosen samples recognisable in the
 * result instead of everything being a blend. Symmetry about the half-way
 * point (alpha(u) === alpha(steps - u)) is what lets the cycle walk out and
 * back, and alpha(0) === alpha(steps) === 0 is what lets the strip repeat.
 * The two-cell cycle has no room for plateaus and degenerates to a triangle.
 */
function morphAlpha(u: number, steps: number): number {
  const half = steps / 2;
  const d = Math.min(u, steps - u);
  if (half <= 1) return d / half;
  return Math.min(1, Math.max(0, (d - 0.5) / (half - 1)));
}

/**
 * Render a metamorphosis tile: a strip of `steps` cells that dissolves from
 * one sample into another and back, tiling seamlessly as a unit.
 *
 * Only the two stops are ever sampled — the strip is the `from` tile repeated
 * across every cell with the `to` tile cross-faded over it, so no content
 * from elsewhere in the source can appear. Both tiles are seamless across
 * their own period and the fade level matches at the strip's ends, so the
 * strip repeats.
 *
 * Both tiles are drawn at the `from` stop's tile size. The two stops share an
 * aspect (the mode fixes it, and free-aspect modes take it from the `from`
 * stop), so a stop sampling a smaller region simply reads as a zoom.
 */
export function renderMorphTile(opts: RenderMorphOptions): CanvasLike {
  const { source, mode, createCanvas } = opts;
  const axis = opts.axis ?? "x";
  const steps = Math.max(2, 2 * Math.round((opts.steps ?? 6) / 2));

  const aspect = getMode(mode).aspect;
  const from = normalizeRegion(opts.from.region, aspect);
  // Free-aspect modes still need both ends to agree, or the tiles would not be
  // scaled copies of each other and the dissolve would distort the pattern.
  const to = normalizeRegion(opts.to.region, aspect ?? from.w / from.h);

  const shared = { source, mode, layout: opts.layout, createCanvas };
  const fromTile = renderTile({ ...shared, region: from, rotation: opts.from.rotation ?? 0 });
  const toTile = renderTile({ ...shared, region: to, rotation: opts.to.rotation ?? 0 });

  const cellW = fromTile.width;
  const cellH = fromTile.height;
  const canvas = createCanvas(
    axis === "x" ? steps * cellW : cellW,
    axis === "y" ? steps * cellH : cellH,
  );
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  ctx.globalAlpha = 1;
  for (let k = 0; k < steps; k++) {
    const ox = axis === "x" ? k * cellW : 0;
    const oy = axis === "y" ? k * cellH : 0;
    ctx.drawImage(fromTile, 0, 0, cellW, cellH, ox, oy, cellW, cellH);
  }

  // The fade is a per-pixel-line alpha ramp rather than a gradient fill: one
  // pixel of ramp needs only drawImage and globalAlpha, keeping the canvas
  // surface this package depends on as small as it already is.
  const span = axis === "x" ? cellW : cellH;
  const scaleX = toTile.width / cellW;
  const scaleY = toTile.height / cellH;
  for (let i = 0; i < steps * span; i++) {
    const alpha = morphAlpha(i / span, steps);
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    const j = i % span;
    if (axis === "x") {
      ctx.drawImage(toTile, j * scaleX, 0, scaleX, toTile.height, i, 0, 1, cellH);
    } else {
      ctx.drawImage(toTile, 0, j * scaleY, toTile.width, scaleY, 0, i, cellW, 1);
    }
  }
  ctx.globalAlpha = 1;

  return canvas;
}
