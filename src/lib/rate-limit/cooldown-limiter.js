import { redis } from "./redis";

const MAX_ACQUIRE_ATTEMPTS = 3;

function validateIdentifier(identifier) {
  if (typeof identifier !== "string" || identifier.trim().length === 0) {
    throw new TypeError("Rate limit identifier is required.");
  }

  if (identifier !== identifier.trim()) {
    throw new TypeError(
      "Rate limit identifier must not contain surrounding whitespace."
    );
  }
}

function validateTtl(ttl) {
  if (!Number.isInteger(ttl) || ttl < -2) {
    throw new Error("Redis returned an invalid cooldown TTL.");
  }

  return ttl;
}

export function createCooldownLimiter({ name, cooldownSeconds }) {
  if (
    typeof name !== "string" ||
    name.trim().length === 0 ||
    name !== name.trim()
  ) {
    throw new TypeError("Cooldown limiter name is required.");
  }

  if (
    !Number.isSafeInteger(cooldownSeconds) ||
    cooldownSeconds <= 0 ||
    !Number.isSafeInteger(cooldownSeconds * 1000)
  ) {
    throw new TypeError("Cooldown duration must be a positive integer.");
  }

  const keyPrefix = `loghmeh:${name}`;
  const cooldownMs = cooldownSeconds * 1000;

  function getKey(identifier) {
    validateIdentifier(identifier);

    return `${keyPrefix}:${identifier}`;
  }

  async function getTtl(key) {
    return validateTtl(await redis.pttl(key));
  }

  /**
   * Atomically acquire a cooldown for an identifier.
   */
  async function limit(identifier) {
    const key = getKey(identifier);

    for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt += 1) {
      const result = await redis.set(key, "1", {
        nx: true,
        px: cooldownMs,
      });

      if (result === "OK") {
        return {
          success: true,
          limit: 1,
          remaining: 0,
          reset: Date.now() + cooldownMs,
        };
      }

      if (result !== null) {
        throw new Error("Redis returned an invalid cooldown SET response.");
      }

      const ttl = await getTtl(key);

      if (ttl > 0 || ttl === 0) {
        return {
          success: false,
          limit: 1,
          remaining: 0,
          reset: Date.now() + ttl,
        };
      }

      // The key expired between SET and PTTL. Try acquiring it again.
      if (ttl === -2) {
        continue;
      }

      // -1 means the key exists without an expiration.
      if (ttl === -1) {
        throw new Error("Cooldown key exists without an expiration.");
      }
    }

    throw new Error("Could not establish the cooldown state.");
  }

  /**
   * Read the remaining cooldown without consuming or extending it.
   */
  async function getRemaining(identifier) {
    const key = getKey(identifier);
    const ttl = await getTtl(key);

    if (ttl === -2 || ttl === 0) {
      return {
        remaining: 1,
        reset: Date.now(),
        limit: 1,
      };
    }

    if (ttl === -1) {
      throw new Error("Cooldown key exists without an expiration.");
    }

    if (ttl > 0) {
      return {
        remaining: 0,
        reset: Date.now() + ttl,
        limit: 1,
      };
    }

    throw new Error("Redis returned an invalid cooldown TTL.");
  }

  return {
    limit,
    getRemaining,
  };
}
