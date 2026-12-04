/**
 * Registration of the built MCP App widgets (`ui://mcp-slm/<widget>`, see `widgets.ts`).
 *
 * Each widget is one self-contained HTML file resolved relative to this file:
 * `src/ui/dist/<widget>/index.html` under Deno (checkout or JSR) and
 * `ui-dist/<widget>/index.html` next to the Node bundle.
 *
 * @module
 */

import { readFile } from "node:fs/promises";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { McpApp, RegisterViewersSummary } from "@mcpview/server";
import { SLM_WIDGETS, slmWidgetByKey } from "./widgets.ts";

const DENO_RELATIVE = `./ui/dist/${SLM_WIDGETS[0].key}/index.html`;

function isRemote(path: string): boolean {
  return path.startsWith("https://") || path.startsWith("http://");
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve the anchor module URL for `app.registerViewers`.
 * Under Deno (`src/viewer.ts`), anchor to package-root `server.ts`; in the
 * single-file Node bundle (`bin/mcp-slm.mjs`), use the bundle URL directly.
 */
export function viewerModuleUrl(moduleUrl: string = import.meta.url): string {
  const denoLayout = isRemote(moduleUrl) ||
    isFile(fileURLToPath(new URL(DENO_RELATIVE, moduleUrl)));
  return denoLayout ? new URL("../server.ts", moduleUrl).href : moduleUrl;
}

/** Register every SLM widget resource whose built HTML is present. */
export function registerSlmWidgets(
  app: McpApp,
  moduleUrl: string = viewerModuleUrl(),
): RegisterViewersSummary {
  return app.registerViewers({
    prefix: "mcp-slm",
    viewers: SLM_WIDGETS.map((widget) => widget.key),
    moduleUrl,
    exists: (path) => isRemote(path) || isFile(path),
    readFile: async (path) => {
      if (!isRemote(path)) return await readFile(path, "utf8");
      const response = await fetch(path);
      if (!response.ok) {
        throw new Error(
          `Unable to fetch SLM widget from ${path}: HTTP ${response.status}.`,
        );
      }
      return await response.text();
    },
    humanName: (name) => {
      const title = slmWidgetByKey(name)?.title;
      if (!title) return `SLM ${name}`;
      return title.startsWith("SLM ") ? title : `SLM ${title.toLowerCase()}`;
    },
  });
}
