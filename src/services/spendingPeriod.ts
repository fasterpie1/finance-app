import { getMonthIndex, type BudgetMonth, type CategoryId } from '../types';
import { normalizeChargeName } from './recurringCharges';
import { getSpendingEntries, type SpendingEntry } from './spendingInsights';

export type SpendingPeriod = 'week' | 'month' | 'semester' | 'year';

export interface SpendingPeriodView {
  period: SpendingPeriod;
  totalCents: number;
  /** Total do período anterior comparável; ausente sem dados para comparar. */
  previousCents?: number;
  changePercent?: number;
  /** Com o mês em andamento, o período anterior é cortado no mesmo ponto. */
  partial: boolean;
  /** Acumulado ponto a ponto (dias ou meses) do período e do anterior, na mesma escala de tempo. */
  points: number[];
  previousPoints: number[];
  /** Quantos pontos o período terá quando terminar (o eixo vai até aqui). */
  slots: number;
  startLabel: string;
  endLabel: string;
  previousLabel: string;
  merchants: Array<{ name: string; cents: number; count: number; category?: CategoryId }>;
  categories: Array<{ category?: CategoryId; cents: number; share: number }>;
  /** Lançamentos sem data ficam fora da visão semanal. */
  undatedCount: number;
  /** Escopo usado: só o dia a dia (sem contas fixas) ou tudo. */
  scope: SpendingScope;
  /** Contas fixas do mesmo período (aluguel, condomínio, financiamento...), fora do total no escopo "dia a dia". */
  fixedCents: number;
}

/**
 * "daily": o que dá para controlar no dia a dia (compras, mercado, delivery). Contas mensais/fixas
 * e financiamento são quase iguais todo mês e distorcem a comparação, então ficam à parte.
 * "all": tudo o que saiu, como antes.
 */
export type SpendingScope = 'daily' | 'all';

export const SPENDING_SCOPE_KEY = 'financa_spending_scope_v1';

export function loadSpendingScope(): SpendingScope {
  try { return localStorage.getItem(SPENDING_SCOPE_KEY) === 'all' ? 'all' : 'daily'; } catch { return 'daily'; }
}

export function saveSpendingScope(scope: SpendingScope): void {
  try { localStorage.setItem(SPENDING_SCOPE_KEY, scope); } catch { /* armazenamento indisponível */ }
}

const DAY = 86_400_000;

function order(month: Pick<BudgetMonth, 'name' | 'year'>): number {
  return month.year * 12 + getMonthIndex(month.name);
}

function daysIn(month: Pick<BudgetMonth, 'name' | 'year'>): number {
  return new Date(month.year, getMonthIndex(month.name) + 1, 0).getDate();
}


function sum(entries: SpendingEntry[]): number {
  return entries.reduce((total, entry) => total + entry.cents, 0);
}

function cumulativeByDay(entries: SpendingEntry[], length: number, dayOf: (entry: SpendingEntry) => number | undefined): number[] {
  const perDay = new Array<number>(length).fill(0);
  let undated = 0;
  entries.forEach((entry) => {
    const day = dayOf(entry);
    if (day === undefined || day < 0 || day >= length) undated += entry.cents;
    else perDay[day] += entry.cents;
  });
  // O que não tem data entra no começo: o total final continua igual ao das outras telas.
  let running = undated;
  return perDay.map((cents) => (running += cents));
}

function change(current: number, previous?: number): number | undefined {
  return previous !== undefined && previous > 0 ? ((current - previous) / previous) * 100 : undefined;
}

/** Contas mensais/fixas (aluguel, internet) não são "onde você gastou": entram nas categorias, não na lista de lugares. */
function fixedBillIds(months: BudgetMonth[]): Set<string> {
  return new Set(months.flatMap((month) => month.bills.filter(isFixedBill).map((bill) => `bill:${bill.id}`)));
}

