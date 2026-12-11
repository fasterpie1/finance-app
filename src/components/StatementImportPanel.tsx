import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { getMonthIndex, type BudgetMonth, type CategoryId, type ThirdPartyShare, type ThirdPartySplitMode } from '../types';
import { type CreditCardInvoice, type CreditCardTransaction, type ExpenseOwner } from '../types';
import { describeDuplicateMatch, getTransactionDay, isValidThirdPartyAllocation, isValidThirdPartyNames, setTransactionDay, splitAmountByShares, splitAmountEqually } from '../services/cardTransactions';
import {
  type ExpenseMethod,
  type ExtractedPurchase,
  extractPurchasesFromImage,
  extractPurchasesFromText,
} from '../services/statementImport';
import { fileToBase64, pdfToText, sniffStatementFile, statementTextFromFile, type StatementFileKind } from '../services/statementFiles';
import { collectLearningSamples, learnFromSamples, readImportCorrections, saveImportCorrections } from '../services/importLearning';
import { pairRefunds } from '../services/refundPairing';
import { preferCustomCategory, useCustomCategories } from '../services/customCategories';
import { findPaymentCard, getPaymentCardLabel, type PaymentCard } from '../services/paymentCards';
import { extractStatementTotalCents } from '../services/statementTotals';
import { findDuplicateTransaction } from '../services/transactionDuplicates';
import { hasGroqKey } from '../services/groq';
import { readUserStorage, writeUserStorage } from '../services/userStorage';
import { CardSelect } from './CardSelect';
import { CategorySelect } from './CategorySelect';
import { usePreferences } from '../i18n';
import { SharedSplitEditor } from './SharedSplitEditor';

/** Gasto de extrato de conta (Pix/débito) confirmado na revisão; vira conta, não fatura. */
export interface ImportedExpense {
  name: string;
  amount: number;
  day?: number;
  category: CategoryId;
  method: ExpenseMethod;
  owner?: ExpenseOwner;
  thirdPartyNames?: string[];
  thirdPartyShares?: ThirdPartyShare[];
  thirdPartySplitMode?: ThirdPartySplitMode;
}

interface Props {
  /** `forceDuplicateIds` são as linhas marcadas como "é outra compra": entram mesmo batendo com
   *  um lançamento já existente do mês. */
  onImport: (invoice: CreditCardInvoice, forceDuplicateIds?: string[]) => void;
  /** Chamado quando o print era extrato de conta: as linhas entram como Débito/Pix. */
  onImportExpenses: (expenses: ImportedExpense[]) => void;
  /** Chamado quando o usuário lança o que revisou; a tela do cartão volta para a fatura. */
  /** Chamado depois de lançar: quantos itens entraram e a soma deles (estornos descontam, pagamentos de fatura ficam fora). */
  onLaunched?: (summary: { count: number; totalCents: number; source: 'invoice' | 'expense' }) => void;
  userId: string | null;
  month: string;
  year: number;
  existingTransactions: CreditCardTransaction[];
  /** Todos os meses: o que a pessoa já classificou ensina a categoria das próximas faturas. */
  learningMonths?: BudgetMonth[];
  /** Cartões desta conta; a lista é preenchida aqui mesmo, na hora de escolher o cartão. */
  paymentCards: PaymentCard[];
  knownThirdPartyNames?: string[];
}

export interface StatementImportPanelHandle {
  openFilePicker: () => void;
}

const fieldStyle: React.CSSProperties = {
  background: '#0e0e0e', border: '1px solid #1e1e1e', borderRadius: 6, color: '#e0e0e0', padding: '6px 10px', fontSize: 12, outline: 'none', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box',
};

function makeId(): string {
  return Math.random().toString(36).slice(2, 9);
}

const STORAGE_KEY_GROQ_STATUS = 'groq_configured';
const MAX_FILE_SIZE_MB = 20;
/** A Groq responde com o texto cru do limite de plano (inclui id da organização e link de
 *  cobrança). Esse texto não serve para o usuário final, então vira a mensagem traduzida. */
