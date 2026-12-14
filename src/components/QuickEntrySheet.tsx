import { type ReactNode, useCallback, useRef, useState } from 'react';
import { useModalA11y } from '../hooks/useModalA11y';
import { usePreferences } from '../i18n';
import { SavedWave } from './SavedWave';

export type QuickEntryMode = 'home' | 'assistant' | 'invoice' | 'manual';

interface Props {
  open: boolean;
  mode: QuickEntryMode;
  successMessage?: string | null;
  /** Lote recém-lançado pela importação: mostra a onda com a quantidade e o total. */
  savedBatch?: { id: number; count: number; totalCents: number; source: 'invoice' | 'expense' } | null;
  invoiceWaveInFullScreen?: boolean;
  assistantContent?: ReactNode;
  invoiceContent?: ReactNode;
  /** Formulário de compra manual (o mesmo da aba Cartão). */
  manualContent?: ReactNode;
  onClose: () => void;
  onModeChange: (mode: QuickEntryMode) => void;
  onAskAssistant: (prompt: string) => void;
  onImportInvoice: () => void;
}

const copy = {
  'pt-BR': {
    title: 'Novo lançamento',
    description: 'Conte à IA o que você comprou. Ela prepara o lançamento para você conferir antes de salvar.',
    placeholder: 'Ex.: R$ 48,90 no almoço, débito Pix, alimentação',
    ask: 'Preparar com IA',
    examples: ['R$ 35,90 de almoço no débito', 'R$ 120 no mercado no C6'],
    invoice: 'Importar fatura',
    invoiceTitle: 'Fatura ou Pix',
    manualTitle: 'Compra manual',
    manualDescription: 'Lance uma compra no cartão ou no débito/Pix, à vista ou parcelada, e diga de quem é.',
    describeInstead: 'Prefere descrever a compra para a IA?',
    invoiceAction: 'Print ou arquivo da fatura / Pix',
    invoiceDescription: 'Envie um print, PDF ou CSV da fatura do cartão — ou do extrato do banco, com seus Pix e compras no débito. Você confere tudo antes de lançar.',
    closeAssistant: 'Fechar IA',
    closeInvoice: 'Fechar importação',
    close: 'Fechar lançamento rápido',
    safety: 'Nada será salvo sem sua confirmação.',
    imported: 'Lançamentos adicionados. Você pode continuar ou fechar.',
  },
  en: {
    title: 'New transaction',
    invoiceTitle: 'Statement or Pix',
    manualTitle: 'Manual entry',
    manualDescription: 'Add a card or debit/Pix purchase, one-off or in installments, and say whose it is.',
    describeInstead: 'Rather describe the purchase to the AI?',
    description: 'Tell the assistant what you bought. It will prepare the transaction for you to review before saving.',
    placeholder: 'E.g. R$ 48.90 for lunch, debit, food',
    ask: 'Prepare with AI',
    examples: ['R$ 35.90 lunch by debit', 'R$ 120 groceries on C6'],
    invoice: 'Import statement',
    invoiceAction: 'Statement or Pix file',
    invoiceDescription: 'Upload a screenshot, PDF, or CSV of your card statement — or of your bank statement with Pix and debit purchases. You review everything before adding.',
    closeAssistant: 'Close AI',
    closeInvoice: 'Close import',
    close: 'Close quick entry',
    safety: 'Nothing is saved without your confirmation.',
    imported: 'Transactions added. You can continue or close.',
  },
} as const;

