import type { BudgetMonth, CategoryId } from '../types';
import { normalizeChargeName } from './recurringCharges';

/**
 * Aprendizado da importação: cada compra que a pessoa já lançou (e a categoria que ela deixou,
 * inclusive as que corrigiu na revisão) ensina o leitor. Na próxima fatura — de qualquer banco,
 * CSV, PDF ou print — o mesmo estabelecimento já chega com a categoria dela, sem gastar IA.
 */
export interface LearningSample {
  name: string;
  category: CategoryId;
}

/** Palavras que não identificam o estabelecimento: prefixos de maquininha e de pagamento. */
const NOISE_TOKENS = new Set(['mp', 'ifd', 'pag', 'pg', 'pagseguro', 'sumup', 'stone', 'cielo', 'ec', 'dl', 'infpay', 'parcela', 'parc', 'nupay', 'loja', 'lj', 'filial']);

/**
 * Chave do estabelecimento, igual entre bancos e meses: "ASSAI ATACADISTA LJ294" e
 * "Assai Atacadista Lj 31" viram "assai atacadista"; "MP *AMANDADIASNAI" vira "amandadiasnai".
 */
export function learningKey(name: string): string {
  const tokens = normalizeChargeName(name)
    .split(' ')
    .filter((token) => token && !/\d/.test(token) && !NOISE_TOKENS.has(token));
  return tokens.slice(0, 4).join(' ');
}

/** Junta lançamentos de cartão e contas de todos os meses, do mais antigo ao mais recente. */
export function collectLearningSamples(months: BudgetMonth[]): LearningSample[] {
  const samples: LearningSample[] = [];
  months.forEach((month) => {
    (month.creditCardInvoices ?? []).forEach((invoice) => {
      invoice.transactions.forEach((transaction) => {
        if (!transaction.category || transaction.type === 'PAYMENT' || transaction.type === 'REFUND' || transaction.type === 'FEE') return;
        samples.push({ name: transaction.merchant, category: transaction.category });
      });
    });
    (month.bills ?? []).forEach((bill) => {
      if (bill.name && bill.category) samples.push({ name: bill.name, category: bill.category });
    });
  });
  return samples;
}

/**
 * Uma escolha já basta para aprender. Havendo mais de uma categoria para o mesmo lugar, ganha a
 * mais usada; empate fica com a mais recente (a correção que a pessoa fez por último).
 */
export function learnFromSamples(samples: LearningSample[]): Map<string, CategoryId> {
  const votes = new Map<string, Map<CategoryId, { count: number; last: number }>>();
  samples.forEach((sample, order) => {
    const key = learningKey(sample.name);
    if (key.length < 3) return;
    const byCategory = votes.get(key) ?? new Map<CategoryId, { count: number; last: number }>();
    const current = byCategory.get(sample.category) ?? { count: 0, last: -1 };
    byCategory.set(sample.category, { count: current.count + 1, last: order });
    votes.set(key, byCategory);
  });
  const learned = new Map<string, CategoryId>();
  votes.forEach((byCategory, key) => {
    let best: CategoryId | null = null;
    let bestScore = { count: -1, last: -1 };
    byCategory.forEach((score, category) => {
      if (score.count > bestScore.count || (score.count === bestScore.count && score.last > bestScore.last)) {
        best = category;
        bestScore = score;
      }
    });
    if (best) learned.set(key, best);
  });
  return learned;
}

export function learnedCategoryFor(name: string, learned: Map<string, CategoryId> | undefined): CategoryId | undefined {
  if (!learned || learned.size === 0) return undefined;
  const key = learningKey(name);
  return key.length >= 3 ? learned.get(key) : undefined;
}

/** Exemplos do próprio usuário para a IA imitar o jeito dele de classificar (poucos, para gastar pouco). */
export function learningExamples(learned: Map<string, CategoryId> | undefined, limit = 30): string {
  if (!learned || learned.size === 0) return '';
  const entries = [...learned.entries()].slice(-limit);
  return entries.map(([key, category]) => `${key} = ${category}`).join('; ');
}
