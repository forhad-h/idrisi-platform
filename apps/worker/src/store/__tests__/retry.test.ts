import { describe, expect, it, vi } from "vitest";

import { retryOnConflict } from "../observations.js";

const pgError = (code: string) => Object.assign(new Error(code), { code });

describe("retryOnConflict", () => {
  it("runs the transaction again after a deadlock", async () => {
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(pgError("40P01"))
      .mockResolvedValueOnce("stored");
    await expect(retryOnConflict(attempt, 4, 1)).resolves.toBe("stored");
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last try", async () => {
    const attempt = vi.fn(async () => {
      throw pgError("40001");
    });
    await expect(retryOnConflict(attempt, 3, 1)).rejects.toThrow("40001");
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it("doesn't retry other errors", async () => {
    const attempt = vi.fn(async () => {
      throw pgError("23505");
    });
    await expect(retryOnConflict(attempt, 4, 1)).rejects.toThrow("23505");
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});
