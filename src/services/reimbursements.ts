import type { Bill, BudgetMonth, CreditCardTransaction, ReimbursementReceipt } from '../types';
import {
  applyCardBillSplit,
  getBillThirdPartyShares,
  getCardBillMatches,
  getThirdPartyShares,
  isOnCreditCardBill,
} from './cardTransactions';
import { parseExpenseDate } from './spendingInsights';

export interface ReimbursementBalance {
  name: string;
  owedCents: number;
  receivedCents: number;
  remainingCents: number;
  creditCents: number;
}

export interface MonthlyReimbursementBalance extends ReimbursementBalance {
  monthId: string;
  monthName: string;
  year: number;
  periodLabel: string;
}

export interface ReimbursementItem {
  personName: string;
  merchant: string;
  date?: string;
  periodLabel?: string;
  amountCents: number;
  installmentCurrent?: number;
  installmentTotal?: number;
}

/** Adds shared bills while replacing, not duplicating, a matching imported card charge. */
export function getReimbursementItems(
  transactions: CreditCardTransaction[],
  bills: Bill[] = [],
  transactionCardIds?: ReadonlyMap<string, string | undefined>,
): ReimbursementItem[] {
  const cardBillIndexes: number[] = [];
  const cardBills = bills.filter((bill, index) => {
    const isCardBill = isOnCreditCardBill(bill);
    if (isCardBill) cardBillIndexes.push(index);
    return isCardBill;
  });
  const matches = getCardBillMatches(cardBills, transactions, transactionCardIds);
  const matchedBillIndexes = new Set(matches.map(({ billIndex }) => cardBillIndexes[billIndex]));
  const billByTransactionId = new Map(matches.map(({ bill, transaction }) => [transaction.id, bill]));
  const effectiveTransactions = transactions.map((transaction) => (
    applyCardBillSplit(transaction, billByTransactionId.get(transaction.id))
  ));

  const items: ReimbursementItem[] = [];
  effectiveTransactions.forEach((transaction) => {
    if (transaction.type === 'PAYMENT') return;
    const sign = transaction.type === 'REFUND' ? -1 : 1;
    getThirdPartyShares(transaction).forEach(({ personName, amountCents }) => {
      items.push({
        personName,
        merchant: transaction.merchant.trim() || 'Compra',
        date: transaction.date,
        amountCents: sign * amountCents,
        installmentCurrent: transaction.installmentCurrent,
        installmentTotal: transaction.installmentTotal,
      });
    });
  });

  bills.filter((bill, index) => !isOnCreditCardBill(bill) || !matchedBillIndexes.has(index)).forEach((bill) => {
    getBillThirdPartyShares(bill).forEach(({ personName, amountCents }) => {
      items.push({
        personName,
        merchant: bill.name.trim() || 'Conta',
        date: bill.purchaseDate,
        amountCents,
        installmentCurrent: bill.installmentCurrent,
        installmentTotal: bill.installmentTotal,
      });
    });
  });
  return items;
}

export function getReimbursementItemsForPerson(
  personName: string,
  transactions: CreditCardTransaction[],
  bills: Bill[] = [],
  transactionCardIds?: ReadonlyMap<string, string | undefined>,
): ReimbursementItem[] {
  const key = personName.trim().toLocaleLowerCase();
  return getReimbursementItems(transactions, bills, transactionCardIds)
    .filter((item) => item.personName.toLocaleLowerCase() === key);
}

/** Pass only the selected month's transactions, bills and receipts, across all its cards. */
export function getReimbursementBalances(
  transactions: CreditCardTransaction[],
  receipts: ReimbursementReceipt[],
  bills: Bill[] = [],
  transactionCardIds?: ReadonlyMap<string, string | undefined>,
): ReimbursementBalance[] {
  const balances = new Map<string, ReimbursementBalance>();
  const groupFor = (name: string) => {
    const key = name.trim().toLowerCase();
    let group = balances.get(key);
    if (!group) {
      group = { name: name.trim(), owedCents: 0, receivedCents: 0, remainingCents: 0, creditCents: 0 };
      balances.set(key, group);
    }
    return group;
  };

  const totals = new Map<string, { name: string; cents: number }>();
  getReimbursementItems(transactions, bills, transactionCardIds).forEach(({ personName, amountCents }) => {
    const key = personName.trim().toLocaleLowerCase();
    const group = totals.get(key) ?? { name: personName.trim(), cents: 0 };
    group.cents += amountCents;
    totals.set(key, group);
  });
  [...totals.values()].sort((a, b) => b.cents - a.cents)
    .forEach(({ name, cents }) => { groupFor(name).owedCents += cents; });
  // Receipts remain attributed to their original person after transactions change.
  receipts.forEach((receipt) => {
    if (receipt.personName.trim()) groupFor(receipt.personName).receivedCents += receipt.amountCents;
  });
  return [...balances.values()].map((group) => ({
    ...group,
    remainingCents: Math.max(0, group.owedCents - group.receivedCents),
    creditCents: Math.max(0, group.receivedCents - group.owedCents),
  }));
}

