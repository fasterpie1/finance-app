import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PreferencesProvider } from '../i18n';
import type { ThirdPartyShare } from '../types';
import { SharedSplitEditor } from './SharedSplitEditor';

function renderEditor(props: {
  totalCents: number;
  names: string[];
  shares?: ThirdPartyShare[];
  splitMode?: 'equal' | 'custom';
  knownNames?: string[];
}): string {
  return renderToStaticMarkup(
    <PreferencesProvider userId={null}>
      <SharedSplitEditor {...props} onChange={() => {}} />
    </PreferencesProvider>,
  ).replace(/\u00a0/g, ' ');
}

describe('SharedSplitEditor frontend rendering', () => {
  it('renders equal division controls and historical name suggestions', () => {
    const markup = renderEditor({
      totalCents: 1234,
      names: ['Pessoa Fictícia'],
      knownNames: ['Pessoa Fictícia', 'Outra Pessoa Fictícia'],
    });

    expect(markup).toContain('Dividir igualmente');
    expect(markup).toContain('Personalizar');
    expect(markup).toContain('R$ 6,17');
    expect(markup).toContain('<datalist');
    expect(markup).toContain('Outra Pessoa Fictícia');
  });

  it('shows saved custom shares and the exact remainder for the account holder', () => {
    const markup = renderEditor({
      totalCents: 1234,
      names: ['Pessoa Fictícia'],
      shares: [{ personName: 'Pessoa Fictícia', amountCents: 300 }],
      splitMode: 'custom',
    });

    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain('value="3,00"');
    expect(markup).toContain('R$ 3,00');
    expect(markup).toContain('R$ 9,34');
    expect(markup).not.toContain('role="alert"');
  });

  it('surfaces invalid saved custom allocations instead of presenting a valid remainder', () => {
    const markup = renderEditor({
      totalCents: 1234,
      names: ['Pessoa Fictícia'],
      shares: [{ personName: 'Pessoa Fictícia', amountCents: 1235 }],
      splitMode: 'custom',
    });

    expect(markup).toContain('role="alert"');
    expect(markup).toContain('Cada parte deve ser positiva e a soma não pode passar do valor da compra.');
    expect(markup).not.toContain('Sua parte');
  });
});
