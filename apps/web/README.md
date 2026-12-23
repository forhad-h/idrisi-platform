# @idrisi/web

The live aircraft map (Plan 05): Next.js 16 (App Router), a MapLibre GL basemap and a
deck.gl icon layer. It shows every aircraft the worker has stored in the last 10
minutes, coloured by altitude, and moves each one along its heading between updates
(dead reckoning). Click an aircraft for its callsign, ICAO24 address, country,
altitude, speed, heading and the age of its last report.

Data comes from the API: `entities.list` over tRPC for the aircraft and their
details (every 30 s, and soon after an unknown aircraft appears), and new positions
pushed over the API's live WebSocket feed `/ws/tracks` (Plan 08). On each connect the
map reads `tracks.recent` once to fill the gap; while the feed is down it polls
`tracks.recent` every `MAP_POLL_MS` and reconnects in the background (1 s, 2 s, 4 s …
up to 15 s). The status line says which mode it is in. Formatting, the altitude colours and dead reckoning come from
[`bayt-al-hikma`](https://github.com/forhad-h/bayt-al-hikma) (`/format`, `/geo`).

```bash
make up                        # data plane, worker and API (the API on :4000)
pnpm -F @idrisi/web dev        # the map on http://localhost:3000
```

**Earthquakes (Plan 10):** the past week of USGS earthquakes (M2.5+) as rings sized
by magnitude, red for the last day, orange for three days, yellow after; hover for
magnitude, place and depth. The layer switches in the status panel hide or show
aircraft and earthquakes.

**Geofences (Plan 11):** *Draw geofence* in the lower-left panel, click the map to
add corners, name it and save. Saved geofences are drawn in amber, each with the
number of aircraft on the map inside it; × deletes one.

**Alerts (Plan 12):** *Alert on entry* on a geofence adds a rule that fires when an
aircraft enters it. New alerts appear as toasts at the top (they hide after 10 s and
stay in the list); the status panel shows the open alert count, which opens the list.
*Acknowledge* closes an alert.

**Playback (Plan 13):** *Playback* replaces the live aircraft with the last 1 h, 6 h or
24 h of stored tracks. Drag the time slider, or play at 1×, 4×, 16× or 60×; positions
between reports are interpolated along the great circle. *Back to live* returns to the
live map.

`GET /api/healthz` answers 200 while the web app runs.

## Settings

Copy `.env.example` to `.env.local`. The server reads these on each request, so a
built app needs no rebuild to point elsewhere:

| Variable | Default | |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | The API as the browser reaches it. The API must allow this page's origin (`CORS_ORIGIN`; `make up` sets `http://localhost:3000`). |
| `NEXT_PUBLIC_MAP_STYLE_URL` | OpenFreeMap Liberty | Any MapLibre style. If it can't load, the map shows a plain background and says so. |
| `NEXT_PUBLIC_MAP_CENTER`, `NEXT_PUBLIC_MAP_ZOOM` | New York, 9 | Initial view, `lon,lat`. |
| `NEXT_PUBLIC_WS_URL` | the API URL with `ws://` / `wss://` | The live feed's base URL; `off` to poll only. |
| `MAP_POLL_MS` | `1000` | How often to ask for new positions while the live feed is down. |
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
