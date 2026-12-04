/**
 * Real STEP-driven Metal Powder-Bed Fusion (SLM / DMLS) build-time, overhang
 * support, multi-part build-plate nesting, thermal distortion, and unit cost
 * estimator backed by Gmsh OpenCASCADE (`src/analyze_step.py`).
 *
 * @module
 */

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProcess } from "./platform.ts";
import {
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
} from "./qualification.ts";
import type {
  DimensionsMm,
  SlmBatchCostPoint,
  SlmBuildDirection,
  SlmCostBreakdown,
  SlmEstimateRequest,
  SlmEstimateResult,
  SlmMaterialCatalogResult,
  SlmMaterialId,
  SlmMaterialSpec,
  SlmQualificationCheck,
  SlmStepGeometryAnalysis,
  SlmThermalDistortionAssessment,
} from "./types.ts";

/** Curated industrial SLM/DMLS alloy database (EOS M290 400W reference). */
export const SLM_MATERIALS: Readonly<Record<SlmMaterialId, SlmMaterialSpec>> = {
  "Ti-6Al-4V": {
    id: "Ti-6Al-4V",
    family: "Titanium alloy (Grade 23 ELI)",
    densityGCm3: 4.43,
    powderCostEurKg: 260.0,
    volumetricBuildRateCm3Hr: 18.0,
    standardLayerThicknessUm: 30,
    stressReliefTempC: 650,
    thermalDistortionIndex: 0.85,
    maxContinuousServiceTempC: 400,
    inertGas: "Argon",
    inertGasCostEurM3: 8.5,
    stressReliefCostEurPerRun: 320.0,
    wireEdmCutRateEurCm2: 0.85,
    supportRemovalMinPerCm2: 0.65,
    notes:
      "High strength-to-weight aerospace titanium; requires high-purity Argon and vacuum stress relief before wire-EDM cut-off.",
  },
  "Inconel-718": {
    id: "Inconel-718",
    family: "Nickel superalloy (UNS N07718)",
    densityGCm3: 8.19,
    powderCostEurKg: 135.0,
    volumetricBuildRateCm3Hr: 14.5,
    standardLayerThicknessUm: 40,
    stressReliefTempC: 1065,
    thermalDistortionIndex: 0.9,
    maxContinuousServiceTempC: 700,
    inertGas: "Argon",
    inertGasCostEurM3: 8.5,
    stressReliefCostEurPerRun: 380.0,
    wireEdmCutRateEurCm2: 0.95,
    supportRemovalMinPerCm2: 0.8,
    notes:
      "High-temperature propulsion and nozzle superalloy; high residual stress requires solution/stress-relief furnace cycle and tough support removal.",
  },
  AlSi10Mg: {
    id: "AlSi10Mg",
    family: "Aluminum-silicon-magnesium casting alloy",
    densityGCm3: 2.67,
    powderCostEurKg: 65.0,
    volumetricBuildRateCm3Hr: 26.5,
    standardLayerThicknessUm: 30,
    stressReliefTempC: 300,
    thermalDistortionIndex: 0.45,
    maxContinuousServiceTempC: 200,
    inertGas: "Argon",
    inertGasCostEurM3: 8.5,
    stressReliefCostEurPerRun: 150.0,
    wireEdmCutRateEurCm2: 0.4,
    supportRemovalMinPerCm2: 0.35,
    notes:
      "Lightweight, high thermal conductivity SLM aluminum; fastest scan speed and lowest thermal distortion, limited above 200 C.",
  },
  "SS-316L": {
    id: "SS-316L",
    family: "Austenitic stainless steel (1.4404)",
    densityGCm3: 7.99,
    powderCostEurKg: 55.0,
    volumetricBuildRateCm3Hr: 20.0,
    standardLayerThicknessUm: 40,
    stressReliefTempC: 650,
    thermalDistortionIndex: 0.55,
    maxContinuousServiceTempC: 550,
    inertGas: "Nitrogen",
    inertGasCostEurM3: 2.5,
    stressReliefCostEurPerRun: 190.0,
    wireEdmCutRateEurCm2: 0.55,
    supportRemovalMinPerCm2: 0.45,
    notes:
      "Corrosion-resistant industrial stainless steel; economical powder and Nitrogen inerting, well-suited to batch nesting.",
  },
};

