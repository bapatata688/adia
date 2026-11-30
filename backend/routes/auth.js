///**
// * ============================================
// * RUTAS DE AUTENTICACIÓN
// * ============================================
// * Archivo: routes/auth.js
// * Propósito: Manejo de registro, login, logout y recuperación de contraseña
// * 
// * Endpoints:
// * POST   /api/auth/register        - Registrar nuevo usuario
// * POST   /api/auth/login           - Iniciar sesión
// * POST   /api/auth/logout          - Cerrar sesión
// * POST   /api/auth/refresh         - Refrescar token
// * GET    /api/auth/me              - Obtener usuario actual
// * POST   /api/auth/forgot-password - Solicitar reset de contraseña
// * POST   /api/auth/reset-password  - Resetear contraseña con token
// * PUT    /api/auth/update-profile  - Actualizar perfil
// **/

const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const db = require('../config/database');
const {
  generateToken,
  generateRefreshToken,
  verifyRefreshToken,
  generateRememberToken,
  requireAuth,
  logAudit,
  rateLimitLogin,
  clearLoginAttempts
} = require('../middleware/auth');

const router = express.Router();

const BCRYPT_ROUNDS = 12;

/**
 * POST /api/auth/register
 * Registrar nuevo usuario
 * 
 * Body:
 * - email: string (requerido)
 * - password: string (requerido, mínimo 8 caracteres)
 * - businessName: string (requerido)
 * - rememberMe: boolean (opcional)
 */
router.post('/register', async (req, res) => {
  const client = await db.connect();

  try {
    const { email, password, businessName, rememberMe } = req.body;

    // Validaciones
    if (!email || !password || !businessName) {
      return res.status(400).json({
        error: 'Email, contraseña y nombre del negocio son requeridos'
      });
    }

    // Validar formato de email
    const emailRegex = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        error: 'Formato de email inválido'
      });
    }

    // Validar longitud de contraseña
    if (password.length < 8) {
      return res.status(400).json({
        error: 'La contraseña debe tener al menos 8 caracteres'
      });
    }

    // Validar que el negocio tenga nombre
    if (businessName.trim().length < 2) {
      return res.status(400).json({
        error: 'El nombre del negocio debe tener al menos 2 caracteres'
      });
    }

    await client.query('BEGIN');

    // Verificar si el email ya existe
    const existingUser = await client.query(
      'SELECT id FROM users WHERE email = $1',
      [email.toLowerCase()]
    );

    if (existingUser.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Este email ya está registrado'
      });
    }

    // Hash de la contraseña
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    // Generar remember token si se solicitó
    const rememberToken = rememberMe ? generateRememberToken() : null;

    // Crear usuario
    const result = await client.query(
      `INSERT INTO users (email, password_hash, business_name, remember_token, last_login_at)
       VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
       RETURNING id, email, business_name, created_at, trial_ends_at`,
      [email.toLowerCase(), passwordHash, businessName.trim(), rememberToken]
    );

    const user = result.rows[0];

    // Generar tokens JWT
    const accessToken = generateToken(user.id);
    const refreshToken = generateRefreshToken(user.id);

    // Registrar en audit log
    await client.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [
        user.id,
        'REGISTER',
        req.ip || req.connection.remoteAddress,
        req.get('user-agent')
      ]
    );

    await client.query('COMMIT');

    res.status(201).json({
      message: 'Usuario registrado exitosamente',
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
    await client.query('ROLLBACK');
    console.error('Error en registro:', error);
    res.status(500).json({
      error: 'Error al registrar usuario'
    });
  } finally {
    client.release();
  }
});

/**
 * POST /api/auth/login
 * Iniciar sesión
 * 
 * Body:
 * - email: string (requerido)
 * - password: string (requerido)
 * - rememberMe: boolean (opcional)
 */
