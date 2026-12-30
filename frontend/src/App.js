import { useState, useEffect, useCallback } from 'react';
import {
  LogOut,
  User,
  Menu,
  X as CloseIcon,
  Store,
  BarChart3,
  Home,
  Package,
  ShoppingCart,
  ClipboardList,
  FileText,
  Calendar,
  Globe,
  Bot
} from 'lucide-react';

import { LanguageProvider, useLanguage } from './i18n/LanguageContext';
import { getLocalDateString } from './utils/dateUtils';
import Login from './components/Auth/Login';
import Dashboard from './components/Dashboard';
import NewOrder from './components/NewOrder';
import OrdersList from './components/OrdersList';
import Products from './components/Products';
import DailyReport from './components/DailyReport';
import OpenDays from './components/OpenDays';
import MonthlyCharts from './components/MonthlyCharts';
import Copilot from './components/Copilot';

import {
  isAuthenticated,
  logout,
  getUserFromStorage,
  loginWithRemember,
  TokenManager
} from './services/auth';

function AppContent() {
  const { t, lang, toggleLang } = useLanguage();
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [currentView, setCurrentView] = useState('dashboard');
  const [editingOrder, setEditingOrder] = useState(null);
  const [selectedDate, setSelectedDate] = useState(() => getLocalDateString());
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        if (isAuthenticated()) {
          const user = getUserFromStorage();
          setCurrentUser(user);
          setIsLoggedIn(true);
        } else {
          const rememberToken = TokenManager.getRememberToken();
          if (rememberToken) {
            try {
              const response = await loginWithRemember(rememberToken);
              setCurrentUser(response.user);
              setIsLoggedIn(true);
            } catch {
              TokenManager.setRememberToken(null);
            }
          }
        }
      } finally {
        setIsCheckingAuth(false);
      }
    };

    checkAuth();
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      setCurrentUser(null);
      setIsLoggedIn(false);
      setCurrentView('dashboard');
    };

    window.addEventListener('adia:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('adia:unauthorized', handleUnauthorized);
  }, []);

  useEffect(() => {
    const titles = {
      dashboard: t('nav.dashboard'),
      newOrder: t('nav.newOrder'),
      orders: t('nav.orders'),
      products: t('nav.products'),
      report: t('nav.reports'),
      openDays: t('nav.openDays'),
      charts: t('nav.charts'),
      copilot: t('nav.copilot')
    };

    const businessName = currentUser?.businessName || t('common.salesSystem');
    document.title = `${titles[currentView] || 'ADIA'} - ${businessName}`;
  }, [currentView, currentUser, t]);

  useEffect(() => {
    setShowMobileMenu(false);
    setShowUserMenu(false);
  }, [currentView]);

  const handleLoginSuccess = useCallback((user) => {
    setCurrentUser(user);
    setIsLoggedIn(true);
    setCurrentView('dashboard');
  }, []);

  const handleLogout = async () => {
    try {
      await logout();
    } finally {
      setCurrentUser(null);
      setIsLoggedIn(false);
      setCurrentView('dashboard');
      setShowUserMenu(false);
      setShowMobileMenu(false);
    }
  };

  const navigate = (view, options = {}) => {
    setCurrentView(view);
    if (options.editOrder) {
      setEditingOrder(options.editOrder);
    } else {
      setEditingOrder(null);
    }
  };

  const renderView = () => {
    switch (currentView) {
      case 'dashboard':
        return <Dashboard onNavigate={navigate} selectedDate={selectedDate} />;
      case 'newOrder':
        return (
          <NewOrder
            onNavigate={navigate}
            editingOrder={editingOrder}
            selectedDate={selectedDate}
          />
        );
      case 'orders':
        return <OrdersList onNavigate={navigate} selectedDate={selectedDate} />;
      case 'products':
        return <Products onNavigate={navigate} />;
      case 'report':
        return (
          <DailyReport
            onNavigate={navigate}
            selectedDate={selectedDate}
            onDateChange={setSelectedDate}
          />
        );
      case 'charts':
        return <MonthlyCharts onNavigate={navigate} />;
      case 'openDays':
        return <OpenDays onNavigate={navigate} />;
      case 'copilot':
        return <Copilot onNavigate={navigate} />;
      default:
        return <Dashboard onNavigate={navigate} selectedDate={selectedDate} />;
    }
  };

  const getTrialDaysRemaining = () => {
    if (!currentUser || !currentUser.trialEndsAt) return 0;
    const diffTime = new Date(currentUser.trialEndsAt) - new Date();
    return Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  const trialDaysRemaining = getTrialDaysRemaining();
  const showTrialWarning = trialDaysRemaining <= 5 && trialDaysRemaining > 0;
  const isActiveView = (view) => currentView === view;

  const navItems = [
    { key: 'dashboard', label: t('nav.home'), icon: Home },
    { key: 'products', label: t('nav.products'), icon: Package },
    { key: 'newOrder', label: t('nav.newOrder'), icon: ShoppingCart },
    { key: 'orders', label: t('nav.orders'), icon: ClipboardList },
    { key: 'report', label: t('nav.reports'), icon: FileText },
    { key: 'charts', label: t('nav.charts'), icon: BarChart3 },
    { key: 'openDays', label: t('nav.openDays'), icon: Calendar },
    { key: 'copilot', label: t('nav.copilot'), icon: Bot }
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
      <header className="bg-gradient-to-r from-blue-600 via-cyan-600 to-blue-500 text-white shadow-xl sticky top-0 z-50">
        <div className="container mx-auto px-3 xl:px-4 py-3">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center space-x-2 min-w-0 shrink">
              <Store className="w-6 h-6 md:w-7 md:h-7 flex-shrink-0" />
              <div className="min-w-0">
                <h1 className="text-base md:text-lg font-bold truncate max-w-[160px] sm:max-w-[260px] xl:max-w-[165px]">
                  {currentUser?.businessName || t('common.salesSystem')}
                </h1>
                <p className="text-[11px] opacity-90 hidden sm:block truncate">
                  {t('common.salesSystem')}
                </p>
              </div>
            </div>

            {/* Desktop Navigation (>=1280px) */}
            <nav className="hidden xl:flex items-center gap-1 min-w-0">
              {navItems.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  onClick={() => navigate(key)}
                  className={`text-xs px-2 py-1.5 rounded-lg transition-all flex items-center gap-1 whitespace-nowrap shrink-0 ${
                    isActiveView(key)
                      ? 'bg-white bg-opacity-30 font-semibold shadow-sm'
                      : 'bg-white bg-opacity-10 hover:bg-opacity-20'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>

            {/* Desktop User & Language Controls (>=1280px) */}
            <div className="hidden xl:flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleLang}
                aria-label={t('nav.toggleLanguage')}
                className="flex items-center gap-1 bg-white bg-opacity-15 hover:bg-opacity-25 px-2 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0"
              >
                <Globe className="w-3.5 h-3.5 flex-shrink-0" />
                <span>{lang === 'es' ? 'ES | EN' : 'EN | ES'}</span>
              </button>

              <div className="relative">
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className="flex items-center gap-1.5 bg-white bg-opacity-20 hover:bg-opacity-30 px-2.5 py-1.5 rounded-lg transition-all whitespace-nowrap"
                >
                  <User className="w-4 h-4 flex-shrink-0" />
                  <span className="text-xs max-w-[95px] truncate">{currentUser?.email}</span>
                </button>

                {showUserMenu && (
                  <div className="absolute right-0 mt-2 w-64 bg-white rounded-lg shadow-xl py-2 z-50 animate-fade-in">
                    <div className="px-4 py-3 border-b border-gray-200">
                      <p className="text-sm font-medium text-gray-900 truncate">
                        {currentUser?.businessName}
                      </p>
                      <p className="text-xs text-gray-600 truncate">{currentUser?.email}</p>
                      {trialDaysRemaining > 0 && (
                        <p className="text-xs text-blue-600 mt-1">
                          {t('nav.trialPrefix')} {trialDaysRemaining} {t('nav.trialRemaining')}
                        </p>
                      )}
                    </div>

                    <button
                      onClick={handleLogout}
                      className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors"
                    >
                      <LogOut className="w-4 h-4" />
                      {t('nav.logout')}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile / Tablet / Compact Laptop Controls (<1280px) */}
            <div className="flex xl:hidden items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleLang}
                aria-label={t('nav.toggleLanguage')}
                className="flex items-center gap-1 bg-white bg-opacity-15 hover:bg-opacity-25 px-2 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{lang === 'es' ? 'ES | EN' : 'EN | ES'}</span>
              </button>

              <button
                onClick={() => setShowMobileMenu(!showMobileMenu)}
                aria-label={t('nav.toggleMenu')}
                className="p-2 hover:bg-white hover:bg-opacity-20 rounded-lg transition-all"
              >
                {showMobileMenu ? (
                  <CloseIcon className="w-6 h-6" />
                ) : (
                  <Menu className="w-6 h-6" />
                )}
              </button>
            </div>
          </div>

          {showTrialWarning && (
            <div className="mt-2 bg-yellow-500 bg-opacity-20 px-3 py-1.5 rounded-lg text-center text-xs">
              {trialDaysRemaining} {t('nav.trialBanner')}
            </div>
          )}
        </div>

        {showMobileMenu && (
          <div className="xl:hidden bg-blue-700 border-t border-blue-500 animate-slide-down">
            <div className="container mx-auto px-4 py-4 space-y-2">
              {navItems.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  onClick={() => navigate(key)}
                  className={`w-full text-left px-4 py-3 rounded-lg transition-all text-sm font-medium flex items-center space-x-3 ${
                    isActiveView(key)
                      ? 'bg-white bg-opacity-30'
                      : 'bg-white bg-opacity-10 hover:bg-opacity-20'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span>{label}</span>
                </button>
              ))}

              <div className="border-t border-blue-500 pt-2 mt-2">
                <div className="px-4 py-2 text-xs text-blue-100">
                  <p className="font-medium truncate">{currentUser?.email}</p>
                  {trialDaysRemaining > 0 && (
                    <p className="mt-1">
                      {t('nav.trialPrefix')} {trialDaysRemaining} {t('nav.trialRemaining')}
                    </p>
                  )}
                </div>

                <button
                  onClick={handleLogout}
                  className="w-full text-left px-4 py-3 bg-red-500 bg-opacity-80 hover:bg-opacity-100 rounded-lg transition-all text-sm font-medium flex items-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  {t('nav.logout')}
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {(showUserMenu || showMobileMenu) && (
        <div
          className="fixed inset-0 z-40 bg-black bg-opacity-20"
          onClick={() => {
            setShowUserMenu(false);
            setShowMobileMenu(false);
          }}
        />
      )}

      <main className="container mx-auto px-2 sm:px-4 py-4 md:py-6 max-w-7xl">{renderView()}</main>

      <footer className="bg-white border-t border-blue-100 mt-8 py-4 shadow-sm">
        <div className="container mx-auto px-4 text-center">
          <p className="text-xs md:text-sm font-medium text-gray-600">
            {t('common.salesSystem')} - {currentUser?.businessName}
          </p>
          <p className="text-xs mt-1 text-gray-500">
            {new Date().toLocaleDateString(lang === 'en' ? 'en-US' : 'es-SV', {
              timeZone: 'America/El_Salvador',
              weekday: 'long',
              year: 'numeric',
              month: 'long',
              day: 'numeric'
            })}
          </p>
        </div>
      </footer>
    </div>
  );
}

function App() {
  return (
    <LanguageProvider>
      <AppContent />
    </LanguageProvider>
  );
}

export default App;
