import { afterEach, describe, expect, it, vi } from "vitest";

import { createCooldownLimiter } from "@/lib/rate-limit/cooldown-limiter";

const { redisMock } = vi.hoisted(() => ({
  redisMock: {
    set: vi.fn(),
    pttl: vi.fn(),
  },
}));

vi.mock("@/lib/rate-limit/redis", () => ({
  redis: redisMock,
}));

const NOW = 1_800_000_000_000;

const LIMITER_NAME = "auth:resend-verification-code:email-cooldown";

const IDENTIFIER = "auth:resend-verification-code:email:user-123";

const COOLDOWN_MS = 120_000;

function createTimeoutError() {
  return new DOMException("The operation timed out", "TimeoutError");
}

function createLimiter() {
  return createCooldownLimiter({
    name: LIMITER_NAME,
    cooldownSeconds: 120,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("createCooldownLimiter", () => {
  describe("limit()", () => {
    it("allows a request and creates a cooldown key atomically", async () => {
      vi.spyOn(Date, "now").mockReturnValue(NOW);

      redisMock.set.mockResolvedValue("OK");

      const limiter = createLimiter();

      const result = await limiter.limit(IDENTIFIER);

      expect(redisMock.set).toHaveBeenCalledOnce();

      expect(redisMock.set).toHaveBeenCalledWith(
        `loghmeh:${LIMITER_NAME}:${IDENTIFIER}`,
        "1",
        {
          nx: true,
          px: COOLDOWN_MS,
        }
      );

      expect(redisMock.pttl).not.toHaveBeenCalled();

      expect(result).toEqual({
        success: true,
        limit: 1,
        remaining: 0,
        reset: NOW + COOLDOWN_MS,
      });
    });

    it("rejects a request while the cooldown is active", async () => {
      vi.spyOn(Date, "now").mockReturnValue(NOW);

      redisMock.set.mockResolvedValue(null);
      redisMock.pttl.mockResolvedValue(85_000);

      const limiter = createLimiter();

      const result = await limiter.limit(IDENTIFIER);

      expect(redisMock.pttl).toHaveBeenCalledWith(
        `loghmeh:${LIMITER_NAME}:${IDENTIFIER}`
      );

      expect(result).toEqual({
        success: false,
        limit: 1,
        remaining: 0,
        reset: NOW + 85_000,
      });
    });

    it("retries when the cooldown key expires between SET and PTTL", async () => {
      vi.spyOn(Date, "now").mockReturnValue(NOW);

      redisMock.set.mockResolvedValueOnce(null).mockResolvedValueOnce("OK");

      redisMock.pttl.mockResolvedValueOnce(-2);

      const limiter = createLimiter();

      const result = await limiter.limit(IDENTIFIER);

      expect(redisMock.set).toHaveBeenCalledTimes(2);
      expect(redisMock.pttl).toHaveBeenCalledOnce();

      expect(result).toEqual({
        success: true,
        limit: 1,
        remaining: 0,
        reset: NOW + COOLDOWN_MS,
      });
    });

    it("rejects identifiers with invalid values", async () => {
      const limiter = createLimiter();

      await expect(limiter.limit("")).rejects.toThrow(
        "Rate limit identifier is required."
      );

      await expect(limiter.limit(" user-123 ")).rejects.toThrow(
        "Rate limit identifier must not contain surrounding whitespace."
      );

      expect(redisMock.set).not.toHaveBeenCalled();
    });

    it("fails when an existing cooldown key has no expiration", async () => {
      redisMock.set.mockResolvedValue(null);
      redisMock.pttl.mockResolvedValue(-1);

      const limiter = createLimiter();

      await expect(limiter.limit(IDENTIFIER)).rejects.toThrow(
        "Cooldown key exists without an expiration."
      );
    });

    it("propagates a Redis SET timeout error", async () => {
      const timeoutError = createTimeoutError();

      redisMock.set.mockRejectedValue(timeoutError);

      const limiter = createLimiter();

      await expect(limiter.limit(IDENTIFIER)).rejects.toBe(timeoutError);

      expect(redisMock.set).toHaveBeenCalledOnce();
      expect(redisMock.pttl).not.toHaveBeenCalled();
    });

    it("propagates a Redis PTTL timeout error", async () => {
      const timeoutError = createTimeoutError();

      redisMock.set.mockResolvedValue(null);
      redisMock.pttl.mockRejectedValue(timeoutError);

      const limiter = createLimiter();

      await expect(limiter.limit(IDENTIFIER)).rejects.toBe(timeoutError);

      expect(redisMock.set).toHaveBeenCalledOnce();
      expect(redisMock.pttl).toHaveBeenCalledOnce();
    });
  });

  describe("getRemaining()", () => {
    it("returns no cooldown when the key does not exist", async () => {
      vi.spyOn(Date, "now").mockReturnValue(NOW);

      redisMock.pttl.mockResolvedValue(-2);

      const limiter = createLimiter();

      const result = await limiter.getRemaining(IDENTIFIER);

      expect(result).toEqual({
        remaining: 1,
        reset: NOW,
        limit: 1,
      });
    });

    it("returns the remaining cooldown without consuming it", async () => {
      vi.spyOn(Date, "now").mockReturnValue(NOW);

      redisMock.pttl.mockResolvedValue(85_000);

      const limiter = createLimiter();

      const result = await limiter.getRemaining(IDENTIFIER);

      expect(redisMock.pttl).toHaveBeenCalledOnce();

      expect(redisMock.set).not.toHaveBeenCalled();

      expect(result).toEqual({
        remaining: 0,
        reset: NOW + 85_000,
        limit: 1,
      });
    });

    it("treats a key with zero remaining TTL as available", async () => {
      vi.spyOn(Date, "now").mockReturnValue(NOW);

      redisMock.pttl.mockResolvedValue(0);

      const limiter = createLimiter();

      const result = await limiter.getRemaining(IDENTIFIER);

      expect(result).toEqual({
        remaining: 1,
        reset: NOW,
        limit: 1,
      });
    });

    it("rejects an invalid TTL response", async () => {
      redisMock.pttl.mockResolvedValue("invalid");

      const limiter = createLimiter();

      await expect(limiter.getRemaining(IDENTIFIER)).rejects.toThrow(
        "Redis returned an invalid cooldown TTL."
      );
    });

    it("fails when an existing key has no expiration", async () => {
      redisMock.pttl.mockResolvedValue(-1);

      const limiter = createLimiter();

      await expect(limiter.getRemaining(IDENTIFIER)).rejects.toThrow(
        "Cooldown key exists without an expiration."
      );
    });

    it("propagates a Redis PTTL timeout from getRemaining()", async () => {
      const timeoutError = createTimeoutError();

      redisMock.pttl.mockRejectedValue(timeoutError);

      const limiter = createLimiter();

      await expect(limiter.getRemaining(IDENTIFIER)).rejects.toBe(timeoutError);

      expect(redisMock.pttl).toHaveBeenCalledOnce();
      expect(redisMock.set).not.toHaveBeenCalled();
    });
  });
});
