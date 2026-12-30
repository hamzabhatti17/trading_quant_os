import { inArray } from 'drizzle-orm';

import { config } from '../config';
import { db } from '../db/client';
import { strategies } from '../db/schema';
import { logger } from '../utils/logger';
import { engineFetch } from '../utils/quant-engine';

import { audit } from './audit.service';
import { executor } from './exchange/executor';
import { portfolioProblem } from './portfolio/portfolio.service';
import { RiskService } from './risk/risk.service';
import { telegram } from './telegram.service';

/**
 * Looks at the system once a minute: alerts when a part of it stops or comes
 * back, and applies the loss limits to open trades. The quant engine watches
 * this API in return (apps/quant/scheduler/watchdog.py).
 */

const EVERY_MS = 60_000;
/** An engine restart takes under two minutes to catch up; do not call that an outage. */
const FAILS_BEFORE_ALERT = 3;
const DRIFT_EVERY = 60;

interface EngineStatus {
  status: {
    running: boolean;
    binance: { stream?: { connected?: boolean; stale_streams?: string[] } };
    order_flow?: { enabled?: boolean; last_saved?: string | null };
  };
}

const services = new Map<string, { fails: number; down: boolean }>();

/** `problem` is null when the service is fine. */
export async function report(name: string, problem: string | null): Promise<void> {
  const s = services.get(name) ?? { fails: 0, down: false };
  services.set(name, s);
  if (problem === null) {
    if (s.down) await tell(`✅ ${name} is working again`);
    s.fails = 0;
    s.down = false;
    return;
  }
  s.fails += 1;
  if (s.fails >= FAILS_BEFORE_ALERT && !s.down) {
    s.down = true;
    await tell(`🔴 ${name}: ${problem}`);
  }
}

async function tell(message: string): Promise<void> {
  telegram.alert(message);
  await audit({ kind: 'alert', actor: 'monitor', message });
}

async function readEngine(): Promise<EngineStatus['status'] | null> {
  try {
    const response = await engineFetch(`${config.QUANT_ENGINE_URL}/paper-trading/status`, {}, 10_000);
    return response.ok ? ((await response.json()) as EngineStatus).status : null;
  } catch {
    return null;
  }
}

async function checkServices(): Promise<void> {
  await report('Binance testnet', executor.health());
  await report('Quant portfolio', await portfolioProblem());

  const engine = await readEngine();
  await report('Quant engine', engine ? null : 'not answering');
  if (!engine) return; // the parts below live inside it

  const stream = engine.binance.stream;
  const stale = stream?.stale_streams ?? [];
  await report('Live prices', !stream?.connected
    ? 'not connected to Binance'
    : stale.length > 0 ? `${stale.length} streams are behind (${stale.slice(0, 3).join(', ')})` : null);

  if (engine.order_flow?.enabled) {
    const saved = engine.order_flow.last_saved;
    await report('Order book', saved && Date.now() - Date.parse(saved) < 60_000 ? null : 'not being recorded');
  }

  const wanted = await db
    .select({ id: strategies.id })
    .from(strategies)
    .where(inArray(strategies.status, ['forward_testing', 'active']))
    .limit(1);
  await report('Paper trader', wanted.length === 0 || engine.running ? null : 'stopped, so strategies are not being tested');
}

let timer: NodeJS.Timeout | null = null;
let ticks = 0;
let busy = false;

export async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  const risk = new RiskService();
  const jobs: Array<[string, () => Promise<void>]> = [
    ['services', checkServices],
    ['limits', () => risk.enforce()],
  ];
  if (ticks % DRIFT_EVERY === 0) jobs.push(['drift', () => risk.checkDrift()]);
  ticks += 1;
  for (const [name, job] of jobs) {
    const problem = await job().then(() => null, (err: unknown) => err);
    if (problem) logger.error({ err: problem, job: name }, 'Monitor check failed');
    if (name === 'limits') await report('Risk limits', problem ? 'could not be checked (database?)' : null);
  }
  busy = false;
}

export function startMonitor(): void {
  timer ??= setInterval(() => void tick(), EVERY_MS);
  executor.start();
}

export function stopMonitor(): void {
  if (timer) clearInterval(timer);
  timer = null;
  executor.stop();
}
