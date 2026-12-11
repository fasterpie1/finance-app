import { describe, expect, it } from 'vitest';
import { findDuplicateTransaction } from './transactionDuplicates';
import type { CreditCardTransaction } from '../types';

describe('duplicidade entre formatos', () => {
  const launched = [{ id: 'a', merchant: 'LEROY MERLIN', amountCents: 22119, type: 'INSTALLMENT', date: '05/11', installmentCurrent: 2, installmentTotal: 6 }] as CreditCardTransaction[];
  it('parcela lançada como "parcela" bate com a mesma linha vinda como "compra"', () => {
    expect(findDuplicateTransaction({ name: 'Leroy Merlin', amountCents: 22119, type: 'PURCHASE', date: '05/11', installmentCurrent: 2, installmentTotal: 6 }, launched)?.confidence).toBe('high');
  });
  it('data diferente em até 3 dias só bate com nome parecido', () => {
    expect(findDuplicateTransaction({ name: 'Leroy Merlin Tijuca', amountCents: 22119, type: 'PURCHASE', date: '07/11', installmentCurrent: 2, installmentTotal: 6 }, launched)?.matchedOn).toContain('name');
    expect(findDuplicateTransaction({ name: 'Outra Loja', amountCents: 22119, type: 'PURCHASE', date: '07/11', installmentCurrent: 2, installmentTotal: 6 }, launched)).toBeUndefined();
    expect(findDuplicateTransaction({ name: 'Leroy Merlin', amountCents: 22119, type: 'PURCHASE', date: '15/11', installmentCurrent: 2, installmentTotal: 6 }, launched)).toBeUndefined();
  });
});
