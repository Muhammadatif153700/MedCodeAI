// Personal development only. No integration fixtures, seed, migrations or claim worker.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { once } = require('node:events');
const { parse } = require('dotenv');
const { BLOCKED_DEV_ENDPOINTS, parseEndpointAndDb } = require('../src/config/testDbGuard');

const backend = path.resolve(__dirname, '..');
const ml = path.join(backend, '../ml-service');
const read = file => parse(fs.readFileSync(file));
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function checkTarget(config) {
  const pooled = parseEndpointAndDb(config.DATABASE_URL, 'DATABASE_URL');
  const direct = parseEndpointAndDb(config.DIRECT_URL, 'DIRECT_URL');
  if (config.NODE_ENV !== 'development' || direct.endpointId !== config.DEV_NEON_ENDPOINT ||
      [...BLOCKED_DEV_ENDPOINTS, 'ep-withered-rain-bi13x7sf'].includes(direct.endpointId) ||
      !pooled.isPooler || direct.isPooler || !pooled.tls || !direct.tls ||
      pooled.hostname.replace('-pooler.', '.') !== direct.hostname ||
      pooled.dbName !== direct.dbName || !/^[\w-]+$/.test(direct.dbName) ||
      /prod|medcodeai_(?:upgrade_)?test|ali_dev/i.test(`${direct.dbName} ${direct.endpointId}`)) {
    throw Error('Check personal development target');
  }
}

function approvedPins() {
  const input = read(path.join(ml, '.env'));
  const pins = {};
  for (const kind of ['compatibility', 'denial_risk']) {
    const pin = input[`ML_${kind.toUpperCase()}_MANIFEST_SHA256`];
    const base = path.join(ml, 'artifacts', kind);
    if (!/^[0-9a-f]{64}$/.test(pin) || digest(`${base}.json`) !== pin ||
        digest(`${base}.joblib`) !== JSON.parse(fs.readFileSync(`${base}.json`, 'utf8')).artifact_sha256) {
      throw Error('Unapproved ML release');
    }
    pins[kind] = pin;
  }
  return pins;
}

async function serve() {
  const { env } = require('../src/config/env');
  const { prisma, disconnectPrisma } = require('../src/config/prisma');
  const app = require('../src/app');
  let server;
  try {
    await prisma.$connect();
    server = app.listen(env.PORT, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${env.PORT}/api/v1`;
    for (const resource of ['/health', '/health/db']) {
      const response = await fetch(url + resource, { signal: AbortSignal.timeout(8000), redirect: 'error' });
      if (!response.ok || !(await response.json()).success) throw Error('Health check failed');
    }
    console.log(`Ready: ${url}. Press Enter or Ctrl+C to stop.`);
    await new Promise(resolve => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
      process.stdin.once('data', resolve);
      process.stdin.once('end', resolve);
    });
    process.stdin.pause();
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await disconnectPrisma();
  }
}

async function main(options) {
  if (options.some(flag => !['--ml', '--groq', '--check'].includes(flag))) throw Error('Invalid flag');
  process.chdir(backend);
  const { Prisma } = require('@prisma/client');
  if (!Prisma.ModelName?.ValidationRun) throw Error('Generate Prisma Client');
  const config = read('.env');
  const missing = ['NODE_ENV', 'DEV_NEON_ENDPOINT', 'DATABASE_URL', 'DIRECT_URL', 'JWT_SECRET']
    .filter(key => !config[key]?.trim());
  let pins;
  if (options.includes('--ml')) {
    try { pins = approvedPins(); }
    catch { missing.push('ML artifacts or approved ML_*_MANIFEST_SHA256 pins'); }
  }
  if (missing.length) {
    console.error('Missing or invalid:', missing.join(', '));
    process.exitCode = 2;
    return;
  }
  checkTarget(config);
  const groq = options.includes('--groq') ? require('./phase6d-groq').settings() : null;
  const token = pins ? randomBytes(48).toString('hex') : '';
  // Explicitly mask shell/provider defaults, even when the ordinary .env contains a key.
  const allowed = /^(NODE_ENV|DATABASE_URL|DIRECT_URL|PORT|CORS_ORIGINS|JWT_\w+|AUTH_RATE_LIMIT_\w+|CHAT_\w+|ML_API_TIMEOUT_MS|MEDICAL_UPLOAD_DIR)$/;
  Object.assign(process.env, Object.fromEntries(Object.entries(config).filter(([k]) => allowed.test(k))), {
    CLAIM_WORKER_ENABLED: 'false', ML_API_URL: pins ? 'http://127.0.0.1:8000' : '', ML_SERVICE_TOKEN: token,
    MEDCODE_LLM_PROVIDER: 'openai', MEDCODE_LLM_API_KEY: '', OPENAI_API_KEY: '', ...groq,
  });
  const { env, assertJwtConfigured } = require('../src/config/env');
  assertJwtConfigured(env);
  console.log(`Development configuration valid. ML: ${pins ? 'approved' : 'unavailable'}. Groq: ${groq ? 'configured' : 'unavailable'}.`);
  if (options.includes('--check')) return;
  if (pins) return require('./phase6c-smoke').withModels(process.env, token, serve, pins);
  await serve();
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error('Development startup failed. Check personal Neon URLs, JWT, optional AI configuration and ports.',
    /^(P\d{4}|EADDRINUSE|ENOENT)$/.test(error.code) ? error.code : '');
  process.exitCode = 1;
});
module.exports = { checkTarget };
