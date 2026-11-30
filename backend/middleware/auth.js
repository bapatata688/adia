/**
 * ============================================
 * MIDDLEWARE DE AUTENTICACIÓN
 * ============================================
 * Archivo: middleware/auth.js
 * Propósito: Proteger rutas y validar tokens JWT
 * 
 * Funciones:
 * - authenticateToken: Valida JWT en header Authorization
 * - optionalAuth: Autenticación opcional (no bloquea si no hay token)
 * - requireAuth: Requiere autenticación obligatoria
 * - extractUser: Extrae información del usuario del token
 * 
 * Uso:
 * const { requireAuth } = require('./middleware/auth');
 * app.use('/api/orders', requireAuth, ordersRoutes);
 */

const jwt = require('jsonwebtoken');
const db = require('../config/database');

const JWT_SECRET = process.env.JWT_SECRET || 'tu_secreto_super_seguro_cambialo_en_produccion';
const JWT_EXPIRES_IN = '24h';
const JWT_REFRESH_EXPIRES_IN = '7d';

/**
 * Extrae el token del header Authorization
 * Soporta formato: "Bearer <token>"
 */
const extractToken = (req) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return null;
  }

  // Formato: "Bearer TOKEN"
  const parts = authHeader.split(' ');

  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return null;
  }

  return parts[1];
};

/**
 * Middleware principal de autenticación
 * Valida JWT y adjunta información del usuario a req.user
 */
const authenticateToken = async (req, res, next) => {
  try {
    const token = extractToken(req);

    if (!token) {
      return res.status(401).json({
        error: 'Token de autenticación requerido',
        code: 'NO_TOKEN'
      });
    }

    // Verificar el token
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({
          error: 'Token expirado',
          code: 'TOKEN_EXPIRED'
        });
      }

      return res.status(401).json({
        error: 'Token inválido',
        code: 'INVALID_TOKEN'
      });
    }

    // Verificar que el usuario existe y está activo
    const result = await db.query(
      'SELECT id, email, business_name, is_active FROM users WHERE id = $1',
      [decoded.userId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        error: 'Usuario no encontrado',
        code: 'USER_NOT_FOUND'
      });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        error: 'Cuenta desactivada',
        code: 'ACCOUNT_DISABLED'
      });
    }

    // Adjuntar información del usuario a la request
    req.user = {
      id: user.id,
      email: user.email,
      businessName: user.business_name
    };

    next();
  } catch (error) {
    console.error('Error en authenticateToken:', error);
    return res.status(500).json({
      error: 'Error interno del servidor'
    });
  }
};

/**
 * Middleware de autenticación opcional
 * No bloquea la request si no hay token, pero lo valida si existe
 */
const optionalAuth = async (req, res, next) => {
  try {
    const token = extractToken(req);

    if (!token) {
      req.user = null;
      return next();
    }

    // Si hay token, validarlo
    const decoded = jwt.verify(token, JWT_SECRET);

    const result = await db.query(
      'SELECT id, email, business_name, is_active FROM users WHERE id = $1 AND is_active = true',
      [decoded.userId]
    );

    if (result.rows.length > 0) {
      const user = result.rows[0];
      req.user = {
        id: user.id,
        email: user.email,
        businessName: user.business_name
      };
    } else {
      req.user = null;
    }

    next();
  } catch (error) {
    // Si el token es inválido, continuar sin usuario
    req.user = null;
    next();
  }
};

/**
 * Alias para mejor legibilidad en rutas
 */
const requireAuth = authenticateToken;

/**
 * Genera un nuevo token JWT
 */
const generateToken = (userId, expiresIn = JWT_EXPIRES_IN) => {
  return jwt.sign(
    { userId },
    JWT_SECRET,
    { expiresIn }
  );
};

/**
 * Genera un refresh token
 */
