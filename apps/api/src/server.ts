/**
 * The Fastify server: tRPC under `/trpc`, and `GET /healthz`.
 *
 * `buildServer` takes its database and logger settings as arguments, so
 * tests run it with `inject()` against a throwaway schema or a stub.
 */
import cors from "@fastify/cors";
import { SpanKind, SpanStatusCode, isSpanContextValid, type Span } from "@opentelemetry/api";
import { getTracer, lazyHistogram } from "bayt-al-hikma/telemetry";
import { TRPCError } from "@trpc/server";
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from "@trpc/server/adapters/fastify";
import type { TokenVerifier } from "bayt-al-hikma/auth";
import Fastify, { LogController, type FastifyInstance } from "fastify";
import { Writable } from "node:stream";

import { postgresAuditSink, type AuditSink } from "./audit/log.js";
import type { Queryable } from "./db/client.js";
import { databaseLabels, type LabelLookup } from "./security/labels.js";
import { builtInAuthorizer, type Authorizer } from "./security/authz.js";
import { resolveViewer, type ViewerSettings } from "./security/roles.js";
import { authenticate, SignInError } from "./security/signin.js";
import { registerGateway } from "./realtime/gateway.js";
import type { AlertHub, TrackHub } from "./realtime/hub.js";
import { appRouter, type AppRouter } from "./routers/index.js";

export interface ServerOptions {
  readonly db: Queryable;
  /** Pino level, or false for no logs (tests). @default "info" */
  readonly logLevel?: "debug" | "info" | "warn" | "error" | false;
  readonly corsOrigins?: readonly string[];
  /** Plan 16: access decisions. @default the built-in role table */
  readonly authorizer?: Authorizer;
  /** Plan 16: who requests run as. @default analyst, no dev role switcher */
  readonly viewers?: ViewerSettings;
  /**
   * Plan 07: also send every log line here (an OTLP log stream to the
   * Collector), besides stdout. Absent or null: stdout only.
   */
  readonly logStream?: { write(chunk: string): unknown } | null;
  /** Plan 16: check OIDC access tokens (sign-in on). Absent or null: no sign-in. */
  readonly tokens?: TokenVerifier | null;
  /**
   * Plan 16: where audit rows go. Default: `audit_log` through `db` when it
   * is a pool (has `connect`), none for a stub.
   */
  readonly audit?: AuditSink | null;
  /** `/healthz` reports the database down after this long. @default 2000 */
  readonly healthTimeoutMs?: number;
  /** Plan 08: serve `GET /ws/tracks` from this hub. Absent: no live feed. */
  readonly realtime?: {
    readonly hub: TrackHub;
    readonly alerts?: AlertHub;
    readonly heartbeatMs?: number;
    /** Plan 16: classification labels for the feed. @default looked up in `db` */
    readonly labels?: LabelLookup;
  };
}

export const SERVICE = "idrisi-api";

/** A stream that writes each log line to stdout and to `extra`. */
function teeToStdout(extra: { write(chunk: string): unknown }): Writable {
  return new Writable({
    decodeStrings: false,
    write(chunk: string | Buffer, _encoding, done) {
      const text = String(chunk);
      process.stdout.write(text);
      extra.write(text);
      done();
    },
  });
}

const SIGN_IN_CODES = {
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  503: "SERVICE_UNAVAILABLE",
} as const satisfies Record<SignInError["status"], TRPCError["code"]>;

// One SERVER span and one duration sample per request (Plan 06). No-ops
// until main starts the SDK.
const tracer = getTracer("@idrisi/api");
// Lazy: the instrument is made on first use, so it records once the SDK runs.
const requestDuration = lazyHistogram("@idrisi/api", "http.server.request.duration", {
  description: "Duration of HTTP server requests",
  unit: "s",
});
const requestSpans = new WeakMap<object, Span>();

