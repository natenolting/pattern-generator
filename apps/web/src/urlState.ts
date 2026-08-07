import { LAYOUTS, MODES, type LayoutId, type Region } from "@pattern-generator/core";

/** The far end of a metamorphosis, when one is switched on. */
export interface MorphSettings {
  region: Region;
  /** Degrees. */
  rotation: number;
  steps: number;
  axis: "x" | "y";
}

export interface PatternSettings {
  mode: string;
  layout: LayoutId;
  /** Degrees, for a readable URL. */
  rotation: number;
  region: Region | null;
  morph: MorphSettings | null;
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * A number from a query param, or null when it is absent or unparsable.
 * `Number(null)` is 0, which is finite and so passes for a real value —
 * a missing param would otherwise read as an explicit zero.
 */
function readNumber(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function readRegion(value: string | null): Region | null {
  const parts = value?.split(",").map(Number);
  return parts?.length === 4 && parts.every((n) => Number.isFinite(n))
    ? { x: parts[0], y: parts[1], w: parts[2], h: parts[3] }
    : null;
}

/** Read settings from the current query string, ignoring anything invalid. */
export function readSettings(search: string, fallback: PatternSettings): PatternSettings {
  const params = new URLSearchParams(search);
  const mode = params.get("mode");
  const layout = params.get("layout");
  const rotation = readNumber(params.get("rot"));
  const region = readRegion(params.get("region"));

  // A morph needs its far region; the rest of its fields fall back to defaults.
  const morphRegion = readRegion(params.get("morph"));
  const morphRotation = readNumber(params.get("morphrot"));
  const morphSteps = readNumber(params.get("morphsteps"));
  const morphAxis = params.get("morphaxis");

  return {
    mode: MODES.some((m) => m.id === mode) ? mode! : fallback.mode,
    layout: LAYOUTS.some((l) => l.id === layout) ? (layout as LayoutId) : fallback.layout,
    rotation: rotation ?? fallback.rotation,
    region: region ?? fallback.region,
    morph: morphRegion
      ? {
          region: morphRegion,
          rotation: morphRotation ?? 0,
          steps: morphSteps === null ? 6 : Math.min(16, Math.max(2, morphSteps)),
          axis: morphAxis === "y" ? "y" : "x",
        }
      : fallback.morph,
  };
}

/**
 * Mirror settings into the address bar so a pattern can be shared or
 * bookmarked. The source image is never encoded (far too large for a URL), so
 * a shared link restores the settings and waits for an image.
 */
export function writeSettings(settings: PatternSettings): void {
  const params = new URLSearchParams();
  params.set("mode", settings.mode);
  if (settings.layout !== "grid") params.set("layout", settings.layout);
  if (settings.rotation) params.set("rot", String(round(settings.rotation)));
  if (settings.region) {
    const { x, y, w, h } = settings.region;
    params.set("region", [x, y, w, h].map(round).join(","));
  }
  if (settings.morph) {
    const { x, y, w, h } = settings.morph.region;
    params.set("morph", [x, y, w, h].map(round).join(","));
    if (settings.morph.rotation) params.set("morphrot", String(round(settings.morph.rotation)));
    if (settings.morph.steps !== 6) params.set("morphsteps", String(settings.morph.steps));
    if (settings.morph.axis !== "x") params.set("morphaxis", settings.morph.axis);
  }
  history.replaceState(null, "", `?${params}`);
}
