import { render, screen, fireEvent } from '@testing-library/react';
import { LanguageProvider } from '../i18n/LanguageContext';
import Copilot from '../components/Copilot';
import { copilotAPI } from '../services/api';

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
});
