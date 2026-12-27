import { ConnectionOptions, Worker } from 'bullmq';
import Redis from 'ioredis';

import { config } from '../config';
import { logger } from '../utils/logger';

import { processAIAnalysis } from './ai-analysis.worker';
import { processAIInsights } from './ai-insights.worker';
import { processExitValidation } from './exit-validation.worker';
import { processExpiryWarning, closeExpiryWarningWorkerRedis } from './expiry-warning.worker';
import { processHealthRecalc, closeHealthRecalcWorkerRedis } from './health-recalc.worker';
import { processSkipValidation } from './skip-validation.worker';


let healthRecalcWorker: Worker | null = null;
let exitValidationWorker: Worker | null = null;
let skipValidationWorker: Worker | null = null;
let aiAnalysisWorker: Worker | null = null;
let aiInsightsWorker: Worker | null = null;
let expiryWarningWorker: Worker | null = null;

let connectionHealth: Redis | null = null;
let connectionExit: Redis | null = null;
let connectionSkip: Redis | null = null;
let connectionAI: Redis | null = null;
let connectionAIInsights: Redis | null = null;
let connectionExpiryWarning: Redis | null = null;

export async function startWorkers() {
  logger.info('Starting BullMQ background workers...');

  const isUpstash = config.REDIS_URL && config.REDIS_URL.startsWith('rediss://');
  const redisOpts: ConnectionOptions = {
    url: config.REDIS_URL,
    maxRetriesPerRequest: null,
    ...(isUpstash ? { tls: {} } : {}),
  };

  // Create isolated Redis connections for each worker
  connectionHealth = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, ...(isUpstash ? { tls: {} } : {}) });
  connectionExit = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, ...(isUpstash ? { tls: {} } : {}) });
  connectionSkip = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, ...(isUpstash ? { tls: {} } : {}) });
  connectionAI = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, ...(isUpstash ? { tls: {} } : {}) });
  connectionAIInsights = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, ...(isUpstash ? { tls: {} } : {}) });
  connectionExpiryWarning = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, ...(isUpstash ? { tls: {} } : {}) });

  // 1. Start health-recalc worker
  healthRecalcWorker = new Worker(
    'health-recalc',
    processHealthRecalc,
    {
      connection: redisOpts,
      concurrency: 3,
    }
  );

  // 2. Start exit-validation worker
  exitValidationWorker = new Worker(
    'exit-validation',
    processExitValidation,
    {
      connection: redisOpts,
      concurrency: 2,
    }
  );

  // 3. Start skip-validation worker
  skipValidationWorker = new Worker(
    'skip-validation',
    processSkipValidation,
    {
      connection: redisOpts,
      concurrency: 2,
    }
  );

  // 4. Start ai-analysis worker (concurrency 3 to respect rate limits)
  aiAnalysisWorker = new Worker(
    'ai-analysis',
    processAIAnalysis,
    {
      connection: redisOpts,
      concurrency: 3,
    }
  );

  // 5. Start ai-insights worker (concurrency 1 — batch insight generation is heavy)
  aiInsightsWorker = new Worker(
    'ai-insights',
    processAIInsights,
    {
      connection: redisOpts,
      concurrency: 1,
    }
  );

  // 6. Start expiry-warning worker (concurrency 1 — runs every 5 minutes via repeatable job)
  expiryWarningWorker = new Worker(
    'expiry-warning',
    processExpiryWarning,
    {
      connection: redisOpts,
      concurrency: 1,
      removeOnComplete: { count: 100 }, // runs 288 times a day
    }
  );

  // Schedule the expiry-warning repeatable job (every 5 minutes)
  // Use a Queue instance to add the repeatable job
  const { Queue } = await import('bullmq');
  const expiryWarningQueue = new Queue('expiry-warning', { connection: redisOpts });
  await expiryWarningQueue.add(
    'EXPIRY_WARNING_CHECK',
    {},
    {
      repeat: { every: 5 * 60 * 1000 }, // every 5 minutes
      jobId: 'expiry-warning-repeatable',
    }
  );
  await expiryWarningQueue.close();
  logger.info('Expiry-warning repeatable job scheduled (every 5 minutes)');

  // Attach error handlers for failed jobs to log full context
  healthRecalcWorker.on('failed', (job, err) => {
    logger.error(
      {
        worker: 'health-recalc',
        jobId: job?.id,
        error: err.message,
        data: job?.data,
      },
      'Job failed in health-recalc worker'
    );
  });

  exitValidationWorker.on('failed', (job, err) => {
    logger.error(
      {
        worker: 'exit-validation',
        jobId: job?.id,
        error: err.message,
        data: job?.data,
      },
      'Job failed in exit-validation worker'
    );
  });

  skipValidationWorker.on('failed', (job, err) => {
    logger.error(
      {
        worker: 'skip-validation',
        jobId: job?.id,
        error: err.message,
        data: job?.data,
      },
      'Job failed in skip-validation worker'
    );
  });

  aiAnalysisWorker.on('failed', (job, err) => {
    logger.error(
      {
        worker: 'ai-analysis',
        jobId: job?.id,
        error: err.message,
        data: job?.data,
      },
      'Job failed in ai-analysis worker'
    );
  });

  aiInsightsWorker.on('failed', (job, err) => {
    logger.error(
      {
        worker: 'ai-insights',
        jobId: job?.id,
        error: err.message,
        data: job?.data,
      },
      'Job failed in ai-insights worker'
    );
  });

  expiryWarningWorker.on('failed', (job, err) => {
    logger.error(
      {
        worker: 'expiry-warning',
        jobId: job?.id,
        error: err.message,
        data: job?.data,
      },
      'Job failed in expiry-warning worker'
    );
  });

  logger.info('BullMQ workers successfully started');
}

