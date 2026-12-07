import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Bill, BudgetMonth, CreditCardTransaction } from '../types';
import { buildAssistantDataSection, buildProtocolSection, classifyAssistantIntents, resolveAssistantQuestionMonth, type AssistantUniverse } from './assistantContext';
import { buildTimeSection, findRepeatedCharges, getMonthStatus, resolveQuestionPeriod } from './assistantInsights';

const TODAY = new Date(2026, 11, 7); // 7 de dezembro de 2026

function bill(partial: Partial<Bill>): Bill {
  return { id: Math.random().toString(36).slice(2), name: 'Conta', category: 'outros', amount: 100, dueDay: 10, type: 'mensal', isPaid: true, month: 'x', note: '', ...partial };
}
function tx(merchant: string, cents: number, partial: Partial<CreditCardTransaction> = {}): CreditCardTransaction {
  return { id: Math.random().toString(36).slice(2), invoiceId: 'i', merchant, amountCents: cents, type: 'PURCHASE', owner: 'ME', ...partial };
}
function month(name: string, year: number, transactions: CreditCardTransaction[], bills: Bill[] = []): BudgetMonth {
  return { id: `${name}-${year}`, name, year, income: 8000, bills, creditCardInvoices: [{ id: `inv-${name}`, month: name, year, isPaid: true, transactions }] };
}

const set = month('Setembro', 2026, [tx('APPLE.COM/BILL', 4990, { category: 'assinatura' }), tx('Uber', 3200), tx('Academia Smart', 12900), tx('Mercado', 25000)], [bill({ name: 'Aluguel', amount: 2100 })]);
const out = month('Outubro', 2026, [tx('APPLE.COM/BILL', 4990, { category: 'assinatura' }), tx('Uber', 5100), tx('Academia Smart', 12900), tx('Loja X', 30000)], [bill({ name: 'Aluguel', amount: 2100 })]);
const nov = month('Novembro', 2026, [tx('APPLE.COM/BILL', 4990, { category: 'assinatura' }), tx('Academia Smart', 12900), tx('Restaurante', 9000), tx('Parceiro', 8000, { owner: 'THIRD_PARTY' })], [bill({ name: 'Aluguel', amount: 2100 })]);
const dez = month('Dezembro', 2026, [tx('APPLE.COM/BILL', 4990, { category: 'assinatura' }), tx('Academia Smart', 12900)]);
const jan = month('Janeiro', 2027, []);

const universe: AssistantUniverse = {
  months: [set, out, nov, dez, jan],
  cards: [],
  selectedMonth: jan, // a tela estava em janeiro, como no print
  money: (value) => `R$ ${value.toFixed(2).replace('.', ',')}`,
  categoryLabel: (category) => ({ assinatura: 'Assinatura', outros: 'Outros' } as Record<string, string>)[category] ?? category,
  categoryNames: ['Assinatura', 'Lazer', 'Outros'],
  dashboard: { totalPlanned: 0, totalPaid: 0, remaining: 0 },
};

describe('status dos meses pelo calendário', () => {
  it('novembro está encerrado em 7 de dezembro, mesmo com janeiro aberto na tela', () => {
    expect(getMonthStatus(nov, TODAY)).toBe('closed');
    expect(getMonthStatus(dez, TODAY)).toBe('current');
    expect(getMonthStatus(jan, TODAY)).toBe('future');
    expect(buildTimeSection(universe, TODAY)).toContain('Mês do calendário: Dezembro 2026');
  });
});

describe('período da pergunta', () => {
  it('entende "últimos 3 tirando dezembro meses"', () => {
    const period = resolveQuestionPeriod(universe, 'Veja meus gastos só meus dos últimos 3 tirando dezembro meses no cartão e me traga oque pode ser gasto fixo', TODAY);
    expect(period.months.map((m) => m.name)).toEqual(['Setembro', 'Outubro', 'Novembro']);
  });

  it('entende uma lista de meses', () => {
    const period = resolveQuestionPeriod(universe, 'somente compras de novembro, outubro, setembro', TODAY);
    expect(period.months.map((m) => m.name)).toEqual(['Setembro', 'Outubro', 'Novembro']);
  });

  it('"mês passado" segue o calendário, não a tela', () => {
    const period = resolveQuestionPeriod(universe, 'quanto gastei com lazer mês passado', TODAY);
    expect(period.months.map((m) => m.name)).toEqual(['Novembro']);
  });

  it('sem período usa os 3 meses encerrados mais recentes', () => {
    const period = resolveQuestionPeriod(universe, 'o que pode ser gasto fixo?', TODAY);
    expect(period.months.map((m) => m.name)).toEqual(['Setembro', 'Outubro', 'Novembro']);
  });
});

describe('compras repetidas', () => {
  it('acha assinatura e compra de valor estável, ignora terceiros e compras avulsas', () => {
    const rows = findRepeatedCharges([set, out, nov], 'card');
    const names = rows.map((row) => row.name);
    expect(names).toContain('APPLE.COM/BILL');
    expect(names).toContain('Academia Smart');
    expect(names).toContain('Uber');
    expect(names).not.toContain('Loja X');
    expect(names).not.toContain('Parceiro');
    expect(rows.find((row) => row.name === 'APPLE.COM/BILL')?.isSubscription).toBe(true);
  });
});

describe('contexto enviado à IA na pergunta do print', () => {
  beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(TODAY); });
  afterAll(() => { vi.useRealTimers(); });
  const question = 'Veja meus gastos só meus dos últimos 3 tirando dezembro meses no cartão e me traga oque pode ser gasto fixo';

  it('classifica como repetição e manda a tabela pronta, curta', () => {
    const intents = classifyAssistantIntents(question, universe);
    expect(intents).toContain('recurring');
    const text = buildAssistantDataSection(universe, resolveAssistantQuestionMonth(universe, question), false, intents, question);
    expect(text).toContain('REPETIÇÕES');
    expect(text).toContain('APPLE.COM/BILL');
    expect(text).toContain('3/3 meses');
    expect(text).not.toContain('MESES CADASTRADOS');
    expect(text.length).toBeLessThan(2200);
    expect(buildProtocolSection(universe, intents, false)).toContain('não diga que faltam dados de outros meses');
  });
});
