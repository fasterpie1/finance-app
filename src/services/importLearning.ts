import { getMonthIndex, type BudgetMonth, type CategoryId } from '../types';
import { normalizeChargeName } from './recurringCharges';
import { readUserStorage, writeUserStorage } from './userStorage';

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

/**
 * Junta lançamentos de cartão e contas, do mês mais antigo ao mais recente. Meses futuros ficam de
 * fora: lá só existem parcelas projetadas, que repetem a categoria antiga e apagariam a correção
 * que a pessoa acabou de fazer.
 */
export function collectLearningSamples(months: BudgetMonth[], now = new Date()): LearningSample[] {
  const samples: LearningSample[] = [];
  const nowKey = now.getFullYear() * 12 + now.getMonth();
  const ordered = months
    .map((month) => ({ month, key: Number(month.year) * 12 + getMonthIndex(month.name) }))
    .filter(({ key }) => Number.isFinite(key) && key <= nowKey)
    .sort((a, b) => a.key - b.key)
    .map(({ month }) => month);
  ordered.forEach((month) => {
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
 * Uma escolha já basta para aprender, e a última escolha manda: se a pessoa corrigiu "Decolar" de
 * Transporte para Viagem, a correção vale daqui em diante, mesmo que antes houvesse mais Transporte.
 */
export function learnFromSamples(samples: LearningSample[]): Map<string, CategoryId> {
  const learned = new Map<string, CategoryId>();
  samples.forEach((sample) => {
    const key = learningKey(sample.name);
    if (key.length < 3) return;
    learned.delete(key);
    learned.set(key, sample.category);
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

/**
 * Correções que a pessoa fez na revisão da importação ("isto é Viagem, não Transporte"). Valem mais
 * que tudo: o histórico pode ter categoria que a IA escolheu sozinha no passado, a correção não.
 */
const CORRECTIONS_KEY = 'financa_import_corrections_v1';
const MAX_CORRECTIONS = 400;

export function readImportCorrections(userId: string | null): Map<string, CategoryId> {
  try {
    const raw = readUserStorage(userId, CORRECTIONS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return new Map();
    return new Map(parsed.filter((entry): entry is [string, string] => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string'));
  } catch {
    return new Map();
  }
}

export function saveImportCorrections(userId: string | null, corrections: Array<{ name: string; category: CategoryId }>): void {
  if (corrections.length === 0) return;
  const current = readImportCorrections(userId);
  corrections.forEach(({ name, category }) => {
    const key = learningKey(name);
    if (key.length < 3) return;
    current.delete(key);
    current.set(key, category);
  });
  writeUserStorage(userId, CORRECTIONS_KEY, JSON.stringify([...current.entries()].slice(-MAX_CORRECTIONS)));
}
