import Redis from 'ioredis';

async function test() {
  console.log('Connecting to redis://127.0.0.1:6379...');
  const redis = new Redis('redis://127.0.0.1:6379', {
    connectTimeout: 5000,
    maxRetriesPerRequest: 0,
  });

  redis.on('error', (err) => {
    console.error('Redis error event:', err);
  });

  try {
    const res = await redis.ping();
    console.log('PING SUCCESS:', res);
  } catch (err) {
    console.error('PING FAILURE:', err);
  } finally {
    redis.disconnect();
  }
}

test();
