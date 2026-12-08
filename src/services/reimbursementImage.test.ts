import { describe, expect, it, vi } from 'vitest';
import type { BudgetMonth, CreditCardTransaction } from '../types';
import { createReimbursementPng, getReimbursementImageSummary, getReimbursementImageSummaryAcrossMonths } from './reimbursementImage';

function transaction(overrides: Partial<CreditCardTransaction>): CreditCardTransaction {
  return {
    id: 'tx',
    invoiceId: 'inv',
    merchant: 'Mercado',
    amountCents: 9000,
    type: 'PURCHASE',
    owner: 'SHARED',
    personalAmountCents: 3000,
    thirdPartyShares: [
      { personName: 'Ana', amountCents: 3000 },
      { personName: 'Bia', amountCents: 3000 },
    ],
    ...overrides,
  };
}

describe('resumo de cobrança para imagem', () => {
  it('lista apenas as partes da pessoa e desconta recebimentos do saldo em aberto', () => {
    const summary = getReimbursementImageSummary('Ana', 'Outubro 2026', [
      transaction({ date: '08/10' }),
      transaction({
        id: 'refund',
        merchant: 'Estorno',
        amountCents: 3000,
        type: 'REFUND',
        personalAmountCents: 1000,
        thirdPartyShares: [
          { personName: 'Ana', amountCents: 1000 },
          { personName: 'Bia', amountCents: 1000 },
        ],
      }),
    ], [{ id: 'receipt', personName: 'Ana', amountCents: 500, date: '2026-10-10' }]);

    expect(summary.items.map((item) => item.amountCents)).toEqual([3000, -1000]);
    expect(summary.owedCents).toBe(2000);
    expect(summary.receivedCents).toBe(500);
    expect(summary.remainingCents).toBe(1500);
  });

  it('includes installment numbers for shared purchases and bills', () => {
    const summary = getReimbursementImageSummary('Ana', 'Outubro 2026', [
      transaction({ installmentCurrent: 3, installmentTotal: 12 }),
    ], [], [{
      id: 'bill',
      name: 'Sofá',
      category: 'compras',
      amount: 120,
      dueDay: 10,
      type: 'parcela',
      isPaid: false,
      month: 'Outubro',
      note: '',
      installmentCurrent: 2,
      installmentTotal: 6,
      thirdPartyNames: ['Ana'],
    }]);

    expect(summary.items.map(({ installmentCurrent, installmentTotal }) => [installmentCurrent, installmentTotal]))
      .toEqual([[3, 12], [2, 6]]);
  });

  it('renders the installment number on each image line', async () => {
    const summary = getReimbursementImageSummary('Ana', 'Outubro 2026', [
      transaction({ date: '10/10', installmentCurrent: 3, installmentTotal: 12 }),
    ], []);
    const renderedText: string[] = [];
    const context = {
      fillRect: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 8 }),
      fillText: (text: string) => renderedText.push(text),
    } as unknown as CanvasRenderingContext2D;
    const canvas = {
      getContext: () => context,
      toBlob: (callback: BlobCallback) => callback(new Blob()),
    } as unknown as HTMLCanvasElement;
    vi.stubGlobal('document', { createElement: () => canvas });

    try {
      await createReimbursementPng(summary, 'pt-BR');
      expect(renderedText).toContain('10/10 · Parcela 3/12');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows cross-month debt and credit separately instead of netting receipts across months', async () => {
    const months: BudgetMonth[] = [
      {
        id: 'january',
        name: 'January',
        year: 2026,
        income: 0,
        bills: [],
        creditCardInvoices: [{
          id: 'january-invoice',
          month: 'January',
          year: 2026,
          transactions: [transaction({
            owner: 'THIRD_PARTY',
            thirdPartyName: 'Ana',
            thirdPartyShares: undefined,
            amountCents: 10000,
          })],
        }],
      },
      {
        id: 'february',
        name: 'February',
        year: 2026,
        income: 0,
        bills: [],
        creditCardInvoices: [],
        reimbursementReceipts: [{ id: 'february-receipt', personName: 'Ana', amountCents: 5000, date: '2026-02-10' }],
      },
    ];
    const summary = getReimbursementImageSummaryAcrossMonths('Ana', 'Open balances by source month', months);
    expect(summary.remainingCents).toBe(10000);
    expect(summary.creditCents).toBe(5000);
    expect(summary.sourceMonthBalances).toEqual([
      { periodLabel: 'January 2026', remainingCents: 10000, creditCents: 0 },
      { periodLabel: 'February 2026', remainingCents: 0, creditCents: 5000 },
    ]);

    const renderedText: string[] = [];
    const context = {
      fillRect: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 8 }),
      fillText: (text: string) => renderedText.push(text),
    } as unknown as CanvasRenderingContext2D;
    const canvas = {
      getContext: () => context,
      toBlob: (callback: BlobCallback) => callback(new Blob()),
    } as unknown as HTMLCanvasElement;
    vi.stubGlobal('document', { createElement: () => canvas });

    try {
      await createReimbursementPng(summary, 'en');
      expect(renderedText).toContain('Outstanding across months');
      expect(renderedText).toContain('Credit in source months');
      expect(renderedText).toContain('January 2026');
      expect(renderedText).toContain('February 2026');
      expect(renderedText).toContain('BALANCE BY SOURCE MONTH');
      expect(renderedText.some((text) => text.startsWith('Still due:'))).toBe(true);
      expect(renderedText.some((text) => text.startsWith('Credit balance:'))).toBe(true);
      expect(renderedText).not.toContain('Already received');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('cobrança de um mês só', () => {
  it('limpa nomes de maquininha e números de loja', async () => {
    const { cleanChargeName } = await import('./reimbursementImage');
    expect(cleanChargeName('IFD*DANIDU PIZZARIA GR')).toBe('Danidu Pizzaria Gr');
    expect(cleanChargeName('MP *MELIMAIS')).toBe('Melimais');
    expect(cleanChargeName('PREZUNIC 743')).toBe('Prezunic');
    expect(cleanChargeName('Apple TV')).toBe('Apple TV');
    expect(cleanChargeName('AIRBNB * HM8A59NBSD')).toBe('Airbnb');
    expect(cleanChargeName('JIM.COM* 61318264 NAI')).toBe('Jim.com');
    expect(cleanChargeName('DECOLAR')).toBe('Decolar');
  });
  it('só o mês escolhido, com a parte da pessoa e sem datas', async () => {
    const { getReimbursementImageSummaryForMonth } = await import('./reimbursementImage');
    const month = {
      id: 'd', name: 'Dezembro', year: 2026, income: 0,
      bills: [{ id: 'a', name: 'Apple TV', category: 'assinatura', amount: 34.9, dueDay: 8, type: 'mensal', isPaid: false, month: 'Dezembro', note: '', thirdPartyNames: ['Ana'] }],
      creditCardInvoices: [{ id: 'i', month: 'Dezembro', year: 2026, isPaid: false, transactions: [
        { id: 't', invoiceId: 'i', merchant: 'IFD*JANTAR BAR', amountCents: 24000, type: 'PURCHASE', owner: 'SHARED', personalAmountCents: 12000, thirdPartyName: 'Ana', category: 'lazer', date: '2026-12-05' },
      ] }],
      reimbursementReceipts: [{ id: 'r', personName: 'Ana', amountCents: 5000, date: '2026-12-06' }],
    } as unknown as Parameters<typeof getReimbursementImageSummaryForMonth>[2];
    const summary = getReimbursementImageSummaryForMonth('Ana', 'Dezembro 2026', month);
    expect(summary.items).toEqual([
      { merchant: 'Jantar Bar', amountCents: 12000, installmentCurrent: undefined, installmentTotal: undefined },
      { merchant: 'Apple TV', amountCents: 1745, installmentCurrent: undefined, installmentTotal: undefined },
    ]);
    expect([summary.owedCents, summary.receivedCents, summary.remainingCents]).toEqual([13745, 5000, 8745]);
  });
});
