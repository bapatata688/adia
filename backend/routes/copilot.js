/**
 * ============================================
 * ADIA v2.5 AGENTIC COPILOT GATEWAY ROUTES
 * ============================================
 * - Manages tenant business_profiles in PostgreSQL (WHERE user_id = $1)
 * - Proxies /chat and /sync-knowledge to the Python FastAPI AI service
 * - Injects server-verified req.user.id + X-Internal-Auth (never trusts client user_id)
 */

const express = require('express');
const db = require('../config/database');
const { getCloudRunIdToken, clearTokenCache } = require('../services/gcpAuth');
const {
  copilotChatBurstLimiter,
  copilotChatDailyLimiter,
  copilotSyncLimiter,
  copilotProfileLimiter
} = require('../middleware/rateLimit');

const router = express.Router();

const getAiServiceUrl = () => (process.env.AI_SERVICE_URL || '').trim().replace(/\/+$/, '');
const getInternalSecret = () => process.env.INTERNAL_SERVICE_SECRET || '';
const getAiTimeoutMs = () => Number(process.env.AI_REQUEST_TIMEOUT_MS) || 55000;

const sanitizeUpstreamMessage = (parsed, fallback) => {
  const raw = parsed && (parsed.detail || parsed.error || parsed.message);
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) return fallback;
  if (
    /https?:\/\/|bearer\s+|internal_service_secret|private_key|-----begin|aiza[0-9a-z_-]{10,}|traceback|at\s+\S+\s+\(/i.test(
      trimmed
    )
  ) {
    return fallback;
  }
  return trimmed;
};

