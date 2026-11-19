import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LAYOUTS,
  MODES,
  getLayout,
  getMode,
  normalizeRegion,
  renderMorphTile,
  renderSurface,
  renderTile,
  type LayoutId,
  type Region,
} from "@pattern-generator/core";
import { AngleSlider } from "./AngleSlider";
import { SelectionBox } from "./SelectionBox";
import { readSettings, writeSettings } from "./urlState";

/** Split "Hex kaleidoscope (p6m)" into its name and its wallpaper group. */
const modeName = (label: string) => label.replace(/ \(.+\)$/, "");
const modeGroup = (label: string) => label.match(/\(([^)]+)\)$/)?.[1] ?? "";

const createCanvas = (w: number, h: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
};

/**
 * Ceiling on a generated tile, in pixels.
 *
 * The engine's own maximum (`CANVAS_AREA_LIMIT`, 268 Mpx) is not the useful
 * bound: a surface that big is fine to allocate but the preview's `repeat`
 * pattern re-samples the whole tile every repaint, so anything much past a
 * few screenfuls turns a drag into a slideshow. This is a budget for the
 * work, not for the allocation — a big region gets the same pattern at a
 * smaller scale rather than a frozen page.
 */
const PREVIEW_MAX_PIXELS = 12_000_000;
const OUTPUT_LIMITS = { maxPixels: PREVIEW_MAX_PIXELS };

function defaultRegion(imageWidth: number, imageHeight: number, aspect: number | null): Region {
  let w = imageWidth / 3;
  let h = aspect ? w / aspect : imageHeight / 3;
  if (h > imageHeight) {
    h = imageHeight;
    w = aspect ? h * aspect : w;
  }
  return { x: (imageWidth - w) / 2, y: (imageHeight - h) / 2, w, h };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Keep a region inside the image and on the mode's aspect, if it has one. */
function fitRegion(
  region: Region,
  imageWidth: number,
  imageHeight: number,
  aspect: number | null,
): Region {
  let { w, h } = normalizeRegion(region, aspect);
  w = clamp(w, 8, imageWidth);
  h = aspect ? w / aspect : clamp(h, 8, imageHeight);
  if (h > imageHeight) {
    h = imageHeight;
    w = aspect ? h * aspect : w;
  }
  return {
    x: clamp(region.x, 0, imageWidth - w),
    y: clamp(region.y, 0, imageHeight - h),
    w,
    h,
  };
}

/**
 * Find a spot for a `w` × `h` box that does not sit on top of `taken`. Tries
 * right, left, below and above in turn, so the two selections start out with
 * their own corners reachable; falls back to a nudge when the image is too
 * small to hold both apart.
 */
function placeClearOf(
  taken: Region,
  w: number,
  h: number,
  imageWidth: number,
  imageHeight: number,
): Region {
  const GAP = 8;
  const y = clamp(taken.y + (taken.h - h) / 2, 0, Math.max(0, imageHeight - h));
  const x = clamp(taken.x + (taken.w - w) / 2, 0, Math.max(0, imageWidth - w));
  const candidates: Region[] = [
    { x: taken.x + taken.w + GAP, y, w, h },
    { x: taken.x - GAP - w, y, w, h },
    { x, y: taken.y + taken.h + GAP, w, h },
    { x, y: taken.y - GAP - h, w, h },
  ];
  const fits = candidates.find(
    (c) => c.x >= 0 && c.y >= 0 && c.x + w <= imageWidth && c.y + h <= imageHeight,
  );
  return fits ?? { x: taken.x + taken.w * 0.5, y: taken.y + taken.h * 0.4, w, h };
}

function download(canvas: HTMLCanvasElement, filename: string) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, "image/png");
}

/** "A, B and C" — the Oxford-comma-free list this app's prose uses. */
function sentenceList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Which modes take a region of any shape, named from the mode table rather
 * than written out by hand — the sentence used to list four modes and had
 * already fallen behind the seven of the fifteen that qualify.
 */
