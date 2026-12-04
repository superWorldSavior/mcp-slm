/**
 * Widget catalog for `@casys/mcp-slm`: four focused single-reading MCP Apps.
 *
 * Dependency-free so browser widget bundles can import this directly.
 *
 * @module
 */

/** What a widget shows. A widget never mixes kinds. */
export type SlmWidgetKind = "stat" | "table" | "chart";

/** The three widths (CSS pixels) a widget supports, narrowest first. */
export type SlmWidgetWidths = readonly [number, number, number];

/** Static description of one widget. */
export interface SlmWidgetSpec {
  /** Viewer directory name: `src/ui/dist/<key>/index.html`. */
  readonly key: string;
  /** MCP App resource URI served by the server. */
  readonly uri: string;
  readonly kind: SlmWidgetKind;
  /** Short human name, also the panel title on a board. */
  readonly title: string;
  /** What the single reading is, one sentence. */
  readonly description: string;
  /** Widths the host may grant, in CSS pixels. */
  readonly supportedWidths: SlmWidgetWidths;
}

/** Stat: SLM qualification verdict, unit cost, build time, nesting, mass, and overhang risk. */
export const SLM_VERDICT_WIDGET = {
  key: "slm-verdict",
  uri: "ui://mcp-slm/slm-verdict",
  kind: "stat",
  title: "SLM verdict",
  description:
    "Metal AM qualification verdict with unit cost, build time, parts per plate, mass, and overhang risk.",
  supportedWidths: [280, 400, 560],
} as const satisfies SlmWidgetSpec;

/** Table: six-part SLM cost breakdown plus measured Gmsh B-Rep and mesh geometry. */
export const SLM_COST_BREAKDOWN_WIDGET = {
  key: "cost-breakdown",
  uri: "ui://mcp-slm/cost-breakdown",
  kind: "table",
  title: "Cost breakdown",
  description:
    "Powder, laser, inert gas, stress-relief heat treatment, wire-EDM, and support removal costs with measured geometry.",
  supportedWidths: [340, 500, 700],
} as const satisfies SlmWidgetSpec;

/** Table/Chart: qualification gates, overhang ratio, thermal distortion risk, and alloy service limits. */
export const SLM_THERMAL_DISTORTION_WIDGET = {
  key: "thermal-distortion",
  uri: "ui://mcp-slm/thermal-distortion",
  kind: "table",
  title: "Thermal distortion",
  description:
    "SLM qualification gates, overhang ratio, height/aspect thermal distortion risk, alloy service temperature, and not-checked scope.",
  supportedWidths: [340, 500, 700],
} as const satisfies SlmWidgetSpec;

/** Chart: interactive SVG batch unit cost curve with build-plate nesting amortization. */
export const SLM_BATCH_CURVE_WIDGET = {
  key: "batch-cost-curve",
  uri: "ui://mcp-slm/batch-cost-curve",
  kind: "chart",
  title: "Batch cost curve",
  description:
    "Interactive unit cost curve for N = 1, 5, 10, 25, and 50 parts with multi-part build-plate nesting amortization.",
  supportedWidths: [340, 480, 680],
} as const satisfies SlmWidgetSpec;

/** Every widget, in the order a board should offer them. */
export const SLM_WIDGETS = [
  SLM_VERDICT_WIDGET,
  SLM_COST_BREAKDOWN_WIDGET,
  SLM_THERMAL_DISTORTION_WIDGET,
  SLM_BATCH_CURVE_WIDGET,
] as const;

/** Widget shown by tools and by `run_snippet` that do not name a more specific one. */
export const SLM_DEFAULT_WIDGET = SLM_VERDICT_WIDGET;

/** Look a widget up by its viewer key; `undefined` when unknown. */
export function slmWidgetByKey(key: string): SlmWidgetSpec | undefined {
  return SLM_WIDGETS.find((widget) => widget.key === key);
}

/** `_meta` key under which a result declares every widget able to render it. */
export const SLM_VIEWS_META_KEY = "io.mcpview/views";

/** One entry of `_meta["io.mcpview/views"]`: a widget a Code Mode program may select by name. */
export interface SlmDeclaredView {
  readonly name: string;
  readonly resourceUri: string;
  readonly title: string;
  readonly description: string;
  readonly supportedWidths: SlmWidgetWidths;
}

/** Declared views attached to every successful `estimate_metal_am` snippet result. */
export function slmDeclaredViews(): readonly SlmDeclaredView[] {
  return SLM_WIDGETS.map((widget) => ({
    name: widget.key,
    resourceUri: widget.uri,
    title: widget.title,
    description: widget.description,
    supportedWidths: widget.supportedWidths,
  }));
}
