/**
 * Standalone Level-2 `@mcpview` MCP server (`@casys/mcp-slm`) executing
 * STEP-driven Metal Additive Manufacturing (SLM/DMLS) build time, overhang
 * support, multi-part build-plate nesting, thermal distortion, and unit cost
 * estimation via Gmsh OpenCASCADE B-Rep & surface-triangulation analysis.
 *
 * Exposes:
 * - Direct MCP tools: `slm_estimate_metal_am`, `slm_list_materials`
 * - Level-2 `@mcpview/compose` snippets: `estimate_metal_am`, `list_materials`
 * - Native MCP App widgets:
 *   `ui://mcp-slm/{slm-verdict,cost-breakdown,thermal-distortion,batch-cost-curve}`
 *
 * @module
 */

import { registerSnippetProvider } from "@mcpview/compose/code-mode";
import { McpApp } from "@mcpview/server";
import {
  detectGmshVersion,
  estimateSlmMetalAm,
  listSlmMaterials,
  SLM_MATERIALS,
  type SlmRunnerOptions,
} from "./slm-estimator.ts";
import type {
  DimensionsMm,
  SlmBuildDirection,
  SlmEstimateRequest,
  SlmMaterialId,
} from "./types.ts";
import { registerSlmWidgets } from "./viewer.ts";
import {
  SLM_DEFAULT_WIDGET,
  SLM_VIEWS_META_KEY,
  SLM_WIDGETS,
  slmDeclaredViews,
} from "./widgets.ts";

/** Package version string for health checks and MCP metadata. */
export const MCP_SLM_VERSION = "0.1.0" as const;

/** Configuration options for {@link createMcpSlmServer}. */
export interface McpSlmServerOptions {
  /** Override Python 3 binary (default `python3`). */
  readonly pythonBin?: string;
  /** Override path to `analyze_step.py`. */
  readonly analyzerScriptPath?: string;
  /** Per-command timeout in milliseconds (default `90_000`). */
  readonly timeoutMs?: number;
  /**
   * `import.meta.url` of the entry module (`server.ts`) the widget HTML is resolved from
   * (`./src/ui/dist/` from source/JSR, `./ui-dist/` in the npm bundle).
   */
  readonly viewerModuleUrl?: string;
}

/** Returned runtime handle from {@link createMcpSlmServer}. */
export interface McpSlmServerRuntime {
  readonly app: McpApp;
  readonly registeredWidgets: readonly string[];
  readonly hasDefaultWidget: boolean;
}

const MATERIAL_IDS = Object.keys(SLM_MATERIALS) as SlmMaterialId[];
const BUILD_DIRECTIONS: readonly SlmBuildDirection[] = ["+Z", "-Z", "+X", "-X", "+Y", "-Y"];

const SLM_ESTIMATE_INPUT_SCHEMA = {
  type: "object",
  properties: {
    step_path: {
      type: "string",
      minLength: 1,
      description: "Absolute path to a STEP (.step / .stp) file (e.g. /inputs/part.step).",
    },
    material: {
      type: "string",
      enum: MATERIAL_IDS,
      description: "Metal powder alloy for SLM/DMLS build rate, density, and thermal constants.",
    },
    layer_thickness_um: {
      type: "number",
      minimum: 15,
      maximum: 120,
      description:
        "Optional powder layer thickness in micrometers (defaults to alloy standard: 30 um for Ti-6Al-4V/AlSi10Mg, 40 um for Inconel-718/SS-316L).",
    },
    batch_size: {
      type: "integer",
      minimum: 1,
      maximum: 100_000,
      default: 1,
      description:
        "Production quantity used for multi-part build-plate nesting and furnace/setup amortization (default 1).",
    },
    build_direction: {
      type: "string",
      enum: BUILD_DIRECTIONS,
      default: "+Z",
      description: "Vertical powder-bed build axis relative to STEP coordinates (default '+Z').",
    },
    bed_mm: {
      type: "object",
      properties: {
        x: { type: "number", exclusiveMinimum: 0 },
        y: { type: "number", exclusiveMinimum: 0 },
        z: { type: "number", exclusiveMinimum: 0 },
      },
      required: ["x", "y", "z"],
      additionalProperties: false,
      description:
        "Optional SLM build envelope override in mm (default EOS M290: { x: 250, y: 250, z: 325 }).",
    },
    machine_rate_eur_hr: {
      type: "number",
      exclusiveMinimum: 0,
      description: "Optional override for metal PBF machine hourly rate (EUR/hr, default 95).",
    },
  },
  required: ["step_path", "material"],
  additionalProperties: false,
} as const;

