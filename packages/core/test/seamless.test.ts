import { describe, expect, it } from "vitest";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import {
  LAYOUTS,
  MODES,
  getMode,
  normalizeRegion,
  renderSurface,
  renderTile,
} from "../src/index.js";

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
const blocks = blockSource();
const region = { x: 13, y: 9, w: 96, h: 72 };
const make = (w: number, h: number) => createCanvas(w, h);

/**
 * How much two renders of the same tile disagree, split into what the
 * comparison can and cannot excuse.
 *
 * `fraction` is every differing pixel. `solid` keeps only pixels whose whole
 * 3x3 neighbourhood also differs, which is the number that matters: drawing
 * the same copy twice re-composites its antialiased clip edges, so seams
 * always wiggle by a pixel — and where a seam joins rotated (rather than
 * mirrored) content, the copy that wins that sub-pixel band changes what those
 * pixels show. Those artifacts are hairlines and erode away. A wrong tile
 * period instead moves whole areas, which survives the erosion.
 */
function drift(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  width: number,
  height: number,
): { fraction: number; solid: number } {
  const differs: boolean[] = [];
  let bad = 0;
  for (let i = 0; i < a.length; i += 4) {
    const diff = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    );
    differs.push(diff > 16);
    if (diff > 16) bad++;
  }
  let solid = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let all = true;
      for (let dy = -1; dy <= 1 && all; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!differs[(y + dy) * width + (x + dx)]) {
            all = false;
            break;
          }
        }
      }
      if (all) solid++;
    }
  }
  const total = a.length / 4;
  return { fraction: bad / total, solid: solid / total };
}

/** Assert a tile is unchanged by redrawing it with ±1 lattice offsets. */
function expectPeriodic(plain: Canvas, wrapped: Canvas): void {
  expect(wrapped.width).toBe(plain.width);
  expect(wrapped.height).toBe(plain.height);
  const d = drift(pixels(plain), pixels(wrapped), plain.width, plain.height);
  expect(d.solid).toBeLessThan(0.001);
  expect(d.fraction).toBeLessThan(0.04);
}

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
    const opts = { source, region, mode: modeId, createCanvas: make };
    expectPeriodic(
      renderTile(opts) as Canvas,
      renderTile({ ...opts, wrapRings: 1 }) as Canvas,
    );
  });
});

/**
 * Blocky source for the symmetry probe. Per-pixel noise is unusable there: a
 * symmetry at 60° cannot land on the pixel grid, and every resampled pixel then
 * disagrees with its partner. Coarse blocks are low-frequency enough to survive
 * that while still being distinct enough that a symmetry the pattern lacks
 * mismatches loudly.
 */
function blockSource(): Canvas {
  const canvas = createCanvas(SRC_W, SRC_H);
  const ctx = canvas.getContext("2d");
  let seed = 0x5bf03635;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0xffffffff;
  };
  const block = 10;
  for (let y = 0; y < SRC_H; y += block) {
    for (let x = 0; x < SRC_W; x += block) {
      const r = Math.floor(rand() * 256);
      const g = Math.floor(rand() * 256);
      const b = Math.floor(rand() * 256);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y, block, block);
    }
  }
  return canvas;
}

/**
 * Fraction of sampled points where `map` — a candidate symmetry, in tile
 * pixels — fails to carry the tile onto itself. The tile is periodic, so
 * sampling wraps around it. A symmetry can land off the pixel grid, so each
 * sample takes the best of the nine neighbouring phases; block edges still
 * disagree, which is why "holds" is a small fraction rather than zero.
 */
function symmetryMismatch(
  tile: Canvas,
  map: (x: number, y: number) => [number, number],
): number {
  const { width: w, height: h } = tile;
  const data = pixels(tile);
  const at = (x: number, y: number, c: number) =>
    data[((((y % h) + h) % h) * w + ((((x % w) + w) % w))) * 4 + c];
  let bad = 0;
  let n = 0;
  for (let y = 3; y < h - 3; y += 2) {
    for (let x = 3; x < w - 3; x += 2) {
      const [u, v] = map(x, y);
      let best = 255;
      for (const ox of [0, -1, 1]) {
        for (const oy of [0, -1, 1]) {
          let diff = 0;
          for (let c = 0; c < 3; c++) {
            const here = at(x, y, c);
            const there = at(Math.round(u) + ox, Math.round(v) + oy, c);
            diff = Math.max(diff, Math.abs(here - there));
          }
          best = Math.min(best, diff);
        }
      }
      n++;
      if (best > 40) bad++;
    }
  }
  return bad / n;
}

