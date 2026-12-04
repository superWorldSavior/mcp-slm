import type { SlmBatchCostPoint, SlmEstimateResult } from "../../../../types.ts";
import {
  basename,
  el,
  fmtEur,
  fmtNum,
  mountSlmWidget,
  type SlmWidgetContext,
  svgEl,
} from "../mcp-app-client.ts";

let selectedBatchSize: number | null = null;

function renderBatchCurve(
  root: HTMLElement,
  est: SlmEstimateResult,
  ctx: SlmWidgetContext,
): void {
  const shell = el("div", "slm-shell");
  const pts = est.batchCostCurve;

  const header = el("div", "slm-header");
  const titleWrap = el("div");
  titleWrap.append(
    el("h3", "slm-title", `SLM Batch Cost Curve — ${est.material}`),
    el(
      "div",
      "slm-sub",
      `${basename(est.stepPath)} · ${est.partsPerPlate} parts/plate (6 mm spacing) · N=1..50`,
    ),
  );

  const first = pts[0];
  const last = pts[pts.length - 1];
  const dropPct = first && last && first.unitCostEur > 0
    ? ((first.unitCostEur - last.unitCostEur) / first.unitCostEur) * 100
    : 0;
  header.append(
    titleWrap,
    el("span", "pill pill--ok", `-${dropPct.toFixed(0)}% at N=${last?.batchSize ?? 50}`),
  );
  shell.append(header);

  if (pts.length === 0) {
    shell.append(el("div", "notice", "No batch cost curve data available."));
    root.replaceChildren(shell);
    return;
  }

  const activePoint: SlmBatchCostPoint = pts.find((p) => p.batchSize === selectedBatchSize) ??
    pts.find((p) => p.batchSize === est.batchSize) ??
    pts[0]!;
  selectedBatchSize = activePoint.batchSize;

  // Interactive SVG line/area chart
  const W = 520;
  const H = 240;
  const pad = { top: 24, right: 26, bottom: 42, left: 66 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const costs = pts.map((p) => p.unitCostEur);
  const yMaxRaw = Math.max(...costs);
  const yMinRaw = Math.min(...costs);
  const yMin = Math.max(0, yMinRaw * 0.85);
  const yMax = yMaxRaw * 1.1;

  const sx = (idx: number) =>
    pts.length <= 1 ? pad.left + plotW / 2 : pad.left + (idx / (pts.length - 1)) * plotW;
  const sy = (cost: number) => pad.top + plotH - ((cost - yMin) / (yMax - yMin || 1)) * plotH;

  const chartWrap = el("div", "chart-wrap");
  const svg = svgEl("svg", {
    class: "slm-svg",
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": `SLM batch unit cost curve for ${est.material}`,
  });

  // Horizontal gridlines & Y ticks
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const gy = pad.top + plotH - t * plotH;
    const val = yMin + t * (yMax - yMin);
    svg.append(
      svgEl("line", {
        x1: pad.left,
        y1: gy,
        x2: pad.left + plotW,
        y2: gy,
        stroke: "var(--border)",
        "stroke-dasharray": "3 3",
      }),
      svgEl(
        "text",
        {
          x: pad.left - 8,
          y: gy + 3,
          fill: "var(--muted)",
          "font-size": 10,
          "text-anchor": "end",
          "font-family": "var(--font-mono)",
        },
        `€${Math.round(val)}`,
      ),
    );
  }

  // Plot frame & axis labels
  svg.append(
    svgEl("rect", {
      x: pad.left,
      y: pad.top,
      width: plotW,
      height: plotH,
      fill: "none",
      stroke: "var(--border)",
    }),
    svgEl(
      "text",
      {
        x: pad.left + plotW / 2,
        y: H - 6,
        fill: "var(--text)",
        "font-size": 11,
        "font-weight": 600,
        "text-anchor": "middle",
      },
      "Batch size N (multi-part build-plate nesting)",
    ),
    svgEl(
      "text",
      {
        x: 15,
        y: pad.top + plotH / 2,
        fill: "var(--text)",
        "font-size": 11,
        "font-weight": 600,
        "text-anchor": "middle",
        transform: `rotate(-90 15 ${pad.top + plotH / 2})`,
      },
      "Unit cost (EUR)",
    ),
  );

  // Polyline & shaded area
  const linePts = pts.map((p, idx) => `${sx(idx).toFixed(1)},${sy(p.unitCostEur).toFixed(1)}`);
  const areaPts = [
    `${sx(0).toFixed(1)},${(pad.top + plotH).toFixed(1)}`,
    ...linePts,
    `${sx(pts.length - 1).toFixed(1)},${(pad.top + plotH).toFixed(1)}`,
  ].join(" ");
  svg.append(
    svgEl("polygon", {
      points: areaPts,
      fill: "var(--accent)",
      "fill-opacity": 0.12,
    }),
    svgEl("polyline", {
      points: linePts.join(" "),
      fill: "none",
      stroke: "var(--accent)",
      "stroke-width": 2.4,
    }),
  );

  // Clickable batch points + X ticks
  pts.forEach((p, idx) => {
    const cx = sx(idx);
    const cy = sy(p.unitCostEur);
    const isSel = p.batchSize === activePoint.batchSize;

    svg.append(
      svgEl(
        "text",
        {
          x: cx,
          y: pad.top + plotH + 16,
          fill: isSel ? "var(--accent)" : "var(--muted)",
          "font-size": 10,
          "font-weight": isSel ? 700 : 500,
          "text-anchor": "middle",
          "font-family": "var(--font-mono)",
        },
        `N=${p.batchSize}`,
      ),
    );

    const g = svgEl("g", { style: "cursor:pointer" });
    g.append(
      svgEl("circle", {
        cx,
        cy,
        r: isSel ? 7.5 : 5.5,
        fill: isSel ? "var(--ok)" : "var(--accent)",
        stroke: "var(--bg)",
        "stroke-width": 2,
      }),
      svgEl(
        "text",
        {
          x: cx,
          y: cy - 11,
          fill: "var(--text)",
          "font-size": 10,
          "font-weight": isSel ? 700 : 500,
          "text-anchor": "middle",
          "font-family": "var(--font-mono)",
        },
        `€${Math.round(p.unitCostEur)}`,
      ),
      svgEl(
        "title",
        {},
        `N=${p.batchSize}: ${fmtEur(p.unitCostEur)}/part · ${p.platesNeeded} plate(s) · ${
          fmtNum(p.machineTimePerPartHr, 2)
        } hr/part`,
      ),
    );
    g.addEventListener("click", () => {
      selectedBatchSize = p.batchSize;
      ctx.emitComposeEvent("batch.selected", {
        stepPath: est.stepPath,
        material: est.material,
        batchSize: p.batchSize,
        unitCostEur: p.unitCostEur,
        platesNeeded: p.platesNeeded,
        partsPerPlate: p.partsPerPlate,
      });
      renderBatchCurve(root, est, ctx);
    });
    svg.append(g);
  });

  chartWrap.append(svg);
  shell.append(chartWrap);

  // Active batch detail inspector
  const detail = el("div", "detail-card");
  const dHead = el("div", "slm-header");
  dHead.append(
    el("strong", undefined, `Batch N = ${activePoint.batchSize} — Nesting & Amortization`),
    el("span", "pill pill--ok", `${fmtEur(activePoint.unitCostEur)} / part`),
  );
  detail.append(dHead);

  const grid = el("div", "detail-grid");
  const addKv = (k: string, v: string) => {
    const kv = el("div", "kv");
    kv.append(el("span", "kv-k", k), el("span", "kv-v", v));
    grid.append(kv);
  };
  addKv("Plates needed", `${activePoint.platesNeeded} (${activePoint.avgPartsPerPlate} avg/plate)`);
  addKv("Machine time / part", `${fmtNum(activePoint.machineTimePerPartHr, 2)} hr`);
  addKv("Full plate run", `${fmtNum(activePoint.plateBuildTimeHr, 1)} hr`);
  addKv("Powder / part", fmtEur(activePoint.costBreakdown.powderEur));
  addKv("Laser + recoater / part", fmtEur(activePoint.costBreakdown.laserMachineEur));
  addKv("Stress relief / part", fmtEur(activePoint.costBreakdown.stressReliefEur));
  detail.append(grid);
  shell.append(detail);

  root.replaceChildren(shell);
}

mountSlmWidget("batch-cost-curve", renderBatchCurve);
