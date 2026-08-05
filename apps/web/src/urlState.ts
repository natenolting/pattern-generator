import { LAYOUTS, MODES, type LayoutId, type Region } from "@pattern-generator/core";

export interface PatternSettings {
  mode: string;
  layout: LayoutId;
  /** Degrees, for a readable URL. */
  rotation: number;
  region: Region | null;
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Read settings from the current query string, ignoring anything invalid. */
export function readSettings(search: string, fallback: PatternSettings): PatternSettings {
  const params = new URLSearchParams(search);
  const mode = params.get("mode");
  const layout = params.get("layout");
  const rotation = Number(params.get("rot"));
  const parts = params.get("region")?.split(",").map(Number);
  const region =
    parts?.length === 4 && parts.every((n) => Number.isFinite(n))
      ? { x: parts[0], y: parts[1], w: parts[2], h: parts[3] }
      : null;

  return {
    mode: MODES.some((m) => m.id === mode) ? mode! : fallback.mode,
    layout: LAYOUTS.some((l) => l.id === layout) ? (layout as LayoutId) : fallback.layout,
    rotation: Number.isFinite(rotation) ? rotation : fallback.rotation,
    region: region ?? fallback.region,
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
  history.replaceState(null, "", `?${params}`);
}
