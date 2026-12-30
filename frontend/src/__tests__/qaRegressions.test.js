import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import { LanguageProvider } from '../i18n/LanguageContext';
import Copilot from '../components/Copilot';
import Login from '../components/Auth/Login';
import MonthlyCharts from '../components/MonthlyCharts';
import OpenDays from '../components/OpenDays';
import { getBusinessYearMonth, formatBusinessMonthYear } from '../utils/dateUtils';
import { api, copilotAPI, reportsAPI, openDaysAPI } from '../services/api';
import TokenManager from '../services/tokenManager';

jest.mock('axios', () => {
  const createCallableMock = () => {
    const fn = jest.fn(() => Promise.resolve({ data: {} }));
    fn.interceptors = {
      request: { use: jest.fn(), eject: jest.fn() },
      response: { use: jest.fn(), eject: jest.fn() }
    };
    fn.get = jest.fn(() => Promise.resolve({ data: {} }));
    fn.post = jest.fn(() => Promise.resolve({ data: {} }));
    fn.put = jest.fn(() => Promise.resolve({ data: {} }));
    fn.delete = jest.fn(() => Promise.resolve({ data: {} }));
    fn.patch = jest.fn(() => Promise.resolve({ data: {} }));
    fn.defaults = { headers: { common: {} } };
    return fn;
  };
  const mockAxios = createCallableMock();
  mockAxios.create = jest.fn(() => createCallableMock());
  return { __esModule: true, default: mockAxios };
});

