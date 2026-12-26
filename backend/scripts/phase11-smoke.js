// Windows smoke: use only the approved PostgreSQL test database and a
// disposable Redis bound to 127.0.0.1:6399. Set PHASE11_NGINX_EXE to nginx.exe.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { dirname, resolve, join } = require('node:path');
const { readTestEnv } = require('../src/config/testDbGuard');

const root = resolve(__dirname, '..');
const { env: testEnv, guard } = readTestEnv({ coldStart: true });
assert.equal(guard.databaseName, 'medcodeai_test');
const nginx = process.env.PHASE11_NGINX_EXE;
assert(nginx, 'Set PHASE11_NGINX_EXE to an absolute nginx.exe path');
const nginxArgs = ['-p', `${dirname(nginx).replaceAll('\\', '/')}/`,
  '-c', resolve(root, '../infra/nginx/nginx.local.conf').replaceAll('\\', '/')];
const prefix = `phase11:${randomUUID()}:`;
const redisUrl = 'redis://127.0.0.1:6399/15';
const redis = require('redis').createClient({ url: redisUrl, socket: { reconnectStrategy: false } });
redis.on('error', () => {});
const instances = [];
const proxy = 8088;
let proxyStarted = false;
let token;
let createdCode;

function start(port, instanceId, overrides = {}) {
  const env = {
    ...testEnv,
    NODE_ENV: 'development',
    PORT: String(port),
    API_BIND_HOST: '127.0.0.1',
    INSTANCE_ID: instanceId,
    EXPOSE_INSTANCE_ID: 'true',
    TRUST_PROXY_HOPS: '1',
    REDIS_MODE: 'required',
    REDIS_URL: redisUrl,
    REDIS_KEY_PREFIX: prefix,
    REDIS_CONNECT_TIMEOUT_MS: '800',
    REFERENCE_CACHE_TTL_SECONDS: '3',
    AUTH_RATE_LIMIT_MAX: '4',
    AUTH_RATE_LIMIT_WINDOW_MS: '90000',
    ML_API_URL: 'https://ml.invalid',
    MEDCODE_LLM_URL: 'https://llm.invalid',
    MEDCODE_LLM_API_KEY: '',
    MEDICAL_UPLOAD_DIR: join(testEnv.TEMP, `medcodeai-phase11-${prefix.split(':')[1]}`),
    ...overrides,
  };
  const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env, stdio: 'ignore' });
  instances.push(child);
  return child;
}

function api(port, path, { method = 'GET', body, authenticated = false, forwarded } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (authenticated) headers.Authorization = `Bearer ${token}`;
  if (forwarded) headers['X-Forwarded-For'] = forwarded;
  return fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
    method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
}

async function waitFor(port, expected) {
  const deadline = Date.now() + 15000;
  do {
    const response = await api(port, '/health').catch(() => null);
    if (response?.ok && (!expected || response.headers.get('x-medcodeai-instance') === expected)) return;
    await delay(150);
  } while (Date.now() < deadline);
  throw Error(`API did not become ready on port ${port}`);
}

function checkStatus(response, expected, name) {
  assert.equal(response.status, expected, name);
}

function onExit(child) {
  return new Promise(resolveExit => child.once('exit', resolveExit));
}

