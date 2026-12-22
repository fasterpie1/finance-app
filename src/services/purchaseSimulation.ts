import type { BudgetMonth } from '../types';
import { getMonthIndex } from '../types';
import { getBillPersonalAmountCents, getCardCharges, getMonthPlannedCents, getPersonalImpactCents, isOnCreditCardBill } from './cardTransactions';

export interface SimulatedMonth {
  name: string;
  year: number;
  beforeCents: number;
  afterCents: number;
  /** A sobra veio de projeção (o mês ainda não existe no app). */
  projected: boolean;
}

function monthKey(name: string, year: number): number {
  return year * 12 + getMonthIndex(name);
}

/**
 * Sobra prevista de um mês: real se ele já existe; senão, projetada a partir do último mês que existe
 * antes dele, repetindo a entrada, as contas fixas e mensais e as parcelas que ainda não acabaram.
 */
export function projectedRemainingCents(months: BudgetMonth[], name: string, year: number): { cents: number; projected: boolean } {
  const target = monthKey(name, year);
  // Mês criado mas vazio (sem entrada e sem contas) ainda não diz nada: vale a projeção.
  const filled = months.filter((m) => m.income > 0 || m.bills.length > 0);
  const existing = filled.find((m) => monthKey(m.name, m.year) === target);
  if (existing) {
    return { cents: Math.round(existing.income * 100) - getMonthPlannedCents(existing.bills, existing.creditCardInvoices ?? []), projected: false };
  }
  const base = [...filled]
    .filter((m) => monthKey(m.name, m.year) < target)
    .sort((a, b) => monthKey(b.name, b.year) - monthKey(a.name, a.year))[0];
  if (!base) return { cents: 0, projected: true };
  const k = target - monthKey(base.name, base.year);
  const continues = (cur?: number, total?: number) => (cur ?? 0) > 0 && (cur ?? 0) + k <= (total ?? 0);
  const { pendingBills } = getCardCharges(base.creditCardInvoices ?? [], base.bills);
  const pendingIds = new Set(pendingBills.map((b) => b.id));
  let planned = 0;
  base.bills.forEach((bill) => {
    // Conta do cartão que já casou com um lançamento da fatura é contada pela fatura, logo abaixo.
    if (isOnCreditCardBill(bill) && !pendingIds.has(bill.id)) return;
    if (bill.type === 'parcela') {
      if (continues(bill.installmentCurrent, bill.installmentTotal)) planned += getBillPersonalAmountCents(bill);
      return;
    }
    if (bill.type === 'fixa' || bill.type === 'mensal') planned += getBillPersonalAmountCents(bill);
  });
  // Parcelas de cartão que ainda vão cair nesse mês.
  (base.creditCardInvoices ?? []).forEach((invoice) => invoice.transactions.forEach((tx) => {
    if ((tx.installmentTotal ?? 0) > 1 && continues(tx.installmentCurrent, tx.installmentTotal)) planned += Math.max(0, getPersonalImpactCents(tx));
  }));
  return { cents: Math.round(base.income * 100) - planned, projected: true };
}

/** Efeito de uma compra (minha parte por parcela) na sobra de cada mês em que ela cai. */
export function simulatePurchase(
  months: BudgetMonth[],
  affected: Array<{ name: string; year: number }>,
  personalCentsPerMonth: number,
): SimulatedMonth[] {
  return affected.map(({ name, year }) => {
    const { cents, projected } = projectedRemainingCents(months, name, year);
    return { name, year, beforeCents: cents, afterCents: cents - personalCentsPerMonth, projected };
  });
}
