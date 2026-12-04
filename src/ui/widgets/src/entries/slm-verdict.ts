import type { SlmEstimateResult } from "../../../../types.ts";
import { basename, el, fmtEur, fmtNum, mountSlmWidget } from "../mcp-app-client.ts";

function renderSlmVerdict(root: HTMLElement, est: SlmEstimateResult): void {
  const shell = el("div", "slm-shell");

  const header = el("div", "slm-header");
  const titleWrap = el("div");
  titleWrap.append(
    el("h3", "slm-title", `${basename(est.stepPath)} — ${est.material}`),
    el(
      "div",
      "slm-sub",
      `${est.buildDirection} · ${est.layerThicknessUm} µm · N=${est.batchSize} · ${est.bedMm.x}×${est.bedMm.y}×${est.bedMm.z} mm`,
    ),
  );
  const pills = el("div", "slm-pills");
  pills.append(
    el(
      "span",
      est.slmQualified ? "pill pill--ok" : "pill pill--fail",
      est.slmQualified ? "SLM QUALIFIED" : "OUT OF ENVELOPE",
    ),
    el("span", "pill pill--mono", est.provenance),
  );
  header.append(titleWrap, pills);
  shell.append(header);

  const kpis = el("div", "kpi-grid");
  const addKpi = (label: string, val: string, hint: string, color?: string) => {
    const card = el("div", "kpi-card");
    card.append(el("div", "kpi-label", label));
    const v = el("div", "kpi-val", val);
    if (color) v.style.color = color;
    card.append(v, el("div", "kpi-hint", hint));
    kpis.append(card);
  };

  addKpi(
    "Unit cost",
    fmtEur(est.unitCostEur),
    `Batch N=${est.batchSize} (${est.platesNeeded} plate${est.platesNeeded === 1 ? "" : "s"})`,
    "var(--accent)",
  );
  addKpi(
    "Build time / part",
    `${fmtNum(est.machineTimePerPartHr, 2)} hr`,
    `Plate run: ${fmtNum(est.singlePlateBuildTimeHr, 1)} hr (${est.layerCount} layers)`,
  );
  addKpi(
    "Parts / plate",
    est.fitsBuildEnvelope ? String(est.partsPerPlate) : "0",
    est.fitsBuildEnvelope
      ? `${fmtNum(est.plateUtilizationRatio * 100, 1)}% XY shadow fill`
      : "Exceeds SLM bed",
    est.fitsBuildEnvelope ? "var(--ok)" : "var(--fail)",
  );
  addKpi(
    "Part mass",
    `${fmtNum(est.partMassKg * 1000, 1)} g`,
    `+${fmtNum(est.supportMassKg * 1000, 1)} g supp · BtF ${fmtNum(est.buyToFlyRatio, 2)}:1`,
  );
  const ovPct = est.overhangRatio * 100;
  addKpi(
    "Overhang (<45°)",
    `${fmtNum(ovPct, 1)}%`,
    `${fmtNum(est.overhangAreaCm2, 1)} cm² · ${fmtNum(est.supportVolumeCm3, 1)} cm³ supp`,
    ovPct > 20 ? "var(--warn)" : "var(--ok)",
  );
  const distColor = est.thermalDistortion.level === "high"
    ? "var(--fail)"
    : est.thermalDistortion.level === "moderate"
    ? "var(--warn)"
    : "var(--ok)";
  addKpi(
    "Distortion risk",
    est.thermalDistortion.level.toUpperCase(),
    `Score ${
      fmtNum(est.thermalDistortion.score * 100, 0)
    }% · SR ${est.materialSpec.stressReliefTempC}°C`,
    distColor,
  );
  shell.append(kpis);

  if (est.qualificationNotes.length > 0) {
    const noteCard = el("div", "detail-card");
    noteCard.append(el("strong", undefined, "Qualification summary"));
    const ul = el("ul", "notes-list");
    for (const note of est.qualificationNotes) {
      ul.append(el("li", undefined, note));
    }
    noteCard.append(ul);
    shell.append(noteCard);
  }

  const foot = el("div", "footer-meta");
  foot.append(
    el("span", undefined, `engine: ${est.engine}`),
    el("span", undefined, `step: ${est.stepSha256.slice(0, 12)}`),
  );
  shell.append(foot);

  root.replaceChildren(shell);
}

mountSlmWidget("slm-verdict", renderSlmVerdict);
