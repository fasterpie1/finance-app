import type { CategoryId, CreditCardTransaction } from '../types';

/** A compra que um estorno devolve: na própria fatura ou numa já lançada. */
export interface RefundLink {
  name: string;
  date?: string;
  /** true quando a compra original já estava lançada (fatura de outro mês, por exemplo). */
  launched: boolean;
}

interface PairableLine {
  name: string;
  amount: number;
  type: CreditCardTransaction['type'];
  date?: string;
  category: CategoryId;
}

const FILLER = new Set(['estorno', 'credito', 'confianca', 'reversao', 'compra', 'devolucao', 'cancelamento', 'reembolso', 'ajuste', 'parcela']);

function tokens(name: string): Set<string> {
  return new Set(name.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]+/g, ' ')
    .split(' ').filter((token) => token.length >= 4 && !FILLER.has(token)));
}

function sharedTokens(a: string, b: string): number {
  const left = tokens(a);
  let count = 0;
  tokens(b).forEach((token) => { if (left.has(token)) count += 1; });
  return count;
}

function dayOfYear(date?: string): number | undefined {
  const match = date?.match(/^\s*(\d{1,2})\/(\d{1,2})/);
  return match ? (Number(match[2]) - 1) * 31 + Number(match[1]) : undefined;
}

/**
 * Casa cada estorno com a compra de mesmo valor que ele devolve: primeiro na própria fatura, depois
 * no que já foi lançado. Nome parecido e data mais próxima (antes do estorno) desempatam. Cada
 * compra só é devolvida uma vez. O estorno herda a categoria da compra, para o gráfico daquela
 * categoria descer junto.
 */
export function pairRefunds<T extends PairableLine>(
  lines: T[],
  launched: CreditCardTransaction[],
): Array<T & { refundOf?: RefundLink }> {
  const usedInFile = new Set<number>();
  const usedLaunched = new Set<string>();
  const isPurchase = (type: CreditCardTransaction['type']) => type === 'PURCHASE' || type === 'INSTALLMENT';
  return lines.map((line) => {
    if (line.type !== 'REFUND') return line;
    const cents = Math.round(line.amount * 100);
    const refundDay = dayOfYear(line.date) ?? 999;
    const rank = (name: string, date?: string) => {
      const day = dayOfYear(date);
      const distance = day === undefined ? 400 : day <= refundDay ? refundDay - day : 400 + day - refundDay;
      return sharedTokens(line.name, name) * 1000 - distance;
    };
    let bestIndex = -1;
    let bestScore = -Infinity;
    lines.forEach((candidate, index) => {
      if (usedInFile.has(index) || !isPurchase(candidate.type) || Math.round(candidate.amount * 100) !== cents) return;
      const score = rank(candidate.name, candidate.date);
      if (score > bestScore) { bestScore = score; bestIndex = index; }
    });
    if (bestIndex >= 0) {
      usedInFile.add(bestIndex);
      const original = lines[bestIndex];
      return { ...line, category: original.category, refundOf: { name: original.name, date: original.date, launched: false } };
    }
    let bestLaunched: CreditCardTransaction | undefined;
    bestScore = -Infinity;
    launched.forEach((transaction) => {
      if (usedLaunched.has(transaction.id) || !isPurchase(transaction.type) || transaction.amountCents !== cents) return;
      const score = rank(transaction.merchant, transaction.date);
      if (score > bestScore) { bestScore = score; bestLaunched = transaction; }
    });
    if (bestLaunched) {
      usedLaunched.add(bestLaunched.id);
      return { ...line, category: bestLaunched.category ?? line.category, refundOf: { name: bestLaunched.merchant, date: bestLaunched.date, launched: true } };
    }
    return line;
  });
}
