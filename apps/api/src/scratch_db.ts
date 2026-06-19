import { db } from './db/client';
import { signals } from './db/schema';
import { desc } from 'drizzle-orm';

async function main() {
  console.log('Querying all signals in DB...');
  const allSignals = await db
    .select()
    .from(signals)
    .orderBy(desc(signals.triggered_at))
    .limit(10);

  console.log('Found Signals:');
  allSignals.forEach((s) => {
    console.log(`- ID: ${s.id}, Pair: ${s.pair}, Status: ${s.status}, Outcome: ${s.outcome}, Triggered At: ${s.triggered_at}`);
  });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
