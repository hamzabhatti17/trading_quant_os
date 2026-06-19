import client from 'prom-client';

// Collect default metrics (CPU, memory, event loop, etc.)
client.collectDefaultMetrics({ prefix: 'quant_' });

// 1. quant_signals_created_total (counter, labels: pair, asset_class)
export const signalsCreatedCounter = new client.Counter({
  name: 'quant_signals_created_total',
  help: 'Total number of quant signals created',
  labelNames: ['pair', 'asset_class'] as const,
});

// 2. quant_signals_by_status (gauge, labels: status)
export const signalsByStatusGauge = new client.Gauge({
  name: 'quant_signals_by_status',
  help: 'Number of quant signals by status',
  labelNames: ['status'] as const,
});

// 3. quant_ai_analysis_duration_seconds (histogram)
export const aiAnalysisDurationHistogram = new client.Histogram({
  name: 'quant_ai_analysis_duration_seconds',
  help: 'Duration of AI analysis in seconds',
  buckets: [0.1, 0.5, 1, 2, 5, 10, 20, 30],
});

// 4. quant_ai_analysis_total (counter, labels: provider, success)
export const aiAnalysisCounter = new client.Counter({
  name: 'quant_ai_analysis_total',
  help: 'Total number of AI analyses',
  labelNames: ['provider', 'success'] as const,
});

// 5. quant_bullmq_queue_depth (gauge, labels: queue_name)
export const bullmqQueueDepthGauge = new client.Gauge({
  name: 'quant_bullmq_queue_depth',
  help: 'Depth of BullMQ queues',
  labelNames: ['queue_name'] as const,
});

// 6. quant_api_request_duration_seconds (histogram, labels: method, route, status)
export const apiRequestDurationHistogram = new client.Histogram({
  name: 'quant_api_request_duration_seconds',
  help: 'Duration of API requests in seconds',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
});

export const register = client.register;
