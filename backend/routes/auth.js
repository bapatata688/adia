/**
 * ============================================
 * AUTHENTICATION ROUTES
 * ============================================
 */

const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const db = require('../config/database');
const {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  generateRememberToken,
  requireAuth,
  logAudit,
  rateLimitLogin,
  clearLoginAttempts
} = require('../middleware/auth');
const { authIpLimiter, authSensitiveIpLimiter } = require('../middleware/rateLimit');
const { resolveRequestLang, tBackend } = require('../utils/i18n');

const router = express.Router();

const BCRYPT_ROUNDS = 12;
const REMEMBER_TOKEN_TTL_DAYS = 30;
const EMAIL_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

const hashToken = (rawToken) =>
  crypto.createHash('sha256').update(String(rawToken)).digest('hex');

const normalizeEmail = (email) =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';

const asBodyObject = (body) =>
  body && typeof body === 'object' && !Array.isArray(body) ? body : {};

/**
 * POST /api/auth/register
 */
router.post('/register', authIpLimiter, rateLimitLogin(), async (req, res) => {
  const lang = resolveRequestLang(req);
  const client = await db.connect();

  try {
    const { email, password, businessName, rememberMe } = asBodyObject(req.body);
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || !password || !businessName) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.registerRequiredFields')
      });
    }

    if (normalizedEmail.length > 255) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.emailMaxLength')
      });
    }

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.invalidEmail')
      });
    }

    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.passwordMinLength')
      });
    }

    if (password.length > 128) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.passwordMaxLength')
      });
    }

    if (typeof businessName !== 'string' || businessName.trim().length < 2) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.businessNameMinLength')
      });
    }

    if (businessName.trim().length > 255) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.businessNameMaxLength')
      });
    }

    await client.query('BEGIN');

    const existingUser = await client.query(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail]
    );

    if (existingUser.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: tBackend(lang, 'auth.emailAlreadyRegistered')
      });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const rememberToken = rememberMe ? generateRememberToken() : null;
    const rememberTokenHash = rememberToken ? hashToken(rememberToken) : null;
    const rememberExpiresAt = rememberToken
      ? new Date(Date.now() + REMEMBER_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000)
      : null;

    const trialDays = Number(process.env.TRIAL_PERIOD_DAYS) || 14;
    const trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);

    const result = await client.query(
      `INSERT INTO users (email, password_hash, business_name, remember_token, remember_token_expires_at, trial_ends_at, last_login_at)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
       RETURNING id, email, business_name, created_at, trial_ends_at`,
      [
        normalizedEmail,
        passwordHash,
        businessName.trim(),
        rememberTokenHash,
        rememberExpiresAt,
        trialEndsAt
      ]
    );

    const user = result.rows[0];
    const accessToken = generateAccessToken(user.id, user.email);
    const refreshToken = generateRefreshToken(user.id);

    await client.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [user.id, 'REGISTER', req.ip || null, req.get('user-agent') || null]
    );

    await client.query('COMMIT');

    res.status(201).json({
      message: tBackend(lang, 'auth.registerSuccess'),
      user: {
        id: user.id,
        email: user.email,
        businessName: user.business_name,
        trialEndsAt: user.trial_ends_at,
        createdAt: user.created_at
      },
      tokens: {
        accessToken,
        refreshToken,
        rememberToken
      }
    });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback failure
    }
    if (error.code === '23505') {
      return res.status(409).json({
        error: tBackend(lang, 'auth.emailAlreadyRegistered')
      });
    }
    console.error('Error in register:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.registerError')
    });
  } finally {
    client.release();
  }
});

/**
 * POST /api/auth/login
 */
router.post('/login', authIpLimiter, rateLimitLogin(), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const { email, password, rememberMe } = asBodyObject(req.body);
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || typeof password !== 'string' || !password) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.loginRequiredFields')
      });
    }

    const result = await db.query(
      `SELECT id, email, password_hash, business_name, is_active, trial_ends_at
       FROM users WHERE email = $1`,
      [normalizedEmail]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.invalidCredentials'),
        code: 'INVALID_CREDENTIALS'
      });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        error: tBackend(lang, 'auth.accountDisabledAdmin'),
        code: 'ACCOUNT_DISABLED'
      });
    }

    const passwordMatch = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatch) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.invalidCredentials'),
        code: 'INVALID_CREDENTIALS'
      });
    }

    clearLoginAttempts(req.ip, normalizedEmail);

    let rememberToken = null;
    if (rememberMe) {
      rememberToken = generateRememberToken();
      const rememberTokenHash = hashToken(rememberToken);
      const expiresAt = new Date(Date.now() + REMEMBER_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
      await db.query(
        'UPDATE users SET remember_token = $1, remember_token_expires_at = $2 WHERE id = $3',
        [rememberTokenHash, expiresAt, user.id]
      );
    }

    await db.query(
      'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1',
      [user.id]
    );

    const accessToken = generateAccessToken(user.id, user.email);
    const refreshToken = generateRefreshToken(user.id);

    await db.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [user.id, 'LOGIN', req.ip || null, req.get('user-agent') || null]
    );

    res.json({
      message: tBackend(lang, 'auth.loginSuccess'),
      user: {
        id: user.id,
        email: user.email,
        businessName: user.business_name,
        trialEndsAt: user.trial_ends_at
      },
      tokens: {
        accessToken,
        refreshToken,
        rememberToken
      }
    });
  } catch (error) {
    console.error('Error in login:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.loginError')
    });
  }
});

