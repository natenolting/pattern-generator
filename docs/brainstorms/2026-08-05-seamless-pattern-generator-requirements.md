# Seamless Pattern Generator — Requirements

**Date:** 2026-08-05
**Status:** Draft (brainstorm output)
**Inspiration:** Repper / Repper Pro by Studio Ludens (Adobe AIR app, no longer functional; modern successor lives at repper.app)

## Problem

The user owned an Adobe AIR app ("Repper Pro") that turned any image region into seamless, kaleidoscopic repeating patterns. The app no longer runs. The goal is to reproduce its core functionality as:

1. A **web app** (hosted on Cloudflare, like the existing Picture Hanging Calculator project)
2. A **CLI** for scripted/batch generation
3. A **desktop app** via a web→desktop wrapper

Reference outputs: user's archive of patterns generated from 1910 Sears catalog scans — 6-fold kaleidoscopic (hex lattice) and 4-fold mirror (square lattice) examples confirmed.

## Core Interaction Model (from Repper)

- Load a source image (file open / drag-drop / paste).
- A **draggable, resizable selection box** overlays the source image. The box defines the *fundamental domain* — the sample region.
- Each **tiling mode** applies a set of symmetry operations (mirrors, rotations, glides) to that region to build one seamless tile.
- **Live preview**: tiled surface re-renders in real time as the selection box moves/resizes.
- **Fixed aspect ratio** toggle: modes with lattice geometry constraints (hex, triangle, Cairo) lock the box aspect.
- **Rotation slider**: rotates source sampling under the selection region.
- Preview toggles: single **tile** vs repeated **surface** (3D preview existed in Repper; deferred here).
- **Export**: PNG of single tile or tiled surface at chosen dimensions.

## Tiling Modes

Modes map to the 17 wallpaper symmetry groups plus named lattice variants (Repper used friendly names: Square, Brick, Diamond, Hexagon, Octagon, Cairo, Triangle, …). Verified from samples:

- 6-fold kaleidoscope (p6m) — hex lattice, mirrored triangle domain
- 4-fold mirror (p4m/pmm) — square lattice

MVP implements 5 modes: `mirror` (pmm), `spin` (p2), `pinwheel` (p4), `square-kaleido` (p4m), `hex-kaleido` (p6m). Full 17-group coverage plus named lattice variants is the stretch goal.

### Research findings (Repper, 2026-08-05)

- Old AIR app "Repper Pro" (v1.0.116, ~2013): "over 10 pattern types", mirror/rotation/kaleidoscope generation, hi-res JPEG/TIFF, non-destructive effects, project drawer. Exact AIR-era mode names not recoverable from the web.
- Modern repper.app: 30+ tilings claimed to cover "all classic wallpaper groups" + extras. Named modes found in changelog: Honeycomb, Zigzag, Roof Tile, Windmill, Pinwheel, Cairo, Cross Weave, Cross Brick, Cross Facade, Echo Tile, Echo Tartan, Penrose Diamond, Half Brick, High Five, Bloom, Circle Saw, Echo Honeycomb. No official mode↔p-group mapping published.
- Interaction model confirmed: draggable/resizable selection box, fixed/free aspect toggle, **rotation options are per-tiling-mode** (not global), stackable non-destructive effects (B&W, Halftone, Duotone/Monotone/Tritone, Metamorphosis, Gradient, Edge Blending, Borders), export as tile vs surface with px or physical-units+DPI sizing, 3D product mockups.
- Algorithmic prior art: `eskimoblood/wallpaper-groups` (JS transform math), `phyver/create_symmetry` (Farris wave-superposition method, all 17 groups from photos), math.hws.edu wallpaper tool (UX reference).

## Requirements

### MVP

- [ ] Load image in browser (file input, drag-drop, clipboard paste)
- [ ] Selection box: drag, resize, aspect-lock per mode
- [ ] ≥10 tiling modes covering square + hex lattices, mirror + rotation symmetries
- [ ] Live tiled-surface preview (pan/zoom)
- [ ] Export seamless tile PNG + tiled surface PNG at arbitrary size
- [ ] CLI parity: `pattern-gen -i input.png --region x,y,w,h --mode p6m --out tile.png [--surface WxH]`
- [ ] Seamlessness guarantee: opposite tile edges pixel-identical (testable invariant)

### Post-MVP

- [x] Staggered layouts (half drop, half brick) composing with every mode
- [x] Rotation slider (rotate sampling under region)
- [x] Shareable URLs (mode/layout/rotation/region in query string)
- [x] Numeric selection inputs (X/Y/W/H, height derived on aspect-locked modes)
- [ ] Effects layer (hue/saturation/contrast/posterize — Repper "Effects" tab)
- [ ] Multiple pattern slots / history strip (Repper sidebar thumbnails)
- [ ] 3D surface preview
- [ ] Batch CLI mode (sweep region positions → many patterns from one source)
- [ ] Physical-unit export (inches/cm + DPI, for print-on-demand)

### Non-Goals (this product's identity)

- Not a general image editor
- No server-side processing — all pixel work client-side (keeps Cloudflare hosting static/free)
- No accounts/cloud storage

## Tech Stack (decided)

- **Monorepo:** pnpm workspaces — `packages/core`, `apps/web`, `apps/cli`, `apps/desktop`
- **Core:** pure TypeScript library. Each mode = declarative list of affine transforms (+ mirror flags) mapping the fundamental domain into the tile. Rendering = Canvas 2D (`setTransform` + clip) against an abstract canvas interface.
- **Web:** Vite + React SPA, Canvas 2D rendering, hosted on **Cloudflare Pages** (static, no Workers needed)
- **CLI:** Node + `@napi-rs/canvas` (same core, Node canvas backend), `commander` for args
- **Desktop:** **Tauri v2** wrapping the web app (lighter than Electron; Electron fallback if Tauri file-dialog/canvas issues appear)
- **Testing:** Vitest; seamlessness invariant tests (edge-pixel equality) run on core in Node

### Approaches considered

| Approach | Verdict |
|---|---|
| A. Canvas 2D + shared TS core | ✅ Chosen — simplest, one language, testable in Node |
| B. WebGL/shader renderer | Deferred — faster live rotation, but complexity not needed at MVP tile sizes; core's transform-list design leaves the door open |
| C. Rust core → WASM + native CLI | Rejected for now — two-toolchain cost outweighs perf need; pixel ops are cheap at these sizes |

## Success Criteria

- Patterns visually equivalent to the user's archived Repper outputs given similar source regions
- Every exported tile passes the edge-match seamlessness test
- Web app runs fully offline after load (installable as desktop app)
- CLI generates a tile in <1s for typical inputs

## Open Questions

- Exact Repper mode names/geometry (research in progress — Wayback + repper.app)
- Product name (repo: `pattern-generator`)
