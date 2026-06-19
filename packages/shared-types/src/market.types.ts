export interface OHLCV {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export enum MarketRegime {
  trending_up = 'trending_up',
  trending_down = 'trending_down',
  ranging = 'ranging',
  volatile = 'volatile',
  unknown = 'unknown',
}

export enum Session {
  london = 'london',
  new_york = 'new_york',
  asian = 'asian',
  overlap = 'overlap',
  off = 'off',
}

export enum NewsImpact {
  none = 'none',
  low = 'low',
  medium = 'medium',
  high = 'high',
}

export enum Timeframe {
  m1 = 'm1',
  m5 = 'm5',
  m15 = 'm15',
  h1 = 'h1',
  h4 = 'h4',
  d1 = 'd1',
}
