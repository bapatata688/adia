import { render, screen, fireEvent } from '@testing-library/react';
import { LanguageProvider, useLanguage } from '../i18n/LanguageContext';
import es from '../i18n/es';
import en from '../i18n/en';
import { computeOrderPreview } from '../components/NewOrder';
import TokenManager from '../services/tokenManager';

const collectKeys = (obj, prefix = '') => {
  const keys = [];
  for (const key of Object.keys(obj).sort()) {
    const path = prefix ? `${prefix}.${key}` : key;
    const val = obj[key];
    if (Array.isArray(val)) {
      keys.push(`${path}[len=${val.length}]`);
    } else if (val && typeof val === 'object') {
      keys.push(...collectKeys(val, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
};

function LangProbe() {
  const { lang, toggleLang, t } = useLanguage();
  return (
    <div>
      <span data-testid="lang">{lang}</span>
      <span data-testid="label">{t('dashboard.newOrder')}</span>
      <button onClick={toggleLang}>switch</button>
    </div>
  );
}

describe('i18n, cross-item 3x$1.00 preview & TokenManager', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('LanguageProvider defaults to es, toggles to en, and persists adia_lang', () => {
    render(
      <LanguageProvider>
        <LangProbe />
      </LanguageProvider>
    );

    expect(screen.getByTestId('lang')).toHaveTextContent('es');
    expect(screen.getByTestId('label')).toHaveTextContent('Nuevo Pedido');

    fireEvent.click(screen.getByText('switch'));
    expect(screen.getByTestId('lang')).toHaveTextContent('en');
    expect(screen.getByTestId('label')).toHaveTextContent('New Order');
    expect(localStorage.getItem('adia_lang')).toBe('en');
  });

  test('computeOrderPreview applies cross-item 3x$1.00 promo across small items', () => {
    const products = [
      { id: 1, name: 'Item Pequeño A', price: '0.40', is_small: true },
      { id: 2, name: 'Item Pequeño B', price: '0.40', is_small: true },
      { id: 3, name: 'Bebida', price: '1.00', is_small: false }
    ];
    const items = [
      { product_id: 1, quantity: 2 },
      { product_id: 2, quantity: 1 },
      { product_id: 3, quantity: 1 }
    ];

    const preview = computeOrderPreview(items, products);
    expect(preview.itemsTotal).toBe(2.0); // $1.00 (3 small) + $1.00 (1 drink)
  });

  test('TokenManager handles corrupt JSON gracefully and clearAll preserves adia_lang', () => {
    localStorage.setItem('adia_lang', 'en');
    localStorage.setItem('user', '{corrupt-json');
    expect(TokenManager.getUser()).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();

    TokenManager.setAccessToken('abc');
    TokenManager.setUser({ id: 1, email: 'a@b.com' });
    expect(TokenManager.hasValidSession()).toBe(true);

    TokenManager.clearAll();
    expect(TokenManager.hasValidSession()).toBe(false);
    expect(localStorage.getItem('adia_lang')).toBe('en');
  });

  test('es and en dictionaries have 1:1 key parity and normalized 3x$1 badge', () => {
    expect(collectKeys(es)).toEqual(collectKeys(en));
    expect(es.common.promoBadge).toBe('3x$1');
    expect(en.common.promoBadge).toBe('3x$1');
  });
});
