import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
  BATCH_CURVE_SIZES,
  computePartsPerPlate,
  computeSlmEstimateFromGeometry,
  DEFAULT_SLM_BED_MM,
  listSlmMaterials,
  SLM_MATERIALS,
  type SlmStepGeometryAnalysis,
} from "../mod.ts";

function makeFixtureGeometry(
  overrides: Partial<SlmStepGeometryAnalysis> = {},
): SlmStepGeometryAnalysis {
  return {
    stepPath: "/inputs/nozzle-fixture.step",
    stepSha256: "a".repeat(64),
    gmshVersion: "4.12.2",
    buildDirection: "+Z",
    overhangAngleDeg: 45,
    solidCount: 1,
    partVolumeMm3: 48_500, // 48.5 cm3
    meshSignedVolumeMm3: 48_410,
    surfaceAreaMm2: 34_200, // 342 cm2
    meshSurfaceAreaMm2: 34_180,
    triangleCount: 1_850,
    bboxMm: { x: 96, y: 96, z: 72 },
    plateFootprintMm: { x: 96, y: 96 },
    buildHeightMm: 72,
    bboxFootprintMm2: 9_216,
    projectedFootprintMm2: 4_850, // 48.5 cm2 hollow ring shadow
    bottomContactAreaMm2: 1_450, // 14.5 cm2
    overhangAreaMm2: 5_200, // 52 cm2 elevated <45 deg
    severeOverhangAreaMm2: 1_900,
    totalDownfacingAreaMm2: 6_650,
    overhangProjectedAreaMm2: 4_100,
    meanOverhangHeightMm: 34,
    rawSupportShadowVolumeMm3: 139_400, // 139.4 cm3 gross shadow
    overhangRatio: 5_200 / 34_180,
    faces: { total: 24, byType: { Plane: 8, Cylinder: 10, Cone: 6 } },
    ...overrides,
  };
}

Deno.test("SLM material catalog exposes all 4 required alloys with positive physical constants", () => {
  const catalog = listSlmMaterials();
  assertEquals(catalog.provenance, "upstream-mcp");
  assertEquals(catalog.engine, "gmsh-occ-slm/1.0");
  assertEquals(catalog.defaultBedMm, DEFAULT_SLM_BED_MM);
  assertEquals(
    catalog.materials.map((m) => m.id).sort(),
    ["AlSi10Mg", "Inconel-718", "SS-316L", "Ti-6Al-4V"],
  );
  for (const m of catalog.materials) {
    assert(m.densityGCm3 > 0);
    assert(m.powderCostEurKg > 0);
    assert(m.volumetricBuildRateCm3Hr > 0);
    assert(m.standardLayerThicknessUm >= 20);
    assert(m.stressReliefTempC >= 200);
    assert(m.thermalDistortionIndex > 0 && m.thermalDistortionIndex <= 1);
    assert(m.maxContinuousServiceTempC >= 150);
  }
});

Deno.test("computePartsPerPlate enforces 6 mm spacing, Z plinth, and 90-degree XY rotation", () => {
  // 96x96 part on 250x250 bed with 6 mm spacing: floor(256/102) = 2 -> 2x2 = 4 parts/plate
  const nozzleNest = computePartsPerPlate(96, 96, 72);
  assertEquals(nozzleNest.fitsBuildEnvelope, true);
  assertEquals(nozzleNest.partsPerPlate, 4);

  // 240x50 bar fits 4 along Y (4*50 + 3*6 = 218 <= 250)
  const barNest = computePartsPerPlate(240, 50, 40);
  assertEquals(barNest.fitsBuildEnvelope, true);
  assertEquals(barNest.partsPerPlate, 4);

  // Asymmetric bed check: 220x80 on 150x250 bed fits only when rotated 90 deg
  const rotNest = computePartsPerPlate(220, 80, 40, { x: 150, y: 250, z: 300 });
  assertEquals(rotNest.fitsBuildEnvelope, true);
  assertEquals(rotNest.rotatedOnPlate, true);
  assertEquals(rotNest.partsPerPlate, 1);

  // Z exceeds bed (323 + 3 mm plinth = 326 > 325)
  const tallReject = computePartsPerPlate(60, 60, 323);
  assertEquals(tallReject.fitsBuildEnvelope, false);
  assertEquals(tallReject.partsPerPlate, 0);
});