/** Whether the worker of each queue is running in this process. */
export function getWorkerStates(): Record<string, boolean> {
  const workers = {
    'health-recalc': healthRecalcWorker,
    'exit-validation': exitValidationWorker,
    'skip-validation': skipValidationWorker,
    'ai-analysis': aiAnalysisWorker,
    'ai-insights': aiInsightsWorker,
    'expiry-warning': expiryWarningWorker,
  };
  return Object.fromEntries(
    Object.entries(workers).map(([name, worker]) => [name, worker?.isRunning() ?? false])
  );
}

export async function stopWorkers() {
  logger.info('Stopping BullMQ workers...');

  const closePromises: Promise<void>[] = [];

  if (healthRecalcWorker) closePromises.push(healthRecalcWorker.close());
  if (exitValidationWorker) closePromises.push(exitValidationWorker.close());
  if (skipValidationWorker) closePromises.push(skipValidationWorker.close());
  if (aiAnalysisWorker) closePromises.push(aiAnalysisWorker.close());
  if (aiInsightsWorker) closePromises.push(aiInsightsWorker.close());
  if (expiryWarningWorker) closePromises.push(expiryWarningWorker.close());

  await Promise.all(closePromises);

  // Close direct worker redis clients
  const quitPromises: Promise<unknown>[] = [
    closeHealthRecalcWorkerRedis(),
    closeExpiryWarningWorkerRedis(),
  ];

  if (connectionHealth) quitPromises.push(connectionHealth.quit());
  if (connectionExit) quitPromises.push(connectionExit.quit());
  if (connectionSkip) quitPromises.push(connectionSkip.quit());
  if (connectionAI) quitPromises.push(connectionAI.quit());
  if (connectionAIInsights) quitPromises.push(connectionAIInsights.quit());
  if (connectionExpiryWarning) quitPromises.push(connectionExpiryWarning.quit());

  await Promise.all(quitPromises);

  logger.info('BullMQ workers stopped');
}
