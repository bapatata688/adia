/**
 * ============================================
 * ADIA AUTH SERVICE
 * ============================================
 */

import axios from 'axios';
import { api, API_URL } from './api';
import TokenManager from './tokenManager';
import es from '../i18n/es';
import en from '../i18n/en';

export { TokenManager };

const getActiveLang = () => {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('adia_lang') : null;
    return saved === 'en' ? 'en' : 'es';
  } catch {
    return 'es';
  }
};

const getAuthHeaders = () => ({
  'Accept-Language': getActiveLang()
});

const getAuthMessages = () => (getActiveLang() === 'en' ? en.auth : es.auth);

const AUTH_ENDPOINTS = {
  LOGIN: `${API_URL}/auth/login`,
  REGISTER: `${API_URL}/auth/register`,
  REFRESH: `${API_URL}/auth/refresh`,
  FORGOT_PASSWORD: `${API_URL}/auth/forgot-password`,
  RESET_PASSWORD: `${API_URL}/auth/reset-password`,
  LOGIN_WITH_REMEMBER: `${API_URL}/auth/login-with-remember`
};

export const login = async (email, password, rememberMe = false) => {
  const response = await axios.post(
    AUTH_ENDPOINTS.LOGIN,
    {
      email,
      password,
      rememberMe
    },
    { headers: getAuthHeaders() }
  );

  const { user, tokens } = response.data;
  TokenManager.setAccessToken(tokens.accessToken);
  TokenManager.setRefreshToken(tokens.refreshToken);
  if (tokens.rememberToken) {
    TokenManager.setRememberToken(tokens.rememberToken);
  }
  TokenManager.setUser(user);

  return response.data;
};

export const register = async (email, password, businessName, rememberMe = false) => {
  const response = await axios.post(
    AUTH_ENDPOINTS.REGISTER,
    {
      email,
      password,
      businessName,
      rememberMe
    },
    { headers: getAuthHeaders() }
  );

  const { user, tokens } = response.data;
  TokenManager.setAccessToken(tokens.accessToken);
  TokenManager.setRefreshToken(tokens.refreshToken);
  if (tokens.rememberToken) {
    TokenManager.setRememberToken(tokens.rememberToken);
  }
  TokenManager.setUser(user);

  return response.data;
};

export const logout = async () => {
  try {
    const token = TokenManager.getAccessToken();
    if (token) {
      await api.post('/auth/logout');
    }
  } catch (error) {
    console.error('Error during logout:', error.message);
  } finally {
    TokenManager.clearAll();
  }
};

export const refreshAccessToken = async () => {
  try {
    const refreshToken = TokenManager.getRefreshToken();
    if (!refreshToken) {
      throw new Error(getAuthMessages().noRefreshToken);
    }

    const response = await axios.post(
      AUTH_ENDPOINTS.REFRESH,
      { refreshToken },
      { headers: getAuthHeaders() }
    );
    const { accessToken } = response.data;
    TokenManager.setAccessToken(accessToken);

    return accessToken;
  } catch (error) {
    TokenManager.clearAll();
    throw error;
  }
};

export const loginWithRemember = async (rememberToken) => {
  try {
    const response = await axios.post(
      AUTH_ENDPOINTS.LOGIN_WITH_REMEMBER,
      {
        rememberToken
      },
      { headers: getAuthHeaders() }
    );

    const { user, tokens } = response.data;
    TokenManager.setAccessToken(tokens.accessToken);
    TokenManager.setRefreshToken(tokens.refreshToken);
    TokenManager.setRememberToken(tokens.rememberToken);
    TokenManager.setUser(user);

    return response.data;
  } catch (error) {
    TokenManager.setRememberToken(null);
    throw error;
  }
};

export const getCurrentUser = async () => {
  const cachedUser = TokenManager.getUser();
  if (cachedUser) {
    return cachedUser;
  }

  const response = await api.get('/auth/me');
  const { user } = response.data;
  TokenManager.setUser(user);
  return user;
};

export const updateProfile = async (updates) => {
  const response = await api.put('/auth/update-profile', updates);
  const { user } = response.data;
  TokenManager.setUser(user);
  return response.data;
};

export const forgotPassword = async (email) => {
  const response = await axios.post(
    AUTH_ENDPOINTS.FORGOT_PASSWORD,
    { email },
    { headers: getAuthHeaders() }
  );
  return response.data;
};

export const resetPassword = async (token, newPassword) => {
  const response = await axios.post(
    AUTH_ENDPOINTS.RESET_PASSWORD,
    {
      token,
      newPassword
    },
    { headers: getAuthHeaders() }
  );
  return response.data;
};

export const isAuthenticated = () => TokenManager.hasValidSession();

export const getUserFromStorage = () => TokenManager.getUser();

export const isTrialExpired = () => {
  const user = TokenManager.getUser();
  if (!user || !user.trialEndsAt) return false;
  return new Date() > new Date(user.trialEndsAt);
};

export const getTrialDaysRemaining = () => {
  const user = TokenManager.getUser();
  if (!user || !user.trialEndsAt) return 0;
  const diffTime = new Date(user.trialEndsAt) - new Date();
  return Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
};

const authService = {
  login,
  register,
  logout,
  refreshAccessToken,
  loginWithRemember,
  getCurrentUser,
  updateProfile,
  forgotPassword,
  resetPassword,
  isAuthenticated,
  getUserFromStorage,
  isTrialExpired,
  getTrialDaysRemaining,
  TokenManager
};

export default authService;