const generateRefreshToken = (userId) => {
  return jwt.sign(
    { userId, type: 'refresh' },
    JWT_SECRET,
    { expiresIn: JWT_REFRESH_EXPIRES_IN }
  );
};

/**
 * Verifica un refresh token
 */
const verifyRefreshToken = (token) => {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    if (decoded.type !== 'refresh') {
      throw new Error('Token inválido');
    }

    return decoded.userId;
  } catch (error) {
    return null;
  }
};

/**
 * Genera remember token para sesiones persistentes
 */
const generateRememberToken = () => {
  const crypto = require('crypto');
  return crypto.randomBytes(64).toString('hex');
};

/**
 * Middleware para logging de auditoría
 * Registra acciones del usuario en audit_logs
 */
const logAudit = (action) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return next();
      }

      // Capturar datos de la request original
      const originalJson = res.json.bind(res);

      res.json = function (data) {
        // Registrar en audit_logs después de respuesta exitosa
        if (res.statusCode >= 200 && res.statusCode < 300) {
          db.query(
            `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
             VALUES ($1, $2, $3, $4)`,
            [
              req.user.id,
              action,
              req.ip || req.connection.remoteAddress,
              req.get('user-agent')
            ]
          ).catch(err => console.error('Error logging audit:', err));
        }

        return originalJson(data);
      };

      next();
    } catch (error) {
      console.error('Error en logAudit:', error);
      next();
    }
  };
};

/**
 * Rate limiting simple para prevenir brute force
 * Almacena intentos en memoria (usar Redis en producción)
 */
const loginAttempts = new Map();

const rateLimitLogin = (maxAttempts = 5, windowMs = 15 * 60 * 1000) => {
  return (req, res, next) => {
    const identifier = req.body.email || req.ip;
    const now = Date.now();

    if (!loginAttempts.has(identifier)) {
      loginAttempts.set(identifier, { count: 1, resetAt: now + windowMs });
      return next();
    }

    const attempts = loginAttempts.get(identifier);

    // Resetear si pasó la ventana de tiempo
    if (now > attempts.resetAt) {
      loginAttempts.set(identifier, { count: 1, resetAt: now + windowMs });
      return next();
    }

    // Verificar límite
    if (attempts.count >= maxAttempts) {
      const waitTime = Math.ceil((attempts.resetAt - now) / 1000 / 60);
      return res.status(429).json({
        error: `Demasiados intentos de inicio de sesión. Intenta de nuevo en ${waitTime} minutos.`,
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfter: attempts.resetAt
      });
    }

    // Incrementar contador
    attempts.count++;
    loginAttempts.set(identifier, attempts);

    next();
  };
};

/**
 * Limpiar intentos de login después de éxito
 */
const clearLoginAttempts = (identifier) => {
  loginAttempts.delete(identifier);
};

/**
 * Middleware para validar ownership de recursos
 * Verifica que el user_id del recurso coincida con req.user.id
 */
const validateOwnership = (tableName, paramName = 'id') => {
  return async (req, res, next) => {
    try {
      const resourceId = req.params[paramName];
      const userId = req.user.id;

      const result = await db.query(
        `SELECT user_id FROM ${tableName} WHERE id = $1`,
        [resourceId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: 'Recurso no encontrado'
        });
      }

      if (result.rows[0].user_id !== userId) {
        return res.status(403).json({
          error: 'No tienes permiso para acceder a este recurso',
          code: 'FORBIDDEN'
        });
      }

      next();
    } catch (error) {
      console.error('Error en validateOwnership:', error);
      return res.status(500).json({
        error: 'Error interno del servidor'
      });
    }
  };
};

module.exports = {
  authenticateToken,
  requireAuth,
  optionalAuth,
  generateToken,
  generateRefreshToken,
  verifyRefreshToken,
  generateRememberToken,
  logAudit,
  rateLimitLogin,
  clearLoginAttempts,
  validateOwnership,
  JWT_SECRET,
  JWT_EXPIRES_IN
};
