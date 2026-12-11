import type { Bill, BudgetMonth, CreditCardInvoice, CreditCardTransaction, ExpenseOwner, ThirdPartyShare } from '../types';
import type { DuplicateField, DuplicateMatch } from './transactionDuplicates';

/** A tela tem que dizer com qual lançamento a linha bate, não só avisar "possível duplicado". */
const DUPLICATE_FIELD_LABEL_KEY: Record<DuplicateField, string> = {
  amount: 'dupFieldAmount',
  date: 'dupFieldDate',
  card: 'dupFieldCard',
  installment: 'dupFieldInstallment',
  name: 'dupFieldName',
};

/** "QUADRADO DE RIO · R$ 12,00 · 08/10 — coincidem valor e dia" */
export function describeDuplicateMatch(
  match: DuplicateMatch,
  formatMoney: (amount: number) => string,
  t: (key: string) => string,
): string {
  const found = match.transaction;
  const details = [found.merchant?.trim(), formatMoney(centsToAmount(found.amountCents)), found.date].filter(Boolean).join(' · ');
  return `${details} — ${t('duplicateMatches')} ${match.matchedOn.map((field) => t(DUPLICATE_FIELD_LABEL_KEY[field])).join(', ')}`;
}

export function centsToAmount(cents: number): number {
  return cents / 100;
}

export function amountToCents(amount: number): number {
  return Math.round(amount * 100);
}

export function isValidThirdPartyNames(names: string[]): boolean {
  if (names.length === 0) return false;
  const cleaned = names.map((name) => name.trim());
  return cleaned.every((name) => name.length > 0 && name.length <= 120)
    && new Set(cleaned.map((name) => name.toLocaleLowerCase())).size === cleaned.length;
}

export function isValidThirdPartyAllocation(
  totalCents: number,
  names: string[],
  shares: ThirdPartyShare[],
): boolean {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0
    || !isValidThirdPartyNames(names) || !Array.isArray(shares) || shares.length !== names.length
    || shares.some((share) => !share || typeof share.personName !== 'string')) return false;
  const expectedNames = names.map((name) => name.trim().toLocaleLowerCase());
  const actualNames = shares.map((share) => share.personName.trim().toLocaleLowerCase());
  if (actualNames.some((name, index) => name !== expectedNames[index])) return false;
  if (shares.some((share) => !Number.isSafeInteger(share.amountCents) || share.amountCents <= 0)) return false;
  const sharedCents = shares.reduce((sum, share) => sum + share.amountCents, 0);
  return Number.isSafeInteger(sharedCents) && sharedCents <= totalCents;
}

export function splitAmountByShares(
  totalCents: number,
  names: string[],
  amountsCents: number[],
): { personalAmountCents: number; thirdPartyShares: ThirdPartyShare[] } | undefined {
  if (amountsCents.length !== names.length) return undefined;
  const thirdPartyShares = names.map((personName, index) => ({
    personName: personName.trim(),
    amountCents: amountsCents[index],
  }));
  if (!isValidThirdPartyAllocation(totalCents, names, thirdPartyShares)) return undefined;
  const sharedCents = thirdPartyShares.reduce((sum, share) => sum + share.amountCents, 0);
  return { personalAmountCents: totalCents - sharedCents, thirdPartyShares };
}

/** Percentages use hundredths of a percent; whole-cent rounding stays with the titular. */
export function splitAmountByPercentages(
  totalCents: number,
  names: string[],
  percentagesHundredths: number[],
): { personalAmountCents: number; thirdPartyShares: ThirdPartyShare[] } | undefined {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0
    || !isValidThirdPartyNames(names) || percentagesHundredths.length !== names.length
    || percentagesHundredths.some((value) => !Number.isSafeInteger(value) || value <= 0 || value > 10000)) return undefined;
  const percentageTotal = percentagesHundredths.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(percentageTotal) || percentageTotal > 10000) return undefined;
  const thirdPartyShares = names.map((personName, index) => ({
    personName: personName.trim(),
    amountCents: Number((BigInt(totalCents) * BigInt(percentagesHundredths[index])) / 10000n),
  }));
  if (!isValidThirdPartyAllocation(totalCents, names, thirdPartyShares)) return undefined;
  const sharedCents = thirdPartyShares.reduce((sum, share) => sum + share.amountCents, 0);
  return { personalAmountCents: totalCents - sharedCents, thirdPartyShares };
}

