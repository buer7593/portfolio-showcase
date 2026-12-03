function createRateLimiter({ now = () => Date.now(), maxEntries = 10000 } = {}) {
  const buckets = new Map();

  function consume(key, policy, cost = 1) {
    const limit = Math.max(1, Number(policy?.limit || 1));
    const windowMs = Math.max(1000, Number(policy?.windowMs || 60000));
    const requestedTokens = Math.max(1, Math.min(limit, Number(cost) || 1));
    const currentTime = now();
    const refillPerMs = limit / windowMs;
    const existing = buckets.get(key);
    const elapsedMs = existing ? Math.max(0, currentTime - existing.updatedAt) : windowMs;
    const tokens = Math.min(limit, (existing?.tokens ?? limit) + elapsedMs * refillPerMs);

    if (tokens < requestedTokens) {
      buckets.set(key, { tokens, updatedAt: currentTime, windowMs });
      prune(currentTime);
      return {
        allowed: false,
        remaining: Math.floor(tokens),
        retryAfterMs: Math.ceil((requestedTokens - tokens) / refillPerMs)
      };
    }

    const remainingTokens = tokens - requestedTokens;
    buckets.set(key, { tokens: remainingTokens, updatedAt: currentTime, windowMs });
    prune(currentTime);
    return {
      allowed: true,
      remaining: Math.floor(remainingTokens),
      retryAfterMs: 0
    };
  }

  function prune(currentTime) {
    if (buckets.size <= maxEntries) return;
    for (const [key, bucket] of buckets) {
      if (currentTime - bucket.updatedAt >= bucket.windowMs) buckets.delete(key);
      if (buckets.size <= maxEntries) break;
    }
    while (buckets.size > maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return {
    consume,
    get size() {
      return buckets.size;
    }
  };
}

export { createRateLimiter };
