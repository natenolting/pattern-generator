export {
  MODES,
  getMode,
  HEX_ASPECT,
  type TilingMode,
  type TileSpec,
  type Placement,
} from "./modes.js";
export {
  renderTile,
  renderSurface,
  normalizeRegion,
  type Region,
  type CanvasLike,
  type Context2DLike,
  type CreateCanvas,
  type RenderTileOptions,
} from "./render.js";
export * from "./matrix.js";
