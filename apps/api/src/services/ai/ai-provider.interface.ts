import {
  AIInsight,
  EarlyExitAnalysisResult,
  EarlyExitContext,
  InsightsContext,
  SignalAnalysisContext,
  SignalAnalysisResult,
} from './ai-context.types';

export interface IAIProvider {
  analyzeSignal(context: SignalAnalysisContext): Promise<SignalAnalysisResult>;
  analyzeEarlyExit(context: EarlyExitContext): Promise<EarlyExitAnalysisResult>;
  generateInsights(context: InsightsContext): Promise<AIInsight[]>;
  isAvailable(): Promise<boolean>;
}
