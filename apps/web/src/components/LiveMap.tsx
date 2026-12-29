"use client";

import type { PickingInfo } from "@deck.gl/core";
import { PathLayer, PolygonLayer, ScatterplotLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import {
  ALTITUDE_COLOR_STOPS,
  GROUND_COLOR,
  altitudeRgba,
  formatAge,
  formatAltitude,
  formatCoord,
  formatHeading,
  formatSpeed,
  trackLabel,
} from "bayt-al-hikma/format";
import {
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
  type StyleSpecification,
} from "maplibre-gl";
import type { AlertSummary, GeofenceSummary, RuleSummary } from "@idrisi/shared";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { drawPosition, type Aircraft } from "../lib/aircraft";
import type { MapConfig } from "../lib/config";
import {
  DENSITY_LABELS,
  DENSITY_MODES,
  densityLayer,
  isDensityMode,
  quakeWeight,
  type DensityMode,
} from "../lib/density";
import { aircraftLayer, fillAircraftBuffers } from "../lib/aircraftLayer";
import { AircraftFeed } from "../lib/feed";
import type { Account } from "./SignInGate";
import { VIEW_AS_ROLES, getViewAs, isViewAsRole, setViewAs } from "../lib/viewAs";
import { withNewAlert, withoutAlert, withoutToast, type AlertsState } from "../lib/alerts";
import {
  QUAKE_REFRESH_MS,
  QUAKE_WINDOW_MS,
  fromQuakeEntity,
  quakeColor,
  quakeLabel,
  quakeRadius,
  type Quake,
} from "../lib/earthquakes";
import { countInside, polygonFromCorners } from "../lib/geofences";
import { loadTimeline, positionsAt, type Timeline } from "../lib/playback";
import { webSocketSource } from "../lib/live";
import { alertsApi, feedApi, geofenceApi, playbackApi } from "../lib/trpc";
import { AlertList, AlertToasts } from "./Alerts";
import { GeofencePanel } from "./GeofencePanel";
import { PlaybackPanel, WINDOWS } from "./PlaybackPanel";

/** Copied into public/ by scripts/copy-maplibre-worker.mjs. */
const WORKER_URL = "/vendor/maplibre-gl-worker.mjs";
/** Positions are re-projected this often between polls. */
const FRAME_MS = 250;
/** Aircraft fade once their newest point is this old. */
const FADE_AFTER_MS = 120_000;
const SELECTED_COLOR: [number, number, number, number] = [230, 57, 70, 255];
const GEOFENCE_FILL: [number, number, number, number] = [255, 196, 0, 40];
const GEOFENCE_LINE: [number, number, number, number] = [255, 196, 0, 220];

type Corner = [lon: number, lat: number];

/** Used when the configured basemap can't load, so the aircraft still draw. */
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#0e1726" } }],
};

const label = (a: Aircraft) => trackLabel({ callsign: a.callsign, id: a.icao24 ?? a.id });

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

