/** The typed tRPC client for the idrisi API (`AppRouter` from `@idrisi/api`). */
import type { AppRouter } from "@idrisi/api/router";
import { createTRPCClient, httpLink } from "@trpc/client";

import type { FeedApi } from "./feed";
import type { GeofenceApi } from "./geofences";

export function createApiClient(apiUrl: string) {
  return createTRPCClient<AppRouter>({ links: [httpLink({ url: `${apiUrl}/trpc` })] });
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
