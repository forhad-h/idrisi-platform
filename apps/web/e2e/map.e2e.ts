import { expect, test, type Page } from "@playwright/test";
import type { EntitySummary } from "@idrisi/shared";

import { CENTER_CALLSIGN, fleet, quakes, trpcBody } from "./fixtures";

/** Answers the map's two API queries with the fixture fleet. */
async function mockApi(page: Page, count?: { entities: number; tracks: number }) {
  const aircraft = fleet(Date.now());
  await page.route("http://api.idrisi.test/trpc/entities.list**", async (route) => {
    const input = new URL(route.request().url()).searchParams.get("input") ?? "{}";
    if ((JSON.parse(input) as { entityType?: string }).entityType === "earthquake") {
      await route.fulfill({ contentType: "application/json", body: trpcBody(quakes(Date.now())) });
      return;
    }
    if (count) count.entities += 1;
    // Like the API (Plan 16): the SECRET aircraft only for roles cleared to it.
    const role = route.request().headers()["x-idrisi-role"] ?? "analyst";
    const cleared = role === "operator" || role === "admin";
    await route.fulfill({
      contentType: "application/json",
      body: trpcBody(cleared ? [...aircraft, secretAircraft(Date.now())] : aircraft),
    });
  });
  await page.route("http://api.idrisi.test/trpc/tracks.recent**", async (route) => {
    if (count) count.tracks += 1;
    await route.fulfill({ contentType: "application/json", body: trpcBody([]) });
  });
  for (const path of ["geofences.list", "rules.list", "alerts.list"]) {
    await page.route(`http://api.idrisi.test/trpc/${path}**`, async (route) => {
      await route.fulfill({ contentType: "application/json", body: trpcBody([]) });
    });
  }
  return aircraft;
}

