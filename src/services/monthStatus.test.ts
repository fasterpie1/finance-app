import { describe, expect, it } from 'vitest';
import type { Bill, BudgetMonth, CreditCardInvoice, CreditCardTransaction } from '../types';
import { getDefaultSelectedMonthId, getMonthPaymentStatus, getPastMonthPaymentStatus } from './monthStatus';

function bill(overrides: Partial<Bill> = {}): Bill {
  return {
    id: 'bill',
    name: 'Aluguel',
    category: 'aluguel',
    amount: 500,
    dueDay: 10,
    type: 'mensal',
    isPaid: false,
    month: 'Novembro',
    note: '',
    ...overrides,
  };
}

function month(
  name: string,
  year: number,
  bills: Bill[] = [],
  creditCardInvoices: CreditCardInvoice[] = [],
): BudgetMonth {
  return { id: `${name}-${year}`, name, year, income: 4000, bills, creditCardInvoices };
}

function invoice(isPaid: boolean): CreditCardInvoice {
  const transaction: CreditCardTransaction = {
    id: 'transaction',
    invoiceId: 'invoice',
    merchant: 'Compra',
    amountCents: 5000,
    type: 'PURCHASE',
    owner: 'ME',
  };
  return { id: 'invoice', month: 'Novembro', year: 2026, isPaid, transactions: [transaction] };
}

describe('month payment status', () => {
  const november = month('Novembro', 2026);
  const december = month('Dezembro', 2026);
  const decemberSecond = new Date(2026, 11, 2);

  it('keeps the previous month selected at launch while it has unpaid bills', () => {
    const previous = month('Novembro', 2026, [bill()]);
    expect(getDefaultSelectedMonthId([previous, december], decemberSecond)).toBe(previous.id);
  });

  it('selects the current month at launch after the previous month is paid', () => {
    const previous = month('Novembro', 2026, [bill({ isPaid: true })]);
    expect(getDefaultSelectedMonthId([previous, december], decemberSecond)).toBe(december.id);
  });

  it('does not show payment colors before a month has ended', () => {
    expect(getPastMonthPaymentStatus(december, new Date(2026, 11, 31))).toBeNull();
    expect(getPastMonthPaymentStatus(month('Janeiro', 2027, [bill()]), decemberSecond)).toBeNull();
  });

  it('marks a past month pending or paid, treating debit/Pix as already paid', () => {
    const pending = month('Novembro', 2026, [bill()]);
    const paid = month('Novembro', 2026, [bill({ isPaid: true })]);
    const debitPix = month('Novembro', 2026, [bill({ cardPaymentMethod: 'debito_pix' })]);

    expect(getPastMonthPaymentStatus(pending, decemberSecond)).toBe('pending');
    expect(getPastMonthPaymentStatus(paid, decemberSecond)).toBe('paid');
    expect(getPastMonthPaymentStatus(debitPix, decemberSecond)).toBe('paid');
  });

  it('waits for a card invoice to be paid before considering the month complete', () => {
    expect(getMonthPaymentStatus(month('Novembro', 2026, [], [invoice(false)]))).toBe('pending');
    expect(getMonthPaymentStatus(month('Novembro', 2026, [], [invoice(true)]))).toBe('paid');
  });

  it('uses the paid invoice status for a linked fixed bill', () => {
    const cardInvoice = invoice(true);
    const linkedBill = bill({ name: 'Compra', amount: 50, type: 'fixa', isOnCreditCard: true });

    expect(getMonthPaymentStatus(month('Novembro', 2026, [linkedBill], [cardInvoice]))).toBe('paid');
  });

  it('does not block advancing for a previous month with no obligations', () => {
    expect(getDefaultSelectedMonthId([november, december], decemberSecond)).toBe(december.id);
    expect(getPastMonthPaymentStatus(november, decemberSecond)).toBeNull();
  });

  it('handles the January rollover across years', () => {
    const previous = month('Dezembro', 2026, [bill()]);
    const january = month('Janeiro', 2027);

    expect(getDefaultSelectedMonthId([previous, january], new Date(2027, 0, 2))).toBe(previous.id);
  });
});
