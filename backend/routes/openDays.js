/**
 * ============================================
 * OPEN DAYS ROUTES (Multi-tenant)
 * ============================================
 */

const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { logAudit } = require('../middleware/auth');
const { resolveRequestLang, tBackend, isValidDateString } = require('../utils/i18n');

/**
 * GET /api/open-days
 */
router.get('/', async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const userId = req.user.id;
    const { start_date, end_date } = req.query;

    if (start_date !== undefined && !isValidDateString(start_date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.invalidStartDate')
      });
    }

    if (end_date !== undefined && !isValidDateString(end_date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.invalidEndDate')
      });
    }

    let query = 'SELECT * FROM open_days WHERE user_id = $1';
    const params = [userId];

    if (start_date && end_date) {
      query += ' AND date BETWEEN $2 AND $3';
      params.push(start_date, end_date);
    } else if (start_date) {
      query += ' AND date >= $2';
      params.push(start_date);
    } else if (end_date) {
      query += ' AND date <= $2';
      params.push(end_date);
    }

    query += ' ORDER BY date DESC';

    const result = await db.query(query, params);

    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/open-days/:date
 */
router.get('/:date', async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const { date } = req.params;
    const userId = req.user.id;

    if (!isValidDateString(date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.invalidDate')
      });
    }

    const result = await db.query(
      'SELECT * FROM open_days WHERE date = $1 AND user_id = $2',
      [date, userId]
    );

    if (result.rows.length === 0) {
      return res.json({
        success: true,
        data: {
          date,
          is_open: true,
          note: tBackend(lang, 'openDays.assumedOpenNote')
        }
      });
    }

    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

const asBodyObject = (body) =>
  body && typeof body === 'object' && !Array.isArray(body) ? body : {};

/**
 * PUT /api/open-days/:date
 */
router.put('/:date', logAudit('UPDATE_OPEN_DAY'), async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const { date } = req.params;
    const { is_open } = asBodyObject(req.body);
    const userId = req.user.id;

    if (!isValidDateString(date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.invalidDate')
      });
    }

    if (typeof is_open !== 'boolean') {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.isOpenBoolean')
      });
    }

    const result = await db.query(
      `INSERT INTO open_days (date, is_open, user_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, date)
       DO UPDATE SET is_open = $2, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [date, is_open, userId]
    );

    res.json({
      success: true,
      message: tBackend(lang, is_open ? 'openDays.markedOpen' : 'openDays.markedClosed'),
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/open-days - Batch upsert inside a transaction
 */
router.post('/', logAudit('CREATE_OPEN_DAYS'), async (req, res, next) => {
  const lang = resolveRequestLang(req);
  const client = await db.connect();

  try {
    const { dates } = asBodyObject(req.body);
    const userId = req.user.id;

    if (!Array.isArray(dates) || dates.length === 0) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.datesArrayRequired')
      });
    }

    if (dates.length > 366) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.datesBatchLimit')
      });
    }

    for (const entry of dates) {
      if (!entry || !isValidDateString(entry.date)) {
        return res.status(400).json({
          success: false,
          error: tBackend(lang, 'openDays.itemValidDate')
        });
      }
      if (typeof entry.is_open !== 'boolean') {
        return res.status(400).json({
          success: false,
          error: tBackend(lang, 'openDays.itemBooleanIsOpen')
        });
      }
    }

    await client.query('BEGIN');

    const results = [];
    for (const { date, is_open } of dates) {
      const result = await client.query(
        `INSERT INTO open_days (date, is_open, user_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, date)
         DO UPDATE SET is_open = $2, updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [date, is_open, userId]
      );
      results.push(result.rows[0]);
    }

    await client.query('COMMIT');

    res.json({
      success: true,
      message: tBackend(lang, 'openDays.batchUpdated', { count: results.length }),
      data: results
    });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback failure
    }
    next(error);
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/open-days/:date
 */
router.delete('/:date', logAudit('DELETE_OPEN_DAY'), async (req, res, next) => {
  const lang = resolveRequestLang(req);
  try {
    const { date } = req.params;
    const userId = req.user.id;

    if (!isValidDateString(date)) {
      return res.status(400).json({
        success: false,
        error: tBackend(lang, 'openDays.invalidDate')
      });
    }

    const result = await db.query(
      'DELETE FROM open_days WHERE date = $1 AND user_id = $2 RETURNING *',
      [date, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: tBackend(lang, 'openDays.notFound')
      });
    }

    res.json({
      success: true,
      message: tBackend(lang, 'openDays.deleted')
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
