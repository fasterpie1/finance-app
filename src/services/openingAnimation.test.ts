import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPENING_SEEN_KEY, shouldShowOpening } from '../services/openingAnimation';

function stubStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    },
  });
  return store;
}

afterEach(() => vi.unstubAllGlobals());

describe('abertura do app uma vez por dia', () => {
  it('mostra na primeira abertura do dia e pula as seguintes', () => {
    const store = stubStorage();
    const morning = new Date(2026, 11, 8, 8, 0);
    expect(shouldShowOpening(morning)).toBe(true);
    expect(store.get(OPENING_SEEN_KEY)).toBe('2026-12-08');
    expect(shouldShowOpening(new Date(2026, 11, 8, 22, 30))).toBe(false);
  });

  it('volta a mostrar no dia seguinte', () => {
    stubStorage();
    expect(shouldShowOpening(new Date(2026, 11, 8, 23, 59))).toBe(true);
    expect(shouldShowOpening(new Date(2026, 11, 9, 0, 1))).toBe(true);
  });

  it('sem armazenamento disponível, continua mostrando', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => { throw new Error('bloqueado'); }, setItem: () => {} } });
    expect(shouldShowOpening()).toBe(true);
  });
});
