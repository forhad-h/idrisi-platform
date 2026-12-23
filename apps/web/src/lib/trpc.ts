/** The typed tRPC client for the idrisi API (`AppRouter` from `@idrisi/api`). */
import type { AppRouter } from "@idrisi/api/router";
import { createTRPCClient, httpLink } from "@trpc/client";

import type { FeedApi } from "./feed";
import type { AlertsApi } from "./alerts";
import type { GeofenceApi } from "./geofences";
import type { PlaybackApi } from "./playback";
import { viewAsHeaders } from "./viewAs";

export function createApiClient(apiUrl: string) {
  return createTRPCClient<AppRouter>({
    links: [httpLink({ url: `${apiUrl}/trpc`, headers: viewAsHeaders })],
  });
}

/** The two queries the map's feed needs. */
export function feedApi(apiUrl: string): FeedApi {
  const client = createApiClient(apiUrl);
  return {
    listEntities: (input) => client.entities.list.query(input),
    recentTracks: (input) => client.tracks.recent.query(input),
  };
}

/** The geofence procedures the map uses (Plan 11). */
export function geofenceApi(apiUrl: string): GeofenceApi {
  const client = createApiClient(apiUrl);
  return {
    list: () => client.geofences.list.query({ activeOnly: true }),
    create: (input) => client.geofences.create.mutate(input),
    remove: (id) => client.geofences.delete.mutate({ id }),
  };
}

/** Alerts and rules (Plan 12). */
export function alertsApi(apiUrl: string): AlertsApi {
  const client = createApiClient(apiUrl);
  return {
    listOpen: () => client.alerts.list.query({ unacknowledgedOnly: true, limit: 200 }),
    acknowledge: (id) => client.alerts.acknowledge.mutate({ id }),
    listRules: () => client.rules.list.query(),
    createRule: (input) => client.rules.create.mutate(input),
    deleteRule: (id) => client.rules.delete.mutate({ id }),
  };
}

/** Historical playback (Plan 13). */
export function playbackApi(apiUrl: string): PlaybackApi {
  const client = createApiClient(apiUrl);
  return {
    range: (input) => client.tracks.range.query(input),
    listEntities: (input) => client.entities.list.query(input),
  };
}
