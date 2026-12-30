/**
 * ============================================
 * ORDERS ROUTES (Multi-tenant)
 * ============================================
 */

const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { logAudit } = require('../middleware/auth');
const { resolveRequestLang, tBackend, isValidDateString } = require('../utils/i18n');

const getElSalvadorDateString = (date = new Date()) => {
  const tz = process.env.TIMEZONE || 'America/El_Salvador';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
};

const normalizeDateValue = (val) => {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    return val.toISOString().split('T')[0];
  }
  const str = String(val).trim();
  if (str.includes('T')) {
    return str.split('T')[0];
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  return str;
};

const asBodyObject = (body) =>
  body && typeof body === 'object' && !Array.isArray(body) ? body : {};

const orderErrorPayload = (msg, extra = {}) => ({
  success: false,
  error: msg,
  message: msg,
  ...extra
});

/**
 * Calculates pricing for all items in an order, applying the 3x$1.00 promo
 * across ALL is_small items combined in the order (e.g. 2 small items of type A + 1 of type B = $1.00).
 */
const calculateOrderItemsPricing = (itemsWithProducts) => {
  const smallUnits = [];

  const pricedItems = itemsWithProducts.map((item) => {
    const unitPrice = Number.parseFloat(item.price ?? item.unit_price ?? 0);
    const quantity = Number(item.quantity);
    return {
      ...item,
      quantity,
      unit_price: Number(unitPrice.toFixed(2)),
      line_total: item.is_small ? 0 : Number((quantity * unitPrice).toFixed(2))
    };
  });

  pricedItems.forEach((item, idx) => {
    if (item.is_small) {
      for (let i = 0; i < item.quantity; i++) {
        smallUnits.push({ idx, unitPrice: item.unit_price });
      }
    }
  });

  const fullGroups = Math.floor(smallUnits.length / 3);
  const discountedCount = fullGroups * 3;

  for (let i = 0; i < smallUnits.length; i++) {
    const { idx, unitPrice } = smallUnits[i];
    if (i < discountedCount) {
      const posInTrio = i % 3;
      const promoUnitCharge = posInTrio === 2 ? 0.34 : 0.33;
      pricedItems[idx].line_total = Number(
        (pricedItems[idx].line_total + promoUnitCharge).toFixed(2)
      );
    } else {
      pricedItems[idx].line_total = Number(
        (pricedItems[idx].line_total + unitPrice).toFixed(2)
      );
    }
  }

  const subtotal = Number(
    pricedItems.reduce((sum, item) => sum + item.line_total, 0).toFixed(2)
  );

  return { items: pricedItems, subtotal };
};

const parsePositiveIntId = (rawId) => {
  const parsed = Number(rawId);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 2147483647) {
    return null;
  }
  return parsed;
};

const validateItemsPayload = (items, lang = 'es') => {
  if (!Array.isArray(items) || items.length === 0) {
    return tBackend(lang, 'orders.itemsRequired');
  }

  for (const item of items) {
    const productId = parsePositiveIntId(item?.product_id);
    if (!productId) {
      return tBackend(lang, 'orders.itemValidProductId');
    }
    if (
      typeof item.quantity === 'boolean' ||
      !Number.isInteger(Number(item.quantity)) ||
      Number(item.quantity) < 1
    ) {
      return tBackend(lang, 'orders.itemPositiveQuantity');
    }
    if (Number(item.quantity) > 1000000) {
      return tBackend(lang, 'orders.itemQuantityMax');
    }
  }

  return null;
};

const parseDeliveryCost = (isDelivery, deliveryCost, lang = 'es') => {
  if (deliveryCost !== undefined && deliveryCost !== null && deliveryCost !== '') {
    if (typeof deliveryCost === 'boolean') {
      return { error: tBackend(lang, 'orders.deliveryCostNumber') };
    }
    const parsed = Number(deliveryCost);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 99999999.99) {
      return { error: tBackend(lang, 'orders.deliveryCostNonNegative') };
    }
    return {
      value: isDelivery ? Number(parsed.toFixed(2)) : 0
    };
  }
  return { value: 0 };
};

/**
 * GET /api/orders - List orders for a business day in a single SQL query (no N+1)
 */
