import { type AssistantCommand } from './assistantCommands';
import { type AppLocale } from '../i18n';

export type QuickPurchaseField = 'name' | 'amount' | 'category' | 'paymentMethod' | 'card';

function normalizeQuickPurchaseText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
}

export function parseQuickPurchaseDetails(description: string, categoryNames: string[]): Partial<AssistantCommand> {
  let value = description
    .replace(/^\s*(?:(?:quero\s+)?lan[cç]ar\s+(?:(?:esta|essa|uma)\s+)?compra\s*:?\s*)/i, '')
    .replace(/\b(?:no\s+)?valor\s+de\s*(?:r\$\s*)?\d[\d.,]*(?:\s*rea(?:l|is))?/gi, ' ')
    .replace(/r\$\s*\d[\d.,]*(?:\s*rea(?:l|is))?/gi, ' ')
    .replace(/\b\d+(?:[.,]\d{1,2})?\s*rea(?:l|is)\b/gi, ' ')
    .replace(/\b(?:no|na|em|via|por)\s+(?:cart[aã]o\s+)?(?:d[eé]bito|cr[eé]dito|pix)\b/gi, ' ')
    .replace(/\b(?:hoje|ontem)\b/gi, ' ');
  for (const category of categoryNames) {
    const escaped = category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    value = value.replace(new RegExp(`(?:,\\s*|\\b(?:categoria|em)\\s+)${escaped}\\s*$`, 'i'), '');
  }
  value = value.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').replace(/\s+/g, ' ');
  const establishment = value.match(/\b(?:no|na|em)\s+(.+)$/i)?.[1];
  const name = establishment?.replace(/^(?:de|do|da|um|uma)\s+/i, '').trim();
  const details: Partial<AssistantCommand> = {};
  if (name) details.name = `${name[0].toLocaleUpperCase('pt-BR')}${name.slice(1)}`;

  const amountText = description.match(/\bvalor\s+(?:de\s*)?r\$\s*([\d.,]+)/i)?.[1]
    ?? description.match(/r\$\s*([\d.,]+)/i)?.[1]
    ?? description.match(/\b(\d[\d.,]*)\s*rea(?:l|is)\b/i)?.[1];
  if (amountText) {
    const normalizedAmount = amountText.includes(',')
      ? amountText.replace(/\./g, '').replace(',', '.')
      : amountText;
    const amount = Number(normalizedAmount);
    if (Number.isFinite(amount) && amount > 0) details.amount = amount;
  }

  const normalizedDescription = normalizeQuickPurchaseText(description);
  const category = [...categoryNames]
    .sort((left, right) => right.length - left.length)
    .find((candidate) => {
      const normalizedCategory = normalizeQuickPurchaseText(candidate);
      return new RegExp(`(^|[^a-z0-9])${normalizedCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(normalizedDescription);
    });
  if (category) details.category = category;

  if (/\b(debito|pix)\b/i.test(normalizedDescription)) details.paymentMethod = 'debito_pix';
  else if (/\b(credito)\b/i.test(normalizedDescription)) details.paymentMethod = 'credito';
  return details;
}

function parseReplyAmount(value: string): number | undefined {
  const raw = value.match(/-?\d[\d.,]*/)?.[0];
  if (!raw) return undefined;
  const comma = raw.lastIndexOf(',');
  const dot = raw.lastIndexOf('.');
  let normalized = raw;
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? ',' : '.';
    const grouping = decimal === ',' ? /\./g : /,/g;
    normalized = raw.replace(grouping, '').replace(decimal, '.');
  } else if (comma >= 0) {
    const decimals = raw.length - comma - 1;
    normalized = decimals === 3 ? raw.replace(/,/g, '') : raw.replace(',', '.');
  } else if (dot >= 0) {
    const decimals = raw.length - dot - 1;
    normalized = decimals === 3 ? raw.replace(/\./g, '') : raw;
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

function cleanPurchaseName(value: string): string {
  return value
    .trim()
    .replace(/^(?:(?:o\s+)?(?:nome|estabelecimento)(?:\s+da\s+compra)?\s*(?:é|:)?|chama-se)\s*/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
}

/** "Confirmo", "ok", "isso" respondem uma confirmação, nunca são nome nem valor de compra. */
export function isConfirmationReply(reply: string): boolean {
  return /^(?:sim|s|ok|okay|isso|isso mesmo|certo|confirm(?:o|a|ado|ar)|pode(?: lancar| salvar)?|beleza|blz|manda|perfeito)[.!]*$/.test(normalizeQuickPurchaseText(reply.trim()));
}

export function parseQuickPurchaseReply(
  reply: string,
  field: QuickPurchaseField,
  categoryNames: string[],
): Partial<AssistantCommand> {
  const details = parseQuickPurchaseDetails(reply, categoryNames);
  if (isConfirmationReply(reply)) return {};
  if (field === 'name') return { name: details.name ?? cleanPurchaseName(reply) };
  if (field === 'amount') return { ...details, amount: details.amount ?? parseReplyAmount(reply) };
  if (field === 'category') {
    const category = details.category ?? categoryNames.find((name) => normalizeQuickPurchaseText(name) === normalizeQuickPurchaseText(reply.trim()));
    return { ...details, category };
  }
  if (field === 'paymentMethod') {
    const paymentMethod = details.paymentMethod
      ?? (/\b(?:credito|credit|cr[eé]dito)\b/i.test(normalizeQuickPurchaseText(reply)) ? 'credito' : undefined)
      ?? (/\b(?:debito|pix|debit)\b/i.test(normalizeQuickPurchaseText(reply)) ? 'debito_pix' : undefined);
    return { ...details, paymentMethod };
  }
  return { ...details, card: reply.trim() };
}

export function getMissingQuickPurchaseField(command: AssistantCommand, cardCount: number): QuickPurchaseField | null {
  if (!command.name?.trim()) return 'name';
  if (!(typeof command.amount === 'number' && command.amount > 0)) return 'amount';
  if (!command.category?.trim()) return 'category';
  if (command.paymentMethod !== 'credito' && command.paymentMethod !== 'debito_pix') return 'paymentMethod';
  if (command.paymentMethod === 'credito' && cardCount !== 1 && !command.card?.trim()) return 'card';
  return null;
}

export function quickPurchaseQuestion(field: QuickPurchaseField, categoryNames: string[], locale: AppLocale): string {
  if (locale === 'en') {
    if (field === 'name') return 'What is the merchant name?';
    if (field === 'amount') return 'What was the purchase amount?';
    if (field === 'category') return `Which category should I use? ${categoryNames.join(', ')}.`;
    if (field === 'paymentMethod') return 'Was it credit, debit, or Pix?';
    return 'Which card should I use? Enter the bank and last 4 digits.';
  }
  if (field === 'name') return 'Qual é o nome do estabelecimento?';
  if (field === 'amount') return 'Qual foi o valor da compra?';
  if (field === 'category') return `Qual categoria devo usar? ${categoryNames.join(', ')}.`;
  if (field === 'paymentMethod') return 'A compra foi no crédito ou no débito/Pix?';
  return 'Qual cartão devo usar? Diga o banco e os 4 últimos dígitos.';
}
