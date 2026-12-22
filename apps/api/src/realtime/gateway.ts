/**
 * `GET /ws/tracks`: a plain WebSocket that pushes new track points to the
 * map (Plan 08). Messages are `LiveTracksMessage` JSON; clients send nothing.
 *
 * - Origin: when CORS origins are configured, a browser connection from any
 *   other origin is refused (browsers don't apply CORS to WebSockets).
 * - Slow clients: a socket with more than `maxBufferedBytes` unsent is
 *   closed (1013) instead of buffering without bound; it reconnects and
 *   catches up from the database.
 * - Dead clients: a ping every `heartbeatMs`; no pong by the next one and
 *   the socket is terminated.
 */
import websocket from "@fastify/websocket";
import type { FastifyInstance } from "fastify";

import type { LiveTracksMessage } from "@idrisi/shared";

/** Where the feed is served; the web app's `lib/live.ts` uses the same path. */
export const LIVE_TRACKS_PATH = "/ws/tracks";

import type { TrackHub } from "./hub.js";

export interface GatewayOptions {
  readonly hub: TrackHub;
  readonly allowedOrigins?: readonly string[];
  /** @default 30000 */
  readonly heartbeatMs?: number;
  /** @default 4 MiB */
  readonly maxBufferedBytes?: number;
}

export async function registerGateway(app: FastifyInstance, opts: GatewayOptions): Promise<void> {
  await app.register(websocket);
  const allowed = new Set(opts.allowedOrigins ?? []);
  const maxBuffered = opts.maxBufferedBytes ?? 4 * 1024 * 1024;
  const heartbeatMs = opts.heartbeatMs ?? 30_000;

  app.get(LIVE_TRACKS_PATH, { websocket: true }, (socket, request) => {
    const origin = request.headers.origin;
    if (allowed.size > 0 && origin !== undefined && !allowed.has(origin)) {
      request.log.warn({ origin }, "live tracks: origin refused");
      socket.close(1008, "origin not allowed");
      return;
    }

    let alive = true;
    socket.on("pong", () => {
      alive = true;
    });
    const heartbeat = setInterval(() => {
      if (!alive) {
        socket.terminate();
        return;
      }
      alive = false;
      socket.ping();
    }, heartbeatMs);

    const unsubscribe = opts.hub.subscribe((points) => {
      if (socket.readyState !== socket.OPEN) return;
      if (socket.bufferedAmount > maxBuffered) {
        socket.close(1013, "client too slow");
        return;
      }
      const message: LiveTracksMessage = { type: "tracks", points };
      socket.send(JSON.stringify(message));
    });

    request.log.info({ clients: opts.hub.size }, "live tracks: client connected");
    socket.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
      request.log.info({ clients: opts.hub.size }, "live tracks: client disconnected");
    });
  });
}
