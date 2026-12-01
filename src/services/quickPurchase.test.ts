import { describe, expect, it } from 'vitest';
import { getMissingQuickPurchaseField, parseQuickPurchaseReply } from './quickPurchase';

describe('respostas de lançamento rápido', () => {
  it('interpreta um valor digitado diretamente após perguntar o valor', () => {
    expect(parseQuickPurchaseReply('R$ 35,90', 'amount', ['Alimentação'])).toEqual({ amount: 35.9 });
    expect(parseQuickPurchaseReply('1.234,56', 'amount', ['Alimentação'])).toEqual({ amount: 1234.56 });
  });

  it('aceita respostas curtas para nome, categoria e forma de pagamento', () => {
    expect(parseQuickPurchaseReply('Mercado do Bairro', 'name', ['Mercado'])).toEqual({ name: 'Mercado do Bairro' });
    expect(parseQuickPurchaseReply('Alimentação', 'category', ['Alimentação', 'Mercado'])).toEqual({ category: 'Alimentação' });
    expect(parseQuickPurchaseReply('Pix', 'paymentMethod', ['Alimentação'])).toEqual({ paymentMethod: 'debito_pix' });
  });

  it('pergunta pelo cartão apenas quando crédito precisa de escolha', () => {
    const purchase = { name: 'Café', amount: 20, category: 'Alimentação', paymentMethod: 'credito' };
    expect(getMissingQuickPurchaseField(purchase, 2)).toBe('card');
    expect(getMissingQuickPurchaseField(purchase, 1)).toBeNull();
  });
});