async function main() {
  await redis.connect();
  assert.equal(await redis.ping(), 'PONG');
  const unavailable = start(5103, 'unavailable', { REDIS_URL: 'redis://127.0.0.1:16399/15' });
  assert.equal(await onExit(unavailable), 1, 'required Redis startup fails closed');
  console.log('Required Redis unavailable: API startup exited 1');

  start(5101, 'backend-1');
  const second = start(5102, 'backend-2');
  await Promise.all([waitFor(5101, 'backend-1'), waitFor(5102, 'backend-2')]);
  for (const port of [5101, 5102]) {
    checkStatus(await api(port, '/health/db'), 200, `database at ${port}`);
    checkStatus(await api(port, '/health/redis'), 200, `Redis at ${port}`);
  }
  const syntax = spawnSync(nginx, [...nginxArgs, '-t'], { stdio: 'inherit' });
  assert.equal(syntax.status, 0);
  const proxyProcess = spawn(nginx, [...nginxArgs, '-g', 'daemon off;'], { stdio: 'ignore' });
  proxyStarted = true;
  await waitFor(proxy);

  const login = await api(proxy, '/auth/login', { method: 'POST', body: {
    email: 'admin.demo@medcodeai.local', password: testEnv.SEED_ADMIN_PASSWORD,
  } });
  checkStatus(login, 200, 'seeded admin login');
  token = (await login.json()).data.token;
  const counts = {};
  for (let i = 0; i < 10; i++) {
    const response = await api(proxy, '/auth/me', { authenticated: true });
    checkStatus(response, 200, 'cross-instance authenticated request');
    const id = response.headers.get('x-medcodeai-instance');
    counts[id] = (counts[id] ?? 0) + 1;
  }
  assert.deepEqual(counts, { 'backend-1': 5, 'backend-2': 5 });
  console.log('Same login JWT accepted through Nginx:', counts);

  const authed = { authenticated: true };
  const list = '/payers/hcpcs?page=1&limit=1';
  async function cache(port, path, expected) {
    const response = await api(port, path, authed);
    checkStatus(response, 200, 'reference list');
    assert.equal(response.headers.get('x-reference-cache'), expected);
    return (await response.json()).data;
  }
  await cache(5101, list, 'MISS');
  await cache(5102, list, 'HIT');
  await delay(3200);
  await cache(5102, list, 'MISS');
  console.log('Redis reference cache: instance 1 MISS, instance 2 HIT, after TTL MISS');

  checkStatus(await api(5101, '/payers/bloom/refresh', { ...authed, method: 'POST' }), 200);
  const bloom = (await (await api(5102, '/health/bloom')).json()).data.namespaces;
  assert(Object.values(bloom).every(namespace => namespace.fresh && namespace.source === 'redis'));
  console.log('Shared PostgreSQL Bloom catalog sizes:', Object.fromEntries(
    Object.entries(bloom).map(([kind, details]) => [kind, details.itemCount])
  ));
  const code = `SMOKE${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
  const search = `/payers/hcpcs?search=${code}`;
  assert.deepEqual(await cache(5102, search, 'MISS'), []);
  checkStatus(await api(5102, `/payers/hcpcs/${code}`, authed), 404);
  checkStatus(await api(5101, '/payers/hcpcs', {
    ...authed, method: 'POST', body: { code, description: 'Disposable Phase 11 test code' },
  }), 201);
  createdCode = code;
  assert.equal((await cache(5102, search, 'MISS'))[0].code, code);
  checkStatus(await api(5102, `/payers/hcpcs/${code}`, authed), 200);
  checkStatus(await api(5102, '/payers/hcpcs', {
    ...authed, method: 'POST', body: { code, description: 'Duplicate' },
  }), 409);
  checkStatus(await api(5101, `/payers/hcpcs/${code}`, { ...authed, method: 'DELETE' }), 200);
  createdCode = null;
  assert.deepEqual(await cache(5102, search, 'MISS'), []);
  checkStatus(await api(5102, `/payers/hcpcs/${code}`, authed), 404);
  console.log('Cross-instance catalog mutation: 404 → create → 200 → duplicate 409 → delete → 404');

  const attempts = [];
  for (let i = 0; i < 4; i++) {
    const result = await api(proxy, '/auth/login', {
      method: 'POST', body: { email: 'phase11-nonexistent@example.test', password: 'Synthetic!Only1' },
      forwarded: `192.0.2.${i + 1}`,
    });
    attempts.push([result.headers.get('x-medcodeai-instance'), result.status]);
  }
  assert.equal(new Set(attempts.map(([id]) => id)).size, 2);
  assert.deepEqual(attempts.map(([, status]) => status), [401, 401, 401, 429]);
  console.log('Shared auth limit with changing client-supplied forwarded headers:', attempts);

  const exited = onExit(second);
  second.kill();
  await exited;
  const failover = [];
  for (let i = 0; i < 6; i++) {
    const result = await api(proxy, '/auth/me', authed);
    failover.push([result.headers.get('x-medcodeai-instance'), result.status]);
  }
  assert(failover.filter(([id, status]) => id === 'backend-1' && status === 200).length >= 5);
  checkStatus(await api(proxy, '/health/db'), 200);
  checkStatus(await api(proxy, '/payers/hcpcs?limit=1', authed), 200);
  console.log('Failover after stopping backend-2:', failover);

  // Simulate loss of the rate-limiter state without stopping someone else's
  // Redis process: pausing the isolated server delays command execution.
  await redis.sendCommand(['CLIENT', 'PAUSE', '4000']);
  const unavailableLimiter = await api(5101, '/auth/login', { method: 'POST', body: {} });
  checkStatus(unavailableLimiter, 503, 'shared limiter fails closed during an outage');
  console.log('Redis unavailable during a request: rate-limited API returned 503');
  assert(proxyProcess.pid);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(async () => {
  if (createdCode) {
    const cleanup = await api(5101, `/payers/hcpcs/${createdCode}`, { authenticated: true, method: 'DELETE' })
      .catch(() => null);
    if (!cleanup?.ok) console.error('Remove isolated smoke fixture:', createdCode);
  }
  if (proxyStarted) spawnSync(nginx, [...nginxArgs, '-s', 'quit'], { stdio: 'ignore' });
  for (const child of instances) if (child.exitCode === null) child.kill();
  if (redis.isReady) {
    try {
      for await (const key of redis.scanIterator({ MATCH: `${prefix}*` })) await redis.del(key);
    } finally {
      await redis.quit();
    }
  }
});
