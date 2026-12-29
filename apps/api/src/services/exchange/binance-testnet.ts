import { createHmac } from 'crypto';

/**
 * Binance USDⓈ-M futures TESTNET. The address is a constant on purpose: there is
 * no setting that makes this code trade real money.
 */
const BASE = 'https://demo-fapi.binance.com';
const TIMEOUT_MS = 8_000;
/** An order that arrives later than this is refused by the exchange. */
export const RECV_WINDOW_MS = 5_000;

/** The exchange refused: nothing happened. */
export class ExchangeError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
    this.name = 'ExchangeError';
  }
}
/** No clear answer: it may or may not have happened, so ask before doing it again. */
export class UnknownOutcome extends Error {
  override name = 'UnknownOutcome';
}

export const NO_SUCH_ORDER = -2013;
export const WOULD_TRIGGER = -2021;
const BAD_TIMESTAMP = -1021;
const NOTHING_TO_CANCEL = -2011;
const UNKNOWN_CODES = new Set([-1000, -1001, -1006, -1007]);

type Params = Record<string, string | number | boolean>;
export type Side = 'BUY' | 'SELL';

export interface SymbolRules { tick: number; step: number; minQty: number; maxQty: number; maxMarketQty: number; minNotional: number }
export interface OrderInfo { orderId: number; status: string; executedQty: string; avgPrice: string }
export interface AlgoOrder { clientAlgoId: string; symbol: string; algoStatus: string; actualOrderId?: string }
export interface Position { symbol: string; positionAmt: string; markPrice: string; liquidationPrice: string }
export interface Fill { id: number; orderId: number; price: string; qty: string; commission: string; realizedPnl: string; side: Side; time: number }

export class BinanceTestnet {
  private static offset = 0;
  private static syncedAt = 0;
  private static blockedUntil = 0;
  private static rules = new Map<string, SymbolRules>();
  private static rulesAt = 0;

  constructor(private readonly key: string, private readonly secret: string) {}

