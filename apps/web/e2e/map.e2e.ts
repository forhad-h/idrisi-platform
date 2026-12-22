import { expect, test, type Page } from "@playwright/test";

import { CENTER_CALLSIGN, fleet, trpcBody } from "./fixtures";

/** Answers the map's two API queries with the fixture fleet. */
async function mockApi(page: Page, count?: { entities: number; tracks: number }) {
  const aircraft = fleet(Date.now());
  await page.route("http://api.idrisi.test/trpc/entities.list**", async (route) => {
    if (count) count.entities += 1;
    await route.fulfill({ contentType: "application/json", body: trpcBody(aircraft) });
  });
  await page.route("http://api.idrisi.test/trpc/tracks.recent**", async (route) => {
    if (count) count.tracks += 1;
    await route.fulfill({ contentType: "application/json", body: trpcBody([]) });
  });
  await page.route("http://api.idrisi.test/trpc/geofences.list**", async (route) => {
    await route.fulfill({ contentType: "application/json", body: trpcBody([]) });
  });
  return aircraft;
}

const map = (page: Page) => page.getByTestId("map");

test("the web app's health check answers", async ({ request }) => {
  const res = await request.get("/api/healthz");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ status: "ok" });
});

test.describe("with the basemap host blocked", () => {
  test.beforeEach(async ({ page }) => {
    // Deterministic: no tile server. The map falls back to a plain background.
    await page.route("https://tiles.openfreemap.org/**", (route) => route.abort());
  });

  test("renders more than 100 aircraft from the API and polls for updates", async ({ page }) => {
    const count = { entities: 0, tracks: 0 };
    const aircraft = await mockApi(page, count);
    expect(aircraft.length).toBeGreaterThan(1000);
    await page.goto("/");
    await expect(map(page)).toHaveAttribute("data-aircraft-count", String(aircraft.length));
    await expect(page.getByTestId("aircraft-count")).toHaveText(
      `${aircraft.length} aircraft on the map`,
    );
    await expect(page.getByTestId("status")).toHaveAttribute("data-status", "ok");
    await expect(page.getByText("Basemap unavailable")).toBeVisible();
    // No live feed in this test (nothing answers the WebSocket): one poll a second.
    await expect.poll(() => count.tracks, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
  });

  test("a pushed position shows up within 2 s, with no polling while live", async ({ page }) => {
    const count = { entities: 0, tracks: 0 };
    const aircraft = await mockApi(page, count);
    let send: ((message: string) => void) | null = null;
    await page.routeWebSocket("ws://api.idrisi.test/ws/tracks", (ws) => {
      send = (message) => ws.send(message);
    });
    await page.goto("/");
    await expect(map(page)).toHaveAttribute("data-aircraft-count", String(aircraft.length));
    await expect(page.getByTestId("status")).toHaveAttribute("data-mode", "live");

    // Connected: one catch-up read, then no more polling for points.
    const polls = count.tracks;
    await page.waitForTimeout(3000);
    expect(count.tracks).toBe(polls);

    const id = "00000000-0000-4000-8000-999999999999";
    const ts = new Date().toISOString();
    if (!send) throw new Error("live feed not connected");
    (send as (message: string) => void)(
      JSON.stringify({
        type: "tracks",
        points: [
          {
            entity_id: id,
            ts,
            geom: { type: "Point", coordinates: [-73.9, 40.75] },
            altitude_m: 3000,
            velocity_mps: 120,
            heading_deg: 90,
            accuracy_m: null,
            h3_cell: null,
            source: "opensky",
          },
        ],
      }),
    );
    await expect(map(page)).toHaveAttribute("data-aircraft-count", String(aircraft.length + 1), {
      timeout: 2000,
    });
  });

  test("clicking an aircraft opens its details", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-status", "ok");
    const box = await map(page).boundingBox();
    if (!box) throw new Error("map not laid out");
    // The fixture puts one aircraft at the map's centre. Retry until deck.gl has drawn it.
    const details = page.getByTestId("aircraft-details");
    await expect(async () => {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(details).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await expect(details.getByRole("heading")).toHaveText(CENTER_CALLSIGN);
    await expect(details).toContainText("35,000 ft");
    await expect(details).toContainText("United States");
    await details.getByRole("button", { name: "Close" }).click();
    await expect(details).toBeHidden();
  });

  test("draws a geofence, saves it and counts the aircraft inside", async ({ page }) => {
    const aircraft = await mockApi(page);
    const saved: unknown[] = [];
    let created: Record<string, unknown> | null = null;
    // Registered after mockApi, so it wins for geofences.list.
    await page.route("http://api.idrisi.test/trpc/geofences.list**", async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: trpcBody(created ? [created] : []),
      });
    });
    await page.route("http://api.idrisi.test/trpc/geofences.create**", async (route) => {
      const input = route.request().postDataJSON() as { name: string; geom: unknown };
      saved.push(input);
      created = {
        id: "11111111-1111-4111-8111-111111111111",
        name: input.name,
        description: null,
        geom: input.geom,
        classification: "UNCLASSIFIED",
        active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        h3_resolution: 7,
        h3_cell_count: 40,
      };
      await route.fulfill({ contentType: "application/json", body: trpcBody(created) });
    });
    await page.goto("/");
    await expect(map(page)).toHaveAttribute("data-aircraft-count", String(aircraft.length));
    const panel = page.getByTestId("geofences");
    await panel.getByRole("button", { name: "Draw geofence" }).click();
    const box = await map(page).boundingBox();
    if (!box) throw new Error("map not laid out");
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    for (const [dx, dy] of [
      [-120, -90],
      [120, -90],
      [120, 90],
      [-120, 90],
    ] as const) {
      await page.mouse.click(cx + dx, cy + dy);
    }
    await expect(panel).toContainText("4 so far");
    await panel.getByLabel("Geofence name").fill("Midtown box");
    await panel.getByRole("button", { name: "Save" }).click();

    const row = panel.getByTestId("geofence");
    await expect(row).toContainText("Midtown box");
    expect(saved).toHaveLength(1);
    const ring = (saved[0] as { geom: { coordinates: number[][][] } }).geom.coordinates[0] ?? [];
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    const inside = Number((await row.getByTestId("geofence-inside").textContent())?.split(" ")[0]);
    expect(inside).toBeGreaterThan(10);
    expect(inside).toBeLessThan(aircraft.length);
  });

  test("says so when the API can't be reached", async ({ page }) => {
    await page.route("http://api.idrisi.test/**", (route) => route.abort());
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-status", "error");
    await expect(page.getByTestId("status")).toContainText("Can't reach the API");
  });
});

test("screenshot with the real basemap", async ({ page }, testInfo) => {
  // A picture for people to look at, not an assertion on the tiles: the
  // basemap host may be unreachable, and then the fallback shows.
  const aircraft = await mockApi(page);
  await page.goto("/");
  await expect(map(page)).toHaveAttribute("data-aircraft-count", String(aircraft.length));
  await page.waitForTimeout(4000);
  await page.screenshot({ path: testInfo.outputPath("live-map.png") });
  await page.screenshot({ path: "test-results/screenshots/live-map.png" });
});