export function getMonthlyReimbursementBalances(months: BudgetMonth[]): MonthlyReimbursementBalance[] {
  return months.flatMap((month) => {
    const invoices = month.creditCardInvoices ?? [];
    const transactions = invoices.flatMap((invoice) => invoice.transactions);
    const transactionCardIds = new Map(invoices.flatMap((invoice) => (
      invoice.transactions.map((transaction) => [transaction.id, invoice.cardId] as const)
    )));
    return getReimbursementBalances(transactions, month.reimbursementReceipts ?? [], month.bills, transactionCardIds)
      .map((balance) => ({
        ...balance,
        monthId: month.id,
        monthName: month.name,
        year: month.year,
        periodLabel: `${month.name} ${month.year}`,
      }));
  });
}

/** Unpaid amounts and credits stay attached to their own month instead of offsetting each other. */
export function getReimbursementBalancesAcrossMonths(months: BudgetMonth[]): ReimbursementBalance[] {
  const balances = new Map<string, ReimbursementBalance>();
  getMonthlyReimbursementBalances(months).forEach((monthly) => {
    const key = monthly.name.trim().toLocaleLowerCase();
    const group = balances.get(key) ?? {
      name: monthly.name.trim(), owedCents: 0, receivedCents: 0, remainingCents: 0, creditCents: 0,
    };
    group.owedCents += monthly.owedCents;
    group.receivedCents += monthly.receivedCents;
    group.remainingCents += monthly.remainingCents;
    group.creditCents += monthly.creditCents;
    balances.set(key, group);
  });
  return [...balances.values()].sort((first, second) => second.remainingCents - first.remainingCents);
}

export function getReimbursementItemsAcrossMonths(months: BudgetMonth[], personName: string): ReimbursementItem[] {
  return months.flatMap((month) => {
    const invoices = month.creditCardInvoices ?? [];
    const transactions = invoices.flatMap((invoice) => invoice.transactions);
    const transactionCardIds = new Map(invoices.flatMap((invoice) => (
      invoice.transactions.map((transaction) => [transaction.id, invoice.cardId] as const)
    )));
    return getReimbursementItemsForPerson(personName, transactions, month.bills, transactionCardIds)
      .map((item) => ({ ...item, periodLabel: `${month.name} ${month.year}` }));
  });
}

/** Strict date-only ISO, with the same real-calendar validation as expense dates. */
export function isValidReimbursementDate(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && parseExpenseDate(value, '', 2000) === value;
}

/** Pure boundary: invalid input leaves the month untouched; receipts are not income. */
export function addReimbursementReceipt(month: BudgetMonth, receipt: ReimbursementReceipt): BudgetMonth {
  if (!receipt || typeof receipt.id !== 'string' || !receipt.id.trim()
    || typeof receipt.personName !== 'string'
    || !receipt.personName.trim() || receipt.personName.trim().length > 120
    || !Number.isSafeInteger(receipt.amountCents) || receipt.amountCents <= 0
    || !isValidReimbursementDate(receipt.date)) return month;

  const receipts = month.reimbursementReceipts ?? [];
  if (receipts.some((existing) => existing.id === receipt.id)) return month;
  const name = receipt.personName.trim();
  const invoices = month.creditCardInvoices ?? [];
  const transactions = invoices.flatMap((invoice) => invoice.transactions);
  const transactionCardIds = new Map(invoices.flatMap((invoice) => (
    invoice.transactions.map((transaction) => [transaction.id, invoice.cardId] as const)
  )));
  const balance = getReimbursementBalances(transactions, receipts, month.bills, transactionCardIds)
    .find((group) => group.name.toLowerCase() === name.toLowerCase());
  if (!balance || !Number.isSafeInteger(balance.remainingCents)
    || receipt.amountCents > balance.remainingCents) return month;

  return {
    ...month,
    reimbursementReceipts: [...receipts, { ...receipt, personName: name }],
  };
}

/** Only receipts are removed; bills, invoices and their original totals are unchanged. */
export function removeReimbursementReceipt(month: BudgetMonth, id: string): BudgetMonth {
  const receipts = month.reimbursementReceipts;
  if (!receipts?.some((receipt) => receipt.id === id)) return month;
  return { ...month, reimbursementReceipts: receipts.filter((receipt) => receipt.id !== id) };
}