export function getKnownThirdPartyNames(months: BudgetMonth[]): string[] {
  const names: string[] = [];
  const add = (value: string | undefined) => {
    const name = value?.trim();
    if (!name || name.length > 120 || names.some((existing) => existing.toLocaleLowerCase() === name.toLocaleLowerCase())) return;
    names.push(name);
  };
  months.forEach((month) => {
    month.bills.forEach((bill) => {
      bill.thirdPartyNames?.forEach(add);
      bill.thirdPartyShares?.forEach((share) => add(share.personName));
    });
    month.creditCardInvoices?.forEach((invoice) => invoice.transactions.forEach((transaction) => {
      add(transaction.thirdPartyName);
      transaction.thirdPartyShares?.forEach((share) => add(share.personName));
    }));
    month.reimbursementReceipts?.forEach((receipt) => add(receipt.personName));
  });
  return names.sort((first, second) => first.localeCompare(second));
}

export function getBillThirdPartyShares(bill: Bill): ThirdPartyShare[] {
  const names = bill.thirdPartyNames ?? bill.thirdPartyShares?.map((share) => share.personName);
  const totalCents = amountToCents(bill.amount);
  if (!Array.isArray(names) || !names.every((name) => typeof name === 'string')
    || !isValidThirdPartyNames(names) || !Number.isFinite(bill.amount) || bill.amount <= 0) return [];
  if (bill.thirdPartySplitMode === 'custom' && bill.thirdPartyShares
    && isValidThirdPartyAllocation(totalCents, names, bill.thirdPartyShares)) {
    return bill.thirdPartyShares.map((share) => ({ ...share, personName: share.personName.trim() }));
  }
  return splitAmountEqually(totalCents, names).thirdPartyShares;
}

export function getBillPersonalAmountCents(bill: Bill): number {
  const thirdPartyCents = getBillThirdPartyShares(bill)
    .reduce((total, share) => total + share.amountCents, 0);
  return amountToCents(bill.amount) - thirdPartyCents;
}

export function applyCardBillSplit(
  transaction: CreditCardTransaction,
  bill: Bill | undefined,
): CreditCardTransaction {
  const shares = bill ? getBillThirdPartyShares(bill) : [];
  if (!bill || shares.length === 0) return transaction;
  return {
    ...transaction,
    owner: 'SHARED',
    personalAmountCents: getBillPersonalAmountCents(bill),
    thirdPartyName: shares[0]?.personName,
    thirdPartyShares: shares,
    thirdPartySplitMode: bill.thirdPartySplitMode ?? 'equal',
  };
}

/** Rateio igual em centavos; qualquer sobra fica na parte do titular do cartão. */
export function splitAmountEqually(totalCents: number, names: string[]): {
  personalAmountCents: number;
  thirdPartyShares: ThirdPartyShare[];
} {
  const people = names.map((name) => name.trim()).filter(Boolean);
  const participantCount = people.length + 1;
  const shareCents = Math.floor(Math.max(0, totalCents) / participantCount);
  const remainderCents = Math.max(0, totalCents) % participantCount;
  return {
    personalAmountCents: shareCents + remainderCents,
    thirdPartyShares: people.map((personName) => ({ personName, amountCents: shareCents })),
  };
}

export function getPersonalImpactCents(transaction: CreditCardTransaction): number {
  if (transaction.type === 'PAYMENT') return 0;

  const sign = transaction.type === 'REFUND' ? -1 : 1;
  if (transaction.owner === 'THIRD_PARTY' || transaction.owner === 'UNCLASSIFIED') return 0;
  if (transaction.owner === 'SHARED') return sign * Math.max(0, transaction.personalAmountCents ?? 0);
  return sign * transaction.amountCents;
}

