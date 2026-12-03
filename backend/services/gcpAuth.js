/**
 * ============================================
 * GCP CLOUD RUN OIDC ID TOKEN CLIENT
 * ============================================
 * Generates RS256 service-account JWT assertions and exchanges them for
 * Google Cloud Run OIDC ID tokens using Node built-in crypto + fetch.
 * Zero external dependencies.
 */

const crypto = require('crypto');
const fs = require('fs');

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TOKEN_EXCHANGE_TIMEOUT_MS = 5000;
const REFRESH_BUFFER_SECONDS = 120;

const tokenCache = new Map();
const inflightRequests = new Map();

const base64UrlEncode = (input) => {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
};

const createUnavailableError = () => {
  const err = new Error('Servicio de IA temporalmente no disponible');
  err.statusCode = 503;
  err.code = 'AI_SERVICE_UNAVAILABLE';
  return err;
};

const normalizeAudience = (targetAudience) => {
  const raw = String(targetAudience || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return raw.replace(/\/+$/, '');
  }
};

const parseServiceAccountJson = (raw) => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  const candidates = [trimmed];
  if (!trimmed.startsWith('{')) {
    try {
      candidates.push(Buffer.from(trimmed, 'base64').toString('utf8'));
    } catch {
      // Ignore base64 decode failure
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Try next candidate
    }
  }

  throw createUnavailableError();
};

const loadServiceAccountCredentials = () => {
  const rawJson = process.env.GCP_SERVICE_ACCOUNT_JSON;
  const keyPath = process.env.GCP_SERVICE_ACCOUNT_KEY_PATH;

  if (rawJson && rawJson.trim() !== '') {
    const creds = parseServiceAccountJson(rawJson);
    if (!creds?.client_email || !creds?.private_key) {
      throw createUnavailableError();
    }
    return creds;
  }

  if (keyPath && keyPath.trim() !== '') {
    try {
      const fileContent = fs.readFileSync(keyPath.trim(), 'utf8');
      const creds = parseServiceAccountJson(fileContent);
      if (!creds?.client_email || !creds?.private_key) {
        throw createUnavailableError();
      }
      return creds;
    } catch {
      throw createUnavailableError();
    }
  }

  return null;
};

const decodeJwtExp = (token) => {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson);
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
};

const buildSignedJwtAssertion = (creds, targetAudience, nowSec) => {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      sub: creds.client_email,
      aud: GOOGLE_TOKEN_URL,
      target_audience: targetAudience,
      iat: nowSec,
      exp: nowSec + 3600
    })
  );

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(creds.private_key);
  return `${signingInput}.${base64UrlEncode(signature)}`;
};

const exchangeAssertionForIdToken = async (creds, targetAudience) => {
  const nowSec = Math.floor(Date.now() / 1000);
  let assertion;
  try {
    assertion = buildSignedJwtAssertion(creds, targetAudience, nowSec);
  } catch {
    throw createUnavailableError();
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TOKEN_EXCHANGE_TIMEOUT_MS);

  try {
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    });

    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: body.toString(),
      signal: controller.signal
    });

    if (!response.ok) {
      throw createUnavailableError();
    }

    const data = await response.json();
    if (!data || typeof data.id_token !== 'string' || !data.id_token) {
      throw createUnavailableError();
    }

    const expSec = decodeJwtExp(data.id_token) || nowSec + 3600;
    tokenCache.set(targetAudience, {
      token: data.id_token,
      expSec
    });

    return data.id_token;
  } catch (err) {
    if (err.code === 'AI_SERVICE_UNAVAILABLE') {
      throw err;
    }
    throw createUnavailableError();
  } finally {
    clearTimeout(timeout);
  }
};

/**
 * Obtain a cached or freshly-exchanged Cloud Run OIDC ID token.
 * Returns null if no GCP credentials are configured and REQUIRE_GCP_IAM_AUTH !== 'true'.
 * Throws a 503 AI_SERVICE_UNAVAILABLE error if credentials fail or are required but absent.
 */
async function getCloudRunIdToken(targetAudience) {
  const audience = normalizeAudience(targetAudience);
  const requireIamAuth = process.env.REQUIRE_GCP_IAM_AUTH === 'true';

  const creds = loadServiceAccountCredentials();
  if (!creds) {
    if (requireIamAuth) {
      throw createUnavailableError();
    }
    return null;
  }

  if (!audience) {
    throw createUnavailableError();
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const cached = tokenCache.get(audience);
  if (cached && cached.expSec - REFRESH_BUFFER_SECONDS > nowSec) {
    return cached.token;
  }

  if (inflightRequests.has(audience)) {
    return inflightRequests.get(audience);
  }

  const promise = exchangeAssertionForIdToken(creds, audience).finally(() => {
    inflightRequests.delete(audience);
  });
  inflightRequests.set(audience, promise);

  return promise;
}

function clearTokenCache() {
  tokenCache.clear();
  inflightRequests.clear();
}

module.exports = {
  getCloudRunIdToken,
  clearTokenCache,
  normalizeAudience
};
