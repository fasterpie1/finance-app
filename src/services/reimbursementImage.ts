import type { Bill, BudgetMonth, CreditCardTransaction, ReimbursementReceipt } from '../types';
import { getMonthlyReimbursementBalances, getReimbursementBalances, getReimbursementBalancesAcrossMonths, getReimbursementItemsAcrossMonths, getReimbursementItemsForPerson } from './reimbursements';

export interface ReimbursementImageLine {
  merchant: string;
  date?: string;
  periodLabel?: string;
  amountCents: number;
  installmentCurrent?: number;
  installmentTotal?: number;
}

export interface ReimbursementImageSummary {
  personName: string;
  periodLabel: string;
  items: ReimbursementImageLine[];
  sourceMonthBalances?: Array<{ periodLabel: string; remainingCents: number; creditCents: number }>;
  owedCents: number;
  receivedCents: number;
  remainingCents: number;
  creditCents: number;
}

export function getReimbursementImageSummary(
  personName: string,
  periodLabel: string,
  transactions: CreditCardTransaction[],
  receipts: ReimbursementReceipt[],
  bills: Bill[] = [],
  transactionCardIds?: ReadonlyMap<string, string | undefined>,
): ReimbursementImageSummary {
  const key = personName.trim().toLocaleLowerCase();
  const balance = getReimbursementBalances(transactions, receipts, bills, transactionCardIds)
    .find((group) => group.name.toLocaleLowerCase() === key);
  const items = getReimbursementItemsForPerson(personName, transactions, bills, transactionCardIds)
    .map(({ merchant, date, amountCents, installmentCurrent, installmentTotal }) => ({
      merchant, date, amountCents, installmentCurrent, installmentTotal,
    }));
  return {
    personName: personName.trim(),
    periodLabel,
    items,
    owedCents: balance?.owedCents ?? 0,
    receivedCents: balance?.receivedCents ?? 0,
    remainingCents: balance?.remainingCents ?? 0,
    creditCents: balance?.creditCents ?? 0,
  };
}

export function getReimbursementImageSummaryAcrossMonths(
  personName: string,
  periodLabel: string,
  months: BudgetMonth[],
): ReimbursementImageSummary {
  const key = personName.trim().toLocaleLowerCase();
  const balance = getReimbursementBalancesAcrossMonths(months)
    .find((group) => group.name.toLocaleLowerCase() === key);
  const sourceMonthBalances = getMonthlyReimbursementBalances(months)
    .filter((group) => group.name.toLocaleLowerCase() === key
      && (group.remainingCents > 0 || group.creditCents > 0))
    .map(({ periodLabel: monthLabel, remainingCents, creditCents }) => ({
      periodLabel: monthLabel, remainingCents, creditCents,
    }));
  const items = getReimbursementItemsAcrossMonths(months, personName)
    .map(({ merchant, date, periodLabel: itemPeriod, amountCents, installmentCurrent, installmentTotal }) => ({
      merchant, date, periodLabel: itemPeriod, amountCents, installmentCurrent, installmentTotal,
    }));
  return {
    personName: personName.trim(),
    periodLabel,
    items,
    sourceMonthBalances,
    owedCents: balance?.owedCents ?? 0,
    receivedCents: balance?.receivedCents ?? 0,
    remainingCents: balance?.remainingCents ?? 0,
    creditCents: balance?.creditCents ?? 0,
  };
}

/** "IFD*DANIDU PIZZARIA GR" → "Danidu Pizzaria Gr": tira prefixo de maquininha e números de loja. */
export function cleanChargeName(raw: string): string {
  let name = raw.trim()
    .replace(/^(?:[A-Z]{1,5}\s?\*\s?)+/i, '')
    .replace(/\s+\d{3,}.*$/, '')
    // Código de reserva ou pedido depois do "*" (ex.: "AIRBNB * HM8A59NBSD") não vai para a pessoa.
    .replace(/\s*\*\s*(?=[^*]*\d)[^*]*$/, '')
    .replace(/[\s*]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!name) name = raw.trim();
  if (name === name.toUpperCase() && /[A-Z]/.test(name)) {
    name = name.toLocaleLowerCase('pt-BR').replace(/(^|[\s/-])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toLocaleUpperCase('pt-BR'));
  }
  return name.length > 40 ? `${name.slice(0, 39)}…` : name;
}

