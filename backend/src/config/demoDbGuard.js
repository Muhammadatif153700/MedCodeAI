const { parseEndpointAndDb } = require('./testDbGuard');

const DEMO_DB = 'medcodeai_demo';
const DEMO_ROLE = 'medcodeai_demo_owner';

function assertDemoTarget(settings) {
  const endpoint = settings.DEMO_DB_ENDPOINT?.trim();
  if (!/^ep-[a-z0-9-]+$/.test(endpoint || '') || endpoint === 'ep-mute-sunset-bixgh0vc') {
    throw new Error('Set DEMO_DB_ENDPOINT to the separately approved Neon demo endpoint ID.');
  }
  const pooled = parseEndpointAndDb(settings.DATABASE_URL, 'DATABASE_URL');
  const direct = parseEndpointAndDb(settings.DIRECT_URL, 'DIRECT_URL');
  if (!pooled.isPooler || direct.isPooler || pooled.endpointId !== endpoint ||
      pooled.hostname.replace('-pooler.', '.') !== direct.hostname ||
      pooled.dbName !== DEMO_DB || direct.dbName !== DEMO_DB || !pooled.tls || !direct.tls ||
      [settings.DATABASE_URL, settings.DIRECT_URL].some(url => new URL(url).username !== DEMO_ROLE)) {
    throw new Error(`Require matching TLS pooled/direct Neon URLs for ${DEMO_DB} as ${DEMO_ROLE}.`);
  }
  return endpoint;
}

async function verifyDemoIdentity(prisma) {
  const [identity] = await prisma.$queryRaw`SELECT current_database()::text AS db, current_user::text AS role`;
  if (identity?.db !== DEMO_DB || identity?.role !== DEMO_ROLE) {
    throw new Error('Connected PostgreSQL identity does not match the approved demonstration target.');
  }
}

module.exports = { assertDemoTarget, verifyDemoIdentity };
