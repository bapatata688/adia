/**
 * ============================================
 * IN-MEMORY RATE LIMITING MIDDLEWARE (BOUNDED)
 * ============================================
 * Zero-dependency fixed-window rate limiter with bounded Map capacity
 * to prevent memory DoS on 512MB instances.
 */

const { resolveRequestLang, tBackend } = require('../utils/i18n');

const DEFAULT_MAX_ENTRIES = 10000;

const registeredStores = new Set();
const clearHooks = new Set();

const resolvePositiveInt = (val, fallback) => {
  const parsed = Number(val);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const evictIfNeeded = (store, maxEntries, now) => {
  if (store.size < maxEntries) {
    return;
  }

  for (const [k, entry] of store.entries()) {
    if (now > entry.resetAt) {
      store.delete(k);
    }
  }

  while (store.size >= maxEntries) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
};

const defaultIpKey = (req) => req.ip || req.socket?.remoteAddress || 'unknown';

const userOrIpKey = (req) => {
  if (req.user && req.user.id !== undefined && req.user.id !== null) {
    return `user:${req.user.id}`;
  }
  return `ip:${defaultIpKey(req)}`;
};

/**
 * Create an Express rate-limiter middleware with bounded memory.
 * Options max/windowMs can be numbers or functions () => number for dynamic env reads.
 */
const createRateLimiter = ({
  name = 'default',
  max,
  windowMs,
  keyGenerator = defaultIpKey,
  message = (req) => tBackend(resolveRequestLang(req), 'rateLimit.default'),
  code = 'RATE_LIMIT_EXCEEDED',
  maxEntries = DEFAULT_MAX_ENTRIES,
  skip
} = {}) => {
  const store = new Map();
  registeredStores.add(store);

  const middleware = (req, res, next) => {
    if (typeof skip === 'function' && skip(req)) {
      return next();
    }

    const now = Date.now();
    const resolvedMax = resolvePositiveInt(typeof max === 'function' ? max() : max, 60);
    const resolvedWindowMs = resolvePositiveInt(
      typeof windowMs === 'function' ? windowMs() : windowMs,
      60000
    );

    const rawKey = keyGenerator(req);
    const key = `${name}:${rawKey}`;

    let entry = store.get(key);
    if (!entry || now > entry.resetAt) {
      evictIfNeeded(store, maxEntries, now);
      entry = { count: 1, resetAt: now + resolvedWindowMs };
      store.set(key, entry);
    } else {
      entry.count += 1;
      // Refresh insertion order for FIFO/LRU-style eviction
      store.delete(key);
      store.set(key, entry);
    }

    const remaining = Math.max(0, resolvedMax - entry.count);
    const resetEpochSec = Math.ceil(entry.resetAt / 1000);

    res.setHeader('X-RateLimit-Limit', String(resolvedMax));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetEpochSec));

    if (entry.count > resolvedMax) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      const resolvedMessage = typeof message === 'function' ? message(req) : message;
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: resolvedMessage,
        code,
        retryAfter: retryAfterSec
      });
    }

    return next();
  };

  middleware._store = store;
  return middleware;
};

const registerClearHook = (fn) => {
  if (typeof fn === 'function') {
    clearHooks.add(fn);
  }
};

const clearAllRateLimits = () => {
  for (const store of registeredStores) {
    store.clear();
  }
  for (const hook of clearHooks) {
    try {
      hook();
    } catch (_) {
      // Ignore hook errors during cleanup
    }
  }
};

const globalApiLimiter = createRateLimiter({
  name: 'global-api',
  max: () => process.env.RATE_LIMIT_GLOBAL_MAX || 120,
  windowMs: () => process.env.RATE_LIMIT_GLOBAL_WINDOW_MS || 60000,
  keyGenerator: defaultIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.globalApi')
});

const authIpLimiter = createRateLimiter({
  name: 'auth-ip',
  max: () => process.env.AUTH_IP_RATE_LIMIT_MAX || 20,
  windowMs: () => process.env.AUTH_IP_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000,
  keyGenerator: defaultIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.authIp')
});

const authSensitiveIpLimiter = createRateLimiter({
  name: 'auth-sensitive-ip',
  max: () => process.env.AUTH_SENSITIVE_IP_RATE_LIMIT_MAX || 10,
  windowMs: () => process.env.AUTH_SENSITIVE_IP_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000,
  keyGenerator: defaultIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.authSensitiveIp')
});

const tenantApiLimiter = createRateLimiter({
  name: 'tenant-oltp',
  max: () => process.env.RATE_LIMIT_API_MAX || 90,
  windowMs: () => process.env.RATE_LIMIT_API_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.tenantApi')
});

const copilotChatBurstLimiter = createRateLimiter({
  name: 'copilot-chat-burst',
  max: () => process.env.COPILOT_CHAT_RATE_LIMIT_MAX || 10,
  windowMs: () => process.env.COPILOT_CHAT_RATE_LIMIT_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.copilotChatBurst')
});

const copilotChatDailyLimiter = createRateLimiter({
  name: 'copilot-chat-daily',
  max: () => process.env.COPILOT_CHAT_DAILY_LIMIT || 40,
  windowMs: () => process.env.COPILOT_CHAT_DAILY_WINDOW_MS || 24 * 60 * 60 * 1000,
  keyGenerator: userOrIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.copilotChatDaily')
});

const copilotSyncLimiter = createRateLimiter({
  name: 'copilot-sync',
  max: () => process.env.COPILOT_SYNC_RATE_LIMIT_MAX || 3,
  windowMs: () => process.env.COPILOT_SYNC_RATE_LIMIT_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.copilotSync')
});

const copilotProfileLimiter = createRateLimiter({
  name: 'copilot-profile',
  max: () => process.env.COPILOT_PROFILE_RATE_LIMIT_MAX || 30,
  windowMs: () => process.env.COPILOT_PROFILE_RATE_LIMIT_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: (req) => tBackend(resolveRequestLang(req), 'rateLimit.copilotProfile')
});

module.exports = {
  DEFAULT_MAX_ENTRIES,
  createRateLimiter,
  registerClearHook,
  clearAllRateLimits,
  defaultIpKey,
  userOrIpKey,
  globalApiLimiter,
  authIpLimiter,
  authSensitiveIpLimiter,
  tenantApiLimiter,
  copilotChatBurstLimiter,
  copilotChatDailyLimiter,
  copilotSyncLimiter,
  copilotProfileLimiter
};
