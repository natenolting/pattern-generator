import { getMode, type LayoutId } from "./modes.js";
import {
  fitOutputScale,
  normalizeRegion,
  renderTile,
  type CanvasLike,
  type CreateCanvas,
  type OutputLimits,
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
  /**
   * Ceiling on the strip's size. A strip is `steps` cells long, so it reaches
   * the engine's canvas maximum long before a single tile does; past that the
   * canvas comes back blank rather than throwing. The strip is scaled down
   * uniformly to fit. Defaults to `CANVAS_AREA_LIMIT` / `CANVAS_DIM_LIMIT`.
   */
  limits?: OutputLimits;
}

/**
 * How much of the `to` tile shows at cycle position `u` (in cells, 0..steps),
 * as the breakpoints of a piecewise-linear profile.
 *
 * A symmetric plateau-and-ramp shape: fully `from` for the cell-wide band
 * centered on u = 0 (which the wrap makes contiguous in the repeating strip),
 * fully `to` for the band centered on u = steps/2, linear cross-fade between.
 * The plateaus are what make the two chosen samples recognisable in the
 * result instead of everything being a blend. Symmetry about the half-way
 * point (alpha(u) === alpha(steps - u)) is what lets the cycle walk out and
 * back, and alpha(0) === alpha(steps) === 0 is what lets the strip repeat.
 * The two-cell cycle has no room for plateaus and degenerates to a triangle.
 *
 * Breakpoints rather than a function because the profile is exactly piecewise
 * linear: handing these to `createLinearGradient` reproduces it at every pixel
 * without evaluating it per column.
 */
function fadeBreakpoints(steps: number): [number, number][] {
  const half = steps / 2;
  if (half <= 1) {
    // No room for plateaus: a plain triangle from 0 up to 1 and back.
    return [
      [0, 0],
      [half, 1],
      [steps, 0],
    ];
  }
  const rampStart = 0.5;
  const rampEnd = half - 0.5;
  return [
    [0, 0],
    [rampStart, 0],
    [rampEnd, 1],
    [steps - rampEnd, 1],
    [steps - rampStart, 0],
    [steps, 0],
  ];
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

  const shared = { source, mode, layout: opts.layout, createCanvas, limits: opts.limits };
  const fromTile = renderTile({ ...shared, region: from, rotation: opts.from.rotation ?? 0 });
  const toTile = renderTile({ ...shared, region: to, rotation: opts.to.rotation ?? 0 });

  const cellW = fromTile.width;
  const cellH = fromTile.height;
  const stripW = axis === "x" ? steps * cellW : cellW;
  const stripH = axis === "y" ? steps * cellH : cellH;

  // The strip is `steps` cells across, so it hits the engine's canvas ceiling
  // long before a single tile does — and an over-sized canvas does not throw,
  // it comes back blank. Shrink the whole strip uniformly instead; the cycle
  // and the aspect both survive, only the pixels-per-cell drop.
  const outputScale = fitOutputScale(stripW, stripH, opts.limits);
  // Each cell is scaled on both axes and floored, so every cell starts on a
  // whole pixel and stays exactly as wide (and tall) as its neighbours. Cells
  // are not square, so the two axes have to be scaled separately. Flooring can
  // only bring the total down, never back over the limit.
  const cellOutW = outputScale < 1 ? Math.max(1, Math.floor(cellW * outputScale)) : cellW;
  const cellOutH = outputScale < 1 ? Math.max(1, Math.floor(cellH * outputScale)) : cellH;
  const outW = axis === "x" ? steps * cellOutW : cellOutW;
  const outH = axis === "y" ? steps * cellOutH : cellOutH;

  const canvas = createCanvas(outW, outH);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  /** One tiled pass of `image` across the whole strip, one cell per step. */
  const fillStrip = (image: CanvasLike) => {
    for (let k = 0; k < steps; k++) {
      if (axis === "x") {
        ctx.drawImage(image, 0, 0, image.width, image.height, k * cellOutW, 0, cellOutW, outH);
      } else {
        ctx.drawImage(image, 0, 0, image.width, image.height, 0, k * cellOutH, outW, cellOutH);
      }
    }
  };

  // The fade, in three composite passes rather than one draw per pixel column
  // (which was 35,244 draws — and 358 Mpx of rasterization — at a 6-cell
  // strip of a large tile):
  //
  //   1. lay down the `to` tile across the strip,
  //   2. mask it with a single gradient carrying the alpha ramp, using
  //      `destination-in`,
  //   3. slide the `from` tile in behind it with `destination-over`.
  //
  // Step 3 is what makes this exact rather than approximate: the `from` tile
  // covers every pixel, so compositing it underneath yields
  // `to·α + from·(1−α)` — precisely what per-column `globalAlpha` produced.
  fillStrip(toTile);
  if (fromTile.width > 0 && fromTile.height > 0) {
    const grad =
      axis === "x"
        ? ctx.createLinearGradient(0, 0, outW, 0)
        : ctx.createLinearGradient(0, 0, 0, outH);
    for (const [u, alpha] of fadeBreakpoints(steps)) {
      grad.addColorStop(Math.min(1, Math.max(0, u / steps)), `rgba(0,0,0,${alpha})`);
    }
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
    ctx.globalCompositeOperation = "destination-over";
    fillStrip(fromTile);
    ctx.globalCompositeOperation = "source-over";
  }
  ctx.globalAlpha = 1;

  return canvas;
}