export function QuickEntrySheet({
  open,
  mode,
  successMessage,
  savedBatch,
  invoiceWaveInFullScreen = false,
  assistantContent,
  invoiceContent,
  manualContent,
  onClose,
  onModeChange,
  onAskAssistant,
  onImportInvoice,
}: Props) {
  const { locale, formatMoney } = usePreferences();
  const text = copy[locale];
  const [description, setDescription] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeAndReset = useCallback(() => {
    setDescription('');
    onClose();
  }, [onClose]);
  const dialogRef = useModalA11y<HTMLDivElement>(open, closeAndReset);

  if (!open) return null;

  const submit = () => {
    const prompt = description.trim();
    if (!prompt) {
      inputRef.current?.focus();
      return;
    }
    onAskAssistant(prompt);
  };

  return (
    <div className="quick-entry-backdrop" role="presentation" onClick={closeAndReset}>
      <section
        ref={dialogRef}
        className="quick-entry-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-entry-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="quick-entry-handle" aria-hidden="true" />
        <div className="quick-entry-heading">
          <div>
            <span className="quick-entry-eyebrow">finança pessoal</span>
            <h2 id="quick-entry-title">{mode === 'invoice' ? text.invoiceTitle : mode === 'manual' ? text.manualTitle : text.title}</h2>
          </div>
          <div className="quick-entry-heading-actions">
            <button type="button" className="settings-icon-button" onClick={closeAndReset} aria-label={text.close}>×</button>
          </div>
        </div>
        <p className="quick-entry-description">{mode === 'invoice' ? text.invoiceDescription : mode === 'manual' ? text.manualDescription : text.description}</p>
        {savedBatch ? (
          <div
            aria-hidden={invoiceWaveInFullScreen || undefined}
            style={invoiceWaveInFullScreen ? { visibility: 'hidden' } : undefined}
          >
            <SavedWave
              key={savedBatch.id}
              title={locale === 'en'
                ? `${savedBatch.count} ${savedBatch.count === 1 ? 'transaction' : 'transactions'} saved`
                : `${savedBatch.count} ${savedBatch.count === 1 ? 'lançamento salvo' : 'lançamentos salvos'}`}
              total={formatMoney(savedBatch.totalCents / 100)}
              totalLabel={locale === 'en' ? 'total' : 'no total'}
              note={successMessage ?? undefined}
            />
          </div>
        ) : successMessage && <p key={successMessage} className="quick-entry-success is-wave" role="status">{successMessage}</p>}
        {/* "Fatura ou Pix": a janela mostra só o envio do print/arquivo; descrever para a IA fica num link. */}
        {mode === 'manual' ? (
          <>
            <div className="quick-entry-embedded-content quick-entry-manual">{manualContent}</div>
            <button type="button" className="quick-entry-switch" onClick={() => onModeChange('home')}>{text.describeInstead}</button>
          </>
        ) : mode === 'invoice' ? (
          <>
            <div className="quick-entry-embedded-content">{invoiceContent}</div>
            <button type="button" className="quick-entry-switch" onClick={() => onModeChange('home')}>{text.describeInstead}</button>
          </>
        ) : (<>
        <label className="quick-entry-label" htmlFor="quick-entry-description">{locale === 'en' ? 'Describe your purchase' : 'Descreva a compra'}</label>
        <textarea
          ref={inputRef}
          id="quick-entry-description"
          className="quick-entry-input"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={text.placeholder}
          rows={2}
          maxLength={240}
        />
        <div className="quick-entry-examples">
          {text.examples.map((example) => (
            <button type="button" key={example} onClick={() => { setDescription(example); onModeChange('home'); }}>{example}</button>
          ))}
        </div>
        <div className="quick-entry-actions">
          <button type="button" className={mode === 'assistant' ? 'quick-entry-primary is-open' : 'quick-entry-primary'} onClick={() => {
            if (mode === 'assistant') onModeChange('home');
            else submit();
          }} disabled={mode !== 'assistant' && !description.trim()}>
            <span aria-hidden="true">✦</span> {mode === 'assistant' ? text.closeAssistant : text.ask}
          </button>
          <button type="button" className="quick-entry-primary quick-entry-import-action" onClick={onImportInvoice}>
            <span aria-hidden="true">▧</span> {text.invoiceAction}
          </button>
        </div>
        <p className="quick-entry-safety">{text.safety}</p>
        {mode === 'assistant' && <div className="quick-entry-embedded-content">{assistantContent}</div>}
        </>)}
      </section>
    </div>
  );
}