/** Conta fixa do mês: mensal, fixa ou financiamento (dívida longa de parcela fixa). */
export function isFixedBill(bill: BudgetMonth['bills'][number]): boolean {
  return bill.type === 'mensal' || bill.type === 'fixa' || bill.category === 'financiamento';
}

/** Data (AAAA-MM-DD) de uma conta sem data: o vencimento dela, no mês em que está. */
function billDueDates(months: BudgetMonth[]): Map<string, string> {
  return new Map(months.flatMap((month) => {
    const index = getMonthIndex(month.name);
    const last = new Date(month.year, index + 1, 0).getDate();
    return month.bills.map((bill) => [`bill:${bill.id}`, `${month.year}-${String(index + 1).padStart(2, '0')}-${String(Math.min(Math.max(bill.dueDay || 1, 1), last)).padStart(2, '0')}`] as const);
  }));
}

/** Dia (base 0) de uma conta sem data: o vencimento dela. */
function billDueDays(months: BudgetMonth[]): Map<string, number> {
  return new Map(months.flatMap((month) => month.bills.map((bill) => [`bill:${bill.id}`, Math.max(0, (bill.dueDay || 1) - 1)] as const)));
}

/**
 * Chave do lugar na lista "Onde você mais gastou". O banco corta nomes ("MERCADOLIVR" e
 * "MERCADOLIVRE") e anexa números de pedido ("JAE*-*PEDIDO*63685414"): sem isso o mesmo lugar
 * aparece duas vezes. Remove pedido/números e junta nomes em que um é começo do outro.
 */
export function merchantKey(name: string): string {
  const tokens = (normalizeChargeName(name) || name.toLowerCase()).split(' ');
  const cut = tokens.findIndex((token) => token === 'pedido' || /^\d{4,}$/.test(token));
  const kept = (cut > 0 ? tokens.slice(0, cut) : tokens).filter((token) => !/^\d+$/.test(token));
  return (kept.length ? kept : tokens).join(' ');
}

function sameMerchant(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.replace(/\s/g, '').length < 3) return false;
  return long.startsWith(short) && (short.length >= 8 || long[short.length] === ' ');
}

function summarize(entries: SpendingEntry[], fixed: Set<string> = new Set()) {
  const merchants: { key: string; name: string; cents: number; count: number; category?: CategoryId }[] = [];
  const categories = new Map<string, { category?: CategoryId; cents: number }>();
  entries.forEach((entry) => {
    if (entry.cents <= 0) return;
    if (!fixed.has(entry.id)) {
      const key = merchantKey(entry.merchant);
      let merchant = merchants.find((row) => sameMerchant(row.key, key));
      if (!merchant) {
        merchant = { key, name: entry.merchant, cents: 0, count: 0, category: entry.category };
        merchants.push(merchant);
      } else if (key.length > merchant.key.length) {
        // Guarda o nome mais completo ("MERCADOLIVRE" em vez do cortado).
        merchant.key = key;
        merchant.name = entry.merchant;
      }
      merchant.cents += entry.cents;
      merchant.count += 1;
    }
    const categoryKey = entry.category ?? '';
    const category = categories.get(categoryKey) ?? { category: entry.category, cents: 0 };
    category.cents += entry.cents;
    categories.set(categoryKey, category);
  });
  const positive = [...categories.values()].reduce((total, row) => total + row.cents, 0) || 1;
  return {
    merchants: merchants.sort((a, b) => b.cents - a.cents).slice(0, 8).map(({ name, cents, count, category }) => ({ name, cents, count, category })),
    categories: [...categories.values()].sort((a, b) => b.cents - a.cents).map((row) => ({ ...row, share: row.cents / positive })),
  };
}

/** Acima disso a porcentagem vira ruído (o anterior quase não teve gasto): mostra a diferença em reais. */
export const LARGE_CHANGE_PERCENT = 200;

/** Diferença em centavos contra o anterior, a partir da variação e do valor anterior. */
export function changeDifferenceCents(changePercent: number, previousCents: number): number {
  return Math.round((previousCents * changePercent) / 100);
}

