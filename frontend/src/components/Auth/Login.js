import { useState, useRef } from 'react';
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Handshake,
  Store,
  Globe
} from 'lucide-react';
import { login, register, forgotPassword, resetPassword } from '../../services/auth';
import { useLanguage } from '../../i18n/LanguageContext';

const Login = ({ onLoginSuccess }) => {
  const { t, lang, toggleLang } = useLanguage();
  const [mode, setMode] = useState('login');
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    businessName: '',
    confirmPassword: '',
    rememberMe: false
  });
  const [resetData, setResetData] = useState({
    email: '',
    token: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [validationErrors, setValidationErrors] = useState({});
  const submittingRef = useRef(false);

  const extractAuthError = (err, fallback) =>
    err.response?.data?.error || err.response?.data?.message || err.message || fallback;

  const validateField = (field, value, updatedForm) => {
    const errors = { ...validationErrors };
    const emailRegex = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

    switch (field) {
      case 'email':
        if (!emailRegex.test(value)) {
          errors.email = t('auth.invalidEmail');
        } else {
          delete errors.email;
        }
        break;

      case 'password':
        if (value.length < 8) {
          errors.password = t('auth.minPassword');
        } else {
          delete errors.password;
        }
        if (mode === 'register' && updatedForm.confirmPassword) {
          if (updatedForm.confirmPassword !== value) {
            errors.confirmPassword = t('auth.passwordMismatch');
          } else {
            delete errors.confirmPassword;
          }
        }
        break;

      case 'confirmPassword':
        if (mode === 'register' && value !== updatedForm.password) {
          errors.confirmPassword = t('auth.passwordMismatch');
        } else {
          delete errors.confirmPassword;
        }
        break;

      case 'businessName':
        if (value.trim().length < 2) {
          errors.businessName = t('auth.minBusinessName');
        } else {
          delete errors.businessName;
        }
        break;

      default:
        break;
    }

    setValidationErrors(errors);
  };

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    const newValue = type === 'checkbox' ? checked : value;
    const updatedForm = { ...formData, [name]: newValue };

    setFormData(updatedForm);
    if (error) setError('');
    if (success) setSuccess('');

    if (type !== 'checkbox') {
      validateField(name, newValue, updatedForm);
    }
  };

  const triggerShake = () => {
    const form = document.getElementById('auth-form');
    if (form) {
      form.classList.add('shake');
      setTimeout(() => form.classList.remove('shake'), 500);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setSuccess('');
    setLoading(true);

    try {
      const response = await login(formData.email, formData.password, formData.rememberMe);
      setSuccess(t('auth.loginSuccess'));
      setTimeout(() => {
        onLoginSuccess(response.user);
      }, 300);
    } catch (err) {
      setError(extractAuthError(err, t('auth.loginError')));
      triggerShake();
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');
    setSuccess('');

    if (formData.password !== formData.confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }

    if (Object.keys(validationErrors).length > 0) {
      setError(t('auth.fixErrors'));
      return;
    }

    submittingRef.current = true;
    setLoading(true);

    try {
      const response = await register(
        formData.email,
        formData.password,
        formData.businessName,
        formData.rememberMe
      );
      setSuccess(t('auth.registerSuccess'));
      setTimeout(() => {
        onLoginSuccess(response.user);
      }, 300);
    } catch (err) {
      setError(extractAuthError(err, t('auth.registerError')));
      triggerShake();
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setSuccess('');
    setLoading(true);

    try {
      await forgotPassword(resetData.email);
      setSuccess(t('auth.forgotSuccess'));
    } catch (err) {
      setError(extractAuthError(err, t('auth.forgotError')));
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');
    setSuccess('');

    if (resetData.newPassword !== resetData.confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }

    if (resetData.newPassword.length < 8) {
      setError(t('auth.minPassword'));
      return;
    }

    submittingRef.current = true;
    setLoading(true);

    try {
      await resetPassword(resetData.token, resetData.newPassword);
      setSuccess(t('auth.resetSuccess'));
      setTimeout(() => {
        setMode('login');
        setResetData({ email: '', token: '', newPassword: '', confirmPassword: '' });
      }, 1500);
    } catch (err) {
      setError(extractAuthError(err, t('auth.resetError')));
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const switchMode = (newMode) => {
    setMode(newMode);
    setError('');
    setSuccess('');
    setValidationErrors({});
    setFormData({
      email: '',
      password: '',
      businessName: '',
      confirmPassword: '',
      rememberMe: false
    });
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-cyan-50 flex items-center justify-center p-4 relative">
      {/* Language toggle */}
      <button
        type="button"
        onClick={toggleLang}
        aria-label={t('nav.toggleLanguage')}
        className="absolute top-4 right-4 z-20 flex items-center gap-1.5 bg-white/90 hover:bg-white text-blue-700 border border-blue-200 px-3 py-1.5 rounded-lg text-xs font-bold shadow-sm transition-all"
      >
        <Globe className="w-4 h-4" />
        <span>{lang === 'es' ? 'ES | EN' : 'EN | ES'}</span>
      </button>

      {/* Background decoration */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <Handshake
          className="absolute top-10 left-10 text-pink-200 w-6 h-6 animate-float"
          style={{ animationDelay: '0s' }}
        />
        <Handshake
          className="absolute top-20 right-20 text-pink-300 w-8 h-8 animate-float"
          style={{ animationDelay: '2s' }}
        />
        <Handshake
          className="absolute bottom-20 left-1/4 text-pink-200 w-5 h-5 animate-float"
          style={{ animationDelay: '4s' }}
        />
        <Handshake
          className="absolute bottom-32 right-1/3 text-pink-300 w-7 h-7 animate-float"
          style={{ animationDelay: '1s' }}
        />
      </div>

      <div className="w-full max-w-md relative z-10">
        <div className="text-center mb-8 animate-fade-in">
          <div className="inline-flex items-center justify-center w-20 h-20 bg-gradient-to-r from-blue-600 to-cyan-600 rounded-full mb-4 shadow-xl transform hover:scale-110 transition-transform duration-300">
            <Store className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-600 to-cyan-600 bg-clip-text text-transparent">
            {t('auth.appName')}
          </h1>
          <p className="text-gray-600 mt-2">
            {mode === 'login' && t('auth.loginSubtitle')}
            {mode === 'register' && t('auth.registerSubtitle')}
            {mode === 'forgot' && t('auth.forgotSubtitle')}
            {mode === 'reset' && t('auth.resetSubtitle')}
          </p>
        </div>

        <div
          id="auth-form"
          className="bg-white rounded-2xl shadow-2xl p-8 backdrop-blur-sm bg-opacity-95 transform transition-all duration-300 hover:shadow-3xl"
        >
          {error && (
            <div className="mb-6 p-4 bg-red-50 border-l-4 border-red-500 rounded-lg flex items-start gap-3 animate-slide-in">
              <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-red-700">{error}</p>
            </div>
          )}

          {success && (
            <div className="mb-6 p-4 bg-green-50 border-l-4 border-green-500 rounded-lg flex items-start gap-3 animate-slide-in">
              <CheckCircle2 className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-green-700">{success}</p>
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-5">
              <div className="space-y-2">
                <label htmlFor="email" className="block text-sm font-medium text-gray-700">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    value={formData.email}
                    onChange={handleChange}
                    className="w-full pl-11 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none"
                    placeholder={t('auth.emailPlaceholder')}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={formData.password}
                    onChange={handleChange}
                    className="w-full pl-11 pr-12 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-sm">
                <label className="flex items-center cursor-pointer group">
                  <input
                    type="checkbox"
                    name="rememberMe"
                    checked={formData.rememberMe}
                    onChange={handleChange}
                    className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500 transition-all"
                  />
                  <span className="ml-2 text-gray-700 group-hover:text-gray-900 transition-colors">
                    {t('auth.rememberMe')}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
                >
                  {t('auth.forgotPasswordLink')}
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-blue-600 to-cyan-600 text-white py-3 rounded-lg font-medium hover:from-blue-700 hover:to-cyan-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-all duration-300 transform hover:scale-105 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none flex items-center justify-center gap-2 shadow-lg"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t('auth.loggingIn')}</span>
                  </>
                ) : (
                  <span>{t('auth.loginBtn')}</span>
                )}
              </button>

              <div className="text-center mt-6">
                <p className="text-gray-600">
                  {t('auth.noAccount')}{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
                  >
                    {t('auth.registerFree')}
                  </button>
                </p>
              </div>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-5">
              <div className="space-y-2">
                <label htmlFor="businessName" className="block text-sm font-medium text-gray-700">
                  {t('auth.businessName')}
                </label>
                <div className="relative">
                  <Store className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="businessName"
                    name="businessName"
                    type="text"
                    required
                    value={formData.businessName}
                    onChange={handleChange}
                    className={`w-full pl-11 pr-4 py-3 border ${
                      validationErrors.businessName ? 'border-red-300' : 'border-gray-300'
                    } rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none`}
                    placeholder={t('auth.businessPlaceholder')}
                  />
                </div>
                {validationErrors.businessName && (
                  <p className="text-xs text-red-600 mt-1">{validationErrors.businessName}</p>
                )}
              </div>

              <div className="space-y-2">
                <label htmlFor="register-email" className="block text-sm font-medium text-gray-700">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="register-email"
                    name="email"
                    type="email"
                    required
                    value={formData.email}
                    onChange={handleChange}
                    className={`w-full pl-11 pr-4 py-3 border ${
                      validationErrors.email ? 'border-red-300' : 'border-gray-300'
                    } rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none`}
                    placeholder={t('auth.emailPlaceholder')}
                  />
                </div>
                {validationErrors.email && (
                  <p className="text-xs text-red-600 mt-1">{validationErrors.email}</p>
                )}
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="register-password"
                  className="block text-sm font-medium text-gray-700"
                >
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="register-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={formData.password}
                    onChange={handleChange}
                    className={`w-full pl-11 pr-12 py-3 border ${
                      validationErrors.password ? 'border-red-300' : 'border-gray-300'
                    } rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none`}
                    placeholder={t('auth.passwordPlaceholder')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                {validationErrors.password && (
                  <p className="text-xs text-red-600 mt-1">{validationErrors.password}</p>
                )}
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="confirmPassword"
                  className="block text-sm font-medium text-gray-700"
                >
                  {t('auth.confirmPassword')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="confirmPassword"
                    name="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    value={formData.confirmPassword}
                    onChange={handleChange}
                    className={`w-full pl-11 pr-12 py-3 border ${
                      validationErrors.confirmPassword ? 'border-red-300' : 'border-gray-300'
                    } rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none`}
                    placeholder={t('auth.confirmPasswordPlaceholder')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-5 h-5" />
                    ) : (
                      <Eye className="w-5 h-5" />
                    )}
                  </button>
                </div>
                {validationErrors.confirmPassword && (
                  <p className="text-xs text-red-600 mt-1">{validationErrors.confirmPassword}</p>
                )}
              </div>

              <div className="flex items-center">
                <label className="flex items-center cursor-pointer group">
                  <input
                    type="checkbox"
                    name="rememberMe"
                    checked={formData.rememberMe}
                    onChange={handleChange}
                    className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500 transition-all"
                  />
                  <span className="ml-2 text-sm text-gray-700 group-hover:text-gray-900 transition-colors">
                    {t('auth.keepSignedIn')}
                  </span>
                </label>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <p className="text-sm text-blue-800">
                  <span className="font-semibold">{t('auth.trialPromo')}</span>{' '}
                  {t('auth.trialPromoDesc')}
                </p>
              </div>

              <button
                type="submit"
                disabled={loading || Object.keys(validationErrors).length > 0}
                className="w-full bg-gradient-to-r from-blue-600 to-cyan-600 text-white py-3 rounded-lg font-medium hover:from-blue-700 hover:to-cyan-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-all duration-300 transform hover:scale-105 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none flex items-center justify-center gap-2 shadow-lg"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t('auth.creatingAccount')}</span>
                  </>
                ) : (
                  <span>{t('auth.createAccountBtn')}</span>
                )}
              </button>

              <div className="text-center mt-6">
                <p className="text-gray-600">
                  {t('auth.hasAccount')}{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
                  >
                    {t('auth.signInLink')}
                  </button>
                </p>
              </div>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-5">
              <div className="text-center mb-6">
                <p className="text-gray-600">{t('auth.forgotInstructions')}</p>
              </div>

              <div className="space-y-2">
                <label htmlFor="forgot-email" className="block text-sm font-medium text-gray-700">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="forgot-email"
                    name="email"
                    type="email"
                    required
                    value={resetData.email}
                    onChange={(e) => setResetData({ ...resetData, email: e.target.value })}
                    className="w-full pl-11 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none"
                    placeholder={t('auth.emailPlaceholder')}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-blue-600 to-cyan-600 text-white py-3 rounded-lg font-medium hover:from-blue-700 hover:to-cyan-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-all duration-300 transform hover:scale-105 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none flex items-center justify-center gap-2 shadow-lg"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t('auth.sending')}</span>
                  </>
                ) : (
                  <span>{t('auth.sendRecovery')}</span>
                )}
              </button>

              <div className="text-center space-y-2 mt-4">
                <div>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-sm text-indigo-600 hover:text-indigo-700 font-medium transition-colors"
                  >
                    {t('auth.alreadyHaveCode')}
                  </button>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
                  >
                    {t('auth.backToLogin')}
                  </button>
                </div>
              </div>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleResetPassword} className="space-y-5">
              <div className="text-center mb-6">
                <p className="text-gray-600">{t('auth.resetInstructions')}</p>
              </div>

              <div className="space-y-2">
                <label htmlFor="reset-token" className="block text-sm font-medium text-gray-700">
                  {t('auth.resetCode')}
                </label>
                <input
                  id="reset-token"
                  name="token"
                  type="text"
                  required
                  value={resetData.token}
                  onChange={(e) => setResetData({ ...resetData, token: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none"
                  placeholder={t('auth.resetCodePlaceholder')}
                />
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="reset-new-password"
                  className="block text-sm font-medium text-gray-700"
                >
                  {t('auth.newPassword')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="reset-new-password"
                    name="newPassword"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={resetData.newPassword}
                    onChange={(e) => setResetData({ ...resetData, newPassword: e.target.value })}
                    className="w-full pl-11 pr-12 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none"
                    placeholder={t('auth.passwordPlaceholder')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="reset-confirm-password"
                  className="block text-sm font-medium text-gray-700"
                >
                  {t('auth.confirmNewPassword')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    id="reset-confirm-password"
                    name="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    value={resetData.confirmPassword}
                    onChange={(e) =>
                      setResetData({ ...resetData, confirmPassword: e.target.value })
                    }
                    className="w-full pl-11 pr-12 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 outline-none"
                    placeholder={t('auth.confirmPasswordPlaceholder')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-5 h-5" />
                    ) : (
                      <Eye className="w-5 h-5" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-blue-600 to-cyan-600 text-white py-3 rounded-lg font-medium hover:from-blue-700 hover:to-cyan-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-all duration-300 transform hover:scale-105 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none flex items-center justify-center gap-2 shadow-lg"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t('auth.updating')}</span>
                  </>
                ) : (
                  <span>{t('auth.updatePasswordBtn')}</span>
                )}
              </button>

              <div className="text-center mt-6">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
                >
                  {t('auth.backToLogin')}
                </button>
              </div>
            </form>
          )}
        </div>

        <p className="text-center text-sm text-gray-600 mt-6">{t('auth.tagline')}</p>
      </div>
    </div>
  );
};

export default Login;
