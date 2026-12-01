const fs = require('fs');
const path = require('path');
const app = require('./app');
const env = require('./config/env');
const prisma = require('./config/db');
const { bootstrapSystemData } = require('./core/bootstrap.service');
const { ensureSampleFiles } = require('./scripts/ensure-sample-files');

let httpServer = null;
let isShuttingDown = false;

function ensureStorageDirsSync() {
  for (const dirPath of [env.UPLOAD_DIR, env.ARCHIVE_DIR]) {
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true });
    }
  }
}

async function runPostListenInit() {
  try {
    await ensureSampleFiles();
    await bootstrapSystemData(prisma);
    const { startScheduler } = require('./cron/scheduler');
    startScheduler();
    app.locals.bootstrapReady = true;
    console.log('[STARTUP] Post-listen bootstrap and scheduler initialization completed.');
  } catch (error) {
    console.error('[STARTUP ERROR] Post-listen initialization failed:', error);
  }
}

async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[SHUTDOWN] Received ${signal}. Closing HTTP server and database connections...`);

  const forceExitTimer = setTimeout(() => {
    console.error('[SHUTDOWN] Forced exit after timeout.');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await prisma.$disconnect();
    console.log('[SHUTDOWN] Clean shutdown completed.');
    process.exit(0);
  } catch (err) {
    console.error('[SHUTDOWN ERROR]', err);
    process.exit(1);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

async function startServer() {
  try {
    ensureStorageDirsSync();
    await prisma.$connect();

    httpServer = app.listen(env.PORT, '0.0.0.0', () => {
      console.log(`Server running on port ${env.PORT} (http://0.0.0.0:${env.PORT}/api/health)`);
      runPostListenInit();
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
