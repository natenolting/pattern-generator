import { describe, expect, it } from "vitest";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { renderMorphTile, renderTile } from "../src/index.js";

const SRC_W = 200;
const SRC_H = 160;

/** Blocky deterministic source: recognisable content, no per-pixel noise. */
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
  for (let y = 0; y < SRC_H; y += 10) {
    for (let x = 0; x < SRC_W; x += 10) {
      ctx.fillStyle = `rgb(${Math.floor(rand() * 256)},${Math.floor(rand() * 256)},${Math.floor(rand() * 256)})`;
      ctx.fillRect(x, y, 10, 10);
    }
  }
  return canvas;
}

const source = blockSource();
const make = (w: number, h: number) => createCanvas(w, h);
const from = { region: { x: 10, y: 10, w: 80, h: 60 } };
const to = { region: { x: 90, y: 70, w: 56, h: 42 }, rotation: 0.6 };

function pixels(canvas: Canvas): Uint8ClampedArray {
  return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
}

/** Largest channel difference between two columns of a canvas. */
function columnDiff(canvas: Canvas, xa: number, xb: number): number {
  const data = pixels(canvas);
  const w = canvas.width;
  let worst = 0;
  for (let y = 0; y < canvas.height; y++) {
    for (let c = 0; c < 3; c++) {
      const a = data[(y * w + xa) * 4 + c];
      const b = data[(y * w + xb) * 4 + c];
      worst = Math.max(worst, Math.abs(a - b));
    }
  }
  return worst;
}