async function pingDb(db: Queryable, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      db.query("SELECT 1"),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function buildServer(options: ServerOptions): Promise<FastifyInstance> {
  const level = options.logLevel ?? "info";
  const app = Fastify({
    logger:
      level === false
        ? false
        : {
            level,
            // Same line shape as the worker's logs: ISO time, service, level name.
            base: { service: SERVICE },
            timestamp: () => `,"time":"${new Date().toISOString()}"`,
            formatters: { level: (label) => ({ level: label }) },
            ...(options.logStream ? { stream: teeToStdout(options.logStream) } : {}),
          },
    // One line per request from the onResponse hook below, instead of two.
    logController: new LogController({ disableRequestLogging: true }),
  });

  app.addHook("onRequest", async (request) => {
    const route = request.routeOptions.url ?? request.url.split("?")[0] ?? request.url;
    const span = tracer.startSpan(`${request.method} ${route}`, {
      kind: SpanKind.SERVER,
      attributes: {
        "http.request.method": request.method,
        "http.route": route,
        "url.path": request.url.split("?")[0] ?? request.url,
      },
    });
    requestSpans.set(request, span);
    // Every log line of this request names its trace, so OpenObserve links the two.
    const sc = span.spanContext();
    if (isSpanContextValid(sc)) {
      request.log = request.log.child({ trace_id: sc.traceId, span_id: sc.spanId });
    }
  });

  app.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions.url ?? "unknown";
    const span = requestSpans.get(request);
    if (span) {
      span.setAttribute("http.response.status_code", reply.statusCode);
      if (reply.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
      requestSpans.delete(request);
    }
    requestDuration.record(reply.elapsedTime / 1000, {
      "http.request.method": request.method,
      "http.route": route,
      "http.response.status_code": reply.statusCode,
    });
    const record = {
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      duration_ms: Math.round(reply.elapsedTime),
    };
    if (request.url === "/healthz" && reply.statusCode === 200) {
      request.log.debug(record, "request");
    } else {
      request.log.info(record, "request");
    }
  });

  if (options.corsOrigins && options.corsOrigins.length > 0) {
    await app.register(cors, { origin: [...options.corsOrigins] });
  }

  const viewers = options.viewers ?? { defaultRole: "analyst", devRoleSwitcher: false };
  const authorizer = options.authorizer ?? builtInAuthorizer;
  const tokens = options.tokens ?? null;
  if (options.realtime) {
    await registerGateway(app, {
      hub: options.realtime.hub,
      ...(options.realtime.alerts ? { alerts: options.realtime.alerts } : {}),
      allowedOrigins: options.corsOrigins ?? [],
      ...(options.realtime.heartbeatMs ? { heartbeatMs: options.realtime.heartbeatMs } : {}),
      viewers,
      authorizer,
      tokens,
      labels: options.realtime.labels ?? databaseLabels(options.db),
    });
  }

  app.get("/healthz", async (request, reply) => {
    try {
      await pingDb(options.db, options.healthTimeoutMs ?? 2000);
      return { status: "ok", db: "ok" };
    } catch (error) {
      request.log.warn({ detail: (error as Error).message }, "healthz: database unreachable");
      return reply.code(503).send({ status: "error", db: "unreachable" });
    }
  });

  const audit =
    options.audit !== undefined
      ? options.audit
      : "connect" in options.db && typeof options.db.connect === "function"
        ? postgresAuditSink(options.db as Pick<import("pg").Pool, "connect">)
        : null;

  await app.register(fastifyTRPCPlugin, {
    prefix: "/trpc",
    trpcOptions: {
      router: appRouter,
      createContext: async ({ req }) => {
        let signedIn;
        try {
          signedIn = await authenticate(
            { authorization: req.headers.authorization },
            req.headers,
            viewers,
            tokens,
          );
        } catch (error) {
          if (!(error instanceof SignInError)) throw error;
          if (error.status === 503)
            req.log.error({ detail: error.message }, "sign-in check failed");
          throw new TRPCError({
            code: SIGN_IN_CODES[error.status],
            message: error.status === 503 ? "Sign-in can't be checked right now" : error.message,
          });
        }
        return {
          db: options.db,
          authorizer,
          viewer: await resolveViewer(signedIn, authorizer),
          client: { ip: req.ip || null, userAgent: req.headers["user-agent"] ?? null },
          ...(audit ? { audit } : {}),
        };
      },
      onError({ error, path }) {
        if (error.code === "INTERNAL_SERVER_ERROR") {
          app.log.error({ path, detail: error.message }, "trpc error");
        }
      },
    },
  } satisfies FastifyTRPCPluginOptions<AppRouter>);

  return app;
}
