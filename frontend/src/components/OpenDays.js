import { useState, useEffect, useCallback } from 'react';
import { openDaysAPI } from '../services/api';
import { useLanguage } from '../i18n/LanguageContext';
import {
  formatBusinessMonthYear,
  getBusinessYearMonth,
  getLocalDateString,
  getMonthDateRange,
  normalizeDateString
} from '../utils/dateUtils';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Check,
  X,
  ArrowLeft,
  AlertCircle,
  Clock,
  CheckCircle2,
  XCircle
} from 'lucide-react';

function OpenDays({ onNavigate }) {
  const { t, lang } = useLanguage();
  const [currentPeriod, setCurrentPeriod] = useState(() => getBusinessYearMonth());
  const [openDays, setOpenDays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadOpenDays = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const { year, month } = currentPeriod;
      const { startDate, endDate } = getMonthDateRange(year, month);

      const response = await openDaysAPI.getAll(startDate, endDate);
      const daysList = (response.data?.data || []).map((d) => ({
        ...d,
        date: normalizeDateString(d.date)
      }));
      setOpenDays(daysList);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [currentPeriod]);

  useEffect(() => {
    loadOpenDays();
  }, [loadOpenDays]);

  const handleToggleDay = async (dateStr) => {
    try {
      const existing = openDays.find((d) => normalizeDateString(d.date) === dateStr);
      const newStatus = existing ? !existing.is_open : false;

      await openDaysAPI.update(dateStr, newStatus);
      await loadOpenDays();
    } catch (err) {
      setError(err.message);
    }
  };

  const getDayStatus = (dateStr) => {
    const day = openDays.find((d) => normalizeDateString(d.date) === dateStr);
    if (!day) return 'open';
    return day.is_open ? 'open' : 'closed';
  };

  const goToPreviousMonth = () => {
    setCurrentPeriod(({ year, month }) =>
      month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 }
    );
  };

  const goToNextMonth = () => {
    setCurrentPeriod(({ year, month }) =>
      month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 }
    );
  };

  const goToToday = () => {
    setCurrentPeriod(getBusinessYearMonth());
  };

  const generateCalendarDays = () => {
    const { year, month } = currentPeriod;
    const monthStr = String(month + 1).padStart(2, '0');

    const startingDayOfWeek = new Date(Date.UTC(year, month, 1, 12, 0, 0)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const todayStr = getLocalDateString();

    const days = [];
    for (let i = 0; i < startingDayOfWeek; i++) {
      days.push(null);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${year}-${monthStr}-${String(day).padStart(2, '0')}`;
      days.push({
        day,
        date: dateStr,
        status: getDayStatus(dateStr),
        isToday: dateStr === todayStr
      });
    }

    return days;
  };

  const calendarDays = generateCalendarDays();
  const monthName = formatBusinessMonthYear(currentPeriod.year, currentPeriod.month, lang);

  const stats = {
    open: openDays.filter((d) => d.is_open).length,
    closed: openDays.filter((d) => !d.is_open).length,
    total: openDays.length
  };

  const daysShort = t('openDays.daysShort');

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-200 border-t-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600 text-sm">{t('openDays.loading')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-4 md:space-y-6 animate-fadeIn px-2 md:px-0">
      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl md:text-2xl font-bold text-gray-800 flex items-center">
            <Calendar className="w-5 h-5 md:w-6 md:h-6 mr-2 text-blue-600" />
            {t('openDays.title')}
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

      <div className="grid grid-cols-3 gap-3 md:gap-4">
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-xl shadow-lg p-4 md:p-5 text-center">
          <CheckCircle2 className="w-8 h-8 md:w-10 md:h-10 mx-auto mb-2 opacity-80" />
          <p className="text-2xl md:text-3xl font-bold">{stats.open}</p>
          <p className="text-xs md:text-sm opacity-90 mt-1">{t('openDays.openDays')}</p>
        </div>

        <div className="bg-gradient-to-br from-red-500 to-rose-600 text-white rounded-xl shadow-lg p-4 md:p-5 text-center">
          <XCircle className="w-8 h-8 md:w-10 md:h-10 mx-auto mb-2 opacity-80" />
          <p className="text-2xl md:text-3xl font-bold">{stats.closed}</p>
          <p className="text-xs md:text-sm opacity-90 mt-1">{t('openDays.closedDays')}</p>
        </div>

        <div className="bg-gradient-to-br from-blue-500 to-cyan-600 text-white rounded-xl shadow-lg p-4 md:p-5 text-center">
          <Clock className="w-8 h-8 md:w-10 md:h-10 mx-auto mb-2 opacity-80" />
          <p className="text-2xl md:text-3xl font-bold">{stats.total}</p>
          <p className="text-xs md:text-sm opacity-90 mt-1">{t('openDays.configured')}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6">
        <div className="flex items-center justify-between mb-6">
          <button
            onClick={goToPreviousMonth}
            aria-label={t('common.prevMonth')}
            className="p-2 hover:bg-blue-50 rounded-lg transition-colors"
          >
            <ChevronLeft className="w-5 h-5 md:w-6 md:h-6 text-gray-600" />
          </button>

          <div className="text-center">
            <h3 className="text-lg md:text-xl font-bold text-gray-800 capitalize">{monthName}</h3>
            <button
              onClick={goToToday}
              className="text-xs md:text-sm text-blue-600 hover:text-blue-800 mt-1"
            >
              {t('openDays.goToToday')}
            </button>
          </div>

          <button
            onClick={goToNextMonth}
            aria-label={t('common.nextMonth')}
            className="p-2 hover:bg-blue-50 rounded-lg transition-colors"
          >
            <ChevronRight className="w-5 h-5 md:w-6 md:h-6 text-gray-600" />
          </button>
        </div>

        <div className="flex flex-wrap gap-3 md:gap-4 justify-center mb-6 text-xs md:text-sm">
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 rounded bg-emerald-500"></div>
            <span className="text-gray-700">{t('openDays.open')}</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 rounded bg-red-500"></div>
            <span className="text-gray-700">{t('openDays.closed')}</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 rounded bg-blue-500"></div>
            <span className="text-gray-700">{t('openDays.today')}</span>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 md:gap-2">
          {(Array.isArray(daysShort) ? daysShort : []).map((day, idx) => (
            <div
              key={idx}
              className="text-center py-2 text-xs md:text-sm font-bold text-gray-600"
            >
              <span className="hidden sm:inline">{day}</span>
              <span className="sm:hidden">{day[0]}</span>
            </div>
          ))}

          {calendarDays.map((dayInfo, idx) => {
            if (!dayInfo) {
              return <div key={`empty-${idx}`} className="aspect-square"></div>;
            }

            const { day, date, status, isToday } = dayInfo;
            const isClosed = status === 'closed';

            const colorClasses = isClosed
              ? 'bg-gradient-to-br from-red-500 to-rose-600 text-white hover:from-red-600 hover:to-rose-700'
              : isToday
                ? 'bg-gradient-to-br from-blue-500 to-cyan-600 text-white'
                : 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white hover:from-emerald-600 hover:to-teal-700';

            const todayRing = isToday ? 'ring-2 ring-blue-400 ring-offset-2' : '';

            return (
              <button
                key={date}
                onClick={() => handleToggleDay(date)}
                className={`aspect-square rounded-lg md:rounded-xl transition-all duration-300 transform hover:scale-105 relative flex flex-col items-center justify-center shadow-md hover:shadow-lg ${colorClasses} ${todayRing}`}
              >
                {isToday && (
                  <span className="hidden sm:inline absolute top-1 left-1 text-[9px] font-semibold bg-white/25 px-1 rounded">
                    {t('openDays.today')}
                  </span>
                )}
                <span className="text-sm md:text-base font-bold">{day}</span>
                <div className="absolute bottom-1 right-1">
                  {isClosed ? (
                    <X className="w-3 h-3 md:w-4 md:h-4 opacity-90" />
                  ) : (
                    <Check className="w-3 h-3 md:w-4 md:h-4 opacity-80" />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-6 p-4 bg-blue-50 rounded-lg border border-blue-100">
          <p className="text-xs md:text-sm text-blue-800">
            <strong>{t('openDays.instructionsTitle')}</strong> {t('openDays.instructionsBody')}
          </p>
        </div>
      </div>
    </div>
  );
}

export default OpenDays;