/** Runner options for Gmsh OpenCASCADE subprocess execution. */
export interface SlmRunnerOptions {
  readonly pythonBin?: string;
  readonly analyzerScriptPath?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

const ANALYZER_SCRIPT_URL = new URL("./analyze_step.py", import.meta.url);
const DEFAULT_TIMEOUT_MS = 90_000;

// Industrial metal PBF process constants
const PLATE_SETUP_AND_PURGE_HR = 1.5;
const INERT_GAS_FLOW_M3_HR = 0.45;
const CHAMBER_PURGE_M3_PER_PLATE = 1.5;
const FURNACE_PLATES_PER_RUN = 2;
const WIRE_EDM_PLATE_SETUP_EUR = 45.0;
const SUPPORT_REMOVAL_LABOR_EUR_HR = 65.0;
const SUPPORT_REMOVAL_BASE_MIN = 8.0;
const BASE_SUPPORT_FILL_FRACTION = 0.25;
const OVERHANG_SUPPORT_FILL_FRACTION = 0.20;
const SUPPORT_SCAN_SPEED_MULTIPLIER = 1.4;

const NOT_CHECKED_PROVENANCE: readonly string[] = [
  "Minimum feature/wall thickness (< 0.4 mm laser spot limit) and trapped-powder internal channels are not verified by surface-mesh overhang analysis.",
  "Thermomechanical residual-stress FEA (inherent-strain / scan-strategy distortion simulation) is not executed; thermal distortion risk is an analytical pre-sizing index.",
  "As-built surface roughness (Ra ~ 6-12 um), CNC post-machining of precision mating datums, HIP (Hot Isostatic Pressing), and NDT/CT inspection costs are excluded.",
  "Metallurgical microstructure, relative density/porosity, and fatigue allowables (AMS/MMPDS) require witness-coupon qualification.",
];

let cachedRemoteAnalyzerPath: string | undefined;

async function resolveAnalyzerScriptPath(): Promise<string> {
  if (ANALYZER_SCRIPT_URL.protocol === "file:") {
    return fileURLToPath(ANALYZER_SCRIPT_URL);
  }
  if (cachedRemoteAnalyzerPath) return cachedRemoteAnalyzerPath;
  const res = await fetch(ANALYZER_SCRIPT_URL);
  if (!res.ok) {
    throw new Error(
      `Failed to fetch embedded analyze_step.py (${res.status}) from ${ANALYZER_SCRIPT_URL.href}`,
    );
  }
  const tempDir = await mkdtemp(path.join(tmpdir(), "casys-mcp-slm-analyzer-"));
  const tempPath = path.join(tempDir, "analyze_step.py");
  await writeFile(tempPath, await res.text(), "utf8");
  cachedRemoteAnalyzerPath = tempPath;
  return tempPath;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function withTimeoutSignal(
  timeoutMs: number,
  parentSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`STEP analysis timed out after ${timeoutMs} ms.`)),
    timeoutMs,
  );
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    },
  };
}

let cachedGmshVersion: string | undefined;

/** Detect installed Gmsh version (`python3 -c "import gmsh"` or `gmsh --version`). */
export async function detectGmshVersion(options: SlmRunnerOptions = {}): Promise<string> {
  if (cachedGmshVersion) return cachedGmshVersion;
  const pythonBin = options.pythonBin ?? "python3";
  try {
    const res = await runProcess(pythonBin, {
      args: ["-c", "import gmsh; print(getattr(gmsh, '__version__', 'unknown'))"],
    });
    if (res.code === 0) {
      const version = new TextDecoder().decode(res.stdout).trim();
      if (version) {
        cachedGmshVersion = version;
        return version;
      }
    }
  } catch {
    // Fallback below
  }
  try {
    const res = await runProcess("gmsh", { args: ["--version"] });
    const out = new TextDecoder().decode(res.stdout).trim() ||
      new TextDecoder().decode(res.stderr).trim();
    if (out) {
      cachedGmshVersion = out.split(/\r?\n/)[0]!.trim();
      return cachedGmshVersion;
    }
  } catch {
    // Ignore
  }
  return "unavailable";
}

