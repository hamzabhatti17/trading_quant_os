import Groq from 'groq-sdk';
import { logger } from '../../utils/logger';
import {
  AIInsight,
  EarlyExitAnalysisResult,
  EarlyExitContext,
  InsightsContext,
  SignalAnalysisContext,
  SignalAnalysisResult,
} from './ai-context.types';
import { IAIProvider } from './ai-provider.interface';
import {
  AIInsightsArraySchema,
  EarlyExitAnalysisResultSchema,
  SignalAnalysisResultSchema,
} from './ai-response.schemas';

const DEFAULT_SIGNAL_RESULT: SignalAnalysisResult = {
  confidence: 50,
  recommendation: 'wait',
  summary: 'AI analysis unavailable',
  risk_factors: [],
  supporting_factors: [],
  reasoning: 'AI analysis unavailable',
};

const DEFAULT_EXIT_RESULT: EarlyExitAnalysisResult = {
  exit_quality: 'neutral',
  lesson: 'AI analysis unavailable.',
  pattern_match: null,
  full_analysis: 'Analysis could not be completed due to an AI service error.',
};

export class GroqProvider implements IAIProvider {
  public client: Groq;

  constructor(apiKey: string) {
    this.client = new Groq({ apiKey });
  }

  async analyzeSignal(context: SignalAnalysisContext): Promise<SignalAnalysisResult> {
    const systemPrompt = `You are a quantitative trading analyst for a personal trading system.
Your role is to assess signal quality based on structured data.
You must respond ONLY with valid JSON matching the SignalAnalysisResult schema.
Be concise and data-driven. Do not add markdown or extra text.

Schema:
{
  "confidence": number (0-100),
  "summary": string (2-3 sentences),
  "risk_factors": string[],
  "supporting_factors": string[],
  "recommendation": "take" | "skip" | "wait",
  "reasoning": string
}`;

    try {
      const response = await this.client.chat.completions.create({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(context) },
        ],
        model: 'llama-3.3-70b-versatile',
        response_format: { type: 'json_object' },
        max_tokens: 1000,
        temperature: 0.1,
      });

      const rawText = response.choices[0]?.message?.content ?? '';
      return this.parseSignalResult(rawText);
    } catch (err) {
      logger.error({ err }, 'Groq analyzeSignal failed');
      return DEFAULT_SIGNAL_RESULT;
    }
  }

  async analyzeEarlyExit(context: EarlyExitContext): Promise<EarlyExitAnalysisResult> {
    const systemPrompt = `You are analyzing whether a discretionary early exit from a trade was correct.
Respond ONLY with valid JSON. Be direct and educational.

Schema:
{
  "exit_quality": "excellent" | "good" | "neutral" | "poor" | "mistake",
  "lesson": string (1-2 sentences),
  "pattern_match": string | null,
  "full_analysis": string
}`;

    try {
      const response = await this.client.chat.completions.create({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(context) },
        ],
        model: 'llama-3.3-70b-versatile',
        response_format: { type: 'json_object' },
        max_tokens: 1000,
        temperature: 0.1,
      });

      const rawText = response.choices[0]?.message?.content ?? '';
      return this.parseExitResult(rawText);
    } catch (err) {
      logger.error({ err }, 'Groq analyzeEarlyExit failed');
      return DEFAULT_EXIT_RESULT;
    }
  }

  async generateInsights(context: InsightsContext): Promise<AIInsight[]> {
    const systemPrompt = `You are a trading performance analyst. Generate actionable insights from trading data.
Each insight must be specific, data-backed, and actionable.
Respond with a JSON object containing an "insights" array of AIInsight objects.

Schema for each insight:
{
  "category": "session" | "pair" | "r_factor" | "exit_pattern" | "skip_pattern" | "timing" | "general",
  "severity": "positive" | "neutral" | "warning" | "critical",
  "title": string,
  "detail": string,
  "data_points": number,
  "action_recommended": string | null
}`;

    try {
      const response = await this.client.chat.completions.create({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(context) },
        ],
        model: 'llama-3.3-70b-versatile',
        response_format: { type: 'json_object' },
        max_tokens: 1000,
        temperature: 0.1,
      });

      const rawText = response.choices[0]?.message?.content ?? '';
      return this.parseInsightsResult(rawText);
    } catch (err) {
      logger.error({ err }, 'Groq generateInsights failed');
      return [];
    }
  }

  async isAvailable(): Promise<boolean> {
    return !!this.client.apiKey;
  }

  private parseSignalResult(raw: string): SignalAnalysisResult {
    try {
      const json = extractJson(raw);
      return SignalAnalysisResultSchema.parse(json);
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse Groq signal analysis response');
      return DEFAULT_SIGNAL_RESULT;
    }
  }

  private parseExitResult(raw: string): EarlyExitAnalysisResult {
    try {
      const json = extractJson(raw);
      return EarlyExitAnalysisResultSchema.parse(json);
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse Groq exit analysis response');
      return DEFAULT_EXIT_RESULT;
    }
  }

  private parseInsightsResult(raw: string): AIInsight[] {
    try {
      const json = extractJson(raw);
      const arr = Array.isArray(json)
        ? json
        : (((json as Record<string, unknown>)?.insights ?? (json as Record<string, unknown>)?.data ?? []) as unknown[]);
      return AIInsightsArraySchema.parse(arr);
    } catch (err) {
      logger.error({ err, raw }, 'Failed to parse Groq insights response');
      return [];
    }
  }
}

function extractJson(raw: string): unknown {
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  return JSON.parse(stripped);
}
