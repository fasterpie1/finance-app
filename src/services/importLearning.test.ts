import { describe, expect, it } from 'vitest';
import { collectLearningSamples, learnFromSamples, learnedCategoryFor, learningKey } from './importLearning';
import type { BudgetMonth } from '../types';

describe('aprendizado da importação', () => {
  it('a chave ignora número de loja, prefixo de maquininha e caixa', () => {
    expect(learningKey('ASSAI ATACADISTA LJ294')).toBe(learningKey('Assai Atacadista Lj 31'));
    expect(learningKey('MP *AMANDADIASNAI')).toBe('amandadiasnai');
    expect(learningKey('Ifd*Arcos Dourados Com')).toBe(learningKey('IFD*ARCOS DOURADOS'));
  });

  it('uma escolha basta; empate fica com a correção mais recente', () => {
    const learned = learnFromSamples([
      { name: 'Romanaobebidas', category: 'compras' },
      { name: 'ROMANAOBEBIDAS', category: 'lazer' },
      { name: 'Utilicasa', category: 'limpeza' },
    ]);
    expect(learnedCategoryFor('Romanaobebidas', learned)).toBe('lazer');
    expect(learnedCategoryFor('UTILICASA', learned)).toBe('limpeza');
    expect(learnedCategoryFor('Loja Nova', learned)).toBeUndefined();
  });

  it('junta cartão e contas de todos os meses, sem pagamento nem estorno', () => {
    const months = [{
      name: 'Novembro', year: 2026,
      bills: [{ name: 'Academia Smart', category: 'saude' }],
      creditCardInvoices: [{ transactions: [
        { merchant: 'Petz Vila Isabel', category: 'pet', type: 'PURCHASE' },
        { merchant: 'Pagamento recebido', category: 'compras', type: 'PAYMENT' },
      ] }],
    }] as unknown as BudgetMonth[];
    const samples = collectLearningSamples(months);
    expect(samples.map((sample) => sample.name)).toEqual(['Petz Vila Isabel', 'Academia Smart']);
  });
});
