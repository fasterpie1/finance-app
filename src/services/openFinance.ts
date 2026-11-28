import type { CreditCardTransaction } from '../types';

export type OpenFinanceCardTransactionType = 'PURCHASE' | 'INSTALLMENT' | 'REFUND' | 'PAYMENT' | 'FEE' | 'OTHER';

/** Provider-neutral transaction shape for a future Open Finance adapter. */
export interface OpenFinanceTransaction {
  providerTransactionId: string;
  providerItemId: string;
  accountId: string;
  accountName: string;
  cardLast4?: string;
  billId?: string;
  billMonth: string;
  statementTotalCents?: number;
  merchant: string;
  amountCents: number;
  date: string;
  type: OpenFinanceCardTransactionType;
  installmentCurrent: number;
  installmentTotal: number;
}

export type PendingOpenFinanceTransaction = OpenFinanceTransaction;

export function hasSameOpenFinanceTransaction(
  candidate: Pick<OpenFinanceTransaction, 'providerTransactionId'>,
  existing: Array<Pick<CreditCardTransaction, 'providerTransactionId'>>,
): boolean {
  return existing.some((transaction) => (
    transaction.providerTransactionId === candidate.providerTransactionId
  ));
}
