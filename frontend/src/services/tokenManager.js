/**
 * ============================================
 * ADIA Token Manager (localStorage wrapper)
 * ============================================
 */

const ADIA_STORAGE_KEYS = ['accessToken', 'refreshToken', 'rememberToken', 'user'];

export const TokenManager = {
  getAccessToken: () => localStorage.getItem('accessToken'),

  setAccessToken: (token) => {
    if (token) {
      localStorage.setItem('accessToken', token);
    } else {
      localStorage.removeItem('accessToken');
    }
  },

  getRefreshToken: () => localStorage.getItem('refreshToken'),

  setRefreshToken: (token) => {
    if (token) {
      localStorage.setItem('refreshToken', token);
    } else {
      localStorage.removeItem('refreshToken');
    }
  },

  getRememberToken: () => localStorage.getItem('rememberToken'),

  setRememberToken: (token) => {
    if (token) {
      localStorage.setItem('rememberToken', token);
    } else {
      localStorage.removeItem('rememberToken');
    }
  },

  getUser: () => {
    const userStr = localStorage.getItem('user');
    if (!userStr) return null;
    try {
      return JSON.parse(userStr);
    } catch {
      localStorage.removeItem('user');
      return null;
    }
  },

  setUser: (user) => {
    if (user) {
      localStorage.setItem('user', JSON.stringify(user));
    } else {
      localStorage.removeItem('user');
    }
  },

  clearAll: () => {
    ADIA_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  },

  hasValidSession: () => {
    return Boolean(TokenManager.getAccessToken() && TokenManager.getUser());
  }
};

export default TokenManager;
