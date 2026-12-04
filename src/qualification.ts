/**
 * Shared SLM/DMLS process constants and qualification limits used by both the
 * estimator and the browser widget bundles.
 *
 * Dependency-free on purpose: browser widgets import this file directly, so it
 * must never pull in `node:*` modules.
 *
 * @module
 */

/** Default industrial SLM/DMLS build volume (EOS M290, mm). */
export const DEFAULT_SLM_BED_MM = {
  x: 250,
  y: 250,
  z: 325,
} as const;

/** Inter-part nesting spacing on the powder bed (mm). */
export const PART_SPACING_MM = 6.0;

/** Sacrificial wire-EDM base support plinth height under each part (mm). */
export const BASE_SUPPORT_HEIGHT_MM = 3.0;

/** Overhang threshold angle relative to the horizontal build plate (degrees). */
export const OVERHANG_ANGLE_DEG = 45.0;

/** Unrecoverable powder sieve, spatter, and condensate loss fraction (5%). */
export const POWDER_SIEVE_LOSS_FRACTION = 0.05;

/** Recoater blade pass time per powder layer (seconds). */
export const RECOAT_TIME_S = 10.0;

/** Default industrial metal PBF machine hourly rate (EUR/hr). */
export const DEFAULT_MACHINE_RATE_EUR_HR = 95.0;

/** Standard batch sizes reported in `batchCostCurve`. */
export const BATCH_CURVE_SIZES = [1, 5, 10, 25, 50] as const;

/** Elevated overhang area ratio above which support burden triggers a warning. */
export const OVERHANG_RATIO_WARN = 0.20;

/** Elevated overhang area ratio above which reorientation is strongly recommended. */
export const OVERHANG_RATIO_HIGH = 0.40;

/** Build height to minimum plate-footprint ratio above which recoater collision risk increases. */
export const MAX_ASPECT_RATIO_WARN = 6.0;

/** Composite thermal distortion index threshold for moderate risk. */
export const THERMAL_DISTORTION_MODERATE = 0.45;

/** Composite thermal distortion index threshold for high risk. */
export const THERMAL_DISTORTION_HIGH = 0.68;
