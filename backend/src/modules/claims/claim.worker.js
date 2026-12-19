const { setTimeout: sleep } = require('node:timers/promises');
const { env, assertDatabaseConfigured } = require('../../config/env');
const { prisma, disconnectPrisma } = require('../../config/prisma');
const { ROLES } = require('../../constants/roles');
const { findUserByIdForAuth } = require('../auth/auth.repository');
const { transitions } = require('./mock-payer');
const { poll } = require('./claim.service');
const { positiveId } = require('./workflow');

// No timers on import. A dedicated, approved billing account identifies
// scheduled actions in the existing audit log. Skip inactive actors.
async function pollBatch(userId) {
  const user = await findUserByIdForAuth(positiveId.parse(userId));
  if (!user?.isActive || user.accountStatus !== 'APPROVED' || user.role?.name !== ROLES.BILLING_SPECIALIST) {
    throw new Error('A dedicated approved billing account is required.');
  }
  const actor = { userId: user.id, role: user.role.name, ipAddress: null };
  let after = 0;
  let updated = 0;
  let failed = 0;
  const take = 50;
  while (true) {
    const claims = await prisma.claim.findMany({
      where: {
        id: { gt: after }, status: { in: Object.keys(transitions) },
        externalRef: { startsWith: 'MOCK-' },
      },
      orderBy: { id: 'asc' }, select: { id: true }, take,
    });
    for (const { id } of claims) {
      after = id;
      try {
        await poll(id, actor);
        updated++;
      } catch {
        // The next pass will retry active claims. Never log a payload.
        failed++;
      }
    }
    if (claims.length < take) return { updated, failed };
  }
}

async function main() {
  if (env.NODE_ENV === 'production') throw new Error('Development only');
  assertDatabaseConfigured();
  const userId = positiveId.parse(Number(process.argv[2]));
  const once = process.argv[3] === '--once';
  do {
    const stats = await pollBatch(userId);
    console.log('Mock claim checks', stats);
    if (once) {
      if (stats.failed) process.exitCode = 1;
      return;
    }
    await sleep(60000);
  } while (true);
}

if (require.main === module) {
  main().catch(() => {
    console.error('Mock polling stopped. Check the development database and billing account.');
    process.exitCode = 1;
  }).finally(disconnectPrisma);
}

module.exports = { pollBatch };
