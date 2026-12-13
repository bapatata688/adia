import { render, screen, fireEvent } from '@testing-library/react';
import App from './App';

test('renders ADIA login screen and toggles ES/EN language', async () => {
  localStorage.clear();
  render(<App />);

  const title = await screen.findByText('Adia');
  expect(title).toBeInTheDocument();

  expect(screen.getByText('Inicia sesión para continuar')).toBeInTheDocument();

  const toggleBtn = screen.getByRole('button', { name: /cambiar idioma|toggle language/i });
  fireEvent.click(toggleBtn);

  expect(screen.getByText('Sign in to continue')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /toggle language/i })).toBeInTheDocument();
});