/** Quanto do lançamento o outro tem que devolver. Na compartilhada é o resto depois
 *  da minha parte; sem isso a compra dividida não pertenceria a ninguém na quebra da fatura. */
export function getThirdPartyImpactCents(transaction: CreditCardTransaction): number {
  if (transaction.type === 'PAYMENT') return 0;
  if (transaction.owner !== 'THIRD_PARTY' && transaction.owner !== 'SHARED') return 0;
  const sign = transaction.type === 'REFUND' ? -1 : 1;
  if (transaction.thirdPartyShares) {
    return sign * getThirdPartyShares(transaction).reduce((total, share) => total + share.amountCents, 0);
  }
  if (transaction.owner === 'THIRD_PARTY') return sign * transaction.amountCents;
  if (transaction.owner === 'SHARED') return sign * Math.max(0, transaction.amountCents - (transaction.personalAmountCents ?? 0));
  return 0;
}

/** Alocações nominadas de um lançamento, com fallback para os registros antigos de uma pessoa. */
export function getThirdPartyShares(transaction: CreditCardTransaction): ThirdPartyShare[] {
  if (transaction.owner !== 'THIRD_PARTY' && transaction.owner !== 'SHARED') return [];
  if (transaction.thirdPartyShares) {
    return transaction.thirdPartyShares.filter((share) => (
      typeof share.personName === 'string'
      && share.personName.trim().length > 0
      && Number.isSafeInteger(share.amountCents)
      && share.amountCents > 0
    )).map((share) => ({ ...share, personName: share.personName.trim() }));
  }
  const personName = transaction.thirdPartyName?.trim();
  if (!personName) return [];
  const amountCents = transaction.owner === 'THIRD_PARTY'
    ? transaction.amountCents
    : Math.max(0, transaction.amountCents - (transaction.personalAmountCents ?? 0));
  return amountCents > 0 ? [{ personName, amountCents }] : [];
}

export function getThirdPartyImpactForPersonCents(transaction: CreditCardTransaction, personName: string): number {
  if (transaction.type === 'PAYMENT') return 0;
  const key = personName.trim().toLocaleLowerCase();
  if (!key) return 0;
  const sign = transaction.type === 'REFUND' ? -1 : 1;
  return sign * getThirdPartyShares(transaction)
    .filter((share) => share.personName.toLocaleLowerCase() === key)
    .reduce((total, share) => total + share.amountCents, 0);
}

/** O bruto do lançamento na fatura — o que o banco cobra, sem separar quem paga. Serve para a
 *  IA poder dizer "R$ 2.141,79 em compras, dos quais R$ 198,57 são meus" em vez de chamar de
 *  zero o que é de terceiro. */
export function getChargeImpactCents(transaction: CreditCardTransaction): number {
  if (transaction.type === 'PAYMENT') return 0;
  const sign = transaction.type === 'REFUND' ? -1 : 1;
  return sign * transaction.amountCents;
}

export function getInvoiceTotalCents(invoice: CreditCardInvoice): number {
  if (invoice.statementTotalCents != null) return invoice.statementTotalCents;
  // Fall back to the net amount owed: charges minus refunds, excluding payments.
  // Summing every transaction here would count PAYMENT as a charge and REFUND as
  // money owed, inflating the invoice total.
  return getInvoiceChargeTotalCents(invoice);
}

export function getInvoicePersonalTotalCents(invoice: CreditCardInvoice): number {
  return invoice.transactions.reduce((total, transaction) => total + getPersonalImpactCents(transaction), 0);
}

export function getInvoiceThirdPartyTotalCents(invoice: CreditCardInvoice): number {
  return invoice.transactions.reduce((total, transaction) => total + getThirdPartyImpactCents(transaction), 0);
}

// O banco pode escrever "APPLE.COM/BILL" para a conta chamada "Cloud Apple".
function sharesChargeName(billName: string, merchant: string): boolean {
  const tokens = (value: string) => value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^0-9A-Z]+/)
    .filter((token) => token.length >= 4);
  const mine = tokens(billName);
  return tokens(merchant).some((token) => mine.includes(token));
}

