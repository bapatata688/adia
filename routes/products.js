/**
 * ============================================
 * RUTAS DE PRODUCTOS - CORREGIDO
 * ============================================
 * FIX: Estructura de respuesta consistente con el frontend
 */

const express = require('express');
const db = require('../config/database');
const { logAudit } = require('../middleware/auth');

const router = express.Router();

/**
 * GET /api/products
 * Obtener todos los productos del usuario autenticado
 * FIX: Cambiado de { products: [...] } a { data: { data: [...] } }
 */
router.get('/', async (req, res) => {
  try {
    const userId = req.user.id;

    const result = await db.query(
      `SELECT id, name, masa, price, is_small, created_at
       FROM products
       WHERE user_id = $1
       ORDER BY name, masa`,
      [userId]
    );

    console.log(`✅ Productos obtenidos: ${result.rows.length} items para user_id=${userId}`);

    // FIX: Estructura correcta para el frontend
    res.json({
      success: true,
      data: {
        data: result.rows
      }
    });
  } catch (error) {
    console.error('❌ Error obteniendo productos:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener productos',
      message: error.message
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
        success: false,
        error: 'Producto no encontrado'
      });
    }

    res.json({
      success: true,
      data: {
        product: result.rows[0]
      }
    });
  } catch (error) {
    console.error('❌ Error obteniendo producto:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener producto'
    });
  }
});

/**
 * POST /api/products
 * Crear un nuevo producto
 * FIX: Validaciones mejoradas y respuesta consistente
 */
router.post('/', logAudit('CREATE_PRODUCT'), async (req, res) => {
  try {
    const { name, masa, price, is_small } = req.body;
    const userId = req.user.id;

    console.log('📝 Creando producto:', { name, masa, price, is_small, userId });

    // Validaciones
    if (!name || name.trim() === '') {
      return res.status(400).json({
        success: false,
        error: 'El nombre del producto es requerido'
      });
    }

    if (!price || isNaN(price)) {
      return res.status(400).json({
        success: false,
        error: 'El precio es requerido y debe ser un número'
      });
    }

    if (parseFloat(price) < 0) {
      return res.status(400).json({
        success: false,
        error: 'El precio no puede ser negativo'
      });
    }

    // Validar masa si se proporciona
    if (masa && masa.trim() !== '' && !['maíz', 'arroz'].includes(masa)) {
      return res.status(400).json({
        success: false,
        error: 'Masa debe ser "maíz", "arroz" o vacío'
      });
    }

    // Insertar producto
    const result = await db.query(
      `INSERT INTO products (user_id, name, masa, price, is_small)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, masa, price, is_small, created_at`,
      [
        userId,
        name.trim(),
        masa && masa.trim() !== '' ? masa : null,
        parseFloat(price),
        is_small || false
      ]
    );

    console.log('✅ Producto creado exitosamente:', result.rows[0]);

    res.status(201).json({
      success: true,
      message: 'Producto creado exitosamente',
      data: {
        product: result.rows[0]
      }
    });
  } catch (error) {
    console.error('❌ Error creando producto:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        error: 'Ya existe un producto similar'
      });
    }

    res.status(500).json({
      success: false,
      error: 'Error al crear producto',
      message: error.message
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

    console.log('📝 Actualizando producto:', { id, name, masa, price, is_small });

    // Verificar que el producto pertenece al usuario
    const existingProduct = await db.query(
      'SELECT id FROM products WHERE id = $1 AND user_id = $2',
      [id, userId]
    );

    if (existingProduct.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Producto no encontrado'
      });
    }

    // Validaciones
    if (masa && !['maíz', 'arroz'].includes(masa) && masa.trim() !== '') {
      return res.status(400).json({
        success: false,
        error: 'Masa debe ser "maíz", "arroz" o vacío'
      });
    }

    if (price !== undefined && parseFloat(price) < 0) {
      return res.status(400).json({
        success: false,
        error: 'El precio no puede ser negativo'
      });
    }

    // Construir query dinámicamente
    const updates = [];
    const values = [];
    let paramCounter = 1;

    if (name !== undefined) {
      updates.push(`name = $${paramCounter++}`);
      values.push(name.trim());
    }

    if (masa !== undefined) {
      updates.push(`masa = $${paramCounter++}`);
      values.push(masa && masa.trim() !== '' ? masa : null);
    }

    if (price !== undefined) {
      updates.push(`price = $${paramCounter++}`);
      values.push(parseFloat(price));
    }

    if (is_small !== undefined) {
      updates.push(`is_small = $${paramCounter++}`);
      values.push(is_small);
    }

    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No se proporcionaron campos para actualizar'
      });
    }

    values.push(id, userId);

    const result = await db.query(
      `UPDATE products
       SET ${updates.join(', ')}
       WHERE id = $${paramCounter++} AND user_id = $${paramCounter++}
       RETURNING id, name, masa, price, is_small, created_at`,
      values
    );

    console.log('✅ Producto actualizado exitosamente:', result.rows[0]);

    res.json({
      success: true,
      message: 'Producto actualizado exitosamente',
      data: {
        product: result.rows[0]
      }
    });
  } catch (error) {
    console.error('❌ Error actualizando producto:', error);
    res.status(500).json({
      success: false,
      error: 'Error al actualizar producto',
      message: error.message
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

    console.log('🗑️ Eliminando producto:', { id, userId });

    const result = await db.query(
      'DELETE FROM products WHERE id = $1 AND user_id = $2 RETURNING id, name',
      [id, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Producto no encontrado'
      });
    }

    console.log('✅ Producto eliminado:', result.rows[0]);

    res.json({
      success: true,
      message: 'Producto eliminado exitosamente',
      data: {
        deletedProduct: result.rows[0]
      }
    });
  } catch (error) {
    console.error('❌ Error eliminando producto:', error);

    if (error.code === '23503') {
      return res.status(400).json({
        success: false,
        error: 'No se puede eliminar: el producto está siendo usado en pedidos'
      });
    }

    res.status(500).json({
      success: false,
      error: 'Error al eliminar producto',
      message: error.message
    });
  }
});

/**
 * GET /api/products/stats/summary
 * Obtener estadísticas de productos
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
      success: true,
      data: {
        stats: result.rows[0]
      }
    });
  } catch (error) {
    console.error('❌ Error obteniendo estadísticas:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener estadísticas'
    });
  }
});

module.exports = router;
