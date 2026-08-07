import { useRef } from "react";
import type { Region } from "@pattern-generator/core";

type Corner = "nw" | "ne" | "sw" | "se";

interface Props {
  region: Region;
  /** Display pixels per natural source pixel. */
  scale: number;
  imageWidth: number;
  imageHeight: number;
  /** Required region aspect (w/h) or null for free. */
  aspect: number | null;
  onChange(region: Region): void;
  /** "morph" styles the box as the far end of a metamorphosis. */
  variant?: "morph";
  /** Corner badge, e.g. "A" / "B" when two boxes are on screen. */
  label?: string;
  /** Draws above its sibling and takes the corners in any overlap. */
  active?: boolean;
  /** Fired when this box is touched, so the caller can make it the active one. */
  onActivate?(): void;
}

const MIN_SIZE = 16;

/** Arrow-key step in natural pixels; shift takes the coarse one. */
const STEP = 1;
const STEP_COARSE = 10;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function SelectionBox({
  region,
  scale,
  imageWidth,
  imageHeight,
  aspect,
  onChange,
  variant,
  label,
  active,
  onActivate,
}: Props) {
  const drag = useRef<{
    mode: "move" | Corner;
    pointerId: number;
    startX: number;
    startY: number;
    start: Region;
  } | null>(null);

  function toNatural(e: React.PointerEvent) {
    return { dx: (e.clientX - drag.current!.startX) / scale, dy: (e.clientY - drag.current!.startY) / scale };
  }

  function begin(mode: "move" | Corner) {
    return (e: React.PointerEvent) => {
      e.stopPropagation();
      onActivate?.();
      (e.target as Element).setPointerCapture(e.pointerId);
      drag.current = { mode, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, start: region };
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const { dx, dy } = toNatural(e);
    const s = d.start;

    if (d.mode === "move") {
      onChange({
        ...s,
        x: clamp(s.x + dx, 0, imageWidth - s.w),
        y: clamp(s.y + dy, 0, imageHeight - s.h),
      });
      return;
    }

    // Resize: the corner opposite the grabbed one stays fixed.
    const anchorX = d.mode.includes("w") ? s.x + s.w : s.x;
    const anchorY = d.mode.includes("n") ? s.y + s.h : s.y;
    const px = clamp((d.mode.includes("w") ? s.x : s.x + s.w) + dx, 0, imageWidth);
    const py = clamp((d.mode.includes("n") ? s.y : s.y + s.h) + dy, 0, imageHeight);

    let w = Math.max(MIN_SIZE, Math.abs(px - anchorX));
    let h = Math.max(MIN_SIZE, Math.abs(py - anchorY));
    if (aspect !== null) {
      // Fit the aspect-locked box inside the space available from the anchor.
      const availW = px >= anchorX ? imageWidth - anchorX : anchorX;
      const availH = py >= anchorY ? imageHeight - anchorY : anchorY;
      w = Math.min(w, availW, availH * aspect);
      h = w / aspect;
    }

    onChange({
      x: px >= anchorX ? anchorX : anchorX - w,
      y: py >= anchorY ? anchorY : anchorY - h,
      w,
      h,
    });
  }

  function onPointerUp(e: React.PointerEvent) {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  }

  /**
   * Keyboard equivalent of the pointer drags: arrows move, alt+arrows resize
   * from the top-left corner, shift takes the coarse step. Aspect-locked modes
   * size on one axis and derive the other, same as a corner drag.
   */
  function onKeyDown(e: React.KeyboardEvent) {
    const dir = ARROWS[e.key];
    if (!dir) return;
    e.preventDefault();

    const [sx, sy] = dir;
    const step = e.shiftKey ? STEP_COARSE : STEP;

    if (!e.altKey) {
      onChange({
        ...region,
        x: clamp(region.x + sx * step, 0, imageWidth - region.w),
        y: clamp(region.y + sy * step, 0, imageHeight - region.h),
      });
      return;
    }

    if (aspect !== null) {
      // Either axis grows the box; the aspect decides the other side.
      let w = clamp(region.w + (sx || sy) * step, MIN_SIZE, imageWidth - region.x);
      let h = w / aspect;
      if (region.y + h > imageHeight) {
        h = imageHeight - region.y;
        w = h * aspect;
      }
      onChange({ ...region, w, h });
      return;
    }

    onChange({
      ...region,
      w: clamp(region.w + sx * step, MIN_SIZE, imageWidth - region.x),
      h: clamp(region.h + sy * step, MIN_SIZE, imageHeight - region.y),
    });
  }

  return (
    <div
      className={`selection${variant ? ` selection-${variant}` : ""}${active ? " is-active" : ""}`}
      role="group"
      aria-label={`Sample region${label ? ` ${label}` : ""}. Arrow keys move, alt plus arrow keys resize, shift for larger steps.`}
      tabIndex={0}
      onFocus={onActivate}
      style={{
        left: region.x * scale,
        top: region.y * scale,
        width: region.w * scale,
        height: region.h * scale,
      }}
      onPointerDown={begin("move")}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
    >
      {/* The label can't re-announce on its own, so the value rides a live region. */}
      <span className="sr-only" role="status">
        {`x ${Math.round(region.x)}, y ${Math.round(region.y)}, ${Math.round(region.w)} by ${Math.round(region.h)} pixels`}
      </span>
      {label && (
        <span className="selection-label" aria-hidden="true">
          {label}
        </span>
      )}
      {(["nw", "ne", "sw", "se"] as const).map((corner) => (
        <div
          key={corner}
          className={`handle ${corner}`}
          onPointerDown={begin(corner)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
      ))}
    </div>
  );
}
