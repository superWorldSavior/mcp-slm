/**
 * CLI entrypoint for `@casys/mcp-slm` supporting `--stdio` and stateless
 * Streamable HTTP (`POST /mcp`, `GET /health`, optional `MCP_BEARER_TOKEN`).
 *
 * @module
 */

import process from "node:process";
import { parseArgs } from "node:util";
import { serveFetch } from "./src/platform.ts";
import { detectGmshVersion } from "./src/slm-estimator.ts";
import { createMcpSlmServer, MCP_SLM_VERSION } from "./src/server.ts";

function constantTimeEquals(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i]! ^ bBytes[i]!;
  }
  return diff === 0;
}

function isAuthorizedBearer(request: Request, expectedToken: string): boolean {
  const header = request.headers.get("authorization");
  if (!header) return false;
  const match = header.match(/^Bearer\s+(.+)$/iu);
  if (!match?.[1]) return false;
  return constantTimeEquals(match[1].trim(), expectedToken);
}

/**
 * Start the `@casys/mcp-slm` MCP server from CLI arguments.
 *
 * Supports `--stdio` for stdio transport, or HTTP on `--hostname` / `--port`
 * (defaults `127.0.0.1:3033`, honoring `HOST`, `PORT`, and `MCP_BEARER_TOKEN`).
 */
export async function startMcpSlmCli(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  const { values: args } = parseArgs({
    args: [...argv],
    strict: false,
    options: {
      stdio: { type: "boolean" },
      help: { type: "boolean" },
      port: { type: "string", default: process.env.PORT ?? "3033" },
      hostname: { type: "string", default: process.env.HOST ?? "127.0.0.1" },
      "python-bin": { type: "string" },
    },
  });

  if (args.help) {
    console.log(
      [
        `Casys @casys/mcp-slm v${MCP_SLM_VERSION}`,
        "Usage:",
        "  deno run ... server.ts --stdio",
        "  deno run ... server.ts [--port=3033] [--hostname=127.0.0.1] [--python-bin=python3]",
        "",
        "Environment:",
        "  HOST, PORT          Default HTTP bind address (127.0.0.1:3033)",
        "  MCP_BEARER_TOKEN    Optional static Bearer token enforced on /mcp",
      ].join("\n"),
    );
    return;
  }

  const pythonBin = args["python-bin"] ? String(args["python-bin"]) : undefined;
  const { app, registeredWidgets, hasDefaultWidget } = createMcpSlmServer({
    ...(pythonBin ? { pythonBin } : {}),
    viewerModuleUrl: import.meta.url,
  });
  if (!hasDefaultWidget) {
    console.error("[mcp-slm] Widgets are not built; run `deno task build:ui`.");
  }

  if (args.stdio) {
    await app.start();
    return;
  }

  const hostname = String(args.hostname);
  const port = Number(args.port);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Invalid port: ${args.port}`);
  }

  const bearerToken = process.env.MCP_BEARER_TOKEN?.trim() || undefined;
  const isLoopback = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  if (!isLoopback && !bearerToken) {
    console.error(
      `[mcp-slm] [WARN] Binding to non-loopback host ${hostname} without MCP_BEARER_TOKEN.`,
    );
  }

  const gmshVersion = await detectGmshVersion({
    ...(pythonBin ? { pythonBin } : {}),
  });
  const handler = await app.getFetchHandler({ maxBodyBytes: 8 * 1024 * 1024 });

  const server = await serveFetch(
    { hostname, port },
    async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      if (url.pathname === "/mcp") {
        if (bearerToken && !isAuthorizedBearer(request, bearerToken)) {
          return Response.json(
            { error: "Unauthorized: valid Bearer token required on /mcp." },
            { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
          );
        }
        return await handler(request);
      }
      if (url.pathname === "/health" && request.method === "GET") {
        return Response.json({
          status: "ok",
          service: "mcp-slm",
          version: MCP_SLM_VERSION,
          gmshVersion,
          engine: "gmsh-occ-slm/1.0",
          tools: app.getToolNames(),
          snippets: ["estimate_metal_am", "list_materials"],
          widgets: registeredWidgets,
          authEnabled: Boolean(bearerToken),
        });
      }
      return new Response("Not Found", { status: 404 });
    },
  );

  console.error(
    `[mcp-slm] v${MCP_SLM_VERSION} listening on http://${hostname}:${port}/mcp (Gmsh ${gmshVersion}; tools: ${
      app.getToolNames().join(", ")
    })`,
  );

  await server.finished;
}

if (import.meta.main) {
  await startMcpSlmCli();
}
