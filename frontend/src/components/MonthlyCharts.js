import { useState, useEffect, useCallback } from 'react';
import { reportsAPI } from '../services/api';
import { useLanguage } from '../i18n/LanguageContext';
import {
  formatBusinessMonthYear,
  formatDayNumber,
  getBusinessYearMonth,
  getMonthDateRange,
  normalizeDateString
} from '../utils/dateUtils';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer
} from 'recharts';
import {
  TrendingUp,
  BarChart3,
  PieChart as PieChartIcon,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  DollarSign,
  Package,
  AlertCircle,
  Download
} from 'lucide-react';

function MonthlyCharts({ onNavigate }) {
  const { t, lang } = useLanguage();
  const [chartType, setChartType] = useState('ingresos');
  const [viewType, setViewType] = useState('bar');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [selectedPeriod, setSelectedPeriod] = useState(() => getBusinessYearMonth());

  const loadMonthlyData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const { year, month } = selectedPeriod;
      const { startDate, endDate } = getMonthDateRange(year, month);

      const response = await reportsAPI.getSummary(startDate, endDate);
      setData(response.data.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedPeriod]);

  useEffect(() => {
    loadMonthlyData();
  }, [loadMonthlyData]);

  const goToPreviousMonth = () => {
    setSelectedPeriod(({ year, month }) =>
      month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 }
    );
  };

  const goToNextMonth = () => {
    setSelectedPeriod(({ year, month }) =>
      month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 }
    );
  };

  const prepareChartData = () => {
    if (!data) return [];

    if (chartType === 'ingresos') {
      const sorted = [...(data.daily_sales || [])].sort((a, b) =>
        normalizeDateString(a.business_day).localeCompare(normalizeDateString(b.business_day))
      );
      return sorted.map((day) => ({
        label: String(formatDayNumber(day.business_day)),
        rawDate: normalizeDateString(day.business_day),
        ventas: Number.parseFloat(day.sales ?? 0),
        secondary: Number.parseInt(day.orders ?? 0, 10)
      }));
    }

    if (chartType === 'productos') {
      return (data.products_breakdown || []).map((item) => ({
        label: item.name,
        ventas: Number.parseFloat(item.total ?? 0),
        secondary: Number.parseInt(item.quantity ?? 0, 10)
      }));
    }

    return (data.top_products || []).map((item) => ({
      label: item.name,
      ventas: Number.parseFloat(item.total ?? 0),
      secondary: Number.parseInt(item.quantity ?? 0, 10)
    }));
  };

  const chartData = prepareChartData();
  const secondarySeriesName =
    chartType === 'ingresos' ? t('monthlyCharts.ordersLabel') : t('monthlyCharts.quantityLabel');

  const handleExportChartCsv = () => {
    if (!chartData.length) return;

    const firstCol =
      chartType === 'ingresos' ? t('monthlyCharts.dateCol') : t('monthlyCharts.productCol');
    const headers = [firstCol, t('monthlyCharts.salesLabel'), secondarySeriesName];
    const escapeCell = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n\r]/.test(s) || s.startsWith("'") ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const rows = chartData.map((row) =>
      [
        escapeCell(row.rawDate || row.label),
        Number(row.ventas).toFixed(2),
        row.secondary
      ].join(',')
    );

    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    const ym = `${selectedPeriod.year}-${String(selectedPeriod.month + 1).padStart(2, '0')}`;
    const slug = t(`monthlyCharts.csvSlugs.${chartType}`);
    link.href = url;
    link.setAttribute('download', `adia_${slug}_${ym}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'];

  const monthName = formatBusinessMonthYear(selectedPeriod.year, selectedPeriod.month, lang);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-200 border-t-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600 text-sm">{t('monthlyCharts.loading')}</p>
        </div>
      </div>
    );
  }

  const totalSales = Number.parseFloat(data?.totals?.total_sales ?? 0);
  const totalOrders = Number.parseInt(data?.totals?.total_orders ?? 0, 10);
  const avgOrder = totalOrders > 0 ? (totalSales / totalOrders).toFixed(2) : '0.00';

  return (
    <div className="space-y-4 md:space-y-6 animate-fadeIn px-2 md:px-0">
      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl md:text-2xl font-bold text-gray-800 flex items-center">
            <TrendingUp className="w-5 h-5 md:w-6 md:h-6 mr-2 text-blue-600" />
            {t('monthlyCharts.title')}
          </h2>
          <button
            onClick={() => onNavigate('dashboard')}
            className="flex items-center space-x-2 text-gray-500 hover:text-gray-700 transition-colors text-sm md:text-base"
          >
            <ArrowLeft className="w-4 h-4 md:w-5 md:h-5" />
            <span className="hidden sm:inline">{t('common.back')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4">
          <div className="flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-red-700">{error}</p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6">
        <div className="flex items-center justify-between mb-6">
          <button
            onClick={goToPreviousMonth}
            aria-label={t('common.prevMonth')}
            className="p-2 hover:bg-blue-50 rounded-lg transition-colors"
          >
            <ChevronLeft className="w-5 h-5 text-gray-600" />
          </button>

          <h3 className="text-lg md:text-xl font-bold text-gray-800 capitalize">{monthName}</h3>

          <button
            onClick={goToNextMonth}
            aria-label={t('common.nextMonth')}
            className="p-2 hover:bg-blue-50 rounded-lg transition-colors"
          >
            <ChevronRight className="w-5 h-5 text-gray-600" />
          </button>
        </div>

        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 mb-2">
            {t('monthlyCharts.dataType')}
          </label>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <button
              onClick={() => setChartType('ingresos')}
              className={`py-2 px-4 rounded-lg font-semibold transition-all flex items-center justify-center space-x-2 ${
                chartType === 'ingresos'
                  ? 'bg-gradient-to-r from-blue-600 to-cyan-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <DollarSign className="w-4 h-4" />
              <span className="text-sm">{t('monthlyCharts.incomeTab')}</span>
            </button>

            <button
              onClick={() => setChartType('productos')}
              className={`py-2 px-4 rounded-lg font-semibold transition-all flex items-center justify-center space-x-2 ${
                chartType === 'productos'
                  ? 'bg-gradient-to-r from-blue-600 to-cyan-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <Package className="w-4 h-4" />
              <span className="text-sm">{t('monthlyCharts.productsTab')}</span>
            </button>

            <button
              onClick={() => setChartType('top5')}
              className={`py-2 px-4 rounded-lg font-semibold transition-all flex items-center justify-center space-x-2 col-span-2 md:col-span-1 ${
                chartType === 'top5'
                  ? 'bg-gradient-to-r from-blue-600 to-cyan-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span className="text-sm">{t('monthlyCharts.top5Tab')}</span>
            </button>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            {t('monthlyCharts.chartType')}
          </label>
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={() => setViewType('bar')}
              className={`py-2 px-4 rounded-lg font-semibold transition-all flex items-center justify-center space-x-2 ${
                viewType === 'bar'
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span className="text-sm">{t('monthlyCharts.barChart')}</span>
            </button>

            <button
              onClick={() => setViewType('line')}
              className={`py-2 px-4 rounded-lg font-semibold transition-all flex items-center justify-center space-x-2 ${
                viewType === 'line'
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span className="text-sm">{t('monthlyCharts.lineChart')}</span>
            </button>

            <button
              onClick={() => setViewType('pie')}
              className={`py-2 px-4 rounded-lg font-semibold transition-all flex items-center justify-center space-x-2 ${
                viewType === 'pie'
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <PieChartIcon className="w-4 h-4" />
              <span className="text-sm">{t('monthlyCharts.pieChart')}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 md:gap-4">
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-xl shadow-lg p-4 text-center">
          <DollarSign className="w-8 h-8 mx-auto mb-2 opacity-80" />
          <p className="text-2xl font-bold">${totalSales.toFixed(2)}</p>
          <p className="text-xs opacity-90 mt-1">{t('monthlyCharts.totalSales')}</p>
        </div>

        <div className="bg-gradient-to-br from-blue-500 to-cyan-600 text-white rounded-xl shadow-lg p-4 text-center">
          <Package className="w-8 h-8 mx-auto mb-2 opacity-80" />
          <p className="text-2xl font-bold">{totalOrders}</p>
          <p className="text-xs opacity-90 mt-1">{t('monthlyCharts.orders')}</p>
        </div>

        <div className="bg-gradient-to-br from-indigo-500 to-purple-600 text-white rounded-xl shadow-lg p-4 text-center">
          <TrendingUp className="w-8 h-8 mx-auto mb-2 opacity-80" />
          <p className="text-2xl font-bold">${avgOrder}</p>
          <p className="text-xs opacity-90 mt-1">{t('monthlyCharts.average')}</p>
        </div>
      </div>

      {chartData.length > 0 ? (
        <div className="bg-white rounded-xl shadow-lg border border-blue-100 p-4 md:p-6">
          <div className="h-64 md:h-96">
            <ResponsiveContainer width="100%" height="100%">
              {viewType === 'bar' && (
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="label" stroke="#6b7280" style={{ fontSize: '12px' }} />
                  <YAxis yAxisId="left" stroke="#3b82f6" style={{ fontSize: '12px' }} />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    stroke="#10b981"
                    style={{ fontSize: '12px' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#fff',
                      border: '1px solid #e5e7eb',
                      borderRadius: '8px'
                    }}
                  />
                  <Legend />
                  <Bar
                    yAxisId="left"
                    dataKey="ventas"
                    fill="#3b82f6"
                    name={t('monthlyCharts.salesLabel')}
                  />
                  <Bar
                    yAxisId="right"
                    dataKey="secondary"
                    fill="#10b981"
                    name={secondarySeriesName}
                  />
                </BarChart>
              )}

              {viewType === 'line' && (
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="label" stroke="#6b7280" style={{ fontSize: '12px' }} />
                  <YAxis yAxisId="left" stroke="#3b82f6" style={{ fontSize: '12px' }} />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    stroke="#10b981"
                    style={{ fontSize: '12px' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#fff',
                      border: '1px solid #e5e7eb',
                      borderRadius: '8px'
                    }}
                  />
                  <Legend />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="ventas"
                    stroke="#3b82f6"
                    strokeWidth={3}
                    name={t('monthlyCharts.salesLabel')}
                    dot={{ fill: '#3b82f6', r: 4 }}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="secondary"
                    stroke="#10b981"
                    strokeWidth={3}
                    name={secondarySeriesName}
                    dot={{ fill: '#10b981', r: 4 }}
                  />
                </LineChart>
              )}

              {viewType === 'pie' && (
                <PieChart>
                  <Pie
                    data={chartData}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={({ label, ventas }) =>
                      chartType === 'ingresos'
                        ? `${t('monthlyCharts.dayPrefix')} ${label}: $${Number(ventas).toFixed(2)}`
                        : `${label}: $${Number(ventas).toFixed(2)}`
                    }
                    outerRadius={90}
                    fill="#8884d8"
                    dataKey="ventas"
                    nameKey="label"
                  >
                    {chartData.map((_, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>
      ) : (
        <div className="bg-gradient-to-br from-blue-50 to-cyan-50 rounded-xl shadow-lg p-8 md:p-12 text-center border-2 border-dashed border-blue-200">
          <BarChart3 className="w-12 h-12 md:w-16 md:h-16 mx-auto mb-4 text-blue-300" />
          <h3 className="text-lg md:text-xl font-bold text-blue-900 mb-2">
            {t('monthlyCharts.emptyTitle')}
          </h3>
          <p className="text-sm md:text-base text-blue-600">{t('monthlyCharts.emptyDesc')}</p>
        </div>
      )}

      <button
        onClick={handleExportChartCsv}
        disabled={chartData.length === 0}
        className="w-full bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 px-6 rounded-xl shadow-lg transition-all transform hover:scale-[1.02] flex items-center justify-center space-x-2"
      >
        <Download className="w-5 h-5" />
        <span>{t('monthlyCharts.exportCsv')}</span>
      </button>
    </div>
  );
}

export default MonthlyCharts;