/** True quando a variação deve aparecer em reais ("+R$ 788") e não em porcentagem. */
export function isLargeChange(changePercent: number | undefined, previousCents: number | undefined): boolean {
  return changePercent !== undefined && previousCents !== undefined && Math.abs(changePercent) >= LARGE_CHANGE_PERCENT;
}

/**
 * Números da tela "Gastos do mês": total, comparação com o período anterior, linha acumulada,
 * onde mais gastou e categorias. Tudo em "minha parte", com as mesmas regras do resto do app.
 */
export function getSpendingPeriodView(
  months: BudgetMonth[],
  anchor: BudgetMonth,
  period: SpendingPeriod,
  locale: 'pt-BR' | 'en' = 'pt-BR',
  today = new Date(),
  scope: SpendingScope = 'all',
): SpendingPeriodView {
  const all = buildView(months, anchor, period, locale, today, 'all');
  if (scope === 'all') return all;
  const daily = buildView(months, anchor, period, locale, today, 'daily');
  return { ...daily, fixedCents: Math.max(0, all.totalCents - daily.totalCents) };
}

function buildView(
  months: BudgetMonth[],
  anchor: BudgetMonth,
  period: SpendingPeriod,
  locale: 'pt-BR' | 'en',
  today: Date,
  scope: SpendingScope,
): SpendingPeriodView {
  const sorted = [...months].sort((a, b) => order(a) - order(b));
  const anchorOrder = order(anchor);
  const todayOrder = today.getFullYear() * 12 + today.getMonth();
  const inProgress = anchorOrder === todayOrder;
  const monthShort = (index: number, year: number) => new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'pt-BR', { month: 'short' }).format(new Date(year, index, 1)).replace('.', '');
  const fixed = fixedBillIds(sorted);
  const entriesOf = (month: BudgetMonth) => scope === 'daily' ? getSpendingEntries(month).filter((entry) => !fixed.has(entry.id)) : getSpendingEntries(month);
  const findMonth = (monthOrder: number) => sorted.find((month) => order(month) === monthOrder);
  const dueDays = billDueDays(sorted);
  const dueDates = billDueDates(sorted);

  if (period === 'week') {
    // Últimos 7 dias até hoje (ou até o fim do mês escolhido, se ele já passou) contra os 7 anteriores.
    const end = inProgress ? new Date(today.getFullYear(), today.getMonth(), today.getDate()) : new Date(anchor.year, getMonthIndex(anchor.name), daysIn(anchor));
    const start = new Date(end.getTime() - 6 * DAY);
    const previousStart = new Date(start.getTime() - 7 * DAY);
    const dated = sorted
      .filter((month) => Math.abs(order(month) - anchorOrder) <= 1)
      .flatMap(entriesOf);
    const dateOf = (entry: SpendingEntry) => entry.date ?? dueDates.get(entry.id);
    const undatedCount = dated.filter((entry) => !dateOf(entry)).length;
    const index = (entry: SpendingEntry, from: Date) => { const date = dateOf(entry); return date ? Math.round((new Date(`${date}T12:00:00`).getTime() - from.getTime() - 12 * 3_600_000) / DAY) : undefined; };
    const inRange = (entry: SpendingEntry, from: Date) => { const day = index(entry, from); return day !== undefined && day >= 0 && day < 7; };
    const current = dated.filter((entry) => inRange(entry, start));
    const previous = dated.filter((entry) => inRange(entry, previousStart));
    const weekday = (date: Date) => new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'pt-BR', { weekday: 'short' }).format(date).replace('.', '');
    const totalCents = sum(current);
    const previousCents = previous.length ? sum(previous) : undefined;
    return {
      period,
      totalCents,
      previousCents,
      changePercent: change(totalCents, previousCents),
      partial: false,
      points: cumulativeByDay(current, 7, (entry) => index(entry, start)),
      previousPoints: previous.length ? cumulativeByDay(previous, 7, (entry) => index(entry, previousStart)) : [],
      slots: 7,
      startLabel: weekday(start),
      endLabel: weekday(end),
      previousLabel: locale === 'en' ? 'previous 7 days' : '7 dias anteriores',
      ...summarize(current, fixed),
      undatedCount,
      scope,
      fixedCents: 0,
    };
  }

  if (period === 'month') {
    const previousMonth = findMonth(anchorOrder - 1);
    const entries = entriesOf(anchor);
    const days = daysIn(anchor);
    const dayIndex = (entry: SpendingEntry) => entry.date ? Number(entry.date.slice(8, 10)) - 1 : dueDays.get(entry.id);
    const fullPoints = cumulativeByDay(entries, days, dayIndex);
    const points = inProgress ? fullPoints.slice(0, today.getDate()) : fullPoints;
    const previousEntries = previousMonth ? entriesOf(previousMonth) : [];
    const previousPoints = previousMonth ? cumulativeByDay(previousEntries, Math.max(days, daysIn(previousMonth)), dayIndex).slice(0, days) : [];
    const totalCents = sum(entries);
    // Mês em andamento: compara o acumulado até hoje com o mesmo dia do mês anterior.
    const compareCurrent = inProgress ? points[points.length - 1] ?? 0 : totalCents;
    const previousCents = previousMonth && previousEntries.length ? (inProgress ? previousPoints[Math.min(today.getDate(), previousPoints.length) - 1] ?? 0 : sum(previousEntries)) : undefined;
    return {
      period,
      totalCents,
      previousCents,
      changePercent: change(compareCurrent, previousCents),
      partial: inProgress,
      points,
      previousPoints,
      slots: days,
      startLabel: '01',
      endLabel: String(days),
      previousLabel: previousMonth ? previousMonth.name.toLocaleLowerCase(locale) : '',
      ...summarize(entries, fixed),
      undatedCount: 0,
      scope,
      fixedCents: 0,
    };
  }

  // 6 meses ou o ano: um ponto por mês, contra o mesmo número de meses antes (ou o ano anterior).
  const span = period === 'semester' ? 6 : 12;
  const firstOrder = period === 'semester' ? anchorOrder - 5 : anchor.year * 12;
  const offsets = Array.from({ length: span }, (_, offset) => firstOrder + offset);
  const previousOffsets = offsets.map((monthOrder) => monthOrder - span);
  const monthEntries = (monthOrder: number) => { const month = findMonth(monthOrder); return month && monthOrder <= Math.max(anchorOrder, todayOrder) ? entriesOf(month) : []; };
  const shown = offsets.filter((monthOrder) => monthOrder <= anchorOrder);
  const currentByMonth = shown.map(monthEntries);
  const previousByMonth = previousOffsets.map(monthEntries);
  const hasPrevious = previousOffsets.some((monthOrder) => findMonth(monthOrder));
  let running = 0;
  const points = currentByMonth.map((entries) => (running += sum(entries)));
  let previousRunning = 0;
  const previousPoints = hasPrevious ? previousByMonth.map((entries) => (previousRunning += sum(entries))) : [];
  const totalCents = running;
  const comparable = hasPrevious ? previousPoints[shown.length - 1] : undefined;
  const label = (monthOrder: number) => monthShort(((monthOrder % 12) + 12) % 12, Math.floor(monthOrder / 12));
  return {
    period,
    totalCents,
    previousCents: comparable,
    changePercent: change(totalCents, comparable),
    partial: shown.length < span || inProgress,
    points,
    previousPoints,
    slots: span,
    startLabel: label(offsets[0]),
    endLabel: label(offsets[span - 1]),
    previousLabel: period === 'year' ? String(anchor.year - 1) : (locale === 'en' ? 'previous 6 months' : '6 meses anteriores'),
    ...summarize(currentByMonth.flat(), fixed),
    undatedCount: 0,
    scope,
    fixedCents: 0,
  };
}
