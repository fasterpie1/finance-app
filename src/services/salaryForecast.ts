import type { Bill, BudgetMonth } from '../types';
import { getMonthIndex, MONTH_NAMES } from '../types';
import { getBillPersonalAmountCents, getCardCharges, getPersonalImpactCents, isOnCreditCardBill } from './cardTransactions';

/** Dia útil n do mês (sábado e domingo não contam; feriados ficam de fora por simplicidade). */
export function nthBusinessDay(year: number, monthIndex: number, n: number): number {
  let count = 0;
  const last = new Date(year, monthIndex + 1, 0).getDate();
  for (let day = 1; day <= last; day += 1) {
    const weekday = new Date(year, monthIndex, day).getDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
    if (count === n) return day;
  }
  return last;
}

export interface ForecastItem {
  label: string;
  day: number;
  /** Negativo sai, positivo entra. */
  cents: number;
  /** Projeção a partir do mês atual, porque o mês seguinte ainda não foi criado. */
  estimated?: boolean;
}

export interface SalaryForecast {
  startCents: number;
  reservedCents: number;
  payDay: number;
  payDayIsDefault: boolean;
  payMonthName: string;
  payYear: number;
  /** Itens até o dia do salário, em ordem, sem o salário. */
  items: ForecastItem[];
  salaryCents: number;
  lowestCents: number;
  lowestDay: number;
  nextMonthExists: boolean;
  /** A fatura do mês seguinte vence antes do salário mas ainda não existe para somar. */
  cardNotCounted: boolean;
}

function clampDay(day: number, year: number, monthIndex: number): number {
  const last = new Date(year, monthIndex + 1, 0).getDate();
  return Math.min(Math.max(1, Math.round(day) || 1), last);
}

/** Conta que se repete no mês seguinte: fixa/mensal sempre; parcela só se ainda não é a última. */
function repeatsNextMonth(bill: Bill): boolean {
  if (bill.type === 'parcela') {
    const cur = bill.installmentCurrent ?? 0;
    const total = bill.installmentTotal ?? 0;
    return total > 0 && cur > 0 && cur < total;
  }
  return bill.type === 'fixa' || bill.type === 'mensal';
}

function nextLabel(bill: Bill): string {
  if (bill.type === 'parcela' && bill.installmentCurrent && bill.installmentTotal) {
    return `${bill.name} (parcela ${bill.installmentCurrent + 1}/${bill.installmentTotal})`;
  }
  return bill.name;
}

/**
 * Até o salário: começa pela sobra prevista do mês (entrada menos contas, que já contam como pagas no
 * vencimento), tira o que foi guardado e as contas do mês seguinte que vencem antes do dia do salário.
 * O menor valor no caminho é o quanto dá para gastar sem ficar no vermelho até o dinheiro entrar.
 */
export function getSalaryForecast(months: BudgetMonth[], month: BudgetMonth, remainingCents: number, reserved: number, cardDueDays: number[] = []): SalaryForecast {
  const idx = getMonthIndex(month.name);
  const payMonthIndex = (idx + 1) % 12;
  const payYear = idx === 11 ? month.year + 1 : month.year;
  const payMonthName = MONTH_NAMES[payMonthIndex];
  const nextMonth = months.find((m) => m.year === payYear && getMonthIndex(m.name) === payMonthIndex);
  // Mês seguinte criado mas ainda sem contas (só a fatura automática de parcelas, por exemplo) não diz
  // o que vai vencer: aí vale a projeção a partir deste mês.
  const next = nextMonth && nextMonth.bills.length > 0 ? nextMonth : undefined;

  const sources = (nextMonth?.incomeSources?.some((s) => s.payDay) ? nextMonth.incomeSources : month.incomeSources) ?? [];
  const days = sources.map((s) => s.payDay).filter((d): d is number => typeof d === 'number' && d >= 1 && d <= 31);
  const payDayIsDefault = days.length === 0;
  const payDay = payDayIsDefault ? nthBusinessDay(payYear, payMonthIndex, 5) : clampDay(Math.min(...days), payYear, payMonthIndex);
  const salaryCents = Math.round(((nextMonth && nextMonth.income > 0 ? nextMonth.income : month.income) || 0) * 100);

  // Vencimento da fatura: o dos cartões cadastrados (o mais cedo) ou o do mês.
  const knownCardDays = cardDueDays.filter((d) => d >= 1 && d <= 31);
  const fallbackCardDue = knownCardDays.length ? Math.min(...knownCardDays) : undefined;
  const items: ForecastItem[] = [];
  let cardNotCounted = false;
  if (next) {
    next.bills.forEach((bill) => {
      if (isOnCreditCardBill(bill)) return;
      if (bill.dueDay >= 1 && bill.dueDay < payDay) items.push({ label: bill.name, day: bill.dueDay, cents: -getBillPersonalAmountCents(bill) });
    });
    const cardDue = next.creditCardDueDay ?? month.creditCardDueDay ?? fallbackCardDue;
    if (cardDue && cardDue < payDay) {
      const card = getCardCharges(next.creditCardInvoices ?? [], next.bills).personalCents;
      if (card > 0) items.push({ label: 'Fatura do cartão', day: cardDue, cents: -card });
    }
  } else {
    const { pendingBills } = getCardCharges(month.creditCardInvoices ?? [], month.bills);
    const pendingIds = new Set(pendingBills.map((b) => b.id));
    let cardRepeatCents = 0;
    month.bills.forEach((bill) => {
      if (!repeatsNextMonth(bill)) return;
      if (isOnCreditCardBill(bill)) {
        if (pendingIds.has(bill.id)) cardRepeatCents += getBillPersonalAmountCents(bill);
        return;
      }
      if (bill.dueDay >= 1 && bill.dueDay < payDay) items.push({ label: nextLabel(bill), day: bill.dueDay, cents: -getBillPersonalAmountCents(bill), estimated: true });
    });
    (month.creditCardInvoices ?? []).forEach((invoice) => invoice.transactions.forEach((tx) => {
      const cur = tx.installmentCurrent ?? 0;
      const total = tx.installmentTotal ?? 0;
      if (total > 1 && cur > 0 && cur < total) cardRepeatCents += Math.max(0, getPersonalImpactCents(tx));
    }));
    const cardDue = month.creditCardDueDay ?? fallbackCardDue;
    if (!cardDue && cardRepeatCents > 0) cardNotCounted = true;
    if (cardDue && cardDue < payDay) {
      // Só o que já se sabe que repete (parcelas e fixas no cartão); compras novas ainda não existem.
      if (cardRepeatCents > 0) items.push({ label: 'Fatura do cartão (parcelas e fixas)', day: cardDue, cents: -cardRepeatCents, estimated: true });
      cardNotCounted = true;
    }
  }
  items.sort((a, b) => a.day - b.day || a.cents - b.cents);

  const startCents = remainingCents;
  let running = startCents - Math.max(0, reserved);
  let lowest = running;
  let lowestDay = 0;
  for (const item of items) {
    running += item.cents;
    if (running < lowest) { lowest = running; lowestDay = item.day; }
  }
  return {
    startCents,
    reservedCents: Math.max(0, reserved),
    payDay,
    payDayIsDefault,
    payMonthName,
    payYear,
    items,
    salaryCents,
    lowestCents: lowest,
    lowestDay,
    nextMonthExists: Boolean(next),
    cardNotCounted,
  };
}

/** O mês do orçamento que contém hoje: só nele a previsão faz sentido. */
export function isCurrentBudgetMonth(month: BudgetMonth, today = new Date()): boolean {
  return month.year === today.getFullYear() && getMonthIndex(month.name) === today.getMonth();
}
