import { desc, eq, and, isNotNull, sql } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';

import { config } from '../../config';
import { aiInsights, aiStrategyDrafts, strategies, signals } from '../../db/schema';
import { AIService } from '../../services/ai/ai.service';
import { StrategyDraftService, StrategyDraftInput } from '../../services/ai/strategy-draft.service';
import { DataExporterService } from '../../services/fine-tune/data-exporter.service';
import { AppError, ErrorCode } from '../../utils/typed-errors';

// In-memory rate limit store: strategyId -> last generate timestamp
const insightsRateLimitMap = new Map<string, number>();
const INSIGHTS_RATE_LIMIT_MS = 60 * 60 * 1000; // 1 hour

export const aiRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const db = fastify.db;

  // Lazy-init AIService per request so it always picks up current config
  const getAIService = () => new AIService(db);

  // ─── POST /signals/:id/analyze ─────────────────────────────────────────────
  // Trigger manual re-analysis of a signal (queued via BullMQ in production,
  // but this endpoint enqueues the job and returns immediately)
  fastify.post<{ Params: { id: string } }>(
    '/signals/:id/analyze',
    async (request, reply) => {
      const { id } = request.params;

      if (!fastify.queues) {
        // Fallback: run inline if queues not available (dev without Redis)
        const aiService = getAIService();
        const result = await aiService.analyzeSignal(id);
        return reply.status(200).send({ success: true, data: result });
      }

      await fastify.queues.aiAnalysis.add('ANALYZE_SIGNAL', {
        signalId: id,
        type: 'signal',
      });

      return reply.status(202).send({
        success: true,
        message: 'Signal analysis queued',
        signalId: id,
      });
    }
  );

  // ─── POST /signals/:id/analyze-exit ───────────────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/signals/:id/analyze-exit',
    async (request, reply) => {
      const { id } = request.params;

      if (!fastify.queues) {
        const aiService = getAIService();
        const result = await aiService.analyzeEarlyExit(id);
        return reply.status(200).send({ success: true, data: result });
      }

      await fastify.queues.aiAnalysis.add('ANALYZE_EXIT', {
        signalId: id,
        type: 'exit',
      });

      return reply.status(202).send({
        success: true,
        message: 'Exit analysis queued',
        signalId: id,
      });
    }
  );

  // ─── GET /strategies/:id/insights ─────────────────────────────────────────
  fastify.get<{ Params: { id: string }; Querystring: { include_dismissed?: string } }>(
    '/strategies/:id/insights',
    async (request, reply) => {
      const { id } = request.params;
      const includeDismissed = request.query.include_dismissed === 'true';

      const rows = await db
        .select()
        .from(aiInsights)
        .where(eq(aiInsights.strategy_id, id))
        .orderBy(desc(aiInsights.generated_at));

      const filtered = includeDismissed
        ? rows
        : rows.filter((r) => !r.is_dismissed);

      return reply.status(200).send({ success: true, data: filtered });
    }
  );

  // ─── POST /strategies/:id/insights/generate ───────────────────────────────
  fastify.post<{ Params: { id: string }; Body: { days?: number } }>(
    '/strategies/:id/insights/generate',
    async (request, reply) => {
      const { id } = request.params;
      const days = request.body?.days ?? 30;

      // Rate limit: once per hour per strategy
      const lastRun = insightsRateLimitMap.get(id);
      const now = Date.now();
      if (lastRun && now - lastRun < INSIGHTS_RATE_LIMIT_MS) {
        const remainingMs = INSIGHTS_RATE_LIMIT_MS - (now - lastRun);
        const remainingMins = Math.ceil(remainingMs / 60000);
        return reply.status(429).send({
          success: false,
          error: 'RATE_LIMITED',
          message: `Insights can only be generated once per hour. Try again in ${remainingMins} minute(s).`,
        });
      }

      // Update rate limit timestamp
      insightsRateLimitMap.set(id, now);

      // Queue via BullMQ if available, otherwise run inline
      if (fastify.queues?.aiInsights) {
        await fastify.queues.aiInsights.add(
          'GENERATE_INSIGHTS',
          { strategyId: id, days },
          {
            jobId: `insights-${id}-${now}`,
          }
        );
      } else {
        // Fallback: run inline (dev without Redis)
        const aiService = getAIService();
        aiService.generateStrategyInsights(id, days).catch((err) => {
          fastify.log.error({ err, strategyId: id }, 'Background insights generation failed');
        });
      }

      return reply.status(202).send({
        success: true,
        message: 'Insights generation started',
        strategyId: id,
        period_days: days,
      });
    }
  );

  // ─── PATCH /insights/:id/dismiss ──────────────────────────────────────────
  fastify.patch<{ Params: { id: string } }>(
    '/insights/:id/dismiss',
    async (request, reply) => {
      const { id } = request.params;

      const [updated] = await db
        .update(aiInsights)
        .set({
          is_dismissed: true,
          dismissed_at: new Date(),
        })
        .where(eq(aiInsights.id, id))
        .returning();

      if (!updated) {
        throw new AppError(ErrorCode.NOT_FOUND, `Insight with ID ${id} not found`, 404, { id });
      }

      return reply.status(200).send({ success: true, data: updated });
    }
  );

  // ─── PATCH /strategies/:id/insights/dismiss-all ───────────────────────────
  fastify.patch<{ Params: { id: string } }>(
    '/strategies/:id/insights/dismiss-all',
    async (request, reply) => {
      const { id } = request.params;

      await db
        .update(aiInsights)
        .set({
          is_dismissed: true,
          dismissed_at: new Date(),
        })
        .where(eq(aiInsights.strategy_id, id));

      return reply.status(200).send({
        success: true,
        message: `All insights dismissed for strategy ${id}`,
      });
    }
  );

  // ─── POST /strategy-drafts/generate ───────────────────────────────────────
  fastify.post<{ Body: StrategyDraftInput }>(
    '/strategy-drafts/generate',
    async (request, reply) => {
      const input = request.body;
      const now = Date.now();

      if (fastify.queues?.aiInsights) {
        const job = await fastify.queues.aiInsights.add(
          'GENERATE_DRAFT',
          { type: 'draft', draftInput: input },
          { jobId: `draft-${now}` }
        );
        return reply.status(202).send({ job_id: job.id, status: 'generating' });
      } else {
        const draftService = new StrategyDraftService();
        const result = await draftService.generateDraftStrategy(input);
        return reply.status(200).send({ job_id: 'sync', status: 'completed', data: result });
      }
    }
  );

  // ─── GET /config ───────────────────────────────────────────────────
  fastify.get(
    '/config',
    async (request, reply) => {
      let activeProvider = 'None';
      if (config.AI_PRIMARY_PROVIDER === 'groq' && config.GROQ_API_KEY) {
        activeProvider = 'Groq (Llama 3.3)';
      } else if (config.AI_PRIMARY_PROVIDER === 'gemini' && config.GEMINI_API_KEY) {
        activeProvider = 'Gemini';
      } else if (config.ANTHROPIC_API_KEY) {
        activeProvider = 'Claude';
      } else if (config.OPENAI_API_KEY) {
        activeProvider = 'OpenAI';
      }
      return reply.status(200).send({
        success: true,
        data: {
          provider: activeProvider,
          ai_enabled: config.AI_ENABLED !== false,
        }
      });
    }
  );

  // ─── GET /strategy-drafts ──────────────────────────────────────────

  fastify.get(
    '/strategy-drafts',
    async (request, reply) => {
      const rows = await db
        .select()
        .from(aiStrategyDrafts)
        .where(eq(aiStrategyDrafts.is_rejected, false))
        .orderBy(desc(aiStrategyDrafts.generated_at));

      return reply.status(200).send({ success: true, data: rows });
    }
  );

  // ─── GET /strategy-drafts/:id ───────────────────────────────────────
  fastify.get<{ Params: { id: string } }>(
    '/strategy-drafts/:id',
    async (request, reply) => {
      const { id } = request.params;
      const [row] = await db
        .select()
        .from(aiStrategyDrafts)
        .where(eq(aiStrategyDrafts.id, id));

      if (!row) {
        throw new AppError(ErrorCode.NOT_FOUND, `Strategy draft not found: ${id}`, 404);
      }

      return reply.status(200).send({ success: true, data: row });
    }
  );

  // ─── POST /strategy-drafts/:id/approve ─────────────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/strategy-drafts/:id/approve',
    async (request, reply) => {
      const { id } = request.params;
      const [draft] = await db
        .select()
        .from(aiStrategyDrafts)
        .where(eq(aiStrategyDrafts.id, id));

      if (!draft) {
        throw new AppError(ErrorCode.NOT_FOUND, `Strategy draft not found: ${id}`, 404);
      }

      if (draft.is_approved) {
        return reply.status(400).send({
          success: false,
          error: 'ALREADY_APPROVED',
          message: 'Strategy draft has already been approved',
        });
      }

      // Create a new Strategy from draft.rules_json_draft
      const [newStrategy] = await db
        .insert(strategies)
        .values({
          name: draft.name,
          description: draft.hypothesis,
          version: 1,
          status: 'draft',
          rules_json: draft.rules_json_draft,
          asset_classes: ['crypto'],
          supported_pairs: draft.pair_recommendation || [],
          sessions: draft.session_recommendation || [],
          min_rr_to_generate: draft.expected_rr,
          preferred_rr: draft.expected_rr,
          notes: draft.reasoning,
        })
        .returning();

      if (!newStrategy) {
        throw new Error('Failed to create strategy from draft');
      }

      // Update draft details
      await db
        .update(aiStrategyDrafts)
        .set({
          is_approved: true,
          generated_strategy_id: newStrategy.id,
          reviewed_at: new Date(),
        })
        .where(eq(aiStrategyDrafts.id, id));

      return reply.status(200).send({ strategy_id: newStrategy.id });
    }
  );

  // ─── POST /strategy-drafts/:id/reject ──────────────────────────────────────
  fastify.post<{ Params: { id: string }; Body: { reason: string } }>(
    '/strategy-drafts/:id/reject',
    async (request, reply) => {
      const { id } = request.params;
      const { reason } = request.body || {};

      const [draft] = await db
        .select()
        .from(aiStrategyDrafts)
        .where(eq(aiStrategyDrafts.id, id));

      if (!draft) {
        throw new AppError(ErrorCode.NOT_FOUND, `Strategy draft not found: ${id}`, 404);
      }

      await db
        .update(aiStrategyDrafts)
        .set({
          is_rejected: true,
          rejection_reason: reason || 'Rejected by user',
          reviewed_at: new Date(),
        })
        .where(eq(aiStrategyDrafts.id, id));

      return reply.status(200).send({ success: true });
    }
  );

  // ─── GET /fine-tune/export ────────────────────────────────────────────────
  fastify.get<{ Querystring: { strategy_id?: string; type: 'signals' | 'exits' } }>(
    '/fine-tune/export',
    async (request, reply) => {
      const { strategy_id, type } = request.query;

      if (!type || (type !== 'signals' && type !== 'exits')) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, "Query parameter 'type' must be either 'signals' or 'exits'", 400);
      }

      const exporter = new DataExporterService(db);
      let exportData;

      if (type === 'signals') {
        exportData = await exporter.exportSignalTrainingData(strategy_id);
      } else {
        exportData = await exporter.exportExitTrainingData();
      }

      const dateStr = new Date().toISOString().split('T')[0];
      const filename = `quant_os_training_${type}_${dateStr}.jsonl`;

      reply.header('Content-Type', 'application/x-ndjson');
      reply.header('Content-Disposition', `attachment; filename="${filename}"`);
      return reply.send(exportData.content);
    }
  );

  // ─── GET /fine-tune/stats ─────────────────────────────────────────────────
  fastify.get(
    '/fine-tune/stats',
    async (request, reply) => {
      const eligible = await db
        .select({
          id: signals.id,
          outcome: signals.outcome,
          actual_rr: signals.actual_rr,
          planned_rr: signals.planned_rr,
          max_favorable_r: signals.max_favorable_r,
          skip_validated: signals.skip_validated,
        })
        .from(signals)
        .where(
          and(
            sql`${signals.type} IN ('paper', 'live')`,
            isNotNull(signals.ai_confidence),
            isNotNull(signals.outcome)
          )
        );

      let excellent = 0;
      let good = 0;
      let poor = 0;

      for (const s of eligible) {
        const actualRR = s.actual_rr ? parseFloat(s.actual_rr) : 0;
        const plannedRR = parseFloat(s.planned_rr);
        const maxFavorableR = s.max_favorable_r ? parseFloat(s.max_favorable_r) : 0;

        if (s.skip_validated === true) {
          poor++;
        } else if (s.outcome === 'win' && actualRR >= plannedRR * 0.8) {
          excellent++;
        } else if (s.outcome === 'loss') {
          if (maxFavorableR >= 1.5) {
            good++;
          } else if (maxFavorableR < 0.5) {
            poor++;
          } else {
            good++;
          }
        } else {
          if (actualRR >= 0.5) {
            good++;
          } else {
            poor++;
          }
        }
      }

      const totalEligible = eligible.length;
      const readyForFineTuning = totalEligible >= 500;
      
      // Cost calculation: ~1200 tokens per signal, $0.003 per 1K tokens (GPT-4o-mini fine-tune rate)
      const estimatedTokensPerSample = 1200;
      const totalEstimatedTokens = totalEligible * estimatedTokensPerSample;
      const estimatedCost = (totalEstimatedTokens / 1000) * 0.003;

      const recommendations: string[] = [];
      if (totalEligible < 100) {
        recommendations.push(`You have ${totalEligible} eligible signals. You need a minimum of 100 signals to export data.`);
      } else if (totalEligible < 500) {
        recommendations.push(`You have ${totalEligible} eligible signals. We highly recommend collecting at least ${500 - totalEligible} more signals to reach the 500+ optimal fine-tuning size.`);
      } else {
        recommendations.push('You have sufficient data for fine-tuning! Export your training dataset and proceed to OpenAI Fine-Tuning or Hugging Face to train your custom model.');
      }

      return reply.status(200).send({
        total_eligible_signals: totalEligible,
        signals_by_quality: { excellent, good, poor },
        ready_for_fine_tuning: readyForFineTuning,
        estimated_training_cost_usd: Math.round(estimatedCost * 100) / 100,
        recommendations,
      });
    }
  );
};
