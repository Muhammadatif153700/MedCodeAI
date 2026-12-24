const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');
const { readTestEnv } = require('../src/config/testDbGuard');
const { readCatalog, assess, assertCompatible } = require('./database-contract');

const root = path.resolve(__dirname, '..');
const prismaCli = path.join(root, 'node_modules/prisma/build/index.js');
const commands = {
  'migrate-deploy': [prismaCli, 'migrate', 'deploy'],
  'migrate-status': [prismaCli, 'migrate', 'status'],
  seed: ['prisma/seed.js'],
  integration: ['node_modules/jest/bin/jest.js', '--config', 'jest.integration.config.js', '--runInBand'],
};

async function inspect(url, databaseName) {
  const db = new PrismaClient({ datasources: { db: { url } }, log: [] });
  try {
    return assess(await readCatalog(db, databaseName));
  } finally {
    await db.$disconnect();
  }
}

async function main(command) {
  if (!['verify', 'integrity'].includes(command) && !Object.hasOwn(commands, command)) {
    throw new Error('Unknown test command');
  }
  const { env, guard } = readTestEnv({ coldStart: ['verify', 'integrity', 'integration'].includes(command) });
  console.log('[test-db-guard]', JSON.stringify(guard));
  // Check both targets before allowing any migration, seed or fixture writes.
  const [pooled, direct] = await Promise.all([env.DATABASE_URL, env.DIRECT_URL].map(
    url => inspect(url, guard.databaseName)
  ));
  if (JSON.stringify(pooled) !== JSON.stringify(direct)) throw new Error('Target mismatch');
  console.log('[test-db-catalog]', JSON.stringify(pooled));
  assertCompatible(pooled, ['integrity', 'seed', 'integration'].includes(command));
  if (command === 'verify' || command === 'integrity') return;
  if (command === 'integration' && !env.SEED_ADMIN_PASSWORD) throw new Error('Missing seed configuration');
  if (command === 'integration') env.TEST_VERIFIED_TARGET = guard.endpointId;
  const child = spawnSync(process.execPath, commands[command], { cwd: root, env, stdio: 'inherit' });
  if (child.error || child.status === null) throw new Error('Child command failed');
  process.exitCode = child.status;
}

if (require.main === module) main(process.argv[2]).catch(error => {
  const code = error.errorCode || error.code;
  console.error('[test-db-runner] Check isolated test configuration, reachability and schema.',
    /^P\d{4}$/.test(code) ? code : '');
  process.exitCode = 1;
});
