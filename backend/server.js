/**
 * ============================================
 * SERVIDOR PRINCIPAL - Sistema Pupusería
 * ============================================
 * FIX: CORS mejorado y mejor logging
 * MANTIENE: Todas las funcionalidades originales
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
require('dotenv').config();

const db = require('./config/database');
const { requireAuth } = require('./middleware/auth');

// Importar rutas
const authRoutes = require('./routes/auth');
const productsRoutes = require('./routes/products');
const ordersRoutes = require('./routes/orders');
const reportsRoutes = require('./routes/reports');
const openDaysRoutes = require('./routes/openDays');

const app = express();
const PORT = process.env.PORT || 5000;
const NODE_ENV = process.env.NODE_ENV || 'development';

console.log('🚀 Iniciando servidor...');
console.log('📍 Entorno:', NODE_ENV);
console.log('🔢 Puerto:', PORT);

// ============================================
// MIDDLEWARES
// ============================================

// Seguridad básica con helmet
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// ============================================
// CORS MEJORADO
// ============================================

const allowedOrigins = [
  process.env.FRONTEND_URL,
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:5174',
  'https://pupuseria.onrender.com',
  'https://adminia-frontend.vercel.app',
  'capacitor://localhost',
  'http://localhost',
  'https://localhost'
].filter(Boolean);

console.log('🌐 Orígenes CORS permitidos:', allowedOrigins);

app.use(cors({
  origin: function (origin, callback) {
    // Permitir peticiones sin origen (Postman, curl, apps móviles)
    if (!origin) {
      console.log('✅ Petición sin origen permitida (Postman/curl)');
      return callback(null, true);
    }

    // Verificar si el origen está en la lista
    if (allowedOrigins.includes(origin)) {
      console.log('✅ Origen CORS permitido:', origin);
      callback(null, true);
    } else {
      console.log('❌ Origen CORS bloqueado:', origin);
      console.log('   Orígenes válidos:', allowedOrigins);
      callback(new Error(`Origen no permitido por CORS: ${origin}`));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  exposedHeaders: ['Content-Range', 'X-Content-Range'],
  maxAge: 86400 // 24 horas
}));

// Pre-flight requests
app.options('*', cors());

// Parser de JSON
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Logger mejorado de requests
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  const origin = req.get('origin') || 'No origin';
  console.log(`[${timestamp}] ${req.method} ${req.path} - Origin: ${origin}`);
  next();
});

// ============================================
// RUTAS API
// ============================================

// Health check (pública)
app.get('/health', (req, res) => {
  res.json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    service: 'Pupuseria Sales API',
    version: '2.0.0',
    environment: NODE_ENV,
    uptime: process.uptime()
  });
});

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'API Sistema de Ventas - Pupusería',
    version: '2.0.0',
    features: ['Autenticación JWT', 'Multi-tenant', 'Audit Log'],
    endpoints: {
      health: '/health',
      auth: '/api/auth',
      products: '/api/products (protegido)',
      orders: '/api/orders (protegido)',
      reports: '/api/reports (protegido)',
      openDays: '/api/open-days (protegido)'
    },
    documentation: 'https://github.com/tu-repo/api-docs'
  });
});

// Rutas de autenticación (públicas)
app.use('/api/auth', authRoutes);

// Rutas protegidas (requieren autenticación)
app.use('/api/products', requireAuth, productsRoutes);
app.use('/api/orders', requireAuth, ordersRoutes);
app.use('/api/reports', requireAuth, reportsRoutes);
app.use('/api/open-days', requireAuth, openDaysRoutes);

// ============================================
// MANEJO DE ERRORES
// ============================================

// Ruta no encontrada
app.use((req, res) => {
  console.log('❌ Ruta no encontrada:', req.method, req.path);
  res.status(404).json({
    success: false,
    error: 'Ruta no encontrada',
    path: req.path,
    method: req.method,
    availableEndpoints: [
      '/health',
      '/api/auth/*',
      '/api/products/*',
      '/api/orders/*',
      '/api/reports/*',
      '/api/open-days/*'
    ]
  });
});

// Error handler global
app.use((err, req, res, next) => {
  console.error('❌ ERROR GLOBAL:', err);

  // Error de CORS
  if (err.message && err.message.includes('CORS')) {
    return res.status(403).json({
      success: false,
      error: 'Origen no permitido por CORS',
      message: NODE_ENV === 'development' ? err.message : 'Acceso denegado'
    });
  }

  // Error de base de datos - Foreign key violation
  if (err.code === '23503') {
    return res.status(400).json({
      success: false,
      error: 'No se puede eliminar: elemento usado en otros registros',
      code: err.code
    });
  }

  // Error de base de datos - Unique violation
  if (err.code === '23505') {
    return res.status(409).json({
      success: false,
      error: 'Registro duplicado',
      code: err.code
    });
  }

  // Error de validación
  if (err.name === 'ValidationError') {
    return res.status(400).json({
      success: false,
      error: 'Error de validación',
      details: err.message
    });
  }

  // Error de JWT
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      error: 'Token inválido',
      message: 'Por favor, inicia sesión nuevamente'
    });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      error: 'Token expirado',
      message: 'Por favor, inicia sesión nuevamente'
    });
  }

  // Error genérico
  const statusCode = err.status || err.statusCode || 500;
  const errorResponse = {
    success: false,
    error: err.message || 'Error interno del servidor',
    timestamp: new Date().toISOString()
  };

  // En desarrollo, incluir stack trace
  if (NODE_ENV === 'development') {
    errorResponse.stack = err.stack;
    errorResponse.details = err;
  }

  res.status(statusCode).json(errorResponse);
});

// ============================================
// INICIAR SERVIDOR
// ============================================

// Verificar conexión a base de datos antes de iniciar
db.query('SELECT NOW(), version()')
  .then((result) => {
    console.log('✅ Conexión a base de datos establecida');
    console.log('📊 PostgreSQL version:', result.rows[0].version.split(' ')[0], result.rows[0].version.split(' ')[1]);
    console.log('⏰ Database time:', result.rows[0].now);

    app.listen(PORT, () => {
      console.log('');
      console.log('===========================================');
      console.log('✅ SERVIDOR INICIADO EXITOSAMENTE');
      console.log('===========================================');
      console.log('🌐 API disponible en: http://localhost:' + PORT);
      console.log('📍 Ambiente:', NODE_ENV);
      console.log('🔐 JWT Secret:', process.env.JWT_SECRET ? '✅ Configurado' : '❌ NO CONFIGURADO');
      console.log('💾 Database:', process.env.DATABASE_URL ? '✅ Conectada' : '❌ NO CONFIGURADA');
      console.log('');
      console.log('📡 Endpoints disponibles:');
      console.log('   GET  /health                - Health check');
      console.log('   POST /api/auth/register     - Registro');
      console.log('   POST /api/auth/login        - Login');
      console.log('   GET  /api/products          - Listar productos');
      console.log('   POST /api/products          - Crear producto');
      console.log('   GET  /api/orders            - Listar órdenes');
      console.log('   POST /api/orders            - Crear orden');
      console.log('   GET  /api/reports/daily/:date - Reporte diario');
      console.log('===========================================');
      console.log('');

      if (!process.env.JWT_SECRET) {
        console.warn('⚠️  ADVERTENCIA: JWT_SECRET no está configurado');
        console.warn('   Configura JWT_SECRET en tu archivo .env');
      }

      if (!process.env.DATABASE_URL) {
        console.warn('⚠️  ADVERTENCIA: DATABASE_URL no está configurado');
        console.warn('   Configura DATABASE_URL en tu archivo .env');
      }
    });
  })
  .catch(err => {
    console.error('');
    console.error('===========================================');
    console.error('❌ ERROR: No se pudo conectar a la base de datos');
    console.error('===========================================');
    console.error('Detalles del error:', err.message);
    console.error('');
    console.error('Verifica:');
    console.error('1. PostgreSQL está corriendo');
    console.error('2. DATABASE_URL está configurada correctamente en .env');
    console.error('3. Las credenciales de base de datos son correctas');
    console.error('4. La base de datos existe y es accesible');
    console.error('===========================================');
    console.error('');
    process.exit(1);
  });

// ============================================
// MANEJO DE SEÑALES DE TERMINACIÓN
// ============================================

// Graceful shutdown
const gracefulShutdown = (signal) => {
  console.log('');
  console.log(`⚠️  ${signal} recibido, cerrando servidor...`);

  // Cerrar pool de base de datos
  db.end(() => {
    console.log('✅ Pool de base de datos cerrado');
    console.log('👋 Servidor cerrado exitosamente');
    process.exit(0);
  });

  // Forzar cierre después de 10 segundos
  setTimeout(() => {
    console.error('❌ Cierre forzado después de timeout');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Manejar excepciones no capturadas
process.on('uncaughtException', (err) => {
  console.error('');
  console.error('===========================================');
  console.error('❌ EXCEPCIÓN NO CAPTURADA');
  console.error('===========================================');
  console.error('Error:', err);
  console.error('Stack:', err.stack);
  console.error('===========================================');
  console.error('');

  // En producción, cerrar el servidor
  if (NODE_ENV === 'production') {
    gracefulShutdown('UNCAUGHT_EXCEPTION');
  }
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('');
  console.error('===========================================');
  console.error('❌ PROMESA RECHAZADA NO MANEJADA');
  console.error('===========================================');
  console.error('Razón:', reason);
  console.error('Promesa:', promise);
  console.error('===========================================');
  console.error('');

  // En producción, cerrar el servidor
  if (NODE_ENV === 'production') {
    gracefulShutdown('UNHANDLED_REJECTION');
  }
});

module.exports = app;
