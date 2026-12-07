import { describe, expect, it } from 'vitest';
import type { Bill, BudgetMonth, CreditCardInvoice } from '../types';
import { getCardCharges, getMonthPlannedCents, splitInvoicesByBills } from './cardTransactions';
import { getCardCategoryAmountCents, getCategoryChartData } from './financeCharts';
import { getCardCategorySummary, getInstallmentPlans, getSubscriptionSummary } from './monthOverview';
import { getReimbursementBalances } from './reimbursements';
import { getSpendingEntries } from './spendingInsights';
import { getSpendingPeriodView } from './spendingPeriod';

// Caso real: Apple TV de R$ 34,90 como conta fixa no cartão, dividida igualmente com a Ana.
function appleTv(partial: Partial<Bill> = {}): Bill {
  return {
    id: 'apple', name: 'Apple.com/bill', category: 'assinatura', amount: 34.9, dueDay: 10, type: 'mensal',
    isPaid: false, month: 'Dezembro', note: '', isOnCreditCard: true, thirdPartyNames: ['Ana'], ...partial,
  };
}

function month(bills: Bill[], invoices: CreditCardInvoice[] = []): BudgetMonth {
  return { id: 'm', name: 'Dezembro', year: 2026, income: 5000, bills, creditCardInvoices: invoices };
}

const importedApple: CreditCardInvoice = {
  id: 'i1', month: 'Dezembro', year: 2026, isPaid: false, transactions: [
    { id: 't1', invoiceId: 'i1', merchant: 'APPLE.COM/BILL', amountCents: 3490, type: 'PURCHASE', owner: 'ME', category: 'assinatura', date: '2026-12-04' },
  ],
};

describe('conta fixa dividida', () => {
  it('ainda sem fatura importada: só a minha metade nos gastos, nas categorias e nas assinaturas', () => {
    const m = month([appleTv()]);
    const [entry] = getSpendingEntries(m, 'all', true);
    expect(entry).toMatchObject({ cents: 1745, owner: 'SHARED', thirdPartyCents: 1745, grossCents: 3490, thirdPartyName: 'Ana' });
    expect(getCategoryChartData(m.bills, [], 'all').items[0]).toMatchObject({ category: 'assinatura', cents: 1745 });
    expect(getCardCategoryAmountCents(m, 'assinatura')).toBe(1745);
    expect(getSubscriptionSummary(m).cents).toBe(1745);
    expect(getCardCategorySummary(m).totalCents).toBe(1745);
    expect(getSpendingPeriodView([m], m, 'month', 'pt-BR', new Date(2026, 11, 20)).totalCents).toBe(1745);
    expect(getMonthPlannedCents(m.bills, [])).toBe(1745);
  });

  it('com a fatura importada: a compra herda a divisão da conta e nada aparece inteiro', () => {
    const m = month([appleTv()], [importedApple]);
    const entries = getSpendingEntries(m, 'all', true);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: 'invoice:i1:t1', cents: 1745, owner: 'SHARED', thirdPartyCents: 1745 });
    expect(getCategoryChartData(m.bills, m.creditCardInvoices, 'all').totalCents).toBe(1745);
    expect(getCardCategoryAmountCents(m, 'assinatura')).toBe(1745);
    expect(getSubscriptionSummary(m).cents).toBe(1745);
    expect(splitInvoicesByBills(m.creditCardInvoices!, m.bills).invoices[0].transactions[0].owner).toBe('SHARED');
    const charges = getCardCharges(m.creditCardInvoices!, m.bills);
    expect([charges.totalCents, charges.personalCents, charges.thirdPartyCents]).toEqual([3490, 1745, 1745]);
  });

  it('a parte da Ana entra na divisão uma vez só, com ou sem fatura importada', () => {
    const withoutImport = getReimbursementBalances([], [], [appleTv()]);
    const withImport = getReimbursementBalances(importedApple.transactions, [], [appleTv()]);
    expect(withoutImport).toEqual([expect.objectContaining({ name: 'Ana', owedCents: 1745 })]);
    expect(withImport).toEqual([expect.objectContaining({ name: 'Ana', owedCents: 1745 })]);
  });

  it('fora do cartão e parcelada: também só a minha parte', () => {
    const conta = appleTv({ isOnCreditCard: false, category: 'internet', name: 'Internet', amount: 120 });
    const sofa = appleTv({ id: 'sofa', name: 'Sofá', category: 'compras', amount: 300, type: 'parcela', installmentCurrent: 2, installmentTotal: 6, isOnCreditCard: true });
    const m = month([conta, sofa]);
    expect(getCategoryChartData(m.bills, [], 'account').totalCents).toBe(6000);
    expect(getInstallmentPlans(m)[0].monthlyCents).toBe(15000);
  });

  it('divisão personalizada respeita a parte combinada', () => {
    const m = month([appleTv({ thirdPartySplitMode: 'custom', thirdPartyShares: [{ personName: 'Ana', amountCents: 1000 }] })]);
    expect(getSpendingEntries(m)[0].cents).toBe(2490);
  });
});
