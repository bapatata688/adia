/**
 * ============================================
 * SERVIDOR PRINCIPAL - Sistema Pupusería
 * ============================================
 * Servidor Express que maneja todas las operaciones del sistema de ventas
 * - Gestión de productos (pupusas y adicionales)
 * - Registro y edición de pedidos diarios
 * - Cálculo automático de totales y promociones
 * - Reportes y exportación a CSV
 * - Control de días abiertos/cerrados
 * - NUEVO: Sistema de autenticación JWT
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

// ============================================
// MIDDLEWARES
// ============================================

// Seguridad básica con helmet
app.use(helmet());

// CORS - permitir peticiones desde el frontend
const allowedOrigins = [
  process.env.FRONTEND_URL, // asegúrate que en Render esté sin barra al final
  "http://localhost:3000",
  "http://localhost:5173",
  "https://pupuseria.onrender.com",
  "https://adminia-frontend.vercel.app",
];

app.use(
  cors({
    origin: function (origin, callback) {
      // Si no hay origen (ej. Postman o curl), permitir
      if (!origin) return callback(null, true);

      // Verificar coincidencia exacta
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        console.log("❌ CORS bloqueado para origen:", origin);
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.options("*", cors());
// Parser de JSON
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Logger simple de requests
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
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
    version: '2.0.0'
  });
});

// Rutas de autenticación (públicas)
app.use('/api/auth', authRoutes);

// Rutas protegidas (requieren autenticación)
app.use('/api/products', requireAuth, productsRoutes);
app.use('/api/orders', requireAuth, ordersRoutes);
app.use('/api/reports', requireAuth, reportsRoutes);
app.use('/api/open-days', requireAuth, openDaysRoutes);

// Ruta raíz
app.get('/', (req, res) => {
  res.json({
    message: 'API Sistema de Ventas - Pupusería',
    version: '2.0.0',
    features: ['Autenticación JWT', 'Multi-tenant', 'Audit Log'],
    endpoints: {
      auth: '/api/auth',
      products: '/api/products (protegido)',
      orders: '/api/orders (protegido)',
      reports: '/api/reports (protegido)',
      openDays: '/api/open-days (protegido)',
      health: '/health'
    }
  });
});

// ============================================
// MANEJO DE ERRORES
// ============================================

// Ruta no encontrada
app.use((req, res) => {
  res.status(404).json({
    error: 'Ruta no encontrada',
    path: req.path
  });
});

// Error handler global
app.use((err, req, res, next) => {
  console.error('ERROR:', err);

  // Error de base de datos
  if (err.code === '23503') {
    return res.status(400).json({
      error: 'No se puede eliminar: elemento usado en otros registros'
    });
  }

  if (err.code === '23505') {
    return res.status(400).json({
      error: 'Registro duplicado'
    });
  }

  // Error genérico
  res.status(err.status || 500).json({
    error: err.message || 'Error interno del servidor',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
});

// ============================================
// INICIAR SERVIDOR
// ============================================

// Verificar conexión a base de datos antes de iniciar
db.query('SELECT NOW()')
  .then(() => {
    console.log('Conexión a base de datos establecida');

    app.listen(PORT, () => {
      console.log('Servidor corriendo en puerto:', PORT);
      console.log('Ambiente:', process.env.NODE_ENV || 'development');
      console.log('API disponible en: http://localhost:' + PORT);
      console.log('');
      console.log('IMPORTANTE: Asegúrate de configurar las siguientes variables de entorno:');
      console.log('- JWT_SECRET: Secreto para firmar tokens JWT');
      console.log('- DATABASE_URL: URL de conexión a PostgreSQL');
    });
  })
  .catch(err => {
    console.error('Error conectando a base de datos:', err);
    process.exit(1);
  });

// Manejo graceful de shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM recibido, cerrando servidor...');
  db.end(() => {
    console.log('Pool de base de datos cerrado');
    process.exit(0);
  });
});

module.exports = app;