Deno.test("Ti-6Al-4V estimate: exact cost sum, 5% sieve loss, nesting amortization, and provenance", () => {
  const geom = makeFixtureGeometry();
  const est = computeSlmEstimateFromGeometry(geom, {
    stepPath: geom.stepPath,
    material: "Ti-6Al-4V",
    batchSize: 1,
    buildDirection: "+Z",
  });

  assertEquals(est.provenance, "upstream-mcp");
  assertEquals(est.engine, "gmsh-occ-slm/1.0");
  assertEquals(est.stepSha256, geom.stepSha256);
  assertEquals(est.slmQualified, true);
  assertEquals(est.fitsBuildEnvelope, true);
  assertEquals(est.partsPerPlate, 4);
  assertEquals(est.platesNeeded, 1);
  assertEquals(est.layerThicknessUm, 30);

  // Mass & 5% unrecoverable sieve loss check
  assertAlmostEquals(est.partMassKg, (48.5 * SLM_MATERIALS["Ti-6Al-4V"].densityGCm3) / 1000, 1e-5);
  assert(est.supportMassKg > 0);
  assertAlmostEquals(est.powderLossKg, (est.partMassKg + est.supportMassKg) * 0.05, 1e-5);
  assertAlmostEquals(
    est.powderConsumedKg,
    est.partMassKg + est.supportMassKg + est.powderLossKg,
    1e-5,
  );
  assert(est.buyToFlyRatio > 1.05);

  // Cost breakdown lines must sum identically to unitCostEur
  const cb = est.costBreakdown;
  assertAlmostEquals(
    cb.powderEur +
      cb.laserMachineEur +
      cb.inertGasEur +
      cb.stressReliefEur +
      cb.wireEdmEur +
      cb.supportRemovalEur,
    est.unitCostEur,
    0.001,
  );

  // Batch curve covers N = 1, 5, 10, 25, 50 and drops substantially with multi-part plate nesting
  assertEquals(
    est.batchCostCurve.map((p) => p.batchSize),
    [...BATCH_CURVE_SIZES],
  );
  const n1 = est.batchCostCurve[0]!;
  const n50 = est.batchCostCurve[est.batchCostCurve.length - 1]!;
  assertEquals(n1.unitCostEur, est.unitCostEur);
  assert(
    n50.unitCostEur < n1.unitCostEur * 0.65,
    `Expected strong nesting amortization from N=1 (${n1.unitCostEur}) to N=50 (${n50.unitCostEur})`,
  );
  for (let i = 1; i < est.batchCostCurve.length; i++) {
    assert(
      est.batchCostCurve[i]!.unitCostEur < est.batchCostCurve[i - 1]!.unitCostEur,
      `Expected unit cost at N=${est.batchCostCurve[i]!.batchSize} < N=${
        est.batchCostCurve[i - 1]!.batchSize
      }`,
    );
  }

  // Explicit notChecked provenance list must never be empty
  assert(est.notChecked.length >= 3);
  assert(est.checks.length >= 4);
});

Deno.test("Inconel-718 vs AlSi10Mg: superalloy is heavier, slower, hotter service temp, higher distortion", () => {
  const geom = makeFixtureGeometry();
  const in718 = computeSlmEstimateFromGeometry(geom, {
    stepPath: geom.stepPath,
    material: "Inconel-718",
    batchSize: 10,
    buildDirection: "+Z",
  });
  const al = computeSlmEstimateFromGeometry(geom, {
    stepPath: geom.stepPath,
    material: "AlSi10Mg",
    batchSize: 10,
    buildDirection: "+Z",
  });

  assert(in718.partMassKg > al.partMassKg * 3.0);
  assert(in718.laserScanTimePerPartHr > al.laserScanTimePerPartHr * 1.5);
  assert(in718.unitCostEur > al.unitCostEur * 1.5);
  assert(in718.thermalDistortion.score > al.thermalDistortion.score);
  assert(in718.materialSpec.maxContinuousServiceTempC > al.materialSpec.maxContinuousServiceTempC);
});

Deno.test("Oversized STEP geometry fails build-envelope qualification cleanly", () => {
  const oversized = makeFixtureGeometry({
    bboxMm: { x: 290, y: 180, z: 90 },
    plateFootprintMm: { x: 290, y: 180 },
    buildHeightMm: 90,
  });
  const est = computeSlmEstimateFromGeometry(oversized, {
    stepPath: oversized.stepPath,
    material: "SS-316L",
    batchSize: 5,
    buildDirection: "+Z",
  });

  assertEquals(est.fitsBuildEnvelope, false);
  assertEquals(est.slmQualified, false);
  assertEquals(est.partsPerPlate, 0);
  const envCheck = est.checks.find((c) => c.id === "build-envelope");
  assertEquals(envCheck?.status, "fail");

  // Overriding bed_mm to a larger EOS M400-style bed (400x400x400) qualifies the same part
  const largeBed = computeSlmEstimateFromGeometry(oversized, {
    stepPath: oversized.stepPath,
    material: "SS-316L",
    batchSize: 5,
    buildDirection: "+Z",
    bedMm: { x: 400, y: 400, z: 400 },
  });
  assertEquals(largeBed.fitsBuildEnvelope, true);
  assertEquals(largeBed.slmQualified, true);
  assertEquals(largeBed.partsPerPlate, 2);
});
