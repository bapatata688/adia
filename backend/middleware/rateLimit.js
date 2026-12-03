/**
 * ============================================
 * IN-MEMORY RATE LIMITING MIDDLEWARE (BOUNDED)
 * ============================================
 * Zero-dependency fixed-window rate limiter with bounded Map capacity
 * to prevent memory DoS on 512MB instances.
 */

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
  message = 'Demasiadas solicitudes. Por favor, intenta de nuevo más tarde.',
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
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: message,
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
  message: 'Demasiadas solicitudes desde esta IP. Intenta de nuevo en un momento.'
});

const authIpLimiter = createRateLimiter({
  name: 'auth-ip',
  max: () => process.env.AUTH_IP_RATE_LIMIT_MAX || 20,
  windowMs: () => process.env.AUTH_IP_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000,
  keyGenerator: defaultIpKey,
  message: 'Demasiados intentos de autenticación desde esta IP. Intenta más tarde.'
});

const authSensitiveIpLimiter = createRateLimiter({
  name: 'auth-sensitive-ip',
  max: () => process.env.AUTH_SENSITIVE_IP_RATE_LIMIT_MAX || 10,
  windowMs: () => process.env.AUTH_SENSITIVE_IP_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000,
  keyGenerator: defaultIpKey,
  message: 'Demasiadas solicitudes de recuperación o renovación. Intenta más tarde.'
});

const tenantApiLimiter = createRateLimiter({
  name: 'tenant-oltp',
  max: () => process.env.RATE_LIMIT_API_MAX || 90,
  windowMs: () => process.env.RATE_LIMIT_API_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: 'Límite de solicitudes de API alcanzado. Intenta de nuevo en unos segundos.'
});

const copilotChatBurstLimiter = createRateLimiter({
  name: 'copilot-chat-burst',
  max: () => process.env.COPILOT_CHAT_RATE_LIMIT_MAX || 10,
  windowMs: () => process.env.COPILOT_CHAT_RATE_LIMIT_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: 'Has enviado demasiadas consultas seguidas al Copilot. Espera un minuto.'
});

const copilotChatDailyLimiter = createRateLimiter({
  name: 'copilot-chat-daily',
  max: () => process.env.COPILOT_CHAT_DAILY_LIMIT || 40,
  windowMs: () => process.env.COPILOT_CHAT_DAILY_WINDOW_MS || 24 * 60 * 60 * 1000,
  keyGenerator: userOrIpKey,
  message: 'Alcanzaste el límite diario de consultas al Copilot. Intenta mañana.'
});

const copilotSyncLimiter = createRateLimiter({
  name: 'copilot-sync',
  max: () => process.env.COPILOT_SYNC_RATE_LIMIT_MAX || 3,
  windowMs: () => process.env.COPILOT_SYNC_RATE_LIMIT_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: 'Has sincronizado el perfil demasiadas veces. Espera un minuto.'
});

const copilotProfileLimiter = createRateLimiter({
  name: 'copilot-profile',
  max: () => process.env.COPILOT_PROFILE_RATE_LIMIT_MAX || 30,
  windowMs: () => process.env.COPILOT_PROFILE_RATE_LIMIT_WINDOW_MS || 60000,
  keyGenerator: userOrIpKey,
  message: 'Demasiadas solicitudes de perfil. Intenta de nuevo en unos segundos.'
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
