import { useState, useEffect, useCallback } from 'react';
import { reportsAPI } from '../services/api';
import { useLanguage } from '../i18n/LanguageContext';
import { formatDisplayDate } from '../utils/dateUtils';
import {
  DollarSign,
  ShoppingBag,
  Truck,
  Plus,
  ClipboardList,
  Package,
  BarChart3,
  Calendar,
  TrendingUp,
  AlertCircle,
  Sparkles,
  ChartSpline
} from 'lucide-react';

function Dashboard({ onNavigate, selectedDate }) {
  const { t, lang } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [summary, setSummary] = useState({
    totalSales: 0,
    orderCount: 0,
    deliveryCount: 0,
    products: []
  });

  const loadDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await reportsAPI.getDaily(selectedDate);
      const reportData = response.data;

      if (!reportData || !reportData.data || !reportData.data.totals) {
        throw new Error('Estructura de respuesta inválida');
      }

      setSummary({
        totalSales: Number.parseFloat(reportData.data.totals.sales) || 0,
        orderCount: Number.parseInt(reportData.data.totals.orders, 10) || 0,
        deliveryCount: Number.parseInt(reportData.data.totals.delivery_orders, 10) || 0,
        products: reportData.data.products || []
      });
    } catch (err) {
      const errorMessage = err.response?.data?.error || err.message || 'Error desconocido';
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 md:py-20">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 md:h-16 md:w-16 border-4 border-blue-200 border-t-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600 text-sm md:text-base">{t('dashboard.loading')}</p>
        </div>
      </div>
    );
  }

  const avgOrderValue =
    summary.orderCount > 0 ? (summary.totalSales / summary.orderCount).toFixed(2) : '0.00';

  return (
    <div className="space-y-4 md:space-y-6 animate-fadeIn">
      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6 transform transition-all duration-300 hover:shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-xl md:text-2xl font-bold text-gray-800 flex items-center">
              <Sparkles className="w-5 h-5 md:w-6 md:h-6 mr-2 text-blue-600" />
              {t('dashboard.title')}
            </h2>
            <p className="text-xs md:text-sm text-gray-500 mt-1">
              {formatDisplayDate(selectedDate, lang)}
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 animate-slideDown">
          <div className="flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-red-800">{t('common.error')}</p>
              <p className="text-xs md:text-sm text-red-700 mt-1">{error}</p>
              <button
                onClick={loadDashboardData}
                className="text-xs text-red-600 hover:text-red-800 underline mt-2"
              >
                {t('common.retry')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-xl shadow-lg p-4 md:p-6 transform transition-all duration-300 hover:scale-105 hover:shadow-xl animate-slideUp">
          <div className="flex items-center justify-between mb-2">
            <div className="flex-1">
              <p className="text-xs md:text-sm opacity-90 font-medium">
                {t('dashboard.totalSales')}
              </p>
              <p className="text-2xl md:text-3xl font-bold mt-1 md:mt-2">
                ${summary.totalSales.toFixed(2)}
              </p>
            </div>
            <DollarSign className="w-10 h-10 md:w-12 md:h-12 opacity-80" />
          </div>
          <div className="flex items-center text-xs opacity-80 mt-2">
            <TrendingUp className="w-3 h-3 mr-1" />
            <span>{t('dashboard.dailyIncome')}</span>
          </div>
        </div>

        <div
          className="bg-gradient-to-br from-blue-500 to-cyan-600 text-white rounded-xl shadow-lg p-4 md:p-6 transform transition-all duration-300 hover:scale-105 hover:shadow-xl animate-slideUp"
          style={{ animationDelay: '0.1s' }}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex-1">
              <p className="text-xs md:text-sm opacity-90 font-medium">{t('dashboard.orders')}</p>
              <p className="text-2xl md:text-3xl font-bold mt-1 md:mt-2">{summary.orderCount}</p>
            </div>
            <ShoppingBag className="w-10 h-10 md:w-12 md:h-12 opacity-80" />
          </div>
          <div className="text-xs opacity-80 mt-2">
            {t('dashboard.avgPrefix')} ${avgOrderValue}
          </div>
        </div>

        <div
          className="bg-gradient-to-br from-indigo-500 to-purple-600 text-white rounded-xl shadow-lg p-4 md:p-6 transform transition-all duration-300 hover:scale-105 hover:shadow-xl animate-slideUp"
          style={{ animationDelay: '0.2s' }}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex-1">
              <p className="text-xs md:text-sm opacity-90 font-medium">
                {t('dashboard.deliveries')}
              </p>
              <p className="text-2xl md:text-3xl font-bold mt-1 md:mt-2">{summary.deliveryCount}</p>
            </div>
            <Truck className="w-10 h-10 md:w-12 md:h-12 opacity-80" />
          </div>
          <div className="text-xs opacity-80 mt-2">
            {summary.orderCount > 0
              ? `${Math.round((summary.deliveryCount / summary.orderCount) * 100)}${t('dashboard.ofTotal')}`
              : t('dashboard.noOrdersShort')}
          </div>
        </div>

        <div
          className="bg-gradient-to-br from-violet-500 to-indigo-600 text-white rounded-xl shadow-lg p-4 md:p-6 transform transition-all duration-300 hover:scale-105 hover:shadow-xl animate-slideUp"
          style={{ animationDelay: '0.3s' }}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex-1">
              <p className="text-xs md:text-sm opacity-90 font-medium">{t('dashboard.products')}</p>
              <p className="text-2xl md:text-3xl font-bold mt-1 md:mt-2">
                {summary.products.length}
              </p>
            </div>
            <Package className="w-10 h-10 md:w-12 md:h-12 opacity-80" />
          </div>
          <div className="text-xs opacity-80 mt-2">{t('dashboard.differentTypes')}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-2 md:gap-3">
        <button
          onClick={() => onNavigate('newOrder')}
          className="bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white font-semibold py-3 md:py-4 px-3 md:px-6 rounded-xl shadow-lg transition-all duration-300 transform hover:scale-105 hover:shadow-xl flex flex-col items-center justify-center space-y-1"
        >
          <Plus className="w-5 h-5 md:w-6 md:h-6" />
          <span className="text-xs md:text-sm">{t('dashboard.newOrder')}</span>
        </button>

        <button
          onClick={() => onNavigate('orders')}
          className="bg-gradient-to-r from-sky-500 to-blue-500 hover:from-sky-600 hover:to-blue-600 text-white font-semibold py-3 md:py-4 px-3 md:px-6 rounded-xl shadow-lg transition-all duration-300 transform hover:scale-105 hover:shadow-xl flex flex-col items-center justify-center space-y-1"
        >
          <ClipboardList className="w-5 h-5 md:w-6 md:h-6" />
          <span className="text-xs md:text-sm">{t('dashboard.viewOrders')}</span>
        </button>

        <button
          onClick={() => onNavigate('products')}
          className="bg-gradient-to-r from-indigo-500 to-purple-500 hover:from-indigo-600 hover:to-purple-600 text-white font-semibold py-3 md:py-4 px-3 md:px-6 rounded-xl shadow-lg transition-all duration-300 transform hover:scale-105 hover:shadow-xl flex flex-col items-center justify-center space-y-1"
        >
          <Package className="w-5 h-5 md:w-6 md:h-6" />
          <span className="text-xs md:text-sm">{t('dashboard.products')}</span>
        </button>

        <button
          onClick={() => onNavigate('report')}
          className="bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 text-white font-semibold py-3 md:py-4 px-3 md:px-6 rounded-xl shadow-lg transition-all duration-300 transform hover:scale-105 hover:shadow-xl flex flex-col items-center justify-center space-y-1"
        >
          <BarChart3 className="w-5 h-5 md:w-6 md:h-6" />
          <span className="text-xs md:text-sm">{t('dashboard.reports')}</span>
        </button>

        <button
          onClick={() => onNavigate('openDays')}
          className="bg-gradient-to-r from-violet-500 to-indigo-500 hover:from-violet-600 hover:to-indigo-600 text-white font-semibold py-3 md:py-4 px-3 md:px-6 rounded-xl shadow-lg transition-all duration-300 transform hover:scale-105 hover:shadow-xl flex flex-col items-center justify-center space-y-1"
        >
          <Calendar className="w-5 h-5 md:w-6 md:h-6" />
          <span className="text-xs md:text-sm">{t('dashboard.openDays')}</span>
        </button>

        <button
          onClick={() => onNavigate('charts')}
          className="bg-gradient-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-semibold py-3 md:py-4 px-3 md:px-6 rounded-xl shadow-lg transition-all duration-300 transform hover:scale-105 hover:shadow-xl flex flex-col items-center justify-center space-y-1"
        >
          <ChartSpline className="w-5 h-5 md:w-6 md:h-6" />
          <span className="text-xs md:text-sm">{t('dashboard.monthlyCharts')}</span>
        </button>

        <button
          onClick={() => onNavigate('copilot')}
          className="col-span-2 md:col-span-3 bg-gradient-to-r from-blue-700 via-indigo-600 to-cyan-600 hover:from-blue-800 hover:to-cyan-700 text-white font-semibold py-3 md:py-4 px-4 rounded-xl shadow-lg transition-all duration-300 transform hover:scale-[1.01] hover:shadow-xl flex items-center justify-center space-x-2"
        >
          <Sparkles className="w-5 h-5" />
          <span className="text-xs md:text-sm">{t('nav.copilot')}</span>
        </button>
      </div>

      {summary.products.length > 0 && (
        <div
          className="bg-white rounded-xl shadow-sm border border-blue-50 overflow-hidden animate-slideUp"
          style={{ animationDelay: '0.4s' }}
        >
          <div className="px-4 md:px-6 py-3 md:py-4 bg-gradient-to-r from-blue-50 to-cyan-50 border-b border-blue-100">
            <h3 className="text-base md:text-lg font-semibold text-gray-800 flex items-center">
              <Package className="w-4 h-4 md:w-5 md:h-5 mr-2" />
              {t('dashboard.salesByProduct')}
            </h3>
          </div>

          <div className="block md:hidden divide-y divide-gray-200">
            {summary.products.map((product, idx) => (
              <div key={idx} className="p-4 hover:bg-blue-50 transition-colors">
                <div className="flex items-start justify-between mb-2">
                  <div className="flex-1">
                    <div className="flex items-center space-x-2 mb-1">
                      <span className="font-semibold text-gray-900 text-sm">{product.name}</span>
                      {product.is_small && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-gradient-to-r from-green-400 to-emerald-500 text-white">
                          {t('common.promoBadge')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-600 capitalize">{product.masa || '-'}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-blue-700">
                      {product.quantity} {t('common.units')}
                    </p>
                    <p className="text-xs text-teal-600 font-semibold">
                      ${Number.parseFloat(product.total).toFixed(2)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t('dashboard.product')}
                  </th>
                  <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t('dashboard.masa')}
                  </th>
                  <th className="px-4 lg:px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t('dashboard.quantity')}
                  </th>
                  <th className="px-4 lg:px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t('common.total')}
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {summary.products.map((product, index) => (
                  <tr key={index} className="hover:bg-blue-50 transition-colors duration-150">
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-900">
                      <div className="flex items-center space-x-2">
                        <span>{product.name}</span>
                        {product.is_small && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
                            {t('common.promoBadge')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600 capitalize">
                      {product.masa || '-'}
                    </td>
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-900 text-right font-medium">
                      {product.quantity}
                    </td>
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-blue-600 text-right font-semibold">
                      ${Number.parseFloat(product.total).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {summary.orderCount === 0 && !loading && !error && (
        <div className="bg-gradient-to-br from-blue-50 to-cyan-50 rounded-xl shadow-lg p-8 md:p-12 text-center border-2 border-dashed border-blue-200 animate-fadeIn">
          <Package className="w-12 h-12 md:w-16 md:h-16 mx-auto mb-4 text-blue-300" />
          <h3 className="text-lg md:text-xl font-bold text-blue-900 mb-2">
            {t('dashboard.emptyTitle')}
          </h3>
          <p className="text-sm md:text-base text-blue-600 mb-4">{t('dashboard.emptyDesc')}</p>
          <button
            onClick={() => onNavigate('newOrder')}
            className="bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white font-semibold py-2 px-4 md:px-6 rounded-lg transition-all duration-300 transform hover:scale-105 inline-flex items-center space-x-2 text-sm md:text-base"
          >
            <Plus className="w-4 h-4" />
            <span>{t('dashboard.createFirstOrder')}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default Dashboard;
