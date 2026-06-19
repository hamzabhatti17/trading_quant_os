import { db } from './db/client';
import { marketData } from './db/schema';
import { sql } from 'drizzle-orm';

async function main() {
  console.log('Querying unique pairs and timeframes in market_data...');
  const summaries = await db
    .select({
      pair: marketData.pair,
      timeframe: marketData.timeframe,
      count: sql<number>`count(*)::int`,
      minTime: sql<string>`min(${marketData.time})::text`,
      maxTime: sql<string>`max(${marketData.time})::text`,
    })
    .from(marketData)
    .groupBy(marketData.pair, marketData.timeframe);

  console.log('Market Data Summaries:');
  summaries.forEach((s) => {
    console.log(`- Pair: ${s.pair}, TF: ${s.timeframe}, Count: ${s.count}, MinTime: ${s.minTime}, MaxTime: ${s.maxTime}`);
  });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
