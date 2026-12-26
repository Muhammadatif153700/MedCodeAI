const { randomUUID } = require('node:crypto');
const { env } = require('../config/env');
const { prisma } = require('../config/prisma');
const { getRedisClient, redisKey, withTimeout } = require('../config/redis');
const { BloomFilter } = require('./bloom-filter');

// Shared Bloom-filter membership layer for the ICD-10, CPT and HCPCS code
// catalogs. PostgreSQL remains authoritative: a "possibly present" answer
// always verifies the row in PostgreSQL. A negative is only a lookup hint.
const BLOOM_KINDS = Object.freeze({
  icd10: { model: 'icd10Code', label: 'ICD-10-CM' },
  cpt: { model: 'cptCode', label: 'CPT' },
  hcpcs: { model: 'hcpcsCode', label: 'HCPCS' },
});

const localSnapshots = new Map();
const localDirty = new Set();

function isBloomKind(kind) {
  return Object.prototype.hasOwnProperty.call(BLOOM_KINDS, kind);
}

function normalizeCode(code) {
  return String(code ?? '').trim().toUpperCase();
}

function versionKey(kind) {
  return redisKey('catalog', kind, 'version');
}

function snapshotKey(kind) {
  return redisKey('catalog', kind, 'bloom');
}

const redisOperation = promise => withTimeout(promise, env.REDIS_CONNECT_TIMEOUT_MS);

async function loadCodesFromDatabase(kind) {
  const config = BLOOM_KINDS[kind];
  const rows = await prisma[config.model].findMany({ select: { code: true } });
  // Deduplicate so repeated rows never inflate the insertion count.
  return [...new Set(rows.map((row) => normalizeCode(row.code)).filter(Boolean))];
}

function buildSnapshot(codes) {
  const capacity = Math.max(env.BLOOM_EXPECTED_ITEMS, codes.length);
  const filter = new BloomFilter({
    capacity,
    falsePositiveRate: env.BLOOM_FALSE_POSITIVE_RATE,
  });
  for (const code of codes) filter.add(code);
  return {
    filter,
    itemCount: codes.length,
    builtAt: new Date().toISOString(),
  };
}

function serializeSnapshot(version, snapshot) {
  return JSON.stringify({
    version,
    builtAt: snapshot.builtAt,
    itemCount: snapshot.itemCount,
    bloom: snapshot.filter.toJSON(),
  });
}

function parseSnapshot(raw) {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed.version !== 'string') throw new Error('Invalid Bloom snapshot metadata');
  return {
    version: parsed.version,
    builtAt: parsed.builtAt,
    itemCount: parsed.itemCount,
    filter: BloomFilter.fromJSON(parsed.bloom),
  };
}

async function ensureSharedVersion(client, kind) {
  const key = versionKey(kind);
  let version = await redisOperation(client.get(key));
  if (version === null) {
    await redisOperation(client.set(key, randomUUID(), { NX: true }));
    version = await redisOperation(client.get(key));
  }
  if (!version) throw Error('Missing catalog generation');
  return version;
}

async function buildAndStoreShared(client, kind, version) {
  const codes = await loadCodesFromDatabase(kind);
  const snapshot = buildSnapshot(codes);
  const shared = { ...snapshot, version };
  const published = await redisOperation(client.eval(
    "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end " +
    "redis.call('SET', KEYS[2], ARGV[2]); return 1",
    { keys: [versionKey(kind), snapshotKey(kind)], arguments: [version, serializeSnapshot(version, snapshot)] }
  ));
  if (!published) return null;
  localSnapshots.set(kind, shared);
  return shared;
}

/** Rebuilds the shared snapshot for a kind after a catalog mutation. */
async function refreshKind(kind) {
  if (!isBloomKind(kind)) return null;
  const client = getRedisClient();
  if (!client) {
    localDirty.add(kind);
    try {
      if (env.REDIS_MODE !== 'disabled') return null;
      const snapshot = buildSnapshot(await loadCodesFromDatabase(kind));
      const local = { ...snapshot, version: 'local' };
      localSnapshots.set(kind, local);
      localDirty.delete(kind);
      return local;
    } catch (_error) {
      localSnapshots.delete(kind);
      return null;
    }
  }
  try {
    const version = randomUUID();
    await redisOperation(client.set(versionKey(kind), version));
    return await buildAndStoreShared(client, kind, version);
  } catch (_error) {
    // The version bump (if any) already makes older snapshots stale; drop the
    // local copy so lookups fall back to PostgreSQL until a refresh succeeds.
    localSnapshots.delete(kind);
    localDirty.add(kind);
    return null;
  }
}

async function refreshAllBloomFilters() {
  const results = {};
  for (const kind of Object.keys(BLOOM_KINDS)) {
    const snapshot = await refreshKind(kind);
    results[kind] = snapshot ? { refreshed: true, itemCount: snapshot.itemCount } : { refreshed: false };
  }
  return results;
}

/** Marks a namespace stale; the next lookup rebuilds from PostgreSQL. */
async function markStale(kind) {
  if (!isBloomKind(kind)) return;
  localSnapshots.delete(kind);
  localDirty.add(kind);
  const client = getRedisClient();
  if (!client) return;
  try {
    await redisOperation(client.set(versionKey(kind), randomUUID()));
  } catch (_error) {
    // Lookups detect the unavailable Redis client and use PostgreSQL.
  }
}

