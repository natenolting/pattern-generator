import {
  type Mat,
  IDENTITY,
  compose,
  flipX,
  flipY,
  mul,
  reflectAbout,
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
  /**
   * Force the rendered period to an even number of pixels. Modes whose
   * placements sit at half a period (glide reflections) need it: an odd period
   * would put those copies on a half pixel and leave an antialiased seam.
   */
  evenWidth?: boolean;
  evenHeight?: boolean;
}

export interface TilingMode {
  id: string;
  label: string;
  /** Required region aspect ratio (w/h), or null when any aspect works. */
  aspect: number | null;
  /** Human-readable form of `aspect`, e.g. "√3:1". Absent when aspect is null. */
  aspectLabel?: string;
  tile(w: number, h: number): TileSpec;
}

/** p1 — plain repeat of the region, no symmetry at all. */
const straight: TilingMode = {
  id: "straight",
  label: "Straight repeat (p1)",
  aspect: null,
  tile(w, h) {
    return { width: w, height: h, placements: [{ transform: IDENTITY }] };
  },
};

/** pm — one mirror direction: mirror lines vertical at x = 0 and x = w. */
const singleMirror: TilingMode = {
  id: "single-mirror",
  label: "Single mirror (pm)",
  aspect: null,
  tile(w, h) {
    return {
      width: 2 * w,
      height: h,
      placements: [{ transform: IDENTITY }, { transform: flipX(w) }],
    };
  },
};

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

/**
 * pg — glide reflection: the second column is mirrored across x = w *and*
 * slid half a period down, so the pattern has no mirror line anywhere. The
 * slid copy hangs over the bottom edge, so it is drawn twice, once shifted a
 * period up, to fill what it leaves empty at the top.
 */
const glide: TilingMode = {
  id: "glide",
  label: "Glide (pg)",
  aspect: null,
  tile(w, h) {
    return {
      width: 2 * w,
      height: h,
      evenHeight: true,
      placements: [
        { transform: IDENTITY },
        { transform: compose(translate(0, h / 2), flipX(w)) },
        { transform: compose(translate(0, -h / 2), flipX(w)) },
      ],
    };
  },
};

/**
 * pmg — vertical mirrors, horizontal glide axes, and 180° centers on the
 * glides between them. Built as a mirrored pair (pm) with the row above it
 * turned 180° about (w/2, h), which is what puts the 2-fold centers off the
 * mirror lines.
 */
const mirrorSpin: TilingMode = {
  id: "mirror-spin",
  label: "Mirror + spin (pmg)",
  aspect: null,
  tile(w, h) {
    const spinRow = rotateAbout(Math.PI, w / 2, h);
    return {
      width: 2 * w,
      height: 2 * h,
      placements: [
        { transform: IDENTITY },
        { transform: flipX(w) },
        { transform: spinRow },
        // Same 180° row, wrapped back into the tile by one x period.
        { transform: compose(translate(2 * w, 0), spinRow, flipX(w)) },
      ],
    };
  },
};

/**
 * pgg — two perpendicular glide axes and 180° centers, no mirrors. Each
 * neighbour of the region is a flip paired with a half-period slide, so every
 * reflection in the group is a glide.
 */
const doubleGlide: TilingMode = {
  id: "double-glide",
  label: "Double glide (pgg)",
  aspect: null,
  tile(w, h) {
    return {
      width: 2 * w,
      height: 2 * h,
      placements: [
        { transform: IDENTITY },
        // Glide along y = h/2, sliding half the 2w period.
        { transform: compose(translate(w, 0), flipY(h / 2)) },
        // Glide along x = w/2, sliding half the 2h period.
        { transform: compose(translate(0, h), flipX(w / 2)) },
        { transform: rotateAbout(Math.PI, w, h) },
      ],
    };
  },
};

