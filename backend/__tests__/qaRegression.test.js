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
const { generateAccessToken, validateOwnership } = require('../middleware/auth');
const { clearAllRateLimits } = require('../middleware/rateLimit');
const ordersRouter = require('../routes/orders');
const reportsRouter = require('../routes/reports');

const mockAuthUser = (userId = 1) => ({
  rows: [
    {
      id: userId,
      email: 'qa@adia.app',
      business_name: 'Negocio QA',
      is_active: true,
      trial_ends_at: new Date(Date.now() + 86400000).toISOString()
    }
  ]
});

describe('ADIA Backend QA & Security Regression Suite', () => {
  const token = generateAccessToken(1, 'qa@adia.app');
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    clearAllRateLimits();
    process.env.NODE_ENV = 'test';
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  test('database.js configures pg OID 1082 (DATE) parser to avoid UTC/local timezone drift', () => {
    let setTypeParserSpy;
    let dateParser;
    jest.isolateModules(() => {
      jest.unmock('../config/database');
      const pg = require('pg');
      setTypeParserSpy = jest.spyOn(pg.types, 'setTypeParser');
      require('../config/database');
      dateParser = setTypeParserSpy.mock.calls.find((c) => c[0] === 1082)?.[1];
      setTypeParserSpy.mockRestore();
    });
    expect(typeof dateParser).toBe('function');
    expect(dateParser('2026-11-30')).toBe('2026-11-30');
  });

  test('normalizeDateValue handles invalid Date objects and ISO strings without throwing', () => {
    expect(ordersRouter.normalizeDateValue(new Date('invalid-date'))).toBeNull();
    expect(ordersRouter.normalizeDateValue(new Date('2026-11-30T00:00:00Z'))).toBe('2026-11-30');
    expect(ordersRouter.normalizeDateValue('2026-11-30T15:30:00.000Z')).toBe('2026-11-30');
    expect(ordersRouter.normalizeDateValue(' 2026-11-30 ')).toBe('2026-11-30');
  });

  test('orders routes include both error and message fields on 400 and 404 responses', async () => {
    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const badId = await request(app)
      .get('/api/orders/abc')
      .set('Authorization', `Bearer ${token}`);
    expect(badId.status).toBe(400);
    expect(badId.body.error).toBeDefined();
    expect(badId.body.message).toBe(badId.body.error);

    db.query.mockResolvedValueOnce(mockAuthUser(1)).mockResolvedValueOnce({ rows: [] });
    const notFound = await request(app)
      .get('/api/orders/999')
      .set('Authorization', `Bearer ${token}`);
    expect(notFound.status).toBe(404);
    expect(notFound.body.error).toBeDefined();
    expect(notFound.body.message).toBe(notFound.body.error);
  });

  test('non-object JSON payloads (null/array) and non-string secrets return 400 instead of 500', async () => {
    const nonStrLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'qa@adia.app', password: { nested: true } });
    expect(nonStrLogin.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();

    const nullLogin = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('null');
    expect(nullLogin.status).toBe(400);

    const nonStrRefresh = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: { token: 123 } });
    expect(nonStrRefresh.status).toBe(400);

    const nonStrRemember = await request(app)
      .post('/api/auth/login-with-remember')
      .send({ rememberToken: ['abc'] });
    expect(nonStrRemember.status).toBe(400);

    const mockClient = { query: jest.fn(), release: jest.fn() };
    db.connect.mockResolvedValueOnce(mockClient);
    const nonStrReset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: { bad: 1 }, newPassword: 'ValidPassword123' });
    expect(nonStrReset.status).toBe(400);
    expect(mockClient.release).toHaveBeenCalled();

    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const nonStrCurrPwd = await request(app)
      .put('/api/auth/update-profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 12345, newPassword: 'NewPassword123' });
    expect(nonStrCurrPwd.status).toBe(400);

    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const arrayProduct = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send([]);
    expect(arrayProduct.status).toBe(400);
  });

  test('rejects Infinity, NUMERIC overflow, INT4 overflow, and oversized fields with 400', async () => {
    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const infPrice = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test', price: 1e20 });
    expect(infPrice.status).toBe(400);

    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const longProdName = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'A'.repeat(151), price: 1.0 });
    expect(longProdName.status).toBe(400);

    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const int4ProdId = await request(app)
      .get('/api/products/9999999999999')
      .set('Authorization', `Bearer ${token}`);
    expect(int4ProdId.status).toBe(400);

    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const int4OrderId = await request(app)
      .get('/api/orders/9999999999999')
      .set('Authorization', `Bearer ${token}`);
    expect(int4OrderId.status).toBe(400);

    const jsonMock = jest.fn();
    const res = { status: jest.fn(() => ({ json: jsonMock })) };
    const next = jest.fn();
    await validateOwnership('orders')({ params: { id: '9999999999999' }, user: { id: 1 } }, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(jsonMock).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_ID' }));

    const mockClient = { query: jest.fn(), release: jest.fn() };
    db.connect.mockResolvedValueOnce(mockClient);
    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const hugeQty = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        business_day: '2026-11-30',
        items: [{ product_id: 1, quantity: 9999999999 }]
      });
    expect(hugeQty.status).toBe(400);
    expect(mockClient.release).toHaveBeenCalled();

    const mockClient2 = { query: jest.fn(), release: jest.fn() };
    db.connect.mockResolvedValueOnce(mockClient2);
    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const hugeDelivery = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        business_day: '2026-11-30',
        is_delivery: true,
        delivery_cost: 1e12,
        items: [{ product_id: 1, quantity: 1 }]
      });
    expect(hugeDelivery.status).toBe(400);
    expect(mockClient2.release).toHaveBeenCalled();

    const mockClient3 = { query: jest.fn(), release: jest.fn() };
    db.connect.mockResolvedValueOnce(mockClient3);
    db.query.mockResolvedValueOnce(mockAuthUser(1));
    const hugeOpenDays = await request(app)
      .post('/api/open-days')
      .set('Authorization', `Bearer ${token}`)
      .send({
        dates: Array.from({ length: 367 }, () => ({ date: '2026-11-30', is_open: true }))
      });
    expect(hugeOpenDays.status).toBe(400);
    expect(mockClient3.release).toHaveBeenCalled();
  });

  test('register handles concurrent 23505 unique email violation as 409 and caps password length', async () => {
    const mockClient = {
      query: jest
        .fn()
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // SELECT existing
        .mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }))
        .mockResolvedValueOnce({}), // ROLLBACK
      release: jest.fn()
    };
    db.connect.mockResolvedValueOnce(mockClient);

    const dupRes = await request(app)
      .post('/api/auth/register')
      .send({
        email: 'race@adia.app',
        password: 'ValidPassword123',
        businessName: 'Tienda Race'
      });
    expect(dupRes.status).toBe(409);
    expect(mockClient.release).toHaveBeenCalled();

    const mockClient2 = { query: jest.fn(), release: jest.fn() };
    db.connect.mockResolvedValueOnce(mockClient2);
    const longPwdRes = await request(app)
      .post('/api/auth/register')
      .send({
        email: 'long@adia.app',
        password: 'A'.repeat(129),
        businessName: 'Tienda Long'
      });
    expect(longPwdRes.status).toBe(400);
    expect(mockClient2.release).toHaveBeenCalled();
  });

  test('escapeCsvCell neutralizes whitespace-prefixed formula injection payloads', () => {
    expect(reportsRouter.escapeCsvCell(' =CMD("calc")')).toBe('"\' =CMD(""calc"")"');
    expect(reportsRouter.escapeCsvCell('\t+1+1')).toBe('"\'\t+1+1"');
    expect(reportsRouter.escapeCsvCell(new Date('invalid'))).toBe('');
  });

  test('server global error handler suppresses 5xx details and stack in production dynamically', async () => {
    process.env.NODE_ENV = 'production';
    db.query.mockResolvedValueOnce(mockAuthUser(1)).mockRejectedValueOnce(
      new Error('password authentication failed for postgres://secret@neon.tech')
    );

    const res = await request(app)
      .get('/api/orders?date=2026-11-30')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Error interno del servidor');
    expect(res.body.stack).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('postgres://');
  });
});
