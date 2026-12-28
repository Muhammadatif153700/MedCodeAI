const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { readTestEnv } = require('../src/config/testDbGuard');
const { assess, assertCompatible, migrations, readCatalog } = require('./database-contract');

// Additional restriction for the approved demonstration, on top of testDbGuard.
function target({ coldStart = false } = {}) {
  const { env, guard } = readTestEnv({ coldStart });
  if (!guard.verified || guard.endpointId !== 'ep-withered-rain-bi13x7sf' ||
      guard.databaseName !== 'medcodeai_test') throw Error('Unexpected demonstration target');
  return env;
}

async function verify(env) {
  const inspect = async url => {
    const db = new PrismaClient({ datasourceUrl: url, log: [] });
    try {
      const result = assess(await readCatalog(db, 'medcodeai_test'));
      assertCompatible(result);
      assert.equal(result.applied.length, migrations.length);
      assert.equal(result.customConstraints.length, 5);
      assert.equal(result.applicationTables, 28);
      assert.equal(result.foreignKeys, 35);
      return result;
    } finally {
      await db.$disconnect();
    }
  };
  const [pooled, direct] = await Promise.all([env.DATABASE_URL, env.DIRECT_URL].map(inspect));
  assert.deepEqual(pooled, direct);
  return pooled;
}

module.exports = { target, verify };
