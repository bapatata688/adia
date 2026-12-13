process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-key-for-adia-jest-suite';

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
const { clearAllRateLimits } = require('../middleware/rateLimit');
const { clearTokenCache } = require('../services/gcpAuth');
const { resolveRequestLang, tBackend, isValidDateString } = require('../utils/i18n');

const mockAuthUser = (userId = 1) => ({
  rows: [
    {
      id: userId,
      email: 'demo@adia.app',
      business_name: 'Negocio Demo',
      is_active: true,
      trial_ends_at: new Date(Date.now() + 86400000).toISOString()
    }
  ]
});

describe('ADIA Backend Bilingual i18n & Bug Fixes (M1)', () => {
  const token = generateAccessToken(1, 'demo@adia.app');
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    clearAllRateLimits();
    clearTokenCache();
    global.fetch = jest.fn();
    delete process.env.RATE_LIMIT_GLOBAL_MAX;
    delete process.env.REQUIRE_GCP_IAM_AUTH;
    process.env.AI_SERVICE_URL = 'https://adia-ai.example.run.app';
    process.env.INTERNAL_SERVICE_SECRET = 'internal-test-secret-32-chars-ok';
  });

  afterAll(() => {
    global.fetch = originalFetch;
    process.env = originalEnv;
  });

  describe('utils/i18n helpers', () => {
    test('resolveRequestLang defaults to es and negotiates en only from explicit en subtag', () => {
      expect(resolveRequestLang()).toBe('es');
      expect(resolveRequestLang({ headers: {} })).toBe('es');
      expect(resolveRequestLang({ headers: { 'accept-language': 'es-SV,es;q=0.9,en;q=0.8' } })).toBe('es');
      expect(resolveRequestLang({ headers: { 'accept-language': 'fr-FR,en;q=0.8' } })).toBe('es');
      expect(resolveRequestLang({ headers: { 'accept-language': 'en' } })).toBe('en');
      expect(resolveRequestLang({ headers: { 'accept-language': 'en-US,en;q=0.9,es;q=0.8' } })).toBe('en');
      expect(resolveRequestLang({ query: { lang: 'en' }, headers: { 'accept-language': 'es' } })).toBe('en');
      expect(resolveRequestLang({ query: { lang: 'es' }, headers: { 'accept-language': 'en-US' } })).toBe('es');
      expect(resolveRequestLang({ body: { language: 'en' }, headers: { 'accept-language': 'es' } })).toBe('en');
    });

    test('isValidDateString rejects impossible calendar dates and accepts valid leap dates', () => {
      expect(isValidDateString('2026-02-31')).toBe(false);
      expect(isValidDateString('2026-02-29')).toBe(false);
      expect(isValidDateString('2024-02-29')).toBe(true);
      expect(isValidDateString('2026-13-01')).toBe(false);
      expect(isValidDateString('2026-00-10')).toBe(false);
      expect(isValidDateString('2026-11-30')).toBe(true);
      expect(isValidDateString('not-a-date')).toBe(false);
      expect(isValidDateString(undefined)).toBe(false);
    });

    test('tBackend interpolates parameters and falls back cleanly', () => {
      expect(tBackend('en', 'openDays.batchUpdated', { count: 4 })).toBe('4 days updated');
      expect(tBackend('es', 'openDays.batchUpdated', { count: 4 })).toBe('4 días actualizados');
    });
  });

  describe('Accept-Language negotiation across middleware & routes', () => {
    test('auth middleware and 404 handler localize error messages in EN and default ES', async () => {
      const noTokenEs = await request(app).get('/api/products');
      expect(noTokenEs.status).toBe(401);
      expect(noTokenEs.body.code).toBe('NO_TOKEN');
      expect(noTokenEs.body.error).toBe('Token de autenticación requerido');

      const noTokenEn = await request(app)
        .get('/api/products')
        .set('Accept-Language', 'en-US,en;q=0.9');
      expect(noTokenEn.status).toBe(401);
      expect(noTokenEn.body.code).toBe('NO_TOKEN');
      expect(noTokenEn.body.error).toBe('Authentication token required');

      const notFoundEs = await request(app).get('/api/nonexistent-route');
      expect(notFoundEs.status).toBe(404);
      expect(notFoundEs.body.error).toBe('Ruta no encontrada');

      const notFoundEn = await request(app)
        .get('/api/nonexistent-route')
        .set('Accept-Language', 'en');
      expect(notFoundEn.status).toBe(404);
      expect(notFoundEn.body.error).toBe('Route not found');
    });

    test('rate limiter resolves 429 message per request according to Accept-Language', async () => {
      process.env.RATE_LIMIT_GLOBAL_MAX = '1';

      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({ rows: [{ id: 1, email: 'demo@adia.app', business_name: 'Demo', is_active: true }] });
      await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);

      const blockedEn = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'en-US');
      expect(blockedEn.status).toBe(429);
      expect(blockedEn.body.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(blockedEn.body.error).toBe('Too many requests from this IP. Please try again shortly.');

      const blockedEs = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'es-SV');
      expect(blockedEs.status).toBe(429);
      expect(blockedEs.body.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(blockedEs.body.error).toBe('Demasiadas solicitudes desde esta IP. Intenta de nuevo en un momento.');
    });
  });

  describe('BUG-02: Invalid calendar dates return HTTP 400 instead of DB 500', () => {
    test('rejects 2026-02-31 with 400 in orders, reports, and openDays without hitting DB', async () => {
      const checks = [
        () => request(app).get('/api/orders?date=2026-02-31').set('Authorization', `Bearer ${token}`),
        () =>
          request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ business_day: '2026-02-31', items: [{ product_id: 1, quantity: 1 }] }),
        () =>
          request(app)
            .put('/api/orders/1')
            .set('Authorization', `Bearer ${token}`)
            .send({ business_day: '2026-02-31', items: [{ product_id: 1, quantity: 1 }] }),
        () => request(app).get('/api/reports/daily/2026-02-31').set('Authorization', `Bearer ${token}`),
        () => request(app).get('/api/reports/daily/2026-02-31/export').set('Authorization', `Bearer ${token}`),
        () =>
          request(app)
            .get('/api/reports/summary?start_date=2026-02-31')
            .set('Authorization', `Bearer ${token}`),
        () => request(app).get('/api/open-days/2026-02-31').set('Authorization', `Bearer ${token}`),
        () =>
          request(app)
            .put('/api/open-days/2026-02-31')
            .set('Authorization', `Bearer ${token}`)
            .send({ is_open: false }),
        () =>
          request(app)
            .post('/api/open-days')
            .set('Authorization', `Bearer ${token}`)
            .send({ dates: [{ date: '2026-02-31', is_open: false }] })
      ];

      for (const runCheck of checks) {
        db.query.mockReset();
        db.connect.mockReset();
        db.query.mockResolvedValueOnce(mockAuthUser(1));
        db.connect.mockResolvedValueOnce({ query: jest.fn(), release: jest.fn() });

        const res = await runCheck();
        expect(res.status).toBe(400);
        // Only the requireAuth query ran; no route SQL query ran
        expect(db.query).toHaveBeenCalledTimes(1);
      }
    });

    test('localizes invalid date error message in EN', async () => {
      db.query.mockResolvedValueOnce(mockAuthUser(1));
      const res = await request(app)
        .get('/api/reports/daily/2026-02-31')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'en');

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Invalid date format (use YYYY-MM-DD)');
    });
  });

  describe('BUG-03: PUT /api/auth/update-profile empty businessName & newPassword safety', () => {
    test('rejects { businessName: "" } with businessName length validation instead of missing-fields error', async () => {
      db.query.mockResolvedValueOnce(mockAuthUser(1));

      const res = await request(app)
        .put('/api/auth/update-profile')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'en')
        .send({ businessName: '' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Business name must be at least 2 characters');
    });

    test('allows { businessName: "Valid Name", newPassword: "" } without triggering password validation', async () => {
      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({
          rows: [{ id: 1, email: 'demo@adia.app', business_name: 'Valid Name' }]
        })
        .mockResolvedValueOnce({ rows: [] });

      const res = await request(app)
        .put('/api/auth/update-profile')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'en')
        .send({ businessName: 'Valid Name', newPassword: '' });

      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Profile updated successfully');
      expect(res.body.user.businessName).toBe('Valid Name');
    });

    test('rejects { newPassword: "" } cleanly with 400 when no valid field is provided', async () => {
      db.query.mockResolvedValueOnce(mockAuthUser(1));

      const res = await request(app)
        .put('/api/auth/update-profile')
        .set('Authorization', `Bearer ${token}`)
        .send({ newPassword: '' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Debe proporcionar al menos un campo para actualizar');
    });
  });

  describe('GET /api/reports/daily/:date/export EN/ES localization', () => {
    const sampleRows = [
      {
        order_id: 12,
        business_day: new Date('2026-11-30T00:00:00Z'),
        product_name: 'Pupusa Queso',
        quantity: 2,
        unit_price: '0.80',
        line_total: '1.60',
        is_delivery: true,
        delivery_cost: '1.50',
        order_total: '3.10',
        created_at: new Date('2026-11-30T14:00:00Z')
      }
    ];

    test('exports English headers, Yes/No, DAILY SUMMARY, and sales_ filename when ?lang=en', async () => {
      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({ rows: sampleRows });

      const res = await request(app)
        .get('/api/reports/daily/2026-11-30/export?lang=en')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename=sales_2026-11-30.csv');
      expect(res.text).toContain('Date,Order,Product,Quantity,Unit Price,Subtotal,Delivery,Delivery Fee,Order Total');
      expect(res.text).toContain('0.80,1.60,Yes,1.50,3.10');
      expect(res.text).toContain('DAILY SUMMARY\nTotal orders:,1\nTotal sales:,$3.10');
    });

    test('exports English CSV when Accept-Language: en is sent', async () => {
      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({ rows: sampleRows });

      const res = await request(app)
        .get('/api/reports/daily/2026-11-30/export')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'en-US');

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename=sales_2026-11-30.csv');
      expect(res.text).toContain('DAILY SUMMARY');
    });
  });

  describe('Copilot Gateway error code localization (413/422 -> AI_INPUT_TOO_LARGE & AI_SERVICE_UNAVAILABLE)', () => {
    test('maps upstream 413 and 422 to AI_INPUT_TOO_LARGE without leaking raw English FastAPI detail', async () => {
      db.query.mockResolvedValueOnce(mockAuthUser(1));
      global.fetch.mockResolvedValueOnce({
        ok: false,
        status: 413,
        text: async () => JSON.stringify({ detail: 'Raw FastAPI payload too large detail' })
      });

      const res413Es = await request(app)
        .post('/api/copilot/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'Hola', language: 'es' });

      expect(res413Es.status).toBe(413);
      expect(res413Es.body.code).toBe('AI_INPUT_TOO_LARGE');
      expect(res413Es.body.error).toBe('La consulta o contexto excede el tamaño permitido');
      expect(res413Es.body.error).not.toContain('FastAPI');

      db.query.mockResolvedValueOnce(mockAuthUser(1));
      global.fetch.mockResolvedValueOnce({
        ok: false,
        status: 422,
        text: async () => JSON.stringify({ detail: 'Unprocessable Entity' })
      });

      const res422En = await request(app)
        .post('/api/copilot/chat')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'en')
        .send({ message: 'Hello' });

      expect(res422En.status).toBe(422);
      expect(res422En.body.code).toBe('AI_INPUT_TOO_LARGE');
      expect(res422En.body.error).toBe('The query or context exceeds the allowed size');
    });

    test('localizes caught AI_SERVICE_UNAVAILABLE from gcpAuth when REQUIRE_GCP_IAM_AUTH=true', async () => {
      process.env.REQUIRE_GCP_IAM_AUTH = 'true';
      db.query.mockResolvedValueOnce(mockAuthUser(1));

      const resEn = await request(app)
        .post('/api/copilot/chat')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'en')
        .send({ message: 'Hello', language: 'en' });

      expect(resEn.status).toBe(503);
      expect(resEn.body.code).toBe('AI_SERVICE_UNAVAILABLE');
      expect(resEn.body.error).toBe('AI service temporarily unavailable');

      db.query.mockResolvedValueOnce(mockAuthUser(1));
      const resEs = await request(app)
        .post('/api/copilot/sync-knowledge')
        .set('Authorization', `Bearer ${token}`);

      expect(resEs.status).toBe(503);
      expect(resEs.body.code).toBe('AI_SERVICE_UNAVAILABLE');
      expect(resEs.body.error).toBe('Servicio de IA temporalmente no disponible');
    });
  });
});
