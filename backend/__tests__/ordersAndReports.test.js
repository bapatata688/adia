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
const ordersRouter = require('../routes/orders');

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

describe('ADIA Orders, Pricing, Products, Reports & Health', () => {
  const token = generateAccessToken(1, 'demo@adia.app');

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('calculateOrderItemsPricing (cross-item 3x$1.00 promo)', () => {
    test('applies 3x$1.00 across 2 revueltas + 1 queso small pupusas', () => {
      const result = ordersRouter.calculateOrderItemsPricing([
        { product_id: 1, quantity: 2, price: '0.40', is_small: true },
        { product_id: 2, quantity: 1, price: '0.40', is_small: true }
      ]);

      expect(result.subtotal).toBe(1.0);
      expect(result.items[0].line_total + result.items[1].line_total).toBeCloseTo(1.0, 2);
    });

    test('charges remainder units at regular price (4 small = $1.40) and non-small normally', () => {
      const result = ordersRouter.calculateOrderItemsPricing([
        { product_id: 1, quantity: 4, price: '0.40', is_small: true },
        { product_id: 3, quantity: 2, price: '1.00', is_small: false }
      ]);

      expect(result.items[0].line_total).toBe(1.4);
      expect(result.items[1].line_total).toBe(2.0);
      expect(result.subtotal).toBe(3.4);
    });
  });

  describe('GET /api/orders (N+1 elimination)', () => {
    test('executes exactly 1 SQL query for fetching orders with items (plus 1 auth query)', async () => {
      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({
          rows: [
            {
              id: 101,
              business_day: '2026-11-30',
              is_delivery: false,
              delivery_cost: '0.00',
              total: '1.00',
              items: [
                { id: 1, product_id: 1, product_name: 'Revuelta', quantity: 3, line_total: '1.00' }
              ]
            },
            {
              id: 102,
              business_day: '2026-11-30',
              is_delivery: true,
              delivery_cost: '1.50',
              total: '3.50',
              items: []
            }
          ]
        });

      const res = await request(app)
        .get('/api/orders?date=2026-11-30')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.count).toBe(2);
      // 1 auth query + 1 single aggregated orders query = 2 total db.query calls
      expect(db.query).toHaveBeenCalledTimes(2);
      expect(db.query.mock.calls[1][0]).toContain('json_agg');
    });
  });

  describe('POST /api/orders & PUT /api/orders/:id validation', () => {
    test('rejects negative delivery_cost with 400', async () => {
      const mockClient = { query: jest.fn(), release: jest.fn() };
      db.connect.mockResolvedValueOnce(mockClient);
      db.query.mockResolvedValueOnce(mockAuthUser(1));

      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          business_day: '2026-11-30',
          is_delivery: true,
          delivery_cost: -2.5,
          items: [{ product_id: 1, quantity: 3 }]
        });

      expect(res.status).toBe(400);
      expect(mockClient.release).toHaveBeenCalled();
    });

    test('rejects creating an order on an explicitly closed day with 409 DAY_CLOSED', async () => {
      const mockClient = {
        query: jest
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [{ is_open: false }] }) // open_days
          .mockResolvedValueOnce({}), // ROLLBACK
        release: jest.fn()
      };
      db.connect.mockResolvedValueOnce(mockClient);
      db.query.mockResolvedValueOnce(mockAuthUser(1));

      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          business_day: '2026-11-30',
          is_delivery: false,
          items: [{ product_id: 1, quantity: 3 }]
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('DAY_CLOSED');
      expect(mockClient.release).toHaveBeenCalled();
    });

    test('PUT /api/orders/:id preserves existing business_day when omitted', async () => {
      const mockClient = {
        query: jest
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [{ id: 55, business_day: new Date('2026-11-28T00:00:00Z') }] }) // orderCheck
          .mockResolvedValueOnce({ rows: [] }) // open_days
          .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Revuelta', price: '0.40', is_small: true }] }) // products
          .mockResolvedValueOnce({}) // DELETE order_items
          .mockResolvedValueOnce({
            rows: [{ id: 55, business_day: '2026-11-28', is_delivery: false, delivery_cost: '0.00', total: '1.00' }]
          }) // UPDATE orders
          .mockResolvedValueOnce({
            rows: [{ id: 9, order_id: 55, product_id: 1, masa: 'maíz', quantity: 3, unit_price: '0.40', line_total: '1.00' }]
          }) // INSERT order_items
          .mockResolvedValueOnce({}), // COMMIT
        release: jest.fn()
      };
      db.connect.mockResolvedValueOnce(mockClient);
      db.query.mockResolvedValueOnce(mockAuthUser(1)).mockResolvedValueOnce({ rows: [] });

      const res = await request(app)
        .put('/api/orders/55')
        .set('Authorization', `Bearer ${token}`)
        .send({
          is_delivery: false,
          items: [{ product_id: 1, masa: 'maíz', quantity: 3 }]
        });

      expect(res.status).toBe(200);
      const updateOrderCall = mockClient.query.mock.calls[5];
      expect(updateOrderCall[1][0]).toBe('2026-11-28');
    });

    test('PUT /api/orders/:id rejects updating an order on an explicitly closed day with 409 DAY_CLOSED', async () => {
      const mockClient = {
        query: jest
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [{ id: 55, business_day: new Date('2026-11-28T00:00:00Z') }] }) // orderCheck
          .mockResolvedValueOnce({ rows: [{ is_open: false }] }) // open_days
          .mockResolvedValueOnce({}), // ROLLBACK
        release: jest.fn()
      };
      db.connect.mockResolvedValueOnce(mockClient);
      db.query.mockResolvedValueOnce(mockAuthUser(1));

      const res = await request(app)
        .put('/api/orders/55')
        .set('Authorization', `Bearer ${token}`)
        .send({
          business_day: '2026-11-30',
          is_delivery: false,
          items: [{ product_id: 1, quantity: 3 }]
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('DAY_CLOSED');
      expect(mockClient.release).toHaveBeenCalled();
    });
  });

  describe('GET /api/reports/daily/:date/export (PG NUMERIC & CSV Injection)', () => {
    test('handles PG NUMERIC strings, neutralizes formula injection, and includes UTF-8 BOM', async () => {
      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({
          rows: [
            {
              order_id: 12,
              business_day: new Date('2026-11-30T00:00:00Z'),
              product_name: '=CMD("calc")',
              masa: 'maíz',
              quantity: 3,
              unit_price: '0.40',
              line_total: '1.00',
              is_delivery: true,
              delivery_cost: '1.50',
              order_total: '2.50',
              created_at: new Date('2026-11-30T14:00:00Z')
            }
          ]
        });

      const res = await request(app)
        .get('/api/reports/daily/2026-11-30/export')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.text.charCodeAt(0)).toBe(0xfeff);
      expect(res.text).toContain('"\'=CMD(""calc"")"');
      expect(res.text).toContain('0.40,1.00,Sí,1.50,2.50');
    });
  });

  describe('GET /api/products & POST /api/products', () => {
    test('allows price 0 and validates numeric :id', async () => {
      db.query
        .mockResolvedValueOnce(mockAuthUser(1))
        .mockResolvedValueOnce({
          rows: [{ id: 99, name: 'Salsa Extra', masa: null, price: '0.00', is_small: false }]
        })
        .mockResolvedValueOnce({ rows: [] });

      const createRes = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Salsa Extra', masa: '', price: 0, is_small: false });

      expect(createRes.status).toBe(201);

      db.query.mockResolvedValueOnce(mockAuthUser(1));
      const badIdRes = await request(app)
        .get('/api/products/not-a-number')
        .set('Authorization', `Bearer ${token}`);

      expect(badIdRes.status).toBe(400);
    });
  });

  describe('GET /health', () => {
    test('returns 200 OK when DB is reachable and 503 when DB fails', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
      const okRes = await request(app).get('/health');
      expect(okRes.status).toBe(200);
      expect(okRes.body.database).toBe('connected');

      db.query.mockRejectedValueOnce(new Error('DB down'));
      const errRes = await request(app).get('/health');
      expect(errRes.status).toBe(503);
      expect(errRes.body.database).toBe('disconnected');
    });
  });
});