router.post('/login', rateLimitLogin(), async (req, res) => {
  try {
    const { email, password, rememberMe } = req.body;

    // Validaciones
    if (!email || !password) {
      return res.status(400).json({
        error: 'Email y contraseña son requeridos'
      });
    }

    // Buscar usuario
    const result = await db.query(
      `SELECT id, email, password_hash, business_name, is_active, trial_ends_at
       FROM users WHERE email = $1`,
      [email.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        error: 'Email o contraseña incorrectos',
        code: 'INVALID_CREDENTIALS'
      });
    }

    const user = result.rows[0];

    // Verificar cuenta activa
    if (!user.is_active) {
      return res.status(403).json({
        error: 'Cuenta desactivada. Contacta al administrador.',
        code: 'ACCOUNT_DISABLED'
      });
    }

    // Verificar contraseña
    const passwordMatch = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatch) {
      return res.status(401).json({
        error: 'Email o contraseña incorrectos',
        code: 'INVALID_CREDENTIALS'
      });
    }

    // Limpiar intentos de login fallidos
    clearLoginAttempts(email);

    // Generar remember token si se solicitó
    let rememberToken = null;
    if (rememberMe) {
      rememberToken = generateRememberToken();
      await db.query(
        'UPDATE users SET remember_token = $1 WHERE id = $2',
        [rememberToken, user.id]
      );
    }

    // Actualizar last_login_at
    await db.query(
      'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1',
      [user.id]
    );

    // Generar tokens JWT
    const accessToken = generateToken(user.id);
    const refreshToken = generateRefreshToken(user.id);

    // Registrar en audit log
    await db.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [
        user.id,
        'LOGIN',
        req.ip || req.connection.remoteAddress,
        req.get('user-agent')
      ]
    );

    res.json({
      message: 'Inicio de sesión exitoso',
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
    console.error('Error en login:', error);
    res.status(500).json({
      error: 'Error al iniciar sesión'
    });
  }
});

/**
 * POST /api/auth/logout
 * Cerrar sesión
 * Requiere autenticación
 */
router.post('/logout', requireAuth, logAudit('LOGOUT'), async (req, res) => {
  try {
    const userId = req.user.id;

    // Limpiar remember token
    await db.query(
      'UPDATE users SET remember_token = NULL WHERE id = $1',
      [userId]
    );

    res.json({
      message: 'Sesión cerrada exitosamente'
    });

  } catch (error) {
    console.error('Error en logout:', error);
    res.status(500).json({
      error: 'Error al cerrar sesión'
    });
  }
});

/**
 * POST /api/auth/refresh
 * Refrescar token de acceso usando refresh token
 * 
 * Body:
 * - refreshToken: string (requerido)
 */
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        error: 'Refresh token requerido'
      });
    }

    // Verificar refresh token
    const userId = verifyRefreshToken(refreshToken);

    if (!userId) {
      return res.status(401).json({
        error: 'Refresh token inválido o expirado',
        code: 'INVALID_REFRESH_TOKEN'
      });
    }

    // Verificar que el usuario existe y está activo
    const result = await db.query(
      'SELECT id, is_active FROM users WHERE id = $1',
      [userId]
    );

    if (result.rows.length === 0 || !result.rows[0].is_active) {
      return res.status(401).json({
        error: 'Usuario no válido',
        code: 'INVALID_USER'
      });
    }

    // Generar nuevo access token
    const newAccessToken = generateToken(userId);

    res.json({
      accessToken: newAccessToken
    });

  } catch (error) {
    console.error('Error en refresh:', error);
    res.status(500).json({
      error: 'Error al refrescar token'
    });
  }
});

/**
 * POST /api/auth/login-with-remember
 * Iniciar sesión con remember token
 * 
 * Body:
 * - rememberToken: string (requerido)
 */
