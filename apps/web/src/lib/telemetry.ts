/**
 * Browser telemetry (Plan 07). One `page.load` span per visit, built from the
 * browser's navigation timing and sent over OTLP/HTTP to the OTel Collector,
 * which allows the map's origin (CORS). Loaded only when
 * `NEXT_PUBLIC_OTEL_EXPORTER_OTLP_ENDPOINT` is set (see MapLoader).
 *
 * Uses the OpenTelemetry SDK directly; nothing here is idrisi-specific beyond
 * the span name, so a shared browser helper can move to bayt-al-hikma once a
 * second platform needs one.
 */
import { SpanKind, type Attributes, type Tracer } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";

/** The fields of `PerformanceNavigationTiming` the span uses. */
export interface NavigationTiming {
  readonly startTime: number;
  readonly responseStart: number;
  readonly domInteractive: number;
  readonly domContentLoadedEventEnd: number;
  readonly loadEventEnd: number;
  readonly transferSize?: number;
  readonly type?: string;
}

export interface PageLoadSpan {
  /** Epoch milliseconds. */
  readonly start: number;
  readonly end: number;
  readonly attributes: Attributes;
}

const ms = (value: number) => Math.round(value);

/**
 * The page-load span for one navigation entry, or null while the page is still
 * loading (`loadEventEnd` is 0 until the load event finishes). Only the path is
 * recorded, never the query string, which can carry ids.
 */
export function pageLoadSpan(
  entry: NavigationTiming,
  timeOrigin: number,
  path: string,
): PageLoadSpan | null {
  if (!(entry.loadEventEnd > 0)) return null;
  const attributes: Attributes = {
    "url.path": path,
    "page.ttfb_ms": ms(entry.responseStart - entry.startTime),
    "page.dom_interactive_ms": ms(entry.domInteractive - entry.startTime),
    "page.dom_content_loaded_ms": ms(entry.domContentLoadedEventEnd - entry.startTime),
    "page.load_ms": ms(entry.loadEventEnd - entry.startTime),
  };
  if (entry.type) attributes["page.navigation_type"] = entry.type;
  if (entry.transferSize !== undefined) attributes["page.transfer_bytes"] = entry.transferSize;
  return {
    start: timeOrigin + entry.startTime,
    end: timeOrigin + entry.loadEventEnd,
    attributes,
  };
}

function recordPageLoad(tracer: Tracer, span: PageLoadSpan): void {
  tracer
    .startSpan("page.load", {
      kind: SpanKind.CLIENT,
      startTime: span.start,
      attributes: span.attributes,
    })
    .end(span.end);
}

/** Starts the SDK and records the page load once it finishes. Returns a stop function. */
export function startBrowserTelemetry(endpoint: string, serviceName: string): () => void {
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      "service.name": serviceName,
      "service.namespace": "idrisi",
    }),
    spanProcessors: [
      new BatchSpanProcessor({
        exporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
      }),
    ],
  });
  const tracer = provider.getTracer("@idrisi/web");
  let recorded = false;
  const tryRecord = () => {
    if (recorded) return;
    const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    const span = entry && pageLoadSpan(entry, performance.timeOrigin, location.pathname);
    if (!span) return;
    recorded = true;
    recordPageLoad(tracer, span);
    void provider.forceFlush();
  };
  // loadEventEnd is set just after the load handlers run, hence the timeout.
  const onLoad = () => setTimeout(tryRecord, 0);
  if (document.readyState === "complete") onLoad();
  else window.addEventListener("load", onLoad, { once: true });
  const flush = () => void provider.forceFlush();
  window.addEventListener("pagehide", flush);
  return () => {
    window.removeEventListener("load", onLoad);
    window.removeEventListener("pagehide", flush);
    void provider.shutdown();
  };
}
