"use client";

import dynamic from "next/dynamic";

import type { MapConfig } from "../lib/config";

// MapLibre and deck.gl need the browser, so the map never renders on the server.
const LiveMap = dynamic(() => import("./LiveMap"), {
  ssr: false,
  loading: () => <div className="loading">Loading map…</div>,
});

export function MapLoader({ config }: { config: MapConfig }) {
  return <LiveMap config={config} />;
}
