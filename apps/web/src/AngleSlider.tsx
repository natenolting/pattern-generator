import { useEffect, useRef, useState } from "react";

interface Props {
  /** Degrees, 0..360. */
  value: number;
  onChange(degrees: number): void;
  /** Accessible name for the controls, e.g. "Source rotation". */
  name: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Detents the slider sticks to. The typed field ignores them. */
const SNAP_ANGLES = Array.from({ length: 25 }, (_, i) => i * 15);
const SNAP_WINDOW = 3;

/** Pull a dragged angle onto the nearest detent, but only from close range. */
function snapAngle(deg: number): number {
  const nearest = SNAP_ANGLES.reduce((best, angle) =>
    Math.abs(angle - deg) < Math.abs(best - deg) ? angle : best,
  );
  return Math.abs(nearest - deg) <= SNAP_WINDOW ? nearest : deg;
}

/**
 * Angle control: a slider with 15° detents, an exact typed field, and a reset.
 * Shared by the source rotation and the metamorphosis end angle so both snap,
 * accept exact values, and read the same way.
 */
export function AngleSlider({ value, onChange, name }: Props) {
  // Held as text so a half-typed "47." survives the keystroke that produced it.
  const [text, setText] = useState(() => String(value));
  // Which input modality drove the last slider change; decides snapping.
  const keyed = useRef(false);

  // Follow the value when something other than this field moves it: the slider,
  // the reset button, or a value restored from the URL.
  useEffect(() => {
    setText((prev) => (Number(prev) === value ? prev : String(value)));
  }, [value]);

  return (
    <div className="slider-row">
      <div className="rotation-slider">
        <input
          type="range"
          min={0}
          max={360}
          step={1}
          value={value}
          aria-label={`${name} in degrees`}
          onPointerDown={() => (keyed.current = false)}
          onKeyDown={() => (keyed.current = true)}
          onChange={(e) => {
            const deg = Number(e.target.value);
            // Snapping a 1-degree key step would pin the thumb to the detent it
            // starts on, so keys move the raw value.
            onChange(keyed.current ? deg : snapAngle(deg));
          }}
        />
        <div className="detents" aria-hidden="true" />
      </div>
      <label className="rotation-exact">
        <input
          type="number"
          min={0}
          max={360}
          step={0.1}
          value={text}
          aria-label={`Exact ${name.toLowerCase()} in degrees`}
          onChange={(e) => {
            setText(e.target.value);
            const deg = Number(e.target.value);
            if (e.target.value.trim() !== "" && Number.isFinite(deg)) {
              onChange(clamp(deg, 0, 360));
            }
          }}
          // Discard whatever the field was left showing if it never parsed.
          onBlur={() => setText(String(value))}
        />
        <span aria-hidden="true">°</span>
      </label>
      <button className="btn secondary" disabled={value === 0} onClick={() => onChange(0)}>
        Reset
      </button>
    </div>
  );
}
