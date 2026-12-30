/**
 * ============================================
 * ADIA v2.5.1 API SERVER & COPILOT GATEWAY
 * ============================================
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
require('dotenv').config();

const db = require('./config/database');
const { resolveRequestLang, tBackend } = require('./utils/i18n');
const { requireAuth } = require('./middleware/auth');
const { globalApiLimiter, tenantApiLimiter } = require('./middleware/rateLimit');

const authRoutes = require('./routes/auth');
const productsRoutes = require('./routes/products');
const ordersRoutes = require('./routes/orders');
const reportsRoutes = require('./routes/reports');
const openDaysRoutes = require('./routes/openDays');
const copilotRoutes = require('./routes/copilot');

const app = express();
const PORT = process.env.PORT || 5000;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  })
);

const envOrigins = (process.env.FRONTEND_URL || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const allowedOrigins = [
  ...envOrigins,
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:5174',
  'https://adminia-frontend.vercel.app',
  'https://adia-iota.vercel.app',
  'capacitor://localhost',
  'http://localhost',
  'https://localhost'
];

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    const corsErr = new Error(`Origen no permitido por CORS: ${origin}`);
    corsErr.code = 'CORS_NOT_ALLOWED';
    return callback(corsErr);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept-Language'],
  exposedHeaders: ['Content-Range', 'X-Content-Range'],
  maxAge: 86400
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

if (NODE_ENV !== 'test') {
  app.use((req, res, next) => {
    const timestamp = new Date().toISOString();
    const origin = req.get('origin') || 'No origin';
    console.log(`[${timestamp}] ${req.method} ${req.path} - Origin: ${origin}`);
    next();
  });
}

// Health check with live DB probe
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    return res.status(200).json({
      status: 'OK',
      database: 'connected',
      timestamp: new Date().toISOString(),
      service: 'ADIA Sales API',
      version: '2.5.1',
      environment: NODE_ENV,
      uptime: process.uptime()
    });
  } catch (error) {
    return res.status(503).json({
      status: 'ERROR',
      database: 'disconnected',
      timestamp: new Date().toISOString(),
      service: 'ADIA Sales API',
      version: '2.5.1',
      environment: NODE_ENV
    });
  }
});

// Root metadata endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'ADIA v2.5.1 REST API',
    version: '2.5.1',
    features: ['JWT Authentication', 'Multi-tenant Isolation', 'Audit Log', 'CSV Reports', 'Agentic Copilot Gateway'],
    endpoints: {
      health: '/health',
      auth: '/api/auth',
      products: '/api/products',
      orders: '/api/orders',
      reports: '/api/reports',
      openDays: '/api/open-days',
      copilot: '/api/copilot'
    }
  });
});

// Global IP rate limiter for all /api/* routes (mounted after CORS so 429 retains CORS headers)
app.use('/api', globalApiLimiter);

// Public auth routes
app.use('/api/auth', authRoutes);

// Protected multi-tenant routes
app.use('/api/products', requireAuth, tenantApiLimiter, productsRoutes);
app.use('/api/orders', requireAuth, tenantApiLimiter, ordersRoutes);
app.use('/api/reports', requireAuth, tenantApiLimiter, reportsRoutes);
app.use('/api/open-days', requireAuth, tenantApiLimiter, openDaysRoutes);
app.use('/api/copilot', requireAuth, copilotRoutes);

// 404 handler
app.use((req, res) => {
  const lang = resolveRequestLang(req);
  res.status(404).json({
    success: false,
    error: tBackend(lang, 'server.routeNotFound'),
    path: req.path,
    method: req.method
  });
});

// Global error handler
app.use((err, req, res, next) => {
  const lang = resolveRequestLang(req);
  const runtimeEnv = process.env.NODE_ENV || NODE_ENV;

  if (runtimeEnv !== 'test') {
    console.error('Global error:', err.message);
  }

  if (err.code === 'CORS_NOT_ALLOWED' || (err.message && err.message.includes('CORS'))) {
    return res.status(403).json({
      success: false,
      error: tBackend(lang, 'server.corsNotAllowed'),
      message: runtimeEnv === 'development' ? err.message : tBackend(lang, 'server.accessDenied')
    });
  }

  if (err.code === '23503') {
    return res.status(400).json({
      success: false,
      error: tBackend(lang, 'server.foreignKeyConstraint'),
      code: err.code
    });
  }

  if (err.code === '23505') {
    return res.status(409).json({
      success: false,
      error: tBackend(lang, 'server.duplicateRecord'),
      code: err.code
    });
  }

  if (err.name === 'ValidationError') {
    return res.status(400).json({
      success: false,
      error: tBackend(lang, 'server.validationError'),
      details: err.message
    });
  }

  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      error: tBackend(lang, 'auth.invalidToken')
    });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      error: tBackend(lang, 'auth.tokenExpired')
    });
  }

  const statusCode = err.status || err.statusCode || 500;
  const fallbackError = tBackend(lang, 'server.internalError');
  const errorResponse = {
    success: false,
    error: statusCode >= 500 && runtimeEnv === 'production'
      ? fallbackError
      : (err.message || fallbackError),
    timestamp: new Date().toISOString()
  };

  if (runtimeEnv === 'development') {
    errorResponse.stack = err.stack;
  }

  res.status(statusCode).json(errorResponse);
});

let serverInstance = null;

const gracefulShutdown = async (signal) => {
  console.log(`${signal} received, shutting down gracefully...`);
  const forceTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  try {
    if (serverInstance) {
      await new Promise((resolve) => serverInstance.close(resolve));
    }
    await db.end();
    clearTimeout(forceTimer);
    console.log('Database pool closed cleanly.');
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', err.message);
    process.exit(1);
  }
};

const startServer = async () => {
  try {
    const result = await db.query('SELECT NOW()');
    console.log('Database connection established at:', result.rows[0].now);

    serverInstance = app.listen(PORT, () => {
      console.log(`ADIA v2.5.1 API listening on http://localhost:${PORT} (${NODE_ENV})`);
    });

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    return serverInstance;
  } catch (err) {
    console.error('Failed to connect to database on startup:', err.message);
    process.exit(1);
  }
};

if (require.main === module) {
  startServer();
}

module.exports = app;
module.exports.startServer = startServer;
