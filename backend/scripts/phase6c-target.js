const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { readTestEnv, assertIsolatedTestDatabase } = require('../src/config/testDbGuard');
const { assess, assertCompatible, readCatalog } = require('./database-contract');

// Additional restriction for the approved demonstration, on top of testDbGuard.
function target({ coldStart = false } = {}) {
  const { env, guard } = readTestEnv();
  if (!guard.verified || guard.endpointId !== 'ep-withered-rain-bi13x7sf' ||
      guard.databaseName !== 'medcodeai_test') throw Error('Unexpected demonstration target');
  if (coldStart) {
    // Only the live CLI opts in. Allow a paused Neon compute to wake up.
    for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
      const url = new URL(env[key]);
      if (!url.searchParams.has('connect_timeout')) url.searchParams.set('connect_timeout', '55');
      if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '65');
      env[key] = url.href;
    }
    assert.deepEqual(assertIsolatedTestDatabase(env), guard);
  }
  return env;
}

async function verify(env) {
  const inspect = async url => {
    const db = new PrismaClient({ datasourceUrl: url, log: [] });
    try {
      const result = assess(await readCatalog(db, 'medcodeai_test'));
      assertCompatible(result);
      assert.equal(result.applied.length, 4);
      assert.equal(result.customConstraints.length, 5);
      assert.equal(result.applicationTables, 27);
      assert.equal(result.foreignKeys, 34);
      return result;
    } finally {
      await db.$disconnect();
    }
  };
  const [pooled, direct] = await Promise.all([env.DATABASE_URL, env.DIRECT_URL].map(inspect));
  assert.deepEqual(pooled, direct);
}

module.exports = { target, verify };
