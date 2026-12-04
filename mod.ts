/**
 * Standalone native STEP-driven Metal Additive Manufacturing (SLM/DMLS) MCP
 * worker (`@casys/mcp-slm`) with direct MCP tools and Level-2
 * `@mcpview/compose` Code Mode snippets.
 *
 * @module
 */

export {
  BASE_SUPPORT_HEIGHT_MM,
  BATCH_CURVE_SIZES,
  DEFAULT_MACHINE_RATE_EUR_HR,
  DEFAULT_SLM_BED_MM,
  MAX_ASPECT_RATIO_WARN,
  OVERHANG_ANGLE_DEG,
  OVERHANG_RATIO_HIGH,
  OVERHANG_RATIO_WARN,
  PART_SPACING_MM,
  POWDER_SIEVE_LOSS_FRACTION,
  RECOAT_TIME_S,
  THERMAL_DISTORTION_HIGH,
  THERMAL_DISTORTION_MODERATE,
} from "./src/qualification.ts";

export {
  analyzeStepGeometry,
  computePartsPerPlate,
  computeSlmEstimateFromGeometry,
  detectGmshVersion,
  estimateSlmMetalAm,
  listSlmMaterials,
  type PlateNestingResult,
  SLM_MATERIALS,
  type SlmRunnerOptions,
} from "./src/slm-estimator.ts";

export type {
  DimensionsMm,
  FootprintMm,
  SlmBatchCostPoint,
  SlmBuildDirection,
  SlmCheckStatus,
  SlmCostBreakdown,
  SlmEstimateRequest,
  SlmEstimateResult,
  SlmMaterialCatalogResult,
  SlmMaterialId,
  SlmMaterialSpec,
  SlmQualificationCheck,
  SlmStepGeometryAnalysis,
  SlmThermalDistortionAssessment,
} from "./src/types.ts";

export {
  createMcpSlmServer,
  MCP_SLM_VERSION,
  type McpSlmServerOptions,
  type McpSlmServerRuntime,
} from "./src/server.ts";

export {
  SLM_BATCH_CURVE_WIDGET,
  SLM_COST_BREAKDOWN_WIDGET,
  SLM_DEFAULT_WIDGET,
  SLM_THERMAL_DISTORTION_WIDGET,
  SLM_VERDICT_WIDGET,
  SLM_VIEWS_META_KEY,
  SLM_WIDGETS,
  type SlmDeclaredView,
  slmDeclaredViews,
  slmWidgetByKey,
  type SlmWidgetKind,
  type SlmWidgetSpec,
  type SlmWidgetWidths,
} from "./src/widgets.ts";
