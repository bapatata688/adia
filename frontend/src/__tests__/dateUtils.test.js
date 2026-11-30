import {
  getLocalDateString,
  normalizeDateString,
  getMonthDateRange,
  formatDayNumber
} from '../utils/dateUtils';

describe('dateUtils (America/El_Salvador UTC-6)', () => {
  test('getLocalDateString converts late-night UTC instant to El Salvador UTC-6 calendar day', () => {
    // 2026-12-01T04:00:00Z is 2026-11-30 22:00:00 in El Salvador (UTC-6)
    const instant = new Date('2026-12-01T04:00:00.000Z');
    expect(getLocalDateString(instant)).toBe('2026-11-30');
  });

  test('normalizeDateString handles ISO timestamps, Date instances, and YYYY-MM-DD strings', () => {
    expect(normalizeDateString('2026-11-30T00:00:00.000Z')).toBe('2026-11-30');
    expect(normalizeDateString(new Date('2026-11-15T12:00:00.000Z'))).toBe('2026-11-15');
    expect(normalizeDateString('2026-05-01')).toBe('2026-05-01');
    expect(normalizeDateString(null)).toBe('');
  });

  test('getMonthDateRange returns exact first and last day including leap years', () => {
    expect(getMonthDateRange(2024, 1)).toEqual({
      startDate: '2024-02-01',
      endDate: '2024-02-29'
    });
    expect(getMonthDateRange(2026, 10)).toEqual({
      startDate: '2026-11-01',
      endDate: '2026-11-30'
    });
  });

  test('formatDayNumber extracts day without UTC-midnight off-by-one shift', () => {
    expect(formatDayNumber('2026-11-01T00:00:00.000Z')).toBe(1);
    expect(formatDayNumber('2026-11-30')).toBe(30);
  });
});
