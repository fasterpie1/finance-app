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
