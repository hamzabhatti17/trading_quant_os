const Redis = require('ioredis');
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables from project root
dotenv.config({ path: path.join(__dirname, '../../.env') });

const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
console.log(`Connecting to Redis at ${redisUrl}...`);
const redis = new Redis(redisUrl);

async function checkQueue() {
  try {
    const queueName = 'ai-insights';
    const keys = await redis.keys(`bull:${queueName}:*`);
    console.log('\n--- Redis Keys for Queue ---');
    console.log(keys);

    // Get jobs in different states
    const states = ['active', 'wait', 'completed', 'failed', 'delayed', 'paused'];
    for (const state of states) {
      const jobIds = await redis.zrange(`bull:${queueName}:${state}`, 0, -1);
      console.log(`\nState: ${state} (${jobIds.length} jobs)`);
      for (const jobId of jobIds.slice(0, 5)) {
        const jobData = await redis.hgetall(`bull:${queueName}:${jobId}`);
        console.log(`  Job ID: ${jobId}`);
        console.log(`    Name: ${jobData.name}`);
        if (jobData.failedReason) {
          console.log(`    Failed Reason: ${jobData.failedReason}`);
        }
        if (jobData.stacktrace) {
          console.log(`    Stacktrace: ${jobData.stacktrace.substring(0, 300)}...`);
        }
      }
    }
  } catch (err) {
    console.error('Error checking queue:', err);
  } finally {
    redis.disconnect();
  }
}

checkQueue();
