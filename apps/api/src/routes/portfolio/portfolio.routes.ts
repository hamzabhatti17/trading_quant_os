import type { ApiResponse, PortfolioOverview } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';

import { portfolioOverview } from '../../services/portfolio/portfolio.service';

export const portfolioRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  app.addHook('preHandler', app.authenticate);

  app.get('/', async (request): Promise<ApiResponse<PortfolioOverview>> => ({
    success: true, data: await portfolioOverview(), requestId: request.id,
  }));
};