/**
 * The symmetries that define each group, and the ones that must be absent.
 * A group is pinned by both: p4, p4m and p4g share the 4-fold rotation and
 * differ only in where their mirrors are (p4m through the 4-fold centre, p4g on
 * the 45° lines between centres, p4 nowhere), and mirror-vs-glide is the only
 * thing separating pm/pmm from pg/pgg.
 */
const SQUARE_REGION = { x: 13, y: 9, w: 96, h: 96 };
type Iso = (x: number, y: number) => [number, number];

/** Rotation by `deg` about (cx, cy), in tile pixels. */
function turnAbout(deg: number, cx: number, cy: number): Iso {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return (x, y) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}

/** Reflection across the line through (cx, cy) at angle `rad`, in tile pixels. */
function mirrorAlong(rad: number, cx: number, cy: number): Iso {
  const c = Math.cos(2 * rad);
  const s = Math.sin(2 * rad);
  return (x, y) => [cx + (x - cx) * c + (y - cy) * s, cy + (x - cx) * s - (y - cy) * c];
}
const SIGNATURES: {
  mode: string;
  region: { x: number; y: number; w: number; h: number };
  /** Built from the region size the mode was rendered at. */
  holds: (w: number, h: number) => Record<string, Iso>;
  fails: (w: number, h: number) => Record<string, Iso>;
}[] = [
  {
    mode: "straight",
    region,
    holds: () => ({}),
    fails: (w, h) => ({
      "mirror x=0": (x, y) => [-x, y],
      "spin about (w/2,h/2)": (x, y) => [w - x, h - y],
    }),
  },
  {
    mode: "single-mirror",
    region,
    holds: () => ({ "mirror x=0": (x, y) => [-x, y] }),
    fails: (_w, h) => ({ "mirror y=0": (x, y) => [x, -y], "spin": (x, y) => [-x, h - y] }),
  },
  {
    mode: "mirror",
    region,
    holds: () => ({ "mirror x=0": (x, y) => [-x, y], "mirror y=0": (x, y) => [x, -y] }),
    fails: () => ({}),
  },
  {
    mode: "glide",
    region,
    // Glide axis x = 0, sliding half the h period.
    holds: (_w, h) => ({ "glide along x=0": (x, y) => [-x, y + h / 2] }),
    fails: () => ({ "mirror x=0": (x, y) => [-x, y] }),
  },
  {
    mode: "spin",
    region,
    holds: (w, h) => ({ "spin about (w,h/2)": (x, y) => [2 * w - x, h - y] }),
    fails: () => ({ "mirror x=0": (x, y) => [-x, y] }),
  },
  {
    mode: "mirror-spin",
    region,
    holds: (w, h) => ({
      "mirror x=0": (x, y) => [-x, y],
      "spin about (w/2,h)": (x, y) => [w - x, 2 * h - y],
    }),
    fails: () => ({ "mirror y=0": (x, y) => [x, -y] }),
  },
  {
    mode: "double-glide",
    region,
    holds: (w, h) => ({
      "glide along y=h/2": (x, y) => [x + w, h - y],
      "glide along x=w/2": (x, y) => [w - x, y + h],
    }),
    fails: () => ({ "mirror x=0": (x, y) => [-x, y], "mirror y=0": (x, y) => [x, -y] }),
  },
  {
    mode: "pinwheel",
    region: SQUARE_REGION,
    holds: () => ({ "turn 90° about (0,0)": (x, y) => [-y, x] }),
    fails: (s) => ({
      "mirror x=0": (x, y) => [-x, y],
      "mirror y=x": (x, y) => [y, x],
      "mirror x+y=s": (x, y) => [s - y, s - x],
    }),
  },
  {
    mode: "square-kaleido",
    region: SQUARE_REGION,
    holds: () => ({
      "turn 90° about (0,0)": (x, y) => [-y, x],
      "mirror x=0": (x, y) => [-x, y],
      "mirror y=x": (x, y) => [y, x],
    }),
    fails: (s) => ({ "mirror x+y=s": (x, y) => [s - y, s - x] }),
  },
  {
    mode: "pinwheel-kaleido",
    region: SQUARE_REGION,
    holds: (s) => ({
      "turn 90° about (0,0)": (x, y) => [-y, x],
      "mirror x+y=s": (x, y) => [s - y, s - x],
    }),
    fails: () => ({
      // Mirrors through the 4-fold centre would make this p4m.
      "mirror x=0": (x, y) => [-x, y],
      "mirror y=x": (x, y) => [y, x],
    }),
  },
  {
    mode: "triple-spin",
    region: SQUARE_REGION,
    holds: (w) => ({ "turn 120° about (w/2,0)": turnAbout(120, w / 2, 0) }),
    fails: (_w, h) => ({ "mirror y=h/2": (x, y) => [x, h - y] }),
  },
  {
    mode: "rhombus-kaleido",
    region: SQUARE_REGION,
    holds: (w, h) => ({
      "turn 120° about (w/2,0)": turnAbout(120, w / 2, 0),
      "mirror y=h/2": (x, y) => [x, h - y],
    }),
    // A mirror through the 3-fold centre instead of beside it would be p3m1.
    fails: (w) => ({ "mirror x=w/2": (x, y) => [w - x, y] }),
  },
  {
    mode: "hex-spin",
    region: SQUARE_REGION,
    holds: (w, h) => ({ "turn 60° about (w/2,h)": turnAbout(60, w / 2, h) }),
    fails: (w) => ({ "mirror x=w/2": (x, y) => [w - x, y] }),
  },
  {
    mode: "triangle-kaleido",
    region: SQUARE_REGION,
    holds: (w, h) => ({
      "turn 120° about (w/2,h)": turnAbout(120, w / 2, h),
      // The triangle side through the apex, at 60° to the base.
      "mirror along the apex side": mirrorAlong(Math.atan2(h, w / 2), w / 2, h),
    }),
    // 60° turns would make this p6m; the domain is only a third of the hexagon.
    fails: (w, h) => ({ "turn 60° about (w/2,h)": turnAbout(60, w / 2, h) }),
  },
  {
    mode: "hex-kaleido",
    region: SQUARE_REGION,
    holds: () => ({
      "turn 60° about (0,0)": turnAbout(60, 0, 0),
      "mirror y=0": (x, y) => [x, -y],
    }),
    fails: () => ({}),
  },
];

