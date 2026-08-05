import { describe, expect, it } from "vitest";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { LAYOUTS, MODES, renderTile } from "../src/index.js";

const SRC_W = 200;
const SRC_H = 160;

/** Deterministic noise source so failures reproduce exactly. */
function noiseSource(): Canvas {
  const canvas = createCanvas(SRC_W, SRC_H);
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(SRC_W, SRC_H);
  let seed = 0x2f6e2b1;
  const rand = () => {
    // xorshift32
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0xffffffff;
  };
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = Math.floor(rand() * 256);
    image.data[i + 1] = Math.floor(rand() * 256);
    image.data[i + 2] = Math.floor(rand() * 256);
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function pixels(canvas: Canvas): Uint8ClampedArray {
  return canvas
    .getContext("2d")
    .getImageData(0, 0, canvas.width, canvas.height).data;
}

const source = noiseSource();
const region = { x: 13, y: 9, w: 96, h: 72 };
const make = (w: number, h: number) => createCanvas(w, h);

describe.each(MODES.map((m) => [m.id] as const))("mode %s", (modeId) => {
  it("covers the tile with no gaps", () => {
    const tile = renderTile({ source, region, mode: modeId, createCanvas: make }) as Canvas;
    const data = pixels(tile);
    let translucent = 0;
    for (let i = 3; i < data.length; i += 4) {
      // Near-opaque only: even sub-pixel alpha gaps show as hairline seams
      // over a light page background.
      expect(data[i]).toBeGreaterThanOrEqual(250);
      if (data[i] < 255) translucent++;
    }
    // Antialiased clip seams may leave a few not-fully-opaque pixels.
    expect(translucent / (data.length / 4)).toBeLessThan(0.01);
  });

  it("is periodic: redrawing with ±1 lattice offsets changes nothing", () => {
    const plain = renderTile({ source, region, mode: modeId, createCanvas: make }) as Canvas;
    const wrapped = renderTile({
      source,
      region,
      mode: modeId,
      createCanvas: make,
      wrapRings: 1,
    }) as Canvas;
    const a = pixels(plain);
    const b = pixels(wrapped);
    expect(b.length).toBe(a.length);
    let maxDiff = 0;
    let badPixels = 0;
    for (let i = 0; i < a.length; i += 4) {
      const diff = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
      );
      if (diff > maxDiff) maxDiff = diff;
      if (diff > 16) badPixels++;
    }
    // Identical content re-composited over antialiased edges wiggles a few
    // pixels; structural period errors shift whole areas.
    expect(badPixels / (a.length / 4)).toBeLessThan(0.002);
  });
});

/** Fraction of pixels that differ once the same content is recomposited. */
function driftFraction(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let bad = 0;
  for (let i = 0; i < a.length; i += 4) {
    const diff = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    );
    if (diff > 16) bad++;
  }
  return bad / (a.length / 4);
}

describe("staggered layouts", () => {
  const staggered = LAYOUTS.filter((l) => l.id !== "grid");
  const combos = MODES.flatMap((m) => staggered.map((l) => [m.id, l.id] as const));

  it.each(combos)("%s + %s covers the cell and stays periodic", (modeId, layoutId) => {
    const opts = { source, region, mode: modeId, layout: layoutId, createCanvas: make };
    const tile = renderTile(opts) as Canvas;
    const data = pixels(tile);
    for (let i = 3; i < data.length; i += 4) {
      expect(data[i]).toBeGreaterThanOrEqual(250);
    }
    const wrapped = renderTile({ ...opts, wrapRings: 1 }) as Canvas;
    expect(driftFraction(data, pixels(wrapped))).toBeLessThan(0.002);
  });

  it("half drop doubles width, half brick doubles height", () => {
    const base = renderTile({ source, region, mode: "mirror", createCanvas: make }) as Canvas;
    const drop = renderTile({
      source,
      region,
      mode: "mirror",
      layout: "half-drop",
      createCanvas: make,
    }) as Canvas;
    const brick = renderTile({
      source,
      region,
      mode: "mirror",
      layout: "half-brick",
      createCanvas: make,
    }) as Canvas;
    expect([drop.width, drop.height]).toEqual([base.width * 2, base.height]);
    expect([brick.width, brick.height]).toEqual([base.width, base.height * 2]);
  });

  it("rejects unknown layouts", () => {
    expect(() =>
      renderTile({ source, region, mode: "mirror", layout: "spiral" as never, createCanvas: make }),
    ).toThrow(/Unknown layout/);
  });
});

