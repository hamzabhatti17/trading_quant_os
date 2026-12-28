import { Job } from 'bullmq';
import { eq, sql } from 'drizzle-orm';

import { signals } from '../db/schema';
import { AIService } from '../services/ai/ai.service';
import { logger } from '../utils/logger';
import { emitToRoom } from '../utils/socket-emitter';

export interface AIAnalysisJobData {
  signalId: string;
  type: 'signal' | 'exit';
}

export async function processAIAnalysis(job: Job<AIAnalysisJobData>): Promise<void> {
  const { signalId, type } = job.data;

  logger.info({ jobId: job.id, signalId, type }, 'Starting AI analysis job');

  const { workerDb } = await import('./db');
  const aiService = new AIService(workerDb);

  if (type === 'signal') {
    let aiConfidence: number | null = null;
    let aiSummary: string | null = null;
    let recommendation = 'wait';
    let status: string = 'pending_review';

    try {
      const result = await aiService.analyzeSignal(signalId);

      aiConfidence = result.confidence;
      aiSummary = result.summary;
      recommendation = result.recommendation;

      logger.info(
        { jobId: job.id, signalId, confidence: result.confidence, recommendation: result.recommendation },
        `AI analysis complete: signal=${signalId} confidence=${result.confidence} recommendation=${result.recommendation}`
      );
    } catch (err) {
      // AI failure must NOT block the signal — log warning and continue to PendingReview
      logger.warn(
        { jobId: job.id, signalId, err },
        `AI analysis failed for signal ${signalId} — setting status to PendingReview with unavailable marker`
      );

      aiConfidence = null;
      aiSummary = 'AI analysis unavailable';
    }

    // Update signal: set ai_confidence + ai_market_summary, advance status to pending_review
    // The AIService.analyzeSignal() already persists ai_confidence + ai_market_summary on success,
    // but on failure we need to write the fallback values and always advance the status.
    try {
      const [updated] = await workerDb
        .update(signals)
        .set({
          // A paper trade is already entered (or even closed) by now: keep its status.
          status: sql`CASE WHEN ${signals.status} IN ('generated', 'ai_analyzed') THEN 'pending_review'::signal_status ELSE ${signals.status} END`,
          ai_confidence: aiConfidence !== null ? aiConfidence.toString() : null,
          ai_market_summary: aiSummary,
        })
        .where(eq(signals.id, signalId))
        .returning({ status: signals.status });
      status = updated?.status ?? status;
    } catch (dbErr) {
      logger.error({ jobId: job.id, signalId, dbErr }, 'Failed to update signal status after AI analysis');
      throw dbErr; // Re-throw so BullMQ retries the DB update
    }

    // Emit signal:updated so any open detail panels refresh
    emitToRoom('signals', 'signal:updated', {
      id: signalId,
      status: status as never,
      ai_confidence: aiConfidence,
      ai_market_summary: aiSummary,
    });

    // Emit signal:ai_analyzed for the toast notification in the frontend
    const summaryShort =
      aiSummary && aiSummary !== 'AI analysis unavailable'
        ? aiSummary.slice(0, 120) + (aiSummary.length > 120 ? '…' : '')
        : 'AI analysis unavailable';

    // Fetch the pair for the event payload
    let pair = '';
    try {
      const [row] = await workerDb
        .select({ pair: signals.pair })
        .from(signals)
        .where(eq(signals.id, signalId));
      pair = row?.pair ?? '';
    } catch {
      // Non-critical — pair is cosmetic in the toast
    }

    emitToRoom('signals', 'signal:ai_analyzed', {
      id: signalId,
      pair,
      ai_confidence: aiConfidence,
      recommendation,
      summary_short: summaryShort,
    });

    logger.info({ jobId: job.id, signalId, type }, 'AI analysis job completed — socket events emitted');
  } else if (type === 'exit') {
    let exitQuality: string = 'neutral';
    let lesson: string = '';
    let fullAnalysis: string = '';

    try {
      const result = await aiService.analyzeEarlyExit(signalId);
      exitQuality = result.exit_quality;
      lesson = result.lesson;
      fullAnalysis = result.full_analysis;

      logger.info(
        { jobId: job.id, signalId, exitQuality: result.exit_quality },
        `Exit analysis complete: signal=${signalId} quality=${result.exit_quality}`
      );
    } catch (err) {
      logger.error({ jobId: job.id, signalId, type, err }, 'AI exit analysis job failed');
      throw err; // Re-throw so BullMQ marks the job as failed and retries
    }

    // 1. Update signal: ai_exit_analysis = result.full_analysis
    // (AIService.analyzeEarlyExit already persists this, but we ensure it's set)
    try {
      await workerDb
        .update(signals)
        .set({ ai_exit_analysis: fullAnalysis })
        .where(eq(signals.id, signalId));
    } catch (dbErr) {
      logger.error({ jobId: job.id, signalId, dbErr }, 'Failed to update signal ai_exit_analysis');
      throw dbErr;
    }

    // 2. Upsert signal_exit_analysis: ai_analysis = result.full_analysis
    try {
      const { signalExitAnalysis } = await import('../db/schema');
      const [existingRow] = await workerDb
        .select({ id: signalExitAnalysis.id })
        .from(signalExitAnalysis)
        .where(eq(signalExitAnalysis.signal_id, signalId))
        .limit(1);

      if (existingRow) {
        await workerDb
          .update(signalExitAnalysis)
          .set({ ai_analysis: fullAnalysis })
          .where(eq(signalExitAnalysis.id, existingRow.id));
      }
      // If no exit analysis row exists yet (validation hasn't run), skip — it will be set when validation runs
    } catch (dbErr) {
      logger.warn({ jobId: job.id, signalId, dbErr }, 'Failed to upsert signal_exit_analysis ai_analysis — non-critical');
    }

    // 3. Fetch pair for socket payload
    let pair = '';
    try {
      const [row] = await workerDb
        .select({ pair: signals.pair })
        .from(signals)
        .where(eq(signals.id, signalId));
      pair = row?.pair ?? '';
    } catch {
      // Non-critical — pair is cosmetic in the toast
    }

    // 4. Emit socket: 'signal:exit_analyzed' with lesson + quality
    emitToRoom('signals', 'signal:exit_analyzed', {
      id: signalId,
      pair,
      exit_quality: exitQuality as 'excellent' | 'good' | 'neutral' | 'poor' | 'mistake',
      lesson,
    });

    // Also emit signal:updated so any open detail panels refresh
    emitToRoom('signals', 'signal:updated', { id: signalId });

    logger.info({ jobId: job.id, signalId, type, exitQuality }, 'AI exit analysis job completed — socket events emitted');
  }
}
