# Seamless Pattern Generator

Turn any region of an image into a seamless repeating pattern — a rebuild of the
old Adobe AIR app **Repper Pro** (Studio Ludens) as a web app, CLI, and
(planned) desktop app.

Pick a rectangle of a source image; the app replicates it through wallpaper-group
symmetry operations (mirrors, rotations) into a tile that repeats with no seams.

## Layout

| Package | What |
|---|---|
| `packages/core` | Pure TypeScript pattern engine. Each tiling mode is a declarative list of affine transforms (+ optional clip) mapping the selected region into one tile. Renders through an abstract canvas, so the same code runs in the browser and Node. |
| `apps/web` | Vite + React app: drop/paste an image, drag/resize the selection box, live tiled preview, PNG export. Fully client-side — deployable as a static site (Cloudflare Pages). |
| `apps/cli` | `pattern-gen` command (Node + @napi-rs/canvas). |
| `apps/desktop` | Planned: Tauri v2 wrapper around the web app. |

## Tiling modes

All 17 wallpaper groups, plainest first.

| Mode | Wallpaper group | Region aspect | Sampled domain |
|---|---|---|---|
| `straight` | p1 | any | whole region |
| `single-mirror` | pm | any | whole region |
| `mirror` | pmm | any | whole region |
| `glide` | pg | any | whole region |
| `spin` | p2 | any | whole region |
| `mirror-spin` | pmg | any | whole region |
| `double-glide` | pgg | any | whole region |
| `pinwheel` | p4 | 1:1 | whole region |
| `square-kaleido` | p4m | 1:1 | diagonal half |
| `pinwheel-kaleido` | p4g | 1:1 | diagonal half |
| `triple-spin` | p3 | √3:1 | inscribed 60-120 rhombus |
| `rhombus-kaleido` | p31m | √3:1 | half that rhombus |
| `hex-spin` | p6 | 2:√3 | inscribed equilateral triangle |
| `triangle-kaleido` | p3m1 | 2:√3 | same triangle |
| `hex-kaleido` | p6m | √3:1 | 30-60-90 triangle |

Two of the 17 need no mode of their own — they are a mode on a staggered
lattice: cm is `single-mirror` + `half-brick`, cmm is `mirror` + `half-drop`.

Modes with a fixed aspect need it for their geometry: the hex kaleidoscope
samples a 30-60-90 triangle, so its region is locked to √3:1. Where the domain
is a polygon inscribed in the region, the region's corners outside it go unused.
The p1/pm/pg/p2/pmg/pgg modes take any shape.

Mirror-free groups (p1, pg, p2, pgg, p3, p4, p6) keep a photo's content
un-reflected, which reads far less kaleidoscopic than the mirror groups.

## Layouts

Layouts stagger finished tiles against each other and combine with every mode:
`grid` (plain repeat), `half-drop` (alternate columns offset half a tile), and
`half-brick` (alternate rows offset).

## Rotation

The source can be rotated under the selection box. Content that rotates in from
outside the region is filled by mirroring, so the sample never has empty corners.

Methods beyond the wallpaper groups (graphcut seamless tiles, Wang/Truchet
stochastic tilings, Droste spirals, aperiodic tilings) are tracked in
`docs/brainstorms/2026-08-05-seamless-pattern-generator-requirements.md`.

## Develop

```sh
pnpm install
pnpm test                          # core seamlessness invariant tests
pnpm --filter @pattern-generator/web dev    # web app on http://localhost:5173
```

## CLI

```sh
node apps/cli/bin/pattern-gen.js photo.jpg -m hex-kaleido \
  -r 120,80,300,173 -o tile.png -s 1920x1080
node apps/cli/bin/pattern-gen.js photo.jpg -m square-kaleido \
  --layout half-drop --rotate 20 -o tile.png
node apps/cli/bin/pattern-gen.js -l   # list modes and layouts
```

Omitting `--region` samples a centered box, one third of the image wide.

The web app keeps mode, layout, rotation, and region in the query string, so a
URL restores the settings (not the image — too large to encode).

## Seamlessness guarantee

`packages/core/test/seamless.test.ts` enforces, for every mode:

1. **Coverage** — no transparent gaps in the tile.
2. **Periodicity** — redrawing every placement shifted by ±1 tile period changes
   nothing (a structural period error would).
3. **Mirror-edge match** — for mirror-based modes, opposite tile edges agree.

## Deploy (Cloudflare Pages)

Build `apps/web` (`pnpm --filter @pattern-generator/web build`) and publish
`apps/web/dist`. No server-side code.
