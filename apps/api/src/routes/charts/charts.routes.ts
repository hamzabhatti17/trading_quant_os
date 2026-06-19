import { ApiResponse, SignalType } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { ChartsService, CandleData, ReplayData, SignalMarker } from './charts.service';

const SymbolParam = z.object({
  symbol: z.string().min(1).max(40),
});

const SignalIdParam = z.object({
  signalId: z.string().uuid(),
});

const OhlcvQuery = z.object({
  timeframe: z.string().min(1).max(10).default('1h'),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
});

const MarkersQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  strategy_id: z.string().uuid().optional(),
  type: z.nativeEnum(SignalType).optional(),
});

function createService(request: FastifyRequest): ChartsService {
  return new ChartsService(request.server.db, request.server.redis);
}

export const chartsRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  // All chart routes require authentication
  app.addHook('preHandler', app.authenticate);

  // GET /ohlcv/:symbol — Proxy OHLCV from the quant engine
  app.get<{
    Params: z.infer<typeof SymbolParam>;
    Querystring: z.infer<typeof OhlcvQuery>;
  }>('/ohlcv/:symbol', async (request, _reply) => {
    const { symbol } = SymbolParam.parse(request.params);
    const query = OhlcvQuery.parse(request.query);
    const service = createService(request);

    const result = await service.getOHLCV({
      symbol,
      timeframe: query.timeframe,
      from: query.from,
      to: query.to,
      limit: query.limit,
    });

    request.log.info(
      { action: 'get_chart_ohlcv', symbol, timeframe: query.timeframe, count: result.count },
      'Retrieved chart OHLCV successfully'
    );

    const response: ApiResponse<{ candles: CandleData[]; count: number }> = {
      success: true,
      data: result,
      requestId: request.id,
    };
    return response;
  });

  // GET /markers/:symbol — Signal markers for chart overlays
  app.get<{
    Params: z.infer<typeof SymbolParam>;
    Querystring: z.infer<typeof MarkersQuery>;
  }>('/markers/:symbol', async (request, _reply) => {
    const { symbol } = SymbolParam.parse(request.params);
    const query = MarkersQuery.parse(request.query);
    const service = createService(request);

    const markers = await service.getSignalMarkersForPair({
      symbol,
      from: query.from,
      to: query.to,
      strategyId: query.strategy_id,
      signalType: query.type,
    });

    request.log.info(
      { action: 'get_chart_markers', symbol, count: markers.length },
      'Retrieved chart signal markers successfully'
    );

    const response: ApiResponse<SignalMarker[]> = {
      success: true,
      data: markers,
      requestId: request.id,
    };
    return response;
  });

  // GET /replay/:signalId — Combined candles + markers + priceLines for trade replay
  app.get<{
    Params: z.infer<typeof SignalIdParam>;
  }>('/replay/:signalId', async (request, _reply) => {
    const { signalId } = SignalIdParam.parse(request.params);
    const service = createService(request);

    const replay = await service.getReplayData(signalId);

    request.log.info(
      { action: 'get_chart_replay', signalId, candleCount: replay.candles.length },
      'Retrieved chart replay data successfully'
    );

    const response: ApiResponse<ReplayData> = {
      success: true,
      data: replay,
      requestId: request.id,
    };
    return response;
  });
};

export default chartsRoutes;
