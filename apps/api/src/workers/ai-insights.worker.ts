import { Job } from 'bullmq';

import { AIService } from '../services/ai/ai.service';
import { StrategyDraftService, StrategyDraftInput } from '../services/ai/strategy-draft.service';
import { logger } from '../utils/logger';
import { emitToRoom } from '../utils/socket-emitter';

export interface AIInsightsJobData {
  type?: 'insights' | 'draft';
  strategyId?: string;
  days?: number;
  draftInput?: StrategyDraftInput;
}

export async function processAIInsights(job: Job<AIInsightsJobData>): Promise<void> {
  const { type, strategyId, days, draftInput } = job.data;

  if (type === 'draft' || job.name === 'GENERATE_DRAFT') {
    logger.info({ jobId: job.id, draftInput }, 'Starting AI strategy draft generation job');
    const draftService = new StrategyDraftService();
    const result = await draftService.generateDraftStrategy(draftInput!);

    // Emit socket to notify dashboard of new draft
    emitToRoom('strategies', 'draft:generated', {
      draftId: result.id,
      name: result.name,
    });

    logger.info({ jobId: job.id, draftId: result.id }, 'AI strategy draft generation complete');
    return;
  }

  // Normal insights flow
  if (!strategyId) {
    throw new Error('strategyId is required for insights generation');
  }
  const daysNum = days !== undefined ? days : 30;

  logger.info({ jobId: job.id, strategyId, days: daysNum }, 'Starting AI insights generation job');

  const { workerDb } = await import('./db');
  const aiService = new AIService(workerDb);

  const insights = await aiService.generateStrategyInsights(strategyId, daysNum);

  const count = insights.length;
  const severities = [...new Set(insights.map((i) => i.severity))];

  // Emit socket: 'insights:updated' with strategyId + count + severities
  emitToRoom('strategies', 'insights:updated', {
    strategyId,
    count,
    severities,
  });

  logger.info(
    { jobId: job.id, strategyId, count, severities },
    `Insights generated for strategy ${strategyId}: ${count} insights`
  );
}
