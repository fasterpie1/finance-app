import { describe, expect, it } from 'vitest';
import { getSubscriptionDetails } from './monthOverview';
import type { BudgetMonth } from '../types';

const month = (name: string, bills: Array<Record<string, unknown>>, transactions: Array<Record<string, unknown>>) => ({
  id: name, name, year: 2026, income: 0,
  bills: bills.map((bill, index) => ({ id: `${name}-b${index}`, isPaid: false, dueDay: 5, type: 'mensal', month: name, note: '', ...bill })),
  creditCardInvoices: [{ id: `${name}-inv`, month: name, year: 2026, isPaid: false, transactions: transactions.map((tx, index) => ({ id: `${name}-t${index}`, type: 'PURCHASE', owner: 'ME', ...tx })) }],
}) as unknown as BudgetMonth;

describe('tela de assinaturas', () => {
  it('lista cada assinatura do mês com origem, conta fixa e o que mudou contra o mês anterior', () => {
    const nov = month('Novembro', [{ name: 'Wellhub', amount: 137.5, category: 'assinatura', isOnCreditCard: true }], [
      { merchant: 'Netflix.Com', amountCents: 4490, category: 'assinatura' },
      { merchant: 'Spotify', amountCents: 2190, category: 'assinatura' },
    ]);
    const dez = month('Dezembro', [
      { name: 'Wellhub', amount: 137.5, category: 'assinatura', isOnCreditCard: true },
      { name: 'Academia', amount: 99, category: 'saude' },
    ], [
      { merchant: 'Netflix.Com', amountCents: 5590, category: 'assinatura' },
      { merchant: 'Google One', amountCents: 1499, category: 'assinatura' },
      { merchant: 'iFood', amountCents: 4800, category: 'alimentacao' },
    ]);
    const details = getSubscriptionDetails(dez, [nov, dez]);
    expect(details.totalCents).toBe(13750 + 5590 + 1499);
    expect(details.items.map((item) => item.name)).toEqual(['Wellhub', 'Netflix.Com', 'Google One']);
    expect(details.items[0]).toMatchObject({ source: 'card', isFixedBill: true, previousCents: 13750 });
    expect(details.items[1]).toMatchObject({ isFixedBill: false, previousCents: 4490 });
    expect(details.items[2].previousCents).toBeUndefined();
    expect(details.missing).toEqual([{ name: 'Spotify', cents: 2190 }]);
    expect(details.previousTotalCents).toBe(13750 + 4490 + 2190);
  });
});
