const { spawn } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { assertDemoTarget } = require('../src/config/demoDbGuard');
const { env } = require('../src/config/env');

assertDemoTarget(process.env);
if (env.NODE_ENV !== 'production' || env.REDIS_MODE !== 'required' ||
    env.MEDICAL_UPLOAD_STORAGE !== 'postgres' || env.CLAIM_WORKER_ENABLED ||
    env.EXPOSE_INSTANCE_ID || !env.CORS_ORIGINS.every(origin => {
      try {
        const url = new URL(origin);
        return url.protocol === 'https:' && url.origin === origin;
      } catch {
        return false;
      }
    }) || env.CORS_ORIGINS.length !== 1) {
  throw new Error('Render requires production mode, one exact HTTPS CORS origin, Redis and PostgreSQL storage.');
}
if (env.PORT < 1024 || [5101, 5102, 18012, 18013, 19099].includes(env.PORT)) {
  throw new Error('Select an unreserved Render ingress PORT distinct from the API replica ports.');
}

const config = '/tmp/medcodeai-nginx.conf';
writeFileSync(config, readFileSync(join(__dirname, 'nginx.conf'), 'utf8').replace('RENDER_PORT', String(env.PORT)));

let stopping = false;
let nginx;
const apiPorts = [5101, 5102];
const apis = apiPorts.map((port, index) => run(`backend-${index + 1}`, process.execPath, [
  '--max-old-space-size=128', 'src/server.js',
], {
  ...process.env, PORT: String(port), API_BIND_HOST: '127.0.0.1',
  INSTANCE_ID: `backend-${index + 1}`, TRUST_PROXY_HOPS: '2',
}));

async function waitForApi(port) {
  const deadline = Date.now() + 25_000;
  while (!stopping && Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
        signal: AbortSignal.timeout(1000),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // The Express process may still be initializing Redis and binding its port.
    }
    await delay(250);
  }
  if (!stopping) throw new Error(`Express readiness timed out on port ${port}.`);
}

async function start() {
  await Promise.all(apiPorts.map(waitForApi));
  if (!stopping) nginx = run('nginx', 'nginx', ['-c', config], process.env);
}

function run(name, command, args, childEnv) {
  const child = spawn(command, args, { env: childEnv, stdio: 'inherit' });
  const done = new Promise(resolve => {
    child.once('close', resolve);
    child.once('error', () => console.error(`${name} could not start.`));
  });
  done.then(() => {
    if (!stopping) {
      console.error(`${name} exited; stopping the service for a restart.`);
      void stop(1);
    }
  });
  return { child, done };
}

async function stop(code) {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => {
    if (nginx) nginx.child.kill('SIGKILL');
    for (const { child } of apis) child.kill('SIGKILL');
    process.exit(1);
  }, 27_000);
  if (nginx) {
    nginx.child.kill('SIGQUIT');
    await nginx.done;
  }
  for (const { child } of apis) child.kill('SIGTERM');
  await Promise.all(apis.map(api => api.done));
  clearTimeout(deadline);
  process.exit(code);
}

process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));
start().catch(error => {
  console.error(error.message);
  void stop(1);
});