const FREE_ASPECT_SENTENCE = (() => {
  const free = MODES.filter((m) => m.aspect === null).map((m) => modeName(m.label).toLowerCase());
  if (free.length === 0) return "Every mode fixes its region shape.";
  return `The ${sentenceList(free)} modes take any shape.`;
})();

const REGION_FIELDS: [keyof Region, string][] = [
  ["x", "X"],
  ["y", "Y"],
  ["w", "W"],
  ["h", "H"],
];

/*
 * These two live at module scope on purpose. Declared inside App they would be
 * a new component type on every render, so React would unmount and rebuild
 * their DOM each time — which dropped focus out of a field after one keystroke.
 */

/**
 * Every section header, so a heading always means the same thing: click to
 * collapse, and read the value off the header once it is closed.
 */
function SectionHead({
  title,
  controls,
  open,
  onToggle,
  meta,
}: {
  title: string;
  controls: string;
  open: boolean;
  onToggle(): void;
  meta?: string;
}) {
  return (
    <h2 className="disclosure-head">
      <button
        type="button"
        className="disclosure"
        aria-expanded={open}
        aria-controls={controls}
        onClick={onToggle}
      >
        <span>{title}</span>
        {/* Collapsed, the header is the only place the value still shows. */}
        {!open && meta && <span className="disclosure-meta">{meta}</span>}
        <span className="disclosure-mark" aria-hidden="true">
          {open ? "[-]" : "[+]"}
        </span>
      </button>
    </h2>
  );
}

/**
 * The four numeric fields for one selection. B is the harder box to hit with a
 * pointer, so it gets the same typed path A has rather than drag-only.
 */
function RegionFields({
  value,
  onEdit,
  idPrefix,
  imageWidth,
  imageHeight,
  aspect,
}: {
  value: Region;
  onEdit(next: Region): void;
  idPrefix: string;
  imageWidth: number;
  imageHeight: number;
  aspect: number | null;
}) {
  return (
    <div className="field-grid">
      {REGION_FIELDS.map(([field, label]) => (
        <label key={field} htmlFor={`${idPrefix}-${field}`}>
          {label}
          <input
            id={`${idPrefix}-${field}`}
            type="number"
            value={Math.round(value[field])}
            disabled={field === "h" && aspect !== null}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (!Number.isFinite(n)) return;
              onEdit(fitRegion({ ...value, [field]: n }, imageWidth, imageHeight, aspect));
            }}
          />
        </label>
      ))}
    </div>
  );
}

const INITIAL = readSettings(location.search, {
  mode: "hex-kaleido",
  layout: "grid",
  rotation: 0,
  region: null,
  morph: null,
});