export interface CardBillMatch {
  bill: Bill;
  transaction: CreditCardTransaction;
  billIndex: number;
}

export function getCardBillMatches(
  bills: Bill[],
  transactions: CreditCardTransaction[],
  transactionCardIds?: ReadonlyMap<string, string | undefined>,
): CardBillMatch[] {
  const matchedIndexes = new Set<number>();
  const matches: CardBillMatch[] = [];
  bills.forEach((bill, billIndex) => {
    const isInstallment = (bill.installmentTotal ?? 1) > 1;
    const cents = amountToCents(bill.amount);
    const index = transactions.findIndex((transaction, transactionIndex) => {
      if (matchedIndexes.has(transactionIndex)) return false;
      const cardId = transactionCardIds?.get(transaction.id);
      if (bill.cardId && cardId && bill.cardId !== cardId) return false;
      if (transaction.amountCents !== cents) return false;
      if (transaction.type !== (isInstallment ? 'INSTALLMENT' : 'PURCHASE')) return false;
      if (!sharesChargeName(bill.name, transaction.merchant)) return false;
      return !isInstallment || (
        (transaction.installmentCurrent ?? 1) === (bill.installmentCurrent ?? 1)
        && (transaction.installmentTotal ?? 1) === (bill.installmentTotal ?? 1)
      );
    });
    if (index < 0) return;
    matchedIndexes.add(index);
    matches.push({ bill, transaction: transactions[index], billIndex });
  });
  return matches;
}

export function getUnimportedCardBills(
  bills: Bill[],
  transactions: CreditCardTransaction[],
  transactionCardIds?: ReadonlyMap<string, string | undefined>,
): Bill[] {
  const matchedIndexes = new Set(getCardBillMatches(bills, transactions, transactionCardIds).map(({ billIndex }) => billIndex));
  return bills.filter((_, index) => !matchedIndexes.has(index));
}

// As contas pendentes já passaram pela correspondência; repetir o filtro consumiria a mesma linha duas vezes.
export function getCardTotalWithPendingBillsCents(invoices: CreditCardInvoice[], pendingBills: Bill[]): number {
  return invoices.reduce((total, invoice) => total + getInvoiceTotalCents(invoice), 0)
    + pendingBills.reduce((total, bill) => total + amountToCents(bill.amount), 0);
}

/** A regra única de "essa conta está no cartão". Débito/Pix é cobrado na hora da compra,
 *  então nunca aparece na fatura e fica fora de todas as somas daqui. */
export function isOnCreditCardBill(bill: Bill): boolean {
  if (bill.cardPaymentMethod === 'debito_pix') return false;
  return (bill.type === 'parcela' && bill.category !== 'financiamento') || bill.isOnCreditCard === true;
}

export interface CardCharges {
  /** O que o banco cobra na fatura do mês, incluindo as contas postas no cartão. */
  totalCents: number;
  /** A minha parte: o que eu pago, incluindo a parte pessoal de uma compartilhada. */
  personalCents: number;
  /** Inclui o resto da compra compartilhada: o que o outro paga, não eu. */
  thirdPartyCents: number;
  sharedCents: number;
  /** Líquido de pagamentos e estornos, para dívida em aberto. */
  chargeCents: number;
  /** Contas no cartão que ainda não vieram numa fatura importada. */
  pendingBills: Bill[];
}

/** Toda soma de cartão do app sai daqui: fatura do mês, meus gastos, sobra prevista e o
 *  prompt da IA. Cada tela deixava de fora um pedaço diferente, e os números brigavam. */
/** A fatura como o app deve enxergá-la: a compra importada que casou com uma conta fixa dividida
 *  herda a divisão da conta. Sem isso a Apple TV dividida aparecia inteira nos gastos e nos
 *  gráficos assim que a fatura era importada, e metade só na conta fixa. */