const SLM_LIST_MATERIALS_SCHEMA = {
  type: "object",
  properties: {},
  additionalProperties: false,
} as const;

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toolError(code: string, message: string): Record<string, unknown> {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { error: { code, message } },
  };
}

function parseBedMm(raw: unknown): DimensionsMm | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("bed_mm must be an object with positive finite numeric fields { x, y, z }.");
  }
  const obj = raw as Record<string, unknown>;
  const x = asFiniteNumber(obj.x);
  const y = asFiniteNumber(obj.y);
  const z = asFiniteNumber(obj.z);
  if (x === undefined || y === undefined || z === undefined || x <= 0 || y <= 0 || z <= 0) {
    throw new Error("bed_mm.x, bed_mm.y, and bed_mm.z must all be positive finite numbers.");
  }
  return { x, y, z };
}

function parseSlmEstimateRequest(input: Record<string, unknown>): SlmEstimateRequest {
  const stepPath = asNonEmptyString(input.step_path);
  if (!stepPath) {
    throw new Error("step_path must be a non-empty string path to a STEP file.");
  }

  const materialRaw = asNonEmptyString(input.material);
  if (!materialRaw || !(materialRaw in SLM_MATERIALS)) {
    throw new Error(
      `Unsupported material '${materialRaw ?? ""}'. Supported materials: ${
        MATERIAL_IDS.join(", ")
      }.`,
    );
  }
  const material = materialRaw as SlmMaterialId;

  let layerThicknessUm: number | undefined;
  if (input.layer_thickness_um !== undefined) {
    const val = asFiniteNumber(input.layer_thickness_um);
    if (val === undefined || val < 15 || val > 120) {
      throw new Error("layer_thickness_um must be a finite number between 15 and 120.");
    }
    layerThicknessUm = val;
  }

  const batchRaw = input.batch_size === undefined ? 1 : asFiniteNumber(input.batch_size);
  if (batchRaw === undefined || !Number.isInteger(batchRaw) || batchRaw < 1 || batchRaw > 100_000) {
    throw new Error("batch_size must be an integer between 1 and 100000.");
  }

  const buildDirRaw = input.build_direction === undefined
    ? "+Z"
    : asNonEmptyString(input.build_direction);
  if (!buildDirRaw || !BUILD_DIRECTIONS.includes(buildDirRaw as SlmBuildDirection)) {
    throw new Error(
      `Unsupported build_direction '${buildDirRaw ?? ""}'. Supported: ${
        BUILD_DIRECTIONS.join(", ")
      }.`,
    );
  }
  const buildDirection = buildDirRaw as SlmBuildDirection;

  const bedMm = parseBedMm(input.bed_mm);

  let machineRateEurHr: number | undefined;
  if (input.machine_rate_eur_hr !== undefined) {
    const rate = asFiniteNumber(input.machine_rate_eur_hr);
    if (rate === undefined || rate <= 0) {
      throw new Error("machine_rate_eur_hr must be a positive finite number.");
    }
    machineRateEurHr = rate;
  }

  return {
    stepPath,
    material,
    ...(layerThicknessUm !== undefined ? { layerThicknessUm } : {}),
    batchSize: batchRaw,
    buildDirection,
    ...(bedMm ? { bedMm } : {}),
    ...(machineRateEurHr !== undefined ? { machineRateEurHr } : {}),
  };
}

