import { describe, expect, it } from 'vitest';
import { pairRefunds } from './refundPairing';
import type { CreditCardTransaction } from '../types';

const line = (name: string, amount: number, type: CreditCardTransaction['type'], date: string, category = 'compras') => ({ name, amount, type, date, category });

describe('estorno casado com a compra', () => {
  it('casa com a compra de mesmo valor na fatura, preferindo nome parecido, e herda a categoria', () => {
    const result = pairRefunds([
      line('Netflix.Com', 44.9, 'PURCHASE', '16/11', 'assinatura'),
      line('Loja Qualquer', 44.9, 'PURCHASE', '17/11'),
      line('Estorno Netflix', 44.9, 'REFUND', '20/11'),
    ], []);
    expect(result[2].refundOf).toEqual({ name: 'Netflix.Com', date: '16/11', launched: false });
    expect(result[2].category).toBe('assinatura');
  });

  it('cada compra é devolvida uma vez só; sem par na fatura procura no que já foi lançado', () => {
    const launched = [{ id: 't1', merchant: 'Zara Shopping', amountCents: 12000, type: 'PURCHASE', date: '02/10', category: 'compras' }] as CreditCardTransaction[];
    const result = pairRefunds([
      line('App *Dis00b0y', 39, 'PURCHASE', '24/11'),
      line('Crédito de Confiança de "App *Dis00b0y"', 39, 'REFUND', '24/11'),
      line('Estorno de "App *Dis00b0y" (Disney+)', 39, 'REFUND', '30/11'),
      line('Estorno Zara', 120, 'REFUND', '05/11'),
    ], launched);
    expect(result[1].refundOf?.name).toBe('App *Dis00b0y');
    expect(result[2].refundOf).toBeUndefined();
    expect(result[3].refundOf).toEqual({ name: 'Zara Shopping', date: '02/10', launched: true });
  });
});
