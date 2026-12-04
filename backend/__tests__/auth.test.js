process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-key-for-adia-jest-suite';

const crypto = require('crypto');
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
const {
  generateAccessToken,
  generateRefreshToken,
  validateOwnership,
  authenticateToken,
  optionalAuth,
  clearLoginAttempts
} = require('../middleware/auth');

describe('ADIA Backend Auth & Security Hardening', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.ENFORCE_TRIAL;
  });

  test('rejects refresh token when used as access token in authenticateToken (401 INVALID_TOKEN_TYPE)', async () => {
    const refreshToken = generateRefreshToken(42);

    const res = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${refreshToken}`);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_TOKEN_TYPE');
    expect(db.query).not.toHaveBeenCalled();
  });

  test('optionalAuth ignores refresh tokens and leaves req.user as null', async () => {
    const refreshToken = generateRefreshToken(42);
    const req = { headers: { authorization: `Bearer ${refreshToken}` } };
    const res = {};
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(req.user).toBeNull();
    expect(next).toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  test('ENFORCE_TRIAL=true rejects expired trial users with 403 TRIAL_EXPIRED', async () => {
    process.env.ENFORCE_TRIAL = 'true';
    const token = generateAccessToken(7, 'expired@adia.app');
    db.query.mockResolvedValueOnce({
      rows: [
        {
          id: 7,
          email: 'expired@adia.app',
          business_name: 'Negocio Test',
          is_active: true,
          trial_ends_at: new Date(Date.now() - 86400000).toISOString()
        }
      ]
    });

    const req = { headers: { authorization: `Bearer ${token}` } };
    const jsonMock = jest.fn();
    const res = { status: jest.fn(() => ({ json: jsonMock })) };
    const next = jest.fn();

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TRIAL_EXPIRED' })
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('validateOwnership rejects disallowed table names and non-integer IDs before SQL', async () => {
    const jsonMock = jest.fn();
    const res = { status: jest.fn(() => ({ json: jsonMock })) };
    const next = jest.fn();

    await validateOwnership('users; DROP TABLE orders;--')({ params: { id: '1' }, user: { id: 1 } }, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(jsonMock).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_RESOURCE_TABLE' }));
    expect(db.query).not.toHaveBeenCalled();

    jest.clearAllMocks();
    await validateOwnership('orders')({ params: { id: 'abc' }, user: { id: 1 } }, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(jsonMock).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_ID' }));
    expect(db.query).not.toHaveBeenCalled();
  });

  test('PUT /api/auth/update-profile uses valid $1/$2 SQL placeholders', async () => {
    const token = generateAccessToken(10, 'owner@adia.app');

    db.query
      // authenticateToken user lookup
      .mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            email: 'owner@adia.app',
            business_name: 'Old Name',
            is_active: true,
            trial_ends_at: new Date(Date.now() + 86400000).toISOString()
          }
        ]
      })
      // UPDATE users query
      .mockResolvedValueOnce({
        rows: [{ id: 10, email: 'owner@adia.app', business_name: 'Mi Negocio Nuevo' }]
      })
      // logAudit insert
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .put('/api/auth/update-profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ businessName: 'Mi Negocio Nuevo' });

    expect(res.status).toBe(200);
    expect(res.body.user.businessName).toBe('Mi Negocio Nuevo');

    const updateCall = db.query.mock.calls[1];
    expect(updateCall[0]).toContain('business_name = $1');
    expect(updateCall[0]).toContain('WHERE id = $2');
    expect(updateCall[1]).toEqual(['Mi Negocio Nuevo', 10]);
  });

  test('POST /api/auth/forgot-password stores SHA-256 hash and does NOT log resetToken in audit_logs', async () => {
    clearLoginAttempts('::ffff:127.0.0.1', 'reset@adia.app');
    clearLoginAttempts('127.0.0.1', 'reset@adia.app');

    db.query
      .mockResolvedValueOnce({ rows: [{ id: 15 }] }) // user lookup
      .mockResolvedValueOnce({ rows: [] }) // password_resets insert
      .mockResolvedValueOnce({ rows: [] }); // audit_logs insert

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'Reset@Adia.app' });

    expect(res.status).toBe(200);
    expect(res.body.resetToken).toBeDefined();

    const rawToken = res.body.resetToken;
    const expectedHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    const passwordResetInsert = db.query.mock.calls[1];
    expect(passwordResetInsert[1][1]).toBe(expectedHash);

    const auditInsert = db.query.mock.calls[2];
    expect(auditInsert[0]).not.toContain('new_values');
    expect(JSON.stringify(auditInsert[1])).not.toContain(rawToken);
  });

  test('POST /api/auth/refresh rejects access tokens passed as refreshToken', async () => {
    const accessToken = generateAccessToken(1, 'user@adia.app');

    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: accessToken });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_REFRESH_TOKEN');
  });

  test('OPTIONS /api/auth/register allows https://adia-iota.vercel.app origin via CORS', async () => {
    const res = await request(app)
      .options('/api/auth/register')
      .set('Origin', 'https://adia-iota.vercel.app')
      .set('Access-Control-Request-Method', 'POST');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://adia-iota.vercel.app');
  });
});
