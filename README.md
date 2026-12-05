# @casys/mcp-slm

[![JSR](https://jsr.io/badges/@casys/mcp-slm)](https://jsr.io/@casys/mcp-slm)
[![npm](https://img.shields.io/npm/v/@casys/mcp-slm?logo=npm&color=cb3837)](https://www.npmjs.com/package/@casys/mcp-slm)
[![CI](https://github.com/superWorldSavior/mcp-slm/actions/workflows/ci.yml/badge.svg)](https://github.com/superWorldSavior/mcp-slm/actions/workflows/ci.yml)
[![MCP](https://img.shields.io/badge/MCP-server-1f6feb?logo=modelcontextprotocol&logoColor=white)](https://modelcontextprotocol.io)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Let an AI agent estimate what it takes to print a metal part by selective laser melting (SLM, also
called DMLS). Give it a STEP file and an alloy. It measures the real B-Rep geometry with
[Gmsh](https://gmsh.info) (OpenCASCADE kernel) and returns build time, support volume, parts per
build plate, a thermal distortion risk score and a six-line unit cost, with a batch cost curve.

<p align="center">
  <img src="docs/assets/slm-verdict.png" alt="SLM verdict: unit cost, build time, parts per plate, mass, overhang and distortion risk" width="100%"><br>
  <sub><b>slm-verdict</b> — qualification verdict with unit cost, build time, parts per plate, mass and risks</sub>
</p>

> Built on [@mcpview](https://github.com/mcpview/mcpview), the MCP server framework with interactive
> views.

<p align="center">
  <img src="docs/assets/cost-breakdown.png" alt="Cost breakdown table with a stacked share bar and measured geometry" width="100%"><br>
  <sub><b>cost-breakdown</b> — six cost lines with their share, plus the measured geometry</sub>
</p>

<p align="center">
  <img src="docs/assets/thermal-distortion.png" alt="Thermal distortion gauge and qualification gates table" width="100%"><br>
  <sub><b>thermal-distortion</b> — distortion risk gauge and pass/warn gates</sub>
</p>

<p align="center">
  <img src="docs/assets/batch-cost-curve.png" alt="Unit cost curve for batch sizes 1 to 50" width="100%"><br>
  <sub><b>batch-cost-curve</b> — unit cost for N = 1, 5, 10, 25 and 50 parts</sub>
</p>

The images show one real `slm_estimate_metal_am` run on 2026-12-05 (Gmsh 4.12.1, engine
`gmsh-occ-slm/1.0`): the STEP file
[`docs/fixtures/lug-bracket.step`](docs/fixtures/lug-bracket.step), made from
[`docs/fixtures/lug-bracket.py`](docs/fixtures/lug-bracket.py) with build123d, in Ti-6Al-4V, batch
of 10. The recorded result is
[`docs/fixtures/lug-bracket.ti64.n10.result.json`](docs/fixtures/lug-bracket.ti64.n10.result.json).
`deno task capture:docs` regenerates the images from that file and the built view bundles, without
Gmsh.

## At a glance

- Measures volume, surface area, bounding box, face topology, projected build-plate footprint and
  the area of surfaces overhanging by more than 45 degrees, along `+Z` (default), `-Z`, `+X`, `-X`,
  `+Y` or `-Y`.
- Four alloys: `Ti-6Al-4V`, `Inconel-718`, `AlSi10Mg`, `SS-316L`, each with density, powder price,
  laser build rate, layer thickness, stress-relief temperature and a distortion susceptibility
  index.
- Default build envelope of 250 x 250 x 325 mm (EOS M290 class), overridable. Checks the part in
  both XY orientations and nests several parts per plate with 6 mm spacing.
- Estimates support volume (base plinth plus overhang shadow) and powder mass, with 5 % sieve and
  spatter loss.
- Unit cost in EUR from six lines: powder, laser machine time, inert gas, stress-relief heat
  treatment, wire-EDM cut-off and support removal.
- Qualification gates and an analytical thermal distortion score with mitigations.

Limits. This is a pre-sizing estimate, not a build simulation:

- Minimum wall thickness and trapped-powder channels are not verified.
- No thermomechanical residual-stress simulation is run.
- Surface finish, post-machining, HIP and inspection costs are excluded.
- Microstructure, porosity and fatigue allowables need witness-coupon testing.
- Alloy prices, build rates and the machine rate are built-in defaults (the machine rate can be
  overridden with `machine_rate_eur_hr`).

Every result lists these in a `notChecked` field.

## Quick start

Requirements: [Deno](https://deno.com) 2.9 or Node 20+, and Python 3 with the `gmsh` and `numpy`
modules (Gmsh 4.12 is the tested version). The container image below bundles all of it.

Published package, run with Deno:

```json
{
  "mcpServers": {
    "slm": {
      "command": "deno",
      "args": ["run", "-A", "jsr:@casys/mcp-slm@0.1.0/server", "--stdio"]
    }
  }
}
```

Published package, run with Node:

```json
{
  "mcpServers": {
    "slm": {
      "command": "npx",
      "args": ["-y", "@casys/mcp-slm", "--stdio"]
    }
  }
}
```

Container image, mounting the folder that holds your STEP files at `/inputs` (the release workflow
builds it as `ghcr.io/superworldsavior/mcp-slm`):

```bash
docker run -d --name mcp-slm -p 127.0.0.1:3033:3033 \
  -v /path/to/step-files:/inputs:ro \
  ghcr.io/superworldsavior/mcp-slm:0.1.0
curl http://127.0.0.1:3033/health
```

The MCP endpoint is then `http://127.0.0.1:3033/mcp`. `step_path` is a path inside the container,
for example `/inputs/part.step`.

From a source checkout:

```bash
deno task build:ui
deno task serve        # http://127.0.0.1:3033/mcp, health at /health
deno task serve:stdio  # stdio transport
```

To build the image yourself: `docker build -t casys-mcp-slm:0.1.0 .`

## Tools

| Tool                    | What it does                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `slm_estimate_metal_am` | Measures a STEP file and returns build time, supports, nesting, thermal distortion risk, qualification gates, six-line unit cost and a batch cost curve (N = 1, 5, 10, 25, 50) |
| `slm_list_materials`    | Lists the supported alloys with their physical, thermal, build-rate and price constants, and the default build envelope                                                        |
| `list_snippets`         | Code Mode: lists the snippets `estimate_metal_am` and `list_materials`                                                                                                         |
| `run_snippet`           | Code Mode: runs one of those snippets; the result declares every viewer below in `_meta["io.mcpview/views"]`                                                                   |

`slm_estimate_metal_am` takes `step_path` and `material` (required), and optionally
`layer_thickness_um` (15 to 120), `batch_size` (1 to 100000, default 1), `build_direction` (default
`+Z`), `bed_mm` (`{ x, y, z }`) and `machine_rate_eur_hr` (default 95).

## Viewers

| Resource                          | Shows                                                                | Fed by                                                  |
| --------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------- |
| `ui://mcp-slm/slm-verdict`        | Verdict, unit cost, build time, parts per plate, mass, overhang risk | `slm_estimate_metal_am` (default viewer), `run_snippet` |
| `ui://mcp-slm/cost-breakdown`     | Six cost lines with shares, and the measured geometry                | `slm_estimate_metal_am` result, via `run_snippet` views |
| `ui://mcp-slm/thermal-distortion` | Distortion risk gauge, qualification gates, mitigations, scope       | `slm_estimate_metal_am` result, via `run_snippet` views |
| `ui://mcp-slm/batch-cost-curve`   | Unit cost for N = 1 to 50 with nesting amortization                  | `slm_estimate_metal_am` result, via `run_snippet` views |

The viewers are self-contained HTML files with no runtime dependencies. They follow the host's light
or dark theme.

## Configuration

| Name                 | Where             | Default     | Meaning                                         |
| -------------------- | ----------------- | ----------- | ----------------------------------------------- |
| `--stdio`            | flag              | off         | Use the stdio transport instead of HTTP         |
| `--port`, `PORT`     | flag, environment | `3033`      | HTTP port                                       |
| `--hostname`, `HOST` | flag, environment | `127.0.0.1` | HTTP bind address                               |
| `--python-bin`       | flag              | `python3`   | Python interpreter that has `gmsh` and `numpy`  |
| `MCP_BEARER_TOKEN`   | environment       | unset       | Static Bearer token required on `/mcp` when set |

## Security and trust boundary

- The server reads the STEP file at the path the agent gives and runs a Python subprocess with Gmsh
  on it. Only expose it to agents you trust with read access to those paths, and mount STEP folders
  read-only in the container.
- The HTTP server binds to `127.0.0.1` by default. Binding elsewhere without `MCP_BEARER_TOKEN`
  prints a warning. With the token set, `/mcp` answers 401 without a valid `Authorization: Bearer`
  header; `/health` stays open.
- The container runs Deno with read access limited to `/app`, `/inputs` and `/tmp`, write access
  limited to `/tmp`, and network access limited to its own port.
- Each result carries the SHA-256 of the STEP file it measured.

## Development

```bash
deno task build:ui        # rebuild the four view bundles in src/ui/dist
deno task test            # unit and server tests (the analyzer is stubbed)
deno task ci:check        # fmt, check, lint, test, bundle check
deno task capture:docs    # regenerate docs/assets/*.png from docs/fixtures
```

`deno task capture:docs` needs a local Google Chrome (or set `CHROME_BIN`). It uses `ffmpeg` to
recompress the PNGs when one is installed.

## License

[MIT](LICENSE)