/**
 * Cobrança de um mês só, para mandar à pessoa: o que ela deve naquele mês, o que já pagou e
 * cada despesa com a parte dela. Sem outros meses, valor cheio da compra, datas ou cartão.
 */
export function getReimbursementImageSummaryForMonth(personName: string, periodLabel: string, month: BudgetMonth): ReimbursementImageSummary {
  const invoices = month.creditCardInvoices ?? [];
  const transactions = invoices.flatMap((invoice) => invoice.transactions);
  const cardIds = new Map(invoices.flatMap((invoice) => invoice.transactions.map((transaction) => [transaction.id, invoice.cardId] as const)));
  const summary = getReimbursementImageSummary(personName, periodLabel, transactions, month.reimbursementReceipts ?? [], month.bills, cardIds);
  return {
    ...summary,
    items: summary.items.map((item) => ({ merchant: cleanChargeName(item.merchant), amountCents: item.amountCents, installmentCurrent: item.installmentCurrent, installmentTotal: item.installmentTotal })),
  };
}

function formatCurrency(cents: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}

function displayDate(value: string | undefined, locale: string): string {
  if (!value) return '';
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return locale === 'en' ? `${iso[2]}/${iso[3]}/${iso[1]}` : `${iso[3]}/${iso[2]}/${iso[1]}`;
  const dayMonth = value.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (dayMonth) return `${dayMonth[1].padStart(2, '0')}/${dayMonth[2].padStart(2, '0')}`;
  return value;
}

function drawText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
): void {
  let visible = text;
  while (visible.length > 1 && context.measureText(visible).width > maxWidth) {
    visible = `${visible.slice(0, -2)}…`;
  }
  context.fillText(visible, x, y, maxWidth);
}

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
  context.fill();
}

/** Imagem enxuta de um mês: total em destaque, uma linha por despesa e o que já foi pago. */
export async function createMonthReimbursementPng(summary: ReimbursementImageSummary, locale: string): Promise<Blob> {
  const en = locale === 'en';
  const width = 1080;
  const pad = 80;
  const rowHeight = 92;
  const paid = summary.receivedCents > 0;
  const rows = summary.items.length + (paid ? 1 : 0);
  const listTop = 560;
  const height = listTop + Math.max(rows, 1) * rowHeight + 90;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Não foi possível preparar a imagem da cobrança.');
  const firstName = summary.personName.split(/\s+/)[0] || summary.personName;

  context.fillStyle = '#0b0f14';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#8fa3b8';
  context.font = '600 26px system-ui, sans-serif';
  drawText(context, `${en ? 'CHARGE' : 'COBRANÇA'} · ${summary.periodLabel.toLocaleUpperCase(en ? 'en-US' : 'pt-BR')}`, pad, 140, width - pad * 2);
  context.fillStyle = '#f2f5f8';
  context.font = '700 60px system-ui, sans-serif';
  drawText(context, en ? 'Shared expenses' : 'Despesas divididas', pad, 216, width - pad * 2);
  context.fillStyle = '#a8b2bf';
  context.font = '36px system-ui, sans-serif';
  drawText(context, `${en ? 'For' : 'Para'} ${firstName}`, pad, 272, width - pad * 2);

  context.fillStyle = '#121923';
  roundedRect(context, pad, 320, width - pad * 2, 190, 32);
  context.fillStyle = '#a8b2bf';
  context.font = '28px system-ui, sans-serif';
  const due = Math.max(0, summary.remainingCents);
  context.fillText(paid ? (en ? 'Still due' : 'Falta pagar') : (en ? 'Total due' : 'Total a pagar'), pad + 40, 384);
  context.fillStyle = due === 0 ? '#73d5a2' : '#f2f5f8';
  context.font = '700 80px system-ui, sans-serif';
  drawText(context, due === 0 ? (en ? 'All paid' : 'Tudo pago') : formatCurrency(due, locale), pad + 40, 470, width - pad * 2 - 80);

  const line = (y: number, label: string, sub: string, value: string, color: string) => {
    context.fillStyle = '#1e2732';
    context.fillRect(pad, y, width - pad * 2, 2);
    context.fillStyle = color;
    context.font = '34px system-ui, sans-serif';
    drawText(context, label, pad, y + (sub ? 48 : 58), width - pad * 2 - 300);
    if (sub) {
      context.fillStyle = '#8793a1';
      context.font = '26px system-ui, sans-serif';
      drawText(context, sub, pad, y + 80, width - pad * 2 - 300);
    }
    context.fillStyle = color;
    context.font = '600 34px system-ui, sans-serif';
    context.textAlign = 'right';
    context.fillText(value, width - pad, y + (sub ? 48 : 58));
    context.textAlign = 'left';
  };
  summary.items.forEach((item, index) => {
    const installment = Number.isSafeInteger(item.installmentCurrent) && Number.isSafeInteger(item.installmentTotal) && (item.installmentTotal ?? 0) > 1
      ? `${en ? 'installment' : 'parcela'} ${item.installmentCurrent} ${en ? 'of' : 'de'} ${item.installmentTotal}` : '';
    line(listTop + index * rowHeight, item.merchant, installment, formatCurrency(item.amountCents, locale), item.amountCents < 0 ? '#73d5a2' : '#f2f5f8');
  });
  if (paid) line(listTop + summary.items.length * rowHeight, en ? 'Already received' : 'Já recebido', '', `− ${formatCurrency(summary.receivedCents, locale)}`, '#73d5a2');

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Não foi possível exportar a imagem em PNG.'));
    }, 'image/png');
  });
}

