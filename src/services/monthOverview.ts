import { getMonthIndex, type BudgetMonth, type CategoryId } from '../types';
import { getBillPersonalAmountCents, getPersonalImpactCents, isOnCreditCardBill, splitInvoicesByBills } from './cardTransactions';
import { getPreviousCalendarMonth, getSpendingEntries } from './spendingInsights';
import { getSpendingPeriodView, type SpendingScope } from './spendingPeriod';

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
  return getAllInstallmentPlans(month).filter((plan) => plan.category !== 'financiamento');
}

/**
 * Financiamentos (casa, carro): dívida longa com parcela fixa. Ficam fora de "Parcelamentos",
 * que é para compras parceladas, e entram como custo fixo do mês.
 */
export function getFinancingPlans(month: BudgetMonth): InstallmentPlan[] {
  return getAllInstallmentPlans(month).filter((plan) => plan.category === 'financiamento');
}

function getAllInstallmentPlans(month: BudgetMonth): InstallmentPlan[] {
  const { invoices, pendingBills: pendingCardBills } = splitInvoicesByBills(month.creditCardInvoices ?? [], month.bills);
  const bills = [...month.bills.filter((bill) => !isOnCreditCardBill(bill)), ...pendingCardBills];
  const plans: InstallmentPlan[] = [];
  bills.forEach((bill) => {
    const total = bill.installmentTotal ?? 1;
    if (total <= 1) return;
    const current = Math.max(1, Math.min(bill.installmentCurrent ?? 1, total));
    const cents = getBillPersonalAmountCents(bill);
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

export interface SubscriptionChange {
  cents: number;
  count: number;
  previousCents?: number;
  /** Variação contra o mês anterior; ausente sem assinaturas no mês anterior. */
  changePercent?: number;
  previousName?: string;
}

/** Assinaturas do mês contra as do mês anterior (minha parte), para ver se a conta subiu. */
export function getSubscriptionChange(month: BudgetMonth, months: BudgetMonth[]): SubscriptionChange {
  const current = getSubscriptionSummary(month);
  const previous = getPreviousCalendarMonth(month, months);
  if (!previous) return { ...current };
  const before = getSubscriptionSummary(previous);
  if (before.cents <= 0) return { ...current, previousName: previous.name };
  return {
    ...current,
    previousCents: before.cents,
    changePercent: ((current.cents - before.cents) / before.cents) * 100,
    previousName: previous.name,
  };
}

export interface CardCategoryRow {
  category?: CategoryId;
  cents: number;
  share: number;
}

/** Gastos no cartão (minha parte) por categoria no mês, do maior para o menor. */
export function getCardCategorySummary(month: BudgetMonth): { totalCents: number; rows: CardCategoryRow[] } {
  const byCategory = new Map<string, { category?: CategoryId; cents: number }>();
  getSpendingEntries(month, 'card').forEach((entry) => {
    if (entry.cents <= 0) return;
    const key = entry.category ?? '';
    const row = byCategory.get(key) ?? { category: entry.category, cents: 0 };
    row.cents += entry.cents;
    byCategory.set(key, row);
  });
  const totalCents = [...byCategory.values()].reduce((sum, row) => sum + row.cents, 0);
  const rows = [...byCategory.values()]
    .sort((a, b) => b.cents - a.cents)
    .map((row) => ({ ...row, share: totalCents > 0 ? row.cents / totalCents : 0 }));
  return { totalCents, rows };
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

/**
 * Gasto do mês contra o mês anterior. Usa exatamente a mesma conta da tela "Gastos do mês"
 * (getSpendingPeriodView, aba Mês): com o mês em andamento, o anterior entra só até o mesmo dia,
 * e contas sem data contam no dia do vencimento. Assim o card e a tela mostram o mesmo número.
 */
export function getSpendingComparison(month: BudgetMonth, months: BudgetMonth[], today = new Date(), scope: SpendingScope = 'all'): SpendingComparison {
  const view = getSpendingPeriodView(months.some((item) => item.id === month.id) ? months : [...months, month], month, 'month', 'pt-BR', today, scope);
  const previous = getPreviousCalendarMonth(month, months);
  return {
    cents: view.totalCents,
    previousCents: view.previousCents,
    changePercent: view.changePercent,
    partial: view.partial,
    previousName: previous?.name,
    cumulative: view.points,
    previousCumulative: view.previousPoints,
  };
}

export interface SubscriptionItem {
  name: string;
  cents: number;
  source: 'card' | 'account';
  /** Veio de uma conta fixa/mensal cadastrada (não de uma compra importada). */
  isFixedBill: boolean;
  /** Quanto custou no mês anterior (mesmo nome); ausente se é nova. */
  previousCents?: number;
}

export interface SubscriptionDetails {
  month: string;
  totalCents: number;
  previousName?: string;
  previousTotalCents?: number;
  items: SubscriptionItem[];
  /** Estavam no mês anterior e ainda não apareceram neste. */
  missing: Array<{ name: string; cents: number }>;
}

function subscriptionKey(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]+/g, ' ').trim();
}

function subscriptionItems(month: BudgetMonth): SubscriptionItem[] {
  const byName = new Map<string, SubscriptionItem>();
  getSpendingEntries(month).forEach((entry) => {
    if (entry.category !== 'assinatura' || entry.cents <= 0) return;
    const key = subscriptionKey(entry.merchant);
    const current = byName.get(key);
    if (current) { current.cents += entry.cents; return; }
    byName.set(key, { name: entry.merchant, cents: entry.cents, source: entry.source === 'card' ? 'card' : 'account', isFixedBill: entry.id.startsWith('bill:') });
  });
  return [...byName.values()].sort((a, b) => b.cents - a.cents);
}

/** O que compõe o card "Assinaturas" do Início: cada assinatura do mês, de onde sai e como estava no mês anterior. */
export function getSubscriptionDetails(month: BudgetMonth, months: BudgetMonth[]): SubscriptionDetails {
  const items = subscriptionItems(month);
  const previous = getPreviousCalendarMonth(month, months);
  const before = previous ? subscriptionItems(previous) : [];
  const beforeByKey = new Map(before.map((item) => [subscriptionKey(item.name), item]));
  const currentKeys = new Set(items.map((item) => subscriptionKey(item.name)));
  return {
    month: month.name,
    totalCents: items.reduce((sum, item) => sum + item.cents, 0),
    previousName: previous?.name,
    previousTotalCents: previous ? before.reduce((sum, item) => sum + item.cents, 0) : undefined,
    items: items.map((item) => ({ ...item, previousCents: beforeByKey.get(subscriptionKey(item.name))?.cents })),
    missing: before.filter((item) => !currentKeys.has(subscriptionKey(item.name))).map((item) => ({ name: item.name, cents: item.cents })),
  };
}