  private async send<T>(method: string, path: string, params: Params, signed: boolean, retried = false): Promise<T> {
    if (Date.now() < BinanceTestnet.blockedUntil) throw new ExchangeError(-1003, 'Rate limit reached, waiting');
    if (signed && Date.now() - BinanceTestnet.syncedAt > 600_000) await this.syncClock();

    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    if (signed) {
      query.set('recvWindow', String(RECV_WINDOW_MS));
      query.set('timestamp', String(Date.now() + BinanceTestnet.offset));
      query.set('signature', createHmac('sha256', this.secret).update(query.toString()).digest('hex'));
    }

    let response: Response;
    let body: unknown;
    try {
      response = await fetch(`${BASE}${path}?${query}`, {
        method, headers: signed ? { 'X-MBX-APIKEY': this.key } : {}, signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await response.json().catch(() => null);
    } catch {
      // The request address holds the signature: it stays out of the message.
      throw new UnknownOutcome('Binance testnet did not answer');
    }
    if (response.ok && body !== null) return body as T;

    const { code = 0, msg = `HTTP ${response.status}` } = (body ?? {}) as { code?: number; msg?: string };
    if (response.status === 429 || response.status === 418) {
      const seconds = Number(response.headers.get('retry-after')) || 60;
      BinanceTestnet.blockedUntil = Date.now() + seconds * 1000;
      throw new ExchangeError(code, msg);
    }
    if (code === BAD_TIMESTAMP && !retried) {
      await this.syncClock();
      return this.send<T>(method, path, params, signed, true);
    }
    if (response.ok || response.status >= 500 || response.status === 408 || UNKNOWN_CODES.has(code)) {
      throw new UnknownOutcome(`Binance testnet: ${msg}`);
    }
    throw new ExchangeError(code, msg);
  }

  private async syncClock(): Promise<void> {
    const before = Date.now();
    const { serverTime } = await this.send<{ serverTime: number }>('GET', '/fapi/v1/time', {}, false);
    BinanceTestnet.offset = serverTime - Math.round((before + Date.now()) / 2);
    BinanceTestnet.syncedAt = Date.now();
  }

  // ── Market ─────────────────────────────────────────────────────────────────

  async symbolRules(symbol: string): Promise<SymbolRules> {
    if (Date.now() - BinanceTestnet.rulesAt > 3_600_000) {
      const info = await this.send<{ symbols: Array<{ symbol: string; filters: Array<Record<string, string>> }> }>(
        'GET', '/fapi/v1/exchangeInfo', {}, false);
      BinanceTestnet.rules = new Map(info.symbols.map((s) => {
        const f = (type: string) => s.filters.find((x) => x['filterType'] === type) ?? {};
        return [s.symbol, {
          tick: Number(f('PRICE_FILTER')['tickSize']),
          step: Number(f('LOT_SIZE')['stepSize']),
          minQty: Number(f('LOT_SIZE')['minQty']),
          maxQty: Number(f('LOT_SIZE')['maxQty']),
          maxMarketQty: Number(f('MARKET_LOT_SIZE')['maxQty']),
          minNotional: Number(f('MIN_NOTIONAL')['notional'] ?? 0),
        }];
      }));
      BinanceTestnet.rulesAt = Date.now();
    }
    const rules = BinanceTestnet.rules.get(symbol);
    if (!rules) throw new ExchangeError(-1121, `${symbol} is not traded on the testnet`);
    return rules;
  }

  async markPrice(symbol: string): Promise<number> {
    return Number((await this.send<{ markPrice: string }>('GET', '/fapi/v1/premiumIndex', { symbol }, false)).markPrice);
  }

  // ── Account ────────────────────────────────────────────────────────────────

  async balance(): Promise<{ balance: number; available: number }> {
    const rows = await this.send<Array<{ asset: string; balance: string; availableBalance: string }>>('GET', '/fapi/v3/balance', {}, true);
    const usdt = rows.find((r) => r.asset === 'USDT');
    return { balance: Number(usdt?.balance ?? 0), available: Number(usdt?.availableBalance ?? 0) };
  }

  /** One position per symbol and margin per position: what the order logic is written for. */
  async prepareAccount(): Promise<void> {
    const account = await this.send<{ canTrade: boolean; dualSidePosition: boolean; multiAssetsMargin: boolean }>(
      'GET', '/fapi/v1/accountConfig', {}, true);
    if (!account.canTrade) throw new ExchangeError(0, 'This key may not trade');
    if (account.multiAssetsMargin) await this.send('POST', '/fapi/v1/multiAssetsMargin', { multiAssetsMargin: false }, true);
    if (account.dualSidePosition) await this.send('POST', '/fapi/v1/positionSide/dual', { dualSidePosition: false }, true);
  }

  async prepareSymbol(symbol: string, leverage: number): Promise<void> {
    await this.send('POST', '/fapi/v1/marginType', { symbol, marginType: 'ISOLATED' }, true).catch((err: unknown) => {
      if (!(err instanceof ExchangeError && err.code === -4046)) throw err; // -4046: already isolated
    });
    await this.send('POST', '/fapi/v1/leverage', { symbol, leverage }, true);
  }

  async positions(): Promise<Position[]> {
    const rows = await this.send<Position[]>('GET', '/fapi/v3/positionRisk', {}, true);
    return rows.filter((p) => Number(p.positionAmt) !== 0);
  }

  fills(symbol: string, by: { orderId: number } | { fromId: string }): Promise<Fill[]> {
    return this.send('GET', '/fapi/v1/userTrades', { symbol, ...by, limit: 1000 }, true);
  }

  async funding(symbol: string, since: Date): Promise<number> {
    const rows = await this.send<Array<{ income: string }>>(
      'GET', '/fapi/v1/income', { symbol, incomeType: 'FUNDING_FEE', startTime: since.getTime(), limit: 1000 }, true);
    return rows.reduce((sum, r) => sum + Number(r.income), 0);
  }

  // ── Orders ─────────────────────────────────────────────────────────────────

  /** Buys or sells at `price` or better, at once; what cannot be filled is cancelled. */
  enter(symbol: string, side: Side, quantity: string, price: string, id: string): Promise<OrderInfo> {
    return this.send('POST', '/fapi/v1/order', {
      symbol, side, type: 'LIMIT', timeInForce: 'IOC', quantity, price, newClientOrderId: id, newOrderRespType: 'RESULT',
    }, true);
  }

  /** Can only shrink a position, so sending it twice does no harm. */
  reduce(symbol: string, side: Side, quantity: string, id: string): Promise<OrderInfo> {
    return this.send('POST', '/fapi/v1/order', {
      symbol, side, type: 'MARKET', quantity, reduceOnly: true, newClientOrderId: id, newOrderRespType: 'RESULT',
    }, true);
  }

  order(symbol: string, id: string): Promise<OrderInfo> {
    return this.send('GET', '/fapi/v1/order', { symbol, origClientOrderId: id }, true);
  }

  /** Stop or target that lives on the exchange and closes the whole position. */
  protect(symbol: string, side: Side, type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string, id: string): Promise<AlgoOrder> {
    return this.send('POST', '/fapi/v1/algoOrder', {
      algoType: 'CONDITIONAL', symbol, side, type, triggerPrice, closePosition: true, workingType: 'MARK_PRICE', clientAlgoId: id,
    }, true);
  }

  algoOrder(id: string): Promise<AlgoOrder> {
    return this.send('GET', '/fapi/v1/algoOrder', { clientAlgoId: id }, true);
  }
  openAlgoOrders(): Promise<AlgoOrder[]> {
    return this.send('GET', '/fapi/v1/openAlgoOrders', {}, true);
  }
  openOrders(): Promise<Array<{ symbol: string }>> {
    return this.send('GET', '/fapi/v1/openOrders', {}, true);
  }
  async cancelAll(symbol: string): Promise<void> {
    for (const path of ['/fapi/v1/algoOpenOrders', '/fapi/v1/allOpenOrders']) {
      await this.send('DELETE', path, { symbol }, true).catch((err: unknown) => {
        if (!(err instanceof ExchangeError && err.code === NOTHING_TO_CANCEL)) throw err;
      });
    }
  }
}
