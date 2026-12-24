/**
 * The map in a real browser against the real stack: real API, worker,
 * database and live feeds. Every test fails on an uncaught page error, and
 * each leaves screenshots in test-results-live/screenshots/ for people to
 * look at (CI uploads them).
 *
 * OpenSky may rate-limit a shared CI runner, so aircraft can be zero; USGS
 * always has earthquakes from the past week, so those are what the tests
 * wait for.
 */
import { expect, test, type Page } from "@playwright/test";

const SHOTS = "test-results-live/screenshots";
const map = (page: Page) => page.getByTestId("map");

function failOnPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function openWithData(page: Page) {
  await page.goto("/");
  // The worker's first USGS poll stores the week's earthquakes.
  await expect(map(page)).not.toHaveAttribute("data-earthquake-count", "0", { timeout: 90_000 });
  await expect(page.getByTestId("status")).toHaveAttribute("data-status", "ok", {
    timeout: 30_000,
  });
}

test("loads real earthquakes and aircraft from the API, with the live feed on", async ({
  page,
}, info) => {
  const errors = failOnPageErrors(page);
  await openWithData(page);
  // The WebSocket to the API opens and the feed switches from polling to live.
  await expect(page.getByTestId("status")).toHaveAttribute("data-mode", "live", {
    timeout: 30_000,
  });
  const quakes = await map(page).getAttribute("data-earthquake-count");
  const aircraft = await map(page).getAttribute("data-aircraft-count");
  info.annotations.push({
    type: "data",
    description: `${quakes} earthquakes, ${aircraft} aircraft`,
  });
  await page.waitForTimeout(4000); // let tiles and layers settle for the picture
  await page.screenshot({ path: `${SHOTS}/1-live-map.png` });
  expect(errors).toEqual([]);
});

test("switches earthquakes to heatmap and hexagons", async ({ page }) => {
  const errors = failOnPageErrors(page);
  await openWithData(page);
  const layers = page.getByRole("group", { name: "Layers" });
  const quakeView = layers.getByRole("combobox", { name: "Earthquake view" });
  await quakeView.selectOption({ label: "Heatmap" });
  await expect(map(page)).toHaveAttribute("data-earthquake-mode", "heatmap");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/2-earthquake-heatmap.png` });
  await quakeView.selectOption({ label: "Hexagons" });
  await expect(map(page)).toHaveAttribute("data-earthquake-mode", "hexagons");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/3-earthquake-hexagons.png` });
  expect(errors).toEqual([]);
});

test("opens playback over the last hour of stored points", async ({ page }) => {
  const errors = failOnPageErrors(page);
  await openWithData(page);
  await page.getByRole("button", { name: "Playback" }).click();
  await expect(map(page)).toHaveAttribute("data-view", "playback", { timeout: 30_000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/4-playback.png` });
  expect(errors).toEqual([]);
});
