import { describe, expect, it } from 'vitest';
import type { Bill, BudgetMonth, CreditCardTransaction } from '../types';
import { changeDifferenceCents, getSpendingPeriodView, isLargeChange, merchantKey } from './spendingPeriod';

function tx(merchant: string, cents: number, date: string, partial: Partial<CreditCardTransaction> = {}): CreditCardTransaction {
  return { id: `${merchant}-${date}-${cents}`, invoiceId: 'i', merchant, amountCents: cents, type: 'PURCHASE', owner: 'ME', date, category: 'alimentacao', ...partial };
}
function month(name: string, year: number, transactions: CreditCardTransaction[], bills: Bill[] = []): BudgetMonth {
  return { id: `${name}-${year}`, name, year, income: 5000, bills, creditCardInvoices: [{ id: `inv-${name}`, month: name, year, isPaid: false, transactions }] };
}

const nov = month('Novembro', 2026, [tx('Mercado', 10000, '2026-11-02'), tx('Mercado', 5000, '2026-11-05'), tx('Uber', 3000, '2026-11-20', { category: 'transporte' })]);
const dez = month('Dezembro', 2026, [tx('Mercado', 8000, '2026-12-01'), tx('Padaria', 1000, '2026-12-03'), tx('Uber', 4000, '2026-12-06', { category: 'transporte' })]);
const TODAY = new Date(2026, 11, 7);

describe('getSpendingPeriodView', () => {
  it('mês em andamento compara com o mesmo dia do mês anterior', () => {
    const view = getSpendingPeriodView([nov, dez], dez, 'month', 'pt-BR', TODAY);
    expect(view.totalCents).toBe(13000);
    expect(view.previousCents).toBe(15000); // até o dia 7 de novembro
    expect(Math.round(view.changePercent ?? 0)).toBe(-13);
    expect(view.points).toHaveLength(7);
    expect(view.previousPoints).toHaveLength(31);
    expect(view.partial).toBe(true);
  });

  it('onde mais gastou junta o mesmo estabelecimento e conta as vezes', () => {
    const view = getSpendingPeriodView([nov, dez], nov, 'month', 'pt-BR', TODAY);
    expect(view.merchants[0]).toMatchObject({ name: 'Mercado', cents: 15000, count: 2 });
    expect(view.categories[0].category).toBe('alimentacao');
    expect(Math.round(view.categories[0].share * 100)).toBe(83);
  });

  it('contas fixas entram nas categorias mas não em "onde você mais gastou", e vão no dia do vencimento', () => {
    const rent: Bill = { id: 'r', name: 'Aluguel', category: 'aluguel', amount: 2000, dueDay: 5, type: 'mensal', isPaid: true, month: 'Novembro', note: '' };
    const withRent = { ...nov, bills: [rent] };
    const view = getSpendingPeriodView([withRent, dez], withRent, 'month', 'pt-BR', TODAY);
    expect(view.merchants.map((m) => m.name)).not.toContain('Aluguel');
    expect(view.categories.some((row) => row.category === 'aluguel')).toBe(true);
    expect(view.points[3]).toBe(10000); // dia 4: só o mercado do dia 2
    expect(view.points[4]).toBe(215000); // dia 5: mercado de R$ 50 e o aluguel
  });

  it('semana usa os últimos 7 dias, mesmo atravessando o mês', () => {
    const view = getSpendingPeriodView([nov, dez], dez, 'week', 'pt-BR', TODAY);
    expect(view.totalCents).toBe(13000); // 1, 3 e 6 de dezembro
    expect(view.slots).toBe(7);
  });

  it('6 meses soma mês a mês e não inventa comparação sem meses anteriores', () => {
    const view = getSpendingPeriodView([nov, dez], dez, 'semester', 'pt-BR', TODAY);
    expect(view.totalCents).toBe(31000);
    expect(view.changePercent).toBeUndefined();
    expect(view.points.at(-1)).toBe(31000);
  });
});

describe('merchantKey e mudanças grandes', () => {
  it('junta nomes cortados pelo banco e números de pedido', () => {
    expect(merchantKey('JAE*-*PEDIDO*63685414')).toBe(merchantKey('JAE'));
    expect(merchantKey('MERCADO*MERCADOLIVR').length).toBeGreaterThan(0);
    expect('mercado mercadolivre'.startsWith(merchantKey('MERCADO*MERCADOLIVR'))).toBe(true);
  });

  it('mostra em reais quando a variação passa de 200%', () => {
    expect(isLargeChange(1442.3, 5000)).toBe(true);
    expect(isLargeChange(32.7, 5000)).toBe(false);
    expect(changeDifferenceCents(1442.3, 5000)).toBe(72115);
  });
});

describe('merchantKey', () => {
  it('junta nome cortado pelo banco e tira número de pedido', async () => {
    const { merchantKey } = await import('./spendingPeriod');
    expect(merchantKey('MERCADO*MERCADOLIVR')).toBe('mercado mercadolivr');
    expect(merchantKey('JAE*-*PEDIDO*63685414')).toBe(merchantKey('JAE'));
    expect(merchantKey('Uber 1234567')).toBe('uber');
  });
});

describe('escopo dia a dia', () => {
  const fixedBills: Bill[] = [
    { id: 'cond', name: 'Condomínio', category: 'condominio', amount: 690, dueDay: 5, type: 'mensal', isPaid: true, month: 'Dezembro', note: '' },
    { id: 'fin', name: 'Financiamento', category: 'financiamento', amount: 692.51, dueDay: 5, type: 'parcela', isPaid: true, month: 'Dezembro', note: '', installmentCurrent: 41, installmentTotal: 48 },
  ];
  const withFixed = month('Dezembro', 2026, [tx('Mercado', 8000, '2026-12-01')], fixedBills);

  it('tira contas fixas e financiamento do total e mostra o valor delas à parte', () => {
    const daily = getSpendingPeriodView([withFixed], withFixed, 'month', 'pt-BR', TODAY, 'daily');
    const all = getSpendingPeriodView([withFixed], withFixed, 'month', 'pt-BR', TODAY, 'all');
    expect(all.totalCents).toBe(8000 + 69000 + 69251);
    expect(daily.totalCents).toBe(8000);
    expect(daily.fixedCents).toBe(69000 + 69251);
    expect(daily.categories.map((row) => row.category)).toEqual(['alimentacao']);
    expect(daily.merchants.map((row) => row.name)).toEqual(['Mercado']);
  });
});
