import { createClient } from "redis";
import { RedisStore } from "rate-limit-redis";

let redisClient;

export const getRateLimitRedisClient = () => {
  if (!redisClient) {
    if (!process.env.REDIS_URL) throw new Error("Shared rate-limit store is not configured");
    redisClient = createClient({
      url: process.env.REDIS_URL,
      // Reject commands during outages rather than queueing requests until a
      // reconnect. The middleware then returns a generic 503 (fail closed).
      disableOfflineQueue: true,
    });
    // node-redis requires an error listener; avoid logging connection details.
    redisClient.on("error", () => {});
  }
  return redisClient;
};

export const connectRateLimitRedis = async () => {
  const client = getRateLimitRedisClient();
  try {
    if (!client.isOpen) await client.connect();
    if (!client.isReady) throw new Error("Redis did not become ready");
  } catch {
    throw new Error("Unable to connect to the shared rate-limit store");
  }
  return client;
};

export const createRedisRateLimitStore = (prefix) =>
  new RedisStore({
    prefix,
    sendCommand: (...args) => getRateLimitRedisClient().sendCommand(args),
  });
