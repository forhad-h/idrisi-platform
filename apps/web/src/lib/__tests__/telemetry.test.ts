import { describe, expect, it } from "vitest";

import { pageLoadSpan } from "../telemetry";

const entry = {
  startTime: 0,
  responseStart: 120.4,
  domInteractive: 400,
  domContentLoadedEventEnd: 450.6,
  loadEventEnd: 900,
  transferSize: 2048,
  type: "navigate",
};

describe("pageLoadSpan", () => {
  it("is null until the load event has finished", () => {
    expect(pageLoadSpan({ ...entry, loadEventEnd: 0 }, 1_000, "/")).toBeNull();
  });

  it("spans navigation start to load end, in epoch ms", () => {
    const span = pageLoadSpan(entry, 1_700_000_000_000, "/");
    expect(span?.start).toBe(1_700_000_000_000);
    expect(span?.end).toBe(1_700_000_000_900);
    expect(span?.attributes).toEqual({
      "url.path": "/",
      "page.ttfb_ms": 120,
      "page.dom_interactive_ms": 400,
      "page.dom_content_loaded_ms": 451,
      "page.load_ms": 900,
      "page.navigation_type": "navigate",
      "page.transfer_bytes": 2048,
    });
  });
});
