# `@casys/mcp-slm`

Standalone Layer-4 **Metal Additive Manufacturing (SLM / DMLS)** MCP server for the **Casys Digital
Thread** 4-layer Code Mode stack (`@mcpview/server` + `@mcpview/compose`).

## Capabilities

- **Real STEP B-Rep & surface triangulation analysis (`src/analyze_step.py`)** via Python + Gmsh
  OpenCASCADE: measures exact part volume (cm³), surface area (cm²), axis-aligned bounding box (mm),
  face topology, true 2D projected build-plate footprint (cm²), and elevated `< 45°` overhang
  triangle area relative to the selected build direction (`+Z` default, or
  `-Z`/`+X`/`-X`/`+Y`/`-Y`).
- **Metal Powder-Bed Fusion (SLM/DMLS) engineering estimator (`src/slm-estimator.ts`)**:
  - Alloys: `Ti-6Al-4V`, `Inconel-718`, `AlSi10Mg`, `SS-316L` with density, powder pricing,
    volumetric laser build rate, standard layer thickness, stress-relief furnace temperature,
    thermal distortion susceptibility index, and max continuous service temperature.
  - Industrial EOS M290 default build envelope (`250 × 250 × 325 mm`, overridable) with 90° XY
    rotation check and multi-part build-plate nesting (`6 mm` spacing).
  - Support volume estimation (base wire-EDM plinth + elevated overhang shadow fill), powder mass +
    support mass + `5%` unrecoverable sieve/spatter loss.
  - Six-component unit cost breakdown (€): powder, laser machine time (scan + recoater + setup),
    inert gas (Argon / Nitrogen), stress-relief heat treatment, wire-EDM plate cut-off, and manual
    support removal, across batch sizes `N = 1, 5, 10, 25, 50`.
  - Qualification gates, analytical thermal distortion risk score, and explicit `notChecked` scope
    boundaries (`provenance: "upstream-mcp"`, `engine: "gmsh-occ-slm/1.0"`, `stepSha256`).
- **4 self-contained native `@mcpview` widgets** (`ui://mcp-slm/slm-verdict`, `cost-breakdown`,
  `thermal-distortion`, `batch-cost-curve`), zero npm dependencies.

## Tools & Level-2 Code Mode Snippets

| MCP Tool                | Code Mode Snippet   | Role                                                                |
| ----------------------- | ------------------- | ------------------------------------------------------------------- |
| `slm_estimate_metal_am` | `estimate_metal_am` | Analyze STEP geometry and compute SLM build time, nesting, and cost |
| `slm_list_materials`    | `list_materials`    | List supported SLM/DMLS alloys, physical constants, and bed default |

## Quick start

```bash
deno task build:ui
deno task ci:check
deno task serve   # http://127.0.0.1:3033/mcp
```

## Docker

```bash
docker build -t casys-mcp-slm:0.1.0 .
docker run -d --name casys-mcp-slm -p 127.0.0.1:3033:3033 \
  -v /path/to/step-exchange:/inputs:ro \
  casys-mcp-slm:0.1.0
curl http://127.0.0.1:3033/health
```
