/**
 * ============================================
 * PRODUCTS ROUTES (Multi-tenant)
 * ============================================
 */

const express = require('express');
const db = require('../config/database');
const { logAudit } = require('../middleware/auth');
const { resolveRequestLang, tBackend } = require('../utils/i18n');

const router = express.Router();

const parsePositiveIntId = (rawId) => {
  const parsed = Number(rawId);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 2147483647) {
    return null;
  }
  return parsed;
};

const isValidPrice = (price) => {
  if (price === undefined || price === null || price === '' || typeof price === 'boolean') {
    return false;
  }
  const num = Number(price);
  return Number.isFinite(num) && num >= 0 && num <= 99999999.99;
};

const asBodyObject = (body) =>
  body && typeof body === 'object' && !Array.isArray(body) ? body : {};

/**
 * GET /api/products/stats/summary
 */
router.get('/stats/summary', async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const result = await db.query(
      `SELECT
         COUNT(*) AS total_products,
         COUNT(CASE WHEN is_small THEN 1 END) AS small_products,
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
      error: tBackend(lang, 'products.statsError')
    });
  }
});

/**
 * GET /api/products
 */
router.get('/', async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const result = await db.query(
      `SELECT id, name, price, is_small, created_at
       FROM products
       WHERE user_id = $1
       ORDER BY name`,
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
      error: tBackend(lang, 'products.listError')
    });
  }
});

/**
 * GET /api/products/:id
 */
router.get('/:id', async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.invalidId')
      });
    }

    const result = await db.query(
      `SELECT id, name, price, is_small, created_at
       FROM products
       WHERE id = $1 AND user_id = $2`,
      [productId, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: tBackend(lang, 'products.notFound')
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
      error: tBackend(lang, 'products.getError')
    });
  }
});

/**
 * POST /api/products
 */
router.post('/', logAudit('CREATE_PRODUCT'), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const { name, price, is_small } = asBodyObject(req.body);
    const userId = req.user.id;

    if (!name || typeof name !== 'string' || name.trim() === '') {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.nameRequired')
      });
    }

    if (name.trim().length > 150) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.nameMaxLength')
      });
    }

    if (!isValidPrice(price)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.priceRequiredValid')
      });
    }

    const result = await db.query(
      `INSERT INTO products (user_id, name, price, is_small)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, price, is_small, created_at`,
      [
        userId,
        name.trim(),
        Number(Number.parseFloat(price).toFixed(2)),
        Boolean(is_small)
      ]
    );

    res.status(201).json({
      success: true,
      message: tBackend(lang, 'products.createSuccess'),
      data: {
        product: result.rows[0]
      }
    });
  } catch (error) {
    console.error('Error creating product:', error.message);

    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        error: tBackend(lang, 'products.duplicate')
      });
    }

    res.status(500).json({
      success: false,
      error: tBackend(lang, 'products.createError')
    });
  }
});

/**
 * PUT /api/products/:id
 */
router.put('/:id', logAudit('UPDATE_PRODUCT'), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.invalidId')
      });
    }

    const { name, price, is_small } = asBodyObject(req.body);
    const userId = req.user.id;

    const existingProduct = await db.query(
      'SELECT id FROM products WHERE id = $1 AND user_id = $2',
      [productId, userId]
    );

    if (existingProduct.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: tBackend(lang, 'products.notFound')
      });
    }

    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.nameEmpty')
      });
    }

    if (name !== undefined && name.trim().length > 150) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.nameMaxLength')
      });
    }

    if (price !== undefined && !isValidPrice(price)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.priceValid')
      });
    }

    const updates = [];
    const values = [];
    let paramCounter = 1;

    if (name !== undefined) {
      updates.push(`name = $${paramCounter++}`);
      values.push(name.trim());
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
        error: tBackend(lang, 'products.noUpdateFields')
      });
    }

    values.push(productId, userId);

    const result = await db.query(
      `UPDATE products
       SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE id = $${paramCounter++} AND user_id = $${paramCounter++}
       RETURNING id, name, price, is_small, created_at`,
      values
    );

    res.json({
      success: true,
      message: tBackend(lang, 'products.updateSuccess'),
      data: {
        product: result.rows[0]
      }
    });
  } catch (error) {
    console.error('Error updating product:', error.message);

    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        error: tBackend(lang, 'products.duplicate')
      });
    }

    res.status(500).json({
      success: false,
      error: tBackend(lang, 'products.updateError')
    });
  }
});

/**
 * DELETE /api/products/:id
 */
router.delete('/:id', logAudit('DELETE_PRODUCT'), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.invalidId')
      });
    }

    const result = await db.query(
      'DELETE FROM products WHERE id = $1 AND user_id = $2 RETURNING id, name',
      [productId, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: tBackend(lang, 'products.notFound')
      });
    }

    res.json({
      success: true,
      message: tBackend(lang, 'products.deleteSuccess'),
      data: {
        deletedProduct: result.rows[0]
      }
    });
  } catch (error) {
    console.error('Error deleting product:', error.message);

    if (error.code === '23503') {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'products.deleteInUse')
      });
    }

    res.status(500).json({
      success: false,
      error: tBackend(lang, 'products.deleteError')
    });
  }
});

module.exports = router;
