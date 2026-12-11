import { BILL_CATEGORY_LABELS, type BillCategory, type CardTransactionType, type CategoryId, type ExpenseOwner, type ThirdPartyShare, type ThirdPartySplitMode } from '../types';
import type { DuplicateMatch } from './transactionDuplicates';
import { formatTransactionDay } from './cardTransactions';

export type ExpenseMethod = 'pix' | 'debito' | 'boleto' | 'outro';

export interface ExtractedPurchase {
  id: string;
  name: string;
  amount: number;
  installmentCurrent: number;
  installmentTotal: number;
  category: CategoryId;
  selected: boolean;
  type: CardTransactionType;
  owner: ExpenseOwner;
  personalAmountCents?: number;
  thirdPartyName?: string;
  /** Rascunho de participantes do rateio na revisão da importação. */
  thirdPartyNames?: string[];
  thirdPartyShares?: ThirdPartyShare[];
  thirdPartySplitMode?: ThirdPartySplitMode;
  duplicateMatch?: DuplicateMatch;
  /** O usuário confirmou que é outra compra, apesar de bater com algo já lançado. */
  duplicateConfirmed?: boolean;
  cardLast4?: string;
  /** Categoria que a importação sugeriu; diferente da final = a pessoa corrigiu. */
  suggestedCategory?: CategoryId;
  /** Compra que este estorno devolve (ver refundPairing). */
  refundOf?: { name: string; date?: string; launched: boolean };
  /** Categoria escrita pelo banco no CSV ("Supermercados"); ajuda a escolher a nossa. */
  bankCategory?: string;
  date?: string;
  /** Nona posição do vetor: como a saída foi paga, quando o print é extrato de conta. */
  method?: ExpenseMethod;
}

/** Estorno é crédito: valor negativo ou "estorno". "Reversão do crédito" positiva é cobrança de volta. */
function isRefundLine(name: string, rawAmount: number): boolean {
  if (rawAmount < 0) return true;
  return /estorno/i.test(name) && !/revers/i.test(name);
}

const NUBANK_DATE_LINE = /^\s*(\d{1,2})\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\s*$/i;
const NUBANK_ROW = /^\s*(?:[•*·.]{2,}\s*(\d{4})\s+)?(.+?)\s+([−–-])?\s*R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*$/;

/**
 * Fatura do Nubank em PDF: a data fica sozinha numa linha ("05 NOV") e a compra na seguinte
 * ("•••• 5190 Leroy Merlin - Parcela 2/6 R$ 221,19"). Só conta a linha logo depois de uma data,
 * o que deixa de fora resumos ("Total a pagar"), o cabeçalho "Pagamentos" e textos explicativos.
 */
export function parseNubankPdf(statementText: string, monthIndex = -1): Omit<ExtractedPurchase, 'id' | 'selected'>[] {
  const lines = statementText.split(/\r?\n/);
  const purchases: Omit<ExtractedPurchase, 'id' | 'selected'>[] = [];
  for (let index = 1; index < lines.length; index += 1) {
    const date = lines[index - 1].match(NUBANK_DATE_LINE);
    if (!date) continue;
    const row = lines[index].match(NUBANK_ROW);
    if (!row) continue;
    const negative = Boolean(row[3]);
    const purchase = normalizePurchase({
      name: row[2],
      amount: `${negative ? '-' : ''}${row[4]}`,
      date: `${date[1].padStart(2, '0')} ${date[2]}`,
      cardLast4: row[1],
    }, monthIndex);
    if (purchase) purchases.push(purchase);
  }
  return purchases;
}

