/**
 * Against a real Cerbos PDP running infra/cerbos/policies (TEST_CERBOS_URL):
 * the API's built-in role table must agree with the policies decision for
 * decision, so tests and a Cerbos-less dev API behave like production.
 */
import { describe, expect, it } from "vitest";

import { builtInAuthorizer, cerbosAuthorizer, decisionTable } from "../authz.js";

const url = process.env["TEST_CERBOS_URL"]?.trim() || undefined;

describe.skipIf(!url)("Cerbos policies (real PDP)", () => {
  it("decide exactly like the built-in role table", async () => {
    const cerbos = cerbosAuthorizer(url ?? "");
    expect(await decisionTable(cerbos)).toEqual(await decisionTable(builtInAuthorizer));
  });
});