function secretAircraft(nowMs: number): EntitySummary {
  const first = fleet(nowMs)[0] as EntitySummary;
  const id = "00000000-0000-4000-8000-999999999999";
  return {
    ...first,
    id,
    external_id: "s99999",
    callsign: "SECRET1",
    classification: "SECRET",
    last_track: first.last_track
      ? {
          ...first.last_track,
          entity_id: id,
          geom: { type: "Point", coordinates: [-73.6, 40.9] },
        }
      : null,
  };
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

  test("alert rule on a geofence: an entry shows a toast that can be acknowledged", async ({
    page,
  }) => {
    await mockApi(page);
    const geofence = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "JFK",
      description: null,
      geom: {
        type: "Polygon",
        coordinates: [
          [
            [-73.83, 40.62],
            [-73.74, 40.62],
            [-73.74, 40.67],
            [-73.83, 40.67],
            [-73.83, 40.62],
          ],
        ],
      },
      classification: "UNCLASSIFIED",
      active: true,
      created_at: null,
      updated_at: null,
      h3_resolution: 7,
      h3_cell_count: 40,
    };
    let rules: unknown[] = [];
    const acked: string[] = [];
    await page.route("http://api.idrisi.test/trpc/geofences.list**", (route) =>
      route.fulfill({ contentType: "application/json", body: trpcBody([geofence]) }),
    );
    await page.route("http://api.idrisi.test/trpc/rules.list**", (route) =>
      route.fulfill({ contentType: "application/json", body: trpcBody(rules) }),
    );
    await page.route("http://api.idrisi.test/trpc/rules.create**", async (route) => {
      const input = route.request().postDataJSON() as { name: string; geofenceId: string };
      const rule = {
        id: "22222222-2222-4222-8222-222222222222",
        name: input.name,
        geofence_id: input.geofenceId,
        entity_type: "aircraft",
        trigger: "enter",
        severity: "warning",
        channels: ["log"],
        active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      rules = [rule];
      await route.fulfill({ contentType: "application/json", body: trpcBody(rule) });
    });
    await page.route("http://api.idrisi.test/trpc/alerts.acknowledge**", async (route) => {
      const { id } = route.request().postDataJSON() as { id: string };
      acked.push(id);
      await route.fulfill({
        contentType: "application/json",
        body: trpcBody({ id, acknowledged_at: new Date().toISOString() }),
      });
    });
    let send: ((message: string) => void) | null = null;
    await page.routeWebSocket("ws://api.idrisi.test/ws/tracks", (ws) => {
      send = (message) => ws.send(message);
    });

    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-mode", "live");
    const row = page.getByTestId("geofence");
    await expect(row).toContainText("JFK");
    await row.getByRole("button", { name: "Alert on entry" }).click();
    await expect(row.getByRole("button", { name: "Alerting" })).toBeVisible();

    if (!send) throw new Error("live feed not connected");
    (send as (message: string) => void)(
      JSON.stringify({
        type: "alert",
        alert: {
          id: "33333333-3333-4333-8333-333333333333",
          rule_id: "22222222-2222-4222-8222-222222222222",
          entity_id: null,
          geofence_id: geofence.id,
          severity: "warning",
          message: "DAL1234 entered JFK",
          context: null,
          triggered_at: new Date().toISOString(),
          acknowledged_at: null,
        },
      }),
    );
    const toast = page.getByTestId("alert-toast");
    await expect(toast).toContainText("DAL1234 entered JFK");
    await expect(page.getByTestId("alert-count")).toHaveText("1 open alert");
    await toast.getByRole("button", { name: "Acknowledge" }).click();
    await expect(toast).toBeHidden();
    await expect(page.getByTestId("alert-count")).toHaveText("0 open alerts");
    expect(acked).toEqual(["33333333-3333-4333-8333-333333333333"]);
  });

  test("playback: scrubbing to the window's start moves the aircraft back", async ({ page }) => {
    await mockApi(page);
    const now = Date.now();
    const point = (ms: number, lon: number, lat: number) => ({
      entity_id: "00000000-0000-4000-8000-000000000001",
      ts: new Date(ms).toISOString(),
      geom: { type: "Point", coordinates: [lon, lat] },
      altitude_m: 9000,
      velocity_mps: 220,
      heading_deg: 45,
      accuracy_m: null,
      h3_cell: null,
      source: "opensky",
    });
    await page.route("http://api.idrisi.test/trpc/tracks.range**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: trpcBody([point(now - 3_600_000, -74.1, 40.6), point(now - 10_000, -73.8, 40.8)]),
      }),
    );
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-status", "ok");
    await page.getByRole("button", { name: "Playback" }).click();
    const panel = page.getByTestId("playback");
    const slider = panel.getByTestId("playback-time");
    await expect(slider).toBeVisible();
    await expect(map(page)).toHaveAttribute("data-view", "playback");
    await expect(map(page)).toHaveAttribute("data-aircraft-count", "1");
    const start = await map(page).getAttribute("data-first-aircraft");

    await slider.fill(String(await slider.getAttribute("max")));
    await expect(map(page)).not.toHaveAttribute("data-first-aircraft", start ?? "");
    const end = (await map(page).getAttribute("data-first-aircraft")) ?? "";
    expect(end).toBe("-73.8000,40.8000");
    const [startLon] = (start ?? "").split(",").map(Number);
    expect(startLon).toBeLessThan(-74.09);

    await panel.getByRole("button", { name: "Back to live" }).click();
    await expect(map(page)).toHaveAttribute("data-view", "live");
  });

  test("shows the week's earthquakes as their own layer, which can be hidden", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(map(page)).toHaveAttribute("data-earthquake-count", "2");
    const layers = page.getByRole("group", { name: "Layers" });
    await expect(layers).toContainText("Earthquakes (2, past week)");
    await layers.getByLabel(/Earthquakes/).uncheck();
    await expect(map(page)).toHaveAttribute("data-earthquake-count", "0");
    await layers.getByLabel(/Earthquakes/).check();
    await expect(map(page)).toHaveAttribute("data-earthquake-count", "2");
  });

  test("each layer switches between points, heatmap and hexagons", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(map(page)).toHaveAttribute("data-aircraft-count", /\d{3,}/);
    const layers = page.getByRole("group", { name: "Layers" });
    const aircraftView = layers.getByRole("combobox", { name: "Aircraft view" });
    const quakeView = layers.getByRole("combobox", { name: "Earthquake view" });
    await expect(map(page)).toHaveAttribute("data-aircraft-mode", "points");
    for (const [label, mode] of [
      ["Heatmap", "heatmap"],
      ["Hexagons", "hexagons"],
      ["Points", "points"],
    ] as const) {
      await aircraftView.selectOption({ label });
      await expect(map(page)).toHaveAttribute("data-aircraft-mode", mode);
      await quakeView.selectOption({ label });
      await expect(map(page)).toHaveAttribute("data-earthquake-mode", mode);
    }
    // The count is the same whichever way the points are drawn.
    await expect(map(page)).toHaveAttribute("data-earthquake-count", "2");
    await expect(page.locator("canvas").first()).toBeVisible();
  });

  test("view as (dev): an operator sees the SECRET aircraft an analyst doesn't", async ({
    page,
  }) => {
    const aircraft = await mockApi(page);
    await page.goto("/");
    await expect(map(page)).toHaveAttribute("data-aircraft-count", String(aircraft.length));
    const viewAs = page.getByRole("combobox", { name: "View as" });
    await expect(viewAs).toHaveValue("analyst");
    const asOperator = page.waitForRequest(
      (req) =>
        req.url().includes("/trpc/entities.list") && req.headers()["x-idrisi-role"] === "operator",
    );
    await viewAs.selectOption("operator");
    await asOperator;
    await expect(page.getByRole("combobox", { name: "View as" })).toHaveValue("operator");
    await expect(map(page)).toHaveAttribute("data-aircraft-count", String(aircraft.length + 1));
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
