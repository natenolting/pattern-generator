export {
  MODES,
  LAYOUTS,
  getMode,
  getLayout,
  layoutStamps,
  HEX_ASPECT,
  TRI_ASPECT,
  type TilingMode,
  type TileSpec,
  type Placement,
  type Layout,
  type LayoutId,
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
export {
  renderMorphTile,
  type MorphStop,
  type RenderMorphOptions,
} from "./morph.js";
export * from "./matrix.js";