export function splitInvoicesByBills(invoices: CreditCardInvoice[], bills: Bill[]): {
  invoices: CreditCardInvoice[];
  pendingBills: Bill[];
} {
  const transactions = invoices.flatMap((invoice) => invoice.transactions);
  const transactionCardIds = new Map(invoices.flatMap((invoice) => invoice.transactions.map((transaction) => [transaction.id, invoice.cardId] as const)));
  const cardBills = bills.filter(isOnCreditCardBill);
  const matches = getCardBillMatches(cardBills, transactions, transactionCardIds);
  const billByTransactionId = new Map(matches.map(({ bill, transaction }) => [transaction.id, bill]));
  const matchedBillIndexes = new Set(matches.map(({ billIndex }) => billIndex));
  return {
    invoices: invoices.map((invoice) => ({
      ...invoice,
      transactions: invoice.transactions.map((transaction) => (
        applyCardBillSplit(transaction, billByTransactionId.get(transaction.id))
      )),
    })),
    pendingBills: cardBills.filter((_, index) => !matchedBillIndexes.has(index)),
  };
}

export function getBillThirdPartyCents(bill: Bill): number {
  return getBillThirdPartyShares(bill).reduce((sum, share) => sum + share.amountCents, 0);
}

export function getCardCharges(invoices: CreditCardInvoice[], bills: Bill[]): CardCharges {
  const { invoices: invoicesWithBillSplits, pendingBills } = splitInvoicesByBills(invoices, bills);
  const transactionsWithBillSplits = invoicesWithBillSplits.flatMap((invoice) => invoice.transactions);
  const pendingCents = pendingBills.reduce((total, bill) => total + amountToCents(bill.amount), 0);
  const pendingThirdPartyCents = pendingBills.reduce((total, bill) => total + getBillThirdPartyCents(bill), 0);
  return {
    totalCents: getCardTotalWithPendingBillsCents(invoices, pendingBills),
    personalCents: invoicesWithBillSplits.reduce((total, invoice) => total + getInvoicePersonalTotalCents(invoice), 0)
      + pendingBills.reduce((total, bill) => total + getBillPersonalAmountCents(bill), 0),
    thirdPartyCents: invoicesWithBillSplits.reduce((total, invoice) => total + getInvoiceThirdPartyTotalCents(invoice), 0)
      + pendingThirdPartyCents,
    sharedCents: transactionsWithBillSplits.reduce((total, transaction) => (
      transaction.owner === 'SHARED' ? total + transaction.amountCents : total
    ), 0) + pendingBills.reduce((total, bill) => (
      getBillThirdPartyShares(bill).length > 0 ? total + amountToCents(bill.amount) : total
    ), 0),
    chargeCents: invoices.reduce((total, invoice) => total + getInvoiceChargeTotalCents(invoice), 0) + pendingCents,
    pendingBills,
  };
}

/** Quanto o mês consome do meu bolso: as contas que não estão no cartão + a minha parte da fatura.
 *  A sobra prevista e o ritmo por dia usam a mesma fórmula para nunca divergirem. */
export function getMonthPlannedCents(bills: Bill[], invoices: CreditCardInvoice[]): number {
  const plainCents = bills.reduce((total, bill) => (
    isOnCreditCardBill(bill) ? total : total + getBillPersonalAmountCents(bill)
  ), 0);
  return plainCents + getCardCharges(invoices, bills).personalCents;
}

export function getOwnerLabel(owner: ExpenseOwner): string {
  return {
    ME: 'Eu',
    THIRD_PARTY: 'Terceiro',
    SHARED: 'Compartilhado',
    UNCLASSIFIED: 'Não classificado',
  }[owner];
}

/** Total devido por pessoa, agrupando "marcos " e "Marcos" como a mesma pessoa.
 *  Recebe também a parte do outro numa compra compartilhada, que é o motivo de dar nome a ela. */
