import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  type CategoryId,
  type CreditCardInvoice,
  type CreditCardTransaction,
  type ExpenseOwner,
  type ThirdPartyShare,
  type ThirdPartySplitMode,
  getMonthIndex,
} from '../types';
import { type CreditCardPurchase, type MonthInfo } from '../store/useDashboard';
import { amountToCents, centsToAmount, describeDuplicateMatch, formatTransactionDay, getBillPersonalAmountCents, getBillThirdPartyShares, getCardBillMatches, getCardCharges, isOnCreditCardBill, getCardTotalWithPendingBillsCents, getInvoiceTotalCents, getKnownThirdPartyNames, getOwnerLabel, getThirdPartyShares, getTransactionDay, isValidThirdPartyAllocation, isValidThirdPartyNames, setTransactionDay, sortInvoiceTransactions, splitAmountByShares, splitInvoicesByBills, splitAmountEqually } from '../services/cardTransactions';
import { findDuplicateTransaction } from '../services/transactionDuplicates';
import { getCardDueDay, getInvoiceCardLabel, getPaymentCardLabel, groupInvoicesByCard, type PaymentCard, resolveBillCardId } from '../services/paymentCards';
import { BillRow } from './BillRow';
import { CardSelect } from './CardSelect';
import { CategorySelect } from './CategorySelect';
import { ConfirmDialog } from './ConfirmDialog';
import { StatementImportPanel } from './StatementImportPanel';
import { MerchantCategoryNotice } from './MerchantCategoryNotice';
import { type Bill } from '../types';
import { CalendarReminderButton } from './CalendarReminderButton';
import { type AppLocale, usePreferences } from '../i18n';
import type { BudgetMonth, ReimbursementReceipt } from '../types';
import { ReimbursementPanel } from './ReimbursementPanel';
import { RecurringChargesNotice } from './RecurringChargesNotice';
import type { MissingCharge, RecurringCharge } from '../services/recurringCharges';
import { getMonthlyReimbursementBalances, getReimbursementBalancesAcrossMonths } from '../services/reimbursements';
import { merchantInitial } from '../services/spendingInsights';
import { SharedSplitEditor } from './SharedSplitEditor';
import { simulatePurchase } from '../services/purchaseSimulation';

interface Props {
  /** Pedido de fora para abrir uma seção (ex.: formulário de compra manual pelo botão +). */
  sectionRequest?: { section: 'lancar' | 'fatura'; nonce: number } | null;
  /** Só o formulário de compra manual (usado na janela do botão +). */
  formOnly?: boolean;
  /** Chamado depois de lançar pelo formulário (a janela mostra a confirmação). */
  onManualLaunched?: (summary: string) => void;
  userId: string | null;
  selectedMonthName: string;
  selectedMonthYear: number;
  creditCardInvoices: CreditCardInvoice[];
  debitPixBills: Bill[];
  linkedFixedBills: Bill[];
  monthBills: Bill[];
  allMonths: BudgetMonth[];
  selectedMonthId: string;
  onAddReimbursement: (receipt: Omit<ReimbursementReceipt, 'id'>, monthId: string) => void;
  onRemoveReimbursement: (receiptId: string) => void;
  onReclassifyRecurring: (charge: RecurringCharge) => void;
  onRepeatCharge: (charge: MissingCharge) => void;
  onTogglePaid: (id: string) => void;
  onSaveBill: (bill: Bill) => void;
  onDeleteBill: (id: string) => void;
  onAddPurchase: (p: CreditCardPurchase) => void;
  onAddPurchasesBatch: (purchases: CreditCardPurchase[]) => void;
  onImportInvoice: (invoice: CreditCardInvoice, forceDuplicateIds?: string[]) => void;
  onUpdateInvoice: (invoice: CreditCardInvoice) => void;
  /** Classificação em lote do que veio do extrato sem categoria. */
  onClassifyTransactions: (transactionIds: string[], category: CategoryId) => void;
  getAffectedMonths: (cur: number, total: number) => MonthInfo[];
  /** Sem argumentos é "pagar tudo do cartão"; com ids, marca somente aquele cartão. */
  onPayCreditCard: (invoiceIds?: string[], billIds?: string[], cardId?: string) => void;
  onUnpayCreditCard: (invoiceIds?: string[], billIds?: string[]) => void;
  creditCardDueDay?: number;
  onUpdateCreditCardDueDay: (dueDay: number, cardId?: string) => void;
  hideValues?: boolean;
  invoiceCalendarEventId?: string;
  invoiceCalendarEventIds?: Record<string, string>;
  onInvoiceCalendarReminder?: (cardId?: string) => void;
  invoiceCalendarReminderLoading?: boolean;
  /** Cartões cadastrados nesta conta; com um só cartão a tela continua com uma barra única. */
  paymentCards: PaymentCard[];
}

const fieldStyle: React.CSSProperties = {
  background: '#0e0e0e', border: '1px solid #1e1e1e', borderRadius: 6, color: '#e0e0e0', padding: '8px 12px', fontSize: 13, outline: 'none', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box',
};
const labelStyle: React.CSSProperties = {
  fontSize: 10, color: '#8f8f8f', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4, display: 'block',
};

/** 'person:Marcos' filtra uma pessoa nomeada; os demais valores são o dono do lançamento. */
type OwnerFilter = 'ALL' | ExpenseOwner | `person:${string}`;

/** Uma coisa por vez na tela: a fatura do cartão, o que saiu à vista, digitar uma compra ou importar a fatura. */
type CardSection = 'fatura' | 'debito_pix' | 'lancar' | 'importar';

interface OwnerChip {
  value: OwnerFilter;
  label: string;
  cents: number;
}

const getOwnerOptions = (t: (key: string) => string): Array<{ value: ExpenseOwner; label: string }> => [
  { value: 'ME', label: t('me') },
  { value: 'THIRD_PARTY', label: t('thirdParty') },
  { value: 'SHARED', label: t('shared') },
];

const transactionTypeLabels: Record<AppLocale, Record<CreditCardTransaction['type'], string>> = {
  'pt-BR': {
    PURCHASE: 'Compra',
    INSTALLMENT: 'Parcela',
    REFUND: 'Estorno',
    PAYMENT: 'Pagamento',
    FEE: 'Tarifa',
    OTHER: 'Outro',
  },
  en: {
    PURCHASE: 'Purchase',
    INSTALLMENT: 'Installment',
    REFUND: 'Refund',
    PAYMENT: 'Payment',
    FEE: 'Fee',
    OTHER: 'Other',
  },
};

/** O que cada barra de fatura representa: um cartão, ou o conjunto sem cartão cadastrado. */
interface InvoiceBar {
  key: string;
  label: string;
  /** Total deste cartão no mês, para a barra mostrar de quanto ela é responsável. */
  cents: number;
  dueDay?: number;
  isPaid: boolean;
  hasItems: boolean;
  calendarAdded: boolean;
  calendarLoading: boolean;
  /** O que pertence a esta barra: com mais de um cartão, isto vira o corpo do bloco retrátil. */
  invoices: CreditCardInvoice[];
  bills: Bill[];
  /** Os controles viajam com a barra porque só ela sabe quais faturas e contas são suas. */
  onTogglePaid: () => void;
  onSaveDueDay: (dueDay: number) => void;
  onCalendarReminder?: () => void;
}

/**
 * Qual bloco de cartão está aberto. O padrão é fechado: a fatura inteira na tela empurra o
 * resto do mês para baixo, e quem quer ver as compras abre. É preferência de tela, não dado,
 * então vai no mesmo blob (sem sufixo de conta) que guarda a seção escolhida.
 */
function useCollapsedCardGroups() {
  const [open, setOpen] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('financa_sections_v1');
      const keys = saved ? JSON.parse(saved)['cardGroupsOpen'] : undefined;
      return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : [];
    } catch { return []; }
  });
  useEffect(() => {
    try {
      const saved = localStorage.getItem('financa_sections_v1');
      const settings = saved ? JSON.parse(saved) : {};
      settings['cardGroupsOpen'] = open;
      localStorage.setItem('financa_sections_v1', JSON.stringify(settings));
    } catch { /* ignore */ }
  }, [open]);
  const toggle = (key: string) => setOpen((current) => (
    current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
  ));
  const isExpanded = (key: string) => open.includes(key);
  return { toggle, isExpanded };
}

interface DueBarProps {
  label: string;
  cents: number;
  dueDay?: number;
  isPaid: boolean;
  hasItems: boolean;
  calendarAdded: boolean;
  calendarLoading: boolean;
  hideValues?: boolean;
  onTogglePaid: () => void;
  onSaveDueDay: (dueDay: number) => void;
  onCalendarReminder?: () => void;
  /** Com as compras do cartão dentro, a barra vira o bloco retrátil do banco: cabeçalho + corpo. */
  children?: React.ReactNode;
  expanded?: boolean;
  onToggleExpand?: () => void;
}

