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

| Mode | Wallpaper group | Region aspect |
|---|---|---|
| `mirror` | pmm | any |
| `spin` | p2 | any |
| `pinwheel` | p4 | 1:1 |
| `square-kaleido` | p4m | 1:1 |
| `hex-kaleido` | p6m | √3:1 |

More modes (full 17-group coverage, brick/half-drop layouts, Cairo, etc.) tracked
in `docs/brainstorms/2026-08-05-seamless-pattern-generator-requirements.md`.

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
node apps/cli/bin/pattern-gen.js -l   # list modes
```

Omitting `--region` samples a centered box, one third of the image wide.

## Seamlessness guarantee

`packages/core/test/seamless.test.ts` enforces, for every mode:

1. **Coverage** — no transparent gaps in the tile.
2. **Periodicity** — redrawing every placement shifted by ±1 tile period changes
   nothing (a structural period error would).
3. **Mirror-edge match** — for mirror-based modes, opposite tile edges agree.

## Deploy (Cloudflare Pages)

Build `apps/web` (`pnpm --filter @pattern-generator/web build`) and publish
`apps/web/dist`. No server-side code.