const AI_LIMIT_ERROR = /request too large|output tokens per minute|otpm|rate limit|tokens per minute|try again in|upgrade to dev tier|service tier/i;

export const StatementImportPanel = forwardRef<StatementImportPanelHandle, Props>(({ onImport, onImportExpenses, onLaunched, userId, month, year, existingTransactions, learningMonths, paymentCards, knownThirdPartyNames = [] }, ref) => {
  const learned = useMemo(() => learnFromSamples(collectLearningSamples(learningMonths ?? [])), [learningMonths]);
  const customCategories = useCustomCategories(userId);
  const { locale, formatMoney, parseAmount, t } = usePreferences();
  const fileRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [incomplete, setIncomplete] = useState(false);
  const [kind, setKind] = useState<'fatura' | 'extrato'>('fatura');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewKind, setPreviewKind] = useState<StatementFileKind | null>(null);
  const [cardId, setCardId] = useState(() => paymentCards[0]?.id ?? '');
  const [items, setItems] = useState<ExtractedPurchase[]>([]);
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [statementTotalCents, setStatementTotalCents] = useState<number | undefined>();
  // O cartão é escolhido antes de subir, e nasce aqui mesmo: a fatura que vem dele é desta conta.
  const selectedCard = findPaymentCard(cardId, paymentCards);

  const hasCachedKeyStatus = readUserStorage(userId, STORAGE_KEY_GROQ_STATUS) === 'true';
  const [apiKeyConfigured, setApiKeyConfigured] = useState(hasCachedKeyStatus);
  const [checkingKey, setCheckingKey] = useState(!hasCachedKeyStatus);
  const isExpenseMode = kind === 'extrato';
  const selectedCount = items.filter((i) => i.selected).length;
  // Estorno desconta e pagamento não entra: antes a soma crua mostrava o "Pagamento recebido"
  // e os estornos como se fossem compras.
  const selectedTotal = items.reduce((sum, item) => {
    if (!item.selected || item.type === 'PAYMENT') return sum;
    const cents = Math.round(item.amount * 100);
    return item.type === 'REFUND' ? sum - cents : sum + cents;
  }, 0) / 100;
  const displayedTotal = !isExpenseMode && statementTotalCents != null ? statementTotalCents / 100 : selectedTotal;
  /** Linhas que batem com algo já lançado e ainda não foram reconhecidas como outra compra. */
  const pendingDuplicates = items.filter((i) => i.duplicateMatch && !i.duplicateConfirmed).length;

  const attachReviewRef = useCallback((review: HTMLDivElement | null) => {
    if (!review || loading || previewKind !== 'image' || items.length === 0) return;
    const sheet = review?.closest('.quick-entry-sheet');
    if (!(sheet instanceof HTMLElement)) return;
    const top = review.getBoundingClientRect().top - sheet.getBoundingClientRect().top + sheet.scrollTop - 16;
    sheet.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [items.length, loading, previewKind]);

  useImperativeHandle(ref, () => ({
    openFilePicker: () => {
      if (!loading && !checkingKey && apiKeyConfigured) fileRef.current?.click();
    },
  }), [apiKeyConfigured, checkingKey, loading]);

  const handleFile = async (file: File) => {
    setError('');
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      setError(`Arquivo muito grande (${(file.size / 1024 / 1024).toFixed(1)} MB). Envie um PDF, uma imagem ou um CSV de até ${MAX_FILE_SIZE_MB} MB.`);
      return;
    }
    setLoading(true);
    setItems([]);
    setAmountDrafts({});
    setIncomplete(false);
    setKind('fatura');
    setStatementTotalCents(undefined);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(file));

    try {
      if (!apiKeyConfigured) throw new Error('Configure sua chave Groq na aba Assistente antes de importar.');
      const detected = await sniffStatementFile(file);
      setPreviewKind(detected.kind);
      const outcome = detected.kind === 'image'
        ? await (async () => {
          const { base64, mimeType } = await fileToBase64(file, detected.mimeType);
          return extractPurchasesFromImage(base64, mimeType, getMonthIndex(month), { learned, corrections: readImportCorrections(userId) });
        })()
        : await (async () => {
          // CSV já chega como texto: mesmo leitor do PDF, sem o peso do parser de PDF.
          const text = detected.kind === 'pdf' ? await pdfToText(file) : await statementTextFromFile(file);
          setStatementTotalCents(extractStatementTotalCents(text));
          return extractPurchasesFromText(text, getMonthIndex(month), { learned, corrections: readImportCorrections(userId) });
        })();
      const extracted = outcome.purchases;
      if (extracted.length === 0) {
        throw new Error(detected.kind === 'image' ? t('noItemsImage') : detected.kind === 'csv' ? t('noItemsCsv') : t('noItemsPdf'));
      }
      setIncomplete(!outcome.complete);
      setKind(outcome.kind);
      // A linha que bate com algo já lançado chega desmarcada e explicada: nada some sozinho.
      // Pagamento ("Pagamento recebido", pagamento de fatura) chega desmarcado: não é compra e
      // marcado parecia uma compra de milhares de reais na revisão.
      // Cada compra já lançada só "explica" uma linha nova: duas iguais no arquivo e uma só lançada
      // deixam a segunda livre para entrar.
      const alreadyMatched = new Set<string>();
      // Estorno casado com a compra que ele devolve: na tela fica claro o que está sendo abatido.
      const withAccountCategories = extracted.map((p) => ({ ...p, category: preferCustomCategory(p.category, customCategories) }));
      setItems(pairRefunds(withAccountCategories, existingTransactions).map((p) => {
        const duplicateMatch = findDuplicateTransaction({ ...p, amountCents: Math.round(p.amount * 100) }, existingTransactions.filter((transaction) => !alreadyMatched.has(transaction.id)));
        if (duplicateMatch) alreadyMatched.add(duplicateMatch.transaction.id);
        return { ...p, id: makeId(), selected: !duplicateMatch && p.type !== 'PAYMENT', duplicateMatch, suggestedCategory: p.category };
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao processar arquivo';
      setError(AI_LIMIT_ERROR.test(message) ? t('importAiLimit') : message);
    } finally {
      setLoading(false);
    }
  };

  const updateItem = (id: string, patch: Partial<ExtractedPurchase>) => {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  };

  const clearReview = () => {
    setItems([]);
    setAmountDrafts({});
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewKind(null);
    setStatementTotalCents(undefined);
    setKind('fatura');
  };

  const handleConfirm = () => {
    const chosen = items.filter((i) => i.selected && i.name.trim() && i.amount > 0);
    // O que a pessoa trocou na revisão vira regra dela para as próximas faturas.
    saveImportCorrections(userId, chosen
      .filter((i) => (i.type === 'PURCHASE' || i.type === 'INSTALLMENT') && i.suggestedCategory && i.category !== i.suggestedCategory)
      .map((i) => ({ name: i.name, category: i.category })));
    const launchedSummary = {
      count: chosen.length,
      totalCents: chosen.reduce((sum, item) => {
        const type = item.type;
        if (type === 'PAYMENT') return sum;
        const cents = Math.round(item.amount * 100);
        return type === 'REFUND' ? sum - cents : sum + cents;
      }, 0),
    };
    if (chosen.length === 0) {
      // Antes isso era um return mudo: nada era lançado e nenhuma explicação aparecia na tela.
      setError(t('importNothingSelected'));
      return;
    }
    if (chosen.some((item) => item.owner === 'SHARED' && (
      !isValidThirdPartyNames(item.thirdPartyNames ?? (item.thirdPartyName ? [item.thirdPartyName] : []))
      || (item.thirdPartySplitMode === 'custom' && !isValidThirdPartyAllocation(
        Math.round(item.amount * 100),
        item.thirdPartyNames ?? (item.thirdPartyName ? [item.thirdPartyName] : []),
        item.thirdPartyShares ?? [],
      ))
    ))) {
      setError(locale === 'en'
        ? 'Add a distinct name for each person in every shared expense.'
        : 'Informe um nome diferente para cada pessoa em todas as despesas compartilhadas.');
      return;
    }
    if (isExpenseMode) {
      // Extrato de conta entra como gasto Débito/Pix do mês — nunca como fatura do cartão.
      onImportExpenses(chosen.map((i) => ({
        name: i.name.trim(),
        amount: i.amount,
        day: getTransactionDay(i.date),
        category: i.category,
        method: i.method ?? 'pix',
        owner: i.owner,
        thirdPartyNames: i.owner === 'SHARED'
          ? i.thirdPartyNames ?? (i.thirdPartyName ? [i.thirdPartyName] : [])
          : undefined,
        thirdPartyShares: i.owner === 'SHARED' && i.thirdPartySplitMode === 'custom' ? i.thirdPartyShares : undefined,
        thirdPartySplitMode: i.owner === 'SHARED' ? i.thirdPartySplitMode ?? 'equal' : undefined,
      })));
      clearReview();
      onLaunched?.({ ...launchedSummary, source: 'expense' });
      return;
    }
    const invoiceId = makeId();
    // O id da linha da prévia vira o id do lançamento: é assim que o "é outra compra" chega
    // até a gravação, que precisa saber quais linhas podem passar da comparação com o mês.
    const transactions: CreditCardTransaction[] = chosen.map((i) => {
      const amountCents = Math.round(i.amount * 100);
      const names = i.thirdPartyNames ?? (i.thirdPartyName ? [i.thirdPartyName] : []);
      const allocation = i.owner !== 'SHARED' ? undefined
        : i.thirdPartySplitMode === 'custom' && i.thirdPartyShares
          ? splitAmountByShares(amountCents, names, i.thirdPartyShares.map((share) => share.amountCents))
          : splitAmountEqually(amountCents, names);
      return {
        id: i.id,
        invoiceId: '',
        merchant: i.name.trim(),
        amountCents,
        type: i.type,
        owner: i.owner,
        personalAmountCents: allocation?.personalAmountCents,
        thirdPartyShares: allocation?.thirdPartyShares,
        thirdPartySplitMode: i.owner === 'SHARED' ? i.thirdPartySplitMode ?? 'equal' : undefined,
        thirdPartyName: i.owner === 'THIRD_PARTY'
          ? i.thirdPartyName?.trim() || undefined
          : allocation?.thirdPartyShares[0]?.personName,
        cardLast4: i.cardLast4,
        date: setTransactionDay(i.date, getTransactionDay(i.date), getMonthIndex(month)),
        category: i.category,
        installmentCurrent: Math.max(1, Math.min(i.installmentCurrent, i.installmentTotal)),
        installmentTotal: Math.max(i.installmentCurrent, i.installmentTotal),
        source: 'IMPORT',
      };
    });
    onImport(
      {
        id: invoiceId, month, year, statementTotalCents,
        cardId: selectedCard?.id, cardLabel: selectedCard ? getPaymentCardLabel(selectedCard) : undefined,
        transactions: transactions.map((transaction) => ({ ...transaction, invoiceId })),
      },
      chosen.filter((item) => item.duplicateConfirmed).map((item) => item.id),
    );
    clearReview();
    onLaunched?.({ ...launchedSummary, source: 'invoice' });
  };

  // Revoga a URL de preview ao trocar de arquivo ou desmontar, evitando vazamento.
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  // A seção "+ Importar" é quem abre este painel, então ele já nasce pronto para receber o arquivo.
  useEffect(() => {
    const cachedStatus = readUserStorage(userId, STORAGE_KEY_GROQ_STATUS) === 'true';
    if (cachedStatus) {
      void hasGroqKey().then((configured) => {
        if (!configured) setApiKeyConfigured(false);
      }).catch(() => undefined);
      return;
    }
    void hasGroqKey().then((configured) => {
      setApiKeyConfigured(configured);
      if (configured) writeUserStorage(userId, STORAGE_KEY_GROQ_STATUS, 'true');
    }).catch(() => setApiKeyConfigured(false)).finally(() => setCheckingKey(false));
  }, [userId]);

  return (
    <div className="theme-import-panel" style={{ background: '#111', border: '1px solid #1a1a1a', borderRadius: 12, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 18px', color: '#c0c0c0' }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" />
        </svg>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{t('importInvoice')}</span>
      </div>

      <div style={{ padding: '0 18px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="cc-divider" style={{ height: 1, background: '#1a1a1a' }} />

          {checkingKey && (
            <div className="import-info-box" style={{ background: '#111520', border: '1px solid #1e2a3e', borderRadius: 8, padding: '10px 14px', fontSize: 12, color: '#60a5fa' }}>
              {t('checkingAssistant')}
            </div>
          )}

          {!checkingKey && !apiKeyConfigured && (
            <div className="import-warn-box" style={{ background: '#1a150a', border: '1px solid #2a2010', borderRadius: 8, padding: '10px 14px', fontSize: 12, color: '#f59e0b' }}>
              {t('configureGroq')}
            </div>
          )}

          <p style={{ margin: 0, fontSize: 12, color: '#8f8f8f', lineHeight: 1.5 }}>
            {t('importInvoiceDescription')}
          </p>

          {!isExpenseMode && (
          <div>
            <label style={{ fontSize: 10, color: '#8f8f8f', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4, display: 'block' }}>{t('card')}</label>
            <CardSelect userId={userId} cards={paymentCards} value={selectedCard?.id ?? ''} onChange={setCardId} ariaLabel={t('selectCardAria')} style={fieldStyle} />
            <div style={{ fontSize: 11, color: '#8b8b8b', marginTop: 5 }}>{t('importCardHint')}</div>
          </div>
          )}

          <input
            ref={fileRef}
            type="file"
            accept="image/*,.pdf,application/pdf,.csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
              e.target.value = '';
            }}
          />

          <button type="button"
            onClick={() => fileRef.current?.click()}
            disabled={loading || checkingKey || !apiKeyConfigured}
            className="import-upload"
            style={{
              background: loading ? '#151520' : '#111520',
              border: '1px dashed #1e2a3e',
              borderRadius: 8,
              color: loading ? '#3a4a5a' : '#60a5fa',
              cursor: loading || checkingKey || !apiKeyConfigured ? 'not-allowed' : 'pointer',
              padding: '14px',
              fontSize: 13,
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            {loading ? (
              <>
                <span style={{ width: 14, height: 14, border: '2px solid #3b82f6', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite', display: 'inline-block' }} />
                {t('analyzingInvoice')}
              </>
            ) : (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
                {t('selectImagePdf')}
              </>
            )}
          </button>

          {previewUrl && previewKind === 'image' && (
            <img src={previewUrl} alt={t('invoicePreviewAlt')} style={{ width: '100%', maxHeight: 160, objectFit: 'cover', borderRadius: 8, border: '1px solid #1e1e1e' }} />
          )}
          {previewUrl && previewKind === 'pdf' && (
            <div className="import-pdf" style={{ background: '#0e0e0e', border: '1px solid #1e1e1e', borderRadius: 8, padding: '14px', color: '#999', fontSize: 12 }}>{t('pdfSelected')}</div>
          )}
          {previewUrl && previewKind === 'csv' && (
            <div className="import-pdf" style={{ background: '#0e0e0e', border: '1px solid #1e1e1e', borderRadius: 8, padding: '14px', color: '#999', fontSize: 12 }}>{t('csvSelected')}</div>
          )}

          {error && (
            <div className="import-error-box" style={{ background: '#1a1010', border: '1px solid #2a1515', borderRadius: 8, padding: '10px 14px', fontSize: 12, color: '#ef4444' }}>{error}</div>
          )}

          {incomplete && items.length > 0 && (
            <div className="import-warn-box" style={{ background: '#1a150a', border: '1px solid #2a2010', borderRadius: 8, padding: '10px 14px', fontSize: 12, color: '#f59e0b' }}>{t('importTruncated')}</div>
          )}

          {isExpenseMode && items.length > 0 && (
            <div className="import-info-box" style={{ background: '#111520', border: '1px solid #1e2a3e', borderRadius: 8, padding: '10px 14px', fontSize: 12, color: '#60a5fa' }}>{t('expenseModeHint')}</div>
          )}

          {items.length > 0 && (
            <>
              <div ref={attachReviewRef} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, scrollMarginTop: 16 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#4ade80', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {items.length} {items.length !== 1 ? t('purchasesFound') : t('purchaseFound')}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
                {items.map((item) => {
                  const isDuplicate = Boolean(item.duplicateMatch) && !item.duplicateConfirmed;
                  return (
                  <div key={item.id} className={isDuplicate ? 'import-item-card is-duplicate' : 'import-item-card'} style={{ background: '#0e0e0e', border: `1px solid ${isDuplicate ? '#5a3b12' : item.selected ? '#1e2a3e' : '#1a1a1a'}`, borderRadius: 8, padding: '10px 12px', opacity: item.selected || isDuplicate ? 1 : 0.5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <input type="checkbox" checked={item.selected} onChange={(e) => updateItem(item.id, { selected: e.target.checked })} style={{ accentColor: '#3b82f6', width: 16, height: 16 }} />
                      <input style={{ ...fieldStyle, flex: 1 }} value={item.name} onChange={(e) => updateItem(item.id, { name: e.target.value })} placeholder="Nome" />
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        <span style={{ fontSize: 9, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t('dayPlaceholder')}</span>
                        <input inputMode="numeric" pattern="[0-9]*" aria-label={t('transactionDayAria')} placeholder="--" value={getTransactionDay(item.date) ?? ''} onChange={(e) => updateItem(item.id, { date: setTransactionDay(item.date, parseInt(e.target.value) || undefined, getMonthIndex(month)) })} style={{ ...fieldStyle, width: 44, padding: '6px 4px', textAlign: 'center' }} />
                      </div>
                    </div>
                    {item.type && item.type !== 'PURCHASE' && item.type !== 'INSTALLMENT' && (
                      <div className={`import-type-badge is-${item.type.toLowerCase()}`} style={{ fontSize: 11, marginBottom: 8, color: item.type === 'REFUND' ? '#4ade80' : '#9aa4b2' }}>
                        {item.type === 'REFUND' && item.refundOf
                          ? refundBadgeText(item.refundOf, locale)
                          : typeBadgeText(item.type, locale)}
                      </div>
                    )}
                    {item.duplicateMatch && !item.duplicateConfirmed && (
                      <div className="cc-dup-warning" style={{ background: '#241a0b', border: '1px solid #5a3b12', borderRadius: 6, padding: '7px 9px', marginBottom: 8, color: '#f59e0b', fontSize: 11 }}>
                        <div style={{ fontWeight: 600, marginBottom: 3 }}>{t('duplicateAlreadyLaunched')}</div>
                        <div style={{ color: '#d9a441', lineHeight: 1.45 }}>{describeDuplicateMatch(item.duplicateMatch, formatMoney, t)}</div>
                        <button
                          type="button"
                          onClick={() => updateItem(item.id, { duplicateConfirmed: true, selected: true })}
                          className="cc-dup-force"
                          style={{ marginTop: 7, background: 'transparent', border: '1px solid #7a5315', borderRadius: 6, color: '#f59e0b', cursor: 'pointer', padding: '6px 10px', fontSize: 11, fontWeight: 600, fontFamily: 'inherit', minHeight: 34 }}
                        >
                          {t('isAnotherPurchase')}
                        </button>
                      </div>
                    )}
                    {item.duplicateConfirmed && (
                      <div className="import-ok-box" style={{ background: '#0a1a0a', border: '1px solid #153a1c', borderRadius: 6, padding: '7px 9px', marginBottom: 8, color: '#4ade80', fontSize: 11 }}>
                        {t('duplicateConfirmedAsOther')}
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: isExpenseMode ? '1fr 1fr 1fr' : '1fr 1fr 1fr 1fr', gap: 6 }}>
                      <div>
                        <div className="import-field-label" style={{ fontSize: 9, color: '#8b8b8b', marginBottom: 2 }}>{t('amount')}</div>
                        <input
                          style={item.type === 'REFUND' ? { ...fieldStyle, color: '#4ade80' } : fieldStyle}
                          className={item.type === 'REFUND' ? 'import-amount-refund' : undefined}
                          aria-label={item.type === 'REFUND' ? (locale === 'en' ? 'Refund amount' : 'Valor do estorno') : undefined}
                          type="text"
                          inputMode="decimal"
                          value={amountDrafts[item.id] ?? `${item.type === 'REFUND' ? '−' : ''}${item.amount.toFixed(2).replace('.', ',')}`}
                          onChange={(e) => {
                            const value = e.target.value;
                            setAmountDrafts((prev) => ({ ...prev, [item.id]: value }));
                            updateItem(item.id, { amount: parseAmount(value.replace(/[−–-]/g, '')) });
                          }}
                          onBlur={() => setAmountDrafts((prev) => {
                            const next = { ...prev };
                            delete next[item.id];
                            return next;
                          })}
                        />
                      </div>
                      {isExpenseMode ? (
                        <div>
                          <div className="import-field-label" style={{ fontSize: 9, color: '#8b8b8b', marginBottom: 2 }}>{t('expenseMethod')}</div>
                          <select style={fieldStyle} value={item.method ?? 'pix'} onChange={(e) => updateItem(item.id, { method: e.target.value as ExpenseMethod })}>
                            <option value="pix">{t('methodPix')}</option>
                            <option value="debito">{t('methodDebito')}</option>
                            <option value="boleto">{t('methodBoleto')}</option>
                            <option value="outro">{t('methodOutro')}</option>
                          </select>
                        </div>
                      ) : (
                        <>
                          <div>
                            <div className="import-field-label" style={{ fontSize: 9, color: '#8b8b8b', marginBottom: 2 }}>{t('installmentShort')}</div>
                            <input style={fieldStyle} inputMode="numeric" value={String(item.installmentCurrent)} onChange={(e) => updateItem(item.id, { installmentCurrent: parseInt(e.target.value) || 1 })} />
                          </div>
                          <div>
                            <div className="import-field-label" style={{ fontSize: 9, color: '#8b8b8b', marginBottom: 2 }}>{t('installmentTotal')}</div>
                            <input style={fieldStyle} inputMode="numeric" value={String(item.installmentTotal)} onChange={(e) => updateItem(item.id, { installmentTotal: parseInt(e.target.value) || 1 })} />
                          </div>
                        </>
                      )}
                      <div>
                        <div className="import-field-label" style={{ fontSize: 9, color: '#8b8b8b', marginBottom: 2 }}>{t('category')}</div>
                        <CategorySelect style={fieldStyle} value={item.category} ariaLabel={t('category')} onChange={(category) => updateItem(item.id, { category })} />
                      </div>
                    </div>
                    {!isExpenseMode && item.installmentTotal > 1 && (
                      <div style={{ fontSize: 10, color: '#8f8f8f', marginTop: 6 }}>
                        {t('installmentSummary', { cur: item.installmentCurrent, total: item.installmentTotal, amount: formatMoney(item.amount) })}
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: !isExpenseMode && item.owner === 'THIRD_PARTY' ? '1fr 1fr' : '1fr', gap: 6, marginTop: 8 }}>
                      <div>
                        <div className="import-field-label" style={{ fontSize: 9, color: '#8b8b8b', marginBottom: 2 }}>{t('responsibility')}</div>
                        <select style={fieldStyle} value={isExpenseMode && item.owner !== 'SHARED' ? 'ME' : item.owner} onChange={(e) => {
                          const owner = e.target.value as ExpenseOwner;
                          updateItem(item.id, {
                            owner,
                            thirdPartyNames: owner === 'SHARED'
                              ? item.thirdPartyNames ?? (item.thirdPartyName ? [item.thirdPartyName] : [''])
                              : undefined,
                          });
                        }}>
                          <option value="ME">{t('me')}</option>
                          {!isExpenseMode && <option value="THIRD_PARTY">{t('thirdParty')}</option>}
                          <option value="SHARED">{t('shared')}</option>
                        </select>
                      </div>
                      {!isExpenseMode && item.owner === 'THIRD_PARTY' && (
                        <div>
                          <div className="import-field-label" style={{ fontSize: 9, color: '#8b8b8b', marginBottom: 2 }}>{t('thirdParty')}</div>
                          <input style={fieldStyle} value={item.thirdPartyName ?? ''} onChange={(e) => updateItem(item.id, { thirdPartyName: e.target.value })} placeholder={t('optionalName')} />
                        </div>
                      )}
                    </div>
                    {item.owner === 'SHARED' && (
                      <div style={{ marginTop: 8 }}>
                        <SharedSplitEditor
                          totalCents={Math.round(item.amount * 100)}
                          names={item.thirdPartyNames ?? (item.thirdPartyName ? [item.thirdPartyName] : [''])}
                          shares={item.thirdPartyShares}
                          splitMode={item.thirdPartySplitMode ?? 'equal'}
                          knownNames={knownThirdPartyNames}
                          onChange={(thirdPartyNames, thirdPartyShares, thirdPartySplitMode) => updateItem(item.id, {
                            thirdPartyNames,
                            thirdPartyShares: thirdPartySplitMode === 'custom' ? thirdPartyShares : undefined,
                            thirdPartySplitMode,
                          })}
                        />
                      </div>
                    )}
                  </div>
                );
                })}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 12, color: '#9a9a9a' }}>
                  {selectedCount} · {isExpenseMode ? t('total') : t('invoiceTotal')}: <strong className="import-total-strong" style={{ color: '#c0c0c0' }}>{formatMoney(displayedTotal)}</strong>
                </span>
                <button type="button"
                  onClick={handleConfirm}
                  className="import-confirm"
                  style={{
                    background: selectedCount > 0 ? '#16a34a' : '#151520',
                    border: 'none',
                    borderRadius: 6,
                    color: selectedCount > 0 ? '#fff' : '#3a4a5a',
                    cursor: 'pointer',
                    padding: '10px 20px',
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  {isExpenseMode ? t('launchExpenses') : t('launchPurchases')} ({selectedCount})
                </button>
              </div>

              {selectedCount === 0 && pendingDuplicates > 0 && (
                <div className="import-dup-hint" style={{ background: '#241a0b', border: '1px solid #5a3b12', borderRadius: 6, padding: '8px 10px', color: '#f59e0b', fontSize: 11, lineHeight: 1.5 }}>
                  {t('importDuplicatesWaiting', { count: pendingDuplicates })}
                </div>
              )}
            </>
          )}

          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  );
});

function typeBadgeText(type: string, locale: string): string {
  const en = locale === 'en';
  if (type === 'REFUND') return en ? 'Refund · subtracted from the bill' : 'Estorno · desconta da fatura';
  if (type === 'PAYMENT') return en ? 'Payment of the previous bill · not a purchase' : 'Pagamento da fatura anterior · não é compra';
  if (type === 'FEE') return en ? 'Fee or charge' : 'Tarifa ou encargo';
  return en ? 'Other entry' : 'Outro lançamento';
}

function refundBadgeText(refundOf: { name: string; date?: string; launched: boolean }, locale: string): string {
  const when = refundOf.date ? ` (${refundOf.date})` : '';
  if (locale === 'en') return `Refund of ${refundOf.name}${when}${refundOf.launched ? ', already added' : ''} · subtracted from the bill`;
  return `Estorno de ${refundOf.name}${when}${refundOf.launched ? ', compra já lançada' : ''} · desconta da fatura`;
}