async function forwardToAiService(path, payload) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) {
    const err = new Error('Servicio de IA temporalmente no disponible');
    err.statusCode = 503;
    err.code = 'AI_SERVICE_UNAVAILABLE';
    throw err;
  }

  const secret = getInternalSecret();
  if (!secret) {
    const err = new Error('Servicio de IA temporalmente no disponible');
    err.statusCode = 503;
    err.code = 'AI_SERVICE_UNAVAILABLE';
    throw err;
  }

  const idToken = await getCloudRunIdToken(baseUrl);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), getAiTimeoutMs());

  try {
    const headers = {
      'Content-Type': 'application/json',
      'X-Internal-Auth': secret
    };
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }

    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const text = await response.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { error: 'Invalid AI service response' };
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        clearTokenCache();
        const err = new Error('Servicio de IA temporalmente no disponible');
        err.statusCode = 503;
        err.code = 'AI_SERVICE_UNAVAILABLE';
        throw err;
      }

      if (response.status === 429) {
        const err = new Error(
          sanitizeUpstreamMessage(
            parsed,
            'Límite de solicitudes del servicio de IA alcanzado. Intenta de nuevo en un momento.'
          )
        );
        err.statusCode = 429;
        err.code = 'AI_RATE_LIMIT_EXCEEDED';
        const retryAfterHeader = response.headers?.get?.('retry-after');
        if (retryAfterHeader) {
          err.retryAfter = retryAfterHeader;
        }
        throw err;
      }

      if (response.status === 503) {
        const rawDetail = String((parsed && (parsed.detail || parsed.error)) || '');
        const isBudget =
          parsed?.code === 'AI_BUDGET_EXCEEDED' ||
          /budget|presupuesto|cost\s*cap|monthly/i.test(rawDetail);
        const err = new Error(
          sanitizeUpstreamMessage(
            parsed,
            'Servicio de IA temporalmente no disponible por límite operativo'
          )
        );
        err.statusCode = 503;
        err.code = isBudget ? 'AI_BUDGET_EXCEEDED' : 'AI_SERVICE_UNAVAILABLE';
        throw err;
      }

      if (response.status === 504) {
        const err = new Error('El servicio de IA tardó demasiado en responder');
        err.statusCode = 504;
        err.code = 'AI_SERVICE_TIMEOUT';
        throw err;
      }

      const status = response.status >= 500 ? 503 : response.status;
      const err = new Error(
        sanitizeUpstreamMessage(parsed, 'Error al comunicarse con el servicio de IA')
      );
      err.statusCode = status;
      err.code = status === 503 ? 'AI_SERVICE_UNAVAILABLE' : 'AI_SERVICE_ERROR';
      throw err;
    }

    return parsed;
  } catch (error) {
    if (error.name === 'AbortError') {
      const err = new Error('El servicio de IA tardó demasiado en responder');
      err.statusCode = 504;
      err.code = 'AI_SERVICE_TIMEOUT';
      throw err;
    }
    if (error.statusCode) {
      throw error;
    }
    const err = new Error('Servicio de IA temporalmente no disponible');
    err.statusCode = 503;
    err.code = 'AI_SERVICE_UNAVAILABLE';
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

router.get('/profile', copilotProfileLimiter, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT u.business_name,
              COALESCE(bp.industry, '') AS industry,
              COALESCE(bp.description, '') AS description,
              COALESCE(bp.operating_hours, '') AS operating_hours,
              COALESCE(bp.policies, '') AS policies,
              COALESCE(bp.notes, '') AS notes,
              bp.updated_at
       FROM users u
       LEFT JOIN business_profiles bp ON bp.user_id = u.id
       WHERE u.id = $1`,
      [req.user.id]
    );

    return res.json({
      success: true,
      data: result.rows[0] || {
        business_name: req.user.businessName || req.user.business_name || '',
        industry: '',
        description: '',
        operating_hours: '',
        policies: '',
        notes: ''
      }
    });
  } catch (error) {
    console.error('Error getting business profile:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Error al obtener perfil del negocio'
    });
  }
});

router.put('/profile', copilotProfileLimiter, async (req, res) => {
  try {
    const industry = String(req.body.industry || '').trim().slice(0, 150);
    const description = String(req.body.description || '').trim().slice(0, 4000);
    const operatingHours = String(req.body.operating_hours || '').trim().slice(0, 255);
    const policies = String(req.body.policies || '').trim().slice(0, 4000);
    const notes = String(req.body.notes || '').trim().slice(0, 4000);

    const result = await db.query(
      `INSERT INTO business_profiles (user_id, industry, description, operating_hours, policies, notes)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id)
       DO UPDATE SET
         industry = EXCLUDED.industry,
         description = EXCLUDED.description,
         operating_hours = EXCLUDED.operating_hours,
         policies = EXCLUDED.policies,
         notes = EXCLUDED.notes,
         updated_at = NOW()
       RETURNING user_id, industry, description, operating_hours, policies, notes, updated_at`,
      [req.user.id, industry, description, operatingHours, policies, notes]
    );

    return res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    console.error('Error saving business profile:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Error al guardar perfil del negocio'
    });
  }
});

router.post('/sync-knowledge', copilotSyncLimiter, async (req, res) => {
  try {
    const syncRes = await forwardToAiService('/v1/index', {
      user_id: req.user.id
    });
    return res.json({
      success: true,
      data: syncRes
    });
  } catch (error) {
    const status = error.statusCode || 502;
    if (error.retryAfter) {
      res.setHeader('Retry-After', String(error.retryAfter));
    }
    return res.status(status).json({
      success: false,
      error: error.message || 'No se pudo sincronizar la base vectorial',
      code: error.code || 'AI_SYNC_FAILED'
    });
  }
});

router.post('/chat', copilotChatBurstLimiter, copilotChatDailyLimiter, async (req, res) => {
  try {
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (!message || message.length > 2000) {
      return res.status(400).json({
        success: false,
        error: 'El mensaje debe tener entre 1 y 2000 caracteres'
      });
    }

    const language = req.body.language === 'en' ? 'en' : 'es';
    const history = Array.isArray(req.body.history)
      ? req.body.history
          .filter(
            (m) =>
              m &&
              (m.role === 'user' || m.role === 'assistant') &&
              typeof m.content === 'string' &&
              m.content.trim().length > 0
          )
          .slice(-10)
          .map((m) => ({
            role: m.role,
            content: m.content.trim().slice(0, 2000)
          }))
      : [];

    // Always inject req.user.id server-side (ignoring any client-supplied user_id)
    const aiResponse = await forwardToAiService('/v1/chat', {
      user_id: req.user.id,
      business_name: req.user.businessName || req.user.business_name || 'ADIA Business',
      message,
      language,
      history
    });

    return res.json({
      success: true,
      data: aiResponse
    });
  } catch (error) {
    const status = error.statusCode || 502;
    if (error.retryAfter) {
      res.setHeader('Retry-After', String(error.retryAfter));
    }
    return res.status(status).json({
      success: false,
      error: error.message || 'No se pudo procesar la consulta en ADIA Copilot',
      code: error.code || 'AI_CHAT_FAILED'
    });
  }
});

module.exports = router;
