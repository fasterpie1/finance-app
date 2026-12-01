import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PreferencesProvider } from '../i18n';
import { QuickEntrySheet } from './QuickEntrySheet';

function renderSavedInvoice(inFullScreen: boolean): string {
  return renderToStaticMarkup(
    <PreferencesProvider userId={null}>
      <QuickEntrySheet
        open
        mode="home"
        savedBatch={{ id: 1, count: 2, totalCents: 3590, source: 'invoice' }}
        invoiceWaveInFullScreen={inFullScreen}
        onClose={() => {}}
        onModeChange={() => {}}
        onAskAssistant={() => {}}
        onImportInvoice={() => {}}
      />
    </PreferencesProvider>,
  );
}

describe('confirmação de lote da fatura', () => {
  it('mantém a confirmação dentro do lançamento rápido após a onda em tela inteira', () => {
    const fullscreen = renderSavedInvoice(true);
    const persistent = renderSavedInvoice(false);

    expect(fullscreen).toContain('aria-hidden="true"');
    expect(fullscreen).toContain('visibility:hidden');
    expect(persistent).toContain('R$ 35,90');
    expect(persistent).toContain('chat-saved-wave-body');
    expect(persistent).not.toContain('visibility:hidden');
  });
});
