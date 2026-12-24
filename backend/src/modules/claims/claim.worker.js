const { env, assertDatabaseConfigured } = require('../../config/env');
const { prisma, disconnectPrisma } = require('../../config/prisma');
const { ROLES } = require('../../constants/roles');
const { findUserByIdForAuth } = require('../auth/auth.repository');
const { transitions } = require('./mock-payer');
const { poll } = require('./claim.service');
const { positiveId } = require('./workflow');

// No timers on import. A dedicated, approved billing account identifies
// scheduled actions in the existing audit log. Skip inactive actors.
async function pollBatch(userId, signal, onlyClaimId) {
  // A scoped pass lets the integration harness exercise the real polling path
  // without advancing unrelated mock receipts on a shared test branch.
  const scope = onlyClaimId === undefined ? {} : { equals: positiveId.parse(onlyClaimId) };
  const user = await findUserByIdForAuth(positiveId.parse(userId));
  if (!user?.isActive || user.accountStatus !== 'APPROVED' || user.role?.name !== ROLES.BILLING_SPECIALIST) {
    throw new Error('A dedicated approved billing account is required.');
  }
  const actor = { userId: user.id, role: user.role.name, ipAddress: null };
  let after = 0;
  let updated = 0;
  let failed = 0;
  const take = 50;
  while (!signal?.aborted) {
    const claims = await prisma.claim.findMany({
      where: {
        id: { gt: after, ...scope }, status: { in: Object.keys(transitions) },
        externalRef: { startsWith: 'MOCK-' },
      },
      orderBy: { id: 'asc' }, select: { id: true, status: true }, take,
    });
    for (const { id, status } of claims) {
      if (signal?.aborted) break;
      after = id;
      try {
        if (await poll(id, actor, status)) updated++;
      } catch {
        // The next pass will retry active claims. Never log a payload.
        failed++;
      }
    }
    if (claims.length < take) break;
  }
  return { updated, failed };
}

// One dedicated worker process. Schedule from completion so an expensive pass
// never overlaps the next one. Stop cancels sleep and drains the current claim.
let running = false;
function startWorker(config = env, { once = false, report = () => {} } = {}) {
  if (!config.CLAIM_WORKER_ENABLED) return null;
  if (config.NODE_ENV === 'production') throw new Error('Development only');
  if (running) throw new Error('Claim worker is already running');
  const userId = positiveId.parse(config.CLAIM_WORKER_USER_ID);
  const controller = new AbortController();
  let timer;
  let resume;
  running = true;
  async function run() {
    while (!controller.signal.aborted) {
      try {
        const stats = await pollBatch(userId, controller.signal);
        report(stats);
        if (once) return stats;
      } catch (error) {
        if (once) throw error;
        report({ batchFailed: true });
      }
      if (controller.signal.aborted) break;
      await new Promise(resolve => {
        resume = resolve;
        timer = setTimeout(resolve, config.CLAIM_WORKER_INTERVAL_MS);
      });
    }
  }
  const done = run().finally(() => { running = false; });
  return {
    done,
    stop() {
      controller.abort();
      clearTimeout(timer);
      resume?.();
      return done;
    },
  };
}

async function main() {
  if (!env.CLAIM_WORKER_ENABLED) return;
  assertDatabaseConfigured();
  const args = process.argv.slice(2);
  const id = args.find(arg => arg !== '--once');
  const worker = startWorker({
    ...env, CLAIM_WORKER_USER_ID: id ? Number(id) : env.CLAIM_WORKER_USER_ID,
  }, { once: args.includes('--once'), report: stats => console.log('Mock claim checks', stats) });
  process.once('SIGINT', worker.stop);
  process.once('SIGTERM', worker.stop);
  try {
    const stats = await worker.done;
    if (stats?.failed) process.exitCode = 1;
  } finally {
    process.off('SIGINT', worker.stop);
    process.off('SIGTERM', worker.stop);
  }
}

if (require.main === module) {
  main().catch(() => {
    console.error('Mock polling stopped. Check the development database and billing account.');
    process.exitCode = 1;
  }).finally(disconnectPrisma);
}

module.exports = { pollBatch, startWorker };
