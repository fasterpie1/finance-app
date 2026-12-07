import { describe, expect, it } from 'vitest';
import type { BudgetMonth, Bill } from '../types';
import { getInstallmentPlans, getInstallmentProjection, getMonthOffsetLabel, getSpendingComparison, getSubscriptionSummary } from './monthOverview';
import { getSpendingPeriodView } from './spendingPeriod';

function bill(partial: Partial<Bill>): Bill {
  return { id: 'b', name: 'Conta', category: 'outros', amount: 100, dueDay: 10, type: 'mensal', isPaid: false, month: 'Dezembro', note: '', ...partial };
}

function month(partial: Partial<BudgetMonth>): BudgetMonth {
  return { id: 'm', name: 'Dezembro', year: 2026, income: 5000, bills: [], creditCardInvoices: [], ...partial };
}

describe('getInstallmentPlans', () => {
  it('junta contas parceladas e lançamentos parcelados da fatura', () => {
    const m = month({
      bills: [
        bill({ id: 'b1', name: 'Geladeira', type: 'parcela', amount: 289.9, installmentCurrent: 6, installmentTotal: 12 }),
        bill({ id: 'b2', name: 'Aluguel', type: 'mensal', amount: 2100 }),
      ],
      creditCardInvoices: [{ id: 'i1', month: 'Dezembro', year: 2026, isPaid: false, transactions: [
        { id: 't1', invoiceId: 'i1', merchant: 'Notebook', amountCents: 41250, type: 'INSTALLMENT', owner: 'ME', installmentCurrent: 3, installmentTotal: 10 },
        { id: 't2', invoiceId: 'i1', merchant: 'Mercado', amountCents: 9000, type: 'PURCHASE', owner: 'ME' },
        { id: 't3', invoiceId: 'i1', merchant: 'Passagem', amountCents: 20000, type: 'INSTALLMENT', owner: 'SHARED', personalAmountCents: 10000, installmentCurrent: 1, installmentTotal: 4 },
      ] }],
    });
    const plans = getInstallmentPlans(m);
    expect(plans.map((plan) => plan.name).sort()).toEqual(['Geladeira', 'Notebook', 'Passagem']);
    expect(plans.find((plan) => plan.name === 'Passagem')?.monthlyCents).toBe(10000);
  });

  it('projeta só as parcelas que ainda existem em cada mês', () => {
    const plans = [
      { id: 'a', name: 'A', monthlyCents: 1000, current: 3, total: 4, source: 'card' as const },
      { id: 'b', name: 'B', monthlyCents: 500, current: 1, total: 2, source: 'card' as const },
    ];
    expect(getInstallmentProjection(plans, 4)).toEqual([1500, 1500, 0, 0]);
  });
});

describe('getMonthOffsetLabel', () => {
  it('mostra o ano só quando vira o ano', () => {
    expect(getMonthOffsetLabel({ name: 'Dezembro', year: 2026 }, 0)).toBe('dez');
    expect(getMonthOffsetLabel({ name: 'Dezembro', year: 2026 }, 1)).toBe('jan/27');
  });
});

describe('getSubscriptionSummary', () => {
  it('conta só a categoria Assinatura', () => {
    const m = month({ bills: [bill({ id: 's1', category: 'assinatura', amount: 55.9 }), bill({ id: 's2', category: 'assinatura', amount: 39.9 }), bill({ id: 'x', category: 'luz', amount: 200 })] });
    expect(getSubscriptionSummary(m)).toEqual({ count: 2, cents: 9580 });
  });
});

describe('getSpendingComparison', () => {
  it('compara o mês encerrado com o mês anterior inteiro', () => {
    const nov = month({ id: 'nov', name: 'Novembro', bills: [bill({ id: 'n', amount: 200 })] });
    const dez = month({ id: 'dez', bills: [bill({ id: 'd', amount: 150 })] });
    const result = getSpendingComparison(dez, [nov, dez], new Date(2027, 0, 10));
    expect(result.partial).toBe(false);
    expect(result.cents).toBe(15000);
    expect(result.previousCents).toBe(20000);
    expect(Math.round(result.changePercent ?? 0)).toBe(-25);
  });

  it('sem mês anterior não inventa comparação', () => {
    const dez = month({ bills: [bill({ amount: 150 })] });
    expect(getSpendingComparison(dez, [dez], new Date(2027, 0, 10)).changePercent).toBeUndefined();
  });
});