describe("wallpaper group signatures", () => {
  it.each(SIGNATURES.map((c) => [c.mode, c] as const))("%s", (_mode, spec) => {
    const tile = renderTile({
      source: blocks,
      region: spec.region,
      mode: spec.mode,
      createCanvas: make,
    }) as Canvas;
    // The renderer crops the region to the mode's aspect before placing it, so
    // the symmetry centres are in those coordinates, not the requested ones.
    const { w, h } = normalizeRegion(spec.region, getMode(spec.mode).aspect);
    // Measured spread is wide: symmetries that hold score at most 0.07 (off-grid
    // turns on the smallest tiles), ones that do not score at least 0.64.
    for (const [name, map] of Object.entries(spec.holds(w, h))) {
      expect(symmetryMismatch(tile, map), `${name} should hold`).toBeLessThan(0.1);
    }
    for (const [name, map] of Object.entries(spec.fails(w, h))) {
      expect(symmetryMismatch(tile, map), `${name} should not hold`).toBeGreaterThan(0.4);
    }
  });
});

describe("modes are distinct groups", () => {
  // Regression: p4g was built by spinning p4m's diagonally folded quadrant,
  // and a quadrant already mirrored across its own diagonal is carried onto
  // itself by both a spin and a reflection — so the two modes rendered the same
  // pattern. Any mode that collapses onto another one is this same mistake.
  it("no two modes render the same surface", () => {
    const surfaces = MODES.map((m) => {
      const tile = renderTile({ source, region, mode: m.id, createCanvas: make });
      return pixels(renderSurface(tile, 256, 256, make) as Canvas);
    });
    for (let a = 0; a < MODES.length; a++) {
      for (let b = a + 1; b < MODES.length; b++) {
        const d = drift(surfaces[a], surfaces[b], 256, 256);
        expect(
          d.fraction,
          `${MODES[a].id} vs ${MODES[b].id} render the same pattern`,
        ).toBeGreaterThan(0.05);
      }
    }
  });
});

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
    expectPeriodic(tile, renderTile({ ...opts, wrapRings: 1 }) as Canvas);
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
    expectPeriodic(tile, renderTile({ ...opts, wrapRings: 1 }) as Canvas);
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
    const changed = drift(pixels(plain), pixels(turned), plain.width, plain.height);
    expect(changed.fraction).toBeGreaterThan(0.2);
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
