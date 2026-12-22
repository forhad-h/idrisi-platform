# @idrisi/web

The live aircraft map (Plan 05): Next.js 16 (App Router), a MapLibre GL basemap and a
deck.gl icon layer. It shows every aircraft the worker has stored in the last 10
minutes, coloured by altitude, and moves each one along its heading between updates
(dead reckoning). Click an aircraft for its callsign, ICAO24 address, country,
altitude, speed, heading and the age of its last report.

Data comes from the API over tRPC: `entities.list` for the aircraft and their
details, then `tracks.recent` once a second for new positions (Plan 08 replaces the
polling with push). Formatting, the altitude colours and dead reckoning come from
[`bayt-al-hikma`](https://github.com/forhad-h/bayt-al-hikma) (`/format`, `/geo`).

```bash
make up                        # data plane, worker and API (the API on :4000)
pnpm -F @idrisi/web dev        # the map on http://localhost:3000
```

`GET /api/healthz` answers 200 while the web app runs.

## Settings

Copy `.env.example` to `.env.local`. The server reads these on each request, so a
built app needs no rebuild to point elsewhere:

| Variable | Default | |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | The API as the browser reaches it. The API must allow this page's origin (`CORS_ORIGIN`; `make up` sets `http://localhost:3000`). |
| `NEXT_PUBLIC_MAP_STYLE_URL` | OpenFreeMap Liberty | Any MapLibre style. If it can't load, the map shows a plain background and says so. |
| `NEXT_PUBLIC_MAP_CENTER`, `NEXT_PUBLIC_MAP_ZOOM` | New York, 9 | Initial view, `lon,lat`. |
| `MAP_POLL_MS` | `1000` | How often to ask for new positions. |
| `MAP_MAX_AGE_SECONDS` | `600` | Aircraft not heard from for this long leave the map. |

## Tests

```bash
pnpm -F @idrisi/web test       # unit tests (Vitest): API data → aircraft, polling, settings
pnpm -F @idrisi/web build
pnpm -F @idrisi/web exec playwright install chromium   # once
pnpm -F @idrisi/web e2e        # Playwright against the build, with the API mocked
```

The end-to-end tests load about 1,200 fixture aircraft and check they all render,
that the map polls every second, that a click opens the details panel, that an
unreachable API or basemap is reported, and save a screenshot to
`test-results/screenshots/live-map.png` (CI keeps it as the `map-e2e` artifact).
