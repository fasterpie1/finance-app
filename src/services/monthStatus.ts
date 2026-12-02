import { getMonthIndex, MONTH_NAMES, type BudgetMonth } from '../types';
import { getCardCharges, isOnCreditCardBill } from './cardTransactions';

export type MonthPaymentStatus = 'pending' | 'paid';

function invoiceHasCharges(invoice: NonNullable<BudgetMonth['creditCardInvoices']>[number]): boolean {
  return (invoice.statementTotalCents ?? 0) > 0
    || invoice.transactions.some((transaction) => transaction.type !== 'PAYMENT');
}

export function getMonthPaymentStatus(month: BudgetMonth): MonthPaymentStatus | null {
  const invoices = month.creditCardInvoices ?? [];
  const cardInvoices = invoices.filter(invoiceHasCharges);
  const cardCharges = getCardCharges(invoices, month.bills);
  const standaloneBills = month.bills.filter((bill) => !isOnCreditCardBill(bill));
  const hasObligations = standaloneBills.length > 0 || cardCharges.pendingBills.length > 0 || cardInvoices.length > 0;

  if (!hasObligations) return null;

  const standaloneBillsPaid = standaloneBills.every((bill) => (
    bill.isPaid || bill.cardPaymentMethod === 'debito_pix'
  ));
  const pendingCardBillsPaid = cardCharges.pendingBills.every((bill) => bill.isPaid);
  const cardInvoicesPaid = cardInvoices.every((invoice) => invoice.isPaid);

  return standaloneBillsPaid && pendingCardBillsPaid && cardInvoicesPaid ? 'paid' : 'pending';
}

export function getPastMonthPaymentStatus(month: BudgetMonth, today = new Date()): MonthPaymentStatus | null {
  const monthIndex = getMonthIndex(month.name);
  if (monthIndex < 0) return null;

  const isPastMonth = month.year < today.getFullYear()
    || (month.year === today.getFullYear() && monthIndex < today.getMonth());
  return isPastMonth ? getMonthPaymentStatus(month) : null;
}

export function getDefaultSelectedMonthId(months: BudgetMonth[], today = new Date()): string | undefined {
  if (months.length === 0) return undefined;

  const currentMonthIndex = today.getMonth();
  const currentYear = today.getFullYear();
  const currentMonth = months.find((month) => (
    month.year === currentYear && getMonthIndex(month.name) === currentMonthIndex
  ));
  const previousMonthIndex = (currentMonthIndex + MONTH_NAMES.length - 1) % MONTH_NAMES.length;
  const previousMonthYear = currentMonthIndex === 0 ? currentYear - 1 : currentYear;
  const previousMonth = months.find((month) => (
    month.year === previousMonthYear && getMonthIndex(month.name) === previousMonthIndex
  ));

  if (previousMonth && getMonthPaymentStatus(previousMonth) === 'pending') return previousMonth.id;
  return currentMonth?.id ?? months[0].id;
}