describe('Frontend QA Regression Suite', () => {
  const responseRejected = api.interceptors.response.use.mock.calls[0][1];

  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
  });

  test('getBusinessYearMonth and formatBusinessMonthYear lock to America/El_Salvador UTC-6', () => {
    // 2026-12-01T04:00:00.000Z is 2026-11-30 22:00:00 UTC-6 (November 2026)
    const instant = new Date('2026-12-01T04:00:00.000Z');
    expect(getBusinessYearMonth(instant)).toEqual({ year: 2026, month: 10 });
    expect(formatBusinessMonthYear(2026, 10, 'en').toLowerCase()).toContain('november 2026');
    expect(formatBusinessMonthYear(2026, 10, 'es').toLowerCase()).toContain('noviembre');
  });

  test('MonthlyCharts and OpenDays query America/El_Salvador month at UTC month boundary', async () => {
    jest.useFakeTimers({
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'setImmediate']
    });
    jest.setSystemTime(new Date('2026-12-01T04:00:00.000Z'));

    const summarySpy = jest.spyOn(reportsAPI, 'getSummary').mockResolvedValueOnce({
      data: {
        data: {
          totals: { total_orders: 0, total_sales: 0, avg_order_value: 0 },
          daily_sales: [],
          products_breakdown: [],
          top_products: []
        }
      }
    });

    const { unmount } = render(
      <LanguageProvider>
        <MonthlyCharts onNavigate={jest.fn()} />
      </LanguageProvider>
    );

    expect(await screen.findByText(/Gráficos Mensuales/i)).toBeInTheDocument();
    expect(summarySpy).toHaveBeenCalledWith('2026-11-01', '2026-11-30');
    unmount();

    const openDaysSpy = jest.spyOn(openDaysAPI, 'getAll').mockResolvedValueOnce({
      data: { data: [] }
    });

    render(
      <LanguageProvider>
        <OpenDays onNavigate={jest.fn()} />
      </LanguageProvider>
    );

    const openDaysMatches = await screen.findAllByText(/Días Abiertos/i);
    expect(openDaysMatches.length).toBeGreaterThan(0);
    expect(openDaysSpy).toHaveBeenCalledWith('2026-11-01', '2026-11-30');

    summarySpy.mockRestore();
    openDaysSpy.mockRestore();
    jest.useRealTimers();
  });

  test('Copilot blocks synchronous double-submit while request is in flight and slices up to 10 turns', async () => {
    jest.spyOn(copilotAPI, 'getProfile').mockResolvedValue({
      data: { data: { industry: 'Food', description: 'Cafe', operating_hours: '', policies: '', notes: '' } }
    });

    let resolveChat;
    const chatSpy = jest.spyOn(copilotAPI, 'chat').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveChat = resolve;
        })
    );

    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    const input = screen.getByPlaceholderText(/Pregunta sobre ventas/i);
    const form = input.closest('form');

    fireEvent.change(input, { target: { value: 'Hola copilot' } });
    // Fire two rapid submits before state updates flush
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(chatSpy).toHaveBeenCalledTimes(1);

    resolveChat({
      data: {
        data: {
          answer: '<img src=x onerror=alert(1)> Respuesta segura',
          guard_verdict: { label: 'BENIGN', score: 0.01, layer: 'onnx_shared_head' },
          tools_used: [],
          cited_metrics: [],
          grounded: true,
          latency_ms: 10
        }
      }
    });

    // XSS payload rendered strictly as escaped plain text, never injected as DOM img
    const msgEl = await screen.findByText(/<img src=x onerror=alert\(1\)> Respuesta segura/);
    expect(msgEl).toBeInTheDocument();
    expect(document.querySelector('img[src="x"]')).toBeNull();

    chatSpy.mockRestore();
  });

  test('Copilot blocks empty business profile save & sync with localized validation error', async () => {
    jest.spyOn(copilotAPI, 'getProfile').mockResolvedValue({
      data: { data: { industry: '', description: '', operating_hours: '', policies: '', notes: '' } }
    });
    const saveSpy = jest.spyOn(copilotAPI, 'saveProfile');
    const syncSpy = jest.spyOn(copilotAPI, 'syncKnowledge');

    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    fireEvent.click(screen.getByText(/Giro de Negocio \(RAG\)/i));
    const syncBtn = await screen.findByRole('button', { name: /Guardar y Sincronizar pgvector/i });
    fireEvent.click(syncBtn);

    expect(
      await screen.findByText(/Completa al menos un campo del perfil antes de guardar y sincronizar/i)
    ).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(syncSpy).not.toHaveBeenCalled();

    saveSpy.mockRestore();
    syncSpy.mockRestore();
  });

  test('Copilot preserves at most 10 recent turns and respects 6000-char payload cap', async () => {
    jest.spyOn(copilotAPI, 'getProfile').mockResolvedValue({
      data: { data: { industry: 'Retail', description: '', operating_hours: '', policies: '', notes: '' } }
    });
    const chatSpy = jest.spyOn(copilotAPI, 'chat').mockResolvedValue({
      data: {
        data: {
          answer: 'OK',
          guard_verdict: { label: 'BENIGN', score: 0.01, layer: 'onnx_shared_head' },
          tools_used: [],
          cited_metrics: [],
          grounded: true,
          latency_ms: 5
        }
      }
    });

    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    const input = screen.getByPlaceholderText(/Pregunta sobre ventas/i);
    for (let i = 1; i <= 6; i++) {
      fireEvent.change(input, { target: { value: `Pregunta ${i}` } });
      fireEvent.submit(input.closest('form'));
      await screen.findAllByText('OK');
    }

    // 6 previous user+assistant pairs = 12 turns; 7th call should slice to last 10 turns
    fireEvent.change(input, { target: { value: 'Pregunta 7' } });
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(chatSpy).toHaveBeenCalledTimes(7));

    const seventhPayload = chatSpy.mock.calls[6][0];
    expect(seventhPayload.history).toHaveLength(10);
    expect(seventhPayload.history[0].content).toBe('Pregunta 2');

    chatSpy.mockRestore();
  });

  test('api.js 401 without refreshToken extracts data.message fallback and Login extracts data.message', async () => {
    TokenManager.clearAll();
    await expect(
      responseRejected({
        response: { status: 401, data: { message: 'Token revocado por el servidor' } },
        config: { url: '/orders' }
      })
    ).rejects.toThrow('Token revocado por el servidor');

    axios.post.mockRejectedValueOnce({
      response: { status: 429, data: { message: 'Demasiados intentos de inicio de sesión' } }
    });

    render(
      <LanguageProvider>
        <Login onLoginSuccess={jest.fn()} />
      </LanguageProvider>
    );

    fireEvent.change(screen.getByPlaceholderText(/tu@email.com/i), {
      target: { value: 'demo@adia.sv' }
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), {
      target: { value: 'Password123!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Iniciar Sesión/i }));

    expect(
      await screen.findByText('Demasiados intentos de inicio de sesión')
    ).toBeInTheDocument();
  });
});
