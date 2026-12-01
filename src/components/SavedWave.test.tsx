import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SavedWave } from './SavedWave';

describe('SavedWave em tela inteira', () => {
  it('mantém a onda, o check e o valor da confirmação existente', () => {
    const markup = renderToStaticMarkup(
      <SavedWave fullScreen title="1 lançamento salvo" total="R$ 278,53" totalLabel="no total" />,
    );

    expect(markup).toContain('chat-saved-wave-fullscreen');
    expect(markup).toContain('chat-saved-wave-body');
    expect(markup).toContain('chat-saved-wave-ring');
    expect(markup).toContain('chat-saved-wave-check');
    expect(markup).toContain('1 lançamento salvo');
    expect(markup).toContain('R$ 278,53');
    expect(markup).toContain('position:fixed');
    expect(markup).toContain('inset:0');
    expect(markup).toContain('width:100%');
  });
});
