import { getMonthIndex, type BudgetMonth, type CategoryId } from '../types';
import { amountToCents, getCardCharges, getPersonalImpactCents, isOnCreditCardBill } from './cardTransactions';
import { getDailySpending, getPreviousCalendarMonth, getSpendingEntries, isMonthInProgress } from './spendingInsights';

export interface InstallmentPlan {
  id: string;
  name: string;
  category?: CategoryId;
  /** Minha parte de cada parcela, em centavos. */
  monthlyCents: number;
  /** Parcela que cai no mês escolhido (1 = primeira). */
  current: number;
  total: number;
  source: 'card' | 'account';
}

/**
 * Compras parceladas que têm parcela no mês: contas do tipo parcela (fora do cartão ou ainda não
 * importadas na fatura) e lançamentos parcelados das faturas. Usa as mesmas regras do resto do app
 * para não contar duas vezes a conta que já veio na fatura importada.
 */
export function getInstallmentPlans(month: BudgetMonth): InstallmentPlan[] {
  const invoices = month.creditCardInvoices ?? [];
  const pendingCardBills = getCardCharges(invoices, month.bills).pendingBills;
  const bills = [...month.bills.filter((bill) => !isOnCreditCardBill(bill)), ...pendingCardBills];
  const plans: InstallmentPlan[] = [];
  bills.forEach((bill) => {
    const total = bill.installmentTotal ?? 1;
    if (total <= 1) return;
    const current = Math.max(1, Math.min(bill.installmentCurrent ?? 1, total));
    const cents = amountToCents(bill.amount);
    if (cents <= 0) return;
    plans.push({ id: `bill:${bill.id}`, name: bill.name, category: bill.category, monthlyCents: cents, current, total, source: isOnCreditCardBill(bill) ? 'card' : 'account' });
  });
  invoices.forEach((invoice) => invoice.transactions.forEach((transaction) => {
    const total = transaction.installmentTotal ?? 1;
    if (total <= 1 || transaction.type === 'REFUND' || transaction.type === 'PAYMENT') return;
    const cents = getPersonalImpactCents(transaction);
    if (cents <= 0) return;
    const current = Math.max(1, Math.min(transaction.installmentCurrent ?? 1, total));
    plans.push({ id: `invoice:${invoice.id}:${transaction.id}`, name: transaction.merchant, category: transaction.category, monthlyCents: cents, current, total, source: 'card' });
  }));
  return plans.sort((a, b) => (b.total - b.current) - (a.total - a.current) || b.monthlyCents - a.monthlyCents);
}

/** Quanto as parcelas já assumidas comprometem cada mês, a partir do escolhido (posição 0). */
export function getInstallmentProjection(plans: InstallmentPlan[], months = 6): number[] {
  return Array.from({ length: months }, (_, offset) => plans
    .filter((plan) => plan.current + offset <= plan.total)
    .reduce((sum, plan) => sum + plan.monthlyCents, 0));
}

/** Rótulo curto do mês `offset` meses depois do escolhido, ex.: "jan/27". */
export function getMonthOffsetLabel(month: Pick<BudgetMonth, 'name' | 'year'>, offset: number, locale: 'pt-BR' | 'en' = 'pt-BR'): string {
  const index = getMonthIndex(month.name);
  if (index < 0) return '';
  const date = new Date(month.year, index + offset, 1);
  const name = new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'pt-BR', { month: 'short' }).format(date).replace('.', '').toLocaleLowerCase(locale);
  return date.getFullYear() === month.year ? name : `${name}/${String(date.getFullYear()).slice(-2)}`;
}

/** Assinaturas lançadas no mês (categoria Assinatura), em centavos e quantidade. */
export function getSubscriptionSummary(month: BudgetMonth) {
  const rows = getSpendingEntries(month).filter((entry) => entry.category === 'assinatura' && entry.cents > 0);
  return { count: rows.length, cents: rows.reduce((sum, entry) => sum + entry.cents, 0) };
}

export interface SpendingComparison {
  cents: number;
  previousCents?: number;
  /** Variação em porcentagem; ausente sem mês anterior com gastos. */
  changePercent?: number;
  /** Mês em andamento: o anterior é comparado só até o mesmo dia. */
  partial: boolean;
  previousName?: string;
  /** Gasto acumulado dia a dia, para a linha pequena do card. */
  cumulative: number[];
  previousCumulative: number[];
}

function cumulative(month: BudgetMonth, untilDay?: number): number[] {
  const { days } = getDailySpending(month);
  let sum = 0;
  return days.filter((day) => untilDay === undefined || day.day <= untilDay).map((day) => (sum += Math.max(0, day.cents)));
}

/**
 * Gasto do mês contra o mês anterior. Com o mês em andamento, comparar o mês todo de antes com
 * metade deste seria enganoso, então o anterior entra só até o mesmo dia (pelas compras com data).
 */
export function getSpendingComparison(month: BudgetMonth, months: BudgetMonth[], today = new Date()): SpendingComparison {
  const cents = getSpendingEntries(month).reduce((sum, entry) => sum + entry.cents, 0);
  const previous = getPreviousCalendarMonth(month, months);
  const partial = isMonthInProgress(month, today);
  const current = cumulative(month, partial ? today.getDate() : undefined);
  if (!previous) return { cents, partial, cumulative: current, previousCumulative: [] };
  const previousCumulative = cumulative(previous);
  let previousCents = getSpendingEntries(previous).reduce((sum, entry) => sum + entry.cents, 0);
  let compareCents = cents;
  if (partial) {
    const day = today.getDate();
    previousCents = previousCumulative[Math.min(day, previousCumulative.length) - 1] ?? 0;
    compareCents = current[current.length - 1] ?? 0;
  }
  const changePercent = previousCents > 0 ? ((compareCents - previousCents) / previousCents) * 100 : undefined;
  return { cents, previousCents, changePercent, partial, previousName: previous.name, cumulative: current, previousCumulative };
}