/** p4 — four 90° rotations of a square region about its bottom-right corner. */
const pinwheel: TilingMode = {
  id: "pinwheel",
  label: "Pinwheel (p4)",
  aspect: 1,
  aspectLabel: "1:1",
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
  aspectLabel: "1:1",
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

/**
 * p4g — 4-fold centres whose mirror lines miss them, so the pattern reads as
 * woven rather than kaleidoscopic.
 *
 * The domain is the 45-45-90 triangle (0,0)-(s,0)-(0,s), right angle on a
 * 4-fold centre and hypotenuse on a mirror line. Four turns about that corner
 * fill the 45° square around the centre; reflecting the whole square across the
 * hypotenuse fills a second, differently oriented square around the cell's
 * other 4-fold centre at (s,s). Reflecting the finished square — rather than
 * folding the domain first, as p4m does — is what keeps the two apart: a
 * diagonally self-mirrored square is carried onto itself by both a turn and a
 * reflection, which would collapse p4g back onto p4m.
 *
 * The direct square straddles the cell corners, so it is stamped at all four.
 */
const pinwheelKaleido: TilingMode = {
  id: "pinwheel-kaleido",
  label: "Pinwheel kaleidoscope (p4g)",
  aspect: 1,
  aspectLabel: "1:1",
  tile(w, h) {
    const s = Math.min(w, h);
    const domain: [number, number][] = [
      [0, 0],
      [s, 0],
      [0, s],
    ];
    // Reflection across the hypotenuse x + y = s: (x, y) -> (s - y, s - x).
    const hypotenuse: Mat = [0, -1, -1, 0, s, s];
    const placements: Placement[] = [];
    for (let i = 0; i <= 1; i++) {
      for (let j = 0; j <= 1; j++) {
        const cell = translate(i * 2 * s, j * 2 * s);
        for (let k = 0; k < 4; k++) {
          const spin = rotateAbout((k * Math.PI) / 2, 0, 0);
          placements.push({ transform: compose(cell, spin), clip: domain });
          placements.push({
            transform: compose(cell, hypotenuse, spin),
            clip: domain,
          });
        }
      }
    }
    return { width: 2 * s, height: 2 * s, placements };
  },
};

/**
 * Region aspect (w/h) required by the hex kaleidoscope's 30-60-90 domain, and
 * by the 60-120 rhombus the 3-fold modes sample (long diagonal w, short h).
 */
export const HEX_ASPECT = Math.sqrt(3);

/**
 * Region aspect (w/h) of an equilateral triangle standing on its base: side w,
 * height h = √3w/2. Domain of the 6-fold modes.
 */
export const TRI_ASPECT = 2 / Math.sqrt(3);

/**
 * Stamp a motif built around one lattice point onto a whole hex lattice.
 *
 * `wedges` are the rigid motions that build a single hexagon, all fixing the
 * motif's centre at `anchor` in region-local coordinates; `centers` are the
 * hexagon centres in tile space. Every copy carries `clip`, the sampled domain,
 * which must lie inside the region — the padded sample has nothing outside it.
 *
 * Centres deliberately run past the tile on all sides: hexagons straddling an
 * edge have to bleed in from the neighbouring cell or the tile would have
 * wedge-shaped holes along its border.
 */
function stampHexLattice(
  centers: [number, number][],
  anchor: [number, number],
  wedges: Mat[],
  clip: [number, number][],
): Placement[] {
  const placements: Placement[] = [];
  for (const [cx, cy] of centers) {
    const shift = translate(cx - anchor[0], cy - anchor[1]);
    for (const wedge of wedges) {
      placements.push({ transform: mul(shift, wedge), clip });
    }
  }
  return placements;
}

/**
 * Centres of pointy-top hexagons of circumradius h on a w × 3h tile: columns
 * one flat-to-flat width (w = √3h) apart, alternate rows offset half that.
 */
function pointyTopCenters(w: number, h: number): [number, number][] {
  const centers: [number, number][] = [];
  for (let j = -1; j <= 3; j++) {
    for (let i = -1; i <= 1; i++) {
      centers.push([w / 2 + i * w + (((j % 2) + 2) % 2) * (w / 2), j * 1.5 * h]);
    }
  }
  return centers;
}

/**
 * Centres of flat-top hexagons of circumradius w on a 3w × 2h tile: rows one
 * flat-to-flat height (2h = √3w) apart, alternate columns offset half that.
 */
function flatTopCenters(w: number, h: number): [number, number][] {
  const centers: [number, number][] = [];
  for (let n = -1; n <= 2; n++) {
    for (let m = -1; m <= 1; m++) {
      centers.push([w / 2 + n * 1.5 * w, h + m * 2 * h + (((n % 2) + 2) % 2) * h]);
    }
  }
  return centers;
}

/**
 * p3 — three 120° rotations, no mirrors. The sampled domain is the 60-120
 * rhombus inscribed in the region: (0,h/2)-(w/2,0)-(w,h/2)-(w/2,h) with
 * w/h = √3. Three of them, turned about the rhombus's 120° corner at (w/2,0),
 * make one hexagon; the corners of the region outside the rhombus go unused.
 */
const tripleSpin: TilingMode = {
  id: "triple-spin",
  label: "Triple spin (p3)",
  aspect: HEX_ASPECT,
  aspectLabel: "√3:1",
  tile(w, h) {
    const rhombus: [number, number][] = [
      [0, h / 2],
      [w / 2, 0],
      [w, h / 2],
      [w / 2, h],
    ];
    const wedges: Mat[] = [];
    for (let k = 0; k < 3; k++) {
      wedges.push(rotateAbout((k * 2 * Math.PI) / 3, w / 2, 0));
    }
    return {
      width: w,
      height: 3 * h,
      placements: stampHexLattice(
        pointyTopCenters(w, h),
        [w / 2, 0],
        wedges,
        rhombus,
      ),
    };
  },
};

/**
 * p31m — p3 with a mirror on the rhombus's long diagonal, so the domain halves
 * to the 30-30-120 triangle above y = h/2. The mirror misses the 3-fold centre
 * at the rhombus corner, which is what distinguishes p31m from p3m1.
 */
const rhombusKaleido: TilingMode = {
  id: "rhombus-kaleido",
  label: "Rhombus kaleidoscope (p31m)",
  aspect: HEX_ASPECT,
  aspectLabel: "√3:1",
  tile(w, h) {
    const half: [number, number][] = [
      [0, h / 2],
      [w / 2, 0],
      [w, h / 2],
    ];
    const fold = flipY(h / 2);
    const wedges: Mat[] = [];
    for (let k = 0; k < 3; k++) {
      const spin = rotateAbout((k * 2 * Math.PI) / 3, w / 2, 0);
      wedges.push(spin, mul(spin, fold));
    }
    return {
      width: w,
      height: 3 * h,
      placements: stampHexLattice(
        pointyTopCenters(w, h),
        [w / 2, 0],
        wedges,
        half,
      ),
    };
  },
};

/**
 * p6 — six 60° rotations, no mirrors. The domain is the equilateral triangle
 * (0,0)-(w,0)-(w/2,h) inscribed in a 2:√3 region; six of them turned about the
 * apex fill a hexagon of circumradius w.
 */
const hexSpin: TilingMode = {
  id: "hex-spin",
  label: "Hex spin (p6)",
  aspect: TRI_ASPECT,
  aspectLabel: "2:√3",
  tile(w, h) {
    const triangle: [number, number][] = [
      [0, 0],
      [w, 0],
      [w / 2, h],
    ];
    const wedges: Mat[] = [];
    for (let k = 0; k < 6; k++) {
      wedges.push(rotateAbout((k * Math.PI) / 3, w / 2, h));
    }
    return {
      width: 3 * w,
      height: 2 * h,
      placements: stampHexLattice(
        flatTopCenters(w, h),
        [w / 2, h],
        wedges,
        triangle,
      ),
    };
  },
};

/**
 * p3m1 — the equilateral triangle reflected in its own sides (the *333
 * kaleidoscope). Three 120° turns of the triangle plus its mirror across the
 * side through the apex fill the same hexagon p6 uses, but every 3-fold centre
 * now sits on mirror lines.
 */
const triangleKaleido: TilingMode = {
  id: "triangle-kaleido",
  label: "Triangle kaleidoscope (p3m1)",
  aspect: TRI_ASPECT,
  aspectLabel: "2:√3",
  tile(w, h) {
    const triangle: [number, number][] = [
      [0, 0],
      [w, 0],
      [w / 2, h],
    ];
    // Mirror across the triangle side running from the apex down to (0,0).
    const side = reflectAbout(Math.atan2(h, w / 2), w / 2, h);
    const wedges: Mat[] = [];
    for (let k = 0; k < 3; k++) {
      const spin = rotateAbout((k * 2 * Math.PI) / 3, w / 2, h);
      wedges.push(spin, mul(spin, side));
    }
    return {
      width: 3 * w,
      height: 2 * h,
      placements: stampHexLattice(
        flatTopCenters(w, h),
        [w / 2, h],
        wedges,
        triangle,
      ),
    };
  },
};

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
  aspectLabel: "√3:1",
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

/**
 * Every mode is one of the 17 wallpaper groups, ordered plainest first. Two of
 * the 17 need no mode of their own: they are these modes on a staggered
 * lattice, so `LAYOUTS` already produces them — cm is `single-mirror` +
 * half-brick, cmm is `mirror` + half-drop.
 */
export const MODES: TilingMode[] = [
  straight,
  singleMirror,
  mirror,
  glide,
  spin,
  mirrorSpin,
  doubleGlide,
  pinwheel,
  squareKaleido,
  pinwheelKaleido,
  tripleSpin,
  rhombusKaleido,
  hexSpin,
  triangleKaleido,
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
