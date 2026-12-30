/**
 * ============================================
 * REPORTS ROUTES (Multi-tenant)
 * ============================================
 */

const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { resolveRequestLang, tBackend, isValidDateString } = require('../utils/i18n');

const getElSalvadorDateString = (offsetDays = 0) => {
  const tz = process.env.TIMEZONE || 'America/El_Salvador';
  const base = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(base);
};

/**
 * Escapes a CSV cell and neutralizes formula injection (=, +, -, @, \t, \r).
 */
const escapeCsvCell = (val) => {
  if (val === null || val === undefined) {
    return '';
  }

  let str;
  if (val instanceof Date) {
    str = Number.isNaN(val.getTime()) ? '' : val.toISOString().split('T')[0];
  } else {
    str = String(val);
  }

  if (/^[\t\r ]*[=+\-@]|^[\t\r]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str) || str.startsWith("'")) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
};

/**
 * GET /api/reports/daily/:date
 */
router.get('/daily/:date', async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const { date } = req.params;
    const userId = req.user.id;

    if (!isValidDateString(date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'reports.invalidDate')
      });
    }

    const totalsResult = await db.query(
      `SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(total), 0) AS total_sales,
        COALESCE(SUM(delivery_cost), 0) AS total_delivery,
        COUNT(CASE WHEN is_delivery THEN 1 END) AS delivery_orders
      FROM orders
      WHERE business_day = $1 AND user_id = $2`,
      [date, userId]
    );

    const totals = totalsResult.rows[0];

    const productSummary = await db.query(
      `SELECT
        p.name AS product_name,
        p.is_small,
        SUM(oi.quantity) AS total_quantity,
        AVG(oi.unit_price) AS avg_price,
        SUM(oi.line_total) AS total_sales
      FROM order_items oi
      JOIN products p ON p.id = oi.product_id
      JOIN orders o ON o.id = oi.order_id
      WHERE o.business_day = $1 AND o.user_id = $2 AND p.user_id = $2
      GROUP BY p.name, p.is_small
      ORDER BY total_sales DESC`,
      [date, userId]
    );

    const topProducts = await db.query(
      `SELECT
        p.name AS product_name,
        SUM(oi.quantity) AS total_quantity,
        SUM(oi.line_total) AS total_sales
      FROM order_items oi
      JOIN products p ON p.id = oi.product_id
      JOIN orders o ON o.id = oi.order_id
      WHERE o.business_day = $1 AND o.user_id = $2 AND p.user_id = $2
      GROUP BY p.name
      ORDER BY total_quantity DESC
      LIMIT 5`,
      [date, userId]
    );

    res.json({
      success: true,
      data: {
        date,
        totals: {
          orders: Number.parseInt(totals.total_orders, 10) || 0,
          sales: Number.parseFloat(totals.total_sales ?? 0) || 0,
          delivery: Number.parseFloat(totals.total_delivery ?? 0) || 0,
          delivery_orders: Number.parseInt(totals.delivery_orders, 10) || 0
        },
        products: productSummary.rows.map((row) => ({
          name: row.product_name,
          is_small: row.is_small,
          quantity: Number.parseInt(row.total_quantity, 10) || 0,
          avg_price: Number.parseFloat(row.avg_price ?? 0) || 0,
          total: Number.parseFloat(row.total_sales ?? 0) || 0
        })),
        top_products: topProducts.rows.map((row) => ({
          name: row.product_name,
          quantity: Number.parseInt(row.total_quantity, 10) || 0,
          total: Number.parseFloat(row.total_sales ?? 0) || 0
        }))
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/reports/daily/:date/export
 */
router.get('/daily/:date/export', async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const { date } = req.params;
    const userId = req.user.id;

    if (!isValidDateString(date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'reports.invalidDate')
      });
    }

    const result = await db.query(
      `SELECT
        o.id AS order_id,
        o.business_day,
        p.name AS product_name,
        oi.quantity,
        oi.unit_price,
        oi.line_total,
        o.is_delivery,
        o.delivery_cost,
        o.total AS order_total,
        o.created_at
      FROM orders o
      JOIN order_items oi ON oi.order_id = o.id
      JOIN products p ON p.id = oi.product_id
      WHERE o.business_day = $1 AND o.user_id = $2 AND p.user_id = $2
      ORDER BY o.id, oi.id`,
      [date, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: tBackend(lang, 'reports.noOrdersForDate')
      });
    }

    const headers = tBackend(lang, 'reports.csvHeaders');
    const yesText = tBackend(lang, 'common.yes');
    const noText = tBackend(lang, 'common.no');

    let csvContent = headers.join(',') + '\n';

    result.rows.forEach((row) => {
      csvContent +=
        [
          escapeCsvCell(row.business_day),
          escapeCsvCell(row.order_id),
          escapeCsvCell(row.product_name),
          escapeCsvCell(row.quantity),
          Number.parseFloat(row.unit_price ?? 0).toFixed(2),
          Number.parseFloat(row.line_total ?? 0).toFixed(2),
          row.is_delivery ? yesText : noText,
          Number.parseFloat(row.delivery_cost ?? 0).toFixed(2),
          Number.parseFloat(row.order_total ?? 0).toFixed(2)
        ].join(',') + '\n';
    });

    const orderIds = new Set();
    const totalSales = result.rows.reduce((sum, row) => {
      if (!orderIds.has(row.order_id)) {
        orderIds.add(row.order_id);
        return sum + Number.parseFloat(row.order_total ?? 0);
      }
      return sum;
    }, 0);

    csvContent += '\n';
    csvContent += `${tBackend(lang, 'reports.csvSummaryTitle')}\n`;
    csvContent += `${tBackend(lang, 'reports.csvTotalOrders')},${orderIds.size}\n`;
    csvContent += `${tBackend(lang, 'reports.csvTotalSales')},$${totalSales.toFixed(2)}\n`;

    const filenamePrefix = tBackend(lang, 'reports.csvFilenamePrefix');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename=${filenamePrefix}_${date}.csv`);

    res.send('\uFEFF' + csvContent);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/reports/summary
 */
router.get('/summary', async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const userId = req.user.id;
    const { start_date, end_date } = req.query;

    if (start_date !== undefined && !isValidDateString(start_date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'reports.invalidStartDate')
      });
    }

    if (end_date !== undefined && !isValidDateString(end_date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'reports.invalidEndDate')
      });
    }

    const endDate = end_date || getElSalvadorDateString(0);
    const startDate = start_date || getElSalvadorDateString(-7);

    const dailySales = await db.query(
      `SELECT
        business_day,
        COUNT(*) AS orders,
        COALESCE(SUM(total), 0) AS sales
      FROM orders
      WHERE business_day BETWEEN $1 AND $2 AND user_id = $3
      GROUP BY business_day
      ORDER BY business_day ASC`,
      [startDate, endDate, userId]
    );

    const periodTotals = await db.query(
      `SELECT
        COALESCE(COUNT(*), 0) AS total_orders,
        COALESCE(SUM(total), 0) AS total_sales,
        COALESCE(AVG(total), 0) AS avg_order_value
      FROM orders
      WHERE business_day BETWEEN $1 AND $2 AND user_id = $3`,
      [startDate, endDate, userId]
    );

    const productsBreakdown = await db.query(
      `SELECT
        p.name AS product_name,
        p.is_small,
        SUM(oi.quantity) AS total_quantity,
        SUM(oi.line_total) AS total_sales
      FROM order_items oi
      JOIN products p ON p.id = oi.product_id
      JOIN orders o ON o.id = oi.order_id
      WHERE o.business_day BETWEEN $1 AND $2 AND o.user_id = $3 AND p.user_id = $3
      GROUP BY p.name, p.is_small
      ORDER BY total_sales DESC`,
      [startDate, endDate, userId]
    );

    const topProducts = await db.query(
      `SELECT
        p.name AS product_name,
        SUM(oi.quantity) AS total_quantity,
        SUM(oi.line_total) AS total_sales
      FROM order_items oi
      JOIN products p ON p.id = oi.product_id
      JOIN orders o ON o.id = oi.order_id
      WHERE o.business_day BETWEEN $1 AND $2 AND o.user_id = $3 AND p.user_id = $3
      GROUP BY p.name
      ORDER BY total_quantity DESC
      LIMIT 5`,
      [startDate, endDate, userId]
    );

    const totalsRow = periodTotals.rows[0] || {};

    res.json({
      success: true,
      data: {
        period: {
          start: startDate,
          end: endDate
        },
        totals: {
          total_orders: Number.parseInt(totalsRow.total_orders ?? 0, 10) || 0,
          total_sales: Number.parseFloat(totalsRow.total_sales ?? 0) || 0,
          avg_order_value: Number.parseFloat(totalsRow.avg_order_value ?? 0) || 0
        },
        daily_sales: dailySales.rows.map((row) => ({
          business_day: row.business_day,
          orders: Number.parseInt(row.orders ?? 0, 10) || 0,
          sales: Number.parseFloat(row.sales ?? 0) || 0
        })),
        products_breakdown: productsBreakdown.rows.map((row) => ({
          name: row.product_name,
          is_small: row.is_small,
          quantity: Number.parseInt(row.total_quantity ?? 0, 10) || 0,
          total: Number.parseFloat(row.total_sales ?? 0) || 0
        })),
        top_products: topProducts.rows.map((row) => ({
          name: row.product_name,
          quantity: Number.parseInt(row.total_quantity ?? 0, 10) || 0,
          total: Number.parseFloat(row.total_sales ?? 0) || 0
        }))
      }
    });
  } catch (error) {
    next(error);
  }
});

router.escapeCsvCell = escapeCsvCell;

module.exports = router;
