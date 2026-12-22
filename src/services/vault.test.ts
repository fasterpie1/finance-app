import { describe, expect, it } from 'vitest';
import type { BudgetMonth, Bill } from '../types';
import { emptyVault, estimateInvestment, irRate, monthDepositsCents, projectionSeries, readVault, reservedCents, writeVault, type FinanceVault } from './vault';
import { getSalaryForecast, nthBusinessDay } from './salaryForecast';
import { projectedRemainingCents, simulatePurchase } from './purchaseSimulation';
import { getLimitPace } from './spendingInsights';

const bill = (over: Partial<Bill>): Bill => ({ id: Math.random().toString(36), name: 'Conta', category: 'outros', amount: 100, dueDay: 10, type: 'fixa', isPaid: false, month: 'Dezembro', note: '', ...over });
const month = (over: Partial<BudgetMonth>): BudgetMonth => ({ id: 'dez', name: 'Dezembro', year: 2026, income: 9500, bills: [], ...over });

describe('cofre', () => {
  it('lê a cópia mais nova e grava em todos os meses', () => {
    const a = { ...emptyVault(), updatedAt: '2026-12-01T00:00:00.000Z', cdiAnnualPct: 12 };
    const b = { ...emptyVault(), updatedAt: '2026-12-02T00:00:00.000Z', cdiAnnualPct: 14 };
    const months = [{ ...month({ id: 'n' }), vault: a }, { ...month({ id: 'd' }), vault: b }] as BudgetMonth[];
    expect(readVault(months).cdiAnnualPct).toBe(14);
    const written = writeVault(months, { ...b, cdiAnnualPct: 13 }, new Date('2026-12-03T00:00:00Z'));
    expect(written.every((m) => (m as BudgetMonth & { vault: FinanceVault }).vault.cdiAnnualPct === 13)).toBe(true);
    expect(readVault([month({})]).boxes).toEqual([]);
  });

  it('reserva a maior entre meta e caixinhas, sem somar as duas', () => {
    expect(reservedCents(100000, 80000)).toBe(100000);
    expect(reservedCents(0, 80000)).toBe(80000);
    const vault: FinanceVault = { ...emptyVault(), deposits: [
      { id: '1', boxId: 'r', amountCents: 80000, monthId: 'dez', date: '2026-12-22' },
      { id: '2', boxId: 'r', amountCents: -20000, monthId: 'dez', date: '2026-12-23' },
      { id: '3', boxId: 'r', amountCents: 50000, monthId: 'nov', date: '2026-11-20' },
    ] };
    expect(monthDepositsCents(vault, 'dez')).toBe(60000);
  });
});

describe('rendimento do CDB', () => {
  it('IR regressivo', () => {
    expect(irRate(10)).toBe(0.225);
    expect(irRate(181)).toBe(0.2);
    expect(irRate(400)).toBe(0.175);
    expect(irRate(800)).toBe(0.15);
  });

  it('bate com a conta feita à mão para R$ 800 a 101% do CDI de 13,65%', () => {
    const inv = { id: 'x', label: 'Reserva', amountCents: 80000, date: '2026-12-22', cdiPct: 101, kind: 'liquidez' as const };
    const e = estimateInvestment(inv, 13.65, new Date(2026, 11, 22));
    expect(e.earnedGrossCents).toBe(0);
    // 800 × 1,137865^(30/365) − 800 ≈ 8,51; menos 22,5% de IR ≈ 6,60
    expect(e.nextMonthGrossCents).toBeGreaterThan(840);
    expect(e.nextMonthGrossCents).toBeLessThan(860);
    expect(e.nextMonthNetCents).toBe(Math.round(e.nextMonthGrossCents * 0.775));
    // 12 meses: 800 × 0,137865 = 110,29 bruto; IR de 17,5% (365 dias)
    expect(e.next12GrossCents).toBe(11029);
    expect(e.next12NetCents).toBe(Math.round(11029 * 0.825));
    expect(e.iofUntil).toBe('2027-01-21');
    expect(e.irDropsOn).toBe('2027-06-21');
  });

  it('série mês a mês começa no valor de hoje e cresce', () => {
    const inv = { id: 'x', label: 'R', amountCents: 320000, date: '2026-11-05', cdiPct: 101, kind: 'liquidez' as const };
    const [series] = projectionSeries([inv], 13.65, new Date(2026, 11, 22));
    expect(series.values).toHaveLength(13);
    expect(series.values[0]).toBeGreaterThan(320000);
    expect(series.values[12]).toBeGreaterThan(series.values[11]);
  });
});

