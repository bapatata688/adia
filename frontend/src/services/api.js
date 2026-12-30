/**
 * ============================================
 * ADIA API SERVICE
 * ============================================
 */

import axios from 'axios';
import TokenManager from './tokenManager';
import es from '../i18n/es';
import en from '../i18n/en';

export const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';

const getActiveLang = () => {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('adia_lang') : null;
    return saved === 'en' ? 'en' : 'es';
  } catch {
    return 'es';
  }
};

const getApiMessages = () => (getActiveLang() === 'en' ? en.api : es.api);

export const normalizeApiError = (error) => {
  const messages = getApiMessages();
  const errorMessage =
    error?.response?.data?.error ||
    error?.response?.data?.message ||
    error?.message ||
    messages.serverRequestError;

  const enhancedError = new Error(errorMessage);
  enhancedError.response = error?.response;
  enhancedError.status = error?.response?.status;
  return enhancedError;
};

export const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json'
  },
  timeout: 30000
});

let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

const notifyUnauthorized = () => {
  TokenManager.clearAll();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('adia:unauthorized'));
  }
};

api.interceptors.request.use(
  (config) => {
    config.headers = config.headers || {};
    config.headers['Accept-Language'] = getActiveLang();
    const token = TokenManager.getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config || {};

    if (
      error.response?.status === 401 &&
      !originalRequest._retry &&
      !String(originalRequest.url || '').includes('/auth/refresh')
    ) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then((token) => {
          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers.Authorization = `Bearer ${token}`;
          return api(originalRequest);
        });
      }

      originalRequest._retry = true;
      const refreshToken = TokenManager.getRefreshToken();

      if (!refreshToken) {
        notifyUnauthorized();
        const err = new Error(
          error.response?.data?.error ||
            error.response?.data?.message ||
            getApiMessages().sessionExpired
        );
        err.response = error.response;
        err.status = error.response?.status;
        return Promise.reject(err);
      }

      isRefreshing = true;

      try {
        const response = await axios.post(
          `${API_URL}/auth/refresh`,
          { refreshToken },
          { headers: { 'Accept-Language': getActiveLang() } }
        );
        const { accessToken } = response.data;
        TokenManager.setAccessToken(accessToken);
        processQueue(null, accessToken);
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        const normalizedError = normalizeApiError(refreshError);
        processQueue(normalizedError, null);
        notifyUnauthorized();
        return Promise.reject(normalizedError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(normalizeApiError(error));
  }
);

export const productsAPI = {
  getAll: () => api.get('/products'),
  getById: (id) => api.get(`/products/${id}`),
  create: (data) => api.post('/products', data),
  update: (id, data) => api.put(`/products/${id}`, data),
  delete: (id) => api.delete(`/products/${id}`)
};

export const ordersAPI = {
  getByDate: (date) => api.get('/orders', { params: { date } }),
  getById: (id) => api.get(`/orders/${id}`),
  create: (data) => api.post('/orders', data),
  update: (id, data) => api.put(`/orders/${id}`, data),
  delete: (id) => api.delete(`/orders/${id}`)
};

export const reportsAPI = {
  getDaily: (date) => api.get(`/reports/daily/${date}`),
  exportCSV: (date, lang) =>
    api.get(`/reports/daily/${date}/export`, {
      params: lang ? { lang } : undefined,
      responseType: 'blob'
    }),
  getSummary: (startDate, endDate) =>
    api.get('/reports/summary', {
      params: { start_date: startDate, end_date: endDate }
    })
};

export const openDaysAPI = {
  getAll: (startDate, endDate) =>
    api.get('/open-days', {
      params: { start_date: startDate, end_date: endDate }
    }),
  getByDate: (date) => api.get(`/open-days/${date}`),
  update: (date, isOpen) => api.put(`/open-days/${date}`, { is_open: isOpen }),
  createMultiple: (dates) => api.post('/open-days', { dates }),
  delete: (date) => api.delete(`/open-days/${date}`)
};

export const copilotAPI = {
  getProfile: () => api.get('/copilot/profile'),
  saveProfile: (data) => api.put('/copilot/profile', data),
  syncKnowledge: () => api.post('/copilot/sync-knowledge', {}, { timeout: 60000 }),
  chat: (payload) => api.post('/copilot/chat', payload, { timeout: 60000 })
};

const apiServices = {
  api,
  productsAPI,
  ordersAPI,
  reportsAPI,
  openDaysAPI,
  copilotAPI
};

export default apiServices;