export default function LiveMap({ config, account }: { config: MapConfig; account?: Account }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const [offline, setOffline] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const now = useNow(FRAME_MS);

  // Alerts (Plan 12): new ones arrive on the live feed.
  const [alertApi] = useState(() => alertsApi(config.apiUrl));
  const [alerts, setAlerts] = useState<AlertsState>({ open: [], toasts: [] });
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [rules, setRules] = useState<readonly RuleSummary[]>([]);
  const onAlert = useRef<(alert: AlertSummary) => void>(() => {});
  onAlert.current = (alert) => setAlerts((s) => withNewAlert(s, alert));

  const [feed] = useState(
    () =>
      new AircraftFeed({
        api: feedApi(config.apiUrl),
        pollMs: config.pollMs,
        maxAgeMs: config.maxAgeMs,
        ...(config.wsUrl ? { live: webSocketSource(config.wsUrl) } : {}),
        onAlert: (alert) => onAlert.current(alert),
      }),
  );
  useEffect(() => {
    feed.start();
    return () => feed.stop();
  }, [feed]);
  const state = useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);

  // Layers (Plan 10): aircraft and the last week of USGS earthquakes.
  const [showAircraft, setShowAircraft] = useState(true);
  const [showQuakes, setShowQuakes] = useState(true);
  // Density views (Plan 14): points, heatmap or hexagons, per layer.
  const [aircraftMode, setAircraftMode] = useState<DensityMode>("points");
  const [quakeMode, setQuakeMode] = useState<DensityMode>("points");
  const [quakes, setQuakes] = useState<readonly Quake[]>([]);
  const [quakeApi] = useState(() => feedApi(config.apiUrl));
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const entities = await quakeApi.listEntities({
          entityType: "earthquake",
          seenWithinMs: QUAKE_WINDOW_MS,
          limit: 5000,
        });
        if (!stopped) setQuakes(entities.flatMap((e) => fromQuakeEntity(e) ?? []));
      } catch {
        // The status line reports an unreachable API.
      }
    };
    void load();
    const timer = setInterval(() => void load(), QUAKE_REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [quakeApi]);

  // Historical playback (Plan 13): a loaded window replaces the live aircraft.
  const [replay] = useState(() => playbackApi(config.apiUrl));
  const [playbackOn, setPlaybackOn] = useState(false);
  const [windowMs, setWindowMs] = useState<number>(WINDOWS[0].ms);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [playbackLoading, setPlaybackLoading] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playT, setPlayT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(16);
  const openWindow = useCallback(
    async (ms: number) => {
      setWindowMs(ms);
      setPlaying(false);
      setPlaybackLoading(true);
      setPlaybackError(null);
      try {
        const toMs = Date.now();
        const loaded = await loadTimeline(replay, toMs - ms, toMs, toMs);
        setTimeline(loaded);
        setPlayT(loaded.fromMs);
      } catch (error) {
        setPlaybackError(`Can't load tracks: ${(error as Error).message}`);
      } finally {
        setPlaybackLoading(false);
      }
    },
    [replay],
  );
  useEffect(() => {
    if (!playing || !timeline) return;
    const timer = setInterval(() => {
      setPlayT((t) => {
        const next = t + FRAME_MS * speed;
        if (next >= timeline.toMs) {
          setPlaying(false);
          return timeline.toMs;
        }
        return next;
      });
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [playing, speed, timeline]);
  const replaying = playbackOn && timeline !== null;
  const shown = useMemo(
    () => (replaying && timeline ? positionsAt(timeline, playT) : state.aircraft),
    [replaying, timeline, playT, state.aircraft],
  );
  // In playback each aircraft's time is the playback time: no dead reckoning.
  const drawAt = replaying ? playT : now;
  // The overlay's click and hover handlers are made once; they read the
  // current aircraft list through this ref (the layer picks by index).
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const aircraftAt = useCallback(
    (index: number): Aircraft | null => (index >= 0 ? (shownRef.current[index] ?? null) : null),
    [],
  );

  // Geofences (Plan 11): drawn by clicking corners on the map.
  const [fences] = useState(() => geofenceApi(config.apiUrl));
  const [geofences, setGeofences] = useState<readonly GeofenceSummary[]>([]);
  const [fenceError, setFenceError] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [corners, setCorners] = useState<readonly Corner[]>([]);
  const drawingRef = useRef(false);
  drawingRef.current = drawing;
  const reloadGeofences = useCallback(async () => {
    try {
      setGeofences(await fences.list());
      setFenceError(null);
    } catch (error) {
      setFenceError(`Can't load geofences: ${(error as Error).message}`);
    }
  }, [fences]);
  useEffect(() => {
    void reloadGeofences();
  }, [reloadGeofences]);
  const inside = useMemo(() => countInside(geofences, shown), [geofences, shown]);

  const reloadAlerts = useCallback(async () => {
    try {
      const [open, ruleList] = await Promise.all([alertApi.listOpen(), alertApi.listRules()]);
      setAlerts((s) => ({ ...s, open }));
      setRules(ruleList);
    } catch {
      // The status line already reports an unreachable API.
    }
  }, [alertApi]);
  useEffect(() => {
    void reloadAlerts();
  }, [reloadAlerts]);
  const acknowledge = async (id: string) => {
    try {
      await alertApi.acknowledge(id);
      setAlerts((s) => withoutAlert(s, id));
    } catch (error) {
      setFenceError(`Can't acknowledge the alert: ${(error as Error).message}`);
    }
  };
  const dismissToast = useCallback((id: string) => setAlerts((s) => withoutToast(s, id)), []);
  const alerting = useMemo(
    () => new Set(rules.filter((r) => r.active).map((r) => r.geofence_id)),
    [rules],
  );
  const toggleAlerting = async (geofence: GeofenceSummary) => {
    try {
      const existing = rules.filter((r) => r.geofence_id === geofence.id);
      if (existing.length > 0) {
        for (const r of existing) await alertApi.deleteRule(r.id);
      } else {
        await alertApi.createRule({
          name: `Aircraft entering ${geofence.name}`,
          geofenceId: geofence.id,
          entityType: "aircraft",
        });
      }
      await reloadAlerts();
    } catch (error) {
      setFenceError(`Can't change the alert rule: ${(error as Error).message}`);
    }
  };
  const saveGeofence = async (name: string) => {
    try {
      await fences.create({ name, geom: polygonFromCorners(corners) });
      setDrawing(false);
      setCorners([]);
      await reloadGeofences();
    } catch (error) {
      setFenceError(`Can't save the geofence: ${(error as Error).message}`);
    }
  };
  const deleteGeofence = async (id: string) => {
    try {
      await fences.remove(id);
      await reloadGeofences();
      await reloadAlerts();
    } catch (error) {
      setFenceError(`Can't delete the geofence: ${(error as Error).message}`);
    }
  };

  // Create the map and the deck.gl overlay once.
  useEffect(() => {
    if (!containerRef.current) return;
    setWorkerUrl(WORKER_URL);
    const map = new MapLibreMap({
      container: containerRef.current,
      style: config.styleUrl,
      center: [config.center[0], config.center[1]],
      zoom: config.zoom,
      attributionControl: { compact: true },
    });
    let styleLoaded = false;
    map.on("style.load", () => {
      styleLoaded = true;
    });
    map.on("error", (e) => {
      if (styleLoaded) return;
      console.warn("Basemap style failed to load; showing a plain background", e.error);
      styleLoaded = true;
      setOffline(true);
      map.setStyle(FALLBACK_STYLE);
    });
    map.addControl(new NavigationControl({ visualizePitch: false }), "bottom-right");
    const overlay = new MapboxOverlay({
      interleaved: false,
      layers: [],
      onClick: (info: PickingInfo<Aircraft | Quake>) => {
        if (drawingRef.current) {
          const c = info.coordinate;
          if (c && c.length >= 2) {
            setCorners((prev) => [...prev, [c[0] as number, c[1] as number]]);
          }
          return;
        }
        // The aircraft layer is binary (lib/aircraftLayer.ts): it picks by index.
        const plane = info.layer?.id === "aircraft" ? aircraftAt(info.index) : null;
        setSelectedId(plane ? plane.id : null);
      },
      getTooltip: (info: PickingInfo<Aircraft | Quake>) => {
        if (info.layer?.id === "aircraft") {
          const plane = aircraftAt(info.index);
          return plane ? { text: label(plane) } : null;
        }
        if (!info.object) return null;
        if (info.layer?.id === "earthquakes") return { text: quakeLabel(info.object as Quake) };
        return null;
      },
    });
    map.addControl(overlay);
    overlayRef.current = overlay;
    return () => {
      overlayRef.current = null;
      map.remove();
    };
  }, [config.styleUrl, config.center, config.zoom]);

  const layers = useMemo(
    () => [
      new PolygonLayer<GeofenceSummary>({
        id: "geofences",
        data: geofences,
        getPolygon: (g) => g.geom.coordinates,
        getFillColor: GEOFENCE_FILL,
        getLineColor: GEOFENCE_LINE,
        lineWidthUnits: "pixels",
        getLineWidth: 2,
        stroked: true,
        filled: true,
      }),
      new PathLayer<readonly Corner[]>({
        id: "geofence-draft",
        data: corners.length > 1 ? [corners] : [],
        getPath: (c) => [...c, ...(c.length > 2 ? [c[0] as Corner] : [])],
        getColor: GEOFENCE_LINE,
        widthUnits: "pixels",
        getWidth: 2,
      }),
      new ScatterplotLayer<Corner>({
        id: "geofence-corners",
        data: corners,
        getPosition: (c) => c,
        getFillColor: GEOFENCE_LINE,
        radiusUnits: "pixels",
        getRadius: 5,
      }),
      quakeMode !== "points"
        ? densityLayer<Quake>({
            id: "earthquakes",
            mode: quakeMode,
            data: showQuakes ? quakes : [],
            getPosition: (q) => [q.lon, q.lat],
            getWeight: (q) => quakeWeight(q.magnitude),
            hexRadiusM: 150_000,
          })
        : new ScatterplotLayer<Quake>({
            id: "earthquakes",
            data: showQuakes ? quakes : [],
            pickable: true,
            stroked: true,
            filled: true,
            radiusUnits: "pixels",
            lineWidthUnits: "pixels",
            getPosition: (q) => [q.lon, q.lat],
            getRadius: quakeRadius,
            getFillColor: (q) => {
              const [r, g, b, a] = quakeColor(q, now);
              return [r, g, b, Math.round(a * 0.35)];
            },
            getLineColor: (q) => quakeColor(q, now),
            getLineWidth: 2,
            updateTriggers: {
              getFillColor: [Math.floor(now / 60_000)],
              getLineColor: [Math.floor(now / 60_000)],
            },
          }),
      aircraftMode !== "points"
        ? densityLayer<Aircraft>({
            id: "aircraft",
            mode: aircraftMode,
            data: showAircraft ? shown : [],
            getPosition: (a) => drawPosition(a, drawAt),
            hexRadiusM: 4_000,
            positionKey: drawAt,
          })
        : // Packed buffers, and dots above ICON_LIMIT (Plan 14): see lib/aircraftLayer.ts.
          aircraftLayer(
            fillAircraftBuffers(showAircraft ? shown.length : 0, (i, out) => {
              const a = shown[i] as Aircraft;
              const [lon, lat] = drawPosition(a, drawAt);
              out.lon = lon;
              out.lat = lat;
              out.headingDeg = a.headingDeg ?? 0;
              out.highlighted = a.id === selectedId;
              out.color = out.highlighted
                ? SELECTED_COLOR
                : altitudeRgba(a.altitudeM, false, drawAt - a.ts > FADE_AFTER_MS ? 110 : 255);
            }),
          ),
    ],
    [
      shown,
      drawAt,
      selectedId,
      geofences,
      corners,
      quakes,
      showQuakes,
      showAircraft,
      now,
      aircraftMode,
      quakeMode,
    ],
  );
  useEffect(() => {
    overlayRef.current?.setProps({ layers });
  }, [layers]);

  const selected = selectedId ? (shown.find((a) => a.id === selectedId) ?? null) : null;
  const count = shown.length;
  const first = replaying ? shown[0] : undefined;

  return (
    <div className="app">
      <div
        ref={containerRef}
        className={drawing ? "map drawing" : "map"}
        data-testid="map"
        data-aircraft-count={count}
        data-earthquake-count={showQuakes ? quakes.length : 0}
        data-aircraft-mode={aircraftMode}
        data-earthquake-mode={quakeMode}
        data-view={replaying ? "playback" : "live"}
        data-first-aircraft={first ? `${first.lon.toFixed(4)},${first.lat.toFixed(4)}` : undefined}
      />

      <section className="panel hud" aria-label="Map status">
        <h1>al-Idrisi · Live map</h1>
        {config.roleSwitcher && <ViewAs />}
        {account && (
          <p className="account" data-testid="account">
            <span data-testid="account-name">{account.name}</span>
            {" · "}
            <span data-testid="account-role">{account.role ?? "no role"}</span>{" "}
            <button type="button" onClick={account.signOut}>
              Sign out
            </button>
          </p>
        )}
        <p data-testid="aircraft-count">{count} aircraft on the map</p>
        <div className="layers" role="group" aria-label="Layers">
          <label>
            <input
              type="checkbox"
              checked={showAircraft}
              onChange={(e) => setShowAircraft(e.target.checked)}
            />
            Aircraft
          </label>
          <ModeSelect label="Aircraft view" value={aircraftMode} onChange={setAircraftMode} />
          <label>
            <input
              type="checkbox"
              checked={showQuakes}
              onChange={(e) => setShowQuakes(e.target.checked)}
            />
            Earthquakes ({quakes.length}, past week)
          </label>
          <ModeSelect label="Earthquake view" value={quakeMode} onChange={setQuakeMode} />
        </div>
        <p
          className={state.status === "error" ? "status error" : "status"}
          data-testid="status"
          data-status={state.status}
          data-mode={state.mode}
        >
          {statusText(state.status, state.mode, state.error, state.updatedAt, now)}
        </p>
        {!playbackOn && (
          <button
            type="button"
            onClick={() => {
              setPlaybackOn(true);
              void openWindow(windowMs);
            }}
          >
            Playback
          </button>
        )}
        <AlertList
          open={alerts.open}
          expanded={alertsExpanded}
          onToggle={() => setAlertsExpanded((v) => !v)}
          onAcknowledge={(id) => void acknowledge(id)}
        />
        {offline && (
          <p className="status muted">Basemap unavailable, showing a plain background.</p>
        )}
        <ul className="legend" aria-label="Altitude colours">
          {ALTITUDE_COLOR_STOPS.map(([metres, color]) => (
            <li key={metres}>
              <span className="swatch" style={{ background: color }} />
              {metres === 0 ? "Low" : `${formatAltitude(metres)}+`}
            </li>
          ))}
          <li>
            <span className="swatch" style={{ background: GROUND_COLOR }} />
            Unknown altitude
          </li>
        </ul>
      </section>

      <GeofencePanel
        geofences={geofences}
        inside={inside}
        drawing={drawing}
        corners={corners.length}
        error={fenceError}
        onStart={() => {
          setSelectedId(null);
          setCorners([]);
          setDrawing(true);
        }}
        onCancel={() => {
          setDrawing(false);
          setCorners([]);
        }}
        onSave={(name) => void saveGeofence(name)}
        onDelete={(id) => void deleteGeofence(id)}
        alerting={alerting}
        onToggleAlerting={(g) => void toggleAlerting(g)}
      />

      {playbackOn && (
        <PlaybackPanel
          windowMs={windowMs}
          loading={playbackLoading}
          error={playbackError}
          range={timeline ? { fromMs: timeline.fromMs, toMs: timeline.toMs } : null}
          t={playT}
          playing={playing}
          speed={speed}
          aircraft={count}
          truncated={timeline?.truncated ?? false}
          onWindow={(ms) => void openWindow(ms)}
          onSeek={(t) => setPlayT(t)}
          onPlay={setPlaying}
          onSpeed={setSpeed}
          onExit={() => {
            setPlaybackOn(false);
            setPlaying(false);
            setTimeline(null);
          }}
        />
      )}

      <AlertToasts
        toasts={alerts.toasts}
        onAcknowledge={(id) => void acknowledge(id)}
        onDismiss={dismissToast}
      />

      {selected && <Details aircraft={selected} nowMs={now} onClose={() => setSelectedId(null)} />}
    </div>
  );
}

function statusText(
  status: string,
  mode: "live" | "polling",
  error: string | null,
  updatedAt: number | null,
  now: number,
): string {
  if (status === "loading") return "Connecting to the API…";
  const updated =
    updatedAt === null
      ? ""
      : ` · updated ${formatAge(Math.max(0, Math.round((now - updatedAt) / 1000)))}`;
  if (status === "error") return `Can't reach the API: ${error ?? "unknown error"}${updated}`;
  if (mode === "live") return `Live, positions pushed as they arrive${updated}`;
  return `Polling for positions${updated}`;
}

function Details({
  aircraft: a,
  nowMs,
  onClose,
}: {
  aircraft: Aircraft;
  nowMs: number;
  onClose: () => void;
}) {
  const [lon, lat] = drawPosition(a, nowMs);
  const rows: [string, string][] = [
    ["ICAO24", a.icao24 ?? "–"],
    ["Country", a.country ?? "–"],
    ["Altitude", formatAltitude(a.altitudeM)],
    ["Speed", formatSpeed(a.speedMps)],
    ["Heading", formatHeading(a.headingDeg)],
    ["Last report", formatAge(Math.max(0, Math.round((nowMs - a.ts) / 1000)))],
    ["Position", formatCoord(lat, lon)],
  ];
  return (
    <section
      className="panel details"
      aria-label="Selected aircraft"
      data-testid="aircraft-details"
    >
      <header>
        <h2>{label(a)}</h2>
        <button type="button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">The position moves along the heading between reports.</p>
    </section>
  );
}

function ModeSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: DensityMode;
  onChange: (mode: DensityMode) => void;
}) {
  return (
    <select
      className="mode"
      aria-label={label}
      value={value}
      onChange={(e) => {
        if (isDensityMode(e.target.value)) onChange(e.target.value);
      }}
    >
      {DENSITY_MODES.map((m) => (
        <option key={m} value={m}>
          {DENSITY_LABELS[m]}
        </option>
      ))}
    </select>
  );
}

/** Dev-only role picker (Plan 16): reloads so every layer refetches as that role. */
function ViewAs() {
  const [role] = useState(() => getViewAs() ?? "analyst");
  return (
    <label className="view-as">
      View as (dev)
      <select
        aria-label="View as"
        value={role}
        onChange={(e) => {
          if (!isViewAsRole(e.target.value)) return;
          setViewAs(e.target.value);
          window.location.reload();
        }}
      >
        {VIEW_AS_ROLES.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
    </label>
  );
}