router.post('/login-with-remember', async (req, res) => {
  try {
    const { rememberToken } = req.body;

    if (!rememberToken) {
      return res.status(400).json({
        error: 'Remember token requerido'
      });
    }

    // Buscar usuario por remember token
    const result = await db.query(
      `SELECT id, email, business_name, is_active, trial_ends_at
       FROM users WHERE remember_token = $1`,
      [rememberToken]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        error: 'Token inválido',
        code: 'INVALID_REMEMBER_TOKEN'
      });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        error: 'Cuenta desactivada',
        code: 'ACCOUNT_DISABLED'
      });
    }

    // Actualizar last_login_at
    await db.query(
      'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1',
      [user.id]
    );

    // Generar tokens JWT
    const accessToken = generateToken(user.id);
    const refreshToken = generateRefreshToken(user.id);

    // Registrar en audit log
    await db.query(
      `INSERT INTO audit_logs (user_id, action, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [
        user.id,
        'LOGIN_REMEMBER',
        req.ip || req.connection.remoteAddress,
        req.get('user-agent')
      ]
    );

    res.json({
      message: 'Sesión restaurada',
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
    console.error('Error en login-with-remember:', error);
    res.status(500).json({
      error: 'Error al restaurar sesión'
    });
  }
});

/**
 * GET /api/auth/me
 * Obtener información del usuario autenticado
 * Requiere autenticación
 */
router.get('/me', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;

    const result = await db.query(
      `SELECT id, email, business_name, created_at, last_login_at, trial_ends_at, is_active
       FROM users WHERE id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: 'Usuario no encontrado'
      });
    }

    const user = result.rows[0];

    res.json({
      user: {
        id: user.id,
        email: user.email,
        businessName: user.business_name,
        createdAt: user.created_at,
        lastLoginAt: user.last_login_at,
        trialEndsAt: user.trial_ends_at,
        isActive: user.is_active
      }
    });

  } catch (error) {
    console.error('Error en /me:', error);
    res.status(500).json({
      error: 'Error al obtener información del usuario'
    });
  }
});

/**
 * PUT /api/auth/update-profile
 * Actualizar perfil del usuario
 * Requiere autenticación
 * 
 * Body:
 * - businessName: string (opcional)
 * - currentPassword: string (requerido si se cambia password)
 * - newPassword: string (opcional)
 */
router.put('/update-profile', requireAuth, logAudit('UPDATE_PROFILE'), async (req, res) => {
  try {
    const userId = req.user.id;
    const { businessName, currentPassword, newPassword } = req.body;

    // Validaciones
    if (!businessName && !newPassword) {
      return res.status(400).json({
        error: 'Debe proporcionar al menos un campo para actualizar'
      });
    }

    const updates = [];
    const values = [];
    let paramCounter = 1;

    // Actualizar nombre del negocio
    if (businessName) {
      if (businessName.trim().length < 2) {
        return res.status(400).json({
          error: 'El nombre del negocio debe tener al menos 2 caracteres'
        });
      }
      updates.push(`business_name = ${paramCounter++}`);
      values.push(businessName.trim());
    }

    // Actualizar contraseña
    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({
          error: 'Debe proporcionar la contraseña actual para cambiarla'
        });
      }

      if (newPassword.length < 8) {
        return res.status(400).json({
          error: 'La nueva contraseña debe tener al menos 8 caracteres'
        });
      }

      // Verificar contraseña actual
      const userResult = await db.query(
        'SELECT password_hash FROM users WHERE id = $1',
        [userId]
      );

      const passwordMatch = await bcrypt.compare(
        currentPassword,
        userResult.rows[0].password_hash
      );

      if (!passwordMatch) {
        return res.status(401).json({
          error: 'Contraseña actual incorrecta'
        });
      }

      // Hash de la nueva contraseña
      const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
      updates.push(`password_hash = ${paramCounter++}`);
      values.push(newPasswordHash);
    }

    // Agregar user_id al final
    values.push(userId);

    // Ejecutar actualización
    const query = `
      UPDATE users 
      SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${paramCounter}
      RETURNING id, email, business_name
    `;

    const result = await db.query(query, values);

    res.json({
      message: 'Perfil actualizado exitosamente',
      user: {
        id: result.rows[0].id,
        email: result.rows[0].email,
        businessName: result.rows[0].business_name
      }
    });

  } catch (error) {
    console.error('Error en update-profile:', error);
    res.status(500).json({
      error: 'Error al actualizar perfil'
    });
  }
});