export function parsePdfTransactionFallback(statementText: string, monthIndex = -1): Omit<ExtractedPurchase, 'id' | 'selected'>[] {
  const nubank = parseNubankPdf(statementText, monthIndex);
  if (nubank.length > 0) return nubank;
  const purchases: Omit<ExtractedPurchase, 'id' | 'selected'>[] = [];
  // Data (25/01, 25/01/26 ou 25 JAN) + descrição + valor, com "R$" opcional e sinal antes ou depois.
  const transactionPattern = /^\s*(\d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?|\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)))\s+(.+?)\s+([−–-]?\s*(?:R\$\s*)?[−–-]?\d{1,3}(?:\.\d{3})*,\d{2}(?:\s*[−–-]|\s+[CD])?)\s*$/i;
  const lines = statementText.split(/\r?\n/);
  // Sem os títulos de seção conhecidos (Itaú etc.), lê o documento inteiro: as linhas de resumo
  // não começam com data e as que começam passam pelo filtro de totais do normalizePurchase.
  const hasKnownSections = lines.some((line) => /lançamentos:\s*(compras e saques|produtos e serviços)|lançamentos internacionais/i.test(line));
  let inTransactionSection = !hasKnownSections;

  lines.forEach((line) => {
    const normalizedLine = line.toLowerCase().replace(/\s+/g, ' ').trim();
    if (/lançamentos:\s*(compras e saques|produtos e serviços)|lançamentos internacionais/i.test(normalizedLine)) {
      inTransactionSection = true;
      return;
    }
    if (/compras parceladas\s*-\s*próximas faturas|limites de crédito|encargos cobrados nesta fatura|simulação de compras/i.test(normalizedLine)) {
      inTransactionSection = false;
      return;
    }
    if (!inTransactionSection) return;
    const match = line.match(transactionPattern);
    if (!match) return;
    const amountText = match[3].replace(/[−–]/g, '-').replace(/R\$/i, '').replace(/\s+/g, '');
    const credit = /-/.test(amountText) || /C$/i.test(amountText);
    const rawAmount = (credit ? -1 : 1) * parseFloat(amountText.replace(/[^\d,]/g, '').replace(',', '.'));
    if (!rawAmount) return;
    const amount = Math.abs(rawAmount);
    const installment = match[2].match(/(?:parcela\s+)?(\d+)\/(\d+)/i);
    const type: CardTransactionType = /pagamento|inclus[aã]o/i.test(match[2]) ? 'PAYMENT'
      : isRefundLine(match[2], rawAmount) ? 'REFUND'
        : /tarifa|anuidade|mensalidade|taxa/i.test(match[2]) ? 'FEE' : 'PURCHASE';
    const name = match[2].replace(/(?:parcela\s+)?\d+\/\d+/i, '').replace(/\s{2,}/g, ' ').trim();
    if (!name || /pagamento|inclus[aã]o/i.test(name)) return;
    if (/^(total|subtotal|saldo|limite|valor\s+(da|total)|fatura\s+anterior|vencimento|melhor\s+dia)/i.test(name)) return;
    purchases.push({
      name,
      date: normalizeStatementDate(match[1], monthIndex),
      amount: Math.round(amount * 100) / 100,
      installmentCurrent: installment ? Number(installment[1]) : 1,
      installmentTotal: installment ? Number(installment[2]) : 1,
      category: 'compras',
      type,
      owner: 'ME',
    });
  });
  return purchases;
}

export const VALID_CATEGORIES = Object.keys(BILL_CATEGORY_LABELS) as BillCategory[];
const MONTH_ABBR: Record<string, number> = { jan: 0, fev: 1, mar: 2, abr: 3, mai: 4, jun: 5, jul: 6, ago: 7, set: 8, out: 9, nov: 10, dez: 11 };

function buildDayMonth(day: number, month: number | undefined): string | undefined {
  if (day < 1 || day > 31 || month === undefined || month < 0 || month > 11) return undefined;
  return formatTransactionDay(day, month);
}

/**
 * As faturas vêm com "25/01", "25.01.2026", "2026-01-25", "25 jan" ou só o dia.
 * O app guarda DD/MM; sem mês reconhecível usa o mês da própria fatura.
 */
