const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');

const BLOCKED_DEV_ENDPOINTS = Object.freeze(['ep-mute-sunset-bixgh0vc']); // ali_dev

function parseEndpointAndDb(rawUrl, label) {
  if (!rawUrl) {
    throw new Error(`${label} is required for integration testing`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`${label} must use postgres:// or postgresql://`);
  }
  const hostname = parsed.hostname.toLowerCase();
  const match = /^(ep-[a-z0-9-]+?)(-pooler)?\.(?:c-\d+\.)?[a-z0-9-]+\.(?:aws|azure)\.neon\.tech$/.exec(hostname);
  if (!match || parsed.hash || !parsed.username || !parsed.password || (parsed.port && parsed.port !== '5432')) {
    throw new Error(`${label} must specify an authenticated Neon connection`);
  }
  const isPooler = Boolean(match[2]);
  const endpointId = match[1];
  const dbName = parsed.pathname.replace(/^\//, '');
  const options = parsed.searchParams;
  if ([...options.keys()].some(key => !['sslmode', 'channel_binding', 'connect_timeout', 'connection_limit', 'pool_timeout', 'pgbouncer', 'schema'].includes(key)
    || options.getAll(key).length !== 1) || (options.has('schema') && options.get('schema') !== 'public')) {
    throw new Error(`${label} contains unsupported connection options`);
  }
  return { hostname, isPooler, endpointId, dbName, tls: options.get('sslmode') === 'require' };
}

/**
 * Validates that an integration test process is strictly isolated to an
 * approved disposable Neon test branch and cannot touch ali_dev or production.
 * Never logs or returns connection strings or passwords.
 * @param {Record<string, string | undefined>} [envObj=process.env]
 */
function assertIsolatedTestDatabase(envObj = process.env, { upgrade = false } = {}) {
  if (envObj.NODE_ENV !== 'test') {
    throw new Error('Integration tests require NODE_ENV=test');
  }

  const approvedEndpoints = String(envObj.TEST_APPROVED_ENDPOINTS || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  if (approvedEndpoints.length === 0) {
    throw new Error(
      'TEST_APPROVED_ENDPOINTS must be explicitly configured with a disposable Neon endpoint ID'
    );
  }

  const expectedDb = upgrade ? 'medcodeai_upgrade_test' : 'medcodeai_test';
  if (envObj.TEST_EXPECTED_DB_NAME !== expectedDb) {
    throw new Error('TEST_EXPECTED_DB_NAME must explicitly name the isolated database');
  }

  const pooled = parseEndpointAndDb(envObj.DATABASE_URL, 'DATABASE_URL');
  const direct = parseEndpointAndDb(envObj.DIRECT_URL, 'DIRECT_URL');

  if (!pooled.isPooler) {
    throw new Error('DATABASE_URL must be a Neon pooled (-pooler) endpoint');
  }
  if (direct.isPooler) {
    throw new Error('DIRECT_URL must be a Neon direct (non-pooler) endpoint');
  }
  if (pooled.endpointId !== direct.endpointId || pooled.hostname.replace('-pooler.', '.') !== direct.hostname) {
    throw new Error('DATABASE_URL and DIRECT_URL must target the same Neon endpoint');
  }
  if (
    /prod/.test(pooled.hostname) ||
    /prod/.test(direct.hostname) ||
    BLOCKED_DEV_ENDPOINTS.includes(pooled.endpointId)
  ) {
    throw new Error(
      `Refusing to run integration tests against protected endpoint "${pooled.endpointId}"`
    );
  }

  if (pooled.dbName !== expectedDb || direct.dbName !== expectedDb) {
    throw new Error(`Database name mismatch: expected "${expectedDb}"`);
  }
  const isAllowlisted = approvedEndpoints.includes(pooled.endpointId);
  if (!isAllowlisted) {
    throw new Error(
      `Refusing to run integration tests on unapproved endpoint "${pooled.endpointId}"`
    );
  }

  if (!pooled.tls || !direct.tls) throw new Error('Both test connections require sslmode=require');
  if (!envObj.JWT_SECRET || envObj.JWT_SECRET.trim().length < 32) throw new Error('Invalid test JWT_SECRET');
  try {
    const options = {
      issuer: envObj.JWT_ISSUER ?? 'medcodeai-api',
      audience: envObj.JWT_AUDIENCE ?? 'medcodeai-client',
    };
    if (!options.issuer.trim() || !options.audience.trim()) throw new Error('Empty JWT option');
    const token = jwt.sign({}, envObj.JWT_SECRET, { ...options, expiresIn: envObj.JWT_EXPIRES_IN ?? '1h' });
    jwt.verify(token, envObj.JWT_SECRET, options);
  } catch {
    throw new Error('Invalid test JWT configuration');
  }
  return Object.freeze({
    endpointId: pooled.endpointId,
    databaseName: expectedDb,
    verified: true,
  });
}

function readTestEnv({ upgrade = false, coldStart = false } = {}) {
  const file = upgrade ? '.env.upgrade.test' : '.env.test';
  const location = path.resolve(__dirname, '../..', file);
  if (!fs.existsSync(location)) throw new Error(`backend/${file} required`);
  const parsed = dotenv.parse(fs.readFileSync(location));
  // Check the file alone. A shell setting cannot fill a missing safety field.
  const guard = assertIsolatedTestDatabase(parsed, { upgrade });
  const runtime = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|pathext|systemroot|windir|comspec|temp|tmp|home|userprofile|appdata|localappdata|lang)$/i.test(key)));
  const settings = Object.fromEntries(Object.entries(parsed).filter(([key]) =>
    /^(NODE_ENV|PORT|CORS_ORIGINS|DATABASE_URL|DIRECT_URL|TEST_APPROVED_ENDPOINTS|TEST_EXPECTED_DB_NAME|JWT_\w+|AUTH_RATE_LIMIT_\w+|CONFIRM_DEV_SEED|SEED_\w+|CHAT_\w+|ML_API_TIMEOUT_MS)$/.test(key)));
  const env = { ...runtime, ...settings, CLAIM_WORKER_ENABLED: 'false' };
  // Allow a suspended Neon compute to start. Validate the file before adding
  // timing defaults, then check the resulting pair against the same guard.
  if (coldStart) {
    for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
      const url = new URL(env[key]);
      if (!url.searchParams.has('connect_timeout')) url.searchParams.set('connect_timeout', '55');
      if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '65');
      env[key] = url.href;
    }
    const checked = assertIsolatedTestDatabase(env, { upgrade });
    if (checked.endpointId !== guard.endpointId || checked.databaseName !== guard.databaseName) {
      throw Error('Test target changed');
    }
  }
  return { env, guard };
}

function loadAndVerifyTestEnv() {
  const { env, guard } = readTestEnv({ coldStart: true });
  Object.assign(process.env, env);
  return guard;
}

module.exports = {
  parseEndpointAndDb,
  BLOCKED_DEV_ENDPOINTS,
  assertIsolatedTestDatabase,
  readTestEnv,
  loadAndVerifyTestEnv,
};
