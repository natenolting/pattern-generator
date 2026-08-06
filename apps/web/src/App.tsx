import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LAYOUTS,
  MODES,
  getLayout,
  getMode,
  normalizeRegion,
  renderSurface,
  renderTile,
  type LayoutId,
  type Region,
} from "@pattern-generator/core";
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

/** Detents the rotation slider sticks to. The typed field ignores them. */
const SNAP_ANGLES = Array.from({ length: 25 }, (_, i) => i * 15);
const SNAP_WINDOW = 3;

/** Pull a dragged angle onto the nearest detent, but only from close range. */
function snapAngle(deg: number): number {
  const nearest = SNAP_ANGLES.reduce((best, angle) =>
    Math.abs(angle - deg) < Math.abs(best - deg) ? angle : best,
  );
  return Math.abs(nearest - deg) <= SNAP_WINDOW ? nearest : deg;
}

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

const INITIAL = readSettings(location.search, {
  mode: "hex-kaleido",
  layout: "grid",
  rotation: 0,
  region: null,
});

export function App() {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [modeId, setModeId] = useState(INITIAL.mode);
  const [layoutId, setLayoutId] = useState<LayoutId>(INITIAL.layout);
  const [rotationDeg, setRotationDeg] = useState(INITIAL.rotation);
  const [region, setRegion] = useState<Region | null>(INITIAL.region);
  const [surfaceSize, setSurfaceSize] = useState({ w: 1920, h: 1080 });
  const [dragOver, setDragOver] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tilingOpen, setTilingOpen] = useState(true);
  const [layoutOpen, setLayoutOpen] = useState(true);
  // Held as text so a half-typed "47." survives the keystroke that produced it.
  const [rotationText, setRotationText] = useState(() => String(INITIAL.rotation));

  // Which input modality drove the last slider change; decides snapping.
  const sliderKeyed = useRef(false);
  // dragleave fires when the pointer crosses into a child, so depth, not a flag.
  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceWrap = useRef<HTMLDivElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  const [sourceWidth, setSourceWidth] = useState(0);

  const mode = getMode(modeId);

  /** Set rotation from a control that owns the value outright: slider, reset. */
  const setRotation = useCallback((deg: number) => {
    setRotationDeg(deg);
    setRotationText(String(deg));
  }, []);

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
  }, [image, mode.aspect]);

  useEffect(() => {
    writeSettings({ mode: modeId, layout: layoutId, rotation: rotationDeg, region });
  }, [modeId, layoutId, rotationDeg, region]);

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
    return renderTile({
      source: image,
      region,
      mode: modeId,
      layout: layoutId,
      rotation: (rotationDeg * Math.PI) / 180,
      createCanvas,
    }) as HTMLCanvasElement;
  }, [image, region, modeId, layoutId, rotationDeg]);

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
      ctx.scale(dpr, dpr);
      const pattern = ctx.createPattern(tile, "repeat");
      if (!pattern) return;
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, clientWidth, clientHeight);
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
  }, [tile]);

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

  /** Edit one field of the region from a numeric input. */
  const editRegion = (field: keyof Region, value: number) => {
    if (!image || !region || !Number.isFinite(value)) return;
    setRegion(fitRegion({ ...region, [field]: value }, image.width, image.height, mode.aspect));
  };

  const regionFields: [keyof Region, string][] = [
    ["x", "X"],
    ["y", "Y"],
    ["w", "W"],
    ["h", "H"],
  ];

  return (
    <div
      className={`app${dragOver ? " drag-over" : ""}`}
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
          <h2>Source</h2>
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
                  />
                )}
              </div>
              <p className="source-hint">
                Drag to move · corners resize · drop or paste a new image anytime
              </p>
              {region && (
                <div className="field-grid">
                  {regionFields.map(([field, label]) => (
                    <label key={field}>
                      {label}
                      <input
                        type="number"
                        value={Math.round(region[field])}
                        disabled={field === "h" && mode.aspect !== null}
                        onChange={(e) => editRegion(field, Number(e.target.value))}
                      />
                    </label>
                  ))}
                </div>
              )}
              {mode.aspect !== null && (
                <p className="source-hint">
                  {modeName(mode.label)} needs a fixed {mode.aspectLabel} region, so height follows
                  width. The straight, mirror, glide and spin modes take any shape.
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
        </section>

        <section>
          <h2 className="disclosure-head">
            <button
              type="button"
              className="disclosure"
              aria-expanded={tilingOpen}
              aria-controls="tiling-list"
              onClick={() => setTilingOpen((open) => !open)}
            >
              <span>Tiling</span>
              {/* Collapsed, the header is the only place the choice still shows. */}
              {!tilingOpen && <span className="disclosure-meta">{modeName(mode.label)}</span>}
              <span className="disclosure-mark" aria-hidden="true">
                {tilingOpen ? "[-]" : "[+]"}
              </span>
            </button>
          </h2>
          <div
            id="tiling-list"
            className="mode-list"
            role="listbox"
            aria-label="Tiling mode"
            hidden={!tilingOpen}
          >
            {MODES.map((m) => (
              <button
                key={m.id}
                role="option"
                aria-selected={m.id === modeId}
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
          <h2 className="disclosure-head">
            <button
              type="button"
              className="disclosure"
              aria-expanded={layoutOpen}
              aria-controls="layout-list"
              onClick={() => setLayoutOpen((open) => !open)}
            >
              <span>Layout</span>
              {!layoutOpen && <span className="disclosure-meta">{getLayout(layoutId).label}</span>}
              <span className="disclosure-mark" aria-hidden="true">
                {layoutOpen ? "[-]" : "[+]"}
              </span>
            </button>
          </h2>
          <div
            id="layout-list"
            className="mode-list"
            role="listbox"
            aria-label="Tile layout"
            hidden={!layoutOpen}
          >
            {LAYOUTS.map((l) => (
              <button
                key={l.id}
                role="option"
                aria-selected={l.id === layoutId}
                className={`mode-btn${l.id === layoutId ? " active" : ""}`}
                onClick={() => setLayoutId(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2>Rotation</h2>
          <div className="slider-row">
            <div className="rotation-slider">
              <input
                type="range"
                min={0}
                max={360}
                step={1}
                value={rotationDeg}
                aria-label="Source rotation in degrees"
                onPointerDown={() => (sliderKeyed.current = false)}
                onKeyDown={() => (sliderKeyed.current = true)}
                onChange={(e) => {
                  const deg = Number(e.target.value);
                  // Snapping a 1-degree key step would pin the thumb to the
                  // detent it starts on, so keys move the raw value.
                  setRotation(sliderKeyed.current ? deg : snapAngle(deg));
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
                value={rotationText}
                aria-label="Exact rotation in degrees"
                onChange={(e) => {
                  setRotationText(e.target.value);
                  const deg = Number(e.target.value);
                  if (e.target.value.trim() !== "" && Number.isFinite(deg)) {
                    setRotationDeg(clamp(deg, 0, 360));
                  }
                }}
                // Discard whatever the field was left showing if it never parsed.
                onBlur={() => setRotationText(String(rotationDeg))}
              />
              <span aria-hidden="true">°</span>
            </label>
            <button className="btn secondary" disabled={rotationDeg === 0} onClick={() => setRotation(0)}>
              Reset
            </button>
          </div>
        </section>

        <section className="export">
          <h2>Export</h2>
          {tile && (
            <p className="tile-meta">
              Tile: {tile.width} × {tile.height} px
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
        </section>

        <section>
          <h2>Share</h2>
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
          <p className="source-hint">Settings only — the recipient picks their own image.</p>
        </section>
      </aside>

      <main className="preview" aria-label="Pattern preview">
        {tile ? (
          <canvas key={`${modeId}-${image?.src}`} ref={previewCanvas} />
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
