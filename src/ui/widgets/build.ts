import { dirname, fromFileUrl, join } from "@std/path";
import { SLM_WIDGETS, type SlmWidgetSpec } from "../../widgets.ts";

const here = dirname(fromFileUrl(import.meta.url));
const DIST = join(here, "..", "dist");

/** Absolute path to the committed single-file HTML bundle of a widget. */
export function versionedWidgetPath(widget: SlmWidgetSpec): string {
  return join(DIST, widget.key, "index.html");
}

/** Bundle one browser widget entry into a standalone zero-dependency HTML document. */
export async function buildWidget(widget: SlmWidgetSpec, output: string): Promise<void> {
  const tempDir = await Deno.makeTempDir({ prefix: `mcp-slm-${widget.key}-` });
  const bundlePath = join(tempDir, "widget.js");
  try {
    const res = await new Deno.Command(Deno.execPath(), {
      args: [
        "bundle",
        "--platform=browser",
        "--minify",
        join(here, "src", "entries", `${widget.key}.ts`),
        "--output",
        bundlePath,
      ],
      stdout: "piped",
      stderr: "piped",
    }).output();
    if (!res.success) {
      throw new Error(new TextDecoder().decode(res.stderr));
    }
    const template = await Deno.readTextFile(join(here, "index.html"));
    const css = await Deno.readTextFile(join(here, "src", "styles.css"));
    const js = await Deno.readTextFile(bundlePath);
    const html = template
      .replace("/* TITLE_PLACEHOLDER */", () => `SLM ${widget.title.toLowerCase()}`)
      .replace("/* STYLES_PLACEHOLDER */", () => css)
      .replace("/* BUNDLE_PLACEHOLDER */", () => js.replaceAll("</script", "<\\/script"));
    await Deno.mkdir(dirname(output), { recursive: true });
    await Deno.writeTextFile(output, html);
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
  console.log(`[mcp-slm widget] wrote ${output}`);
}

/** Build every SLM widget into `outputRoot/<key>/index.html`. */
export async function buildWidgets(outputRoot = DIST): Promise<void> {
  for (const w of SLM_WIDGETS) {
    await buildWidget(w, join(outputRoot, w.key, "index.html"));
  }
}

if (import.meta.main) {
  await buildWidgets();
}
