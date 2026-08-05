import { writeFile } from "node:fs/promises";
import { Command } from "commander";
import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import {
  MODES,
  getMode,
  normalizeRegion,
  renderSurface,
  renderTile,
  type Region,
} from "@pattern-generator/core";

const program = new Command();

program
  .name("pattern-gen")
  .description("Generate seamless patterns from a region of an image")
  .argument("<input>", "source image (png/jpeg/webp/...)")
  .requiredOption("-m, --mode <mode>", `tiling mode: ${MODES.map((m) => m.id).join(", ")}`)
  .option(
    "-r, --region <x,y,w,h>",
    "sample region in source pixels (default: centered box, 1/3 of image)",
  )
  .option("-o, --out <file>", "output tile PNG", "tile.png")
  .option("-s, --surface <WxH>", "also write a repeated surface PNG of this size")
  .option("--surface-out <file>", "surface output file", "surface.png")
  .option("-l, --list-modes", "list available modes and exit")
  .action(async (input: string, opts) => {
    if (opts.listModes) {
      for (const m of MODES) {
        const aspect = m.aspect ? `aspect ${m.aspect.toFixed(4)}` : "any aspect";
        console.log(`${m.id.padEnd(16)} ${m.label} (${aspect})`);
      }
      return;
    }

    const mode = getMode(opts.mode);
    const image = await loadImage(input);

    let region: Region;
    if (opts.region) {
      const parts = String(opts.region).split(",").map(Number);
      if (parts.length !== 4 || parts.some(Number.isNaN)) {
        program.error(`--region must be x,y,w,h (got "${opts.region}")`);
      }
      const [x, y, w, h] = parts;
      region = { x, y, w, h };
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

    const tile = renderTile({
      source: image,
      region,
      mode: mode.id,
      createCanvas: (w, h) => createCanvas(w, h),
    }) as Canvas;
    await writeFile(opts.out, await tile.encode("png"));
    console.log(`${opts.out}: ${tile.width}x${tile.height} tile (${mode.label})`);

    if (opts.surface) {
      const m = /^(\d+)x(\d+)$/i.exec(String(opts.surface));
      if (!m) program.error(`--surface must be WxH, e.g. 1920x1080 (got "${opts.surface}")`);
      const surface = renderSurface(
        tile,
        Number(m![1]),
        Number(m![2]),
        (w, h) => createCanvas(w, h),
      ) as Canvas;
      await writeFile(opts.surfaceOut, await surface.encode("png"));
      console.log(`${opts.surfaceOut}: ${surface.width}x${surface.height} surface`);
    }
  });

await program.parseAsync();
