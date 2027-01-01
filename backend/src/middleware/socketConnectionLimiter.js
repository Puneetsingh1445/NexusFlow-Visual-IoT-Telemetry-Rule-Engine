import { createHash } from "node:crypto";
const memoryBuckets = new Map();

const parsePositiveInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const WINDOW_MS = parsePositiveInt(process.env.SOCKET_RATE_LIMIT_WINDOW_MS, 60_000);
const MAX_ATTEMPTS = parsePositiveInt(process.env.SOCKET_RATE_LIMIT_MAX, 60);

const incrementMemoryCounter = (key, now, windowMs) => {
  const current = memoryBuckets.get(key);
  if (!current || current.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return 1;
  }
  current.count += 1;
  return current.count;
};

const incrementCounter = async (ip, now, windowMs) => {
  const digest = createHash("sha256").update(ip).digest("hex");
  const key = `nexusflow:socket-attempt:v1:${digest}`;
  // Socket.IO attempts are protected per backend process. Expired entries
  // are replaced on the next attempt for that IP.
  return incrementMemoryCounter(key, now, windowMs);
};

export const createSocketConnectionLimiter = ({
  limit = MAX_ATTEMPTS,
  windowMs = WINDOW_MS,
  getIp = (socket) => socket.handshake.address,
  increment = incrementCounter,
} = {}) => async (socket, next) => {
  try {
    const ip = getIp(socket);
    const count = await increment(ip, Date.now(), windowMs);
    if (count > limit) {
      return next(new Error("Connection attempts are temporarily limited. Please retry later."));
    }
    return next();
  } catch {
    // Fail closed if proxy identity or the shared counter cannot be trusted.
    return next(new Error("Connection service is temporarily unavailable. Please retry later."));
  }
};

const socketConnectionLimiter = createSocketConnectionLimiter();
export default socketConnectionLimiter;