/**
 * Called after a reference-code mutation (create/delete) committed to
 * PostgreSQL. Bumps the shared catalog version and rebuilds the snapshot so
 * every instance observes the change, including brand-new codes.
 */
async function onCatalogChanged(kind) {
  if (!isBloomKind(kind)) return false;
  const snapshot = await refreshKind(kind);
  return Boolean(snapshot);
}

async function snapshotForLookup(client, kind) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const version = await ensureSharedVersion(client, kind);
    let snapshot = localSnapshots.get(kind);
    if (!snapshot || snapshot.version !== version) {
      const raw = await redisOperation(client.get(snapshotKey(kind)));
      let shared = null;
      if (raw) {
        try {
          shared = parseSnapshot(raw);
        } catch (_error) {
          shared = null;
        }
      }
      if (!shared || shared.version !== version) {
        shared = await buildAndStoreShared(client, kind, version);
      }
      if (!shared) continue;
      snapshot = shared;
      localSnapshots.set(kind, shared);
    }
    // If a mutation bumped the version while we loaded, retry once. On a
    // repeated race we return "unknown" so the caller uses PostgreSQL.
    const latest = await redisOperation(client.get(versionKey(kind)));
    if (latest === version) return snapshot;
  }
  return null;
}

/**
 * Advisory membership test.
 * @returns {Promise<{decision: 'possibly-present'|'definitely-absent'|'unknown', fresh: boolean,
 *   source: 'redis'|'local'|'unavailable', version?: string, snapshot?: object}>}
 */
async function possiblyHas(kind, code) {
  if (!isBloomKind(kind)) return { decision: 'unknown', fresh: false, source: 'unavailable' };
  const normalized = normalizeCode(code);
  if (!normalized) return { decision: 'definitely-absent', fresh: true, source: 'local' };
  const client = getRedisClient();

  if (!client) {
    if (env.REDIS_MODE !== 'disabled') {
      return { decision: 'unknown', fresh: false, source: 'unavailable' };
    }
    try {
      let snapshot = localSnapshots.get(kind);
      if (!snapshot || localDirty.has(kind)) {
        snapshot = { ...buildSnapshot(await loadCodesFromDatabase(kind)), version: 'local' };
        localSnapshots.set(kind, snapshot);
        localDirty.delete(kind);
      }
      return {
        decision: snapshot.filter.has(normalized) ? 'possibly-present' : 'definitely-absent',
        fresh: true,
        source: 'local',
        version: 'local',
        snapshot,
      };
    } catch (_error) {
      return { decision: 'unknown', fresh: false, source: 'unavailable' };
    }
  }

  try {
    const snapshot = await snapshotForLookup(client, kind);
    if (!snapshot) return { decision: 'unknown', fresh: false, source: 'redis' };
    return {
      decision: snapshot.filter.has(normalized) ? 'possibly-present' : 'definitely-absent',
      fresh: true,
      source: 'redis',
      version: snapshot.version,
      snapshot,
    };
  } catch (_error) {
    return { decision: 'unknown', fresh: false, source: 'redis' };
  }
}

async function getBloomStatus() {
  const client = getRedisClient();
  const namespaces = {};
  for (const [kind, config] of Object.entries(BLOOM_KINDS)) {
    const base = {
      label: config.label,
      expectedCapacity: env.BLOOM_EXPECTED_ITEMS,
      configuredFalsePositiveRate: env.BLOOM_FALSE_POSITIVE_RATE,
    };
    if (client) {
      try {
        const version = await ensureSharedVersion(client, kind);
        const raw = await redisOperation(client.get(snapshotKey(kind)));
        const snapshot = raw ? parseSnapshot(raw) : null;
        namespaces[kind] = snapshot
          ? {
              ...base,
              source: 'redis',
              version: snapshot.version,
              fresh: snapshot.version === version,
              itemCount: snapshot.itemCount,
              builtAt: snapshot.builtAt,
              bitCount: snapshot.filter.bitCount,
              hashCount: snapshot.filter.hashCount,
              capacity: snapshot.filter.capacity,
              estimatedFalsePositiveRate: snapshot.filter.estimatedFalsePositiveRate(),
            }
          : { ...base, source: 'redis', fresh: false, version };
      } catch (_error) {
        namespaces[kind] = { ...base, source: 'redis', fresh: false, error: 'unavailable' };
      }
    } else {
      const snapshot = env.REDIS_MODE === 'disabled' ? localSnapshots.get(kind) : null;
      namespaces[kind] = snapshot
        ? {
            ...base,
            source: 'local',
            version: snapshot.version,
            fresh: !localDirty.has(kind),
            itemCount: snapshot.itemCount,
            builtAt: snapshot.builtAt,
            bitCount: snapshot.filter.bitCount,
            hashCount: snapshot.filter.hashCount,
            capacity: snapshot.filter.capacity,
            estimatedFalsePositiveRate: snapshot.filter.estimatedFalsePositiveRate(),
          }
        : { ...base, source: env.REDIS_MODE === 'disabled' ? 'local' : 'unavailable', fresh: false };
    }
  }
  return namespaces;
}

function resetLocalStateForTests() {
  localSnapshots.clear();
  localDirty.clear();
}

module.exports = {
  BLOOM_KINDS,
  isBloomKind,
  normalizeCode,
  possiblyHas,
  onCatalogChanged,
  refreshKind,
  refreshAllBloomFilters,
  markStale,
  getBloomStatus,
  resetLocalStateForTests,
};