export function normalizeStatementDate(raw: unknown, monthIndex: number): string | undefined {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return buildDayMonth(Number(iso[3]), Number(iso[2]) - 1);
  const slashed = text.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (slashed) return buildDayMonth(Number(slashed[1]), Number(slashed[2]) - 1);
  const abbreviated = text.match(/^(\d{1,2})\s*\.?\s*(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\w*/i);
  if (abbreviated) return buildDayMonth(Number(abbreviated[1]), MONTH_ABBR[abbreviated[2].toLowerCase()]);
  const dayOnly = text.match(/^(\d{1,2})$/);
  if (dayOnly) return buildDayMonth(Number(dayOnly[1]), monthIndex >= 0 ? monthIndex : new Date().getMonth());
  return undefined;
}

/** Em tabela de fatura a coluna de data vem antes do estabelecimento: "25/01 SUBWAY 45,90". */
function splitLeadingDate(name: string): { name: string; date?: string } {
  const match = name.match(/^\s*(\d{1,2})\/(\d{1,2})\s+(.+)$/);
  if (!match) return { name };
  const date = buildDayMonth(Number(match[1]), Number(match[2]) - 1);
  return date ? { name: match[3].trim(), date } : { name };
}

/** Aceita número ou string numérica em formato decimal ("1234.56") ou pt-BR
 *  ("1.234,56" / "R$ 1.234,56"). A vírgula indica separador decimal brasileiro. */
export function parseRawAmount(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  const text = String(raw ?? '').trim();
  if (!text) return NaN;
  if (text.includes(',')) return parseFloat(text.replace(/[^\d,-]/g, '').replace(/\./g, '').replace(',', '.'));
  return parseFloat(text.replace(/[^\d.-]/g, ''));
}

export function normalizeCategory(raw: unknown): BillCategory {
  if (typeof raw !== 'string') return 'compras';
  const lower = raw.toLowerCase().trim();
  const found = VALID_CATEGORIES.find((c) => c === lower);
  if (found) return found;
  return 'compras';
}

/** O plano gratuito da Groq limita tokens de SAÍDA por minuto, então o modelo devolve vetores
 *  posicionais: mesma informação com ~1/3 do tamanho do JSON rotulado.
 *  Ordem: nome, valor, parcela atual, total de parcelas, categoria, tipo, data, cartão final, método. */
const PURCHASE_TYPE_CODES: Record<string, CardTransactionType> = {
  c: 'PURCHASE', p: 'INSTALLMENT', e: 'REFUND', g: 'PAYMENT', t: 'FEE', o: 'OTHER',
};

/** O formato compacto usa "" para "sem cartão"; normaliza para undefined. */
function last4(raw: unknown): string | undefined {
  const digits = String(raw ?? '').replace(/\D/g, '').slice(-4);
  return digits || undefined;
}

function normalizeMethod(raw: unknown): ExpenseMethod | undefined {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return undefined;
  if (text.startsWith('pix')) return 'pix';
  if (/debit/.test(text)) return 'debito';
  if (/boleto|boletox/.test(text)) return 'boleto';
  return 'outro';
}

function normalizePurchaseRow(row: unknown[], monthIndex: number): Omit<ExtractedPurchase, 'id' | 'selected'> | null {
  const type = row[5];
  return normalizePurchase({
    name: row[0],
    amount: row[1],
    installmentCurrent: row[2],
    installmentTotal: row[3],
    category: row[4],
    type: typeof type === 'string' ? PURCHASE_TYPE_CODES[type.trim().toLowerCase()] ?? type : type,
    date: row[6],
    cardLast4: row[7],
    method: row[8],
  }, monthIndex);
}

export function normalizePurchase(raw: Record<string, unknown>, monthIndex = -1): Omit<ExtractedPurchase, 'id' | 'selected'> | null {
  const leadingDate = splitLeadingDate(typeof raw.name === 'string' ? raw.name : '');
  let name = leadingDate.name.trim();
  const rawAmount = parseRawAmount(raw.amount);
  const aggregateName = /compras?\s+(nacionais?|internacionais?)|total\s+(a\s+pagar|da\s+fatura)|valor\s+da\s+fatura|saldo\s+(obriga|rotativo)|pagamento\s+(total|mínimo)|gastos\s+desta\s+fatura|em\s+processamento|cart[aã]o\s+final|subtotal|limite\s+(total|disponível|utilizado)|próxima\s+fatura|demais\s+faturas/i;
  if (!name || aggregateName.test(name) || !rawAmount || isNaN(rawAmount)) return null;
  const normalizedType = String(raw.type ?? '').toUpperCase();
  const type: CardTransactionType = ['PURCHASE', 'INSTALLMENT', 'REFUND', 'PAYMENT', 'FEE', 'OTHER'].includes(normalizedType)
    ? normalizedType as CardTransactionType
    : /pagamento|inclus[aã]o/i.test(name) ? 'PAYMENT'
      : isRefundLine(name, rawAmount) ? 'REFUND'
        : /tarifa|anuidade|mensalidade|taxa/i.test(name) ? 'FEE' : 'PURCHASE';
  const amount = Math.abs(rawAmount);

  const installmentText = `${String(raw.installmentCurrent ?? '')} ${String(raw.installmentTotal ?? '')} ${name}`;
  const installmentMatch = installmentText.match(/(?:parcela\s*)?(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/i);
  // Números explícitos do modelo têm prioridade; o regex sobre o nome é só fallback.
  // Sem isso, uma data no nome do estabelecimento ("08/09") virava parcela 8/9.
  const explicitCur = typeof raw.installmentCurrent === 'number' && raw.installmentCurrent >= 1 ? raw.installmentCurrent : undefined;
  const explicitTotal = typeof raw.installmentTotal === 'number' && raw.installmentTotal >= 1 ? raw.installmentTotal : undefined;
  let cur = explicitCur ?? (installmentMatch ? Number(installmentMatch[1]) : parseInt(String(raw.installmentCurrent ?? '1'), 10));
  let total = explicitTotal ?? (installmentMatch ? Number(installmentMatch[2]) : parseInt(String(raw.installmentTotal ?? '1'), 10));
  // "PARC 2/12" e "Parcela 2 de 12" saem inteiro: sobrava "SUBWAY PARC" como nome do
  // estabelecimento quando só os números eram removidos.
  if (installmentMatch) name = name.replace(/(?:parcela|parc\.?)\s*(?:\d{1,2}\s*(?:\/|de)\s*\d{1,2}|\d{1,2}\s*de\s*\d{1,2})|(\d{1,2}\s*(?:\/|de)\s*\d{1,2})/i, ' ').replace(/\s{2,}/g, ' ').trim();
  name = name.replace(/\b(?:em processamento|cart[aã]o final\s*\d{4}|s[aã]o paulo|rio de janeiro|rio de|brasil)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
  // "Leroy Merlin - Parcela 2/6" vira "Leroy Merlin", sem o traço que sobrava.
  name = name.replace(/[\s\-–—:]+$/, '').trim();
  if (!name || aggregateName.test(name)) return null;
  if (isNaN(cur) || cur < 1) cur = 1;
  if (isNaN(total) || total < 1) total = 1;
  cur = Math.min(cur, total);

  return {
    name,
    amount: Math.round(amount * 100) / 100,
    installmentCurrent: cur,
    installmentTotal: total,
    category: normalizeCategory(raw.category),
    type,
    owner: 'ME',
    cardLast4: last4(raw.cardLast4),
    date: normalizeStatementDate(raw.date, monthIndex) ?? leadingDate.date,
    method: normalizeMethod(raw.method),
  };
}

export function parseExtractedPurchases(content: string, monthIndex = -1): Omit<ExtractedPurchase, 'id' | 'selected'>[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) return [];
    try { parsed = JSON.parse(match[0]); } catch { return []; }
  }

  const wrapper = (parsed as { purchases?: unknown[]; p?: unknown[] } | null) ?? {};
  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(wrapper.purchases)
      ? wrapper.purchases
      : Array.isArray(wrapper.p)
        ? wrapper.p
        : [];

  return arr
    .map((item) => Array.isArray(item)
      ? normalizePurchaseRow(item, monthIndex)
      : typeof item === 'object' && item !== null
        ? normalizePurchase(item as Record<string, unknown>, monthIndex)
        : null)
    .filter((p): p is Omit<ExtractedPurchase, 'id' | 'selected'> => p !== null);
}

/** O modelo marca um extrato de conta (Pix/débito) com {"k":"extrato"}; fatura de cartão não tem k. */
export function parseExtractionKind(content: string): 'extrato' | 'fatura' {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) return 'fatura';
    try { parsed = JSON.parse(match[0]); } catch { return 'fatura'; }
  }
  const kind = (parsed as { k?: unknown } | null)?.k;
  return typeof kind === 'string' && kind.toLowerCase().startsWith('extrat') ? 'extrato' : 'fatura';
}

