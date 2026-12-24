/**
 * Plan 14's rendering benchmark: 100,000 aircraft on the map in each view,
 * positions moving four times a second and the camera panning without stop,
 * frame times measured in the page (`/bench`, see components/Bench.tsx).
 *
 * In CI, Chromium draws WebGL in software (SwiftShader, no GPU), so the
 * numbers are far below a laptop's. This test records them for every run
 * (test-results/bench/results.json, uploaded with the e2e artifact) and only
 * fails if a view stops drawing: fewer than 3 frames over the measurement,
 * or a page error. The 30 fps target is for real hardware.
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

const N = 100_000;
const results: Record<string, unknown> = {};

test.describe.configure({ mode: "serial" });

for (const mode of ["points", "heatmap", "hexagons"] as const) {
  test(`${N.toLocaleString()} aircraft as ${mode} keep drawing`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`/bench?n=${N}&mode=${mode}&seconds=5`);
    const bench = page.getByTestId("bench");
    await expect(bench).toHaveAttribute("data-done", "true", { timeout: 100_000 });
    const read = async (name: string) => Number(await bench.getAttribute(`data-${name}`));
    const result = {
      fps: await read("fps"),
      p50Ms: await read("p50-ms"),
      p95Ms: await read("p95-ms"),
      worstMs: await read("worst-ms"),
      frames: await read("frames"),
    };
    results[mode] = result;
    info.annotations.push({ type: "bench", description: `${mode}: ${JSON.stringify(result)}` });
    await page.screenshot({ path: info.outputPath(`bench-${mode}.png`) });
    expect(errors).toEqual([]);
    expect(await bench.getAttribute("data-error")).toBeNull();
    expect(result.frames).toBeGreaterThanOrEqual(3);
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
