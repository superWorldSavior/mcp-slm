import type { SlmEstimateResult } from "../../../../types.ts";
import { basename, el, fmtEur, fmtNum, mountSlmWidget } from "../mcp-app-client.ts";

function renderCostBreakdown(root: HTMLElement, est: SlmEstimateResult): void {
  const shell = el("div", "slm-shell");

  const header = el("div", "slm-header");
  const titleWrap = el("div");
  titleWrap.append(
    el("h3", "slm-title", `SLM Cost Breakdown — ${est.material} (N=${est.batchSize})`),
    el(
      "div",
      "slm-sub",
      `${basename(est.stepPath)} · €${est.machineRateEurHr}/hr · ${est.partsPerPlate} parts/plate`,
    ),
  );
  header.append(titleWrap, el("span", "pill pill--mono", fmtEur(est.unitCostEur)));
  shell.append(header);

  const cb = est.costBreakdown;
  const rows: readonly { label: string; value: number; color: string; detail: string }[] = [
    {
      label: "Metal powder (+5% sieve loss)",
      value: cb.powderEur,
      color: "var(--c-powder)",
      detail: `${
        fmtNum(est.powderConsumedKg * 1000, 1)
      } g @ €${est.materialSpec.powderCostEurKg}/kg`,
    },
    {
      label: "Laser machine time",
      value: cb.laserMachineEur,
      color: "var(--c-laser)",
      detail: `${fmtNum(est.machineTimePerPartHr, 2)} hr/part (scan ${
        fmtNum(est.laserScanTimePerPartHr, 2)
      } hr)`,
    },
    {
      label: `Inert gas (${est.materialSpec.inertGas})`,
      value: cb.inertGasEur,
      color: "var(--c-gas)",
      detail: `Chamber purge + flow @ €${est.materialSpec.inertGasCostEurM3}/m³`,
    },
    {
      label: `Stress-relief heat treat (${est.materialSpec.stressReliefTempC}°C)`,
      value: cb.stressReliefEur,
      color: "var(--c-heat)",
      detail:
        `€${est.materialSpec.stressReliefCostEurPerRun}/run amortized across N=${est.batchSize}`,
    },
    {
      label: "Wire-EDM plate cut-off",
      value: cb.wireEdmEur,
      color: "var(--c-edm)",
      detail: `Plate setup + €${est.materialSpec.wireEdmCutRateEurCm2}/cm² cut cross-section`,
    },
    {
      label: "Manual support removal",
      value: cb.supportRemovalEur,
      color: "var(--c-support)",
      detail: `${fmtNum(est.supportRemovalTimePerPartMin, 1)} min/part @ €65/hr`,
    },
  ];

  // Stacked proportional bar
  const total = Math.max(0.01, cb.unitCostEur);
  const bar = el("div", "stack-bar");
  for (const r of rows) {
    const pct = (r.value / total) * 100;
    if (pct <= 0) continue;
    const seg = el("div", "stack-seg");
    seg.style.width = `${pct.toFixed(2)}%`;
    seg.style.background = r.color;
    seg.title = `${r.label}: ${fmtEur(r.value)} (${pct.toFixed(1)}%)`;
    bar.append(seg);
  }
  shell.append(bar);

  // Cost table
  const costWrap = el("div", "table-wrap");
  const costTable = el("table", "slm-table");
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  hr.append(
    el("th", undefined, "Cost component"),
    el("th", undefined, "Driver"),
    el("th", "num", "Share"),
    el("th", "num", "EUR / part"),
  );
  thead.append(hr);
  costTable.append(thead);

  const tbody = document.createElement("tbody");
  for (const r of rows) {
    const tr = document.createElement("tr");
    const nameTd = document.createElement("td");
    const dot = el("span", "dot");
    dot.style.background = r.color;
    dot.style.marginRight = "6px";
    nameTd.append(dot, document.createTextNode(r.label));
    tr.append(
      nameTd,
      el("td", undefined, r.detail),
      el("td", "num", `${((r.value / total) * 100).toFixed(1)}%`),
      el("td", "num", fmtEur(r.value)),
    );
    tbody.append(tr);
  }
  const totalTr = document.createElement("tr");
  totalTr.className = "is-total";
  totalTr.append(
    el("td", undefined, "Total unit cost"),
    el("td", undefined, `Batch N=${est.batchSize} · ${est.platesNeeded} build plate(s)`),
    el("td", "num", "100.0%"),
    el("td", "num", fmtEur(cb.unitCostEur)),
  );
  tbody.append(totalTr);
  costTable.append(tbody);
  costWrap.append(costTable);
  shell.append(costWrap);

  // Measured B-Rep & mesh geometry card
  const geomCard = el("div", "detail-card");
  geomCard.append(el("strong", undefined, "Measured Gmsh OpenCASCADE B-Rep & Surface Mesh"));
  const grid = el("div", "detail-grid");
  const addKv = (k: string, v: string) => {
    const kv = el("div", "kv");
    kv.append(el("span", "kv-k", k), el("span", "kv-v", v));
    grid.append(kv);
  };
  addKv("Part volume", `${fmtNum(est.partVolumeCm3, 2)} cm³`);
  addKv("Support volume", `${fmtNum(est.supportVolumeCm3, 2)} cm³`);
  addKv("Surface area", `${fmtNum(est.surfaceAreaCm2, 1)} cm²`);
  addKv("Projected XY shadow", `${fmtNum(est.projectedFootprintCm2, 1)} cm²`);
  addKv("Overhang area (<45°)", `${fmtNum(est.overhangAreaCm2, 1)} cm²`);
  addKv(
    "Bounding box",
    `${fmtNum(est.geometry.bboxMm.x, 1)}×${fmtNum(est.geometry.bboxMm.y, 1)}×${
      fmtNum(est.geometry.bboxMm.z, 1)
    } mm`,
  );
  addKv("B-Rep faces / tris", `${est.geometry.faces.total} / ${est.geometry.triangleCount}`);
  addKv("Buy-to-fly (powder)", `${fmtNum(est.buyToFlyRatio, 2)}:1`);
  geomCard.append(grid);
  shell.append(geomCard);

  const foot = el("div", "footer-meta");
  foot.append(
    el("span", undefined, `gmsh: ${est.geometry.gmshVersion}`),
    el("span", undefined, `step: ${est.stepSha256.slice(0, 12)}`),
  );
  shell.append(foot);

  root.replaceChildren(shell);
}

mountSlmWidget("cost-breakdown", renderCostBreakdown);