const CSV_NAME_KEYS = /descri[çc]|estabelec|lan[çc]amento|benefici|favorecid|pagador|merchant|title|t[íi]tulo|hist[óo]ric|detalhe|nom(es)?\b/i;
const CSV_AMOUNT_KEYS = /valor|amount|quantia|monto|pre[çc]o|total/i;
const CSV_DATE_KEYS = /data|date|\bdt\b|dia|post(ed)?|pch|vtto|vfs/i;
const CSV_INSTALLMENT_KEYS = /parcela|\bparc|split|cuota|instal/i;
const CSV_CARD_KEYS = /final|[úu]ltimos|cart[ãa]o|card/i;
const CSV_BANK_CATEGORY_KEYS = /categoria|category|ramo|segmento/i;
const CSV_DEBIT_KEYS = /d[ée]bito|sa[íi]da|debit/i;
const CSV_CREDIT_KEYS = /cr[ée]dito|entrada|credit/i;
const CSV_SIGN_KEYS = /^(d\/c|c\/d|tipo|natureza|sinal)$/i;

/** Separa a linha respeitando aspas duplas: 1,"PARCERIA, AMERICANAS",254,00 é uma compra só. */
export function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char !== '"') { current += char; continue; }
      if (line[index + 1] === '"') { current += '"'; index += 1; continue; }
      quoted = false;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === delimiter) { cells.push(current.trim()); current = ''; continue; }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function csvDelimiter(lines: string[]): string {
  const header = lines[0];
  const candidates = [';', ',', '\t'].map((candidate) => ({ candidate, parts: header.split(candidate).length - 1 }));
  const best = candidates.reduce((a, b) => (b.parts > a.parts ? b : a));
  // Uma separação já é uma tabela de duas colunas (descrição e valor é o exportado mais simples).
  return best.parts >= 1 ? best.candidate : '';
}

