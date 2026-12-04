import type { SlmEstimateResult } from "../../../../types.ts";
import { basename, el, fmtNum, mountSlmWidget, svgEl } from "../mcp-app-client.ts";

function renderThermalDistortion(root: HTMLElement, est: SlmEstimateResult): void {
  const shell = el("div", "slm-shell");
  const td = est.thermalDistortion;

  const header = el("div", "slm-header");
  const titleWrap = el("div");
  titleWrap.append(
    el("h3", "slm-title", `Thermal Distortion & Qualification — ${est.material}`),
    el(
      "div",
      "slm-sub",
      `${
        basename(est.stepPath)
      } · ${est.buildDirection} · H=${td.buildHeightMm} mm · aspect ${td.aspectRatio}:1`,
    ),
  );
  const pillClass = td.level === "high"
    ? "pill pill--fail"
    : td.level === "moderate"
    ? "pill pill--warn"
    : "pill pill--ok";
  header.append(titleWrap, el("span", pillClass, `DISTORTION: ${td.level.toUpperCase()}`));
  shell.append(header);

  // Horizontal SVG thermal distortion risk meter
  const meterWrap = el("div", "chart-wrap");
  const W = 500;
  const H = 64;
  const svg = svgEl("svg", {
    class: "slm-svg",
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": `Thermal distortion risk score ${Math.round(td.score * 100)} percent`,
  });
  const barX = 12;
  const barY = 20;
  const barW = W - 24;
  const barH = 14;
  // Low (0..45%), Moderate (45..68%), High (68..100%)
  svg.append(
    svgEl("rect", {
      x: barX,
      y: barY,
      width: barW * 0.45,
      height: barH,
      rx: 4,
      fill: "var(--ok)",
      "fill-opacity": 0.25,
    }),
    svgEl("rect", {
      x: barX + barW * 0.45,
      y: barY,
      width: barW * 0.23,
      height: barH,
      fill: "var(--warn)",
      "fill-opacity": 0.28,
    }),
    svgEl("rect", {
      x: barX + barW * 0.68,
      y: barY,
      width: barW * 0.32,
      height: barH,
      rx: 4,
      fill: "var(--fail)",
      "fill-opacity": 0.25,
    }),
    svgEl("rect", {
      x: barX,
      y: barY,
      width: barW,
      height: barH,
      rx: 4,
      fill: "none",
      stroke: "var(--border)",
    }),
  );
  const markerX = barX + Math.max(0, Math.min(1, td.score)) * barW;
  const markerColor = td.level === "high"
    ? "var(--fail)"
    : td.level === "moderate"
    ? "var(--warn)"
    : "var(--ok)";
  svg.append(
    svgEl("line", {
      x1: markerX,
      y1: barY - 5,
      x2: markerX,
      y2: barY + barH + 5,
      stroke: markerColor,
      "stroke-width": 3,
      "stroke-linecap": "round",
    }),
    svgEl(
      "text",
      {
        x: Math.max(barX + 24, Math.min(W - 44, markerX)),
        y: 12,
        fill: markerColor,
        "font-size": 11,
        "font-weight": 700,
        "text-anchor": "middle",
        "font-family": "var(--font-mono)",
      },
      `${Math.round(td.score * 100)}%`,
    ),
    svgEl(
      "text",
      { x: barX, y: 52, fill: "var(--muted)", "font-size": 10 },
      "Low (<45%)",
    ),
    svgEl(
      "text",
      {
        x: barX + barW * 0.56,
        y: 52,
        fill: "var(--muted)",
        "font-size": 10,
        "text-anchor": "middle",
      },
      "Moderate (45–68%)",
    ),
    svgEl(
      "text",
      { x: barX + barW, y: 52, fill: "var(--muted)", "font-size": 10, "text-anchor": "end" },
      "High (>68%)",
    ),
  );
  meterWrap.append(svg);
  shell.append(meterWrap);

  // Thermal & alloy KPI row
  const kpis = el("div", "kpi-grid");
  const addKpi = (label: string, val: string, hint: string) => {
    const card = el("div", "kpi-card");
    card.append(
      el("div", "kpi-label", label),
      el("div", "kpi-val", val),
      el("div", "kpi-hint", hint),
    );
    kpis.append(card);
  };
  addKpi("Alloy index", fmtNum(td.alloyDistortionIndex, 2), `${est.material} susceptibility`);
  addKpi(
    "Overhang ratio",
    `${fmtNum(td.overhangRatio * 100, 1)}%`,
    `${fmtNum(est.overhangAreaCm2, 1)} cm² <45°`,
  );
  addKpi(
    "Max service temp",
    `${td.maxContinuousServiceTempC} °C`,
    `Stress relief: ${td.stressReliefTempC} °C`,
  );
  addKpi("Aspect ratio", `${fmtNum(td.aspectRatio, 2)}:1`, `Build height ${td.buildHeightMm} mm`);
  shell.append(kpis);

  // Qualification gates table
  const wrap = el("div", "table-wrap");
  const table = el("table", "slm-table");
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  hr.append(
    el("th", undefined, "Gate"),
    el("th", undefined, "Status"),
    el("th", undefined, "Measured"),
    el("th", undefined, "Limit"),
    el("th", undefined, "Detail"),
  );
  thead.append(hr);
  table.append(thead);

  const tbody = document.createElement("tbody");
  for (const ch of est.checks) {
    const tr = document.createElement("tr");
    const statusTd = document.createElement("td");
    const cls = ch.status === "pass"
      ? "pill pill--ok"
      : ch.status === "warn"
      ? "pill pill--warn"
      : "pill pill--fail";
    statusTd.append(el("span", cls, ch.status.toUpperCase()));
    tr.append(
      el("td", undefined, ch.label),
      statusTd,
      el("td", "mono", ch.measured),
      el("td", "mono", ch.limit),
      el("td", undefined, ch.detail),
    );
    tbody.append(tr);
  }
  table.append(tbody);
  wrap.append(table);
  shell.append(wrap);

  // Mitigations & explicit notChecked scope
  if (td.mitigations.length > 0) {
    const mitCard = el("div", "detail-card");
    mitCard.append(el("strong", undefined, "Recommended process mitigations"));
    const ul = el("ul", "notes-list");
    for (const m of td.mitigations) ul.append(el("li", undefined, m));
    mitCard.append(ul);
    shell.append(mitCard);
  }

  if (est.notChecked.length > 0) {
    const ncCard = el("div", "detail-card");
    ncCard.append(el("strong", undefined, "Not checked (explicit scope boundary)"));
    const ul = el("ul", "notes-list");
    for (const item of est.notChecked) ul.append(el("li", undefined, item));
    ncCard.append(ul);
    shell.append(ncCard);
  }

  root.replaceChildren(shell);
}

mountSlmWidget("thermal-distortion", renderThermalDistortion);
