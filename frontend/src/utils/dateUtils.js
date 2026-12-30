/**
 * ============================================
 * ADIA Date Utilities (America/El_Salvador UTC-6)
 * ============================================
 */

const BUSINESS_TIMEZONE = 'America/El_Salvador';

/**
 * Returns YYYY-MM-DD in America/El_Salvador (UTC-6) timezone.
 */
export const getLocalDateString = (date = new Date()) => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
};

/**
 * Normalizes a Date object or ISO timestamp string to YYYY-MM-DD.
 */
export const normalizeDateString = (value) => {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return value.toISOString().split('T')[0];
  }
  const str = String(value).trim();
  if (str.includes('T')) {
    return str.split('T')[0];
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  return str;
};

/**
 * Returns { year, month } (0-indexed month) in America/El_Salvador (UTC-6) timezone.
 */
export const getBusinessYearMonth = (date = new Date()) => {
  const localStr = getLocalDateString(date);
  const [y, m] = localStr.split('-').map(Number);
  return { year: y, month: m - 1 };
};

/**
 * Formats a { year, month } (0-indexed month) header label in America/El_Salvador (UTC-6).
 */
export const formatBusinessMonthYear = (year, month, lang = 'es') => {
  const locale = lang === 'en' ? 'en-US' : 'es-SV';
  const utcMidday = new Date(Date.UTC(year, month, 1, 12, 0, 0));
  return utcMidday.toLocaleDateString(locale, {
    timeZone: BUSINESS_TIMEZONE,
    month: 'long',
    year: 'numeric'
  });
};

/**
 * Computes { startDate, endDate } in YYYY-MM-DD for a given year & 0-indexed month
 * without local-timezone ISO shift bugs.
 */
export const getMonthDateRange = (year, month) => {
  const monthStr = String(month + 1).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return {
    startDate: `${year}-${monthStr}-01`,
    endDate: `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`
  };
};

/**
 * Extracts numeric day of month (1..31) safely without UTC-midnight shift.
 */
export const formatDayNumber = (dateStr) => {
  const normalized = normalizeDateString(dateStr);
  const parts = normalized.split('-');
  if (parts.length === 3) {
    const day = Number.parseInt(parts[2], 10);
    return Number.isNaN(day) ? normalized : day;
  }
  return normalized;
};

/**
 * Formats YYYY-MM-DD for display in the active language locale.
 */
export const formatDisplayDate = (dateStr, lang = 'es') => {
  const normalized = normalizeDateString(dateStr);
  if (!normalized) return '';
  const locale = lang === 'en' ? 'en-US' : 'es-SV';
  const [y, m, d] = normalized.split('-').map(Number);
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return utcMidday.toLocaleDateString(locale, {
    timeZone: BUSINESS_TIMEZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
};