function runnerOptionsFrom(
  options: McpSlmServerOptions,
  signal?: AbortSignal,
): SlmRunnerOptions {
  return {
    ...(options.pythonBin ? { pythonBin: options.pythonBin } : {}),
    ...(options.analyzerScriptPath ? { analyzerScriptPath: options.analyzerScriptPath } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(signal ? { signal } : {}),
  };
}

/** Create the standalone Level-2 `@mcpview` `mcp-slm` MCP server. */
export function createMcpSlmServer(
  options: McpSlmServerOptions = {},
): McpSlmServerRuntime {
  const app = new McpApp({
    name: "mcp-slm",
    version: MCP_SLM_VERSION,
    transport: "stateless",
    maxConcurrent: 4,
    backpressureStrategy: "queue",
    validateSchema: true,
    instructions: [
      "Standalone native STEP-driven Metal Additive Manufacturing (SLM / DMLS) Build Time, Overhang Support, Nesting & Cost Estimator MCP server (`@casys/mcp-slm`).",
      "Use `slm_estimate_metal_am` / `slm_list_materials` (or Level-2 snippets `estimate_metal_am` / `list_materials` via `list_snippets` / `run_snippet`).",
    ].join(" "),
  });

  const registeredWidgets = registerSlmWidgets(app, options.viewerModuleUrl).registered
    .filter((key) => SLM_WIDGETS.some((widget) => widget.key === key));
  const hasDefaultWidget = registeredWidgets.includes(SLM_DEFAULT_WIDGET.key);
  const declaredViews = slmDeclaredViews().filter((view) => registeredWidgets.includes(view.name));
  const viewerMeta = hasDefaultWidget
    ? { _meta: { ui: { resourceUri: SLM_DEFAULT_WIDGET.uri } } }
    : {};

  app.registerTool(
    {
      name: "slm_estimate_metal_am",
      description:
        "Analyze a real STEP B-Rep geometry file via Gmsh OpenCASCADE surface triangulation and compute Metal PBF (SLM/DMLS) build time (laser scan + recoater), real <45 deg overhang support volume, powder mass (+5% sieve loss), multi-part build-plate nesting (6 mm spacing), thermal distortion risk, 6-line unit cost breakdown, and batch cost curve (N=1, 5, 10, 25, 50).",
      inputSchema: SLM_ESTIMATE_INPUT_SCHEMA,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
      ...viewerMeta,
    },
    async (args, context) => {
      try {
        const req = parseSlmEstimateRequest(args);
        const value = await estimateSlmMetalAm(
          req,
          runnerOptionsFrom(options, context?.request?.signal),
        );
        return {
          content: [{ type: "text", text: JSON.stringify(value) }],
          structuredContent: value as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return toolError("SLM_ESTIMATE_ERROR", errorMessage(error));
      }
    },
  );

  app.registerTool(
    {
      name: "slm_list_materials",
      description:
        "List supported SLM/DMLS metal powder alloys (Ti-6Al-4V, Inconel-718, AlSi10Mg, SS-316L) with physical, thermal, build-rate, and pricing constants plus default EOS M290 bed dimensions.",
      inputSchema: SLM_LIST_MATERIALS_SCHEMA,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    () => {
      const value = listSlmMaterials();
      return {
        content: [{ type: "text", text: JSON.stringify(value) }],
        structuredContent: value as unknown as Record<string, unknown>,
      };
    },
  );

  registerSnippetProvider(app, {
    runAnnotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
      idempotentHint: true,
    },
    ...(hasDefaultWidget ? { runResourceUri: SLM_DEFAULT_WIDGET.uri } : {}),
    snippets: [
      {
        name: "estimate_metal_am",
        description:
          "Measure a real STEP file via Gmsh OpenCASCADE and estimate SLM/DMLS metal powder-bed fusion build time, overhangs, nesting, thermal distortion risk, and batch unit cost.",
        inputSchema: SLM_ESTIMATE_INPUT_SCHEMA,
        async run(input, context) {
          try {
            const req = parseSlmEstimateRequest(input);
            const value = await estimateSlmMetalAm(
              req,
              runnerOptionsFrom(options, context?.request?.signal),
            );
            return {
              content: [{ type: "text", text: JSON.stringify(value) }],
              structuredContent: { value },
              _meta: {
                ...(hasDefaultWidget ? { ui: { resourceUri: SLM_DEFAULT_WIDGET.uri } } : {}),
                ...(declaredViews.length > 0 ? { [SLM_VIEWS_META_KEY]: declaredViews } : {}),
                "io.casys/provenance": value.provenance,
                "io.casys/engine": value.engine,
                "io.casys/step-sha256": value.stepSha256,
              },
            };
          } catch (error) {
            return toolError("SLM_ESTIMATE_ERROR", errorMessage(error));
          }
        },
      },
      {
        name: "list_materials",
        description:
          "List supported SLM/DMLS metal powder alloys with physical, build-rate, thermal distortion, service temperature, and cost constants.",
        inputSchema: SLM_LIST_MATERIALS_SCHEMA,
        run() {
          const value = listSlmMaterials();
          return {
            content: [{ type: "text", text: JSON.stringify(value) }],
            structuredContent: { value },
            _meta: {
              "io.casys/provenance": value.provenance,
              "io.casys/engine": value.engine,
            },
          };
        },
      },
    ],
  });

  // Warm up Gmsh version detection asynchronously without blocking startup
  void detectGmshVersion(runnerOptionsFrom(options));

  return { app, registeredWidgets, hasDefaultWidget };
}
