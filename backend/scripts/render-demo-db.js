const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dotenv = require('dotenv');
const { PrismaClient } = require('@prisma/client');
const { assertDemoTarget, verifyDemoIdentity } = require('../src/config/demoDbGuard');

const backend = path.resolve(__dirname, '..');
const [action, confirmation] = process.argv.slice(2);

async function main() {
  if (!['verify', 'status', 'deploy', 'seed'].includes(action) ||
      (['deploy', 'seed'].includes(action) && confirmation !== '--confirm-demo')) {
    throw new Error('Use verify, status, deploy --confirm-demo, or seed --confirm-demo.');
  }
  const settings = dotenv.parse(fs.readFileSync(path.join(backend, '.env.demo')));
  const endpoint = assertDemoTarget(settings);
  const clients = [settings.DATABASE_URL, settings.DIRECT_URL].map(
    datasourceUrl => new PrismaClient({ datasourceUrl })
  );
  try {
    for (const client of clients) await verifyDemoIdentity(client);
    console.log(`Verified pooled/direct PostgreSQL identity on approved demo endpoint ${endpoint}.`);
    if (action === 'seed') {
      if (['SEED_ADMIN_PASSWORD', 'SEED_STAFF_PASSWORD', 'SEED_PENDING_PASSWORD'].some(
        key => (settings[key]?.trim().length ?? 0) < 16
      )) throw new Error('Set each private seed password to at least 16 characters.');
      const { runSeed } = require('../prisma/seed');
      await runSeed(clients[0], {
        ...settings, NODE_ENV: 'development', CONFIRM_DEV_SEED: 'true',
        SEED_TARGET_BRANCH: 'medcodeai_demo', SEED_APPROVED_ENDPOINTS: endpoint,
      });
      console.log('Synthetic demo seed complete.');
    } else if (action !== 'verify') {
      const prismaPackage = require.resolve('prisma/package.json');
      const cli = path.join(path.dirname(prismaPackage), require(prismaPackage).bin.prisma);
      const result = spawnSync(process.execPath, [cli, 'migrate', action], {
        cwd: backend,
        env: { ...process.env, DATABASE_URL: settings.DATABASE_URL, DIRECT_URL: settings.DIRECT_URL },
        encoding: 'utf8',
      });
      // Prisma CLI prints the database host and potentially connection-error details.
      // Emit its migration inventory and safe status lines only.
      for (const line of (result.stdout || '').split(/\r?\n/)) {
        if (/^(?:\d+ migrations? found|[0-9]{14}_[a-z0-9_]+$|Applying migration `[0-9]{14}_[a-z0-9_]+`$|Database schema is up to date!$|No pending migrations to apply\.$|All migrations have been successfully applied\.$)/i.test(line)) {
          console.log(line);
        }
      }
      if (result.status !== 0) {
        const code = (result.stderr || '').match(/\bP\d{4}\b/)?.[0];
        throw new Error(`Prisma migrate ${action} returned a nonzero status${code ? ` (${code})` : ''}.`);
      }
    }
  } finally {
    await Promise.allSettled(clients.map(client => client.$disconnect()));
  }
}

main().catch(error => {
  console.error(error.code === 'ENOENT' ? 'Create backend/.env.demo from its template.' :
    'Demo database command stopped. Verify the action, endpoint, database identity and configuration.');
  if (error.message.startsWith('Prisma migrate ')) console.error(error.message);
  process.exitCode = 1;
});
