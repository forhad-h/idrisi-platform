/** The typed tRPC client for the idrisi API (`AppRouter` from `@idrisi/api`). */
import type { AppRouter } from "@idrisi/api/router";
import { createTRPCClient, httpLink } from "@trpc/client";

import type { FeedApi } from "./feed";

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