describe('getSpendingComparison e a tela Gastos do mês', () => {
  it('mostram a mesma variação com o mês em andamento e contas sem data', () => {
    const nov = month({ id: 'nov', name: 'Novembro', bills: [bill({ id: 'n1', amount: 1800, dueDay: 5 }), bill({ id: 'n2', amount: 300, dueDay: 20 })] });
    const dez = month({ id: 'dez', bills: [bill({ id: 'd1', amount: 1800, dueDay: 5 }), bill({ id: 'd2', amount: 400, dueDay: 20 })] });
    const today = new Date(2026, 11, 7);
    const tile = getSpendingComparison(dez, [nov, dez], today);
    const view = getSpendingPeriodView([nov, dez], dez, 'month', 'pt-BR', today);
    expect(tile.partial).toBe(true);
    expect(tile.changePercent).toBe(view.changePercent);
    expect(tile.previousCents).toBe(view.previousCents);
  });
});

describe('financiamento', () => {
  it('fica fora dos parcelamentos e aparece como financiamento', async () => {
    const { getFinancingPlans } = await import('./monthOverview');
    const m = month({ bills: [
      bill({ id: 'f', name: 'Financiamento', category: 'financiamento', type: 'parcela', amount: 692.51, installmentCurrent: 41, installmentTotal: 48 }),
      bill({ id: 'p', name: 'Notebook', category: 'compras', type: 'parcela', amount: 300, installmentCurrent: 2, installmentTotal: 10 }),
    ] });
    expect(getInstallmentPlans(m).map((plan) => plan.name)).toEqual(['Notebook']);
    expect(getFinancingPlans(m).map((plan) => plan.name)).toEqual(['Financiamento']);
  });
});

describe('assinaturas e cartão por categoria', () => {
  it('mostra quanto as assinaturas subiram em relação ao mês anterior', async () => {
    const { getSubscriptionChange } = await import('./monthOverview');
    const nov = month({ id: 'nov', name: 'Novembro', bills: [bill({ id: 'n', category: 'assinatura', amount: 100 })] });
    const dez = month({ id: 'dez', bills: [bill({ id: 'd', category: 'assinatura', amount: 120 })] });
    const change = getSubscriptionChange(dez, [nov, dez]);
    expect(change.cents).toBe(12000);
    expect(change.previousCents).toBe(10000);
    expect(Math.round(change.changePercent ?? 0)).toBe(20);
    expect(getSubscriptionChange(dez, [dez]).changePercent).toBeUndefined();
  });

  it('agrupa os gastos do cartão por categoria', async () => {
    const { getCardCategorySummary } = await import('./monthOverview');
    const m = month({ creditCardInvoices: [{ id: 'i', month: 'Dezembro', year: 2026, transactions: [
      { id: 't1', invoiceId: 'i', merchant: 'iFood', amountCents: 6000, type: 'PURCHASE', owner: 'ME', category: 'alimentacao' },
      { id: 't2', invoiceId: 'i', merchant: 'Mercado', amountCents: 3000, type: 'PURCHASE', owner: 'ME', category: 'alimentacao' },
      { id: 't3', invoiceId: 'i', merchant: 'Uber', amountCents: 1000, type: 'PURCHASE', owner: 'ME', category: 'transporte' },
    ] }] });
    const summary = getCardCategorySummary(m);
    expect(summary.totalCents).toBe(10000);
    expect(summary.rows.map((row) => [row.category, row.cents])).toEqual([['alimentacao', 9000], ['transporte', 1000]]);
    expect(summary.rows[0].share).toBeCloseTo(0.9);
  });
});