export async function createReimbursementPng(summary: ReimbursementImageSummary, locale: string): Promise<Blob> {
  const width = 1080;
  const padding = 72;
  const rowHeight = 74;
  const hasSourceMonthSummary = Array.isArray(summary.sourceMonthBalances);
  const sourceMonthBalances = summary.sourceMonthBalances ?? [];
  const sourceRowsStart = 478;
  const itemsHeadingY = hasSourceMonthSummary
    ? Math.max(536, sourceRowsStart + sourceMonthBalances.length * 26 + 32)
    : 536;
  const listTop = itemsHeadingY + 34;
  const height = listTop + Math.max(summary.items.length, 1) * rowHeight + 112;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Não foi possível preparar a imagem da cobrança.');

  const text = locale === 'en'
    ? {
      eyebrow: 'SHARED EXPENSE SUMMARY', title: 'Shared expenses', period: 'Period',
      owed: 'Share assigned', received: 'Already received', remaining: 'Still due',
      openAcrossMonths: 'Outstanding across months', creditBySourceMonth: 'Credit in source months',
      monthBalance: 'BALANCE BY SOURCE MONTH', items: 'ITEMS', share: 'PERSON’S SHARE', credit: 'Credit balance',
      installment: 'Installment',
      footer: 'Amounts shown are this person’s share of each expense.',
    }
    : {
      eyebrow: 'RESUMO DE DESPESAS COMPARTILHADAS', title: 'Cobrança de despesas', period: 'Período',
      owed: 'Parte atribuída', received: 'Já recebido', remaining: 'Falta pagar',
      openAcrossMonths: 'Em aberto nos meses', creditBySourceMonth: 'Crédito nos meses de origem',
      monthBalance: 'SALDO POR MÊS DE ORIGEM', items: 'LANÇAMENTOS', share: 'PARTE DA PESSOA', credit: 'Crédito excedente',
      installment: 'Parcela',
      footer: 'Os valores mostram apenas a parte desta pessoa em cada despesa.',
    };

  context.fillStyle = '#0b0f14';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#121923';
  context.fillRect(padding, 52, width - padding * 2, itemsHeadingY + 22 - 52);

  context.fillStyle = '#8fa3b8';
  context.font = '600 20px system-ui, sans-serif';
  context.fillText(text.eyebrow, padding + 36, 104);
  context.fillStyle = '#f2f5f8';
  context.font = '700 48px system-ui, sans-serif';
  drawText(context, text.title, padding + 36, 170, width - padding * 2 - 72);
  context.font = '600 34px system-ui, sans-serif';
  drawText(context, summary.personName, padding + 36, 224, width - padding * 2 - 72);
  context.fillStyle = '#a8b2bf';
  context.font = '22px system-ui, sans-serif';
  context.fillText(`${text.period}: ${summary.periodLabel}`, padding + 36, 270);

  const columns = [
    { label: text.owed, value: summary.owedCents },
    summary.sourceMonthBalances
      ? { label: text.openAcrossMonths, value: summary.remainingCents }
      : { label: text.received, value: summary.receivedCents },
    summary.sourceMonthBalances
      ? { label: text.creditBySourceMonth, value: summary.creditCents }
      : { label: text.remaining, value: summary.remainingCents },
  ];
  const columnGap = 16;
  const columnWidth = (width - padding * 2 - 72 - columnGap * 2) / 3;
  columns.forEach((column, index) => {
    const x = padding + 36 + index * (columnWidth + columnGap);
    context.fillStyle = '#1b2632';
    context.fillRect(x, 310, columnWidth, 132);
    context.fillStyle = '#a8b2bf';
    context.font = '20px system-ui, sans-serif';
    context.fillText(column.label, x + 18, 346);
    context.fillStyle = index === 2 ? '#93c5fd' : '#f2f5f8';
    context.font = '700 28px system-ui, sans-serif';
    drawText(context, formatCurrency(column.value, locale), x + 18, 397, columnWidth - 36);
  });

  if (hasSourceMonthSummary && sourceMonthBalances.length > 0) {
    context.fillStyle = '#a8b2bf';
    context.font = '600 16px system-ui, sans-serif';
    context.fillText(text.monthBalance, padding + 36, 466);
    sourceMonthBalances.forEach((month, index) => {
      const y = sourceRowsStart + index * 26;
      context.fillStyle = '#a8b2bf';
      context.font = '17px system-ui, sans-serif';
      context.fillText(month.periodLabel, padding + 36, y);
      context.textAlign = 'right';
      context.fillStyle = '#e5eaf0';
      const label = month.remainingCents > 0
        ? `${text.remaining}: ${formatCurrency(month.remainingCents, locale)}`
        : `${text.credit}: ${formatCurrency(month.creditCents, locale)}`;
      context.fillText(label, width - padding - 36, y);
      context.textAlign = 'left';
    });
  }

  context.fillStyle = '#f2f5f8';
  context.font = '700 20px system-ui, sans-serif';
  context.fillText(text.items, padding, itemsHeadingY);
  context.fillStyle = '#8793a1';
  context.font = '600 16px system-ui, sans-serif';
  context.textAlign = 'right';
  context.fillText(text.share, width - padding, itemsHeadingY);
  context.textAlign = 'left';

  summary.items.forEach((item, index) => {
    const y = listTop + index * rowHeight;
    context.fillStyle = index % 2 === 0 ? '#111821' : '#0e141b';
    context.fillRect(padding, y, width - padding * 2, rowHeight);
    context.fillStyle = '#e5eaf0';
    context.font = '600 22px system-ui, sans-serif';
    drawText(context, item.merchant, padding + 20, y + 32, width - padding * 2 - 280);
    const date = displayDate(item.date, locale);
    const hasInstallment = Number.isSafeInteger(item.installmentCurrent)
      && Number.isSafeInteger(item.installmentTotal)
      && (item.installmentCurrent ?? 0) > 0
      && (item.installmentTotal ?? 0) > 1;
    const installment = hasInstallment ? `${text.installment} ${item.installmentCurrent}/${item.installmentTotal}` : '';
    const subline = [item.periodLabel, date, installment].filter(Boolean).join(' · ');
    if (subline) {
      context.fillStyle = '#8793a1';
      context.font = '17px system-ui, sans-serif';
      drawText(context, subline, padding + 20, y + 57, width - padding * 2 - 280);
    }
    context.fillStyle = item.amountCents < 0 ? '#73d5a2' : '#e5eaf0';
    context.font = '600 22px system-ui, sans-serif';
    context.textAlign = 'right';
    context.fillText(formatCurrency(item.amountCents, locale), width - padding - 20, y + 43);
    context.textAlign = 'left';
  });

  const footerY = listTop + Math.max(summary.items.length, 1) * rowHeight + 46;
  context.fillStyle = '#8793a1';
  context.font = '17px system-ui, sans-serif';
  context.fillText(text.footer, padding, footerY);
  if (summary.creditCents > 0) {
    context.fillStyle = '#73d5a2';
    context.textAlign = 'right';
    const creditLabel = summary.sourceMonthBalances ? text.creditBySourceMonth : text.credit;
    context.fillText(`${creditLabel}: ${formatCurrency(summary.creditCents, locale)}`, width - padding, footerY);
    context.textAlign = 'left';
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Não foi possível exportar a imagem em PNG.'));
    }, 'image/png');
  });
}
