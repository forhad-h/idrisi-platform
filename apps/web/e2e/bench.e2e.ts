/**
 * Plan 14's rendering benchmark: 100,000 aircraft on the map in each view,
 * positions moving four times a second and the camera panning without stop,
 * frame times measured in the page (`/bench`, see components/Bench.tsx).
 *
 * In CI, Chromium draws WebGL in software (SwiftShader, no GPU), so the
 * numbers are far below a laptop's. This test records them for every run
 * (test-results/bench/results.json, uploaded with the e2e artifact) and only
 * fails if a view stops drawing: fewer than 2 frames in 8 seconds,
 * or a page error. The 30 fps target is for real hardware.
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

const N = 100_000;
const results: Record<string, unknown> = {};

test.describe.configure({ mode: "serial" });

// 100,000 in every view (points draw as dots above 20,000), plus 20,000 as
// heading icons, the most the points view draws as icons.
const CASES = [
  { name: "points", mode: "points", n: N },
  { name: "heatmap", mode: "heatmap", n: N },
  { name: "hexagons", mode: "hexagons", n: N },
  { name: "icons-20k", mode: "points", n: 20_000 },
] as const;

for (const { name, mode, n } of CASES) {
  test(`${n.toLocaleString()} aircraft as ${name} keep drawing`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`/bench?n=${n}&mode=${mode}&seconds=8`);
    const bench = page.getByTestId("bench");
    await expect(bench).toHaveAttribute("data-done", "true", { timeout: 100_000 });
    const read = async (attr: string) => Number(await bench.getAttribute(`data-${attr}`));
    const result = {
      fps: await read("fps"),
      p50Ms: await read("p50-ms"),
      p95Ms: await read("p95-ms"),
      worstMs: await read("worst-ms"),
      frames: await read("frames"),
    };
    results[name] = result;
    info.annotations.push({ type: "bench", description: `${name}: ${JSON.stringify(result)}` });
    await page.screenshot({ path: info.outputPath(`bench-${name}.png`) });
    expect(errors).toEqual([]);
    expect(await bench.getAttribute("data-error")).toBeNull();
    expect(result.frames).toBeGreaterThanOrEqual(2);
  });
}

test.afterAll(() => {
  mkdirSync("test-results/bench", { recursive: true });
  writeFileSync(
    "test-results/bench/results.json",
    `${JSON.stringify({ aircraft: N, at: new Date().toISOString(), renderer: "SwiftShader (CI)", results }, null, 2)}\n`,
  );
  console.log(`bench: ${JSON.stringify(results)}`);
});
