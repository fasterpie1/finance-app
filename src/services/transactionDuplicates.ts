import type { CreditCardTransaction } from '../types';
import { learningKey } from './importLearning';

export type DuplicateConfidence = 'high' | 'possible';

/** O que bateu, para a tela dizer "mesmo valor e mesmo dia" em vez de só "possível duplicado". */
export type DuplicateField = 'amount' | 'installment' | 'date' | 'card' | 'name';

export interface DuplicateMatch {
  confidence: DuplicateConfidence;
  transaction: CreditCardTransaction;
  matchedOn: DuplicateField[];
}

interface DuplicateCandidate {
  amountCents: number;
  /** Nome da compra: ajuda a reconhecer a mesma compra quando o dia muda entre CSV, PDF e print. */
  name?: string;
  type: CreditCardTransaction['type'];
  date?: string;
  cardLast4?: string;
  installmentCurrent?: number;
  installmentTotal?: number;
}

function normalize(value?: string): string | undefined {
  const normalized = value?.trim().toLowerCase();
  return normalized || undefined;
}

/** Compra parcelada vem como "compra" num formato e como "parcela" em outro: é o mesmo lançamento. */
function sameKind(a: CreditCardTransaction['type'], b: CreditCardTransaction['type']): boolean {
  const purchase = (type: CreditCardTransaction['type']) => type === 'PURCHASE' || type === 'INSTALLMENT';
  return a === b || (purchase(a) && purchase(b));
}

/** Dia do ano aproximado de "DD/MM" (o ano não vem na fatura). */
function dayOfYear(date?: string): number | undefined {
  const match = date?.match(/^\s*(\d{1,2})\/(\d{1,2})/);
  if (!match) return undefined;
  return (Number(match[2]) - 1) * 31 + Number(match[1]);
}

function similarNames(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const left = new Set(learningKey(a).split(' ').filter((token) => token.length >= 4));
  return learningKey(b).split(' ').some((token) => token.length >= 4 && left.has(token));
}

/**
 * Procura no que já foi lançado a mesma compra. Mesmo valor, parcela e cartão são obrigatórios.
 * O dia precisa ser igual — ou, se a outra exportação usou a data de lançamento em vez da data da
 * compra, até 3 dias de diferença com o nome parecido. Entre várias, fica a mais certa.
 */
export function findDuplicateTransaction(candidate: DuplicateCandidate, existing: CreditCardTransaction[]): DuplicateMatch | undefined {
  let best: { match: DuplicateMatch; score: number } | undefined;
  existing.forEach((transaction) => {
    if (transaction.amountCents !== candidate.amountCents || !sameKind(transaction.type, candidate.type)) return;
    if ((transaction.installmentCurrent ?? 1) !== (candidate.installmentCurrent ?? 1)) return;
    if ((transaction.installmentTotal ?? 1) !== (candidate.installmentTotal ?? 1)) return;

    const candidateDate = normalize(candidate.date);
    const transactionDate = normalize(transaction.date);
    const candidateCard = normalize(candidate.cardLast4);
    const transactionCard = normalize(transaction.cardLast4);
    if (candidateCard && transactionCard && candidateCard !== transactionCard) return;
    const nameMatches = similarNames(candidate.name, transaction.merchant);
    const bothDates = Boolean(candidateDate && transactionDate);
    const sameDay = bothDates && candidateDate === transactionDate;
    if (bothDates && !sameDay) {
      const gap = Math.abs((dayOfYear(candidateDate) ?? 999) - (dayOfYear(transactionDate) ?? -999));
      if (!(nameMatches && gap <= 3)) return;
    }

    const hasIdentity = sameDay || Boolean(candidateCard && transactionCard);
    const confidence: DuplicateConfidence = hasIdentity ? 'high' : 'possible';
    const matchedOn: DuplicateField[] = ['amount'];
    if (sameDay) matchedOn.push('date');
    if (candidateCard && transactionCard) matchedOn.push('card');
    if ((candidate.installmentTotal ?? 1) > 1) matchedOn.push('installment');
    if (nameMatches) matchedOn.push('name');
    const score = (sameDay ? 4 : 0) + (nameMatches ? 2 : 0) + (candidateCard && transactionCard ? 1 : 0);
    if (!best || score > best.score) best = { match: { confidence, transaction, matchedOn }, score };
  });
  return best?.match;
}