/** Run `src/analyze_step.py` via Python + Gmsh OpenCASCADE to measure STEP geometry & overhangs. */
export async function analyzeStepGeometry(
  stepPath: string,
  buildDirection: SlmBuildDirection = "+Z",
  options: SlmRunnerOptions = {},
): Promise<SlmStepGeometryAnalysis> {
  const pythonBin = options.pythonBin ?? "python3";
  const scriptPath = options.analyzerScriptPath ?? (await resolveAnalyzerScriptPath());
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const { signal, cleanup } = withTimeoutSignal(timeoutMs, options.signal);
  try {
    const result = await runProcess(pythonBin, {
      args: [scriptPath, stepPath, buildDirection, String(OVERHANG_ANGLE_DEG)],
      signal,
    });
    const stdoutText = new TextDecoder().decode(result.stdout).trim();
    const stderrText = new TextDecoder().decode(result.stderr).trim();

    if (result.code !== 0) {
      throw new Error(
        stderrText || `Gmsh STEP analyzer exited with status ${result.code} for ${stepPath}`,
      );
    }

    if (!stdoutText) {
      throw new Error(`Gmsh STEP analyzer returned empty output for ${stepPath}`);
    }

    return JSON.parse(stdoutText) as SlmStepGeometryAnalysis;
  } finally {
    cleanup();
  }
}

/** Result of XY rectangular build-plate nesting with 90-degree rotation check. */
export interface PlateNestingResult {
  readonly fitsBuildEnvelope: boolean;
  readonly partsPerPlate: number;
  readonly rotatedOnPlate: boolean;
}

/**
 * Compute how many identical parts fit on a single SLM build plate with
 * `PART_SPACING_MM` (6 mm) inter-part gap, checking both 0 deg and 90 deg XY
 * orientations and checking Z height against `bedMm.z` including the 3 mm
 * wire-EDM base plinth.
 */
export function computePartsPerPlate(
  plateXMm: number,
  plateYMm: number,
  buildHeightMm: number,
  bedMm: DimensionsMm = DEFAULT_SLM_BED_MM,
  spacingMm: number = PART_SPACING_MM,
): PlateNestingResult {
  const totalZ = buildHeightMm + BASE_SUPPORT_HEIGHT_MM;
  if (plateXMm <= 0 || plateYMm <= 0 || totalZ > bedMm.z) {
    return { fitsBuildEnvelope: false, partsPerPlate: 0, rotatedOnPlate: false };
  }

  const fit0 = plateXMm <= bedMm.x && plateYMm <= bedMm.y
    ? Math.floor((bedMm.x + spacingMm) / (plateXMm + spacingMm)) *
      Math.floor((bedMm.y + spacingMm) / (plateYMm + spacingMm))
    : 0;
  const fit90 = plateYMm <= bedMm.x && plateXMm <= bedMm.y
    ? Math.floor((bedMm.x + spacingMm) / (plateYMm + spacingMm)) *
      Math.floor((bedMm.y + spacingMm) / (plateXMm + spacingMm))
    : 0;

  const best = Math.max(fit0, fit90);
  if (best <= 0) {
    return { fitsBuildEnvelope: false, partsPerPlate: 0, rotatedOnPlate: false };
  }

  return {
    fitsBuildEnvelope: true,
    partsPerPlate: best,
    rotatedOnPlate: fit90 > fit0,
  };
}

