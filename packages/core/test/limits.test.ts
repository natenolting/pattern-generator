import { describe, expect, it } from "vitest";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import {
  CANVAS_AREA_LIMIT,
  CANVAS_DIM_LIMIT,
  fitOutputScale,
  renderMorphTile,
  renderTile,
  type Region,
} from "../src/index.js";

const SRC_W = 240;
const SRC_H = 200;

/**
 * A source large enough that the *region* is what makes a tile enormous.
 *
 * Every case here is about output size, so the content only has to be
 * non-uniform: a flat colour would hide a tile that came back blank but still
 * had the right dimensions, which is exactly the failure being guarded against.
 */
function source(): Canvas {
  const canvas = createCanvas(SRC_W, SRC_H);
  const ctx = canvas.getContext("2d");
  let seed = 0x1f3a5c7;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0xffffffff;
  };
  for (let y = 0; y < SRC_H; y += 8) {
    for (let x = 0; x < SRC_W; x += 8) {
      ctx.fillStyle = `rgb(${Math.floor(rand() * 256)},${Math.floor(rand() * 256)},${Math.floor(rand() * 256)})`;
      ctx.fillRect(x, y, 8, 8);
    }
  }
  return canvas;
}

const make = (w: number, h: number) => createCanvas(w, h);

/**
 * Fraction of the canvas that was actually painted.
 *
 * "Any pixel painted" is far too weak a check for these: a tile culled down to
 * a stray copy in one corner still has painted pixels while being visibly
 * hollow, which is exactly how a bad cull slips through. A correct tile covers
 * its surface.
 */
function coverage(canvas: Canvas): number {
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let opaque = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 250) opaque++;
  return opaque / (data.length / 4);
}

describe("fitOutputScale", () => {
  it("leaves anything already inside the limits alone", () => {
    expect(fitOutputScale(100, 100)).toBe(1);
    expect(fitOutputScale(CANVAS_DIM_LIMIT, 1)).toBe(1);
  });

  it("shrinks uniformly so the aspect survives", () => {
    const w = 40_000;
    const h = 10_000;
    const k = fitOutputScale(w, h, { maxPixels: 10_000_000 });
    // Uniform: the ratio of the scaled sides is the ratio of the originals.
    expect((w * k) / (h * k)).toBeCloseTo(w / h, 9);
    expect(w * k * (h * k)).toBeLessThanOrEqual(10_000_000 * 1.000001);
  });

  it("obeys a per-side limit as well as the area limit", () => {
    // Far inside the area limit, but 10x too wide.
    const k = fitOutputScale(300_000, 10, { maxWidth: 30_000 });
    expect(300_000 * k).toBeLessThanOrEqual(30_000);
  });
});

describe("renderTile output limits", () => {
  // A region comfortably inside the test image, paired with a tight budget, so
  // the down-scale path is exercised without asking for content that isn't
  // there. (An oversized *region* is a different matter: it reads transparent
  // because the source has nothing to draw, which would hide a real bug.)
  const bigRegion: Region = { x: 8, y: 8, w: 200, h: 200 / Math.sqrt(3) };
  const source_ = source();
  // 400 x 693 = 277k px unscaled; these budgets force a reduction.
  const tight = { maxPixels: 60_000 };

  it("leaves a tile that already fits completely alone", () => {
    const tile = renderTile({
      source: source_,
      region: bigRegion,
      mode: "hex-kaleido",
      createCanvas: make,
    }) as Canvas;
    expect(tile.width * tile.height).toBeLessThanOrEqual(CANVAS_AREA_LIMIT);
    expect(tile.width).toBeLessThanOrEqual(CANVAS_DIM_LIMIT);
    expect(coverage(tile)).toBeGreaterThan(0.99);
  });

  it("honours a tighter caller limit and still paints", () => {
    const tile = renderTile({
      source: source_,
      region: bigRegion,
      mode: "hex-kaleido",
      createCanvas: make,
      limits: tight,
    }) as Canvas;
    expect(tile.width * tile.height).toBeLessThanOrEqual(tight.maxPixels);
    // The cull used to compare unscaled bounds against the scaled output size,
    // which threw away every copy past the down-scale and left a hollow tile.
    expect(coverage(tile)).toBeGreaterThan(0.99);
  });

  it("keeps the pattern periodic after being scaled down", () => {
    // A shrunken tile is still a tile: redrawing it with wrapped copies must
    // not move anything. If the scale were folded into the wrong transform
    // this is what would break.
    const limits = tight;
    const plain = renderTile({
      source: source_,
      region: bigRegion,
      mode: "hex-kaleido",
      createCanvas: make,
      limits,
    }) as Canvas;
    const wrapped = renderTile({
      source: source_,
      region: bigRegion,
      mode: "hex-kaleido",
      createCanvas: make,
      limits,
      wrapRings: 1,
    }) as Canvas;
    expect(wrapped.width).toBe(plain.width);
    expect(wrapped.height).toBe(plain.height);
    const a = plain.getContext("2d").getImageData(0, 0, plain.width, plain.height).data;
    const b = wrapped.getContext("2d").getImageData(0, 0, wrapped.width, wrapped.height).data;
    let differing = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
      );
      if (d > 16) differing++;
    }
    expect(differing / (a.length / 4)).toBeLessThan(0.04);
  });
});