export function App() {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [modeId, setModeId] = useState(INITIAL.mode);
  const [layoutId, setLayoutId] = useState<LayoutId>(INITIAL.layout);
  const [rotationDeg, setRotationDeg] = useState(INITIAL.rotation);
  const [region, setRegion] = useState<Region | null>(INITIAL.region);
  const [morphOn, setMorphOn] = useState(INITIAL.morph !== null);
  const [morphRegion, setMorphRegion] = useState<Region | null>(INITIAL.morph?.region ?? null);
  const [morphRotationDeg, setMorphRotationDeg] = useState(INITIAL.morph?.rotation ?? 0);
  const [morphSteps, setMorphSteps] = useState(INITIAL.morph?.steps ?? 6);
  const [morphAxis, setMorphAxis] = useState<"x" | "y">(INITIAL.morph?.axis ?? "x");
  const [morphOpen, setMorphOpen] = useState(false);
  // Which selection owns the corners where the two boxes overlap.
  const [activeBox, setActiveBox] = useState<"a" | "b">("a");
  const [fitPreview, setFitPreview] = useState(INITIAL.morph !== null);
  const [surfaceSize, setSurfaceSize] = useState({ w: 1920, h: 1080 });
  const [dragOver, setDragOver] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tilingOpen, setTilingOpen] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(true);
  const [rotationOpen, setRotationOpen] = useState(true);
  const [exportOpen, setExportOpen] = useState(true);
  const [shareOpen, setShareOpen] = useState(true);
  // dragleave fires when the pointer crosses into a child, so depth, not a flag.
  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceWrap = useRef<HTMLDivElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  const [sourceWidth, setSourceWidth] = useState(0);

  const mode = getMode(modeId);

  const loadFile = useCallback((file: File | Blob) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    setLoading(true);
    setLoadError(null);
    img.onload = () => {
      setLoading(false);
      // The URL stays alive for the sidebar <img>; release the previous one.
      setImage((prev) => {
        if (prev?.src.startsWith("blob:")) URL.revokeObjectURL(prev.src);
        return img;
      });
    };
    // Decoding fails silently otherwise: no image, no message, nothing to retry.
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setLoading(false);
      setLoadError("That file couldn't be read as an image. Try a PNG, JPEG, or WebP.");
    };
    img.src = url;
  }, []);

  // Keep the selection inside the image and on the current mode's aspect,
  // whether it arrived from a URL, a new image, or a mode change.
  useEffect(() => {
    if (!image) return;
    setRegion((prev) => {
      const base = prev ?? defaultRegion(image.width, image.height, mode.aspect);
      return fitRegion(base, image.width, image.height, mode.aspect);
    });
    setMorphRegion((prev) =>
      prev ? fitRegion(prev, image.width, image.height, mode.aspect) : prev,
    );
  }, [image, mode.aspect]);

  /**
   * The morph's far end starts as a smaller box placed clear of the near one,
   * so turning metamorphosis on shows a morph rather than a flat repeat — and
   * so neither box's corners start out buried under the other's.
   */
  useEffect(() => {
    if (!morphOn || !image || !region || morphRegion) return;
    const w = region.w * 0.6;
    const h = mode.aspect ? w / mode.aspect : region.h * 0.6;
    setMorphRegion(
      fitRegion(placeClearOf(region, w, h, image.width, image.height), image.width, image.height, mode.aspect),
    );
  }, [morphOn, image, region, morphRegion, mode.aspect]);

  // A morph tile is `steps` cells wide, so at 1:1 the pane would show a slice
  // of one cycle. Switching the morph on switches the preview to fit; the user
  // can go back to 1:1 from the toolbar.
  useEffect(() => {
    if (morphOn) setFitPreview(true);
  }, [morphOn]);

  useEffect(() => {
    writeSettings({
      mode: modeId,
      layout: layoutId,
      rotation: rotationDeg,
      region,
      morph:
        morphOn && morphRegion
          ? {
              region: morphRegion,
              rotation: morphRotationDeg,
              steps: morphSteps,
              axis: morphAxis,
            }
          : null,
    });
  }, [
    modeId,
    layoutId,
    rotationDeg,
    region,
    morphOn,
    morphRegion,
    morphRotationDeg,
    morphSteps,
    morphAxis,
  ]);

  // Track the on-screen width of the source image for overlay scaling.
  useEffect(() => {
    const el = sourceWrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSourceWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [image]);

  const tile = useMemo(() => {
    if (!image || !region || region.w < 4) return null;
    const rotation = (rotationDeg * Math.PI) / 180;
    if (morphOn && morphRegion && morphRegion.w >= 4) {
      return renderMorphTile({
        source: image,
        from: { region, rotation },
        to: { region: morphRegion, rotation: (morphRotationDeg * Math.PI) / 180 },
        mode: modeId,
        layout: layoutId,
        steps: morphSteps,
        axis: morphAxis,
        createCanvas,
        limits: OUTPUT_LIMITS,
      }) as HTMLCanvasElement;
    }
    return renderTile({
      source: image,
      region,
      mode: modeId,
      layout: layoutId,
      rotation,
      createCanvas,
      limits: OUTPUT_LIMITS,
    }) as HTMLCanvasElement;
  }, [
    image,
    region,
    modeId,
    layoutId,
    rotationDeg,
    morphOn,
    morphRegion,
    morphRotationDeg,
    morphSteps,
    morphAxis,
  ]);

  // Paint the repeating preview whenever the tile or pane size changes.
  useEffect(() => {
    const canvas = previewCanvas.current;
    if (!canvas || !tile) return;

    const paint = () => {
      const { clientWidth, clientHeight } = canvas;
      // Back the canvas at device resolution; a CSS-pixel buffer gets upscaled
      // to the display and the preview — the thing being judged — reads soft.
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(clientWidth * dpr);
      canvas.height = Math.round(clientHeight * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      // Fit shrinks the tile until a whole repeat is on screen; a morph tile is
      // as many cells wide as the cycle has steps, so at 1:1 the pane shows a
      // fraction of one cycle and the dissolve is invisible. Never magnifies —
      // a tile smaller than the pane already repeats into view.
      const zoom =
        fitPreview && tile.width > 0 && tile.height > 0
          ? Math.min(1, clientWidth / tile.width, clientHeight / tile.height)
          : 1;
      ctx.scale(dpr * zoom, dpr * zoom);
      const pattern = ctx.createPattern(tile, "repeat");
      if (!pattern) return;
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, clientWidth / zoom, clientHeight / zoom);
    };

    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    // Repaint when the window moves to a display with a different pixel ratio.
    const dprQuery = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprQuery.addEventListener("change", paint);
    return () => {
      ro.disconnect();
      dprQuery.removeEventListener("change", paint);
    };
  }, [tile, fitPreview]);

  // Paste-to-load.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) =>
        i.type.startsWith("image/"),
      );
      const file = item?.getAsFile();
      if (file) loadFile(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadFile]);

  const scale = image && sourceWidth ? sourceWidth / image.width : 1;

  return (
    <div
      className={`app${dragOver ? " drag-over" : ""}${morphOn ? " morph-on" : ""}`}
      onDragEnter={() => {
        dragDepth.current += 1;
        setDragOver(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragOver(false);
        const file = e.dataTransfer.files[0];
        if (!file) return;
        if (file.type.startsWith("image/")) loadFile(file);
        else setLoadError(`“${file.name}” isn't an image. Try a PNG, JPEG, or WebP.`);
      }}
    >
      <aside className="sidebar">
        <h1 className="wordmark">
          <span>Pattern·Gen</span>
        </h1>

        <section>
          <SectionHead
            title="Source"
            controls="source-panel"
            open={sourceOpen}
            onToggle={() => setSourceOpen((open) => !open)}
            meta={image ? `${image.width} × ${image.height}` : "Empty"}
          />
          <div id="source-panel" hidden={!sourceOpen}>
            {image ? (
            <>
              <div ref={sourceWrap} className="source-wrap">
                <img src={image.src} alt="Source" />
                {region && (
                  <SelectionBox
                    region={region}
                    scale={scale}
                    imageWidth={image.width}
                    imageHeight={image.height}
                    aspect={mode.aspect}
                    onChange={setRegion}
                    label={morphOn ? "A" : undefined}
                    active={!morphOn || activeBox === "a"}
                    onActivate={() => setActiveBox("a")}
                  />
                )}
                {morphOn && morphRegion && (
                  <SelectionBox
                    region={morphRegion}
                    scale={scale}
                    imageWidth={image.width}
                    imageHeight={image.height}
                    aspect={mode.aspect}
                    onChange={setMorphRegion}
                    variant="morph"
                    label="B"
                    active={activeBox === "b"}
                    onActivate={() => setActiveBox("b")}
                  />
                )}
              </div>
              <p className="source-hint">
                Drag to move · corners resize · drop or paste a new image anytime
              </p>
              {region && (
                <>
                  {morphOn && <h3 className="field-head">Region A</h3>}
                  <RegionFields
                    value={region}
                    onEdit={setRegion}
                    idPrefix="a"
                    imageWidth={image.width}
                    imageHeight={image.height}
                    aspect={mode.aspect}
                  />
                </>
              )}
              {morphOn && morphRegion && (
                <>
                  <h3 className="field-head">Region B</h3>
                  <RegionFields
                    value={morphRegion}
                    onEdit={setMorphRegion}
                    idPrefix="b"
                    imageWidth={image.width}
                    imageHeight={image.height}
                    aspect={mode.aspect}
                  />
                </>
              )}
              {mode.aspect !== null && (
                <p className="source-note">
                  {modeName(mode.label)} needs a fixed {mode.aspectLabel} region, so height follows
                  width. {FREE_ASPECT_SENTENCE}
                </p>
              )}
            </>
          ) : (
            // A real button, so Enter and Space both activate it for free.
            <button
              type="button"
              className={`dropzone${dragOver ? " drag-over" : ""}`}
              onClick={() => fileInput.current?.click()}
            >
              {loading ? "Loading image…" : "Drop, paste, or click to load an image"}
            </button>
          )}
          {loadError && (
            <p className="source-error" role="alert">
              {loadError}
            </p>
          )}
          {loading && image && (
            <p className="source-hint" role="status">
              Loading image…
            </p>
          )}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) loadFile(file);
                e.target.value = "";
              }}
            />
          </div>
        </section>

        <section>
          <SectionHead
            title="Tiling"
            controls="tiling-list"
            open={tilingOpen}
            onToggle={() => setTilingOpen((open) => !open)}
            meta={modeName(mode.label)}
          />
          {/* A radiogroup, not a listbox: these are tabbable buttons with no
              arrow-key navigation or active-descendant tracking, which is what
              a listbox promises. Same shape as the morph direction control. */}
          <div
            id="tiling-list"
            className="mode-list"
            role="radiogroup"
            aria-label="Tiling mode"
            hidden={!tilingOpen}
          >
            {MODES.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={m.id === modeId}
                className={`mode-btn${m.id === modeId ? " active" : ""}`}
                onClick={() => setModeId(m.id)}
              >
                {modeName(m.label)}
                <span className="group">{modeGroup(m.label)}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <SectionHead
            title="Layout"
            controls="layout-list"
            open={layoutOpen}
            onToggle={() => setLayoutOpen((open) => !open)}
            meta={getLayout(layoutId).label}
          />
          <div
            id="layout-list"
            className="mode-list"
            role="radiogroup"
            aria-label="Tile layout"
            hidden={!layoutOpen}
          >
            {LAYOUTS.map((l) => (
              <button
                key={l.id}
                role="radio"
                aria-checked={l.id === layoutId}
                className={`mode-btn${l.id === layoutId ? " active" : ""}`}
                onClick={() => setLayoutId(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <SectionHead
            title="Metamorphosis"
            controls="morph-panel"
            open={morphOpen}
            onToggle={() => setMorphOpen((open) => !open)}
            meta={morphOn ? `${morphSteps} cells` : "Off"}
          />
          <div id="morph-panel" hidden={!morphOpen}>
            <div className="mode-list">
              <button
                role="switch"
                aria-checked={morphOn}
                className={`mode-btn${morphOn ? " active" : ""}`}
                onClick={() => setMorphOn((on) => !on)}
              >
                {morphOn ? "On" : "Off"}
                <span className="group">A → B → A</span>
              </button>
            </div>
            {morphOn && (
              // Ruled and indented: these are settings of the switch above, not
              // siblings of it, and nothing else in the panel said so.
              <div className="subpanel">
                <p className="source-note">
                  The pattern dissolves from selection A into B and back, so the whole cycle still
                  repeats. Drag box B on the source.
                </p>
                <div className="field-row">
                  <label>
                    Cells
                    <input
                      type="number"
                      min={2}
                      max={16}
                      step={2}
                      value={morphSteps}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        // Odd counts cannot turn around on a cell boundary; the
                        // renderer rounds them, so the field should agree.
                        if (Number.isFinite(n)) {
                          setMorphSteps(Math.min(16, Math.max(2, 2 * Math.round(n / 2))));
                        }
                      }}
                    />
                  </label>
                </div>
                <h3 className="field-head">B angle</h3>
                <AngleSlider
                  value={morphRotationDeg}
                  onChange={setMorphRotationDeg}
                  name="Rotation at the far end of the morph"
                />
                <h3 className="field-head">Direction</h3>
                {/* Two exclusive choices, so a radiogroup — `option` outside a
                    listbox is a role screen readers cannot place. */}
                <div className="mode-list" role="radiogroup" aria-label="Morph direction">
                  {(["x", "y"] as const).map((axis) => (
                    <button
                      key={axis}
                      role="radio"
                      aria-checked={axis === morphAxis}
                      className={`mode-btn${axis === morphAxis ? " active" : ""}`}
                      onClick={() => setMorphAxis(axis)}
                    >
                      {axis === "x" ? "Across" : "Down"}
                      <span className="group">{axis}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        <section>
          <SectionHead
            title="Rotation"
            controls="rotation-panel"
            open={rotationOpen}
            onToggle={() => setRotationOpen((open) => !open)}
            meta={`${Math.round(rotationDeg)}°`}
          />
          <div id="rotation-panel" hidden={!rotationOpen}>
            <AngleSlider value={rotationDeg} onChange={setRotationDeg} name="Source rotation" />
          </div>
        </section>

        <section>
          <SectionHead
            title="Export"
            controls="export-panel"
            open={exportOpen}
            onToggle={() => setExportOpen((open) => !open)}
            meta={tile ? `${tile.width} × ${tile.height}` : undefined}
          />
          <div id="export-panel" className="export" hidden={!exportOpen}>
          {tile && (
            <p className="tile-meta">
              Tile: {tile.width} × {tile.height} px
            </p>
          )}
          {tile && tile.width * tile.height >= PREVIEW_MAX_PIXELS && (
            // Silent shrinking is worse than a slow page: the export is a real
            // file at the stated size, so say that the size was capped.
            <p className="source-note" role="status">
              Held to {(PREVIEW_MAX_PIXELS / 1e6).toFixed(0)} Mpx, so this region renders at a
              reduced scale. Shrink the selection for full detail.
            </p>
          )}
          <div className="row">
            <button className="btn" disabled={!tile} onClick={() => tile && download(tile, `tile-${modeId}.png`)}>
              Tile PNG
            </button>
          </div>
          <p className="tile-meta">Surface size</p>
          <div className="row">
            <label>
              W{" "}
              <input
                type="number"
                min={16}
                value={surfaceSize.w}
                onChange={(e) => setSurfaceSize((s) => ({ ...s, w: Number(e.target.value) }))}
              />
            </label>
            <label>
              H{" "}
              <input
                type="number"
                min={16}
                value={surfaceSize.h}
                onChange={(e) => setSurfaceSize((s) => ({ ...s, h: Number(e.target.value) }))}
              />
            </label>
            <button
              className="btn secondary"
              disabled={!tile}
              onClick={() => {
                if (!tile) return;
                const surface = renderSurface(
                  tile,
                  surfaceSize.w,
                  surfaceSize.h,
                  createCanvas,
                ) as HTMLCanvasElement;
                download(surface, `surface-${modeId}-${surfaceSize.w}x${surfaceSize.h}.png`);
              }}
            >
              Surface PNG
            </button>
          </div>
          </div>
        </section>

        <section>
          <SectionHead
            title="Share"
            controls="share-panel"
            open={shareOpen}
            onToggle={() => setShareOpen((open) => !open)}
          />
          <div id="share-panel" hidden={!shareOpen}>
            <button
              className="btn secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(location.href);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            <p className="source-note">Settings only — the recipient picks their own image.</p>
          </div>
        </section>
      </aside>

      <main className="preview" aria-label="Pattern preview">
        {tile ? (
          <>
            <canvas key={`${modeId}-${image?.src}`} ref={previewCanvas} />
            <div className="preview-tools" role="group" aria-label="Preview scale">
              <button
                className={`btn secondary${fitPreview ? " active" : ""}`}
                aria-pressed={fitPreview}
                onClick={() => setFitPreview(true)}
              >
                Fit
              </button>
              <button
                className={`btn secondary${fitPreview ? "" : " active"}`}
                aria-pressed={!fitPreview}
                onClick={() => setFitPreview(false)}
              >
                1:1
              </button>
            </div>
          </>
        ) : (
          <div className="empty">Load an image to begin</div>
        )}
      </main>

      {/* Once an image is loaded the drop zone is gone, so the whole-window
          drop target needs feedback of its own. */}
      {dragOver && image && (
        <div className="drop-badge" aria-hidden="true">
          Drop to replace
        </div>
      )}
    </div>
  );
}
