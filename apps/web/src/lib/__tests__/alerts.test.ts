import { describe, expect, it } from "vitest";

import type { AlertSummary } from "@idrisi/shared";

import { MAX_TOASTS, withNewAlert, withoutAlert, withoutToast } from "../alerts";

const alert = (id: string): AlertSummary => ({
  id,
  rule_id: null,
  entity_id: null,
  geofence_id: null,
  severity: "warning",
  message: `alert ${id}`,
  context: null,
  triggered_at: "2026-12-23T00:00:00.000Z",
  acknowledged_at: null,
});

describe("alerts state", () => {
  it("adds a new alert to the list and the toasts once", () => {
    let s = withNewAlert({ open: [], toasts: [] }, alert("a"));
    s = withNewAlert(s, alert("a"));
    expect(s.open.map((a) => a.id)).toEqual(["a"]);
    expect(s.toasts.map((a) => a.id)).toEqual(["a"]);
  });

  it("keeps at most a few toasts, newest first", () => {
    let s = { open: [] as AlertSummary[], toasts: [] as AlertSummary[] };
    for (const id of ["a", "b", "c", "d", "e"]) s = withNewAlert(s, alert(id)) as typeof s;
    expect(s.toasts.map((a) => a.id)).toEqual(["e", "d", "c", "b"].slice(0, MAX_TOASTS));
    expect(s.open).toHaveLength(5);
  });

  it("acknowledging removes it everywhere; dismissing only the toast", () => {
    const s = withNewAlert(withNewAlert({ open: [], toasts: [] }, alert("a")), alert("b"));
    expect(withoutAlert(s, "a").open.map((a) => a.id)).toEqual(["b"]);
    const d = withoutToast(s, "b");
    expect(d.toasts.map((a) => a.id)).toEqual(["a"]);
    expect(d.open).toHaveLength(2);
  });
});
