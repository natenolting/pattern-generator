import {
  type Mat,
  IDENTITY,
  compose,
  flipX,
  flipY,
  mul,
  rotateAbout,
  swapXY,
  translate,
} from "./matrix.js";

/**
 * One drawn copy of the selection region inside the tile.
 * `transform` maps region-local coordinates (0..w, 0..h) into tile space.
 * `clip` is a polygon in region-local coordinates limiting the drawn area
 * (applied after the transform, so it clips the placed copy).
 */
export interface Placement {
  transform: Mat;
  clip?: [number, number][];
}

export interface TileSpec {
  width: number;
  height: number;
  placements: Placement[];
}

export interface TilingMode {
  id: string;
  label: string;
  /** Required region aspect ratio (w/h), or null when any aspect works. */
  aspect: number | null;
  tile(w: number, h: number): TileSpec;
}

/** pmm — mirror the region across both axes. Works with any aspect. */
const mirror: TilingMode = {
  id: "mirror",
  label: "Mirror (pmm)",
  aspect: null,
  tile(w, h) {
    return {
      width: 2 * w,
      height: 2 * h,
      placements: [
        { transform: IDENTITY },
        { transform: flipX(w) },
        { transform: flipY(h) },
        { transform: mul(flipX(w), flipY(h)) },
      ],
    };
  },
};

/** p2 — 180° rotation about the midpoint of the region's right edge. */
const spin: TilingMode = {
  id: "spin",
  label: "Spin (p2)",
  aspect: null,
  tile(w, h) {
    return {
      width: 2 * w,
      height: h,
      placements: [
        { transform: IDENTITY },
        { transform: rotateAbout(Math.PI, w, h / 2) },
      ],
    };
  },
};

/** p4 — four 90° rotations of a square region about its bottom-right corner. */
const pinwheel: TilingMode = {
  id: "pinwheel",
  label: "Pinwheel (p4)",
  aspect: 1,
  tile(w, h) {
    const s = Math.min(w, h);
    const placements: Placement[] = [];
    for (let k = 0; k < 4; k++) {
      placements.push({ transform: rotateAbout((k * Math.PI) / 2, s, s) });
    }
    return { width: 2 * s, height: 2 * s, placements };
  },
};

/**
 * p4m — square kaleidoscope. The region is folded across its main diagonal
 * into one quadrant, then that quadrant is mirrored into the other three.
 */
const squareKaleido: TilingMode = {
  id: "square-kaleido",
  label: "Square kaleidoscope (p4m)",
  aspect: 1,
  tile(w, h) {
    const s = Math.min(w, h);
    const lower: [number, number][] = [
      [0, 0],
      [s, 0],
      [s, s],
    ];
    const quadrant: Placement[] = [
      { transform: IDENTITY, clip: lower },
      { transform: swapXY, clip: lower },
    ];
    const mirrors: Mat[] = [
      IDENTITY,
      flipX(s),
      flipY(s),
      mul(flipX(s), flipY(s)),
    ];
    const placements: Placement[] = [];
    for (const m of mirrors) {
      for (const q of quadrant) {
        placements.push({ transform: mul(m, q.transform), clip: q.clip });
      }
    }
    return { width: 2 * s, height: 2 * s, placements };
  },
};

/** Region aspect (w/h) required by the hex kaleidoscope's 30-60-90 domain. */
export const HEX_ASPECT = Math.sqrt(3);

/**
 * p6m — hex kaleidoscope (the classic Repper look). The sampled domain is the
 * 30-60-90 triangle (0,0)-(w,0)-(w,h) with w/h = √3: the hexagon center at
 * the origin, an edge midpoint at (w,0), the nearest vertex at (w,h).
 * Twelve mirrored/rotated copies build one hexagon; hexagons are stamped on
 * a hex lattice whose rectangular period is 2w × 2√3w.
 */
const hexKaleido: TilingMode = {
  id: "hex-kaleido",
  label: "Hex kaleidoscope (p6m)",
  aspect: HEX_ASPECT,
  tile(w, h) {
    const domain: [number, number][] = [
      [0, 0],
      [w, 0],
      [w, h],
    ];
    const wedges: Mat[] = [];
    for (let k = 0; k < 6; k++) {
      const rot = rotateAbout((k * Math.PI) / 3, 0, 0);
      wedges.push(rot);
      wedges.push(mul(rot, flipY(0)));
    }

    const width = 2 * w;
    const height = 2 * Math.sqrt(3) * w;
    const rowStep = Math.sqrt(3) * w;
    const placements: Placement[] = [];
    // Hexagon centers on the lattice, with a ring of neighbors so copies
    // that straddle the tile edges bleed in from all sides.
    for (let j = -1; j <= 3; j++) {
      for (let i = -1; i <= 1; i++) {
        const cx = i * 2 * w + (((j % 2) + 2) % 2) * w;
        const cy = j * rowStep;
        for (const wedge of wedges) {
          placements.push({
            transform: compose(translate(cx, cy), wedge),
            clip: domain,
          });
        }
      }
    }
    return { width, height, placements };
  },
};

export const MODES: TilingMode[] = [
  mirror,
  spin,
  pinwheel,
  squareKaleido,
  hexKaleido,
];

export function getMode(id: string): TilingMode {
  const mode = MODES.find((m) => m.id === id);
  if (!mode) {
    const ids = MODES.map((m) => m.id).join(", ");
    throw new Error(`Unknown tiling mode "${id}". Available: ${ids}`);
  }
  return mode;
}

/**
 * How finished tiles are staggered against each other. A layout is a lattice
 * change applied on top of any tiling mode, not a mode of its own, so every
 * mode gains every layout.
 */
export type LayoutId = "grid" | "half-drop" | "half-brick";

export interface Layout {
  id: LayoutId;
  label: string;
}

export const LAYOUTS: Layout[] = [
  { id: "grid", label: "Grid" },
  { id: "half-drop", label: "Half drop" },
  { id: "half-brick", label: "Half brick" },
];

export function getLayout(id: string): Layout {
  const layout = LAYOUTS.find((l) => l.id === id);
  if (!layout) {
    const ids = LAYOUTS.map((l) => l.id).join(", ");
    throw new Error(`Unknown layout "${id}". Available: ${ids}`);
  }
  return layout;
}

/**
 * Where each copy of a finished tile goes when building a staggered cell, as
 * `[dx, dy]` offsets in tile widths/heights, plus the resulting cell size.
 *
 * Half drop offsets alternating columns by half a tile, so the cell holds two
 * columns; half brick offsets alternating rows. The offsets beyond the first
 * are the neighbors that hang over the cell edge, which together fill the
 * column (or row) the first copy leaves empty.
 */
export function layoutStamps(layout: LayoutId): {
  cell: [number, number];
  offsets: [number, number][];
} {
  switch (layout) {
    case "half-drop":
      return { cell: [2, 1], offsets: [[0, 0], [1, 0.5], [1, -0.5]] };
    case "half-brick":
      return { cell: [1, 2], offsets: [[0, 0], [0.5, 1], [-0.5, 1]] };
    default:
      return { cell: [1, 1], offsets: [[0, 0]] };
  }
}
