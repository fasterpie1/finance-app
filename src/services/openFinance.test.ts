import { describe, expect, it } from 'vitest';
import { hasSameOpenFinanceTransaction } from './openFinance';

describe('hasSameOpenFinanceTransaction', () => {
  it('detects an imported transaction from the same provider identity', () => {
    const candidate = { providerTransactionId: 'transaction-1' };
    const existing = [{ providerTransactionId: 'transaction-1' }];

    expect(hasSameOpenFinanceTransaction(candidate, existing)).toBe(true);
  });

  it('does not match transactions with a different provider identity', () => {
    const candidate = { providerTransactionId: 'transaction-2' };
    const existing = [{ providerTransactionId: 'transaction-1' }];

    expect(hasSameOpenFinanceTransaction(candidate, existing)).toBe(false);
  });
});