/** O cabeçalho diz em qual coluna está cada campo; extrato de app de banco costuma ter "Data,Crédito, Débito,Descrição". */
function columnIndex(header: string[], keys: RegExp, avoid?: RegExp): number {
  return header.findIndex((cell) => keys.test(cell) && !(avoid && avoid.test(cell)));
}

/**
 * Coluna com a descrição da compra. "Nome no cartão" (C6) é o titular, não a loja, e
 * "Data lançamento" é data: os dois só valem se não houver nada melhor.
 */
function nameColumn(header: string[]): number {
  const strong = columnIndex(header, /descri[çc]|estabelec|merchant|title|t[íi]tulo|hist[óo]ric|detalhe|benefici|favorecid/i, CSV_DATE_KEYS);
  if (strong >= 0) return strong;
  const launch = columnIndex(header, /lan[çc]amento/i, CSV_DATE_KEYS);
  if (launch >= 0) return launch;
  return columnIndex(header, CSV_NAME_KEYS, /cart[ãa]o|card|titular|portador/i);
}

/** Valor em reais: "Valor (em R$)" ganha de "Valor (em US$)"; cotação e saldo nunca são o valor. */
function amountColumn(header: string[]): number {
  const avoid = /us\$|usd|d[óo]lar|cota[çc]|saldo|limite|iof|parcelas?\b/i;
  const inReais = header.findIndex((cell) => CSV_AMOUNT_KEYS.test(cell) && /r\$|brl|real|reais/i.test(cell) && !/us\$|usd/i.test(cell));
  if (inReais >= 0) return inReais;
  return columnIndex(header, CSV_AMOUNT_KEYS, avoid);
}

/** Alguns bancos exportam metadados antes da tabela; o cabeçalho é a primeira linha com descrição e valor. */
function findHeaderRow(lines: string[], delimiter: string): number {
  for (let index = 0; index < Math.min(lines.length - 1, 15); index += 1) {
    const header = splitCsvLine(lines[index], delimiter).map((cell) => cell.toLowerCase());
    const hasAmount = amountColumn(header) >= 0 || (columnIndex(header, CSV_DEBIT_KEYS) >= 0 && columnIndex(header, CSV_CREDIT_KEYS) >= 0);
    if (nameColumn(header) >= 0 && hasAmount) return index;
  }
  return -1;
}

/**
 * Extrato em planilha (CSV/TXT exportado do app do banco). É o caminho local do import: a IA lê o
 * mesmo texto, e se ela falhar ou o plano estourar nada fica sem lançamento na tela.
 */