describe("rotation", () => {
  const angles = [0.35, Math.PI / 4, 2.2];
  const combos = MODES.flatMap((m) => angles.map((a) => [m.id, a] as const));

  it.each(combos)("%s at %f rad stays gapless and periodic", (modeId, rotation) => {
    const opts = { source, region, mode: modeId, rotation, createCanvas: make };
    const tile = renderTile(opts) as Canvas;
    const data = pixels(tile);
    // Mirrored infill means rotated content never leaves empty corners.
    for (let i = 3; i < data.length; i += 4) {
      expect(data[i]).toBeGreaterThanOrEqual(250);
    }
    const wrapped = renderTile({ ...opts, wrapRings: 1 }) as Canvas;
    expect(driftFraction(data, pixels(wrapped))).toBeLessThan(0.002);
  });

  it("actually changes the pattern", () => {
    const plain = renderTile({ source, region, mode: "hex-kaleido", createCanvas: make }) as Canvas;
    const turned = renderTile({
      source,
      region,
      mode: "hex-kaleido",
      rotation: 0.4,
      createCanvas: make,
    }) as Canvas;
    expect(driftFraction(pixels(plain), pixels(turned))).toBeGreaterThan(0.2);
  });
});

describe("fractional selection regions", () => {
  // Regression: a fractional region size put copy junctions between pixels,
  // leaving antialiased gap lines across the tile.
  const fractional = { x: 13.3, y: 9.7, w: 96.6, h: 72.4 };
  it.each(MODES.map((m) => [m.id] as const))("%s has no gap lines", (modeId) => {
    const tile = renderTile({
      source,
      region: fractional,
      mode: modeId,
      createCanvas: make,
    }) as Canvas;
    const data = pixels(tile);
    let translucent = 0;
    for (let i = 3; i < data.length; i += 4) {
      // Near-opaque only: even sub-pixel alpha gaps show as hairline seams
      // over a light page background.
      expect(data[i]).toBeGreaterThanOrEqual(250);
      if (data[i] < 255) translucent++;
    }
    expect(translucent / (data.length / 4)).toBeLessThan(0.01);
  });
});

describe("mirror-line seams", () => {
  // For modes whose tile boundary lies on mirror lines, the pattern just
  // inside opposite edges must match: T(1, y) == T(W-1, y).
  const mirrorModes = ["mirror", "square-kaleido", "hex-kaleido"];
  it.each(mirrorModes)("%s: opposite edges mirror-match", (modeId) => {
    const tile = renderTile({ source, region, mode: modeId, createCanvas: make }) as Canvas;
    const { width: w, height: h } = tile;
    const data = pixels(tile);
    const px = (x: number, y: number, c: number) => data[(y * w + x) * 4 + c];
    // Antialiased clip seams can land exactly on the tile boundary (the hex
    // center sits on it), so compare by outlier fraction: a structural
    // period/transform error mismatches almost every edge pixel.
    let samples = 0;
    let outliers = 0;
    for (let y = 2; y < h - 2; y++) {
      let diff = 0;
      for (let c = 0; c < 3; c++) {
        diff = Math.max(diff, Math.abs(px(1, y, c) - px(w - 2, y, c)));
      }
      samples++;
      if (diff > 32) outliers++;
    }
    for (let x = 2; x < w - 2; x++) {
      let diff = 0;
      for (let c = 0; c < 3; c++) {
        diff = Math.max(diff, Math.abs(px(x, 1, c) - px(x, h - 2, c)));
      }
      samples++;
      if (diff > 32) outliers++;
    }
    expect(outliers / samples).toBeLessThan(0.02);
  });
});
