"use client";

import dynamic from "next/dynamic";

// MapLibre and deck.gl need the browser.
const Bench = dynamic(() => import("./Bench"), { ssr: false });

export function BenchLoader() {
  return <Bench />;
}
