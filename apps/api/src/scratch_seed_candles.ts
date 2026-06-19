import { db } from './db/client';
import { marketData } from './db/schema';

async function main() {
  console.log('Seeding dummy candle data for BTCUSDT...');

  // Signal details:
  // Triggered/entry: Sat May 30 2026 22:37:23 GMT+0500
  // Entry Price: 67000
  // SL Price: 66500
  // TP Price: 68500
  const triggerTime = new Date('2026-05-30T17:37:23.000Z'); // UTC equivalent of  Pakistan Standard Time (GMT+5)
  const startTime = new Date(triggerTime.getTime() - 48 * 60 * 60 * 1000); // 48 hours before
  
  const candlesToInsert = [];
  
  // Generate 100 hourly candles
  // We want the price to start at 66200, fluctuate, trigger entry at 67000 around index 48 (triggerTime),
  // then pull back to 66700 (not hitting SL of 66500), and then pump to 68700 (hitting TP of 68500) around index 70.
  let currentPrice = 66200;

  for (let i = 0; i < 120; i++) {
    const candleTime = new Date(startTime.getTime() + i * 60 * 60 * 1000);
    
    let open = currentPrice;
    let close = currentPrice;
    
    if (i < 48) {
      // Slow grind up from 66200 to 66950
      close = open + (Math.random() * 80 - 30);
    } else if (i === 48) {
      // Trigger entry!
      close = 67050;
    } else if (i > 48 && i <= 55) {
      // Short pullback to 66700
      close = open - (Math.random() * 100);
      if (close < 66650) close = 66720;
    } else if (i > 55 && i <= 75) {
      // Trend up to hit TP!
      close = open + (Math.random() * 150 + 20);
      if (close > 68800) close = 68700;
    } else {
      // Consolidate above TP
      close = open + (Math.random() * 100 - 50);
    }

    currentPrice = close;

    const low = Math.min(open, close) - (Math.random() * 40 + 10);
    const high = Math.max(open, close) + (Math.random() * 40 + 10);
    const volume = Math.floor(Math.random() * 500 + 100);

    candlesToInsert.push({
      time: candleTime,
      pair: 'BTCUSDT',
      timeframe: '1h',
      open: open.toFixed(8),
      high: high.toFixed(8),
      low: low.toFixed(8),
      close: close.toFixed(8),
      volume: volume.toFixed(8),
    });
  }

  // Use a transaction or batch insert
  console.log(`Inserting ${candlesToInsert.length} candles into market_data table...`);
  await db.insert(marketData).values(candlesToInsert).onConflictDoNothing();
  console.log('Seeding completed successfully!');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
