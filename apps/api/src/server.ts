import { config } from './config';

import { createApp } from './app';
import { startMonitor, stopMonitor } from './services/monitor.service';
import { logger } from './utils/logger';

async function startServer() {
  try {
    const app = await createApp();

    await app.listen({
      port: config.PORT,
      host: '0.0.0.0',
    });

    logger.info(`Server listening on port ${config.PORT}`);

    const workers = app.queues ? await import('./workers') : null;
    if (workers) {
      await workers.startWorkers();
    } else {
      logger.warn('Skipping background workers because queues are not initialized');
    }

    startMonitor();

    const handleShutdown = async (signal: string) => {
      logger.info(`Received ${signal}. Shutting down server...`);
      try {
        stopMonitor();
        await workers?.stopWorkers();
        await app.close();
        logger.info('Server successfully shut down');
        process.exit(0);
      } catch (err) {
        logger.error({ err }, 'Error during server shutdown');
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => handleShutdown('SIGTERM'));
    process.on('SIGINT', () => handleShutdown('SIGINT'));
  } catch (error) {
    logger.error({ err: error }, 'Failed to start server');
    process.exit(1);
  }
}

startServer();