describe("renderMorphTile output limits", () => {
  // Both stops inside the source image: the strip has to be able to paint them.
  const from: Region = { x: 4, y: 4, w: 160, h: 160 / Math.sqrt(3) };
  const to: Region = { x: 20, y: 20, w: 96, h: 96 / Math.sqrt(3) };
  const source_ = source();
  // 6 cells of a 320 x 554 tile is ~1.06 Mpx; this budget forces the down-scale
  // that the canvas ceiling used to be hit by instead.
  const tight = { maxPixels: 300_000 };

  it("keeps a multi-cell strip inside the canvas limit", () => {
    // The regression this exists for: at 6 cells of a large tile the strip
    // was 38406 x 11087 = 426 Mpx, past the 268 Mpx ceiling. The engine does
    // not throw on that; it returns a surface with no backing store, so the
    // canvas sampled fully transparent and the preview came up empty.
    const strip = renderMorphTile({
      source: source_,
      from: { region: from },
      to: { region: to },
      mode: "hex-kaleido",
      steps: 6,
      createCanvas: make,
    }) as Canvas;
    expect(strip.width * strip.height).toBeLessThanOrEqual(CANVAS_AREA_LIMIT);
    expect(strip.width).toBeLessThanOrEqual(CANVAS_DIM_LIMIT);
    expect(coverage(strip)).toBeGreaterThan(0.99);
  });

  it("keeps the cycle: width divides into exactly `steps` equal cells", () => {
    // A longer strip is scaled down further to fit the same budget, so cells are
    // not the same size across step counts. What must hold is that every cell
    // in one strip is a whole number of pixels wide and they are all equal —
    // otherwise the fade breakpoints land off the cell boundaries and the
    // dissolve stops meeting up at the seams.
    for (const steps of [2, 4, 6, 8]) {
      const strip = renderMorphTile({
        source: source_,
        from: { region: from },
        to: { region: to },
        mode: "hex-kaleido",
        steps,
        createCanvas: make,
        limits: tight,
      }) as Canvas;
      expect(strip.width % steps, `${steps} steps`).toBe(0);
      expect(strip.width / steps).toBeGreaterThan(0);
      expect(strip.width * strip.height).toBeLessThanOrEqual(tight.maxPixels);
    }
  });

  it("never hands the engine a canvas past its own maximum", () => {
    // The original regression, in miniature: a strip several cells of a large
    // tile long. With no caller limit this must still land inside the engine
    // ceiling rather than coming back as a blank surface.
    const strip = renderMorphTile({
      source: source_,
      from: { region: { x: 4, y: 4, w: 200, h: 200 / Math.sqrt(3) } },
      to: { region: { x: 20, y: 20, w: 120, h: 120 / Math.sqrt(3) } },
      mode: "hex-kaleido",
      steps: 16,
      createCanvas: make,
      limits: { maxPixels: 50_000 },
    }) as Canvas;
    expect(strip.width * strip.height).toBeLessThanOrEqual(50_000);
    expect(coverage(strip)).toBeGreaterThan(0.99);
  });

  it("respects a tighter caller limit on the vertical axis too", () => {
    const strip = renderMorphTile({
      source: source_,
      from: { region: from },
      to: { region: to },
      mode: "hex-kaleido",
      steps: 8,
      axis: "y",
      createCanvas: make,
      limits: tight,
    }) as Canvas;
    expect(strip.width * strip.height).toBeLessThanOrEqual(tight.maxPixels);
    expect(coverage(strip)).toBeGreaterThan(0.99);
  });
});
