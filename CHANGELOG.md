# Changelog

## 0.1.0 - 2026-12-04

### Added

- Gmsh OpenCASCADE STEP B-Rep and coarse surface triangulation analyzer (`src/analyze_step.py`)
  measuring volume, surface area, bounding box, face counts, true 2D projected build-plate
  footprint, and elevated `< 45°` overhang area/shadow volume along any cardinal build axis.
- Metal Powder-Bed Fusion (SLM/DMLS) engineering estimator (`src/slm-estimator.ts`) for `Ti-6Al-4V`,
  `Inconel-718`, `AlSi10Mg`, and `SS-316L` with EOS M290 envelope & 6 mm nesting, support & 5%
  sieve-loss powder accounting, laser + recoater build time, 6-line EUR cost breakdown, batch cost
  curve (`N = 1, 5, 10, 25, 50`), thermal distortion index, and explicit `notChecked` provenance
  boundaries.
- Standalone Level-2 `@mcpview` MCP server (`src/server.ts`, `server.ts`, port `3033`) exposing
  `slm_estimate_metal_am` / `estimate_metal_am` and `slm_list_materials` / `list_materials`.
- 4 self-contained zero-dependency native MCP App widgets (`slm-verdict`, `cost-breakdown`,
  `thermal-distortion`, `batch-cost-curve`).
- Runtime-neutral Deno/Node platform layer (`src/platform.ts`), npm bundle script
  (`scripts/build-node.sh`), `Dockerfile` (`ubuntu:24.04` + `gmsh` + `python3-gmsh` +
  `denoland/deno:2.9.6`, full `MCP_AUTH_*` env allowlist), and GitHub Actions CI + JSR OIDC publish.
