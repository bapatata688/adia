import { render, screen, fireEvent } from '@testing-library/react';
import { LanguageProvider, useLanguage } from '../i18n/LanguageContext';
import Copilot from '../components/Copilot';
import { copilotAPI } from '../services/api';

function LangSwitchButton() {
  const { toggleLang } = useLanguage();
  return (
    <button type="button" onClick={toggleLang}>
      Switch Lang
    </button>
  );
}

jest.mock('../services/api', () => ({
  copilotAPI: {
    getProfile: jest.fn(),
    saveProfile: jest.fn(),
    syncKnowledge: jest.fn(),
    chat: jest.fn()
  }
}));

describe('ADIA Copilot UI', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
    copilotAPI.getProfile.mockResolvedValue({
      data: {
        data: {
          industry: 'Retail',
          description: 'Daily commerce',
          operating_hours: '8am-8pm',
          policies: '3x$1.00 promo',
          notes: ''
        }
      }
    });
    copilotAPI.saveProfile.mockResolvedValue({ data: { success: true } });
    copilotAPI.syncKnowledge.mockResolvedValue({ data: { data: { chunks_indexed: 5 } } });
    copilotAPI.chat.mockResolvedValue({
      data: {
        data: {
          answer: 'Ventas totales: $25.00',
          guard_verdict: { label: 'BENIGN', score: 0.01, layer: 'onnx_shared_head', reason: 'ok' },
          tools_used: [{ name: 'get_sales_summary', args: {}, latency_ms: 4, summary: 'ok' }],
          cited_metrics: [{ label: 'Total Sales', value: '$25.00', source_tool: 'get_sales_summary' }],
          grounded: true,
          latency_ms: 12
        }
      }
    });
  });

  test('renders chat welcome and switches to Business Profile (RAG) tab', async () => {
    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    expect(screen.getByText(/ADIA Copilot IA/i)).toBeInTheDocument();
    expect(screen.getByText(/Soy ADIA Copilot/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Giro de Negocio \(RAG\)/i));
    expect(await screen.findByDisplayValue('Retail')).toBeInTheDocument();
    expect(copilotAPI.getProfile).toHaveBeenCalledTimes(1);
  });

  test('displays friendly localized 429 rate-limit message in chat and re-enables send button', async () => {
    const rateLimitError = new Error('Has enviado demasiadas consultas');
    rateLimitError.status = 429;
    copilotAPI.chat.mockRejectedValueOnce(rateLimitError);

    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    const input = screen.getByPlaceholderText(/Pregunta sobre ventas/i);
    fireEvent.change(input, { target: { value: '¿Cuánto vendí hoy?' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar/i }));

    expect(
      await screen.findByText(/Demasiadas consultas al Copilot o límite temporal alcanzado/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Has enviado demasiadas consultas/i)).toBeInTheDocument();

    // Button stays enabled if user types again
    fireEvent.change(input, { target: { value: 'Otra pregunta' } });
    expect(screen.getByRole('button', { name: /Enviar/i })).not.toBeDisabled();
  });

  test('displays friendly localized 503 service-unavailable message during sync', async () => {
    const unavailableError = new Error('Budget ceiling reached');
    unavailableError.response = { status: 503, data: { error: 'Budget ceiling reached' } };
    copilotAPI.syncKnowledge.mockRejectedValueOnce(unavailableError);

    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    fireEvent.click(screen.getByText(/Giro de Negocio \(RAG\)/i));
    await screen.findByDisplayValue('Retail');

    const syncBtn = screen.getByRole('button', { name: /Guardar y Sincronizar pgvector/i });
    fireEvent.click(syncBtn);

    expect(
      await screen.findByText(/El servicio de Copilot IA no está disponible temporalmente/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Budget ceiling reached/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Guardar y Sincronizar pgvector/i })).not.toBeDisabled();
  });

  test('updates welcome bubble on language switch without re-fetching profile', async () => {
    render(
      <LanguageProvider>
        <LangSwitchButton />
        <Copilot />
      </LanguageProvider>
    );

    expect(screen.getByText(/Soy ADIA Copilot/i)).toBeInTheDocument();
    await screen.findByText(/ADIA Copilot IA/i);

    fireEvent.click(screen.getByRole('button', { name: /Switch Lang/i }));

    expect(screen.getByText(/Hi! I am ADIA Copilot/i)).toBeInTheDocument();
    expect(screen.queryByText(/Soy ADIA Copilot/i)).not.toBeInTheDocument();
    expect(copilotAPI.getProfile).toHaveBeenCalledTimes(1);
  });

  test('displays localized 504 timeout error and localized guard tokens in Spanish', async () => {
    const timeoutError = new Error('Gateway Timeout');
    timeoutError.response = { status: 504, data: { error: 'Gateway Timeout' } };
    copilotAPI.chat.mockRejectedValueOnce(timeoutError);

    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    const input = screen.getByPlaceholderText(/Pregunta sobre ventas/i);
    fireEvent.change(input, { target: { value: 'Resumen del mes' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar/i }));

    expect(
      await screen.findByText(/El servicio de Copilot IA tardó demasiado en responder/i)
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: '¿Cuánto vendí hoy?' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar/i }));

    expect(await screen.findByText(/Ventas totales: \$25\.00/i)).toBeInTheDocument();
    expect(screen.getByText(/Guard: Seguro \(clasificador ONNX\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/onnx_shared_head/)).not.toBeInTheDocument();
  });

  test('formats loadProfile errors through formatCopilotError', async () => {
    const profileErr = new Error('Profile service down');
    profileErr.status = 504;
    copilotAPI.getProfile.mockRejectedValueOnce(profileErr);

    render(
      <LanguageProvider>
        <Copilot />
      </LanguageProvider>
    );

    fireEvent.click(screen.getByText(/Giro de Negocio \(RAG\)/i));
    expect(
      await screen.findByText(/El servicio de Copilot IA tardó demasiado en responder/i)
    ).toBeInTheDocument();
  });
});
