import { useQuery } from '@tanstack/react-query';

import { ApiError, get } from '@/lib/api';

export type NewsImpactLevel = 'high' | 'medium' | 'low' | 'none';

export interface CalendarEvent {
  title: string;
  currency: string;
  time: string;
  impact: 'high' | 'medium' | 'low' | 'holiday';
  forecast: string | null;
  previous: string | null;
}

export interface Headline {
  title: string;
  url: string;
  source: string;
  published_at: string;
}

export interface NewsAssessment {
  pair: string;
  at: string;
  level: NewsImpactLevel;
  safe: boolean;
  verdict: string;
  events: CalendarEvent[];
  headlines: Headline[];
}

export interface NewsPayload {
  assessment: NewsAssessment;
  calendar: CalendarEvent[];
  headlines: Headline[];
}

/** Economic calendar, crypto headlines and the news verdict for a pair. Refreshes every minute. */
export function useNews(pair: string) {
  return useQuery<NewsPayload, ApiError>({
    queryKey: ['news', pair],
    queryFn: () => get<NewsPayload>('/news', { pair }),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}
