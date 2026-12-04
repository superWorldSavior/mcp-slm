/**
 * Minimal zero-dependency MCP Apps iframe client for `@casys/mcp-slm` widgets.
 * Handles `ui/initialize`, `ui/notifications/initialized`, `tool-result`,
 * `host-context-changed`, `size-changed`, and `ui/compose/event`.
 */

import type { SlmEstimateResult } from "../../../types.ts";

export interface SlmWidgetContext {
  theme: "light" | "dark";
  width: number;
  emitComposeEvent(event: string, data: Record<string, unknown>): void;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Extract an `SlmEstimateResult` from any MCP `CallToolResult` shape (direct, snippet `{ value }`, or JSON text). */
export function extractEstimate(toolResult: unknown): SlmEstimateResult | null {
  if (!isRecord(toolResult)) return null;
  if (toolResult.isError === true) return null;

  const candidates: unknown[] = [];
  if (isRecord(toolResult.structuredContent)) {
    candidates.push(toolResult.structuredContent);
    if (isRecord(toolResult.structuredContent.value)) {
      candidates.push(toolResult.structuredContent.value);
    }
  }
  candidates.push(toolResult);
  if (Array.isArray(toolResult.content)) {
    for (const item of toolResult.content) {
      if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
        try {
          const parsed = JSON.parse(item.text);
          if (isRecord(parsed)) {
            candidates.push(parsed);
            if (isRecord(parsed.value)) candidates.push(parsed.value);
          }
        } catch {
          // Ignore non-JSON text
        }
      }
    }
  }

  for (const c of candidates) {
    if (
      isRecord(c) &&
      typeof c.material === "string" &&
      typeof c.unitCostEur === "number" &&
      isRecord(c.costBreakdown) &&
      Array.isArray(c.batchCostCurve)
    ) {
      return c as unknown as SlmEstimateResult;
    }
  }
  return null;
}

export function fmtEur(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `€${value.toFixed(2)}`;
}

export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000) return value.toFixed(0);
  if (Math.abs(value) >= 100) return value.toFixed(1);
  return Number(value.toFixed(digits)).toString();
}

export function basename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountSlmWidget(
  widgetName: string,
  render: (root: HTMLElement, estimate: SlmEstimateResult, ctx: SlmWidgetContext) => void,
): void {
  const root = document.getElementById("root");
  if (!root) return;

  let currentEstimate: SlmEstimateResult | null = null;
  let nextReqId = 1;
  const ctx: SlmWidgetContext = {
    theme: globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    width: globalThis.innerWidth || 520,
    emitComposeEvent(event: string, data: Record<string, unknown>) {
      globalThis.parent?.postMessage(
        {
          jsonrpc: "2.0",
          id: `slm-ev-${nextReqId++}`,
          method: "ui/compose/event",
          params: { event, data },
        },
        "*",
      );
    },
  };

  function applyTheme(theme: "light" | "dark") {
    ctx.theme = theme;
    document.documentElement.dataset.theme = theme;
  }

  function postHeight() {
    const height = Math.ceil(root!.scrollHeight || document.body.scrollHeight || 220);
    globalThis.parent?.postMessage(
      {
        jsonrpc: "2.0",
        method: "ui/notifications/size-changed",
        params: { height: Math.max(120, height) },
      },
      "*",
    );
  }

  function rerender() {
    if (!currentEstimate) {
      const shell = el("div", "slm-shell");
      shell.append(el("div", "notice", `Waiting for SLM metal AM estimate (${widgetName})…`));
      root!.replaceChildren(shell);
      root!.setAttribute("aria-busy", "false");
      postHeight();
      return;
    }
    render(root!, currentEstimate, ctx);
    root!.setAttribute("aria-busy", "false");
    requestAnimationFrame(postHeight);
  }

  applyTheme(ctx.theme);
  rerender();

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => postHeight());
    ro.observe(root);
  }

  globalThis.addEventListener("message", (event: MessageEvent) => {
    const msg = event.data;
    if (!isRecord(msg) || msg.jsonrpc !== "2.0") return;

    if (msg.id === "slm-init" && isRecord(msg.result)) {
      const hc = isRecord(msg.result.hostContext) ? msg.result.hostContext : undefined;
      if (hc?.theme === "dark" || hc?.theme === "light") applyTheme(hc.theme);
      if (isRecord(hc?.containerDimensions) && typeof hc.containerDimensions.width === "number") {
        ctx.width = hc.containerDimensions.width;
      }
      globalThis.parent?.postMessage(
        { jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} },
        "*",
      );
      return;
    }

    if (msg.method === "ui/notifications/host-context-changed" && isRecord(msg.params)) {
      if (msg.params.theme === "dark" || msg.params.theme === "light") {
        applyTheme(msg.params.theme);
      }
      if (
        isRecord(msg.params.containerDimensions) &&
        typeof msg.params.containerDimensions.width === "number"
      ) {
        ctx.width = msg.params.containerDimensions.width;
      }
      rerender();
      return;
    }

    if (msg.method === "ui/notifications/tool-result") {
      const est = extractEstimate(msg.params);
      if (est) {
        currentEstimate = est;
        rerender();
      } else if (isRecord(msg.params) && msg.params.isError === true) {
        const shell = el("div", "slm-shell");
        shell.append(el("div", "notice", "SLM metal AM estimator reported an error."));
        root.replaceChildren(shell);
        postHeight();
      }
    }
  });

  globalThis.parent?.postMessage(
    {
      jsonrpc: "2.0",
      id: "slm-init",
      method: "ui/initialize",
      params: {
        protocolVersion: "2026-01-26",
        appInfo: { name: `mcp-slm/${widgetName}`, version: "0.1.0" },
        appCapabilities: {},
      },
    },
    "*",
  );
}
