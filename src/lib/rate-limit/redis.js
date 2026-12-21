import { Redis } from "@upstash/redis";

import { getUpstashRedisEnv } from "@/lib/config/env";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const REDIS_REQUEST_TIMEOUT_MS = 5_000;

/*
 * ============================================================================
 * Redis Client
 * ============================================================================
 */

const { UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN } =
  getUpstashRedisEnv();

export const redis = new Redis({
  url: UPSTASH_REDIS_REST_URL,
  token: UPSTASH_REDIS_REST_TOKEN,

  // Create a fresh timeout signal for every Redis request.
  signal: () => AbortSignal.timeout(REDIS_REQUEST_TIMEOUT_MS),

  // Disable automatic retries to keep request execution bounded.
  retry: {
    retries: 0,
  },
});