/** Uma barra por cartão: marcar a fatura daquele cartão como paga, o vencimento dele e o lembrete dele. */
function InvoiceDueBar({ label, cents, dueDay, isPaid, hasItems, calendarAdded, calendarLoading, hideValues, onTogglePaid, onSaveDueDay, onCalendarReminder, children, expanded, onToggleExpand }: DueBarProps) {
  const { formatMoney, t } = usePreferences();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(dueDay ?? ''));
  useEffect(() => {
    const timer = window.setTimeout(() => setDraft(String(dueDay ?? '')), 0);
    return () => window.clearTimeout(timer);
  }, [dueDay]);
  const save = () => {
    const value = Number(draft);
    if (value < 1 || value > 31) return;
    onSaveDueDay(value);
    setEditing(false);
  };

  const amount = hasItems ? (
    <span className="privacy-mask" style={{ fontSize: 14, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : '#e8e8e8', whiteSpace: 'nowrap', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
      {hideValues ? '••••' : formatMoney(centsToAmount(cents))}
    </span>
  ) : null;

  const header = (
    <div className="theme-card-due-setting" style={{ opacity: isPaid ? 0.6 : 1, flexWrap: 'wrap' }}>
      {hasItems && (
        <button type="button"
          role="checkbox"
          aria-checked={isPaid}
          aria-label={isPaid ? t('markAsUnpaid') : t('markAsPaid')}
          title={isPaid ? t('markAsUnpaid') : t('markAsPaid')}
          onClick={onTogglePaid}
          style={{
            width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
            border: 'none',
            background: 'transparent',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
          }}
        >
          <span className={`cc-pay-ring${isPaid ? ' is-paid' : ''}`} style={{
            width: 20, height: 20, borderRadius: '50%',
            border: `2px solid ${isPaid ? '#10b981' : '#6b7280'}`,
            background: isPaid ? '#10b981' : 'transparent',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'all 0.15s',
          }}>
            {isPaid && (
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                <path d="M2 6l3 3 5-5" stroke="#000" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
        </button>
      )}
      <div style={{ flex: '1 1 120px', minWidth: 0 }}>
        {/* O alvo de abrir/fechar é a linha inteira do nome e do valor: ninguém precisa acertar a setinha. */}
        {onToggleExpand ? (
          <button
            type="button"
            className="cc-bar-toggle"
            aria-expanded={Boolean(expanded)}
            title={expanded ? t('hideCardPurchases') : t('showCardPurchases')}
            aria-label={`${expanded ? t('hideCardPurchases') : t('showCardPurchases')} — ${label}`}
            onClick={onToggleExpand}
            style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, width: '100%', margin: 0, padding: '2px 0', background: 'transparent', border: 'none', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}
          >
            <span className="cc-bar-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, margin: 0 }}>
              <svg className="cc-bar-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden style={{ flexShrink: 0, transform: expanded ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
                <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <strong style={{ textDecoration: isPaid ? 'line-through' : 'none', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</strong>
            </span>
            {amount}
          </button>
        ) : (
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
            <strong style={{ textDecoration: isPaid ? 'line-through' : 'none' }}>{label}</strong>
            {amount}
          </div>
        )}
        {editing ? (
          <div className="theme-card-due-form">
            <input autoFocus inputMode="numeric" value={draft} onChange={(event) => setDraft(event.target.value.replace(/[^0-9]/g, ''))} onKeyDown={(event) => { if (event.key === 'Enter') save(); if (event.key === 'Escape') setEditing(false); }} placeholder={t('dayPlaceholder')} aria-label={t('invoiceDueDayAria')} />
            <button type="button" onClick={save}>{t('save')}</button>
          </div>
        ) : (
          /* O dia é o próprio controle: sem um segundo CTA azul, a barra cabe numa linha no celular. */
          <button type="button" title={t('editDueDate')} className={dueDay ? 'cc-due-day-link' : 'cc-due-day-link is-empty'} onClick={() => { setDraft(String(dueDay ?? '')); setEditing(true); }}>
            {dueDay ? t('invoiceDueEveryDay', { day: dueDay }) : t('addDueDate')}
          </button>
        )}
      </div>
      {hasItems && !isPaid && onCalendarReminder && (
        <div style={{ flexShrink: 0 }}>
          <CalendarReminderButton iconOnly added={calendarAdded} loading={calendarLoading} onClick={onCalendarReminder} />
        </div>
      )}
    </div>
  );

  // Sem corpo para mostrar, a barra continua sendo só a barra de sempre.
  if (!onToggleExpand) return header;
  return (
    <div className="cc-card-group" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {header}
      {expanded && children}
    </div>
  );
}

interface InvoiceTransactionsProps {
  invoices: CreditCardInvoice[];
  selectedMonthName: string;
  selectedMonthYear: number;
  monthBills: Bill[];
  allMonths: BudgetMonth[];
  knownThirdPartyNames: string[];
  /** Cada barra vem como bloco retrátil: fechado, a lista de compras não empurra o resto da tela. */
  bars?: InvoiceBar[];
  /** A conta lançada à mão precisa poder trocar de cartão sem sair da fatura. */
  paymentCards: PaymentCard[];
  userId: string | null;
  onUpdate: (invoice: CreditCardInvoice) => void;
  onTogglePaid: (id: string) => void;
  onSaveBill: (bill: Bill) => void;
  onDeleteBill: (id: string) => void;
  onAddReimbursement: (receipt: Omit<ReimbursementReceipt, 'id'>, monthId: string) => void;
  onRemoveReimbursement: (receiptId: string) => void;
  hideValues?: boolean;
}

interface CardInvoiceHeroProps {
  monthName: string;
  totalCents: number;
  personalCents: number;
  thirdPartyCents: number;
  /** Tudo o que falta pagar no cartão, somando os meses (parcelas futuras incluídas). */
  debtCents: number;
  /** Sem cartões cadastrados: a fatura única, com pagar, vencimento e lembrete aqui mesmo. */
  singleBar?: InvoiceBar;
  /** Com cartões cadastrados, cada um tem o seu bloco na lista; aqui só o total. */
  cardCount: number;
  hideValues: boolean;
}

function CardInvoiceHero({ monthName, totalCents, personalCents, thirdPartyCents, debtCents, singleBar, cardCount, hideValues }: CardInvoiceHeroProps) {
  const { formatMoney, t, locale } = usePreferences();
  const [editingDue, setEditingDue] = useState(false);
  const [dueDraft, setDueDraft] = useState(String(singleBar?.dueDay ?? ''));
  const money = (cents: number) => (hideValues ? '••••' : formatMoney(centsToAmount(cents)));
  const personalShare = totalCents > 0 ? Math.min(100, Math.max(0, (personalCents / totalCents) * 100)) : 0;
  const isPaid = Boolean(singleBar?.isPaid && singleBar.hasItems);
  const futureDebtCents = debtCents - (isPaid ? 0 : totalCents);
  const saveDue = () => {
    const value = Number(dueDraft);
    if (!singleBar || value < 1 || value > 31) return;
    singleBar.onSaveDueDay(value);
    setEditingDue(false);
  };
  return (
    <section className={`cc-hero${isPaid ? ' is-paid' : ''}`} aria-label={locale === 'en' ? 'Card invoice' : 'Fatura do cartão'}>
      <div className="cc-hero-top">
        <span className="cc-hero-eyebrow">
          {cardCount > 1
            ? (locale === 'en' ? `${cardCount} card invoices` : `${cardCount} faturas de cartão`)
            : (locale === 'en' ? `${monthName} invoice` : `Fatura de ${monthName.toLowerCase()}`)}
        </span>
        {singleBar?.hasItems && <span className={`cc-hero-status${isPaid ? ' is-paid' : ''}`}>{isPaid ? (locale === 'en' ? 'Paid' : 'Paga') : (locale === 'en' ? 'Open' : 'Em aberto')}</span>}
      </div>
      <strong className="cc-hero-total privacy-mask">{money(totalCents)}</strong>
      {singleBar && (
        <div className="cc-hero-due">
          {editingDue ? (
            <span className="cc-hero-due-edit">
              {locale === 'en' ? 'Due day' : 'Vence dia'}
              <input inputMode="numeric" autoFocus value={dueDraft} onChange={(event) => setDueDraft(event.target.value.replace(/\D/g, '').slice(0, 2))} onKeyDown={(event) => { if (event.key === 'Enter') saveDue(); if (event.key === 'Escape') setEditingDue(false); }} aria-label={locale === 'en' ? 'Due day' : 'Dia do vencimento'} />
              <button type="button" onClick={saveDue}>OK</button>
            </span>
          ) : (
            <button type="button" className="cc-hero-due-button" onClick={() => { setDueDraft(String(singleBar.dueDay ?? '')); setEditingDue(true); }}>
              {singleBar.dueDay ? (locale === 'en' ? `Due on day ${singleBar.dueDay}` : `Vence dia ${singleBar.dueDay}`) : (locale === 'en' ? 'Set due day' : 'Definir vencimento')}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
            </button>
          )}
        </div>
      )}

      {totalCents > 0 && (
        <div className="cc-hero-split">
          <div className="cc-hero-bar" aria-hidden="true">
            <span className="is-mine" style={{ width: `${personalShare}%` }} />
            <span className="is-others" style={{ width: `${100 - personalShare}%` }} />
          </div>
          <div className="cc-hero-legend">
            <span><i className="is-mine" />{t('myInvoiceShare')}<b className="privacy-mask">{money(personalCents)}</b></span>
            {thirdPartyCents > 0 && <span><i className="is-others" />{locale === 'en' ? 'Others' : 'De terceiros'}<b className="privacy-mask">{money(thirdPartyCents)}</b></span>}
          </div>
        </div>
      )}

      {singleBar?.hasItems && (
        <div className="cc-hero-actions">
          <button type="button" className={`cc-hero-pay${isPaid ? ' is-paid' : ''}`} onClick={singleBar.onTogglePaid} aria-pressed={isPaid}>
            {isPaid ? (locale === 'en' ? '✓ Paid — undo' : '✓ Paga · desfazer') : t('markAsPaid')}
          </button>
          {singleBar.onCalendarReminder && (
            <button type="button" className={`cc-hero-icon${singleBar.calendarAdded ? ' is-on' : ''}`} onClick={singleBar.onCalendarReminder} disabled={singleBar.calendarLoading} aria-label={locale === 'en' ? 'Due date reminder' : 'Lembrete do vencimento'} title={locale === 'en' ? 'Due date reminder' : 'Lembrete do vencimento'}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />{singleBar.calendarAdded ? <path d="m9 16 2 2 4-4" /> : <path d="M12 14v4M10 16h4" />}</svg>
            </button>
          )}
        </div>
      )}

      {futureDebtCents > 100 && (
        <p className="cc-hero-debt">{locale === 'en' ? 'Installments still to come' : 'Parcelas que ainda vêm nos próximos meses'}<b className="privacy-mask">{money(futureDebtCents)}</b></p>
      )}
    </section>
  );
}

function InvoiceTransactions({ invoices, selectedMonthName, selectedMonthYear, monthBills, allMonths, knownThirdPartyNames, bars, paymentCards, userId, onUpdate, onTogglePaid, onSaveBill, onDeleteBill, onAddReimbursement, onRemoveReimbursement, hideValues }: InvoiceTransactionsProps) {
  const { formatMoney, typeLabel, categoryColor, categoryLabel, t, locale } = usePreferences();
  const ownerOptions = getOwnerOptions(t);
  const [filter, setFilter] = useState<OwnerFilter>('ALL');
  const [query, setQuery] = useState('');
  const [pendingRemoval, setPendingRemoval] = useState<CreditCardTransaction | null>(null);
  const [splitDrafts, setSplitDrafts] = useState<Record<string, string[]>>({});
  // Lançamento da fatura compacto: os campos de edição abrem só no lançamento tocado.
  const [openTransactionId, setOpenTransactionId] = useState<string | null>(null);
  const { toggle, isExpanded } = useCollapsedCardGroups();
  const allTransactions = invoices.flatMap((invoice) => invoice.transactions);
  // Resumo e chips valem para o mês inteiro: por cartão só muda a lista que fica dentro do bloco.
  const charges = getCardCharges(invoices, monthBills);
  // O "Eu" traz o compartilhado junto: a parte pessoal dele também é minha.
  // A compra importada que casou com uma conta fixa dividida é filtrada com a divisão da conta.
  const effectiveById = new Map(splitInvoicesByBills(invoices, monthBills).invoices
    .flatMap((invoice) => invoice.transactions).map((transaction) => [transaction.id, transaction]));
  const effective = (transaction: CreditCardTransaction) => effectiveById.get(transaction.id) ?? transaction;
  const matchesFilter = (raw: CreditCardTransaction) => {
    const transaction = effective(raw);
    if (filter === 'ALL') return true;
    if (filter === 'ME') return transaction.owner === 'ME' || transaction.owner === 'SHARED';
    if (filter.startsWith('person:')) {
      const person = filter.slice('person:'.length);
      const named = getThirdPartyShares(transaction).some((share) => share.personName.toLowerCase() === person.toLowerCase());
      // O chip da pessoa mostra também a parte dela numa compra compartilhada.
      return named && (transaction.owner === 'THIRD_PARTY' || transaction.owner === 'SHARED');
    }
    return transaction.owner === filter;
  };
  // Conta fixa/mensal no cartão (Netflix, academia…) que a fatura importada já trouxe: a conta some
  // da lista para não contar duas vezes, então a linha do banco carrega o nome dela — na busca e na tela.
  const transactionCardIds = new Map(invoices.flatMap((invoice) => invoice.transactions.map((transaction) => [transaction.id, invoice.cardId] as const)));
  const fixedBillByTransaction = new Map(getCardBillMatches(monthBills.filter(isOnCreditCardBill), allTransactions, transactionCardIds)
    .map(({ bill, transaction }) => [transaction.id, bill] as const));
  const fixedKeywords = locale === 'en' ? ['fixed', 'monthly bill', 'bill'] : ['conta fixa', 'fixa', 'mensal', 'gasto fixo'];
  const normalizedQuery = normalizeCardQuery(query);
  const matchesQuery = (value: string | undefined) => !normalizedQuery || normalizeCardQuery(value ?? '').includes(normalizedQuery);
  const matchesTransactionQuery = (transaction: CreditCardTransaction) => [
    transaction.merchant,
    transaction.thirdPartyName,
    ...getThirdPartyShares(transaction).map((share) => share.personName),
    transaction.category,
    transaction.category ? categoryLabel(transaction.category) : undefined,
    transactionTypeLabels[locale][transaction.type],
    getOwnerLabel(transaction.owner),
    fixedBillByTransaction.get(transaction.id)?.name,
    ...(fixedBillByTransaction.has(transaction.id) ? fixedKeywords : []),
  ].some(matchesQuery);
  const transactions = sortInvoiceTransactions(allTransactions.filter(matchesFilter).filter(matchesTransactionQuery));
  const updateTransaction = (id: string, patch: Partial<CreditCardInvoice['transactions'][number]>, remove = false) => {
    const invoice = invoices.find((item) => item.transactions.some((transaction) => transaction.id === id));
    if (!invoice) return;
    onUpdate({ ...invoice, transactions: remove
      ? invoice.transactions.filter((transaction) => transaction.id !== id)
      : invoice.transactions.map((transaction) => transaction.id === id ? { ...transaction, ...patch } : transaction) });
  };
  // Sem mês na data importada, o mês da própria fatura é o do lançamento.
  const invoiceMonthIndex = (id: string) => {
    const invoice = invoices.find((item) => item.transactions.some((transaction) => transaction.id === id));
    const index = getMonthIndex(invoice?.month ?? '');
    return index >= 0 ? index : new Date().getMonth();
  };
  // Toda conta lançada na mão que pesa na fatura mora aqui: mensal, variável ou parcela. Só a parcela
  // era listada antes, e o resto somava na barra sem aparecer em lugar nenhum.
  // A conta dividida segue o mesmo filtro de uma compra compartilhada: aparece em Compartilhado
  // e no chip de cada pessoa, não só em Eu/Tudo, senão a parte do outro somava sem aparecer.
  const billMatchesFilter = (bill: Bill) => {
    if (filter === 'ALL') return true;
    const shares = getBillThirdPartyShares(bill);
    const personalCents = getBillPersonalAmountCents(bill);
    if (filter === 'ME') return personalCents > 0;
    if (filter === 'SHARED') return shares.length > 0 && personalCents > 0;
    if (filter === 'THIRD_PARTY') return shares.length > 0 && personalCents <= 0;
    if (filter.startsWith('person:')) {
      const person = filter.slice('person:'.length).toLowerCase();
      return shares.some((share) => share.personName.toLowerCase() === person);
    }
    return false;
  };
  const pendingBillsOf = (bills: Bill[]): Bill[] => bills.filter(billMatchesFilter).filter((bill) => [
    bill.name, bill.category, categoryLabel(bill.category), ...(bill.type !== 'variavel' && bill.type !== 'parcela' ? fixedKeywords : []),
  ].some(matchesQuery));
  const selectedMonthId = allMonths.find((month) => month.name === selectedMonthName && month.year === selectedMonthYear)?.id ?? '';
  // Um chip por pessoa nomeada; os que não têm valor no mês somem para não ocupar espaço.
  const ownerChips: OwnerChip[] = [
    { value: 'ME', label: t('me'), cents: charges.personalCents },
    { value: 'THIRD_PARTY', label: t('thirdParty'), cents: charges.thirdPartyCents },
    // O valor do chip é o que a pessoa deve no mês aberto, não a soma de todos os meses.
    ...getReimbursementBalancesAcrossMonths(allMonths).map((group): OwnerChip => ({
      value: `person:${group.name}`, label: group.name,
      cents: getMonthlyReimbursementBalances(allMonths).find((item) => item.monthId === selectedMonthId
        && item.name.toLocaleLowerCase() === group.name.toLocaleLowerCase())?.remainingCents ?? 0,
    })),
    { value: 'SHARED', label: t('shared'), cents: charges.sharedCents },
    { value: 'ALL', label: t('all'), cents: charges.totalCents },
  ];
  const chips = ownerChips.filter((chip) => chip.value === 'ME' || chip.value === 'ALL' || chip.value.startsWith('person:') || chip.cents !== 0);
  const visibleCreditCardBills = pendingBillsOf(charges.pendingBills);
  // Com cartão cadastrado a lista sempre mora dentro do bloco do banco, mesmo que seja um só.
  const grouped = Boolean(bars && bars.length > 0);

  const rowsList = (rows: CreditCardTransaction[], bills: Bill[]) => (
    rows.length + bills.length === 0
      ? <div className="transactions-empty">{t('noTransactionsInFilter')}</div>
      : <div className="cc-tx-list">
      {rows.map((transaction) => (
        <div key={transaction.id} className={`cc-transaction-row${openTransactionId === transaction.id ? ' is-open' : ''}`} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          {/* Mesmo círculo do Extrato, na cor da categoria. */}
          <span className="cc-tx-mark" aria-hidden="true" style={{ color: transaction.category ? categoryColor(transaction.category) : '#8b8b8b' }}>
            {merchantInitial(transaction.merchant)}
          </span>
          <div style={{ flex: '1 1 0', minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong className="cc-merchant" style={{ fontSize: 14, color: '#ececec' }}>{transaction.merchant}</strong>
              {transaction.installmentCurrent && transaction.installmentTotal && transaction.installmentTotal > 1 && <span style={{ fontSize: 10, color: '#9a9a9a' }}>{typeLabel('parcela')} {transaction.installmentCurrent}/{transaction.installmentTotal}</span>}
              {fixedBillByTransaction.has(transaction.id) && (
                <span className="cc-fixed-badge" title={locale === 'en' ? 'Monthly bill charged on this card' : 'Conta fixa cobrada neste cartão'}>
                  {locale === 'en' ? 'Fixed' : 'Conta fixa'}
                  {normalizeCardQuery(fixedBillByTransaction.get(transaction.id)?.name ?? '') !== normalizeCardQuery(transaction.merchant) ? ` · ${fixedBillByTransaction.get(transaction.id)?.name}` : ''}
                </span>
              )}
              {/* "Compra" em toda linha era ruído: o rótulo só aparece no que foge do comum (estorno, tarifa…). */}
              {transaction.type !== 'PURCHASE' && !(transaction.type === 'INSTALLMENT' && transaction.installmentCurrent && transaction.installmentTotal && transaction.installmentTotal > 1) && <span style={{ fontSize: 10, color: transaction.type === 'REFUND' ? '#34d399' : '#9a9a9a' }}>{transactionTypeLabels[locale][transaction.type]}</span>}
            </div>
            {openTransactionId !== transaction.id && (
              <div className="cc-transaction-summary" style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, minWidth: 0, fontSize: 11, color: '#9a9a9a' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {[transaction.category ? categoryLabel(transaction.category) : t('noCategory'), getTransactionDay(transaction.date) ? `${t('dayPlaceholder')} ${getTransactionDay(transaction.date)}` : null, getOwnerLabel(effective(transaction).owner)].filter(Boolean).join(' · ')}
                </span>
              </div>
            )}
            {openTransactionId === transaction.id && <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 5, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <span style={{ fontSize: 10, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t('dayPlaceholder')}</span>
                <input inputMode="numeric" pattern="[0-9]*" aria-label={`${t('transactionDayAria')} — ${transaction.merchant}`} placeholder="--" value={getTransactionDay(transaction.date) ?? ''} onChange={(event) => updateTransaction(transaction.id, { date: setTransactionDay(transaction.date, parseInt(event.target.value) || undefined, invoiceMonthIndex(transaction.id)) })} style={{ ...fieldStyle, width: 42, padding: '5px 6px', fontSize: 11, textAlign: 'center' }} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                <span aria-hidden style={{ flexShrink: 0, width: 8, height: 8, borderRadius: '50%', background: transaction.category ? categoryColor(transaction.category) : '#3f3f3f' }} />
                <CategorySelect value={transaction.category ?? ''} ariaLabel={t('categoryAria')} unsetLabel={t('noCategory')} onChange={(category) => updateTransaction(transaction.id, { category: category || undefined })} style={{ ...fieldStyle, width: 138, padding: '5px 8px', fontSize: 11 }} />
              </div>
              <select value={transaction.owner} onChange={(event) => {
                const nextOwner = event.target.value as ExpenseOwner;
                updateTransaction(transaction.id, {
                  owner: nextOwner,
                  personalAmountCents: nextOwner === 'SHARED' ? transaction.personalAmountCents : undefined,
                  thirdPartyShares: nextOwner === 'SHARED' ? transaction.thirdPartyShares : undefined,
                });
              }} style={{ ...fieldStyle, width: 150, padding: '5px 8px', fontSize: 11 }}>
                {ownerOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                {/* Um lançamento salvo antes pode vir sem dono; some da lista, mas não pode ficar sem rótulo. */}
                {!ownerOptions.some((option) => option.value === transaction.owner) && <option value={transaction.owner}>{getOwnerLabel(transaction.owner)}</option>}
              </select>
              {transaction.owner === 'THIRD_PARTY' && <input value={transaction.thirdPartyName ?? ''} onChange={(event) => updateTransaction(transaction.id, { thirdPartyName: event.target.value })} placeholder={t('who')} style={{ ...fieldStyle, width: 130, padding: '5px 8px', fontSize: 11 }} />}
              <span className="cc-owner-badge" style={{ fontSize: 10, color: '#9a9a9a' }}>{getOwnerLabel(transaction.owner)}</span>
            </div>}
            {openTransactionId === transaction.id && transaction.owner === 'SHARED' && (
              <details style={{ marginTop: 8, minWidth: 0, padding: '0 10px 10px', borderBottom: '1px solid #202020' }}>
                <summary style={{ cursor: 'pointer', color: '#9a9a9a', fontSize: 11 }}>
                  {locale === 'en' ? 'Edit equal split' : 'Editar rateio igual'}
                </summary>
                <div style={{ marginTop: 10, minWidth: 0 }}>
                  <SharedSplitEditor
                    totalCents={transaction.amountCents}
                    names={splitDrafts[transaction.id] ?? getThirdPartyShares(transaction).map((share) => share.personName)}
                    shares={transaction.thirdPartyShares}
                    splitMode={transaction.thirdPartySplitMode ?? 'equal'}
                    knownNames={knownThirdPartyNames}
                    onChange={(names, shares, mode = 'equal') => {
                      setSplitDrafts((current) => ({ ...current, [transaction.id]: names }));
                      if (!isValidThirdPartyNames(names)) return;
                      const allocation = mode === 'custom' && shares
                        ? splitAmountByShares(transaction.amountCents, names, shares.map((share) => share.amountCents))
                        : mode === 'equal' ? splitAmountEqually(transaction.amountCents, names) : undefined;
                      if (!allocation || (mode === 'custom'
                        && !isValidThirdPartyAllocation(transaction.amountCents, names, allocation.thirdPartyShares))) return;
                      updateTransaction(transaction.id, {
                        ...allocation,
                        thirdPartySplitMode: mode,
                        thirdPartyName: allocation.thirdPartyShares[0]?.personName,
                      });
                    }}
                  />
                </div>
              </details>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto', flex: '0 0 auto' }}>
            <strong className={transaction.type === 'REFUND' ? 'cc-amount-refund' : 'cc-amount'} style={{ fontSize: 14, color: transaction.type === 'REFUND' ? '#10b981' : '#ececec', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{hideValues ? '••••' : `${transaction.type === 'REFUND' ? '−' : ''}${formatMoney(centsToAmount(transaction.amountCents))}`}</strong>
            {openTransactionId === transaction.id && <button
              type="button"
              title={t('removeTransaction')}
              aria-label={`${t('removeTransaction')} ${transaction.merchant}`}
              onClick={() => setPendingRemoval(transaction)}
              className="cc-transaction-remove"
              style={{ background: 'transparent', border: '1px solid #2a1a1a', borderRadius: 6, color: '#e57373', cursor: 'pointer', width: 36, height: 36, fontSize: 18, lineHeight: 1 }}
            >
              ×
            </button>}
            <button
              type="button"
              className="cc-transaction-toggle"
              aria-expanded={openTransactionId === transaction.id}
              aria-label={`${openTransactionId === transaction.id ? (locale === 'en' ? 'Close edit' : 'Fechar edição') : (locale === 'en' ? 'Edit' : 'Editar')} — ${transaction.merchant}`}
              onClick={() => setOpenTransactionId((current) => current === transaction.id ? null : transaction.id)}
              style={{ background: 'transparent', border: 'none', color: '#8b8b8b', cursor: 'pointer', width: 36, height: 44, margin: '-6px -8px -6px 0', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: openTransactionId === transaction.id ? 'rotate(180deg)' : 'none', transition: 'transform 320ms cubic-bezier(0.34, 1.4, 0.64, 1)' }}><path d="M6 9l6 6 6-6" /></svg>
            </button>
          </div>
        </div>
      ))}
      {bills.map((bill) => (
        <BillRow key={`legacy-card-bill-${bill.id}`} bill={bill} onTogglePaid={() => onTogglePaid(bill.id)} onSave={onSaveBill} onDelete={() => onDeleteBill(bill.id)} hideValues={hideValues} paymentCards={paymentCards} userId={userId} knownThirdPartyNames={knownThirdPartyNames} showPaidToggle={false} />
      ))}
    </div>
  );

  /** O corpo de um bloco: as compras daquele cartão que passam pelo filtro, mais as parcelas postas na mão. */
  const groupBody = (bar: InvoiceBar) => {
    const rows = sortInvoiceTransactions(bar.invoices.flatMap((invoice) => invoice.transactions).filter(matchesFilter).filter(matchesTransactionQuery));
    const bills = pendingBillsOf(bar.bills);
    if (rows.length + bills.length === 0) {
      return <div style={{ fontSize: 11, color: '#7a7a7a', padding: '2px 4px' }}>{t('noTransactionsInFilter')}</div>;
    }
    return rowsList(rows, bills);
  };

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <label className="transactions-search">
        <span aria-hidden="true">⌕</span>
        <span className="sr-only">{locale === 'en' ? 'Search card purchases' : 'Buscar compras do cartão'}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={locale === 'en' ? 'Search card purchases' : 'Buscar compras do cartão'}
        />
      </label>
      <div className="transactions-filters cc-owner-chips" role="group" aria-label={locale === 'en' ? 'Whose purchases' : 'De quem são as compras'}>
        {chips.map((chip) => {
          const active = filter === chip.value;
          return (
            <button key={chip.value} type="button" aria-pressed={active} onClick={() => setFilter(chip.value)} className={active ? 'is-selected' : undefined}>
              {chip.label}
              <span className="cc-chip-value privacy-mask">{hideValues ? '••••' : formatMoney(centsToAmount(chip.cents))}</span>
            </button>
          );
        })}
      </div>
      {filter.startsWith('person:') && (
        <ReimbursementPanel key={filter} personName={filter.slice('person:'.length)} periodLabel={locale === 'en' ? 'Open balances by month' : 'Saldos em aberto por mês'} months={allMonths} selectedMonthId={selectedMonthId} hideValues={hideValues} onAdd={onAddReimbursement} onRemove={onRemoveReimbursement} />
      )}
      {!grouped && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: -6 }}>
          <h3 className="cc-list-title">{t('invoiceItems')}</h3>
          <span className="transactions-count cc-list-count">{transactions.length + visibleCreditCardBills.length}</span>
        </div>
      )}
      {/* Cada bloco é a fatura daquele plástico: abre e fecha como no app do banco. */}
      {grouped && bars
        ? bars.map((bar) => (
          <InvoiceDueBar
            key={bar.key}
            label={bar.label}
            cents={bar.cents}
            dueDay={bar.dueDay}
            isPaid={bar.isPaid}
            hasItems={bar.hasItems}
            calendarAdded={bar.calendarAdded}
            calendarLoading={bar.calendarLoading}
            hideValues={hideValues}
            onTogglePaid={bar.onTogglePaid}
            onSaveDueDay={bar.onSaveDueDay}
            onCalendarReminder={bar.onCalendarReminder}
            expanded={isExpanded(bar.key)}
            onToggleExpand={() => toggle(bar.key)}
          >
            {groupBody(bar)}
          </InvoiceDueBar>
        ))
        : rowsList(transactions, visibleCreditCardBills)}
      <ConfirmDialog
        open={pendingRemoval !== null}
        title={t('removeTransaction')}
        message={t('removeFromInvoice', { merchant: pendingRemoval?.merchant ?? '' })}
        confirmLabel={t('removeTransaction')}
        cancelLabel={t('cancel')}
        tone="danger"
        onClose={() => setPendingRemoval(null)}
        onConfirm={() => {
          if (pendingRemoval) updateTransaction(pendingRemoval.id, {}, true);
          setPendingRemoval(null);
        }}
      />
    </section>
  );
}

export const CreditCardView: React.FC<Props> = ({
  sectionRequest, formOnly, onManualLaunched, userId, selectedMonthName, selectedMonthYear, creditCardInvoices, debitPixBills, linkedFixedBills, monthBills, allMonths,
  onTogglePaid, onSaveBill, onDeleteBill, onAddPurchase, onAddPurchasesBatch, onImportInvoice, onUpdateInvoice, onClassifyTransactions, getAffectedMonths, onPayCreditCard, onUnpayCreditCard, creditCardDueDay, onUpdateCreditCardDueDay, hideValues,
  invoiceCalendarEventId, invoiceCalendarEventIds, onInvoiceCalendarReminder, invoiceCalendarReminderLoading, paymentCards,
  selectedMonthId, onAddReimbursement, onRemoveReimbursement, onReclassifyRecurring, onRepeatCharge,
}) => {
  const { formatMoney, formatMonthShort, parseAmount, t, locale } = usePreferences();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<CategoryId>('compras');
  const [cardId, setCardId] = useState<string>(() => paymentCards[0]?.id ?? '');
  const [paymentMethod, setPaymentMethod] = useState<'credito' | 'debito_pix'>('credito');
  const [owner, setOwner] = useState<ExpenseOwner>('ME');
  const [thirdPartyName, setThirdPartyName] = useState('');
  const [sharedPeople, setSharedPeople] = useState<string[]>(['']);
  const [sharedShares, setSharedShares] = useState<ThirdPartyShare[] | undefined>();
  const [sharedSplitMode, setSharedSplitMode] = useState<ThirdPartySplitMode>('equal');
  const [purchaseDay, setPurchaseDay] = useState(() => {
    const today = new Date();
    const isCurrentMonth = selectedMonthYear === today.getFullYear() && getMonthIndex(selectedMonthName) === today.getMonth();
    return isCurrentMonth ? String(today.getDate()) : '';
  });
  const [simulateOnly, setSimulateOnly] = useState(false);
  const [curInstallment, setCurInstallment] = useState('1');
  const [totalInstallment, setTotalInstallment] = useState('1');
  const [lastLaunched, setLastLaunched] = useState('');
  const lastLaunchedRef = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<CardSection>(() => {
    try { const saved = localStorage.getItem('financa_sections_v1'); if (saved) { return JSON.parse(saved)['creditCardSection'] ?? 'fatura'; } } catch { /* ignore */ }
    return 'fatura';
  });

  const selectSection = useCallback((next: CardSection) => {
    setSection(next);
    try { const saved = localStorage.getItem('financa_sections_v1'); const s = saved ? JSON.parse(saved) : {}; s['creditCardSection'] = next; localStorage.setItem('financa_sections_v1', JSON.stringify(s)); } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    if (lastLaunched) lastLaunchedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [lastLaunched]);

  // "Compra manual" no botão +: abre direto o formulário (ajuste durante o render, sem efeito em cascata)…
  const [handledSectionRequest, setHandledSectionRequest] = useState<number | null>(null);
  if (sectionRequest && sectionRequest.nonce !== handledSectionRequest) {
    setHandledSectionRequest(sectionRequest.nonce);
    setSection(sectionRequest.section);
  }
  // …e leva a tela até ele.
  useEffect(() => {
    if (!sectionRequest) return;
    window.requestAnimationFrame(() => document.getElementById('card-manual-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [sectionRequest]);

  const cur = parseInt(curInstallment) || 1;
  const total = parseInt(totalInstallment) || 1;
  const affected = getAffectedMonths(Math.min(cur, total), Math.max(cur, total));
  const manualDuplicate = name.trim() && amount
    ? findDuplicateTransaction({
      amountCents: Math.round(parseAmount(amount) * 100),
      type: total > 1 ? 'INSTALLMENT' : 'PURCHASE',
      installmentCurrent: paymentMethod === 'debito_pix' ? 1 : cur,
      installmentTotal: paymentMethod === 'debito_pix' ? 1 : total,
      date: parseInt(purchaseDay) ? formatTransactionDay(parseInt(purchaseDay), getMonthIndex(selectedMonthName)) : undefined,
    }, creditCardInvoices.flatMap((invoice) => invoice.transactions))
    : undefined;

  const charges = getCardCharges(creditCardInvoices, monthBills);
  const selectedMonthIndex = allMonths.findIndex((month) => month.name === selectedMonthName && month.year === selectedMonthYear);
  const invoiceTransactions = creditCardInvoices.flatMap((invoice) => invoice.transactions);
  const previousInvoiceTransactions = allMonths
    .slice(0, selectedMonthIndex < 0 ? allMonths.length : selectedMonthIndex)
    .flatMap((month) => (month.creditCardInvoices ?? []).flatMap((invoice) => invoice.transactions ?? []));
  const monthlyLaunchmentCount = charges.pendingBills.length
    + invoiceTransactions.filter((transaction) => transaction.type !== 'PAYMENT').length;
  const totalDebt = centsToAmount(allMonths.reduce((sum, m) => {
    const monthCharges = getCardCharges(m.creditCardInvoices ?? [], m.bills);
    return sum
      + monthCharges.pendingBills.filter((bill) => !bill.isPaid)
        .reduce((s, bill) => s + amountToCents(bill.amount), 0)
      + (m.creditCardInvoices ?? []).filter((invoice) => !invoice.isPaid)
        .reduce((s, invoice) => s + getInvoiceTotalCents(invoice), 0);
  }, 0));
  const hasCardItems = charges.pendingBills.length > 0 || creditCardInvoices.length > 0;
  const allCardPaid = hasCardItems
    && charges.pendingBills.every((bill) => bill.isPaid)
    && creditCardInvoices.every((invoice) => invoice.isPaid);

  // Sem cartão cadastrado a tela é exatamente a de antes: uma barra única de "Fatura do mês".
  const cardGroups = groupInvoicesByCard(creditCardInvoices, paymentCards);
  const unassignedInvoices = cardGroups.find((group) => !group.cardId)?.invoices ?? [];
  // Cada conta lançada na mão vai para a barra do cartão escolhido nela; sem escolha vale a mesma
  // herança da fatura: com um único cartão cadastrado, ela vence junto dele.
  const pendingBillsByCard = new Map<string, Bill[]>();
  const orphanPendingBills: Bill[] = [];
  charges.pendingBills.forEach((bill) => {
    const owner = resolveBillCardId(bill, paymentCards);
    if (!owner) { orphanPendingBills.push(bill); return; }
    pendingBillsByCard.set(owner, [...(pendingBillsByCard.get(owner) ?? []), bill]);
  });
  // A conta que já mora na barra do cartão não precisa de uma segunda lista embaixo. Ali ficam só as
  // fixas vinculadas que o banco já cobrou — vieram na fatura importada e por isso não somam de novo.
  const pendingBillIds = new Set(charges.pendingBills.map((bill) => bill.id));
  // A fixa que a fatura importada já trouxe aparece na própria lista, com a etiqueta "Conta fixa";
  // repetir ela aqui embaixo duplicava a mesma cobrança na tela.
  const invoiceMatchedBillIds = new Set(getCardBillMatches(monthBills.filter(isOnCreditCardBill), creditCardInvoices.flatMap((invoice) => invoice.transactions),
    new Map(creditCardInvoices.flatMap((invoice) => invoice.transactions.map((transaction) => [transaction.id, invoice.cardId] as const)))).map(({ bill }) => bill.id));
  const unlistedLinkedBills = linkedFixedBills.filter((bill) => !pendingBillIds.has(bill.id) && !invoiceMatchedBillIds.has(bill.id));
  const reminderLoading = Boolean(invoiceCalendarReminderLoading);
  const unassignedPaid = unassignedInvoices.every((invoice) => invoice.isPaid) && orphanPendingBills.every((bill) => bill.isPaid);
  const invoiceBars: InvoiceBar[] = paymentCards.length === 0
    ? [{
      key: 'mes',
      label: t('monthlyInvoice'),
      cents: charges.totalCents,
      dueDay: creditCardDueDay,
      isPaid: allCardPaid,
      hasItems: hasCardItems,
      calendarAdded: Boolean(invoiceCalendarEventId),
      calendarLoading: reminderLoading,
      invoices: creditCardInvoices,
      bills: charges.pendingBills,
      // Sem ids, o toggle é o "pagar tudo" anterior ao recurso de vários cartões.
      onTogglePaid: () => (allCardPaid ? onUnpayCreditCard() : onPayCreditCard()),
      onSaveDueDay: (dueDay) => onUpdateCreditCardDueDay(dueDay),
      onCalendarReminder: onInvoiceCalendarReminder ? () => onInvoiceCalendarReminder() : undefined,
    }]
    : [
      ...paymentCards
        .filter((card) => cardGroups.some((group) => group.cardId === card.id) || pendingBillsByCard.has(card.id))
        .map((card): InvoiceBar => {
          const groupInvoices = cardGroups.find((group) => group.cardId === card.id)?.invoices ?? [];
          const groupBills = pendingBillsByCard.get(card.id) ?? [];
          const invoiceIds = groupInvoices.map((invoice) => invoice.id);
          const billIds = groupBills.map((bill) => bill.id);
          const isPaid = groupInvoices.every((invoice) => invoice.isPaid) && groupBills.every((bill) => bill.isPaid);
          return {
            key: card.id,
            label: getInvoiceCardLabel({ cardId: card.id, cardLabel: groupInvoices[0]?.cardLabel }, paymentCards),
            cents: getCardTotalWithPendingBillsCents(groupInvoices, groupBills),
            dueDay: getCardDueDay(card.id, paymentCards, creditCardDueDay),
            isPaid,
            hasItems: true,
            calendarAdded: Boolean(invoiceCalendarEventIds?.[card.id]),
            calendarLoading: reminderLoading,
            invoices: groupInvoices,
            bills: groupBills,
            onTogglePaid: () => (isPaid ? onUnpayCreditCard(invoiceIds, billIds) : onPayCreditCard(invoiceIds, billIds, card.id)),
            onSaveDueDay: (dueDay) => onUpdateCreditCardDueDay(dueDay, card.id),
            onCalendarReminder: onInvoiceCalendarReminder ? () => onInvoiceCalendarReminder(card.id) : undefined,
          };
        }),
      ...(unassignedInvoices.length > 0 || orphanPendingBills.length > 0 ? [{
        key: 'sem-cartao',
        label: t('noCardInvoice'),
        cents: getCardTotalWithPendingBillsCents(unassignedInvoices, orphanPendingBills),
        dueDay: creditCardDueDay,
        isPaid: unassignedPaid,
        hasItems: unassignedInvoices.length > 0 || orphanPendingBills.length > 0,
        calendarAdded: Boolean(invoiceCalendarEventId),
        calendarLoading: reminderLoading,
        invoices: unassignedInvoices,
        bills: orphanPendingBills,
        onTogglePaid: () => (unassignedPaid
          ? onUnpayCreditCard(unassignedInvoices.map((invoice) => invoice.id), orphanPendingBills.map((bill) => bill.id))
          : onPayCreditCard(unassignedInvoices.map((invoice) => invoice.id), orphanPendingBills.map((bill) => bill.id))),
        onSaveDueDay: (dueDay) => onUpdateCreditCardDueDay(dueDay),
        onCalendarReminder: onInvoiceCalendarReminder ? () => onInvoiceCalendarReminder() : undefined,
      } satisfies InvoiceBar] : []),
    ];
  // Com cartão cadastrado a fatura vira bloco retrátil do banco, mesmo sendo um só: fechado, o
  // resto do mês chega na tela sem rolar 40 linhas. Sem cartão, continua a lista de sempre.
  const groupedBars = paymentCards.length > 0 && invoiceBars.length > 0;
  // Cada barra já traz o total daquele cartão, então a soma repetida é ruído: "todas as faturas"
  // só serve para somar mais de uma. "Minha parte a pagar" já aparece no seletor do topo da aba,
  // então o bloco repetido saiu.

  const handleAdd = () => {
    const trimmed = name.trim();
    if (!trimmed || !amount) return;
    const c = Math.max(1, Math.min(cur, total));
    const installmentTotalValue = Math.max(c, total);
    const parsedAmount = parseAmount(amount);
    const amountCents = Math.round(parsedAmount * 100);
    const purchaseOwner = paymentMethod === 'debito_pix' && owner === 'THIRD_PARTY' ? 'ME' : owner;
    if (purchaseOwner === 'SHARED' && !isValidThirdPartyNames(sharedPeople)) return;
    const allocation = purchaseOwner !== 'SHARED' ? undefined
      : sharedSplitMode === 'custom' && sharedShares
        ? splitAmountByShares(amountCents, sharedPeople, sharedShares.map((share) => share.amountCents))
        : sharedSplitMode === 'equal' ? splitAmountEqually(amountCents, sharedPeople) : undefined;
    if (purchaseOwner === 'SHARED' && (!allocation || (sharedSplitMode === 'custom'
      && !isValidThirdPartyAllocation(amountCents, sharedPeople, allocation.thirdPartyShares)))) return;
    const targetCard = paymentCards.find((card) => card.id === cardId);
    onAddPurchase({ name: trimmed, amount: parsedAmount, category, dueDay: parseInt(purchaseDay) || undefined, installmentCurrent: paymentMethod === 'debito_pix' ? 1 : c, installmentTotal: paymentMethod === 'debito_pix' ? 1 : installmentTotalValue, paymentMethod, owner: purchaseOwner, personalAmountCents: allocation?.personalAmountCents, thirdPartyShares: allocation?.thirdPartyShares, thirdPartySplitMode: purchaseOwner === 'SHARED' ? sharedSplitMode : undefined, thirdPartyName: purchaseOwner === 'THIRD_PARTY' ? thirdPartyName.trim() || undefined : allocation?.thirdPartyShares[0]?.personName, cardId: paymentMethod === 'debito_pix' ? undefined : targetCard?.id, cardLabel: paymentMethod === 'debito_pix' || !targetCard ? undefined : getPaymentCardLabel(targetCard) });
    // O formulário limpa sozinho, então sem esta linha o usuário não tem como saber se entrou.
    const launchedSummary = `${trimmed} · ${formatMoney(parsedAmount)}${affected.length > 1 ? ` · ${t('launchMultiMonth', { count: affected.length })}` : ''}`;
    setLastLaunched(launchedSummary);
    onManualLaunched?.(launchedSummary);
    setName(''); setAmount(''); setCurInstallment('1'); setTotalInstallment('1'); setPaymentMethod('credito'); setOwner('ME'); setSharedPeople(['']); setSharedShares(undefined); setSharedSplitMode('equal'); setThirdPartyName('');
  };

  const masked = '••••';
  // Sem parcelas em nenhum mês, a "Visão geral" ficava só com o título e um vazio embaixo.
  const monthsWithInstallments = allMonths.filter((m) => m.bills.some((b) => b.type === 'parcela' && b.category !== 'financiamento'));
  const knownThirdPartyNames = getKnownThirdPartyNames(allMonths);
  const debitPixCents = debitPixBills.reduce((sum, bill) => sum + amountToCents(bill.amount), 0);
  const moneyTabs: Array<{ key: CardSection; label: string; cents: number; count: number }> = [
    { key: 'fatura', label: t('myInvoiceShare'), cents: charges.personalCents, count: monthlyLaunchmentCount },
    { key: 'debito_pix', label: t('debitPix'), cents: debitPixCents, count: debitPixBills.length },
  ];
  const actionTabs: Array<{ key: CardSection; label: string }> = [
    { key: 'lancar', label: locale === 'en' ? '+ Manual entry' : '+ Compra manual' },
    { key: 'importar', label: locale === 'en' ? 'Import statement or Pix' : 'Importar fatura ou Pix' },
  ];

  // "Só simular": quanto sobra em cada mês em que a compra cai, sem lançar nada. Conta a minha parte.
  const simAmountCents = Math.round(parseAmount(amount || '0') * 100);
  const simPersonalCents = (() => {
    if (simAmountCents <= 0) return 0;
    const purchaseOwner = paymentMethod === 'debito_pix' && owner === 'THIRD_PARTY' ? 'ME' : owner;
    if (purchaseOwner === 'THIRD_PARTY') return 0;
    if (purchaseOwner === 'SHARED') {
      const people = sharedPeople.filter((person) => person.trim());
      if (people.length === 0) return simAmountCents;
      const allocation = sharedSplitMode === 'custom' && sharedShares
        ? splitAmountByShares(simAmountCents, people, sharedShares.map((share) => share.amountCents))
        : splitAmountEqually(simAmountCents, people);
      return allocation?.personalAmountCents ?? simAmountCents;
    }
    return simAmountCents;
  })();
  const simMonths = simulateOnly && simAmountCents > 0
    ? simulatePurchase(allMonths, paymentMethod === 'debito_pix' ? [{ name: selectedMonthName, year: selectedMonthYear }] : affected, simPersonalCents)
    : [];
  const simFreeMonth = paymentMethod === 'credito' && affected.length > 0 ? affected[affected.length - 1] : null;

  // O formulário de compra manual: na aba Cartão e, sozinho, na janela "Compra manual" do botão +.
  const manualForm = (
    <>
      {/* Form */}
      <div style={{ background: '#111', border: '1px solid #1a1a1a', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '14px 18px', color: '#c0c0c0' }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{t('addCardPurchase')}</span>
        </div>
          <div style={{ padding: '0 18px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ height: 1, background: '#1a1a1a', marginBottom: 4 }} />
            <div className="cc-sim-toggle" role="group" aria-label={locale === 'en' ? 'Launch or simulate' : 'Lançar ou só simular'}>
              <button type="button" className={!simulateOnly ? 'is-on' : ''} aria-pressed={!simulateOnly} onClick={() => setSimulateOnly(false)}>{locale === 'en' ? 'Launch' : 'Lançar'}</button>
              <button type="button" className={simulateOnly ? 'is-on' : ''} aria-pressed={simulateOnly} onClick={() => setSimulateOnly(true)}>{locale === 'en' ? 'Just simulate' : 'Só simular'}</button>
            </div>
            <div className="cc-form-name-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div><label style={labelStyle}>{t('purchaseName')}</label><input style={fieldStyle} placeholder={t('purchaseNamePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleAdd()} /></div>
              <div><label style={labelStyle}>{t('category')}</label><CategorySelect value={category} ariaLabel={t('category')} onChange={setCategory} style={fieldStyle} /></div>
            </div>
            <div className="cc-form-payment-row" style={{ display: 'grid', gridTemplateColumns: paymentMethod === 'credito' ? '1fr 1fr 104px' : '1fr 104px', gap: 12 }}>
              <div><label style={labelStyle}>{t('paymentMethod')}</label><select style={fieldStyle} value={paymentMethod} onChange={(e) => {
                const method = e.target.value as 'credito' | 'debito_pix';
                setPaymentMethod(method);
                if (method === 'debito_pix' && owner === 'THIRD_PARTY') setOwner('ME');
              }}><option value="credito">{locale === 'en' ? 'Credit' : 'Crédito'}</option><option value="debito_pix">{t('debitPix')}</option></select></div>
              {/* A compra declara em qual cartão cai; o cartão novo nasce aqui e fica nesta conta. */}
              {paymentMethod === 'credito' && (
                <div><label style={labelStyle}>{t('card')}</label><CardSelect userId={userId} cards={paymentCards} value={cardId} onChange={setCardId} ariaLabel={t('selectCardAria')} style={fieldStyle} /></div>
              )}
              <div><label style={labelStyle}>{t('purchaseDay')}</label><input style={fieldStyle} inputMode="numeric" pattern="[0-9]*" aria-label={t('transactionDayAria')} placeholder="--" maxLength={2} value={purchaseDay} onChange={(e) => setPurchaseDay(e.target.value.replace(/[^0-9]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && handleAdd()} /></div>
            </div>
            <div><label style={labelStyle}>{t('responsibility')}</label><select style={fieldStyle} value={owner} onChange={(e) => setOwner(e.target.value as ExpenseOwner)}>
              <option value="ME">{t('me')}</option>
              {paymentMethod === 'credito' && <option value="THIRD_PARTY">{t('thirdParty')}</option>}
              <option value="SHARED">{t('shared')}</option>
            </select></div>
            {paymentMethod === 'credito' && owner === 'THIRD_PARTY' && <div><label style={labelStyle}>{t('thirdPartyOptional')}</label><input style={fieldStyle} placeholder={t('personNamePlaceholder')} value={thirdPartyName} onChange={(e) => setThirdPartyName(e.target.value)} /></div>}
            {owner === 'SHARED' && (
              <SharedSplitEditor
                totalCents={Math.round(parseAmount(amount) * 100)}
                names={sharedPeople}
                shares={sharedShares}
                splitMode={sharedSplitMode}
                knownNames={knownThirdPartyNames}
                onChange={(names, shares, mode) => {
                  setSharedPeople(names);
                  setSharedShares(shares);
                  if (mode) setSharedSplitMode(mode);
                }}
              />
            )}
            <div className="cc-form-amount-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, alignItems: 'end', opacity: paymentMethod === 'debito_pix' ? 0.45 : 1 }}>
              <div><label style={labelStyle}>{t('installmentAmount')}</label><input style={fieldStyle} inputMode="decimal" pattern="[0-9.,]*" placeholder="211,00" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && handleAdd()} /></div>
              <div><label style={labelStyle}>{t('currentInstallment')}</label><input disabled={paymentMethod === 'debito_pix'} style={fieldStyle} inputMode="numeric" pattern="[0-9]*" value={paymentMethod === 'debito_pix' ? '1' : curInstallment} onChange={(e) => setCurInstallment(e.target.value.replace(/[^0-9]/g, ''))} /></div>
              <div><label style={labelStyle}>{t('totalInstallments')}</label><input disabled={paymentMethod === 'debito_pix'} style={fieldStyle} inputMode="numeric" pattern="[0-9]*" value={paymentMethod === 'debito_pix' ? '1' : totalInstallment} onChange={(e) => setTotalInstallment(e.target.value.replace(/[^0-9]/g, ''))} /></div>
            </div>
            {affected.length > 0 && (
              <div className="cc-charged-panel" style={{ background: '#0a1a0a', border: '1px solid #152515', borderRadius: 8, padding: '10px 14px' }}>
                <div className="cc-charged-label" style={{ fontSize: 10, color: '#4ade80', fontWeight: 600, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{t('chargedIn')} {affected.length} {affected.length === 1 ? t('monthUnit') : t('monthsUnit')}</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {affected.map((mi, i) => (
                    <span key={`${mi.name}-${mi.year}-${i}`} className={i === 0 ? 'cc-month-chip is-first' : 'cc-month-chip'} style={{ background: i === 0 ? '#16a34a15' : '#131313', border: `1px solid ${i === 0 ? '#16a34a33' : '#1e1e1e'}`, borderRadius: 5, padding: '3px 10px', fontSize: 11, color: i === 0 ? '#4ade80' : '#8f8f8f', fontWeight: i === 0 ? 600 : 400 }}>
                      {formatMonthShort(mi.name, mi.year)}
                    </span>
                  ))}
                </div>
                <div style={{ fontSize: 11, color: '#8b8b8b', marginTop: 8 }}>{t('totalCommitted')}: <strong style={{ color: '#777' }}>{formatMoney(parseAmount(amount) * affected.length)}</strong></div>
              </div>
            )}

            {manualDuplicate && (
              <div className="cc-dup-warning" style={{ background: '#241a0b', border: '1px solid #5a3b12', borderRadius: 6, padding: '8px 10px', color: '#f59e0b', fontSize: 11 }}>
                <div style={{ fontWeight: 600, marginBottom: 3 }}>{t('manualDuplicateWarning')}</div>
                <div style={{ color: '#d9a441', lineHeight: 1.45 }}>{describeDuplicateMatch(manualDuplicate, formatMoney, t)}</div>
                <div style={{ color: '#d9a441', lineHeight: 1.45, marginTop: 3 }}>{t('manualDuplicateFreeHint')}</div>
              </div>
            )}

            {simulateOnly && (
              <div className="cc-sim-result" role="status">
                <h4>{locale === 'en' ? 'Simulation · nothing was launched' : 'Só simulação · nada foi lançado'}</h4>
                {simMonths.length === 0 ? (
                  <div style={{ fontSize: 12, color: '#8b8b8b' }}>{locale === 'en' ? 'Enter the amount to see the effect on each month.' : 'Informe o valor para ver o efeito na sobra de cada mês.'}</div>
                ) : (
                  <>
                    <div style={{ fontSize: 12, color: '#8b8b8b' }}>{locale === 'en' ? 'Predicted remainder: now → with this purchase' : 'Sobra prevista: hoje → com esta compra'}</div>
                    {simMonths.slice(0, 4).map((m) => (
                      <div key={`${m.name}-${m.year}`} className="cc-sim-row">
                        <span>{formatMonthShort(m.name, m.year)}{m.projected ? ' *' : ''}</span>
                        <span>{hideValues ? '••••' : formatMoney(centsToAmount(m.beforeCents))} → <b style={{ color: m.afterCents < 0 ? '#f87171' : '#fbbf24' }}>{hideValues ? '••••' : formatMoney(centsToAmount(m.afterCents))}</b></span>
                      </div>
                    ))}
                    {simMonths.length > 4 && <div style={{ fontSize: 11, color: '#8b8b8b' }}>+ {simMonths.length - 4} {locale === 'en' ? 'more months with the same installment' : 'meses com a mesma parcela'}</div>}
                    {simMonths.some((m) => m.afterCents < 0) && <div style={{ fontSize: 12, color: '#f87171' }}>{locale === 'en' ? 'Some month would end in the red.' : 'Algum mês fecharia no vermelho.'}</div>}
                    {simFreeMonth && simMonths.length > 1 && <div style={{ fontSize: 12, color: '#8b8b8b' }}>{locale === 'en' ? 'Last installment in' : 'Última parcela em'} {formatMonthShort(simFreeMonth.name, simFreeMonth.year)}.</div>}
                    {simMonths.some((m) => m.projected) && <div style={{ fontSize: 11, color: '#8b8b8b' }}>* {locale === 'en' ? 'month not created yet: projected from fixed bills and installments.' : 'mês ainda não criado: projeção pelas contas fixas e parcelas.'}</div>}
                  </>
                )}
              </div>
            )}

            <button type="button" onClick={handleAdd} disabled={!name.trim() || !amount} className="cc-submit" style={{ background: name.trim() && amount ? '#3b82f6' : '#151520', border: 'none', borderRadius: 6, color: name.trim() && amount ? '#fff' : '#3a4a5a', cursor: name.trim() && amount ? 'pointer' : 'not-allowed', padding: '10px 20px', fontSize: 13, fontWeight: 600, alignSelf: 'flex-start', transition: 'all 0.15s' }}>
              {simulateOnly ? (locale === 'en' ? 'Launch it for real' : 'Lançar de verdade') : affected.length > 1 ? t('launchMultiMonth', { count: affected.length }) : t('launchSingleMonth')}
            </button>

            {lastLaunched && (
              <div ref={lastLaunchedRef} className="cc-launched-ok" style={{ background: '#0a1a0a', border: '1px solid #153a1c', borderRadius: 6, padding: '8px 10px', color: '#4ade80', fontSize: 11, lineHeight: 1.45 }}>
                {t('launchConfirmed', { detail: lastLaunched })}
              </div>
            )}
          </div>
      </div>
    </>
  );

  if (formOnly) return <div className="theme-card-view cc-form-only" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>{manualForm}</div>;

  return (
    <div className="theme-card-view cc-layout" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* No computador: lista à esquerda, resumo (valores, ações, fatura, dívida) fixo à direita.
          No celular os três blocos somem (display: contents) e a ordem continua a mesma. */}
      <header className="transactions-heading cc-page-heading">
        <div>
          <span className="transactions-eyebrow">{selectedMonthName} {selectedMonthYear}</span>
          <h1>{t('card')}</h1>
        </div>
      </header>
      <div className="cc-side cc-side-top">

      {/* Um cartão só com o que importa da fatura: total, quanto é meu x de terceiros, vencimento e pagar. */}
      <CardInvoiceHero
        monthName={selectedMonthName}
        totalCents={charges.totalCents}
        personalCents={charges.personalCents}
        thirdPartyCents={Math.max(0, charges.totalCents - charges.personalCents)}
        debtCents={Math.round(totalDebt * 100)}
        singleBar={groupedBars ? undefined : invoiceBars[0]}
        cardCount={groupedBars ? invoiceBars.length : 0}
        hideValues={Boolean(hideValues)}
      />

      {/* Cartão x Débito/Pix como as pílulas do Extrato; lançar e importar ficam como ações discretas. */}
      <div className="cc-segment" role="tablist" aria-label={locale === 'en' ? 'Payment method' : 'Forma de pagamento'}>
        {moneyTabs.map((tabItem) => {
          const active = section === tabItem.key;
          return (
            <button key={tabItem.key} type="button" role="tab" aria-selected={active} onClick={() => selectSection(tabItem.key)} className={active ? 'is-selected' : undefined}>
              <span>{tabItem.key === 'fatura' ? (locale === 'en' ? 'Card' : 'Cartão') : t('debitPix')}</span>
              <small className="privacy-mask">{hideValues ? masked : formatMoney(centsToAmount(tabItem.cents))}</small>
            </button>
          );
        })}
      </div>
      <div className="cc-actions">
        {actionTabs.map((tabItem) => {
          const active = section === tabItem.key;
          return (
            <button key={tabItem.key} type="button" aria-pressed={active} onClick={() => selectSection(active ? 'fatura' : tabItem.key)} className={active ? 'is-selected' : undefined}>
              {active ? `× ${tabItem.key === 'lancar' ? (locale === 'en' ? 'Close entry' : 'Fechar lançamento') : (locale === 'en' ? 'Close import' : 'Fechar importação')}` : tabItem.label}
            </button>
          );
        })}
      </div>

      </div>

      <div className="cc-main" id="card-manual-form">
      {section === 'lancar' && manualForm}

      {section === 'importar' && (
        <StatementImportPanel userId={userId} month={selectedMonthName} year={selectedMonthYear} paymentCards={paymentCards} knownThirdPartyNames={knownThirdPartyNames} existingTransactions={creditCardInvoices.flatMap((invoice) => invoice.transactions)} learningMonths={allMonths} onImport={onImportInvoice} onImportExpenses={(expenses) => onAddPurchasesBatch(expenses.map((expense) => {
          const amountCents = Math.round(expense.amount * 100);
          const allocation = expense.owner !== 'SHARED' ? undefined
            : expense.thirdPartySplitMode === 'custom' && expense.thirdPartyShares
              ? splitAmountByShares(amountCents, expense.thirdPartyNames ?? [], expense.thirdPartyShares.map((share) => share.amountCents))
              : splitAmountEqually(amountCents, expense.thirdPartyNames ?? []);
          return {
            name: expense.name,
            amount: expense.amount,
            dueDay: expense.day,
            category: expense.category,
            installmentCurrent: 1,
            installmentTotal: 1,
            paymentMethod: 'debito_pix',
            owner: expense.owner ?? 'ME',
            personalAmountCents: allocation?.personalAmountCents,
            thirdPartyShares: allocation?.thirdPartyShares,
            thirdPartySplitMode: expense.owner === 'SHARED' ? expense.thirdPartySplitMode ?? 'equal' : undefined,
            thirdPartyName: allocation?.thirdPartyShares[0]?.personName,
          };
        }))} onLaunched={() => selectSection('fatura')} />
      )}

      {section === 'fatura' && (
        <>
      {/* O extrato chega sem categoria; um toque classifica tudo o que o nome do estabelecimento permite saber. */}
      {creditCardInvoices.length > 0 && (
        <MerchantCategoryNotice
          transactions={invoiceTransactions}
          history={previousInvoiceTransactions}
          userId={userId}
          onApply={onClassifyTransactions}
          hideValues={hideValues}
        />
      )}
      <RecurringChargesNotice months={allMonths} selectedMonthId={selectedMonthId} userId={userId} hideValues={hideValues} onReclassify={onReclassifyRecurring} onRepeat={onRepeatCharge} />
      <InvoiceTransactions invoices={creditCardInvoices} selectedMonthName={selectedMonthName} selectedMonthYear={selectedMonthYear} monthBills={monthBills} allMonths={allMonths} knownThirdPartyNames={knownThirdPartyNames} bars={groupedBars ? invoiceBars : undefined} paymentCards={paymentCards} userId={userId} onUpdate={onUpdateInvoice} onTogglePaid={onTogglePaid} onSaveBill={onSaveBill} onDeleteBill={onDeleteBill} onAddReimbursement={onAddReimbursement} onRemoveReimbursement={onRemoveReimbursement} hideValues={hideValues} />

      {/* Contas fixas vinculadas ao cartão que já estão pagas na fatura do banco. */}
      {unlistedLinkedBills.length > 0 && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: 11, fontWeight: 600, color: '#8f8f8f', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('linkedFixedTitle')}</h3>
            <span className="theme-card-count" style={{ fontSize: 10, color: '#60a5fa', background: '#111520', border: '1px solid #1e2a3e', borderRadius: 4, padding: '1px 7px', fontWeight: 600 }}>{unlistedLinkedBills.length}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {unlistedLinkedBills.map((bill) => (<BillRow key={bill.id} bill={bill} onTogglePaid={() => onTogglePaid(bill.id)} onSave={onSaveBill} onDelete={() => onDeleteBill(bill.id)} hideValues={hideValues} paymentCards={paymentCards} userId={userId} knownThirdPartyNames={knownThirdPartyNames} showPaidToggle={false} showSplitToggle />))}
          </div>
          <div className="theme-muted-text" style={{ fontSize: 11, marginTop: 8, paddingLeft: 4 }}>{t('linkedFixedNote')}</div>
        </div>
      )}
        </>
      )}

      {section === 'debito_pix' && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: 11, fontWeight: 600, color: '#8f8f8f', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('debitPixPurchases')}</h3>
            <span className="cc-debit-chip" style={{ fontSize: 10, color: '#f59e0b', background: '#1a150a', border: '1px solid #2a2010', borderRadius: 4, padding: '1px 7px', fontWeight: 600 }}>{debitPixBills.length}</span>
          </div>
          {debitPixBills.length === 0 && (
            <div style={{ background: '#131313', border: '1px solid #1e1e1e', borderRadius: 10, padding: '14px', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
              <span style={{ fontSize: 12, color: '#8b8b8b' }}>{t('noExpenses')}</span>
              <button type="button" onClick={() => { setPaymentMethod('debito_pix'); selectSection('lancar'); }} style={{ background: '#3b82f6', border: 'none', borderRadius: 6, color: '#fff', cursor: 'pointer', padding: '8px 16px', fontSize: 12, fontWeight: 600 }}>+ {t('addEntry')}</button>
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {debitPixBills.map((bill) => (<BillRow key={bill.id} bill={bill} onTogglePaid={() => onTogglePaid(bill.id)} onSave={onSaveBill} onDelete={() => onDeleteBill(bill.id)} hideValues={hideValues} knownThirdPartyNames={knownThirdPartyNames} showPaidToggle={false} showSplitToggle />))}
          </div>
        </div>
      )}

      </div>

      {section === 'fatura' && monthsWithInstallments.length > 0 && (
        <div className="cc-side cc-side-bottom">
      {/* Visão geral */}
      <div>
        <h3 style={{ margin: '0 0 10px', fontSize: 11, fontWeight: 600, color: '#8f8f8f', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('monthlyOverview')}</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {monthsWithInstallments
            .map((m) => {
              const totalAmt = m.bills.filter((b) => b.type === 'parcela' && b.category !== 'financiamento').reduce((s, b) => s + b.amount, 0);
              const paid = m.bills.filter((b) => b.type === 'parcela' && b.category !== 'financiamento' && b.isPaid).reduce((s, b) => s + b.amount, 0);
              const pct = totalAmt > 0 ? (paid / totalAmt) * 100 : 0;
              const isSelected = m.name.toLowerCase() === selectedMonthName.toLowerCase() && m.year === selectedMonthYear;
              return (
                <div key={m.id} className={isSelected ? 'theme-month-overview theme-month-overview-active' : 'theme-month-overview'} style={{ display: 'flex', alignItems: 'center', gap: 12, background: isSelected ? '#111520' : '#111', border: `1px solid ${isSelected ? '#1e2a3e' : '#1a1a1a'}`, borderRadius: 8, padding: '10px 14px' }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: isSelected ? '#60a5fa' : '#777', minWidth: 55 }}>{formatMonthShort(m.name, m.year)}</div>
                  <div className="theme-progress-track" style={{ flex: 1, background: '#1a1a1a', borderRadius: 3, height: 4, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: '#10b981', borderRadius: 3, transition: 'width 0.3s' }} />
                  </div>
                  <div className="privacy-mask" style={{ fontSize: 12, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : '#c0c0c0', minWidth: 85, textAlign: 'right', transition: 'color 0.2s' }}>{hideValues ? '••••' : formatMoney(totalAmt)}</div>
                </div>
              );
            })}
        </div>
      </div>
        </div>
      )}
    </div>
  );
};

function normalizeCardQuery(value: string): string {
  return value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}