export function parseCsvStatement(statementText: string, monthIndex = -1): Omit<ExtractedPurchase, 'id' | 'selected'>[] {
  const allLines = statementText.split(/\r?\n/).filter((line) => line.trim());
  if (allLines.length < 2) return [];
  // O separador é o que mais aparece nas primeiras linhas (o cabeçalho pode não ser a primeira).
  const delimiter = csvDelimiter([allLines.slice(0, 15).reduce((best, line) => {
    const count = (text: string) => Math.max(...[';', ',', '\t'].map((candidate) => text.split(candidate).length));
    return count(line) > count(best) ? line : best;
  }, allLines[0])]);
  if (!delimiter) return [];
  const headerRow = findHeaderRow(allLines, delimiter);
  if (headerRow < 0) return [];
  const lines = allLines.slice(headerRow);
  const header = splitCsvLine(lines[0], delimiter).map((cell) => cell.toLowerCase());
  const nameIndex = nameColumn(header);
  const amountIndex = amountColumn(header);
  const debitIndex = columnIndex(header, CSV_DEBIT_KEYS, CSV_NAME_KEYS);
  const creditIndex = columnIndex(header, CSV_CREDIT_KEYS, CSV_NAME_KEYS);
  if (nameIndex < 0 || (amountIndex < 0 && (debitIndex < 0 || creditIndex < 0))) return [];
  const dateIndex = columnIndex(header, CSV_DATE_KEYS);
  const installmentIndex = columnIndex(header, CSV_INSTALLMENT_KEYS, /valor|amount/i);
  // "Final do cartão" ganha de "Cartão"; "Nome no cartão" é o titular e nunca é o final.
  const finalIndex = header.findIndex((cell) => CSV_CARD_KEYS.test(cell) && /final|[úu]ltimos|n[úu]mero|digit/i.test(cell));
  const cardIndex = finalIndex >= 0 ? finalIndex : columnIndex(header, CSV_CARD_KEYS, /nome|titular|portador/i);
  const bankCategoryIndex = columnIndex(header, CSV_BANK_CATEGORY_KEYS);
  const signIndex = header.findIndex((cell) => CSV_SIGN_KEYS.test(cell.trim()));
  // Linha de cabeçalho avulsa (metadata do banco) não é tabela: exige que as primeiras linhas
  // tenham todas o mesmo número de colunas, senão o texto do PDF viraria "CSV" por acaso.
  const expectedCells = header.length;
  const tableRows = lines.slice(1, 9).filter((line) => splitCsvLine(line, delimiter).length === expectedCells);
  if (tableRows.length < 2) return [];

  const purchases: Omit<ExtractedPurchase, 'id' | 'selected'>[] = [];
  lines.slice(1).forEach((line) => {
    const cells = splitCsvLine(line, delimiter);
    if (cells.length !== expectedCells) return;
    const installmentParts = installmentIndex >= 0
      ? cells[installmentIndex]?.match(/(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/)
      : undefined;
    let amount = amountIndex >= 0 ? cells[amountIndex] : '';
    // Colunas separadas de débito e crédito: crédito entra negativo (estorno/pagamento).
    if (amountIndex < 0 || !amount.trim()) {
      const debit = debitIndex >= 0 ? cells[debitIndex] : '';
      const credit = creditIndex >= 0 ? cells[creditIndex] : '';
      amount = debit && parseRawAmount(debit) ? debit : credit && parseRawAmount(credit) ? `-${credit.replace(/^-/, '')}` : '';
    }
    // "39,00 C" ou uma coluna D/C: C é crédito para o cliente.
    const sign = signIndex >= 0 ? cells[signIndex].trim().toUpperCase() : '';
    const suffix = amount.trim().match(/\s([CD])$/i);
    if (sign === 'C' || sign.startsWith('CRED') || suffix?.[1].toUpperCase() === 'C') amount = `-${amount.replace(/\s[CD]$/i, '').replace(/^-/, '')}`;
    else if (suffix) amount = amount.replace(/\s[CD]$/i, '');
    // "39,00-" (sinal no fim) também é crédito.
    if (/\d-\s*$/.test(amount)) amount = `-${amount.replace(/-\s*$/, '')}`;
    const purchase = normalizePurchase({
      name: cells[nameIndex],
      amount,
      date: dateIndex >= 0 ? cells[dateIndex] : undefined,
      cardLast4: cardIndex >= 0 ? cells[cardIndex] : undefined,
      installmentCurrent: installmentParts ? Number(installmentParts[1]) : undefined,
      installmentTotal: installmentParts ? Number(installmentParts[2]) : undefined,
    }, monthIndex);
    if (!purchase) return;
    const bankCategory = bankCategoryIndex >= 0 ? cells[bankCategoryIndex]?.trim() : '';
    purchases.push(bankCategory ? { ...purchase, bankCategory } : purchase);
  });
  return purchases;
}
