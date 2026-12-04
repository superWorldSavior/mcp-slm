import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { isNotFound, runProcess } from "../src/platform.ts";
import { createMcpSlmServer, type McpSlmServerOptions } from "../src/server.ts";
import { SLM_DEFAULT_WIDGET, SLM_VIEWS_META_KEY, SLM_WIDGETS } from "../src/widgets.ts";

const PROTOCOL = "2026-07-28";

async function rpc(
  method: string,
  params: Record<string, unknown>,
  name?: string,
  options: McpSlmServerOptions = {},
) {
  const { app } = createMcpSlmServer(options);
  const handler = await app.getFetchHandler();
  const response = await handler(
    new Request("http://127.0.0.1:3033/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL,
        "Mcp-Method": method,
        ...(name ? { "Mcp-Name": name } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
  );
  assertEquals(response.status, 200);
  return await response.json();
}

type ToolWithUi = { name: string; _meta?: { ui?: { resourceUri?: string } } };

Deno.test("mcp-slm registers all 4 native widgets, 2 tools, and 2 Level-2 snippets", async () => {
  const { registeredWidgets, hasDefaultWidget } = createMcpSlmServer();
  assertEquals(registeredWidgets, SLM_WIDGETS.map((w) => w.key));
  assertEquals(hasDefaultWidget, true);

  const listedTools = await rpc("tools/list", {});
  const tools = listedTools.result.tools as ToolWithUi[];
  const estTool = tools.find((t) => t.name === "slm_estimate_metal_am");
  const matTool = tools.find((t) => t.name === "slm_list_materials");
  const runSnippet = tools.find((t) => t.name === "run_snippet");
  assert(estTool, "slm_estimate_metal_am must be registered");
  assert(matTool, "slm_list_materials must be registered");
  assertEquals(estTool._meta?.ui?.resourceUri, SLM_DEFAULT_WIDGET.uri);
  assertEquals(runSnippet?._meta?.ui?.resourceUri, SLM_DEFAULT_WIDGET.uri);

  const listedSnippets = await rpc(
    "tools/call",
    { name: "list_snippets", arguments: {} },
    "list_snippets",
  );
  const snippetNames = (listedSnippets.result.structuredContent.snippets as { name: string }[]).map(
    (s) => s.name,
  );
  assertEquals(snippetNames.sort(), ["estimate_metal_am", "list_materials"]);
});

Deno.test("resources/list and resources/read serve every built SLM widget HTML", async () => {
  const listBody = await rpc("resources/list", {});
  const uris = (listBody.result.resources as { uri: string }[]).map((r) => r.uri);
  for (const w of SLM_WIDGETS) {
    assert(uris.includes(w.uri), `Missing widget resource ${w.uri}`);
    const readBody = await rpc("resources/read", { uri: w.uri }, w.uri);
    const content = readBody.result.contents[0];
    assertEquals(content.uri, w.uri);
    assert(content.mimeType.startsWith("text/html"));
    assertStringIncludes(content.text, '<main id="root"');
    assertStringIncludes(content.text, "ui/initialize");
  }
});

Deno.test("slm_list_materials tool and list_materials snippet return all 4 alloys", async () => {
  const direct = await rpc(
    "tools/call",
    { name: "slm_list_materials", arguments: {} },
    "slm_list_materials",
  );
  assert(direct.result.isError !== true);
  assertEquals(direct.result.structuredContent.materials.length, 4);
  assertEquals(direct.result.structuredContent.provenance, "upstream-mcp");

  const snippet = await rpc(
    "tools/call",
    { name: "run_snippet", arguments: { name: "list_materials", input: {} } },
    "run_snippet",
  );
  assert(snippet.result.isError !== true);
  assertEquals(snippet.result.structuredContent.value.materials.length, 4);
  assertEquals(snippet.result._meta["io.casys/engine"], "gmsh-occ-slm/1.0");
});

Deno.test("run_snippet(estimate_metal_am) executes analyzer, declares all 4 views, and preserves provenance", async () => {
  const dir = await Deno.makeTempDir({ prefix: "mcp-slm-stub-" });
  try {
    const stubAnalyzer = `${dir}/analyze_step.py`;
    await Deno.writeTextFile(
      stubAnalyzer,
      `import json, sys
print(json.dumps({
  "stepPath": sys.argv[1],
  "stepSha256": "cd" * 32,
  "gmshVersion": "stub-4.12",
  "buildDirection": sys.argv[2] if len(sys.argv) > 2 else "+Z",
  "overhangAngleDeg": 45.0,
  "solidCount": 1,
  "partVolumeMm3": 42000.0,
  "meshSignedVolumeMm3": 41950.0,
  "surfaceAreaMm2": 29500.0,
  "meshSurfaceAreaMm2": 29480.0,
  "triangleCount": 1400,
  "bboxMm": {"x": 85.0, "y": 85.0, "z": 68.0},
  "plateFootprintMm": {"x": 85.0, "y": 85.0},
  "buildHeightMm": 68.0,
  "bboxFootprintMm2": 7225.0,
  "projectedFootprintMm2": 3950.0,
  "bottomContactAreaMm2": 1200.0,
  "overhangAreaMm2": 4100.0,
  "severeOverhangAreaMm2": 1100.0,
  "totalDownfacingAreaMm2": 5300.0,
  "overhangProjectedAreaMm2": 3200.0,
  "meanOverhangHeightMm": 30.0,
  "rawSupportShadowVolumeMm3": 96000.0,
  "overhangRatio": 4100.0 / 29480.0,
  "faces": {"total": 18, "byType": {"Plane": 6, "Cylinder": 8, "Cone": 4}}
}))
`,
    );

    const body = await rpc(
      "tools/call",
      {
        name: "run_snippet",
        arguments: {
          name: "estimate_metal_am",
          input: {
            step_path: "/inputs/nozzle-heatshield-v6.step",
            material: "Ti-6Al-4V",
            batch_size: 10,
          },
        },
      },
      "run_snippet",
      { analyzerScriptPath: stubAnalyzer },
    );

    const res = body.result;
    assert(res.isError !== true, JSON.stringify(res));
    const val = res.structuredContent.value;
    assertEquals(val.slmQualified, true);
    assertEquals(val.material, "Ti-6Al-4V");
    assertEquals(val.batchSize, 10);
    assertEquals(val.provenance, "upstream-mcp");
    assertEquals(val.engine, "gmsh-occ-slm/1.0");
    assertEquals(res._meta.ui.resourceUri, SLM_DEFAULT_WIDGET.uri);
    assertEquals(res._meta["io.casys/provenance"], "upstream-mcp");
    assertEquals(res._meta["io.casys/engine"], "gmsh-occ-slm/1.0");
    assertEquals(res._meta["io.casys/step-sha256"], "cd".repeat(32));
    assertEquals(res._meta[SLM_VIEWS_META_KEY].length, SLM_WIDGETS.length);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("runtime-neutral runProcess handles exit code, abort SIGKILL, and missing binary", async () => {
  const ok = await runProcess("sh", { args: ["-c", "cat; exit 2"], stdin: "slm" });
  assertEquals(ok.code, 2);
  assertEquals(new TextDecoder().decode(ok.stdout), "slm");

  const abortErr = await assertRejects(() =>
    runProcess("sleep", { args: ["5"], signal: AbortSignal.timeout(100) })
  );
  assertEquals((abortErr as Error).name, "AbortError");

  const missingErr = await assertRejects(() => runProcess("casys-no-such-binary-slm-xyz"));
  assert(isNotFound(missingErr));
});
