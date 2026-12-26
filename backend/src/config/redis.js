const { createClient } = require('redis');
const { env } = require('./env');

// Shared Redis connection lifecycle. Never log REDIS_URL or credentials.
let client = null;
let lastError = null;
let initPromise = null;
let warned = false;

function rememberError(error) {
  const code = error && (error.code || error.name);
  lastError = typeof code === 'string' && code.length <= 64 ? code : 'redis_error';
  if (!warned) {
    warned = true;
    console.warn(`[redis] connection error (${lastError})`);
  }
}

function createRedisClient(
  url,
  { connectTimeout = env.REDIS_CONNECT_TIMEOUT_MS, required = env.REDIS_MODE === 'required' } = {}
) {
  const redis = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout,
      // Keep trying in distributed (required) mode; optional mode gives up
      // quickly and falls back to PostgreSQL rather than hanging requests.
      reconnectStrategy: (retries) => {
        if (!required && retries >= 3) return false;
        return Math.min(100 * (retries + 1), 2000);
      },
    },
  });
  redis.on('error', rememberError);
  redis.on('ready', () => {
    lastError = null;
  });
  return redis;
}

function withTimeout(promise, ms, message = 'Redis operation timed out') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Connects to Redis according to REDIS_MODE.
 * - disabled: no connection, feature helpers fall back to PostgreSQL.
 * - optional: connect when possible; on failure return null and keep serving.
 * - required: throw when Redis cannot be reached (distributed mode fails fast).
 */
async function initRedis() {
  if (env.REDIS_MODE === 'disabled') return null;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!env.REDIS_URL) {
      throw new Error('Redis configuration missing: REDIS_URL is not set');
    }
    const next = createRedisClient(env.REDIS_URL);
    client = next;
    warned = false;
    try {
      await withTimeout(
        next.connect().then(() => next.ping()),
        env.REDIS_CONNECT_TIMEOUT_MS + 500,
        'Redis connection timed out'
      );
      lastError = null;
      return next;
    } catch (_error) {
      lastError = 'unavailable';
      try {
        await next.disconnect();
      } catch (_disconnectError) {
        // Already closed.
      }
      if (client === next) client = null;
      initPromise = null;
      if (env.REDIS_MODE === 'required') {
        throw new Error('Redis is required but unavailable (REDIS_MODE=required)');
      }
      console.warn('[redis] optional mode: Redis unavailable; using PostgreSQL fallbacks.');
      return null;
    }
  })();

  return initPromise;
}

function getRedisClient() {
  return client?.isReady ? client : null;
}

async function checkRedisHealth() {
  if (env.REDIS_MODE === 'disabled') {
    return { status: 'disabled', configured: false };
  }
  const active = getRedisClient();
  if (!active) {
    return { status: 'unavailable', configured: true, mode: env.REDIS_MODE };
  }
  try {
    const pong = await withTimeout(active.ping(), env.REDIS_CONNECT_TIMEOUT_MS);
    if (pong !== 'PONG') throw new Error('Unexpected ping response');
    return { status: 'connected', configured: true, mode: env.REDIS_MODE };
  } catch (_error) {
    return { status: 'unavailable', configured: true, mode: env.REDIS_MODE };
  }
}

async function closeRedis() {
  const active = client;
  client = null;
  initPromise = null;
  if (!active) return;
  try {
    if (active.isOpen) {
      await withTimeout(active.quit(), 2000, 'Redis quit timed out');
    }
  } catch (_error) {
    try {
      await active.disconnect();
    } catch (_disconnectError) {
      // Already closed.
    }
  }
}

function redisKey(...parts) {
  return `${env.REDIS_KEY_PREFIX}${parts.join(':')}`;
}

function getRedisState() {
  return {
    mode: env.REDIS_MODE,
    configured: env.REDIS_MODE !== 'disabled' && Boolean(env.REDIS_URL),
    connected: Boolean(getRedisClient()),
    lastError,
  };
}

module.exports = {
  createRedisClient,
  initRedis,
  getRedisClient,
  checkRedisHealth,
  closeRedis,
  redisKey,
  getRedisState,
  withTimeout,
};
