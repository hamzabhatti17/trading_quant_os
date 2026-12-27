import { ApiResponse } from '@quant-os/shared-types';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import {
  CalendarEvent,
  Headline,
  NewsAssessment,
  newsService,
} from '../../services/news/news.service';

const NewsQuery = z.object({
  pair: z.string().min(1).max(40).default('BTCUSDT'),
});

interface NewsPayload {
  /** News risk for opening a trade on `pair` right now. */
  assessment: NewsAssessment;
  /** Upcoming high and medium impact releases, all currencies. */
  calendar: CalendarEvent[];
  /** Latest crypto headlines, newest first. */
  headlines: Headline[];
}

export const newsRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  app.addHook('preHandler', app.authenticate);

  // GET /news?pair=BTCUSDT — calendar, headlines and the news verdict for a pair
  app.get<{ Querystring: z.infer<typeof NewsQuery> }>('/', async (request) => {
    const { pair } = NewsQuery.parse(request.query);
    const [assessment, calendar, headlines] = await Promise.all([
      newsService.assess(pair),
      newsService.getCalendar(),
      newsService.getHeadlines(),
    ]);

    const from = Date.now() - 2 * 60 * 60 * 1000;
    const response: ApiResponse<NewsPayload> = {
      success: true,
      data: {
        assessment,
        calendar: calendar
          .filter((e) => (e.impact === 'high' || e.impact === 'medium') && Date.parse(e.time) >= from)
          .slice(0, 60),
        headlines: headlines.slice(0, 40),
      },
      requestId: request.id,
    };
    return response;
  });
};