/** Return the supported SLM/DMLS alloy catalog and default build parameters. */
export function listSlmMaterials(): SlmMaterialCatalogResult {
  return {
    defaultBedMm: { ...DEFAULT_SLM_BED_MM },
    defaultMachineRateEurHr: DEFAULT_MACHINE_RATE_EUR_HR,
    partSpacingMm: PART_SPACING_MM,
    overhangAngleDeg: OVERHANG_ANGLE_DEG,
    materials: Object.values(SLM_MATERIALS),
    provenance: "upstream-mcp",
    engine: "gmsh-occ-slm/1.0",
  };
}

/**
 * Compute deterministic SLM/DMLS build time, support mass, nesting, thermal
 * distortion assessment, qualification gates, and 6-line unit cost breakdown
 * from measured Gmsh B-Rep & surface-triangulation geometry.
 */
export function computeSlmEstimateFromGeometry(
  geometry: SlmStepGeometryAnalysis,
  request: SlmEstimateRequest,
): SlmEstimateResult {
  const mat = SLM_MATERIALS[request.material];
  const bedMm: DimensionsMm = request.bedMm ?? DEFAULT_SLM_BED_MM;
  const layerThicknessUm = request.layerThicknessUm ?? mat.standardLayerThicknessUm;
  const machineRateEurHr = request.machineRateEurHr ?? DEFAULT_MACHINE_RATE_EUR_HR;

  const partVolumeCm3 = geometry.partVolumeMm3 / 1_000;
  const surfaceAreaCm2 = geometry.surfaceAreaMm2 / 100;
  const projectedFootprintCm2 = geometry.projectedFootprintMm2 / 100;
  const bboxFootprintCm2 = geometry.bboxFootprintMm2 / 100;
  const bottomContactAreaCm2 = geometry.bottomContactAreaMm2 / 100;
  const overhangAreaCm2 = geometry.overhangAreaMm2 / 100;
  const severeOverhangAreaCm2 = geometry.severeOverhangAreaMm2 / 100;
  const overhangRatio = geometry.overhangRatio;

  // Support volume estimation from real mesh overhangs + 3 mm wire-EDM sacrificial base plinth
  const anchorAreaCm2 = Math.max(bottomContactAreaCm2, projectedFootprintCm2 * 0.35);
  const baseSupportVolumeCm3 = anchorAreaCm2 * (BASE_SUPPORT_HEIGHT_MM / 10) *
    BASE_SUPPORT_FILL_FRACTION;

  const rawShadowCm3 = geometry.rawSupportShadowVolumeMm3 / 1_000;
  const overhangSupportVolumeCm3 = overhangAreaCm2 > 0
    ? Math.min(
      Math.max(rawShadowCm3 * OVERHANG_SUPPORT_FILL_FRACTION, overhangAreaCm2 * 0.04),
      partVolumeCm3 * 2.5,
    )
    : 0;

  const supportVolumeCm3 = baseSupportVolumeCm3 + overhangSupportVolumeCm3;

  // Powder mass + support mass + 5% unrecoverable sieve/spatter loss
  const partMassKg = (partVolumeCm3 * mat.densityGCm3) / 1_000;
  const supportMassKg = (supportVolumeCm3 * mat.densityGCm3) / 1_000;
  const solidPrintedMassKg = partMassKg + supportMassKg;
  const powderLossKg = solidPrintedMassKg * POWDER_SIEVE_LOSS_FRACTION;
  const powderConsumedKg = solidPrintedMassKg + powderLossKg;
  const buyToFlyRatio = partMassKg > 0 ? powderConsumedKg / partMassKg : 1;

  // Build-plate envelope check and multi-part nesting (6 mm spacing)
  const nesting = computePartsPerPlate(
    geometry.plateFootprintMm.x,
    geometry.plateFootprintMm.y,
    geometry.buildHeightMm,
    bedMm,
    PART_SPACING_MM,
  );
  const effectivePartsPerPlate = Math.max(1, nesting.partsPerPlate);

  // Layer count & volumetric laser build rate scaled gently with layer thickness
  const totalBuildHeightMm = geometry.buildHeightMm + BASE_SUPPORT_HEIGHT_MM;
  const layerThicknessMm = layerThicknessUm / 1_000;
  const layerCount = Math.max(1, Math.ceil(totalBuildHeightMm / layerThicknessMm));
  const rateScale = clamp(
    Math.pow(layerThicknessUm / mat.standardLayerThicknessUm, 0.65),
    0.45,
    2.2,
  );
  const effectiveVolumetricRateCm3Hr = mat.volumetricBuildRateCm3Hr * rateScale;

  // Laser scan time (per part) + recoater time (per plate) + setup/purge (per plate)
  const laserScanTimePerPartHr = partVolumeCm3 / effectiveVolumetricRateCm3Hr +
    supportVolumeCm3 / (effectiveVolumetricRateCm3Hr * SUPPORT_SCAN_SPEED_MULTIPLIER);
  const recoatTimePerPlateHr = (layerCount * RECOAT_TIME_S) / 3_600;
  const setupPurgePerPlateHr = PLATE_SETUP_AND_PURGE_HR;

  // Per-part invariant costs
  const powderEurRaw = powderConsumedKg * mat.powderCostEurKg;
  const supportRemovalTimePerPartMin = SUPPORT_REMOVAL_BASE_MIN +
    overhangAreaCm2 * mat.supportRemovalMinPerCm2 +
    anchorAreaCm2 * 0.15;
  const supportRemovalEurRaw = (supportRemovalTimePerPartMin / 60) * SUPPORT_REMOVAL_LABOR_EUR_HR;

  const computeForBatch = (n: number): SlmBatchCostPoint => {
    const platesNeeded = Math.ceil(n / effectivePartsPerPlate);
    const avgPartsPerPlate = n / platesNeeded;
    const partsOnFirstPlate = Math.min(n, effectivePartsPerPlate);

    const recoatPerPartHr = (recoatTimePerPlateHr * platesNeeded) / n;
    const setupPurgePerPartHr = (setupPurgePerPlateHr * platesNeeded) / n;
    const machineTimePerPartHr = laserScanTimePerPartHr + recoatPerPartHr + setupPurgePerPartHr;
    const plateBuildTimeHr = laserScanTimePerPartHr * partsOnFirstPlate +
      recoatTimePerPlateHr +
      setupPurgePerPlateHr;

    const laserMachineEur = round(machineTimePerPartHr * machineRateEurHr, 2);
    const chamberBuildPerPartHr = laserScanTimePerPartHr + recoatPerPartHr;
    const inertGasM3PerPart = chamberBuildPerPartHr * INERT_GAS_FLOW_M3_HR +
      (CHAMBER_PURGE_M3_PER_PLATE * platesNeeded) / n;
    const inertGasEur = round(inertGasM3PerPart * mat.inertGasCostEurM3, 2);

    const furnaceRuns = Math.ceil(platesNeeded / FURNACE_PLATES_PER_RUN);
    const stressReliefEur = round((furnaceRuns * mat.stressReliefCostEurPerRun) / n, 2);

    const wireEdmEur = round(
      (platesNeeded * WIRE_EDM_PLATE_SETUP_EUR) / n + anchorAreaCm2 * mat.wireEdmCutRateEurCm2,
      2,
    );

    const powderEur = round(powderEurRaw, 2);
    const supportRemovalEur = round(supportRemovalEurRaw, 2);
    const unitCostEur = round(
      powderEur +
        laserMachineEur +
        inertGasEur +
        stressReliefEur +
        wireEdmEur +
        supportRemovalEur,
      2,
    );

    const costBreakdown: SlmCostBreakdown = {
      powderEur,
      laserMachineEur,
      inertGasEur,
      stressReliefEur,
      wireEdmEur,
      supportRemovalEur,
      unitCostEur,
    };

    return {
      batchSize: n,
      partsPerPlate: nesting.partsPerPlate,
      platesNeeded,
      avgPartsPerPlate: round(avgPartsPerPlate, 2),
      plateBuildTimeHr: round(plateBuildTimeHr, 3),
      machineTimePerPartHr: round(machineTimePerPartHr, 3),
      costBreakdown,
      unitCostEur,
    };
  };

  const selectedBatch = computeForBatch(request.batchSize);
  const batchCostCurve = BATCH_CURVE_SIZES.map((n) => computeForBatch(n));

  // Build-plate footprint utilization for the first plate of this batch
  const partsOnFirstPlate = Math.min(request.batchSize, effectivePartsPerPlate);
  const bedAreaCm2 = (bedMm.x * bedMm.y) / 100;
  const plateUtilizationRatio = nesting.fitsBuildEnvelope && bedAreaCm2 > 0
    ? clamp((partsOnFirstPlate * projectedFootprintCm2) / bedAreaCm2, 0, 1)
    : 0;

  // Thermal distortion & residual stress analytical pre-sizing index
  const minPlateDimMm = Math.max(
    1e-3,
    Math.min(geometry.plateFootprintMm.x, geometry.plateFootprintMm.y),
  );
  const aspectRatio = geometry.buildHeightMm / minPlateDimMm;
  const heightFactor = clamp(geometry.buildHeightMm / 200, 0, 1);
  const overhangFactor = clamp(overhangRatio / 0.35, 0, 1);
  const aspectFactor = clamp((aspectRatio - 1) / 8, 0, 1);

  const distortionScore = round(
    clamp(
      mat.thermalDistortionIndex *
        (0.45 + 0.25 * heightFactor + 0.20 * overhangFactor + 0.10 * aspectFactor),
      0,
      1,
    ),
    3,
  );
  const distortionLevel: "low" | "moderate" | "high" = distortionScore >= THERMAL_DISTORTION_HIGH
    ? "high"
    : distortionScore >= THERMAL_DISTORTION_MODERATE
    ? "moderate"
    : "low";

  const mitigations: string[] = [
    `Stress-relieve on the build plate at ${mat.stressReliefTempC} C prior to wire-EDM cut-off.`,
  ];
  if (overhangRatio > OVERHANG_RATIO_WARN) {
    mitigations.push(
      `Tie down elevated overhangs (${
        round(overhangAreaCm2, 1)
      } cm2 < 45 deg) with stiff block/cone supports or test alternate build orientation.`,
    );
  }
  if (distortionLevel === "high") {
    mitigations.push(
      `Use heated build plate and checkerboard/island scan strategy to reduce ${mat.id} residual stress curling.`,
    );
  }
  if (aspectRatio > MAX_ASPECT_RATIO_WARN) {
    mitigations.push(
      `High slenderness (H/W = ${
        round(aspectRatio, 2)
      }); use soft silicone/carbon recoater blade and lateral gusset supports.`,
    );
  }

  const thermalDistortion: SlmThermalDistortionAssessment = {
    score: distortionScore,
    level: distortionLevel,
    alloyDistortionIndex: mat.thermalDistortionIndex,
    buildHeightMm: round(geometry.buildHeightMm, 2),
    aspectRatio: round(aspectRatio, 2),
    overhangRatio: round(overhangRatio, 4),
    stressReliefTempC: mat.stressReliefTempC,
    maxContinuousServiceTempC: mat.maxContinuousServiceTempC,
    mitigations,
  };

  // Qualification gates
  const checks: SlmQualificationCheck[] = [];
  const qualificationNotes: string[] = [];

  checks.push({
    id: "build-envelope",
    label: "SLM build envelope",
    status: nesting.fitsBuildEnvelope ? "pass" : "fail",
    measured: `${round(geometry.plateFootprintMm.x, 1)} x ${
      round(geometry.plateFootprintMm.y, 1)
    } x ${round(totalBuildHeightMm, 1)} mm`,
    limit: `${bedMm.x} x ${bedMm.y} x ${bedMm.z} mm`,
    detail: nesting.fitsBuildEnvelope
      ? `Fits build volume (${nesting.partsPerPlate} parts/plate with ${PART_SPACING_MM} mm spacing${
        nesting.rotatedOnPlate ? ", rotated 90 deg" : ""
      }).`
      : `Exceeds ${bedMm.x} x ${bedMm.y} x ${bedMm.z} mm SLM bed (including ${BASE_SUPPORT_HEIGHT_MM} mm wire-EDM base plinth).`,
  });
  if (!nesting.fitsBuildEnvelope) {
    qualificationNotes.push(
      `Part dimensions (${round(geometry.plateFootprintMm.x, 1)} x ${
        round(geometry.plateFootprintMm.y, 1)
      } x ${
        round(totalBuildHeightMm, 1)
      } mm incl. base plinth) exceed the ${bedMm.x} x ${bedMm.y} x ${bedMm.z} mm build envelope.`,
    );
  }

  const overhangStatus: "pass" | "warn" = overhangRatio > OVERHANG_RATIO_WARN ? "warn" : "pass";
  checks.push({
    id: "overhang-support",
    label: `Overhang area (< ${OVERHANG_ANGLE_DEG} deg)`,
    status: overhangStatus,
    measured: `${round(overhangRatio * 100, 1)}% (${round(overhangAreaCm2, 2)} cm2)`,
    limit: `<= ${round(OVERHANG_RATIO_WARN * 100, 0)}% nominal`,
    detail: overhangRatio > OVERHANG_RATIO_HIGH
      ? `Heavy overhang burden (${round(overhangRatio * 100, 1)}% of surface area, ${
        round(severeOverhangAreaCm2, 2)
      } cm2 < 30 deg); reorientation strongly recommended.`
      : overhangRatio > OVERHANG_RATIO_WARN
      ? `Elevated overhang surfaces require ${
        round(supportVolumeCm3, 2)
      } cm3 total support structure and manual post-removal.`
      : `Low overhang burden (${round(overhangRatio * 100, 1)}% of surface area).`,
  });
  if (overhangStatus === "warn") {
    qualificationNotes.push(
      `Elevated overhangs (< 45 deg) cover ${round(overhangRatio * 100, 1)}% (${
        round(overhangAreaCm2, 2)
      } cm2) of surface area; expect ${
        round(supportRemovalTimePerPartMin, 1)
      } min/part manual support removal.`,
    );
  }

  const distortionStatus: "pass" | "warn" = distortionLevel === "low" ? "pass" : "warn";
  checks.push({
    id: "thermal-distortion",
    label: "Thermal distortion index",
    status: distortionStatus,
    measured: `${round(distortionScore * 100, 0)}% (${distortionLevel})`,
    limit: `< ${round(THERMAL_DISTORTION_MODERATE * 100, 0)}% low risk`,
    detail: `${mat.id} alloy index ${mat.thermalDistortionIndex} at ${
      round(geometry.buildHeightMm, 1)
    } mm build height; stress relief required at ${mat.stressReliefTempC} C.`,
  });
  if (distortionLevel === "high") {
    qualificationNotes.push(
      `High residual-stress distortion risk (${
        round(distortionScore * 100, 0)
      }%) for ${mat.id}; stress-relief at ${mat.stressReliefTempC} C prior to wire-EDM cut-off is mandatory.`,
    );
  }

  const aspectStatus: "pass" | "warn" = aspectRatio > MAX_ASPECT_RATIO_WARN ? "warn" : "pass";
  checks.push({
    id: "build-aspect-ratio",
    label: "Height / base aspect ratio",
    status: aspectStatus,
    measured: `${round(aspectRatio, 2)}:1`,
    limit: `<= ${MAX_ASPECT_RATIO_WARN}:1`,
    detail: aspectStatus === "warn"
      ? `Slender build height (${round(geometry.buildHeightMm, 1)} mm vs ${
        round(minPlateDimMm, 1)
      } mm min base) elevates recoater collision risk.`
      : `Stable build-plate footprint relative to Z height.`,
  });
  if (aspectStatus === "warn") {
    qualificationNotes.push(
      `Slender Z/XY aspect ratio (${round(aspectRatio, 2)}:1) increases recoater strike risk.`,
    );
  }

  checks.push({
    id: "alloy-service-temp",
    label: "Alloy continuous service limit",
    status: "pass",
    measured: `${mat.maxContinuousServiceTempC} C (${mat.id})`,
    limit: "Informational",
    detail: `Stress-relief cycle at ${mat.stressReliefTempC} C in ${mat.inertGas} / vacuum.`,
  });

  const slmQualified = nesting.fitsBuildEnvelope;
  if (slmQualified && qualificationNotes.length === 0) {
    qualificationNotes.push(
      `Qualified for ${mat.id} SLM/DMLS on ${bedMm.x} x ${bedMm.y} x ${bedMm.z} mm bed (${nesting.partsPerPlate} parts/plate, ${layerCount} layers at ${layerThicknessUm} um).`,
    );
  }

  return {
    stepPath: geometry.stepPath,
    stepSha256: geometry.stepSha256,
    material: request.material,
    materialSpec: mat,
    buildDirection: request.buildDirection,
    layerThicknessUm: round(layerThicknessUm, 1),
    batchSize: request.batchSize,
    bedMm: { x: round(bedMm.x, 1), y: round(bedMm.y, 1), z: round(bedMm.z, 1) },
    machineRateEurHr: round(machineRateEurHr, 2),
    fitsBuildEnvelope: nesting.fitsBuildEnvelope,
    rotatedOnPlate: nesting.rotatedOnPlate,
    partsPerPlate: nesting.partsPerPlate,
    platesNeeded: selectedBatch.platesNeeded,
    plateUtilizationRatio: round(plateUtilizationRatio, 4),
    partVolumeCm3: round(partVolumeCm3, 4),
    supportVolumeCm3: round(supportVolumeCm3, 4),
    baseSupportVolumeCm3: round(baseSupportVolumeCm3, 4),
    overhangSupportVolumeCm3: round(overhangSupportVolumeCm3, 4),
    surfaceAreaCm2: round(surfaceAreaCm2, 4),
    projectedFootprintCm2: round(projectedFootprintCm2, 4),
    bboxFootprintCm2: round(bboxFootprintCm2, 4),
    bottomContactAreaCm2: round(bottomContactAreaCm2, 4),
    overhangAreaCm2: round(overhangAreaCm2, 4),
    severeOverhangAreaCm2: round(severeOverhangAreaCm2, 4),
    overhangRatio: round(overhangRatio, 4),
    partMassKg: round(partMassKg, 6),
    supportMassKg: round(supportMassKg, 6),
    powderLossKg: round(powderLossKg, 6),
    powderConsumedKg: round(powderConsumedKg, 6),
    buyToFlyRatio: round(buyToFlyRatio, 4),
    layerCount,
    effectiveVolumetricRateCm3Hr: round(effectiveVolumetricRateCm3Hr, 2),
    laserScanTimePerPartHr: round(laserScanTimePerPartHr, 3),
    recoatTimePerPlateHr: round(recoatTimePerPlateHr, 3),
    setupPurgePerPlateHr: round(setupPurgePerPlateHr, 3),
    singlePlateBuildTimeHr: selectedBatch.plateBuildTimeHr,
    machineTimePerPartHr: selectedBatch.machineTimePerPartHr,
    supportRemovalTimePerPartMin: round(supportRemovalTimePerPartMin, 2),
    costBreakdown: selectedBatch.costBreakdown,
    unitCostEur: selectedBatch.unitCostEur,
    batchCostCurve,
    thermalDistortion,
    slmQualified,
    checks,
    qualificationNotes,
    notChecked: [...NOT_CHECKED_PROVENANCE],
    geometry,
    provenance: "upstream-mcp",
    engine: "gmsh-occ-slm/1.0",
  };
}

/** Analyze a real STEP file with Gmsh OpenCASCADE and compute full SLM/DMLS estimates. */
export async function estimateSlmMetalAm(
  request: SlmEstimateRequest,
  options: SlmRunnerOptions = {},
): Promise<SlmEstimateResult> {
  const geometry = await analyzeStepGeometry(request.stepPath, request.buildDirection, options);
  return computeSlmEstimateFromGeometry(geometry, request);
}
