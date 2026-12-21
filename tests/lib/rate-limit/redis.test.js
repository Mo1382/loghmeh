import { describe, expect, it, vi } from "vitest";

/*
 * ============================================================================
 * Mocks
 * ============================================================================
 */

const { RedisMock, getUpstashRedisEnvMock } = vi.hoisted(() => ({
  RedisMock: vi.fn(function (options) {
    this.options = options;
  }),

  getUpstashRedisEnvMock: vi.fn(() => ({
    UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
  })),
}));

vi.mock("@upstash/redis", () => ({
  Redis: RedisMock,
}));

vi.mock("@/lib/config/env", () => ({
  getUpstashRedisEnv: getUpstashRedisEnvMock,
}));

import { redis } from "@/lib/rate-limit/redis";

/*
 * ============================================================================
 * Initialization snapshots
 * ============================================================================
 *
 * Capture initialization data before Vitest clears mock call history.
 */

const redisInitialization = {
  redisCallCount: RedisMock.mock.calls.length,
  envCallCount: getUpstashRedisEnvMock.mock.calls.length,
  options: RedisMock.mock.calls[0]?.[0],
};

/*
 * ============================================================================
 * Tests
 * ============================================================================
 */

describe("redis.js", () => {
  it("initializes Redis with the expected configuration", () => {
    expect(redisInitialization.envCallCount).toBe(1);
    expect(redisInitialization.redisCallCount).toBe(1);

    expect(redisInitialization.options).toEqual(
      expect.objectContaining({
        url: "https://example.upstash.io",
        token: "test-token",
        retry: {
          retries: 0,
        },
        signal: expect.any(Function),
      })
    );

    expect(redis).toBeInstanceOf(RedisMock);
  });

  it("creates a fresh timeout signal for every request", () => {
    const signalFactory = redisInitialization.options.signal;

    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");

    try {
      const firstSignal = signalFactory();
      const secondSignal = signalFactory();

      expect(timeoutSpy).toHaveBeenCalledTimes(2);

      expect(timeoutSpy).toHaveBeenNthCalledWith(1, 5_000);
      expect(timeoutSpy).toHaveBeenNthCalledWith(2, 5_000);

      expect(firstSignal).toBeInstanceOf(AbortSignal);
      expect(secondSignal).toBeInstanceOf(AbortSignal);

      expect(firstSignal).not.toBe(secondSignal);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