describe("metamorphosis", () => {
  const base = { source, from, to, mode: "mirror", createCanvas: make };

  it("is a strip of whole cells", () => {
    const cell = renderTile({ source, region: from.region, mode: "mirror", createCanvas: make });
    const strip = renderMorphTile({ ...base, steps: 6 }) as Canvas;
    expect(strip.width).toBe(6 * cell.width);
    expect(strip.height).toBe(cell.height);
  });

  it("rounds the cycle to an even number of cells", () => {
    const cell = renderTile({ source, region: from.region, mode: "mirror", createCanvas: make });
    // Odd or too-small counts cannot turn around on a boundary.
    for (const [asked, got] of [[5, 6], [1, 2], [0, 2], [7, 8]] as const) {
      const strip = renderMorphTile({ ...base, steps: asked }) as Canvas;
      expect(strip.width / cell.width).toBe(got);
    }
  });

  it("leaves no gaps", () => {
    const data = pixels(renderMorphTile({ ...base, steps: 4 }) as Canvas);
    for (let i = 3; i < data.length; i += 4) expect(data[i]).toBeGreaterThanOrEqual(250);
  });

  /**
   * The seam claim: every cell boundary carries a single tile on both sides,
   * because the fade reaches the next cell's tile exactly there. Crossing a
   * boundary should therefore be no more of a jump than crossing any column
   * inside a cell — including the wrap from the last column back to the first,
   * which is what makes the strip repeat.
   */
  it("crosses cell boundaries no harder than it crosses anything else", () => {
    const steps = 4;
    const strip = renderMorphTile({ ...base, steps }) as Canvas;
    const cellW = strip.width / steps;
    const data = pixels(strip);
    const w = strip.width;

    /** Mean per-channel change between column x and the next one, wrapping. */
    const step = (x: number) => {
      let total = 0;
      for (let y = 0; y < strip.height; y++) {
        for (let c = 0; c < 3; c++) {
          const a = data[(y * w + x) * 4 + c];
          const b = data[(y * w + ((x + 1) % w)) * 4 + c];
          total += Math.abs(a - b);
        }
      }
      return total / (strip.height * 3);
    };

    const interior: number[] = [];
    for (let x = 0; x < w; x++) if ((x + 1) % cellW !== 0) interior.push(step(x));
    interior.sort((a, b) => a - b);
    const worstInterior = interior[interior.length - 1];

    for (let k = 0; k < steps; k++) {
      const crossing = step((k + 1) * cellW - 1);
      expect(
        crossing,
        `boundary after cell ${k} jumps harder than any column inside a cell`,
      ).toBeLessThanOrEqual(worstInterior);
    }
  });

  it("opens on the from sample", () => {
    const strip = renderMorphTile({ ...base, steps: 4 }) as Canvas;
    const first = renderTile({
      source,
      region: from.region,
      mode: "mirror",
      createCanvas: make,
    }) as Canvas;
    expect(first.width).toBe(strip.width / 4);
    const stripData = pixels(strip);
    const tileData = pixels(first);
    let worst = 0;
    for (let y = 0; y < strip.height; y++) {
      for (let c = 0; c < 3; c++) {
        const got = stripData[(y * strip.width) * 4 + c];
        worst = Math.max(worst, Math.abs(got - tileData[(y * first.width) * 4 + c]));
      }
    }
    expect(worst).toBeLessThanOrEqual(2);
  });

  it("walks out and back: cell k matches cell steps-k", () => {
    const steps = 6;
    const strip = renderMorphTile({ ...base, steps }) as Canvas;
    const cellW = strip.width / steps;
    // Ping-pong means those two cells were drawn from the same sample, so they
    // open on the same tile. Without it the strip could not close the cycle.
    for (let k = 1; k < steps / 2; k++) {
      expect(columnDiff(strip, k * cellW, (steps - k) * cellW), `cell ${k}`).toBeLessThanOrEqual(2);
    }
  });

  it("actually changes across the strip", () => {
    const steps = 4;
    const strip = renderMorphTile({ ...base, steps }) as Canvas;
    const cellW = strip.width / steps;
    // The middle of the cycle must not look like its start.
    expect(columnDiff(strip, 4, (steps / 2) * cellW + 4)).toBeGreaterThan(40);
  });

  it("morphs down the other axis too", () => {
    const cell = renderTile({ source, region: from.region, mode: "mirror", createCanvas: make });
    const strip = renderMorphTile({ ...base, steps: 4, axis: "y" }) as Canvas;
    expect(strip.width).toBe(cell.width);
    expect(strip.height).toBe(4 * cell.height);
  });

  it("shows only the two stops, never the source between them", () => {
    // Red under A, blue under B, green everywhere else. A dissolve blends red
    // with blue; any green means the sample window slid across the source.
    const flat = createCanvas(400, 400);
    const ctx = flat.getContext("2d");
    ctx.fillStyle = "rgb(0,255,0)";
    ctx.fillRect(0, 0, 400, 400);
    ctx.fillStyle = "rgb(255,0,0)";
    ctx.fillRect(20, 300, 120, 80);
    ctx.fillStyle = "rgb(0,0,255)";
    ctx.fillRect(260, 40, 120, 80);

    const strip = renderMorphTile({
      source: flat,
      from: { region: { x: 20, y: 300, w: 120, h: 80 } },
      to: { region: { x: 260, y: 40, w: 120, h: 80 } },
      mode: "straight",
      steps: 6,
      createCanvas: make,
    }) as Canvas;

    const data = pixels(strip);
    for (let i = 0; i < data.length; i += 4) {
      // Every pixel is a red/blue mix: green never exceeds either partner.
      expect(data[i + 1]).toBeLessThanOrEqual(Math.max(data[i], data[i + 2]));
    }
  });

  it("works for the intricate modes and a staggered layout", () => {
    // Small samples on purpose: a hex mode stamps a ring of hexagons per cell,
    // and this case renders one for every mode, layout and step.
    const small = {
      source,
      from: { region: { x: 10, y: 10, w: 40, h: 30 } },
      to: { region: { x: 90, y: 70, w: 28, h: 21 }, rotation: 0.6 },
      createCanvas: make,
    };
    for (const mode of ["hex-kaleido", "pinwheel-kaleido", "hex-spin"]) {
      for (const layout of ["grid", "half-drop"] as const) {
        const strip = renderMorphTile({ ...small, mode, layout, steps: 2 }) as Canvas;
        const data = pixels(strip);
        for (let i = 3; i < data.length; i += 4) {
          expect(data[i], `${mode} + ${layout} has a gap`).toBeGreaterThanOrEqual(250);
        }
      }
    }
  });
});