describe('até o salário', () => {
  it('5º dia útil de janeiro de 2027 é dia 7', () => {
    expect(nthBusinessDay(2027, 0, 5)).toBe(7);
  });

  it('parte da sobra, tira o guardado e as contas que repetem antes do salário', () => {
    const dez = month({ bills: [
      bill({ name: 'Financiamento', category: 'financiamento', dueDay: 2, amount: 692.51, type: 'parcela', installmentCurrent: 41, installmentTotal: 48 }),
      bill({ name: 'Sofá', dueDay: 3, amount: 399, type: 'parcela', installmentCurrent: 5, installmentTotal: 6 }),
      bill({ name: 'Aluguel', dueDay: 26, amount: 1800, type: 'fixa' }),
      bill({ name: 'Internet', dueDay: 4, amount: 120, type: 'mensal' }),
    ], creditCardDueDay: 3, incomeSources: [{ id: 's', label: 'Salário', amount: 9500, payDay: 5 }] });
    const f = getSalaryForecast([dez], dez, 439781, 80000);
    expect(f.payDay).toBe(5);
    expect(f.items.map((i) => i.label)).toEqual(['Financiamento (parcela 42/48)', 'Fatura do cartão (parcelas e fixas)', 'Internet']);
    expect(f.lowestCents).toBe(439781 - 80000 - 69251 - 39900 - 12000);
    expect(f.cardNotCounted).toBe(true);
    expect(f.lowestDay).toBe(4);
  });

  it('mês seguinte vazio ainda usa a projeção', () => {
    const dez = month({ bills: [bill({ name: 'Wellhub', dueDay: 1, amount: 137.5, type: 'mensal' })] });
    const jan = month({ id: 'jan', name: 'Janeiro', year: 2027, bills: [] });
    const f = getSalaryForecast([dez, jan], dez, -164474, 0);
    expect(f.nextMonthExists).toBe(false);
    expect(f.lowestCents).toBe(-164474 - 13750);
  });

  it('usa o mês seguinte quando ele já existe', () => {
    const dez = month({});
    const jan = month({ id: 'jan', name: 'Janeiro', year: 2027, bills: [bill({ name: 'Luz', dueDay: 3, amount: 200 })], incomeSources: [{ id: 's', label: 'Salário', amount: 9500, payDay: 6 }] });
    const f = getSalaryForecast([dez, jan], dez, 100000, 0);
    expect(f.nextMonthExists).toBe(true);
    expect(f.payDay).toBe(6);
    expect(f.lowestCents).toBe(80000);
  });
});

describe('só simular', () => {
  it('projeta meses que ainda não existem e aplica a parcela', () => {
    const dez = month({ bills: [
      bill({ amount: 1000, type: 'fixa' }),
      bill({ amount: 300, type: 'parcela', installmentCurrent: 5, installmentTotal: 6 }),
    ] });
    expect(projectedRemainingCents([dez], 'Janeiro', 2027)).toEqual({ cents: 950000 - 100000 - 30000, projected: true });
    expect(projectedRemainingCents([dez], 'Fevereiro', 2027).cents).toBe(950000 - 100000);
    const sim = simulatePurchase([dez], [{ name: 'Dezembro', year: 2026 }, { name: 'Janeiro', year: 2027 }], 30000);
    expect(sim[0]).toMatchObject({ beforeCents: 950000 - 130000, afterCents: 950000 - 160000, projected: false });
    expect(sim[1].projected).toBe(true);
    // Janeiro criado mas vazio continua sendo projeção.
    const janVazio = month({ id: 'jan', name: 'Janeiro', year: 2027, income: 0, bills: [] });
    expect(projectedRemainingCents([dez, janVazio], 'Janeiro', 2027)).toEqual({ cents: 950000 - 100000 - 30000, projected: true });
  });
});

describe('ritmo do limite', () => {
  it('acima do ritmo, no ritmo e passou do teto', () => {
    expect(getLimitPace(25000, 30000, 22, 31).status).toBe('ahead');
    expect(getLimitPace(15000, 30000, 22, 31).status).toBe('on');
    expect(getLimitPace(31000, 30000, 22, 31).status).toBe('over');
    expect(getLimitPace(15000, 30000, 22, 31).perDayCents).toBe(Math.floor(15000 / 10));
  });
});