export function getThirdPartyTotalsCents(transactions: CreditCardTransaction[]): Array<{ name: string; cents: number }> {
  const totals = new Map<string, { name: string; cents: number }>();
  transactions.forEach((transaction) => {
    if (transaction.type === 'PAYMENT') return;
    getThirdPartyShares(transaction).forEach(({ personName, amountCents }) => {
      const cents = (transaction.type === 'REFUND' ? -1 : 1) * amountCents;
      if (cents === 0) return;
      const key = personName.toLocaleLowerCase();
      const group = totals.get(key) ?? { name: personName, cents: 0 };
      group.cents += cents;
      totals.set(key, group);
    });
  });
  return [...totals.values()].sort((a, b) => b.cents - a.cents);
}

export function getTransactionCategoryImpactCents(transaction: CreditCardTransaction): number {
  return transaction.category ? getPersonalImpactCents(transaction) : 0;
}

/** Data de lançamento no formato canônico DD/MM; o mês vem da fatura do lançamento. */
export function formatTransactionDay(day: number, monthIndex: number): string {
  return `${String(Math.max(1, Math.min(31, day))).padStart(2, '0')}/${String(monthIndex + 1).padStart(2, '0')}`;
}

export function getTransactionDay(date?: string): number | undefined {
  const day = Number(date?.match(/^\s*(\d{1,2})\//)?.[1]);
  return day >= 1 && day <= 31 ? day : undefined;
}

export function getTransactionMonthIndex(date?: string): number | undefined {
  const month = Number(date?.match(/^\s*\d{1,2}\/(\d{1,2})/)?.[1]);
  return month >= 1 && month <= 12 ? month - 1 : undefined;
}

function isInstallment(transaction: CreditCardTransaction): boolean {
  return (transaction.installmentTotal ?? 1) > 1;
}

/** Fração do parcelamento já paga; 0 para compra à vista, que não entra no bloco das parceladas. */
function installmentProgress(transaction: CreditCardTransaction): number {
  const total = transaction.installmentTotal ?? 1;
  return total <= 1 ? 0 : (transaction.installmentCurrent ?? 1) / total;
}

function installmentRemaining(transaction: CreditCardTransaction): number {
  return (transaction.installmentTotal ?? 1) - (transaction.installmentCurrent ?? 1);
}

/** Parcelada 9/10 vem antes de 1/8: é a compra mais antiga, a que está quase acabando. */
function compareInvoiceTransactions(a: CreditCardTransaction, b: CreditCardTransaction): number {
  const aIsInstallment = isInstallment(a);
  const bIsInstallment = isInstallment(b);
  if (aIsInstallment !== bIsInstallment) return aIsInstallment ? -1 : 1;
  if (aIsInstallment) {
    const byProgress = installmentProgress(b) - installmentProgress(a);
    if (byProgress !== 0) return byProgress;
    const byRemaining = installmentRemaining(a) - installmentRemaining(b);
    if (byRemaining !== 0) return byRemaining;
  }
  const byDay = (getTransactionDay(a.date) ?? 99) - (getTransactionDay(b.date) ?? 99);
  if (byDay !== 0) return byDay;
  return a.merchant.localeCompare(b.merchant, 'pt-BR');
}

/** Ordem da fatura: primeiro as parceladas, do parcelamento mais adiantado para o mais novo;
 *  depois as compras avulsas, do dia 1 ao 31. As fixas do cartão e o débito/pix têm seção própria
 *  abaixo desta lista, então não competem aqui. */
export function sortInvoiceTransactions(transactions: CreditCardTransaction[]): CreditCardTransaction[] {
  return [...transactions].sort(compareInvoiceTransactions);
}

/** Troca só o dia: o mês já registrado na importação continua valendo. */
export function setTransactionDay(date: string | undefined, day: number | undefined, monthIndex: number): string | undefined {
  if (!day || day < 1 || day > 31) return undefined;
  return formatTransactionDay(day, getTransactionMonthIndex(date) ?? monthIndex);
}

export function getInvoiceChargeTotalCents(invoice: CreditCardInvoice): number {
  return invoice.transactions.reduce((total, transaction) => {
    if (transaction.type === 'PAYMENT') return total;
    return total + (transaction.type === 'REFUND' ? -transaction.amountCents : transaction.amountCents);
  }, 0);
}