/**
 * POST /api/auth/logout
 */
router.post('/logout', requireAuth, logAudit('LOGOUT'), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    await db.query(
      'UPDATE users SET remember_token = NULL, remember_token_expires_at = NULL WHERE id = $1',
      [req.user.id]
    );

    res.json({
      message: tBackend(lang, 'auth.logoutSuccess')
    });
  } catch (error) {
    console.error('Error in logout:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.logoutError')
    });
  }
});

/**
 * POST /api/auth/refresh
 */
router.post('/refresh', authSensitiveIpLimiter, async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const { refreshToken } = asBodyObject(req.body);

    if (typeof refreshToken !== 'string' || !refreshToken.trim()) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.refreshTokenRequired')
      });
    }

    const userId = verifyRefreshToken(refreshToken);

    if (!userId) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.invalidRefreshToken'),
        code: 'INVALID_REFRESH_TOKEN'
      });
    }

    const result = await db.query(
      'SELECT id, email, is_active FROM users WHERE id = $1',
      [userId]
    );

    if (result.rows.length === 0 || !result.rows[0].is_active) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.invalidUser'),
        code: 'INVALID_USER'
      });
    }

    const user = result.rows[0];
    const newAccessToken = generateAccessToken(user.id, user.email);

    res.json({
      accessToken: newAccessToken
    });
  } catch (error) {
    console.error('Error in refresh:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.refreshError')
    });
  }
});

/**
 * POST /api/auth/login-with-remember
 */
router.post('/login-with-remember', authIpLimiter, rateLimitLogin(), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const { rememberToken } = asBodyObject(req.body);

    if (typeof rememberToken !== 'string' || !rememberToken.trim()) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.rememberTokenRequired')
      });
    }

    const tokenHash = hashToken(rememberToken);

    const result = await db.query(
      `SELECT id, email, business_name, is_active, trial_ends_at, remember_token_expires_at
       FROM users
       WHERE remember_token = $1
         AND (remember_token_expires_at IS NULL OR remember_token_expires_at > CURRENT_TIMESTAMP)`,
      [tokenHash]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.invalidOrExpiredToken'),
        code: 'INVALID_REMEMBER_TOKEN'
      });
    }

    const user = result.rows[0];

    if (
      user.remember_token_expires_at &&
      new Date(user.remember_token_expires_at) <= new Date()
    ) {
      return res.status(401).json({
        error: tBackend(lang, 'auth.tokenExpired'),
        code: 'INVALID_REMEMBER_TOKEN'
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        error: tBackend(lang, 'auth.accountDisabled'),
        code: 'ACCOUNT_DISABLED'
      });
    }

    await db.query(
      'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1',
      [user.id]
    );

    const accessToken = generateAccessToken(user.id, user.email);
    const refreshToken = generateRefreshToken(user.id);

    await db.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [user.id, 'LOGIN_REMEMBER', req.ip || null, req.get('user-agent') || null]
    );

    res.json({
      message: tBackend(lang, 'auth.sessionRestored'),
      user: {
        id: user.id,
        email: user.email,
        businessName: user.business_name,
        trialEndsAt: user.trial_ends_at
      },
      tokens: {
        accessToken,
        refreshToken,
        rememberToken
      }
    });
  } catch (error) {
    console.error('Error in login-with-remember:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.restoreSessionError')
    });
  }
});

/**
 * GET /api/auth/me
 */
