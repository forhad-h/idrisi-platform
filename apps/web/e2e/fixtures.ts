import type { EntitySummary } from "@idrisi/shared";

export const CENTER: readonly [number, number] = [-73.95, 40.7];
export const CENTER_CALLSIGN = "IDR1SI";

/**
 * About 1,200 aircraft on a grid over the initial view, plus one at the exact
 * centre with no speed (so it stays put) for the click test. Grid points near
 * the centre are left out so its icon is the only one under the click.
 */
export function fleet(nowMs: number): EntitySummary[] {
  const ts = new Date(nowMs - 2000).toISOString();
  const out: EntitySummary[] = [];
  const add = (
    i: number,
    lon: number,
    lat: number,
    callsign: string,
    speed: number | null,
    altitude: number,
  ) => {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    out.push({
      id,
      external_id: `a${String(i).padStart(5, "0")}`,
      source: "opensky",
      entity_type: "aircraft",
      callsign,
      name: null,
      classification: "UNCLASSIFIED",
      metadata: { origin_country: "United States" },
      created_at: ts,
      updated_at: ts,
      last_track: {
        entity_id: id,
        ts,
        geom: { type: "Point", coordinates: [lon, lat] },
        altitude_m: altitude,
        velocity_mps: speed,
        heading_deg: (i * 37) % 360,
        accuracy_m: null,
        h3_cell: null,
        source: "opensky",
      },
    });
  };
  add(0, CENTER[0], CENTER[1], CENTER_CALLSIGN, null, 10_668);
  let i = 1;
  for (let col = 0; col < 41; col += 1) {
    for (let row = 0; row < 31; row += 1) {
      const lon = CENTER[0] - 0.8 + col * 0.04;
      const lat = CENTER[1] - 0.375 + row * 0.025;
      if (Math.abs(lon - CENTER[0]) < 0.07 && Math.abs(lat - CENTER[1]) < 0.05) continue;
      add(i, lon, lat, `TST${i}`, 0, (i * 97) % 12_000);
      i += 1;
    }
  }
  return out;
}

/** tRPC's response body for a query. */
export const trpcBody = (data: unknown) => JSON.stringify({ result: { data } });
