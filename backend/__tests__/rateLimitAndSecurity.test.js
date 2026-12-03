process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-key-for-adia-jest-suite';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

jest.mock('../config/database', () => ({
  query: jest.fn(),
  connect: jest.fn(),
  getClient: jest.fn(),
  end: jest.fn().mockResolvedValue(undefined),
  pool: { connect: jest.fn(), end: jest.fn() }
}));

const db = require('../config/database');
const app = require('../server');
const { generateAccessToken } = require('../middleware/auth');
const { createRateLimiter, clearAllRateLimits } = require('../middleware/rateLimit');
const { getCloudRunIdToken, clearTokenCache } = require('../services/gcpAuth');

const mockAuthUser = (userId = 1, email = 'tenant@adia.app') => ({
  rows: [
    {
      id: userId,
      email,
      business_name: `Negocio ${userId}`,
      is_active: true,
      trial_ends_at: new Date(Date.now() + 86400000).toISOString()
    }
  ]
});

const createDummyJwt = (expSec) => {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', exp: expSec })).toString(
    'base64url'
  );
  return `${header}.${payload}.sig`;
};

describe('ADIA Rate Limiting, Payload Bounds & GCP OIDC Security', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    clearAllRateLimits();
    clearTokenCache();
    global.fetch = jest.fn();

    delete process.env.RATE_LIMIT_GLOBAL_MAX;
    delete process.env.AUTH_IP_RATE_LIMIT_MAX;
    delete process.env.AUTH_SENSITIVE_IP_RATE_LIMIT_MAX;
    delete process.env.RATE_LIMIT_API_MAX;
    delete process.env.COPILOT_CHAT_RATE_LIMIT_MAX;
    delete process.env.COPILOT_CHAT_DAILY_LIMIT;
    delete process.env.COPILOT_SYNC_RATE_LIMIT_MAX;
    delete process.env.COPILOT_PROFILE_RATE_LIMIT_MAX;
    delete process.env.GCP_SERVICE_ACCOUNT_JSON;
    delete process.env.GCP_SERVICE_ACCOUNT_KEY_PATH;
    delete process.env.REQUIRE_GCP_IAM_AUTH;

    process.env.AI_SERVICE_URL = 'https://adia-ai-service-xyz-uc.a.run.app';
    process.env.INTERNAL_SERVICE_SECRET = 'internal-test-secret-32-chars-ok';
  });

  afterAll(() => {
    global.fetch = originalFetch;
    process.env = originalEnv;
  });

  test('disables x-powered-by header and rejects JSON payloads > 100kb with 413', async () => {
    const okRes = await request(app).get('/');
    expect(okRes.headers['x-powered-by']).toBeUndefined();

    const oversizedBody = { email: 'a@b.com', pad: 'x'.repeat(120 * 1024) };
    const largeRes = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://adia-iota.vercel.app')
      .send(oversizedBody);

    expect(largeRes.status).toBe(413);
    expect(largeRes.headers['access-control-allow-origin']).toBe('https://adia-iota.vercel.app');
  });

  test('global /api rate limiter returns 429 with rate-limit headers and retains CORS headers', async () => {
    process.env.RATE_LIMIT_GLOBAL_MAX = '3';
    const token = generateAccessToken(1, 'tenant@adia.app');

    for (let i = 0; i < 3; i += 1) {
      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({
          rows: [
            {
              id: 1,
              email: 'tenant@adia.app',
              business_name: 'Negocio 1',
              created_at: new Date().toISOString(),
              last_login_at: new Date().toISOString(),
              trial_ends_at: new Date(Date.now() + 86400000).toISOString(),
              is_active: true
            }
          ]
        });
      const res = await request(app)
        .get('/api/auth/me')
        .set('Origin', 'https://adia-iota.vercel.app')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.headers['x-ratelimit-limit']).toBe('3');
      expect(res.headers['x-ratelimit-remaining']).toBe(String(2 - i));
    }

    const blocked = await request(app)
      .get('/api/auth/me')
      .set('Origin', 'https://adia-iota.vercel.app')
      .set('Authorization', `Bearer ${token}`);

    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(blocked.headers['x-ratelimit-limit']).toBe('3');
    expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(blocked.headers['access-control-allow-origin']).toBe('https://adia-iota.vercel.app');
  });

  test('createRateLimiter enforces bounded Map capacity (evicts oldest entries)', () => {
    const limiter = createRateLimiter({
      name: 'bounded-test',
      max: 5,
      windowMs: 60000,
      maxEntries: 3,
      keyGenerator: (req) => req.key
    });

    const makeRes = () => ({
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
      status() {
        return { json: () => {} };
      }
    });

    for (const k of ['k1', 'k2', 'k3', 'k4', 'k5']) {
      limiter({ key: k }, makeRes(), () => {});
    }

    expect(limiter._store.size).toBe(3);
    expect(limiter._store.has('bounded-test:k1')).toBe(false);
    expect(limiter._store.has('bounded-test:k5')).toBe(true);
  });

  test('per-IP auth limiter blocks email-rotation attacks on /api/auth/login', async () => {
    process.env.AUTH_IP_RATE_LIMIT_MAX = '4';

    for (let i = 0; i < 4; i += 1) {
      db.query.mockResolvedValueOnce({ rows: [] });
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: `victim${i}@adia.app`, password: 'WrongPassword123' });
      expect(res.status).toBe(401);
    }

    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ email: 'victim999@adia.app', password: 'WrongPassword123' });

    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  test('/api/auth/refresh and /api/auth/reset-password enforce per-IP rate limits (10/15m)', async () => {
    process.env.AUTH_SENSITIVE_IP_RATE_LIMIT_MAX = '2';

    for (let i = 0; i < 2; i += 1) {
      const res = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: 'invalid-token' });
      expect(res.status).toBe(401);
    }

    const refreshBlocked = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: 'invalid-token' });
    expect(refreshBlocked.status).toBe(429);

    clearAllRateLimits();
    process.env.AUTH_SENSITIVE_IP_RATE_LIMIT_MAX = '2';

    for (let i = 0; i < 2; i += 1) {
      const mockClient = {
        query: jest
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // SELECT token
          .mockResolvedValueOnce({}), // ROLLBACK
        release: jest.fn()
      };
      db.connect.mockResolvedValueOnce(mockClient);

      const res = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: 'bad-token', newPassword: 'NewPassword123' });
      expect(res.status).toBe(400);
    }

    const resetBlocked = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: 'bad-token', newPassword: 'NewPassword123' });
    expect(resetBlocked.status).toBe(429);
  });

  test('tenant OLTP rate limiter scopes limits per authenticated user', async () => {
    process.env.RATE_LIMIT_API_MAX = '2';
    const tokenUser1 = generateAccessToken(1, 'u1@adia.app');
    const tokenUser2 = generateAccessToken(2, 'u2@adia.app');

    for (let i = 0; i < 2; i += 1) {
      db.query.mockResolvedValueOnce(mockAuthUser(1)).mockResolvedValueOnce({ rows: [] });
      const res = await request(app)
        .get('/api/products')
        .set('Authorization', `Bearer ${tokenUser1}`);
      expect(res.status).toBe(200);
    }

    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const user1Blocked = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokenUser1}`);
    expect(user1Blocked.status).toBe(429);

    // User 2 is unaffected
    db.query.mockResolvedValueOnce(mockAuthUser(2)).mockResolvedValueOnce({ rows: [] });
    const user2Ok = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokenUser2}`);
    expect(user2Ok.status).toBe(200);
  });

  test('Copilot burst, daily, and sync rate limits enforce per-user quotas', async () => {
    process.env.COPILOT_CHAT_RATE_LIMIT_MAX = '2';
    process.env.COPILOT_CHAT_DAILY_LIMIT = '3';
    process.env.COPILOT_SYNC_RATE_LIMIT_MAX = '1';

    const token = generateAccessToken(7, 'tenant7@adia.app');
    const okAiResponse = () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ answer: 'ok', chunks_indexed: 2 })
    });

    // Burst limit = 2
    for (let i = 0; i < 2; i += 1) {
      db.query.mockResolvedValueOnce(mockAuthUser(7));
      global.fetch.mockResolvedValueOnce(okAiResponse());
      const res = await request(app)
        .post('/api/copilot/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'Hola' });
      expect(res.status).toBe(200);
    }

    db.query.mockResolvedValueOnce(mockAuthUser(7));
    const burstBlocked = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Hola' });
    expect(burstBlocked.status).toBe(429);

    // Daily limit = 3 when burst limit is high
    clearAllRateLimits();
    process.env.COPILOT_CHAT_RATE_LIMIT_MAX = '10';
    process.env.COPILOT_CHAT_DAILY_LIMIT = '2';

    for (let i = 0; i < 2; i += 1) {
      db.query.mockResolvedValueOnce(mockAuthUser(7));
      global.fetch.mockResolvedValueOnce(okAiResponse());
      const res = await request(app)
        .post('/api/copilot/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'Ventas hoy' });
      expect(res.status).toBe(200);
    }

    db.query.mockResolvedValueOnce(mockAuthUser(7));
    const dailyBlocked = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Ventas hoy' });
    expect(dailyBlocked.status).toBe(429);

    // Sync limit = 1
    db.query.mockResolvedValueOnce(mockAuthUser(7));
    global.fetch.mockResolvedValueOnce(okAiResponse());
    const syncOk = await request(app)
      .post('/api/copilot/sync-knowledge')
      .set('Authorization', `Bearer ${token}`);
    expect(syncOk.status).toBe(200);

    db.query.mockResolvedValueOnce(mockAuthUser(7));
    const syncBlocked = await request(app)
      .post('/api/copilot/sync-knowledge')
      .set('Authorization', `Bearer ${token}`);
    expect(syncBlocked.status).toBe(429);
  });

  test('gcpAuth exchanges RS256 JWT for OIDC id_token, caches single-flight, and supports base64/file keys', async () => {
    const saJson = JSON.stringify({
      client_email: 'adia-backend-invoker@adia-dev.iam.gserviceaccount.com',
      private_key: privateKey
    });
    process.env.GCP_SERVICE_ACCOUNT_JSON = Buffer.from(saJson, 'utf8').toString('base64');

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const expectedIdToken = createDummyJwt(futureExp);

    global.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id_token: expectedIdToken })
    });

    // Concurrent calls should trigger only one OAuth exchange
    const [t1, t2] = await Promise.all([
      getCloudRunIdToken('https://adia-ai-service-xyz-uc.a.run.app/v1/chat'),
      getCloudRunIdToken('https://adia-ai-service-xyz-uc.a.run.app/v1/index')
    ]);

    expect(t1).toBe(expectedIdToken);
    expect(t2).toBe(expectedIdToken);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    const [tokenUrl, fetchOpts] = global.fetch.mock.calls[0];
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token');
    const params = new URLSearchParams(fetchOpts.body);
    expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');

    const assertion = params.get('assertion');
    const [, payloadB64] = assertion.split('.');
    const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    expect(claims.iss).toBe('adia-backend-invoker@adia-dev.iam.gserviceaccount.com');
    expect(claims.target_audience).toBe('https://adia-ai-service-xyz-uc.a.run.app');

    // Subsequent call uses cache
    const t3 = await getCloudRunIdToken('https://adia-ai-service-xyz-uc.a.run.app');
    expect(t3).toBe(expectedIdToken);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Key path support
    clearTokenCache();
    delete process.env.GCP_SERVICE_ACCOUNT_JSON;
    const tmpKeyPath = path.join(os.tmpdir(), `adia-test-sa-${Date.now()}.json`);
    fs.writeFileSync(tmpKeyPath, saJson, 'utf8');
    process.env.GCP_SERVICE_ACCOUNT_KEY_PATH = tmpKeyPath;

    const refreshedToken = createDummyJwt(futureExp + 60);
    global.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id_token: refreshedToken })
    });

    try {
      const t4 = await getCloudRunIdToken('https://adia-ai-service-xyz-uc.a.run.app');
      expect(t4).toBe(refreshedToken);
    } finally {
      fs.unlinkSync(tmpKeyPath);
    }
  });

  test('gcpAuth fails closed (503 AI_SERVICE_UNAVAILABLE) when REQUIRE_GCP_IAM_AUTH=true and credentials missing or exchange fails', async () => {
    process.env.REQUIRE_GCP_IAM_AUTH = 'true';
    await expect(
      getCloudRunIdToken('https://adia-ai-service-xyz-uc.a.run.app')
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_SERVICE_UNAVAILABLE'
    });

    // Also fails safely on OAuth timeout / network error
    process.env.GCP_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: 'adia-backend-invoker@adia-dev.iam.gserviceaccount.com',
      private_key: privateKey
    });
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    global.fetch.mockRejectedValueOnce(abortErr);

    await expect(
      getCloudRunIdToken('https://adia-ai-service-xyz-uc.a.run.app')
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_SERVICE_UNAVAILABLE'
    });
  });

  test('Copilot attaches Bearer OIDC token, clears cache on 401/403, and sanitizes 429/503/504 errors', async () => {
    process.env.GCP_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: 'adia-backend-invoker@adia-dev.iam.gserviceaccount.com',
      private_key: privateKey
    });

    const token = generateAccessToken(7, 'tenant7@adia.app');
    const idToken1 = createDummyJwt(Math.floor(Date.now() / 1000) + 3600);
    const idToken2 = createDummyJwt(Math.floor(Date.now() / 1000) + 3600);

    // 1. Upstream 403 -> clears cached OIDC token and returns sanitized 503
    db.query.mockResolvedValueOnce(mockAuthUser(7));
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id_token: idToken1 })
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        text: async () =>
          JSON.stringify({ detail: 'Invalid token for https://adia-ai-service-xyz-uc.a.run.app Bearer secret' })
      });

    const res403 = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Hola' });

    expect(res403.status).toBe(503);
    expect(res403.body.code).toBe('AI_SERVICE_UNAVAILABLE');
    expect(JSON.stringify(res403.body)).not.toContain('adia-ai-service-xyz');
    expect(JSON.stringify(res403.body)).not.toContain(idToken1);

    // Next call must re-fetch a fresh OIDC token (proving clearTokenCache() ran)
    db.query.mockResolvedValueOnce(mockAuthUser(7));
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id_token: idToken2 })
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: { get: (h) => (h.toLowerCase() === 'retry-after' ? '45' : null) },
        text: async () => JSON.stringify({ detail: 'Daily quota reached' })
      });

    const res429 = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Hola' });

    expect(res429.status).toBe(429);
    expect(res429.body.code).toBe('AI_RATE_LIMIT_EXCEEDED');
    expect(res429.headers['retry-after']).toBe('45');

    // Verify Authorization Bearer was sent to AI service
    const aiCallOpts = global.fetch.mock.calls[3][1];
    expect(aiCallOpts.headers.Authorization).toBe(`Bearer ${idToken2}`);
    expect(aiCallOpts.headers['X-Internal-Auth']).toBe('internal-test-secret-32-chars-ok');

    // 3. Upstream 503 budget exceeded
    db.query.mockResolvedValueOnce(mockAuthUser(7));
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ detail: 'Monthly budget cap reached' })
    });

    const res503 = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Hola' });

    expect(res503.status).toBe(503);
    expect(res503.body.code).toBe('AI_BUDGET_EXCEEDED');

    // 4. Upstream AbortError -> 504 AI_SERVICE_TIMEOUT
    db.query.mockResolvedValueOnce(mockAuthUser(7));
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    global.fetch.mockRejectedValueOnce(abortErr);

    const res504 = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Hola' });

    expect(res504.status).toBe(504);
    expect(res504.body.code).toBe('AI_SERVICE_TIMEOUT');
  });
});
