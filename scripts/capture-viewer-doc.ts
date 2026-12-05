/// <reference lib="deno.ns" />

/**
 * Capture docs/assets/<widget>.png for every widget from the committed viewer
 * bundles through a documentation host, so the README images are reproducible:
 * same recorded tool result, same handshake, same viewport, headless Chrome.
 *
 * Usage: deno task capture:docs
 *   CHROME_BIN  headless-capable Chrome binary (default: local Chrome / shell)
 *   FFMPEG_BIN  optional ffmpeg; when found the PNG is re-encoded losslessly
 */

import { dirname, fromFileUrl, join } from "@std/path";
import { SLM_WIDGETS } from "../src/widgets.ts";

const root = dirname(dirname(fromFileUrl(import.meta.url)));
const resultPath = join(root, "docs/fixtures/lug-bracket.ti64.n10.result.json");
const WIDTH = 760;
/** Window height per widget, tuned so each frame ends where its content ends. */
const HEIGHTS: Record<string, number> = {
  "slm-verdict": 258,
  "cost-breakdown": 494,
  "thermal-distortion": 602,
  "batch-cost-curve": 412,
};
/** Chrome and ffmpeg both finish in seconds; a deadline keeps a stuck one from hanging. */
const TOOL_DEADLINE_MS = 60_000;

await Deno.stat(resultPath).catch(() => {
  throw new Error("CAPTURE_INPUT_MISSING docs/fixtures/lug-bracket.ti64.n10.result.json");
});
const toolResult: unknown = JSON.parse(await Deno.readTextFile(resultPath));

const viewers = new Map<string, string>();
for (const widget of SLM_WIDGETS) {
  const bundle = join(root, "src/ui/dist", widget.key, "index.html");
  viewers.set(
    widget.key,
    await Deno.readTextFile(bundle).catch(() => {
      throw new Error(`CAPTURE_INPUT_MISSING ${bundle} — run deno task build:ui first`);
    }),
  );
}

let resolvePort!: (port: number) => void;
const listening = new Promise<number>((resolve) => resolvePort = resolve);
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen: ({ port }) => resolvePort(port) },
  (request) => {
    const { pathname } = new URL(request.url);
    const html = { headers: { "content-type": "text/html; charset=utf-8" } };
    const viewer = pathname.match(/^\/viewer\/([a-z-]+)$/)?.[1];
    if (viewer && viewers.has(viewer)) return new Response(viewers.get(viewer), html);
    const host = pathname.match(/^\/host\/([a-z-]+)$/)?.[1];
    if (host && viewers.has(host)) return new Response(hostHtml(host), html);
    return new Response("Not found", { status: 404 });
  },
);

const port = await listening;
const temporaryDirectory = await Deno.makeTempDir({ prefix: "mcp-slm-doc-capture-" });
try {
  await Deno.mkdir(join(root, "docs/assets"), { recursive: true });
  const chrome = await findExecutable([
    Deno.env.get("CHROME_BIN"),
    "/opt/homebrew/bin/chrome-headless-shell",
    "/usr/local/bin/chrome-headless-shell",
    "/usr/bin/chrome-headless-shell",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ], "CHROME_BIN");
  const ffmpeg = await findExecutable([
    Deno.env.get("FFMPEG_BIN"),
    "/opt/homebrew/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "/usr/bin/ffmpeg",
  ]).catch(() => undefined);

  for (const widget of SLM_WIDGETS) {
    const raw = join(temporaryDirectory, `${widget.key}.png`);
    const output = join(root, "docs/assets", `${widget.key}.png`);
    await run(chrome, [
      "--headless=new",
      "--disable-background-networking",
      // The sandboxed App frame must share the page's renderer, or the
      // handshake escapes the virtual-time budget.
      "--disable-features=IsolateSandboxedIframes",
      "--disable-gpu",
      "--force-color-profile=srgb",
      "--force-device-scale-factor=2",
      "--hide-scrollbars",
      // Locale-sensitive formatting must not follow the capturing machine.
      "--lang=en-US",
      "--run-all-compositor-stages-before-draw",
      "--timeout=8000",
      "--virtual-time-budget=8000",
      `--window-size=${WIDTH},${HEIGHTS[widget.key] ?? 560}`,
      `--screenshot=${raw}`,
      `http://127.0.0.1:${port}/host/${widget.key}`,
    ]);
    if (ffmpeg) {
      await run(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        raw,
        "-compression_level",
        "9",
        "-pred",
        "mixed",
        output,
      ]);
    } else {
      await Deno.copyFile(raw, output);
    }
    const { size } = await Deno.stat(output);
    console.log(`[capture:docs] wrote ${output} (${(size / 1024).toFixed(1)} KiB)`);
  }
} finally {
  await server.shutdown();
  await Deno.remove(temporaryDirectory, { recursive: true });
}

/** A minimal MCP Apps host: answers ui/initialize and delivers the recorded tool result. */
function hostHtml(key: string): string {
  const serialized = JSON.stringify(toolResult).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>mcp-slm ${key}</title>
    <style>
      html, body { margin: 0; background: #ffffff; overflow: hidden; }
      iframe { display: block; width: 100%; height: 100vh; border: 0; }
    </style>
  </head>
  <body>
    <iframe id="viewer" sandbox="allow-scripts" src="/viewer/${key}" title="${key}"></iframe>
    <script>
      const result = ${serialized};
      const frame = document.getElementById("viewer");
      window.addEventListener("message", (event) => {
        if (event.source !== frame.contentWindow || !event.data || event.data.jsonrpc !== "2.0") return;
        const message = event.data;
        const post = (value) => frame.contentWindow.postMessage(value, "*");
        if (message.method === "ui/initialize") {
          post({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: "2026-01-26",
              hostInfo: { name: "mcp-slm-doc-capture-host", version: "1.0.0" },
              hostCapabilities: {},
              hostContext: {
                theme: "light",
                displayMode: "inline",
                availableDisplayModes: ["inline"],
                locale: "en-US",
                platform: "web",
                containerDimensions: { width: ${WIDTH} },
              },
            },
          });
          return;
        }
        if (message.method === "ui/notifications/initialized") {
          post({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: result });
          return;
        }
        if (Object.prototype.hasOwnProperty.call(message, "id")) {
          post({ jsonrpc: "2.0", id: message.id, result: {} });
        }
      });
    </script>
  </body>
</html>`;
}

async function findExecutable(
  candidates: readonly (string | undefined)[],
  variable = "FFMPEG_BIN",
): Promise<string> {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if ((await Deno.stat(candidate)).isFile) return candidate;
    } catch {
      // Try the next documented local executable.
    }
  }
  throw new Error(`CAPTURE_TOOL_MISSING set ${variable} to a local executable`);
}

async function run(command: string, args: readonly string[]): Promise<void> {
  const result = await new Deno.Command(command, {
    args: [...args],
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(TOOL_DEADLINE_MS),
  }).output();
  if (result.success) return;
  throw new Error(
    `${command} failed (${result.code}): ${new TextDecoder().decode(result.stderr).trim()}`,
  );
}
