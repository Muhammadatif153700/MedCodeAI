const crypto = require('crypto');
const { env } = require('../config/env');
const { getRedisClient, redisKey, withTimeout } = require('../config/redis');

// Cache-aside layer for non-sensitive reference data (payers, plans, rules,
// claim-edit rules, rate references and code libraries). Clinical records,
// passwords, tokens and validation/claim decisions are never cached here.

function versionKey(namespace) {
  return redisKey('cache', 'version', namespace);
}

function entryKey(namespace, version, key) {
  return redisKey('cache', 'entry', namespace, `v${version}`, key);
}

function stableKey(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableKey(value[k])}`)
    .join(',')}}`;
}

function hashKey(value) {
  return crypto.createHash('sha256').update(stableKey(value)).digest('hex');
}

async function currentVersion(client, namespace) {
  const key = versionKey(namespace);
  let version = await client.get(key);
  if (version === null) {
    await client.set(key, crypto.randomUUID(), { NX: true });
    version = await client.get(key);
  }
  if (version === null) throw Error('Missing cache generation');
  return version;
}

/**
 * Reads a reference entry from Redis. On a miss the loader runs and the
 * successful result is stored with the configured TTL. Any Redis problem
 * falls back to the authoritative PostgreSQL loader.
 * @returns {Promise<{value: any, status: 'HIT'|'MISS'|'BYPASS'}>}
 */
async function cachedReference({ namespace, key, ttlSeconds = env.REFERENCE_CACHE_TTL_SECONDS, loader }) {
  const client = getRedisClient();
  if (!client) {
    return { value: await loader(), status: 'BYPASS' };
  }
  let cacheKey;
  try {
    const version = await withTimeout(currentVersion(client, namespace), env.REDIS_CONNECT_TIMEOUT_MS);
    cacheKey = entryKey(namespace, version, key);
    const hit = await withTimeout(client.get(cacheKey), env.REDIS_CONNECT_TIMEOUT_MS);
    if (hit !== null) {
      return { value: JSON.parse(hit), status: 'HIT' };
    }
  } catch (_error) {
    return { value: await loader(), status: 'BYPASS' };
  }

  const value = await loader();
  try {
    await withTimeout(client.set(cacheKey, JSON.stringify(value), { EX: ttlSeconds }), env.REDIS_CONNECT_TIMEOUT_MS);
  } catch (_error) {
    return { value, status: 'BYPASS' };
  }
  return { value, status: 'MISS' };
}

/**
 * Invalidates every cached entry in one or more namespaces by incrementing
 * their shared generations. Old entries become unreachable and expire.
 * @param {string[]} namespaces
 * @returns {Promise<boolean>} true when Redis acknowledged the invalidation
 */
async function invalidateReferenceNamespaces(namespaces) {
  const client = getRedisClient();
  if (!client) return false;
  const unique = [...new Set(namespaces)];
  try {
    const multi = client.multi();
    for (const namespace of unique) multi.set(versionKey(namespace), crypto.randomUUID());
    await withTimeout(multi.exec(), env.REDIS_CONNECT_TIMEOUT_MS);
    return true;
  } catch (_error) {
    return false;
  }
}

function getCacheInfo() {
  return {
    ttlSeconds: env.REFERENCE_CACHE_TTL_SECONDS,
    redisBacked: Boolean(getRedisClient()),
  };
}

module.exports = {
  cachedReference,
  invalidateReferenceNamespaces,
  stableKey,
  hashKey,
  getCacheInfo,
};
