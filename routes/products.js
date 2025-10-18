/**
 * ============================================
 * RUTAS DE PRODUCTOS - ACTUALIZADO
 * ============================================
 * Archivo: routes/products.js
 * Propósito: CRUD de productos con multi-tenancy
 * 
 * CAMBIOS PARA AUTENTICACIÓN:
 * - Todas las queries ahora filtran por user_id
 * - req.user.id disponible gracias al middleware requireAuth
 * - Cada usuario solo ve sus propios productos
 * 
 * IMPORTANTE: Aplicar el mismo patrón a:
 * - routes/orders.js
 * - routes/reports.js
 * - routes/openDays.js
 */

const express = require('express');
const db = require('../config/database');
const { logAudit } = require('../middleware/auth');

const router = express.Router();

/**
 * GET /api/products
 * Obtener todos los productos del usuario autenticado
 */
router.get('/', async (req, res) => {
  try {
    const userId = req.user.id; // Disponible gracias a requireAuth middleware

    const result = await db.query(
      `SELECT id, name, masa, price, is_small, created_at
       FROM products
       WHERE user_id = $1
       ORDER BY name, masa`,
      [userId]
    );

    res.json({
      products: result.rows
    });
  } catch (error) {
    console.error('Error obteniendo productos:', error);
    res.status(500).json({
      error: 'Error al obtener productos'
    });
  }
});

/**
 * GET /api/products/:id
 * Obtener un producto específico
 */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const result = await db.query(
      `SELECT id, name, masa, price, is_small, created_at
       FROM products
       WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: 'Producto no encontrado'
      });
    }

    res.json({
      product: result.rows[0]
    });
  } catch (error) {
    console.error('Error obteniendo producto:', error);
    res.status(500).json({
      error: 'Error al obtener producto'
    });
  }
});

/**
 * POST /api/products
 * Crear un nuevo producto
 */
router.post('/', logAudit('CREATE_PRODUCT'), async (req, res) => {
  try {
    const { name, masa, price, is_small } = req.body;
    const userId = req.user.id;

    // Validaciones
    if (!name || !price) {
      return res.status(400).json({
        error: 'Nombre y precio son requeridos'
      });
    }

    if (masa && !['maíz', 'arroz'].includes(masa)) {
      return res.status(400).json({
        error: 'Masa debe ser "maíz" o "arroz"'
      });
    }

    if (price < 0) {
      return res.status(400).json({
        error: 'El precio no puede ser negativo'
      });
    }

    const result = await db.query(
      `INSERT INTO products (user_id, name, masa, price, is_small)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, masa, price, is_small, created_at`,
      [userId, name, masa, price, is_small || false]
    );

    res.status(201).json({
      message: 'Producto creado exitosamente',
      product: result.rows[0]
    });
  } catch (error) {
    console.error('Error creando producto:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        error: 'Ya existe un producto con ese nombre y masa'
      });
    }

    res.status(500).json({
      error: 'Error al crear producto'
    });
  }
});

/**
 * PUT /api/products/:id
 * Actualizar un producto existente
 */
router.put('/:id', logAudit('UPDATE_PRODUCT'), async (req, res) => {
  try {
    const { id } = req.params;
    const { name, masa, price, is_small } = req.body;
    const userId = req.user.id;

    // Verificar que el producto pertenece al usuario
    const existingProduct = await db.query(
      'SELECT id FROM products WHERE id = $1 AND user_id = $2',
      [id, userId]
    );

    if (existingProduct.rows.length === 0) {
      return res.status(404).json({
        error: 'Producto no encontrado'
      });
    }

    // Validaciones
    if (masa && !['maíz', 'arroz'].includes(masa)) {
      return res.status(400).json({
        error: 'Masa debe ser "maíz" o "arroz"'
      });
    }

    if (price !== undefined && price < 0) {
      return res.status(400).json({
        error: 'El precio no puede ser negativo'
      });
    }

    // Construir query dinámicamente
    const updates = [];
    const values = [];
    let paramCounter = 1;

    if (name !== undefined) {
      updates.push(`name = $${paramCounter++}`);
      values.push(name);
    }

    if (masa !== undefined) {
      updates.push(`masa = $${paramCounter++}`);
      values.push(masa);
    }

    if (price !== undefined) {
      updates.push(`price = $${paramCounter++}`);
      values.push(price);
    }

    if (is_small !== undefined) {
      updates.push(`is_small = $${paramCounter++}`);
      values.push(is_small);
    }

    if (updates.length === 0) {
      return res.status(400).json({
        error: 'No se proporcionaron campos para actualizar'
      });
    }

    // Agregar id y user_id al final
    values.push(id, userId);

    const result = await db.query(
      `UPDATE products
       SET ${updates.join(', ')}
       WHERE id = $${paramCounter++} AND user_id = $${paramCounter++}
       RETURNING id, name, masa, price, is_small, created_at`,
      values
    );

    res.json({
      message: 'Producto actualizado exitosamente',
      product: result.rows[0]
    });
  } catch (error) {
    console.error('Error actualizando producto:', error);
    res.status(500).json({
      error: 'Error al actualizar producto'
    });
  }
});

/**
 * DELETE /api/products/:id
 * Eliminar un producto
 */
router.delete('/:id', logAudit('DELETE_PRODUCT'), async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Verificar que el producto pertenece al usuario
    const result = await db.query(
      'DELETE FROM products WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: 'Producto no encontrado'
      });
    }

    res.json({
      message: 'Producto eliminado exitosamente'
    });
  } catch (error) {
    console.error('Error eliminando producto:', error);

    if (error.code === '23503') {
      return res.status(400).json({
        error: 'No se puede eliminar el producto porque está siendo usado en órdenes'
      });
    }

    res.status(500).json({
      error: 'Error al eliminar producto'
    });
  }
});

/**
 * GET /api/products/stats/summary
 * Obtener estadísticas de productos del usuario
 */
router.get('/stats/summary', async (req, res) => {
  try {
    const userId = req.user.id;

    const result = await db.query(
      `SELECT
         COUNT(*) as total_products,
         COUNT(CASE WHEN masa = 'maíz' THEN 1 END) as maiz_products,
         COUNT(CASE WHEN masa = 'arroz' THEN 1 END) as arroz_products,
         ROUND(AVG(price), 2) as avg_price,
         MAX(price) as max_price,
         MIN(price) as min_price
       FROM products
       WHERE user_id = $1`,
      [userId]
    );

    res.json({
      stats: result.rows[0]
    });
  } catch (error) {
    console.error('Error obteniendo estadísticas:', error);
    res.status(500).json({
      error: 'Error al obtener estadísticas'
    });
  }
});

module.exports = router;

/**
 * ============================================
 * PATRÓN PARA APLICAR EN OTRAS RUTAS
 * ============================================
 * 
 * 1. Obtener userId de req.user.id
 * 2. Agregar WHERE user_id = $n en todos los SELECT
 * 3. Agregar user_id en todos los INSERT
 * 4. Verificar ownership en UPDATE y DELETE
 * 5. Usar logAudit middleware en operaciones críticas
 * 
 * EJEMPLO DE QUERY PATTERN:
 * 
 * SELECT * FROM table WHERE user_id = $1
 * 
 * INSERT INTO table (user_id, column1, column2)
 * VALUES ($1, $2, $3)
 * 
 * UPDATE table SET column = $1
 * WHERE id = $2 AND user_id = $3
 * 
 * DELETE FROM table
 * WHERE id = $1 AND user_id = $2
 * 
 * ============================================
 */
