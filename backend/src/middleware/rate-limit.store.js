const { RedisStore } = require('rate-limit-redis');
const { env } = require('../config/env');
const { getRedisClient, redisKey, withTimeout } = require('../config/redis');
const ApiError = require('../utils/ApiError');

/**
 * Creates a Redis-backed store for express-rate-limit so every backend
 * instance shares the same counters. Returns undefined when Redis is not
 * connected; express-rate-limit then uses its in-memory store.
 * Distributed deployments run with REDIS_MODE=required, which fails startup
 * when Redis is unavailable instead of silently falling back.
 * @param {string} name unique limiter name (also used for the key prefix)
 */
function createRateLimitStore(name) {
  const client = getRedisClient();
  if (!client) {
    if (env.REDIS_MODE === 'required') throw Error('Redis is required for shared rate limiting');
    return undefined;
  }
  const store = new RedisStore({
    prefix: redisKey('ratelimit', name, ''),
    async sendCommand(...args) {
      try {
        return await withTimeout(client.sendCommand(args), env.REDIS_CONNECT_TIMEOUT_MS);
      } catch {
        throw new ApiError(503, 'RATE_LIMIT_UNAVAILABLE', 'Rate limiting is temporarily unavailable');
      }
    },
  });
  // The library loads scripts in its constructor and retries on demand.
  // Observe initialization rejections even when no requests have arrived.
  store.incrementScriptSha.catch(() => {});
  store.getScriptSha.catch(() => {});
  return store;
}

module.exports = { createRateLimitStore };
