/**
 * ============================================
 * PRODUCTS ROUTES (Multi-tenant)
 * ============================================
 */

const express = require('express');
const db = require('../config/database');
const { logAudit } = require('../middleware/auth');

const router = express.Router();

const parsePositiveIntId = (rawId) => {
  const parsed = Number(rawId);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
};

const isValidPrice = (price) => {
  if (price === undefined || price === null || price === '' || typeof price === 'boolean') {
    return false;
  }
  const num = Number(price);
  return !Number.isNaN(num) && num >= 0;
};

/**
 * GET /api/products/stats/summary
 */
router.get('/stats/summary', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT
         COUNT(*) AS total_products,
         COUNT(CASE WHEN masa = 'maíz' THEN 1 END) AS maiz_products,
         COUNT(CASE WHEN masa = 'arroz' THEN 1 END) AS arroz_products,
         ROUND(AVG(price), 2) AS avg_price,
         MAX(price) AS max_price,
         MIN(price) AS min_price
       FROM products
       WHERE user_id = $1`,
      [req.user.id]
    );

    res.json({
      success: true,
      data: {
        stats: result.rows[0]
      }
    });
  } catch (error) {
    console.error('Error getting product stats:', error.message);
    res.status(500).json({
      success: false,
      error: 'Error al obtener estadísticas'
    });
  }
});

/**
 * GET /api/products
 */
router.get('/', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, name, masa, price, is_small, created_at
       FROM products
       WHERE user_id = $1
       ORDER BY name, masa`,
      [req.user.id]
    );

    res.json({
      success: true,
      data: {
        data: result.rows
      }
    });
  } catch (error) {
    console.error('Error getting products:', error.message);
    res.status(500).json({
      success: false,
      error: 'Error al obtener productos'
    });
  }
});

/**
 * GET /api/products/:id
 */
router.get('/:id', async (req, res) => {
  try {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      return res.status(400).json({
        success: false,
        error: 'ID de producto inválido'
      });
    }

    const result = await db.query(
      `SELECT id, name, masa, price, is_small, created_at
       FROM products
       WHERE id = $1 AND user_id = $2`,
      [productId, req.user.id]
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
    console.error('Error getting product:', error.message);
    res.status(500).json({
      success: false,
      error: 'Error al obtener producto'
    });
  }
});

/**
 * POST /api/products
 */
router.post('/', logAudit('CREATE_PRODUCT'), async (req, res) => {
  try {
    const { name, masa, price, is_small } = req.body;
    const userId = req.user.id;

    if (!name || typeof name !== 'string' || name.trim() === '') {
      return res.status(400).json({
        success: false,
        error: 'El nombre del producto es requerido'
      });
    }

    if (!isValidPrice(price)) {
      return res.status(400).json({
        success: false,
        error: 'El precio es requerido y debe ser un número mayor o igual a 0'
      });
    }

    if (masa !== undefined && masa !== null && String(masa).trim() !== '' && !['maíz', 'arroz'].includes(masa)) {
      return res.status(400).json({
        success: false,
        error: 'Masa debe ser "maíz", "arroz" o vacío'
      });
    }

    const normalizedMasa = masa && String(masa).trim() !== '' ? masa : null;

    const result = await db.query(
      `INSERT INTO products (user_id, name, masa, price, is_small)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, masa, price, is_small, created_at`,
      [
        userId,
        name.trim(),
        normalizedMasa,
        Number(Number.parseFloat(price).toFixed(2)),
        Boolean(is_small)
      ]
    );

    res.status(201).json({
      success: true,
      message: 'Producto creado exitosamente',
      data: {
        product: result.rows[0]
      }
    });
  } catch (error) {
    console.error('Error creating product:', error.message);

    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        error: 'Ya existe un producto similar'
      });
    }

    res.status(500).json({
      success: false,
      error: 'Error al crear producto'
    });
  }
});

/**
 * PUT /api/products/:id
 */
router.put('/:id', logAudit('UPDATE_PRODUCT'), async (req, res) => {
  try {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      return res.status(400).json({
        success: false,
        error: 'ID de producto inválido'
      });
    }

    const { name, masa, price, is_small } = req.body;
    const userId = req.user.id;

    const existingProduct = await db.query(
      'SELECT id FROM products WHERE id = $1 AND user_id = $2',
      [productId, userId]
    );

    if (existingProduct.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Producto no encontrado'
      });
    }

    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
      return res.status(400).json({
        success: false,
        error: 'El nombre del producto no puede estar vacío'
      });
    }

    if (masa !== undefined && masa !== null && String(masa).trim() !== '' && !['maíz', 'arroz'].includes(masa)) {
      return res.status(400).json({
        success: false,
        error: 'Masa debe ser "maíz", "arroz" o vacío'
      });
    }

    if (price !== undefined && !isValidPrice(price)) {
      return res.status(400).json({
        success: false,
        error: 'El precio debe ser un número mayor o igual a 0'
      });
    }

    const updates = [];
    const values = [];
    let paramCounter = 1;

    if (name !== undefined) {
      updates.push(`name = $${paramCounter++}`);
      values.push(name.trim());
    }

    if (masa !== undefined) {
      updates.push(`masa = $${paramCounter++}`);
      values.push(masa && String(masa).trim() !== '' ? masa : null);
    }

    if (price !== undefined) {
      updates.push(`price = $${paramCounter++}`);
      values.push(Number(Number.parseFloat(price).toFixed(2)));
    }

    if (is_small !== undefined) {
      updates.push(`is_small = $${paramCounter++}`);
      values.push(Boolean(is_small));
    }

    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No se proporcionaron campos para actualizar'
      });
    }

    values.push(productId, userId);

    const result = await db.query(
      `UPDATE products
       SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE id = $${paramCounter++} AND user_id = $${paramCounter++}
       RETURNING id, name, masa, price, is_small, created_at`,
      values
    );

    res.json({
      success: true,
      message: 'Producto actualizado exitosamente',
      data: {
        product: result.rows[0]
      }
    });
  } catch (error) {
    console.error('Error updating product:', error.message);

    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        error: 'Ya existe un producto similar'
      });
    }

    res.status(500).json({
      success: false,
      error: 'Error al actualizar producto'
    });
  }
});

/**
 * DELETE /api/products/:id
 */
router.delete('/:id', logAudit('DELETE_PRODUCT'), async (req, res) => {
  try {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      return res.status(400).json({
        success: false,
        error: 'ID de producto inválido'
      });
    }

    const result = await db.query(
      'DELETE FROM products WHERE id = $1 AND user_id = $2 RETURNING id, name',
      [productId, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Producto no encontrado'
      });
    }

    res.json({
      success: true,
      message: 'Producto eliminado exitosamente',
      data: {
        deletedProduct: result.rows[0]
      }
    });
  } catch (error) {
    console.error('Error deleting product:', error.message);

    if (error.code === '23503') {
      return res.status(400).json({
        success: false,
        error: 'No se puede eliminar: el producto está siendo usado en pedidos'
      });
    }

    res.status(500).json({
      success: false,
      error: 'Error al eliminar producto'
    });
  }
});

module.exports = router;
