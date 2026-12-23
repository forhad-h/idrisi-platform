"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";

import type { MapConfig } from "../lib/config";

// MapLibre and deck.gl need the browser, so the map never renders on the server.
const LiveMap = dynamic(() => import("./LiveMap"), {
  ssr: false,
  loading: () => <div className="loading">Loading map…</div>,
});

export function MapLoader({ config }: { config: MapConfig }) {
  const { otlpEndpoint, otelServiceName } = config;
  useEffect(() => {
    if (!otlpEndpoint) return;
    // Loaded only when telemetry is on, so the SDK costs nothing otherwise.
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("../lib/telemetry").then(({ startBrowserTelemetry }) => {
      if (!cancelled) stop = startBrowserTelemetry(otlpEndpoint, otelServiceName);
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [otlpEndpoint, otelServiceName]);
  return <LiveMap config={config} />;
}
