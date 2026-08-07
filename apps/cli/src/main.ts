import { writeFile } from "node:fs/promises";
import { Command } from "commander";
import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import {
  LAYOUTS,
  MODES,
  getLayout,
  getMode,
  normalizeRegion,
  renderMorphTile,
  renderSurface,
  renderTile,
  type Region,
} from "@pattern-generator/core";

const program = new Command();

program
  .name("pattern-gen")
  .description("Generate seamless patterns from a region of an image")
  // Input and mode are required for a render but not for --list-modes, so
  // they are validated below rather than by commander.
  .argument("[input]", "source image (png/jpeg/webp/...)")
  .option("-m, --mode <mode>", `tiling mode: ${MODES.map((m) => m.id).join(", ")}`)
  .option(
    "-r, --region <x,y,w,h>",
    "sample region in source pixels (default: centered box, 1/3 of image)",
  )
  .option("--layout <layout>", `tile stagger: ${LAYOUTS.map((l) => l.id).join(", ")}`, "grid")
  .option("--rotate <degrees>", "rotate the source under the region", "0")
  .option(
    "--morph <x,y,w,h>",
    "metamorphosis: second region the pattern dissolves into and back",
  )
  .option("--morph-rotate <degrees>", "source rotation at the far end of the morph", "0")
  .option("--morph-steps <n>", "cells in one morph cycle (even, min 2)", "6")
  .option("--morph-axis <x|y>", "direction the morph runs", "x")
  .option("-o, --out <file>", "output tile PNG", "tile.png")
  .option("-s, --surface <WxH>", "also write a repeated surface PNG of this size")
  .option("--surface-out <file>", "surface output file", "surface.png")
  .option("-l, --list-modes", "list available modes and exit")
  .action(async (input: string | undefined, opts) => {
    if (opts.listModes) {
      console.log("MODES");
      for (const m of MODES) {
        const aspect = m.aspect ? `${m.aspectLabel} region` : "any aspect";
        console.log(`  ${m.id.padEnd(18)} ${m.label} (${aspect})`);
      }
      console.log("LAYOUTS");
      for (const l of LAYOUTS) console.log(`  ${l.id.padEnd(18)} ${l.label}`);
      return;
    }

    if (!input) program.error("missing <input> image (use --list-modes to see options)");
    if (!opts.mode) program.error("missing required option '-m, --mode <mode>'");

    const mode = getMode(opts.mode);
    const layout = getLayout(opts.layout);
    const degrees = Number(opts.rotate);
    if (Number.isNaN(degrees)) program.error(`--rotate must be a number (got "${opts.rotate}")`);
    const rotation = (degrees * Math.PI) / 180;
    const image = await loadImage(input);

    const parseRegion = (value: string, flag: string): Region => {
      const parts = String(value).split(",").map(Number);
      if (parts.length !== 4 || parts.some(Number.isNaN)) {
        program.error(`${flag} must be x,y,w,h (got "${value}")`);
      }
      const [x, y, w, h] = parts;
      return { x, y, w, h };
    };

    let region: Region;
    if (opts.region) {
      region = parseRegion(opts.region, "--region");
    } else {
      const w = image.width / 3;
      const h = mode.aspect ? w / mode.aspect : image.height / 3;
      region = { x: (image.width - w) / 2, y: (image.height - h) / 2, w, h };
    }
    region = normalizeRegion(region, mode.aspect);
    if (region.x < 0 || region.y < 0 || region.x + region.w > image.width || region.y + region.h > image.height) {
      program.error(
        `region ${region.x},${region.y},${region.w.toFixed(1)},${region.h.toFixed(1)} falls outside the ${image.width}x${image.height} source image`,
      );
    }

    const make = (w: number, h: number) => createCanvas(w, h);
    let morph: { region: Region; degrees: number; steps: number; axis: "x" | "y" } | null = null;
    if (opts.morph) {
      const morphDegrees = Number(opts.morphRotate);
      if (Number.isNaN(morphDegrees)) {
        program.error(`--morph-rotate must be a number (got "${opts.morphRotate}")`);
      }
      const steps = Number(opts.morphSteps);
      if (!Number.isFinite(steps)) {
        program.error(`--morph-steps must be a number (got "${opts.morphSteps}")`);
      }
      if (opts.morphAxis !== "x" && opts.morphAxis !== "y") {
        program.error(`--morph-axis must be x or y (got "${opts.morphAxis}")`);
      }
      morph = {
        region: normalizeRegion(parseRegion(opts.morph, "--morph"), mode.aspect),
        degrees: morphDegrees,
        steps,
        axis: opts.morphAxis,
      };
    }

    const tile = (
      morph
        ? renderMorphTile({
            source: image,
            from: { region, rotation },
            to: { region: morph.region, rotation: (morph.degrees * Math.PI) / 180 },
            mode: mode.id,
            layout: layout.id,
            steps: morph.steps,
            axis: morph.axis,
            createCanvas: make,
          })
        : renderTile({
            source: image,
            region,
            mode: mode.id,
            layout: layout.id,
            rotation,
            createCanvas: make,
          })
    ) as Canvas;
    await writeFile(opts.out, await tile.encode("png"));
    const trimmings = [mode.label];
    if (layout.id !== "grid") trimmings.push(layout.label.toLowerCase());
    if (degrees) trimmings.push(`${degrees}°`);
    if (morph) trimmings.push(`morph over ${morph.steps} cells along ${morph.axis}`);
    console.log(`${opts.out}: ${tile.width}x${tile.height} tile (${trimmings.join(", ")})`);

    if (opts.surface) {
      const m = /^(\d+)x(\d+)$/i.exec(String(opts.surface));
      if (!m) program.error(`--surface must be WxH, e.g. 1920x1080 (got "${opts.surface}")`);
      const surface = renderSurface(tile, Number(m![1]), Number(m![2]), make) as Canvas;
      await writeFile(opts.surfaceOut, await surface.encode("png"));
      console.log(`${opts.surfaceOut}: ${surface.width}x${surface.height} surface`);
    }
  });

await program.parseAsync();