router.get('/me', requireAuth, async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const result = await db.query(
      `SELECT id, email, business_name, created_at, last_login_at, trial_ends_at, is_active
       FROM users WHERE id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: tBackend(lang, 'auth.userNotFound')
      });
    }

    const user = result.rows[0];
    const trialExpired = Boolean(user.trial_ends_at && new Date(user.trial_ends_at) < new Date());

    res.json({
      user: {
        id: user.id,
        email: user.email,
        businessName: user.business_name,
        createdAt: user.created_at,
        lastLoginAt: user.last_login_at,
        trialEndsAt: user.trial_ends_at,
        trialExpired,
        isActive: user.is_active
      }
    });
  } catch (error) {
    console.error('Error in /me:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.getUserError')
    });
  }
});

/**
 * PUT /api/auth/update-profile
 */
router.put('/update-profile', requireAuth, logAudit('UPDATE_PROFILE'), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const userId = req.user.id;
    const { businessName, currentPassword, newPassword } = asBodyObject(req.body);

    if (businessName === undefined && newPassword === undefined) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.updateProfileNoFields')
      });
    }

    const updates = [];
    const values = [];
    let paramCounter = 1;

    if (businessName !== undefined) {
      if (typeof businessName !== 'string' || businessName.trim().length < 2) {
        return res.status(400).json({
          error: tBackend(lang, 'auth.businessNameMinLength')
        });
      }
      if (businessName.trim().length > 255) {
        return res.status(400).json({
          error: tBackend(lang, 'auth.businessNameMaxLength')
        });
      }
      updates.push(`business_name = $${paramCounter++}`);
      values.push(businessName.trim());
    }

    if (newPassword) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        return res.status(400).json({
          error: tBackend(lang, 'auth.currentPasswordRequired')
        });
      }

      if (typeof newPassword !== 'string' || newPassword.length < 8) {
        return res.status(400).json({
          error: tBackend(lang, 'auth.newPasswordMinLength')
        });
      }

      if (newPassword.length > 128) {
        return res.status(400).json({
          error: tBackend(lang, 'auth.passwordMaxLength')
        });
      }

      const userResult = await db.query(
        'SELECT password_hash FROM users WHERE id = $1',
        [userId]
      );

      if (userResult.rows.length === 0) {
        return res.status(404).json({
          error: tBackend(lang, 'auth.userNotFound')
        });
      }

      const passwordMatch = await bcrypt.compare(
        currentPassword,
        userResult.rows[0].password_hash
      );

      if (!passwordMatch) {
        return res.status(401).json({
          error: tBackend(lang, 'auth.incorrectCurrentPassword')
        });
      }

      const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
      updates.push(`password_hash = $${paramCounter++}`);
      values.push(newPasswordHash);
    }

    if (updates.length === 0) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.updateProfileNoFields')
      });
    }

    values.push(userId);

    const query = `
      UPDATE users
      SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
      WHERE id = $${paramCounter}
      RETURNING id, email, business_name
    `;

    const result = await db.query(query, values);

    res.json({
      message: tBackend(lang, 'auth.updateProfileSuccess'),
      user: {
        id: result.rows[0].id,
        email: result.rows[0].email,
        businessName: result.rows[0].business_name
      }
    });
  } catch (error) {
    console.error('Error in update-profile:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.updateProfileError')
    });
  }
});

/**
 * POST /api/auth/forgot-password
 */
router.post('/forgot-password', authIpLimiter, rateLimitLogin(), async (req, res) => {
  const lang = resolveRequestLang(req);
  try {
    const normalizedEmail = normalizeEmail(req.body?.email);

    if (!normalizedEmail) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.emailRequired')
      });
    }

    const userResult = await db.query(
      'SELECT id FROM users WHERE email = $1 AND is_active = true',
      [normalizedEmail]
    );

    if (userResult.rows.length === 0) {
      return res.json({
        message: tBackend(lang, 'auth.forgotPasswordAccepted')
      });
    }

    const userId = userResult.rows[0].id;
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = hashToken(resetToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.query(
      `INSERT INTO password_resets (user_id, token, expires_at)
       VALUES ($1, $2, $3)`,
      [userId, resetTokenHash, expiresAt]
    );

    await db.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [userId, 'PASSWORD_RESET_REQUESTED', req.ip || null, req.get('user-agent') || null]
    );

    res.json({
      message: tBackend(lang, 'auth.forgotPasswordAccepted'),
      ...(process.env.NODE_ENV === 'test' && { resetToken })
    });
  } catch (error) {
    console.error('Error in forgot-password:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.processRequestError')
    });
  }
});

/**
 * POST /api/auth/reset-password
 */
router.post('/reset-password', authSensitiveIpLimiter, async (req, res) => {
  const lang = resolveRequestLang(req);
  const client = await db.connect();

  try {
    const { token, newPassword } = asBodyObject(req.body);

    if (typeof token !== 'string' || !token.trim() || !newPassword) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.resetPasswordRequired')
      });
    }

    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.passwordMinLength')
      });
    }

    if (newPassword.length > 128) {
      return res.status(400).json({
        error: tBackend(lang, 'auth.passwordMaxLength')
      });
    }

    const tokenHash = hashToken(token);

    await client.query('BEGIN');

    const tokenResult = await client.query(
      `SELECT pr.id, pr.user_id, u.email
       FROM password_resets pr
       JOIN users u ON u.id = pr.user_id
       WHERE pr.token = $1
         AND pr.expires_at > CURRENT_TIMESTAMP
         AND pr.used_at IS NULL`,
      [tokenHash]
    );

    if (tokenResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: tBackend(lang, 'auth.invalidOrExpiredToken'),
        code: 'INVALID_TOKEN'
      });
    }

    const { id: resetId, user_id: userId } = tokenResult.rows[0];
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    await client.query(
      'UPDATE users SET password_hash = $1, remember_token = NULL, remember_token_expires_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [passwordHash, userId]
    );

    await client.query(
      'UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = $1',
      [resetId]
    );

    await client.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [userId, 'PASSWORD_RESET_COMPLETED', req.ip || null, req.get('user-agent') || null]
    );

    await client.query('COMMIT');

    res.json({
      message: tBackend(lang, 'auth.passwordUpdatedSuccess')
    });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback failure
    }
    console.error('Error in reset-password:', error.message);
    res.status(500).json({
      error: tBackend(lang, 'auth.resetPasswordError')
    });
  } finally {
    client.release();
  }
});

module.exports = router;
