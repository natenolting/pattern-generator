/**
 * 2D affine transform in canvas convention: [a, b, c, d, e, f]
 * x' = a*x + c*y + e
 * y' = b*x + d*y + f
 */
export type Mat = [number, number, number, number, number, number];

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** Compose transforms: apply `n` first, then `m`. */
export function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function compose(...mats: Mat[]): Mat {
  return mats.reduce(mul);
}

export const translate = (tx: number, ty: number): Mat => [1, 0, 0, 1, tx, ty];

export function rotate(rad: number): Mat {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, s, -s, c, 0, 0];
}

/** Reflection across the vertical line x = axis. */
export const flipX = (axis = 0): Mat => [-1, 0, 0, 1, 2 * axis, 0];

/** Reflection across the horizontal line y = axis. */
export const flipY = (axis = 0): Mat => [1, 0, 0, -1, 0, 2 * axis];

/** Reflection across the line y = x (swaps axes). */
export const swapXY: Mat = [0, 1, 1, 0, 0, 0];

/** Rotation by `rad` around point (cx, cy). */
export function rotateAbout(rad: number, cx: number, cy: number): Mat {
  return compose(translate(cx, cy), rotate(rad), translate(-cx, -cy));
}

/**
 * Reflection across the line through (cx, cy) at angle `rad`. Turn the line
 * onto the x axis, flip, and turn back.
 */
export function reflectAbout(rad: number, cx: number, cy: number): Mat {
  return compose(
    translate(cx, cy),
    rotate(rad),
    flipY(0),
    rotate(-rad),
    translate(-cx, -cy),
  );
}
