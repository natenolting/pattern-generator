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
}

const MIN_SIZE = 16;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export function SelectionBox({ region, scale, imageWidth, imageHeight, aspect, onChange }: Props) {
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

  return (
    <div
      className="selection"
      role="slider"
      aria-label="Sample region"
      tabIndex={0}
      style={{
        left: region.x * scale,
        top: region.y * scale,
        width: region.w * scale,
        height: region.h * scale,
      }}
      onPointerDown={begin("move")}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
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
