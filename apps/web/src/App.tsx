import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MODES,
  getMode,
  normalizeRegion,
  renderSurface,
  renderTile,
  type Region,
} from "@pattern-generator/core";
import { SelectionBox } from "./SelectionBox";

const GROUP_LABEL: Record<string, string> = {
  mirror: "pmm",
  spin: "p2",
  pinwheel: "p4",
  "square-kaleido": "p4m",
  "hex-kaleido": "p6m",
};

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

export function App() {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [modeId, setModeId] = useState("hex-kaleido");
  const [region, setRegion] = useState<Region | null>(null);
  const [surfaceSize, setSurfaceSize] = useState({ w: 1920, h: 1080 });
  const [dragOver, setDragOver] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const sourceWrap = useRef<HTMLDivElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  const [sourceWidth, setSourceWidth] = useState(0);

  const mode = getMode(modeId);

  const loadFile = useCallback((file: File | Blob) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // The URL stays alive for the sidebar <img>; release the previous one.
      setImage((prev) => {
        if (prev?.src.startsWith("blob:")) URL.revokeObjectURL(prev.src);
        return img;
      });
    };
    img.src = url;
  }, []);

  // Reset the selection whenever a new image arrives or the mode's aspect
  // constraint changes.
  useEffect(() => {
    if (!image) return;
    setRegion((prev) => {
      if (!prev) return defaultRegion(image.width, image.height, mode.aspect);
      if (mode.aspect === null) return prev;
      const next = normalizeRegion(prev, mode.aspect);
      return next.w < 16 ? defaultRegion(image.width, image.height, mode.aspect) : next;
    });
  }, [image, mode.aspect]);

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
    return renderTile({ source: image, region, mode: modeId, createCanvas }) as HTMLCanvasElement;
  }, [image, region, modeId]);

  // Paint the repeating preview whenever the tile or pane size changes.
  useEffect(() => {
    const canvas = previewCanvas.current;
    if (!canvas || !tile) return;

    const paint = () => {
      const { clientWidth, clientHeight } = canvas;
      canvas.width = clientWidth;
      canvas.height = clientHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const pattern = ctx.createPattern(tile, "repeat");
      if (!pattern) return;
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, clientWidth, clientHeight);
    };

    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    return () => ro.disconnect();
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

  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files[0];
        if (file?.type.startsWith("image/")) loadFile(file);
      }}
    >
      <aside className="sidebar">
        <h1 className="wordmark">
          Pattern<span>·</span>Gen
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
            </>
          ) : (
            <div
              className={`dropzone${dragOver ? " drag-over" : ""}`}
              role="button"
              tabIndex={0}
              onClick={() => fileInput.current?.click()}
              onKeyDown={(e) => e.key === "Enter" && fileInput.current?.click()}
            >
              Drop, paste, or click to load an image
            </div>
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
          <h2>Tiling</h2>
          <div className="mode-list" role="listbox" aria-label="Tiling mode">
            {MODES.map((m) => (
              <button
                key={m.id}
                role="option"
                aria-selected={m.id === modeId}
                className={`mode-btn${m.id === modeId ? " active" : ""}`}
                onClick={() => setModeId(m.id)}
              >
                {m.label.replace(/ \(.+\)$/, "")}
                <span className="group">{GROUP_LABEL[m.id]}</span>
              </button>
            ))}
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
      </aside>

      <main className="preview" aria-label="Pattern preview">
        {tile ? (
          <canvas key={`${modeId}-${image?.src}`} ref={previewCanvas} />
        ) : (
          <div className="empty">Load an image to begin</div>
        )}
      </main>
    </div>
  );
}
