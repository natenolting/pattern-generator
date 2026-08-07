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

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function lerpRegion(a: Region, b: Region, t: number): Region {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    w: lerp(a.w, b.w, t),
    h: lerp(a.h, b.h, t),
  };
}

/**
 * Where cell `k` sits in the cycle: 0 at both ends, 1 in the middle. Walking
 * out and back is what lets the finished strip repeat — cell `steps` would be
 * cell 0 again, so the last cell can fade into the first.
 */
function cyclePosition(k: number, steps: number): number {
  const half = steps / 2;
  return k <= half ? k / half : (steps - k) / half;
}

/**
 * Render a metamorphosis tile: a strip of `steps` cells that dissolves from one
 * sample into another and back, tiling seamlessly as a unit.
 *
 * Each cell is an ordinary tile of the same mode, rendered from a sample
 * interpolated between the two stops. A cell does not simply show its own tile:
 * it cross-fades into the next cell's tile across its width, reaching that tile
 * exactly on the boundary. Both sides of every boundary are therefore the same
 * single tile, seen at neighbouring phases of its own period — which is a join
 * that tile is already seamless across. The last cell fades into the first, so
 * the strip repeats.
 *
 * Cells are all drawn at the first stop's tile size. The two stops share an
 * aspect (the mode fixes it, and free-aspect modes take it from the `from`
 * stop), so a stop sampling a smaller region simply reads as a zoom.
 */
export function renderMorphTile(opts: RenderMorphOptions): CanvasLike {
  const { source, mode, createCanvas } = opts;
  const axis = opts.axis ?? "x";
  const steps = Math.max(2, 2 * Math.round((opts.steps ?? 6) / 2));

  const aspect = getMode(mode).aspect;
  const from = normalizeRegion(opts.from.region, aspect);
  // Free-aspect modes still need both ends to agree, or the cells would not be
  // scaled copies of each other and the dissolve would distort the pattern.
  const to = normalizeRegion(opts.to.region, aspect ?? from.w / from.h);
  const fromTurn = opts.from.rotation ?? 0;
  const toTurn = opts.to.rotation ?? 0;

  const cells: CanvasLike[] = [];
  for (let k = 0; k < steps; k++) {
    const t = cyclePosition(k, steps);
    cells.push(
      renderTile({
        source,
        region: lerpRegion(from, to, t),
        rotation: lerp(fromTurn, toTurn, t),
        mode,
        layout: opts.layout,
        createCanvas,
      }),
    );
  }

  const cellW = cells[0].width;
  const cellH = cells[0].height;
  const canvas = createCanvas(
    axis === "x" ? steps * cellW : cellW,
    axis === "y" ? steps * cellH : cellH,
  );
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  const span = axis === "x" ? cellW : cellH;
  for (let k = 0; k < steps; k++) {
    const ox = axis === "x" ? k * cellW : 0;
    const oy = axis === "y" ? k * cellH : 0;
    const cur = cells[k];
    const next = cells[(k + 1) % steps];

    ctx.globalAlpha = 1;
    ctx.drawImage(cur, 0, 0, cur.width, cur.height, ox, oy, cellW, cellH);

    // The fade is a per-pixel-line alpha ramp rather than a gradient fill: one
    // pixel of ramp needs only drawImage and globalAlpha, keeping the canvas
    // surface this package depends on as small as it already is.
    const scaleX = next.width / cellW;
    const scaleY = next.height / cellH;
    for (let i = 0; i < span; i++) {
      ctx.globalAlpha = i / (span - 1);
      if (axis === "x") {
        ctx.drawImage(next, i * scaleX, 0, scaleX, next.height, ox + i, oy, 1, cellH);
      } else {
        ctx.drawImage(next, 0, i * scaleY, next.width, scaleY, ox, oy + i, cellW, 1);
      }
    }
  }
  ctx.globalAlpha = 1;

  return canvas;
}
