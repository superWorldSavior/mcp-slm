/**
 * Domain types for `@casys/mcp-slm` shared between the server estimator and
 * browser MCP App widgets.
 *
 * Dependency-free on purpose: must never import `node:*` modules.
 *
 * @module
 */

/** Supported industrial metal powder-bed fusion (SLM/DMLS) alloys. */
export type SlmMaterialId = "Ti-6Al-4V" | "Inconel-718" | "AlSi10Mg" | "SS-316L";

/** Supported cardinal powder-bed build orientations. */
export type SlmBuildDirection = "+Z" | "-Z" | "+X" | "-X" | "+Y" | "-Y";

/** 3D dimensions in millimeters. */
export interface DimensionsMm {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** 2D footprint dimensions in millimeters. */
export interface FootprintMm {
  readonly x: number;
  readonly y: number;
}

/** Physical, process, thermal, and cost constants for one SLM/DMLS alloy. */
export interface SlmMaterialSpec {
  readonly id: SlmMaterialId;
  readonly family: string;
  readonly densityGCm3: number;
  readonly powderCostEurKg: number;
  readonly volumetricBuildRateCm3Hr: number;
  readonly standardLayerThicknessUm: number;
  readonly stressReliefTempC: number;
  readonly thermalDistortionIndex: number;
  readonly maxContinuousServiceTempC: number;
  readonly inertGas: "Argon" | "Nitrogen";
  readonly inertGasCostEurM3: number;
  readonly stressReliefCostEurPerRun: number;
  readonly wireEdmCutRateEurCm2: number;
  readonly supportRemovalMinPerCm2: number;
  readonly notes: string;
}

/** Raw B-Rep and surface-triangulation report returned by `src/analyze_step.py`. */
export interface SlmStepGeometryAnalysis {
  readonly stepPath: string;
  readonly stepSha256: string;
  readonly gmshVersion: string;
  readonly buildDirection: SlmBuildDirection;
  readonly overhangAngleDeg: number;
  readonly solidCount: number;
  readonly partVolumeMm3: number;
  readonly meshSignedVolumeMm3: number;
  readonly surfaceAreaMm2: number;
  readonly meshSurfaceAreaMm2: number;
  readonly triangleCount: number;
  readonly bboxMm: DimensionsMm;
  readonly plateFootprintMm: FootprintMm;
  readonly buildHeightMm: number;
  readonly bboxFootprintMm2: number;
  readonly projectedFootprintMm2: number;
  readonly bottomContactAreaMm2: number;
  readonly overhangAreaMm2: number;
  readonly severeOverhangAreaMm2: number;
  readonly totalDownfacingAreaMm2: number;
  readonly overhangProjectedAreaMm2: number;
  readonly meanOverhangHeightMm: number;
  readonly rawSupportShadowVolumeMm3: number;
  readonly overhangRatio: number;
  readonly faces: {
    readonly total: number;
    readonly byType: Readonly<Record<string, number>>;
  };
}

/** Input request for SLM/DMLS metal additive manufacturing estimation. */
export interface SlmEstimateRequest {
  readonly stepPath: string;
  readonly material: SlmMaterialId;
  readonly layerThicknessUm?: number;
  readonly batchSize: number;
  readonly buildDirection: SlmBuildDirection;
  readonly bedMm?: DimensionsMm;
  readonly machineRateEurHr?: number;
}

/** Six-component unit cost breakdown in EUR. */
export interface SlmCostBreakdown {
  readonly powderEur: number;
  readonly laserMachineEur: number;
  readonly inertGasEur: number;
  readonly stressReliefEur: number;
  readonly wireEdmEur: number;
  readonly supportRemovalEur: number;
  readonly unitCostEur: number;
}

/** One point on the multi-part build-plate nesting batch cost curve. */
export interface SlmBatchCostPoint {
  readonly batchSize: number;
  readonly partsPerPlate: number;
  readonly platesNeeded: number;
  readonly avgPartsPerPlate: number;
  readonly plateBuildTimeHr: number;
  readonly machineTimePerPartHr: number;
  readonly costBreakdown: SlmCostBreakdown;
  readonly unitCostEur: number;
}

/** Qualification gate status. */
export type SlmCheckStatus = "pass" | "warn" | "fail";

/** One deterministic SLM qualification check. */
export interface SlmQualificationCheck {
  readonly id: string;
  readonly label: string;
  readonly status: SlmCheckStatus;
  readonly measured: string;
  readonly limit: string;
  readonly detail: string;
}

/** Thermal distortion & residual stress risk assessment. */
export interface SlmThermalDistortionAssessment {
  readonly score: number;
  readonly level: "low" | "moderate" | "high";
  readonly alloyDistortionIndex: number;
  readonly buildHeightMm: number;
  readonly aspectRatio: number;
  readonly overhangRatio: number;
  readonly stressReliefTempC: number;
  readonly maxContinuousServiceTempC: number;
  readonly mitigations: readonly string[];
}

/** Full SLM/DMLS manufacturing estimate result. */
export interface SlmEstimateResult {
  readonly stepPath: string;
  readonly stepSha256: string;
  readonly material: SlmMaterialId;
  readonly materialSpec: SlmMaterialSpec;
  readonly buildDirection: SlmBuildDirection;
  readonly layerThicknessUm: number;
  readonly batchSize: number;
  readonly bedMm: DimensionsMm;
  readonly machineRateEurHr: number;
  readonly fitsBuildEnvelope: boolean;
  readonly rotatedOnPlate: boolean;
  readonly partsPerPlate: number;
  readonly platesNeeded: number;
  readonly plateUtilizationRatio: number;
  readonly partVolumeCm3: number;
  readonly supportVolumeCm3: number;
  readonly baseSupportVolumeCm3: number;
  readonly overhangSupportVolumeCm3: number;
  readonly surfaceAreaCm2: number;
  readonly projectedFootprintCm2: number;
  readonly bboxFootprintCm2: number;
  readonly bottomContactAreaCm2: number;
  readonly overhangAreaCm2: number;
  readonly severeOverhangAreaCm2: number;
  readonly overhangRatio: number;
  readonly partMassKg: number;
  readonly supportMassKg: number;
  readonly powderLossKg: number;
  readonly powderConsumedKg: number;
  readonly buyToFlyRatio: number;
  readonly layerCount: number;
  readonly effectiveVolumetricRateCm3Hr: number;
  readonly laserScanTimePerPartHr: number;
  readonly recoatTimePerPlateHr: number;
  readonly setupPurgePerPlateHr: number;
  readonly singlePlateBuildTimeHr: number;
  readonly machineTimePerPartHr: number;
  readonly supportRemovalTimePerPartMin: number;
  readonly costBreakdown: SlmCostBreakdown;
  readonly unitCostEur: number;
  readonly batchCostCurve: readonly SlmBatchCostPoint[];
  readonly thermalDistortion: SlmThermalDistortionAssessment;
  readonly slmQualified: boolean;
  readonly checks: readonly SlmQualificationCheck[];
  readonly qualificationNotes: readonly string[];
  readonly notChecked: readonly string[];
  readonly geometry: SlmStepGeometryAnalysis;
  readonly provenance: "upstream-mcp";
  readonly engine: "gmsh-occ-slm/1.0";
}

/** Response returned by `slm_list_materials` / `list_materials`. */
export interface SlmMaterialCatalogResult {
  readonly defaultBedMm: DimensionsMm;
  readonly defaultMachineRateEurHr: number;
  readonly partSpacingMm: number;
  readonly overhangAngleDeg: number;
  readonly materials: readonly SlmMaterialSpec[];
  readonly provenance: "upstream-mcp";
  readonly engine: "gmsh-occ-slm/1.0";
}
