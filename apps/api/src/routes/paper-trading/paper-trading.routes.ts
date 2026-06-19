import { ApiResponse } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';

import { config } from '../../config';

/**
 * Paper trading control proxy.
 *
 * The Node API acts as a thin pass-through in front of the Python quant
 * engine's /paper-trading/* endpoints. This keeps all frontend traffic
 * on port 3001 so we don't have to expose the Python service directly to
 * the browser and we can attach internal auth headers / logging centrally.
 */
export const paperTradingRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // POST /api/paper-trading/start
  app.post<{ Reply: ApiResponse<unknown> }>('/start', async (request, reply) => {
    try {
      request.log.info(
        { action: 'proxy_paper_trading_start' },
        'Forwarding paper trading start to Python Quant engine'
      );
      const targetUrl = `${config.QUANT_ENGINE_URL}/paper-trading/start`;
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        const errorText = await response.text();
        request.log.error(
          { action: 'proxy_paper_trading_start_error', status: response.status, error: errorText },
          'Python Quant engine returned an error during paper trading start'
        );
        reply.status(response.status);
        return {
          success: false,
          data: null,
          error: `Quant engine error: ${errorText}`,
          requestId: request.id,
        };
      }
      const data: unknown = await response.json();
      const apiResponse: ApiResponse<unknown> = {
        success: true,
        data,
        requestId: request.id,
      };
      return apiResponse;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to start paper trading';
      request.log.error({ err: error }, 'Failed to start paper trading via proxy');
      reply.status(502);
      return {
        success: false,
        data: null,
        error: message,
        requestId: request.id,
      };
    }
  });

  // POST /api/paper-trading/stop
  app.post<{ Reply: ApiResponse<unknown> }>('/stop', async (request, reply) => {
    try {
      request.log.info(
        { action: 'proxy_paper_trading_stop' },
        'Forwarding paper trading stop to Python Quant engine'
      );
      const targetUrl = `${config.QUANT_ENGINE_URL}/paper-trading/stop`;
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        const errorText = await response.text();
        request.log.error(
          { action: 'proxy_paper_trading_stop_error', status: response.status, error: errorText },
          'Python Quant engine returned an error during paper trading stop'
        );
        reply.status(response.status);
        return {
          success: false,
          data: null,
          error: `Quant engine error: ${errorText}`,
          requestId: request.id,
        };
      }
      const data: unknown = await response.json();
      const apiResponse: ApiResponse<unknown> = {
        success: true,
        data,
        requestId: request.id,
      };
      return apiResponse;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to stop paper trading';
      request.log.error({ err: error }, 'Failed to stop paper trading via proxy');
      reply.status(502);
      return {
        success: false,
        data: null,
        error: message,
        requestId: request.id,
      };
    }
  });

  // GET /api/paper-trading/status
  app.get<{ Reply: ApiResponse<unknown> }>('/status', async (request, reply) => {
    try {
      const targetUrl = `${config.QUANT_ENGINE_URL}/paper-trading/status`;
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        const errorText = await response.text();
        request.log.error(
          { action: 'proxy_paper_trading_status_error', status: response.status, error: errorText },
          'Python Quant engine returned an error during paper trading status fetch'
        );
        reply.status(response.status);
        return {
          success: false,
          data: null,
          error: `Quant engine error: ${errorText}`,
          requestId: request.id,
        };
      }
      const data: unknown = await response.json();
      const apiResponse: ApiResponse<unknown> = {
        success: true,
        data,
        requestId: request.id,
      };
      return apiResponse;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to fetch paper trading status';
      request.log.error({ err: error }, 'Failed to get paper trading status via proxy');
      reply.status(502);
      return {
        success: false,
        data: null,
        error: message,
        requestId: request.id,
      };
    }
  });
};

export default paperTradingRoutes;