router.get('/', async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const userId = req.user.id;
    const { date } = req.query;

    if (date !== undefined && !isValidDateString(date)) {
      return res.status(400).json(orderErrorPayload(tBackend(lang, 'orders.invalidDate')));
    }

    const businessDay = date || getElSalvadorDateString();

    const result = await db.query(
      `SELECT
        o.id,
        o.business_day,
        o.is_delivery,
        o.delivery_cost,
        o.total,
        o.created_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', oi.id,
              'order_id', oi.order_id,
              'product_id', oi.product_id,
              'product_name', p.name,
              'quantity', oi.quantity,
              'unit_price', oi.unit_price,
              'line_total', oi.line_total,
              'is_small', p.is_small
            )
            ORDER BY oi.id
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::json
        ) AS items
      FROM orders o
      LEFT JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN products p ON p.id = oi.product_id
      WHERE o.business_day = $1 AND o.user_id = $2
      GROUP BY o.id
      ORDER BY o.created_at DESC`,
      [businessDay, userId]
    );

    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length,
      date: businessDay
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/orders/:id - Get a single order
 */
router.get('/:id', async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const orderId = parsePositiveIntId(req.params.id);
    if (!orderId) {
      return res.status(400).json(orderErrorPayload(tBackend(lang, 'orders.invalidId')));
    }

    const userId = req.user.id;

    const orderResult = await db.query(
      `SELECT id, business_day, is_delivery, delivery_cost, total, created_at
       FROM orders
       WHERE id = $1 AND user_id = $2`,
      [orderId, userId]
    );

    if (orderResult.rows.length === 0) {
      return res.status(404).json(orderErrorPayload(tBackend(lang, 'orders.notFound')));
    }

    const itemsResult = await db.query(
      `SELECT
        oi.id,
        oi.order_id,
        oi.product_id,
        p.name AS product_name,
        oi.quantity,
        oi.unit_price,
        oi.line_total,
        p.is_small
      FROM order_items oi
      JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1 AND p.user_id = $2
      ORDER BY oi.id`,
      [orderId, userId]
    );

    res.json({
      success: true,
      data: {
        ...orderResult.rows[0],
        items: itemsResult.rows
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/orders - Create new order
 */
router.post('/', logAudit('CREATE_ORDER'), async (req, res, next) => {
  const lang = resolveRequestLang(req);
  const client = await db.connect();

  try {
    const userId = req.user.id;
    const { business_day, is_delivery, delivery_cost, items } = asBodyObject(req.body);

    if (business_day !== undefined && !isValidDateString(business_day)) {
      return res.status(400).json(orderErrorPayload(tBackend(lang, 'orders.invalidDate')));
    }

    const businessDay = business_day || getElSalvadorDateString();

    const itemsError = validateItemsPayload(items, lang);
    if (itemsError) {
      return res.status(400).json(orderErrorPayload(itemsError));
    }

    const isDelivery = Boolean(is_delivery);
    const deliveryParsed = parseDeliveryCost(isDelivery, delivery_cost, lang);
    if (deliveryParsed.error) {
      return res.status(400).json(orderErrorPayload(deliveryParsed.error));
    }

    await client.query('BEGIN');

    // Reject creating orders on explicitly closed days
    const openDayResult = await client.query(
      'SELECT is_open FROM open_days WHERE user_id = $1 AND date = $2',
      [userId, businessDay]
    );

    if (openDayResult.rows.length > 0 && openDayResult.rows[0].is_open === false) {
      await client.query('ROLLBACK');
      const closedMessage = tBackend(lang, 'orders.dayClosedCreate');
      return res.status(409).json({
        success: false,
        code: 'DAY_CLOSED',
        error: closedMessage,
        message: closedMessage
      });
    }

    // Fetch products owned by this tenant
    const productIds = [...new Set(items.map((i) => Number(i.product_id)))];
    const productsResult = await client.query(
      'SELECT id, name, price, is_small FROM products WHERE id = ANY($1::int[]) AND user_id = $2',
      [productIds, userId]
    );

    const productMap = new Map(productsResult.rows.map((p) => [Number(p.id), p]));

    const itemsWithProducts = [];
    for (const item of items) {
      const product = productMap.get(Number(item.product_id));
      if (!product) {
        await client.query('ROLLBACK');
        return res.status(404).json(
          orderErrorPayload(
            tBackend(lang, 'orders.productNotFoundOrUnauthorized', { productId: item.product_id })
          )
        );
      }
      itemsWithProducts.push({
        product_id: Number(item.product_id),
        product_name: product.name,
        quantity: Number(item.quantity),
        price: product.price,
        is_small: Boolean(product.is_small)
      });
    }

    const { items: pricedItems, subtotal } = calculateOrderItemsPricing(itemsWithProducts);
    const finalDeliveryCost = deliveryParsed.value;
    const orderTotal = Number((subtotal + finalDeliveryCost).toFixed(2));

    const orderResult = await client.query(
      `INSERT INTO orders (user_id, business_day, is_delivery, delivery_cost, total)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [userId, businessDay, isDelivery, finalDeliveryCost, orderTotal]
    );

    const order = orderResult.rows[0];
    const insertedItems = [];

    for (const item of pricedItems) {
      const itemResult = await client.query(
        `INSERT INTO order_items (order_id, product_id, quantity, unit_price, line_total)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [order.id, item.product_id, item.quantity, item.unit_price, item.line_total]
      );
      insertedItems.push({
        ...itemResult.rows[0],
        product_name: item.product_name,
        is_small: item.is_small
      });
    }

    await client.query('COMMIT');

    res.status(201).json({
      success: true,
      message: tBackend(lang, 'orders.createSuccess'),
      data: {
        ...order,
        items: insertedItems
      }
    });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback error if transaction not started
    }
    next(error);
  } finally {
    client.release();
  }
});

/**
 * PUT /api/orders/:id - Update existing order
 */
router.put('/:id', logAudit('UPDATE_ORDER'), async (req, res, next) => {
  const lang = resolveRequestLang(req);
  const client = await db.connect();

  try {
    const orderId = parsePositiveIntId(req.params.id);
    if (!orderId) {
      return res.status(400).json(orderErrorPayload(tBackend(lang, 'orders.invalidId')));
    }

    const userId = req.user.id;
    const { business_day, is_delivery, delivery_cost, items } = asBodyObject(req.body);

    if (business_day !== undefined && !isValidDateString(business_day)) {
      return res.status(400).json(orderErrorPayload(tBackend(lang, 'orders.invalidDate')));
    }

    const itemsError = validateItemsPayload(items, lang);
    if (itemsError) {
      return res.status(400).json(orderErrorPayload(itemsError));
    }

    const isDelivery = Boolean(is_delivery);
    const deliveryParsed = parseDeliveryCost(isDelivery, delivery_cost, lang);
    if (deliveryParsed.error) {
      return res.status(400).json(orderErrorPayload(deliveryParsed.error));
    }

    await client.query('BEGIN');

    const orderCheck = await client.query(
      'SELECT id, business_day FROM orders WHERE id = $1 AND user_id = $2',
      [orderId, userId]
    );

    if (orderCheck.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(orderErrorPayload(tBackend(lang, 'orders.notFound')));
    }

    const resolvedBusinessDay =
      business_day || normalizeDateValue(orderCheck.rows[0].business_day);

    const openDayResult = await client.query(
      'SELECT is_open FROM open_days WHERE user_id = $1 AND date = $2',
      [userId, resolvedBusinessDay]
    );

    if (openDayResult.rows.length > 0 && openDayResult.rows[0].is_open === false) {
      await client.query('ROLLBACK');
      const closedMessage = tBackend(lang, 'orders.dayClosedUpdate');
      return res.status(409).json({
        success: false,
        code: 'DAY_CLOSED',
        error: closedMessage,
        message: closedMessage
      });
    }

    const productIds = [...new Set(items.map((i) => Number(i.product_id)))];
    const productsResult = await client.query(
      'SELECT id, name, price, is_small FROM products WHERE id = ANY($1::int[]) AND user_id = $2',
      [productIds, userId]
    );

    const productMap = new Map(productsResult.rows.map((p) => [Number(p.id), p]));

    const itemsWithProducts = [];
    for (const item of items) {
      const product = productMap.get(Number(item.product_id));
      if (!product) {
        await client.query('ROLLBACK');
        return res.status(404).json(
          orderErrorPayload(
            tBackend(lang, 'orders.productNotFoundOrUnauthorized', { productId: item.product_id })
          )
        );
      }
      itemsWithProducts.push({
        product_id: Number(item.product_id),
        product_name: product.name,
        quantity: Number(item.quantity),
        price: product.price,
        is_small: Boolean(product.is_small)
      });
    }

    const { items: pricedItems, subtotal } = calculateOrderItemsPricing(itemsWithProducts);
    const finalDeliveryCost = deliveryParsed.value;
    const orderTotal = Number((subtotal + finalDeliveryCost).toFixed(2));

    await client.query('DELETE FROM order_items WHERE order_id = $1', [orderId]);

    const orderResult = await client.query(
      `UPDATE orders
       SET business_day = $1, is_delivery = $2, delivery_cost = $3, total = $4, updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 AND user_id = $6
       RETURNING *`,
      [resolvedBusinessDay, isDelivery, finalDeliveryCost, orderTotal, orderId, userId]
    );

    const insertedItems = [];
    for (const item of pricedItems) {
      const itemResult = await client.query(
        `INSERT INTO order_items (order_id, product_id, quantity, unit_price, line_total)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [orderId, item.product_id, item.quantity, item.unit_price, item.line_total]
      );
      insertedItems.push({
        ...itemResult.rows[0],
        product_name: item.product_name,
        is_small: item.is_small
      });
    }

    await client.query('COMMIT');

    res.json({
      success: true,
      message: tBackend(lang, 'orders.updateSuccess'),
      data: {
        ...orderResult.rows[0],
        items: insertedItems
      }
    });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback error if transaction not started
    }
    next(error);
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/orders/:id - Delete order
 */
router.delete('/:id', logAudit('DELETE_ORDER'), async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const orderId = parsePositiveIntId(req.params.id);
    if (!orderId) {
      return res.status(400).json(orderErrorPayload(tBackend(lang, 'orders.invalidId')));
    }

    const result = await db.query(
      'DELETE FROM orders WHERE id = $1 AND user_id = $2 RETURNING id',
      [orderId, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json(orderErrorPayload(tBackend(lang, 'orders.notFound')));
    }

    res.json({
      success: true,
      message: tBackend(lang, 'orders.deleteSuccess')
    });
  } catch (error) {
    next(error);
  }
});

router.calculateOrderItemsPricing = calculateOrderItemsPricing;
router.getElSalvadorDateString = getElSalvadorDateString;
router.normalizeDateValue = normalizeDateValue;

module.exports = router;