/**
 * POST /api/auth/forgot-password
 * Solicitar reset de contraseña
 * 
 * Body:
 * - email: string (requerido)
 */
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        error: 'Email requerido'
      });
    }

    // Buscar usuario
    const userResult = await db.query(
      'SELECT id FROM users WHERE email = $1 AND is_active = true',
      [email.toLowerCase()]
    );

    // Por seguridad, siempre responder con éxito incluso si el email no existe
    if (userResult.rows.length === 0) {
      return res.json({
        message: 'Si el email existe, recibirás instrucciones para resetear tu contraseña'
      });
    }

    const userId = userResult.rows[0].id;

    // Generar token de reset (válido por 1 hora)
    const resetToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hora

    // Guardar token
    await db.query(
      `INSERT INTO password_resets (user_id, token, expires_at)
       VALUES ($1, $2, $3)`,
      [userId, resetToken, expiresAt]
    );

    // TODO: Enviar email con el token
    // Por ahora, solo registrar en audit log
    await db.query(
      `INSERT INTO audit_logs (user_id, action, new_values)
       VALUES ($1, $2, $3)`,
      [userId, 'PASSWORD_RESET_REQUESTED', JSON.stringify({ token: resetToken })]
    );

    console.log('Reset token generado:', resetToken);
    console.log('Email:', email);

    res.json({
      message: 'Si el email existe, recibirás instrucciones para resetear tu contraseña',
      // SOLO PARA DESARROLLO: Remover en producción
      ...(process.env.NODE_ENV === 'development' && { resetToken })
    });

  } catch (error) {
    console.error('Error en forgot-password:', error);
    res.status(500).json({
      error: 'Error al procesar solicitud'
    });
  }
});

/**
 * POST /api/auth/reset-password
 * Resetear contraseña con token
 * 
 * Body:
 * - token: string (requerido)
 * - newPassword: string (requerido)
 */
router.post('/reset-password', async (req, res) => {
  const client = await db.connect();

  try {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res.status(400).json({
        error: 'Token y nueva contraseña son requeridos'
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        error: 'La contraseña debe tener al menos 8 caracteres'
      });
    }

    await client.query('BEGIN');

    // Buscar token válido
    const tokenResult = await client.query(
      `SELECT pr.id, pr.user_id, u.email
       FROM password_resets pr
       JOIN users u ON u.id = pr.user_id
       WHERE pr.token = $1 
         AND pr.expires_at > CURRENT_TIMESTAMP
         AND pr.used_at IS NULL`,
      [token]
    );

    if (tokenResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'Token inválido o expirado',
        code: 'INVALID_TOKEN'
      });
    }

    const { id: resetId, user_id: userId, email } = tokenResult.rows[0];

    // Hash de la nueva contraseña
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    // Actualizar contraseña
    await client.query(
      'UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [passwordHash, userId]
    );

    // Marcar token como usado
    await client.query(
      'UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = $1',
      [resetId]
    );

    // Invalidar remember tokens
    await client.query(
      'UPDATE users SET remember_token = NULL WHERE id = $1',
      [userId]
    );

    // Registrar en audit log
    await client.query(
      `INSERT INTO audit_logs (user_id, action)
       VALUES ($1, $2)`,
      [userId, 'PASSWORD_RESET_COMPLETED']
    );

    await client.query('COMMIT');

    res.json({
      message: 'Contraseña actualizada exitosamente'
    });

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error en reset-password:', error);
    res.status(500).json({
      error: 'Error al resetear contraseña'
    });
  } finally {
    client.release();
  }
});

module.exports = router;
