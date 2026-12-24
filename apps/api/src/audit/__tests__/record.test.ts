import { describe, expect, it } from "vitest";

import { toAuditRecord } from "../log.js";

const base = { actor: "dev:sam", role: "analyst", action: "view_entity", outcome: "ok" } as const;
const at = new Date("2026-12-24T00:00:00Z");

describe("toAuditRecord", () => {
  it("leaves out an unknown address and browser, so older rows hash the same", () => {
    const record = toAuditRecord(base, "id-1", at);
    expect("ip_address" in record).toBe(false);
    expect("user_agent" in record).toBe(false);
  });

  it("keeps a known address and a trimmed browser string", () => {
    const record = toAuditRecord(
      { ...base, ip: "10.0.0.1", userAgent: "x".repeat(600) },
      "id-1",
      at,
    );
    expect(record.ip_address).toBe("10.0.0.1");
    expect(record.user_agent).toHaveLength(512);
  });

  it("lower-cases a UUID resource id and moves any other id into details", () => {
    const upper = toAuditRecord(
      { ...base, resourceId: "AAAAAAAA-0000-4000-8000-000000000001" },
      "i",
      at,
    );
    expect(upper.resource_id).toBe("aaaaaaaa-0000-4000-8000-000000000001");
    const other = toAuditRecord({ ...base, resourceId: "rule-7" }, "i", at);
    expect(other).toMatchObject({ resource_id: null, details: { resource: "rule-7" } });
  });
});
