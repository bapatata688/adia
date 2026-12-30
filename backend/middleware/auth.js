/**
 * ============================================
 * AUTHENTICATION & SECURITY MIDDLEWARE
 * ============================================
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../config/database');
const { registerClearHook } = require('./rateLimit');
const { resolveRequestLang, tBackend } = require('../utils/i18n');

const resolveJwtSecret = () => {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim() !== '') {
    return process.env.JWT_SECRET;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is required in production');
  }

  if (process.env.NODE_ENV === 'test') {
    return 'adia-test-jwt-secret-key-do-not-use-in-prod';
  }

  console.warn('⚠️  JWT_SECRET not set; using ephemeral development-only secret');
  return crypto.randomBytes(32).toString('hex');
};

const JWT_SECRET = resolveJwtSecret();
const JWT_ACCESS_EXPIRES_IN = process.env.JWT_ACCESS_EXPIRES_IN || process.env.JWT_EXPIRES_IN || '24h';
const JWT_REFRESH_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

const ALLOWED_TABLES = new Set(['orders', 'products', 'open_days']);
const SENSITIVE_KEYS = new Set([
  'password',
  'password_hash',
  'currentPassword',
  'newPassword',
  'token',
  'resetToken',
  'rememberToken',
  'remember_token',
  'refreshToken',
  'accessToken'
]);

const scrubSensitiveFields = (obj) => {
  if (!obj || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(scrubSensitiveFields);
  }
  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(key)) {
      continue;
    }
    clean[key] = value && typeof value === 'object' ? scrubSensitiveFields(value) : value;
  }
  return clean;
};

const extractToken = (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return null;
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return null;
  }

  return parts[1];
};

const isInvalidTokenType = (decoded) =>
  decoded.type === 'refresh' || (decoded.type !== undefined && decoded.type !== 'access');

const authenticateToken = async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const token = extractToken(req);

    if (!token) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.noToken'),
        code: 'NO_TOKEN'
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({
          error: tBackend(lang, 'auth.tokenExpired'),
          code: 'TOKEN_EXPIRED'
        });
      }

      return res.status(401).json({
        error: tBackend(lang, 'auth.invalidToken'),
        code: 'INVALID_TOKEN'
      });
    }

    if (isInvalidTokenType(decoded)) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.invalidTokenType'),
        code: 'INVALID_TOKEN_TYPE'
      });
    }

    const result = await db.query(
      'SELECT id, email, business_name, is_active, trial_ends_at FROM users WHERE id = $1',
      [decoded.userId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.userNotFound'),
        code: 'USER_NOT_FOUND'
      });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        error: tBackend(lang, 'auth.accountDisabled'),
        code: 'ACCOUNT_DISABLED'
      });
    }

    const trialExpired = Boolean(user.trial_ends_at && new Date(user.trial_ends_at) < new Date());

    req.user = {
      id: user.id,
      email: user.email,
      businessName: user.business_name,
      trialEndsAt: user.trial_ends_at,
      trialExpired
    };

    if (process.env.ENFORCE_TRIAL === 'true' && trialExpired) {
      return res.status(403).json({
        error: tBackend(lang, 'auth.trialExpired'),
        code: 'TRIAL_EXPIRED'
      });
    }

    next();
  } catch (error) {
    console.error('Error in authenticateToken:', error.message);
    return res.status(500).json({
      error: tBackend(lang, 'server.internalError')
    });
  }
};

const optionalAuth = async (req, res, next) => {
  try {
    const token = extractToken(req);

    if (!token) {
      req.user = null;
      return next();
    }

    const decoded = jwt.verify(token, JWT_SECRET);

    if (isInvalidTokenType(decoded)) {
      req.user = null;
      return next();
    }

    const result = await db.query(
      'SELECT id, email, business_name, is_active, trial_ends_at FROM users WHERE id = $1 AND is_active = true',
      [decoded.userId]
    );

    if (result.rows.length > 0) {
      const user = result.rows[0];
      const trialExpired = Boolean(user.trial_ends_at && new Date(user.trial_ends_at) < new Date());

      if (process.env.ENFORCE_TRIAL === 'true' && trialExpired) {
        req.user = null;
      } else {
        req.user = {
          id: user.id,
          email: user.email,
          businessName: user.business_name,
          trialEndsAt: user.trial_ends_at,
          trialExpired
        };
      }
    } else {
      req.user = null;
    }

    next();
  } catch (error) {
    req.user = null;
    next();
  }
};

const requireAuth = authenticateToken;

const generateAccessToken = (userId, email = undefined, expiresIn = JWT_ACCESS_EXPIRES_IN) => {
  const payload = { userId, type: 'access' };
  if (email) {
    payload.email = email;
  }
  return jwt.sign(payload, JWT_SECRET, { expiresIn });
};

const generateToken = (userId, emailOrExpiresIn = undefined) => {
  if (
    typeof emailOrExpiresIn === 'string' &&
    emailOrExpiresIn.includes('@')
  ) {
    return generateAccessToken(userId, emailOrExpiresIn, JWT_ACCESS_EXPIRES_IN);
  }
  if (emailOrExpiresIn !== undefined) {
    return generateAccessToken(userId, undefined, emailOrExpiresIn);
  }
  return generateAccessToken(userId);
};

const generateRefreshToken = (userId) => {
  return jwt.sign(
    { userId, type: 'refresh' },
    JWT_SECRET,
    { expiresIn: JWT_REFRESH_EXPIRES_IN }
  );
};

const verifyRefreshToken = (token) => {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.type !== 'refresh') {
      return null;
    }
    return decoded.userId;
  } catch (error) {
    return null;
  }
};

const generateRememberToken = () => crypto.randomBytes(64).toString('hex');

const logAudit = (action) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return next();
      }

      const originalJson = res.json.bind(res);

      res.json = function (data) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          db.query(
            `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
             VALUES ($1, $2, $3, $4)`,
            [
              req.user.id,
              action,
              req.ip || null,
              req.get('user-agent') || null
            ]
          ).catch((err) => console.error('Error logging audit:', err.message));
        }

        return originalJson(data);
      };

      next();
    } catch (error) {
      console.error('Error in logAudit:', error.message);
      next();
    }
  };
};

const MAX_LOGIN_ATTEMPTS_ENTRIES = 10000;
const loginAttempts = new Map();

registerClearHook(() => {
  loginAttempts.clear();
});

const normalizeEmail = (email) =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';

const pruneExpiredAttempts = (now) => {
  for (const [key, entry] of loginAttempts.entries()) {
    if (now > entry.resetAt) {
      loginAttempts.delete(key);
    }
  }

  while (loginAttempts.size >= MAX_LOGIN_ATTEMPTS_ENTRIES) {
    const oldestKey = loginAttempts.keys().next().value;
    if (oldestKey === undefined) break;
    loginAttempts.delete(oldestKey);
  }
};

const rateLimitLogin = (maxAttempts, windowMs) => {
  const limit = maxAttempts ?? (Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 5);
  const windowDuration = windowMs ?? (Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000);

  return (req, res, next) => {
    const now = Date.now();
    pruneExpiredAttempts(now);

    const ip = req.ip || 'unknown';
    const normalizedEmail = normalizeEmail(req.body?.email);
    const identifier = `${ip}:${normalizedEmail}`;

    if (!loginAttempts.has(identifier)) {
      loginAttempts.set(identifier, { count: 1, resetAt: now + windowDuration });
      return next();
    }

    const attempts = loginAttempts.get(identifier);

    if (now > attempts.resetAt) {
      loginAttempts.delete(identifier);
      loginAttempts.set(identifier, { count: 1, resetAt: now + windowDuration });
      return next();
    }

    if (attempts.count >= limit) {
      const lang = resolveRequestLang(req);
      const retryAfterSec = Math.max(1, Math.ceil((attempts.resetAt - now) / 1000));
      const waitTime = Math.ceil(retryAfterSec / 60);
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(attempts.resetAt / 1000)));
      return res.status(429).json({
        error: tBackend(lang, 'auth.loginRateLimit', { waitTime }),
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfter: attempts.resetAt
      });
    }

    attempts.count += 1;
    loginAttempts.delete(identifier);
    loginAttempts.set(identifier, attempts);

    next();
  };
};

const clearLoginAttempts = (ipOrEmail, email = undefined) => {
  if (email !== undefined) {
    const normalized = normalizeEmail(email);
    loginAttempts.delete(`${ipOrEmail || 'unknown'}:${normalized}`);
    return;
  }

  const normalized = normalizeEmail(ipOrEmail);
  loginAttempts.delete(normalized);
  for (const key of loginAttempts.keys()) {
    if (key.endsWith(`:${normalized}`)) {
      loginAttempts.delete(key);
    }
  }
};

const validateOwnership = (tableName, paramName = 'id') => {
  return async (req, res, next) => {
    const lang = resolveRequestLang(req);
    try {
      if (!ALLOWED_TABLES.has(tableName)) {
        return res.status(400).json({
          error: tBackend(lang, 'auth.invalidResourceTable'),
          code: 'INVALID_RESOURCE_TABLE'
        });
      }

      const rawId = req.params[paramName];
      const resourceId = Number(rawId);
      if (!Number.isInteger(resourceId) || resourceId <= 0 || resourceId > 2147483647) {
        return res.status(400).json({
          error: tBackend(lang, 'auth.invalidResourceId'),
          code: 'INVALID_ID'
        });
      }

      const userId = req.user.id;

      const result = await db.query(
        `SELECT user_id FROM ${tableName} WHERE id = $1`,
        [resourceId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: tBackend(lang, 'auth.resourceNotFound')
        });
      }

      if (result.rows[0].user_id !== userId) {
        return res.status(403).json({
          error: tBackend(lang, 'auth.forbidden'),
          code: 'FORBIDDEN'
        });
      }

      next();
    } catch (error) {
      console.error('Error in validateOwnership:', error.message);
      return res.status(500).json({
        error: tBackend(lang, 'server.internalError')
      });
    }
  };
};

module.exports = {
  authenticateToken,
  requireAuth,
  optionalAuth,
  generateAccessToken,
  generateToken,
  generateRefreshToken,
  verifyRefreshToken,
  generateRememberToken,
  logAudit,
  rateLimitLogin,
  clearLoginAttempts,
  validateOwnership,
  scrubSensitiveFields,
  ALLOWED_TABLES,
  JWT_EXPIRES_IN: JWT_ACCESS_EXPIRES_IN
};
