/**
 * The map in a real browser against the real stack: real API, worker,
 * database and live feeds. Every test fails on an uncaught page error, and
 * each leaves screenshots in test-results-live/screenshots/ for people to
 * look at (CI uploads them).
 *
 * Sign-in (Plan 16) is real too: the map sends the browser to the stack's
 * development Keycloak (infra/keycloak), which signs in a user per role, and
 * every API call and the live feed carry its access token.
 *
 * OpenSky may rate-limit a shared CI runner, so aircraft can be zero; USGS
 * always has earthquakes from the past week, so those are what the tests
 * wait for.
 */
import { expect, test, type Page, type Request } from "@playwright/test";

const SHOTS = "test-results-live/screenshots";

/**
 * A full-size PNG for the artifact, and a small JPEG that CI prints into its
 * log (base64), so the pictures can be read where artifacts can't be fetched.
 */
async function shoot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await page.screenshot({ path: `${SHOTS}/small/${name}.jpg`, type: "jpeg", quality: 45 });
}
const map = (page: Page) => page.getByTestId("map");

function failOnPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

const PASSWORD = "idrisi-dev"; // development realm only (infra/keycloak/README.md)

/** Signs in on Keycloak's own page and comes back to the map. */
async function signIn(page: Page, user = "analyst") {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/realms\/idrisi\//);
  await page.locator("#username").fill(user);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#kc-login").click();
  // Keycloak's pages are under /realms/; back on the map the path is "/".
  await page.waitForURL((url) => url.pathname === "/", { timeout: 30_000 });
  await expect(page.getByTestId("account")).toBeVisible({ timeout: 30_000 });
}

async function openWithData(page: Page) {
  await signIn(page);
  // The worker's first USGS poll stores the week's earthquakes.
  await expect(map(page)).not.toHaveAttribute("data-earthquake-count", "0", { timeout: 90_000 });
  await expect(page.getByTestId("status")).toHaveAttribute("data-status", "ok", {
    timeout: 30_000,
  });
}

test("signs in with the development Keycloak, shows the role, and signs out", async ({ page }) => {
  const errors = failOnPageErrors(page);
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Sign in" })).toBeVisible();
  await shoot(page, "0-sign-in");
  const calls: Request[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/trpc/") && request.method() !== "OPTIONS") calls.push(request);
  });
  await signIn(page, "operator");
  await expect(page.getByTestId("account-name")).toHaveText("Omar Farouk");
  await expect(page.getByTestId("account-role")).toHaveText("operator");
  // The API takes the token: data arrives, and every call carried it.
  await expect(page.getByTestId("status")).toHaveAttribute("data-status", "ok", {
    timeout: 30_000,
  });
  expect(calls.length).toBeGreaterThan(0);
  const auth = await Promise.all(calls.map(async (c) => (await c.allHeaders())["authorization"]));
  expect(auth.every((h) => h?.startsWith("Bearer "))).toBe(true);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("main", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("tells a user with no al-Idrisi role why there is no map", async ({ page }) => {
  const errors = failOnPageErrors(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/realms\/idrisi\//);
  await page.locator("#username").fill("norole");
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#kc-login").click();
  await expect(page.getByTestId("no-role")).toContainText("no al-Idrisi role", { timeout: 30_000 });
  await expect(page.getByTestId("map")).toHaveCount(0);
  await shoot(page, "0-no-role");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("main", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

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
  await shoot(page, "1-live-map");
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
  await shoot(page, "2-earthquake-heatmap");
  await quakeView.selectOption({ label: "Hexagons" });
  await expect(map(page)).toHaveAttribute("data-earthquake-mode", "hexagons");
  await page.waitForTimeout(2500);
  await shoot(page, "3-earthquake-hexagons");
  expect(errors).toEqual([]);
});

test("opens playback over the last hour of stored points", async ({ page }) => {
  const errors = failOnPageErrors(page);
  await openWithData(page);
  await page.getByRole("button", { name: "Playback" }).click();
  await expect(map(page)).toHaveAttribute("data-view", "playback", { timeout: 30_000 });
  await page.waitForTimeout(2500);
  await shoot(page, "4-playback");
  expect(errors).toEqual([]);
});
