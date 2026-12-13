import axios from 'axios';
import { api, reportsAPI } from '../services/api';
import TokenManager from '../services/tokenManager';

jest.mock('axios', () => {
  const createCallableMock = () => {
    const fn = jest.fn(() => Promise.resolve({ data: {} }));
    fn.interceptors = {
      request: { use: jest.fn(), eject: jest.fn() },
      response: { use: jest.fn(), eject: jest.fn() }
    };
    fn.get = jest.fn(() => Promise.resolve({ data: {} }));
    fn.post = jest.fn(() => Promise.resolve({ data: {} }));
    fn.put = jest.fn(() => Promise.resolve({ data: {} }));
    fn.delete = jest.fn(() => Promise.resolve({ data: {} }));
    fn.patch = jest.fn(() => Promise.resolve({ data: {} }));
    fn.defaults = { headers: { common: {} } };
    return fn;
  };

  const mockAxios = createCallableMock();
  mockAxios.create = jest.fn(() => createCallableMock());
  return {
    __esModule: true,
    default: mockAxios
  };
});

describe('api service Accept-Language and refresh queue normalization', () => {
  const requestFulfilled = api.interceptors.request.use.mock.calls[0][0];
  const responseRejected = api.interceptors.response.use.mock.calls[0][1];

  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
  });

  test('attaches Accept-Language from localStorage (default es, or en) on requests', () => {
    const cfgEs = requestFulfilled({});
    expect(cfgEs.headers['Accept-Language']).toBe('es');

    localStorage.setItem('adia_lang', 'en');
    TokenManager.setAccessToken('tok-123');
    const cfgEn = requestFulfilled({});
    expect(cfgEn.headers['Accept-Language']).toBe('en');
    expect(cfgEn.headers.Authorization).toBe('Bearer tok-123');
  });

  test('reportsAPI.exportCSV passes lang query param when provided', async () => {
    await reportsAPI.exportCSV('2026-04-01', 'en');
    expect(api.get).toHaveBeenCalledWith('/reports/daily/2026-04-01/export', {
      params: { lang: 'en' },
      responseType: 'blob'
    });
  });

  test('normalizes refreshError before rejecting both triggering and queued callers', async () => {
    localStorage.setItem('adia_lang', 'en');
    TokenManager.setRefreshToken('refresh-tok');

    let rejectRefresh;
    axios.post.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectRefresh = reject;
        })
    );

    const firstPromise = responseRejected({
      response: { status: 401 },
      config: { url: '/products' }
    });

    const queuedPromise = responseRejected({
      response: { status: 401 },
      config: { url: '/orders' }
    });

    rejectRefresh({
      response: { status: 401, data: { error: 'Refresh token invalid' } }
    });

    await expect(firstPromise).rejects.toThrow('Refresh token invalid');
    await expect(queuedPromise).rejects.toThrow('Refresh token invalid');
    expect(TokenManager.getRefreshToken()).toBeNull();
  });

  test('guards missing originalRequest.headers during token refresh', async () => {
    TokenManager.setRefreshToken('refresh-tok');
    axios.post.mockResolvedValueOnce({ data: { accessToken: 'new-access' } });
    api.mockResolvedValueOnce({ data: { ok: true } });

    const originalRequest = { url: '/products' };
    const result = await responseRejected({
      response: { status: 401 },
      config: originalRequest
    });

    expect(result).toEqual({ data: { ok: true } });
    expect(originalRequest.headers.Authorization).toBe('Bearer new-access');
    expect(axios.post).toHaveBeenCalledWith(
      expect.stringContaining('/auth/refresh'),
      { refreshToken: 'refresh-tok' },
      expect.objectContaining({
        headers: { 'Accept-Language': 'es' }
      })
    );
  });
});
