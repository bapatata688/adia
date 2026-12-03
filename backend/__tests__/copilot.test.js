jest.mock('../config/database', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
  end: jest.fn().mockResolvedValue(undefined)
}));

process.env.JWT_SECRET = 'test-only-jwt-secret-key-for-jest';
process.env.NODE_ENV = 'test';

const request = require('supertest');
const db = require('../config/database');
const app = require('../server');
const { generateAccessToken } = require('../middleware/auth');

const mockAuthUser = (userId = 7) => ({
  rows: [
    {
      id: userId,
      email: 'tenant7@adia.app',
      business_name: 'Comercial Siete',
      is_active: true,
      trial_ends_at: new Date(Date.now() + 86400000).toISOString()
    }
  ]
});

describe('ADIA Copilot Express Gateway', () => {
  const token = generateAccessToken(7, 'tenant7@adia.app');
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AI_SERVICE_URL = 'https://adia-ai.example.run.app';
    process.env.INTERNAL_SERVICE_SECRET = 'internal-test-secret-32-chars-ok';
    global.fetch = jest.fn();
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  test('GET /api/copilot/profile queries business_profiles scoped by req.user.id', async () => {
    db.query
      .mockResolvedValueOnce(mockAuthUser(7))
      .mockResolvedValueOnce({
        rows: [
          {
            business_name: 'Comercial Siete',
            industry: 'Food Retail',
            description: 'Daily sales',
            operating_hours: '8am-8pm',
            policies: 'Cash and delivery',
            notes: ''
          }
        ]
      });

    const res = await request(app)
      .get('/api/copilot/profile')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.industry).toBe('Food Retail');
    expect(db.query.mock.calls[1][1]).toEqual([7]);
  });

  test('POST /api/copilot/chat overrides client user_id with JWT req.user.id and sends X-Internal-Auth', async () => {
    db.query.mockResolvedValueOnce(mockAuthUser(7));
    global.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          answer: 'Total sales: $12.50',
          cited_metrics: [],
          tools_used: [{ name: 'get_sales_summary', args: {}, latency_ms: 4, summary: '1 order' }],
          guard_verdict: { label: 'BENIGN', score: 0.02, layer: 'onnx_shared_head', reason: 'ok' },
          grounded: true,
          recommended_actions: [],
          latency_ms: 15,
          model_used: 'gemini-4-hydrogen'
        })
    });

    const res = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ user_id: 999, message: '¿Cuánto vendí hoy?', language: 'es' });

    expect(res.status).toBe(200);
    expect(res.body.data.answer).toBe('Total sales: $12.50');

    const [calledUrl, fetchOpts] = global.fetch.mock.calls[0];
    expect(calledUrl).toBe('https://adia-ai.example.run.app/v1/chat');
    expect(fetchOpts.headers['X-Internal-Auth']).toBe('internal-test-secret-32-chars-ok');
    const forwardedBody = JSON.parse(fetchOpts.body);
    expect(forwardedBody.user_id).toBe(7);
    expect(forwardedBody.business_name).toBe('Comercial Siete');
  });

  test('POST /api/copilot/chat returns 503 when AI_SERVICE_URL is missing', async () => {
    delete process.env.AI_SERVICE_URL;
    db.query.mockResolvedValueOnce(mockAuthUser(7));

    const res = await request(app)
      .post('/api/copilot/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Hola' });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('AI_SERVICE_UNAVAILABLE');
  });
});
