/**
 * `GET /ws/tracks`: a plain WebSocket that pushes new track points to the
 * map (Plan 08) and new alerts (Plan 12). Messages are `LiveMessage` JSON;
 * clients send nothing.
 *
 * - Origin: when CORS origins are configured, a browser connection from any
 *   other origin is refused (browsers don't apply CORS to WebSockets).
 * - Slow clients: a socket with more than `maxBufferedBytes` unsent is
 *   closed (1013) instead of buffering without bound; it reconnects and
 *   catches up from the database.
 * - Dead clients: a ping every `heartbeatMs`; no pong by the next one and
 *   the socket is terminated.
 * - Clearance (Plan 16): each socket runs as a viewer (the default role, or
 *   `?role=` when the dev role switcher is on, since browsers can't set
 *   headers on a WebSocket) and receives only points and alerts its role may
 *   read. Labels come from `labels`; anything unlabelled is sent to no one.
 * - Sign-in (Plan 16): with an OIDC verifier, a socket needs its access token
 *   as `?access_token=`; a missing or bad one closes it with 4401, a token with
 *   no al-Idrisi role with 4403, and a provider that can't be reached with 1011.
 */
import websocket from "@fastify/websocket";
import type { TokenVerifier } from "bayt-al-hikma/auth";
import type { FastifyInstance } from "fastify";

import type { LiveAlertMessage, LiveTracksMessage } from "@idrisi/shared";

import {
  canSee,
  labelAlerts,
  labelPoints,
  type LabelLookup,
  type LabelledAlert,
  type LabelledPoint,
} from "../security/labels.js";
import {
  ACTOR_HEADER,
  ROLE_HEADER,
  resolveViewer,
  type Role,
  type Viewer,
  type ViewerSettings,
} from "../security/roles.js";
import { authenticate, SignInError } from "../security/signin.js";

/** Where the feed is served; the web app's `lib/live.ts` uses the same path. */
export const LIVE_TRACKS_PATH = "/ws/tracks";

import { lazyUpDownCounter } from "bayt-al-hikma/telemetry";

import type { AlertHub, TrackHub } from "./hub.js";

// Lazy: made on first use, so it records once the SDK runs.
const liveClients = lazyUpDownCounter("@idrisi/api", "live.clients", {
  description: "Open live-feed WebSockets",
});

export interface GatewayOptions {
  readonly hub: TrackHub;
  /** Plan 12: new alerts, sent as `LiveAlertMessage`s. */
  readonly alerts?: AlertHub;
  readonly allowedOrigins?: readonly string[];
  /** @default 30000 */
  readonly heartbeatMs?: number;
  /** @default 4 MiB */
  readonly maxBufferedBytes?: number;
  /** Plan 16: who sockets run as. @default analyst, no dev role switcher */
  readonly viewers?: ViewerSettings;
  /** Plan 16: classification labels for points and alerts. */
  readonly labels: LabelLookup;
  /** Plan 16: sign-in; a socket then needs `?access_token=`. Absent or null: no sign-in. */
  readonly tokens?: TokenVerifier | null;
  /** Plan 16: what each socket's role may read. @default the built-in role table */
  readonly authorizer?: { readable(role: Role): Promise<readonly string[]> };
}

interface Client {
  readonly viewer: Viewer;
  readonly send: (message: LiveTracksMessage | LiveAlertMessage) => void;
}

export async function registerGateway(app: FastifyInstance, opts: GatewayOptions): Promise<void> {
  await app.register(websocket);
  const allowed = new Set(opts.allowedOrigins ?? []);
  const maxBuffered = opts.maxBufferedBytes ?? 4 * 1024 * 1024;
  const heartbeatMs = opts.heartbeatMs ?? 30_000;
  const viewers = opts.viewers ?? { defaultRole: "analyst", devRoleSwitcher: false };
  const clients = new Set<Client>();

  // One subscription for all sockets: label each batch once, then give every
  // socket the part its role may read.
  const fail = (what: string) => (error: unknown) =>
    app.log.error({ detail: (error as Error).message }, `live ${what}: labelling failed, not sent`);
  const fanOutPoints = (labelled: LabelledPoint[]) => {
    for (const client of clients) {
      const points = labelled.filter((l) => canSee(client.viewer, l.label)).map((l) => l.point);
      if (points.length > 0) client.send({ type: "tracks", points });
    }
  };
  const fanOutAlerts = (labelled: LabelledAlert[]) => {
    for (const client of clients) {
      for (const l of labelled) {
        if (canSee(client.viewer, l.label)) client.send({ type: "alert", alert: l.alert });
      }
    }
  };
  const unsubscribeTracks = opts.hub.subscribe((points) => {
    if (clients.size === 0) return;
    labelPoints(opts.labels, points).then(fanOutPoints, fail("tracks"));
  });
  const unsubscribeAlerts =
    opts.alerts?.subscribe((alerts) => {
      if (clients.size === 0) return;
      labelAlerts(opts.labels, alerts).then(fanOutAlerts, fail("alerts"));
    }) ?? (() => {});
  app.addHook("onClose", async () => {
    unsubscribeTracks();
    unsubscribeAlerts();
  });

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

    const send = (message: LiveTracksMessage | LiveAlertMessage) => {
      if (socket.readyState !== socket.OPEN) return;
      if (socket.bufferedAmount > maxBuffered) {
        socket.close(1013, "client too slow");
        return;
      }
      socket.send(JSON.stringify(message));
    };
    const query = (request.query ?? {}) as Record<string, string | undefined>;
    // Until sign-in and the authorizer answer, the socket gets nothing (it isn't a client yet).
    let current: Client | null = null;
    let closed = false;
    const signedIn = authenticate(
      { queryToken: query["access_token"] },
      { [ROLE_HEADER]: query["role"], [ACTOR_HEADER]: query["actor"] },
      viewers,
      opts.tokens ?? null,
    );
    signedIn.catch((error: unknown) => {
      if (!(error instanceof SignInError)) return;
      request.log.warn({ detail: error.message, code: error.code }, "live tracks: sign-in refused");
      socket.close(error.status === 503 ? 1011 : 4000 + error.status, error.code);
      closed = true;
    });
    void signedIn
      .then((base) => (opts.authorizer ? resolveViewer(base, opts.authorizer) : base))
      .then(
        (viewer) => {
          if (closed) return;
          current = { viewer, send };
          clients.add(current);
        },
        (error: unknown) => {
          if (error instanceof SignInError) return; // closed above
          request.log.error({ detail: (error as Error).message }, "live tracks: authorizer failed");
          socket.close(1011, "access check failed");
        },
      );

    liveClients.add(1);
    request.log.info({ clients: clients.size }, "live tracks: client connected");
    socket.on("close", () => {
      clearInterval(heartbeat);
      liveClients.add(-1);
      closed = true;
      if (current) clients.delete(current);
      request.log.info({ clients: clients.size }, "live tracks: client disconnected");
    });
  });
}
