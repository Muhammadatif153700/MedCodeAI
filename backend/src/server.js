const http = require('http');
const {
  env,
  assertDatabaseConfigured,
  assertJwtConfigured,
} = require('./config/env');
const { disconnectPrisma } = require('./config/prisma');
const { initRedis, closeRedis, getRedisState } = require('./config/redis');

assertDatabaseConfigured(env);
assertJwtConfigured(env);

let server;
let shuttingDown = false;

async function start() {
  // Redis must be initialized before the Express app is required because the
  // API and authentication rate limiters select their shared store at load.
  await initRedis();
  const app = require('./app');
  server = http.createServer(app);
  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen(env.PORT, env.API_BIND_HOST, () => {
      server.off('error', onError);
      resolve();
    });
  });
  const instance = env.INSTANCE_ID ? ` [${env.INSTANCE_ID}]` : '';
  const redis = getRedisState();
  console.log(`MedCodeAI API listening on port ${env.PORT} (${env.NODE_ENV})${instance}`);
  console.log(
    `[startup] redis mode=${redis.mode} connected=${redis.connected} instance=${env.INSTANCE_ID || 'unset'}`
  );
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received. Shutting down MedCodeAI API gracefully...`);
  if (!server) {
    Promise.allSettled([closeRedis(), disconnectPrisma()]).finally(() => process.exit(0));
    return;
  }
  server.close(async (err) => {
    await Promise.allSettled([closeRedis(), disconnectPrisma()]);
    if (err) {
      console.error('Error during server shutdown');
      process.exit(1);
    }
    process.exit(0);
  });

  setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch(async (error) => {
  console.error(`MedCodeAI API failed to start: ${error.message}`);
  await Promise.allSettled([closeRedis(), disconnectPrisma()]);
  process.exit(1);
});
