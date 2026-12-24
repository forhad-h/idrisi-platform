"use client";

/**
 * `/bench?n=100000&mode=points|heatmap|hexagons&seconds=5` (Plan 14): draws
 * `n` synthetic aircraft the way the live map does (the same layers, positions
 * moved four times a second like dead reckoning) on a plain background, pans
 * the camera without stopping, and measures the gaps between animation frames.
 * Results land on the page as data attributes for `e2e/bench.e2e.ts`.
 */
import { MapboxOverlay } from "@deck.gl/mapbox";
import { altitudeRgba } from "bayt-al-hikma/format";
import { Map as MapLibreMap, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import {
  frameStats,
  positionAt,
  syntheticFleet,
  type FrameStats,
  type SyntheticAircraft,
} from "../lib/bench";
import { aircraftLayer, fillAircraftBuffers } from "../lib/aircraftLayer";
import { densityLayer, isDensityMode, type DensityMode } from "../lib/density";

const WORKER_URL = "/vendor/maplibre-gl-worker.mjs";
const STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#0e1726" } }],
};
const UPDATE_MS = 250;
const WARMUP_MS = 1500;

function layerFor(mode: DensityMode, fleet: SyntheticAircraft[], t: number) {
  const getPosition = (a: SyntheticAircraft) => positionAt(a, t);
  if (mode !== "points") {
    return densityLayer({
      id: "aircraft",
      mode,
      data: fleet,
      getPosition,
      hexRadiusM: 4000,
      positionKey: t,
    });
  }
  // The live map's own points layer: packed buffers, dots above ICON_LIMIT.
  return aircraftLayer(
    fillAircraftBuffers(fleet.length, (i, out) => {
      const a = fleet[i] as SyntheticAircraft;
      const [lon, lat] = positionAt(a, t);
      out.lon = lon;
      out.lat = lat;
      out.headingDeg = a.headingDeg;
      out.highlighted = false;
      out.color = altitudeRgba(a.altitudeM, false, 255);
    }),
    { pickable: false },
  );
}

export default function Bench() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<FrameStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const n = Math.min(500_000, Math.max(1, Number(params.get("n") ?? 100_000) || 100_000));
  const rawMode = params.get("mode") ?? "points";
  const mode: DensityMode = isDensityMode(rawMode) ? rawMode : "points";
  const seconds = Math.min(30, Math.max(1, Number(params.get("seconds") ?? 5) || 5));

  useEffect(() => {
    if (!containerRef.current) return;
    setWorkerUrl(WORKER_URL);
    const fleet = syntheticFleet(n);
    const map = new MapLibreMap({
      container: containerRef.current,
      style: STYLE,
      center: [-73.95, 40.7],
      zoom: 5,
      attributionControl: false,
    });
    const overlay = new MapboxOverlay({ interleaved: false, layers: [layerFor(mode, fleet, 0)] });
    map.addControl(overlay);

    const start = performance.now();
    let lastUpdate = start;
    let last = start;
    let raf = 0;
    const gaps: number[] = [];
    const frame = (now: number) => {
      const elapsed = now - start;
      if (now - lastUpdate >= UPDATE_MS) {
        overlay.setProps({ layers: [layerFor(mode, fleet, elapsed / 1000)] });
        lastUpdate = now;
      }
      map.panBy([2, 0], { animate: false });
      if (elapsed > WARMUP_MS) gaps.push(now - last);
      last = now;
      if (elapsed < WARMUP_MS + seconds * 1000) raf = requestAnimationFrame(frame);
      else setResult(frameStats(gaps));
    };
    map.once("load", () => {
      raf = requestAnimationFrame(frame);
    });
    map.on("error", (e) => setError(String(e.error?.message ?? e.error)));
    return () => {
      cancelAnimationFrame(raf);
      map.remove();
    };
  }, [n, mode, seconds]);

  return (
    <div className="app">
      <div
        ref={containerRef}
        className="map"
        data-testid="bench"
        data-count={n}
        data-mode={mode}
        data-done={result ? "true" : "false"}
        data-fps={result?.fps}
        data-p50-ms={result?.p50Ms}
        data-p95-ms={result?.p95Ms}
        data-worst-ms={result?.worstMs}
        data-frames={result?.frames}
        data-error={error ?? undefined}
      />
      <section className="panel hud" aria-label="Benchmark">
        <h1>Rendering benchmark</h1>
        <p>
          {n.toLocaleString()} aircraft, {mode}
        </p>
        <p data-testid="bench-result">
          {result
            ? `${result.fps} fps, p95 frame ${result.p95Ms} ms, worst ${result.worstMs} ms`
            : "Measuring…"}
        </p>
      </section>
    </div>
  );
}
