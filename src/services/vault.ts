import type { BudgetMonth } from '../types';

/**
 * "Cofre": as caixinhas de meta, o que foi guardado em cada mês e os CDBs registrados.
 *
 * Não é de um mês só, mas o banco guarda a lista de meses (`user_finance_data.months`). Por isso o
 * cofre inteiro vai copiado em todos os meses, com `updatedAt`: ler pega a cópia mais nova, gravar
 * escreve a mesma cópia em todos. Excluir um mês não perde nada e nenhuma coluna nova é necessária.
 */

export interface SavingsBox {
  id: string;
  name: string;
  /** Valor que a pessoa quer juntar; 0 ou ausente é caixinha sem alvo. */
  targetCents?: number;
  /** Prazo no formato AAAA-MM. */
  deadline?: string;
  createdAt: string;
  archived?: boolean;
}

export interface BoxDeposit {
  id: string;
  boxId: string;
  /** Positivo guarda, negativo tira da caixinha. */
  amountCents: number;
  /** Mês do orçamento de onde o dinheiro saiu: é a sobra desse mês que diminui. */
  monthId: string;
  date: string;
}

export type CdbKind = 'liquidez' | 'limite' | 'outro';

export interface CdbInvestment {
  id: string;
  boxId?: string;
  label: string;
  amountCents: number;
  /** Data da aplicação, AAAA-MM-DD. */
  date: string;
  /** Percentual do CDI, ex.: 101. */
  cdiPct: number;
  kind: CdbKind;
  /** Vencimento AAAA-MM-DD; ausente é liquidez diária. */
  maturity?: string;
  redeemed?: boolean;
}

export interface FinanceVault {
  v: 1;
  updatedAt: string;
  /** CDI ao ano usado nas estimativas, em %. */
  cdiAnnualPct: number;
  boxes: SavingsBox[];
  deposits: BoxDeposit[];
  investments: CdbInvestment[];
}

export const DEFAULT_CDI_ANNUAL_PCT = 13.65;
/** Médias dos CDBs do C6 nos relatórios de rentabilidade de 12 meses que o Paulo mandou. */
export const CDB_KIND_DEFAULT_PCT: Record<CdbKind, number> = { liquidez: 101, limite: 99, outro: 100 };

export function emptyVault(): FinanceVault {
  return { v: 1, updatedAt: new Date(0).toISOString(), cdiAnnualPct: DEFAULT_CDI_ANNUAL_PCT, boxes: [], deposits: [], investments: [] };
}

function isVault(value: unknown): value is FinanceVault {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<FinanceVault>;
  return typeof v.updatedAt === 'string' && Array.isArray(v.boxes) && Array.isArray(v.deposits) && Array.isArray(v.investments);
}

/** A cópia mais nova entre os meses. */
export function readVault(months: BudgetMonth[]): FinanceVault {
  let best: FinanceVault | null = null;
  for (const month of months) {
    const candidate = (month as BudgetMonth & { vault?: unknown }).vault;
    if (!isVault(candidate)) continue;
    if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
  }
  if (!best) return emptyVault();
  const cdi = Number(best.cdiAnnualPct);
  return { ...best, cdiAnnualPct: Number.isFinite(cdi) && cdi > 0 && cdi < 100 ? cdi : DEFAULT_CDI_ANNUAL_PCT };
}

/** Grava a mesma cópia em todos os meses. */
export function writeVault(months: BudgetMonth[], vault: FinanceVault, now = new Date()): BudgetMonth[] {
  const stamped: FinanceVault = { ...vault, v: 1, updatedAt: now.toISOString() };
  return months.map((month) => ({ ...month, vault: stamped }));
}

export function vaultId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** Quanto foi guardado nas caixinhas com dinheiro deste mês (líquido de retiradas, nunca negativo). */
export function monthDepositsCents(vault: FinanceVault, monthId: string): number {
  const total = vault.deposits.filter((d) => d.monthId === monthId).reduce((sum, d) => sum + d.amountCents, 0);
  return Math.max(0, total);
}

/**
 * O que sai da sobra antes do "Pode gastar". A Meta financeira e as caixinhas são duas formas de
 * reservar o mesmo dinheiro, então vale a maior das duas e nada é descontado duas vezes.
 */
export function reservedCents(manualGoalCents: number, depositsCents: number): number {
  return Math.max(Math.max(0, manualGoalCents), Math.max(0, depositsCents));
}

export function boxBalanceCents(vault: FinanceVault, boxId: string): number {
  return Math.max(0, vault.deposits.filter((d) => d.boxId === boxId).reduce((sum, d) => sum + d.amountCents, 0));
}

export function boxInvestedCents(vault: FinanceVault, boxId: string): number {
  return vault.investments.filter((i) => i.boxId === boxId && !i.redeemed).reduce((sum, i) => sum + i.amountCents, 0);
}

// ====== Rendimento ======

const DAY = 86_400_000;

function parseDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

export function daysBetween(fromIso: string, to: Date): number {
  const end = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.max(0, Math.round((end - parseDay(fromIso)) / DAY));
}

/** Alíquota regressiva do IR em renda fixa, pelo tempo aplicado. */
export function irRate(days: number): number {
  if (days <= 180) return 0.225;
  if (days <= 360) return 0.2;
  if (days <= 720) return 0.175;
  return 0.15;
}

export function annualRate(cdiAnnualPct: number, cdiPct: number): number {
  return (cdiAnnualPct / 100) * (cdiPct / 100);
}

/** Valor bruto depois de `days` dias corridos, juros compostos sobre 365 dias. */
export function grossValueCents(amountCents: number, rate: number, days: number): number {
  return Math.round(amountCents * Math.pow(1 + rate, Math.max(0, days) / 365));
}

export interface InvestmentEstimate {
  daysHeld: number;
  /** Rendeu até hoje, antes do IR. */
  earnedGrossCents: number;
  /** Rendimento dos próximos 30 dias, já sem IR. */
  nextMonthNetCents: number;
  nextMonthGrossCents: number;
  /** Rendimento dos próximos 12 meses, já sem IR. */
  next12NetCents: number;
  next12GrossCents: number;
  irNow: number;
  /** Data em que a alíquota cai, AAAA-MM-DD, ou null se já está na mínima. */
  irDropsOn: string | null;
  /** Resgate antes desta data paga IOF (30 dias). */
  iofUntil: string | null;
}

function addDaysIso(iso: string, days: number): string {
  return new Date(parseDay(iso) + days * DAY).toISOString().slice(0, 10);
}

export function estimateInvestment(inv: CdbInvestment, cdiAnnualPct: number, today = new Date()): InvestmentEstimate {
  const rate = annualRate(cdiAnnualPct, inv.cdiPct);
  const held = daysBetween(inv.date, today);
  const now = grossValueCents(inv.amountCents, rate, held);
  const in30 = grossValueCents(inv.amountCents, rate, held + 30);
  const in365 = grossValueCents(inv.amountCents, rate, held + 365);
  // O IR incide sobre todo o rendimento no resgate; o "líquido" de um período é o ganho daquele período
  // menos a alíquota que valerá no fim dele.
  const nextMonthGross = in30 - now;
  const next12Gross = in365 - now;
  const thresholds = [180, 360, 720];
  const nextThreshold = thresholds.find((t) => held < t + 1);
  return {
    daysHeld: held,
    earnedGrossCents: now - inv.amountCents,
    nextMonthGrossCents: nextMonthGross,
    nextMonthNetCents: Math.round(nextMonthGross * (1 - irRate(held + 30))),
    next12GrossCents: next12Gross,
    next12NetCents: Math.round(next12Gross * (1 - irRate(held + 365))),
    irNow: irRate(held),
    irDropsOn: nextThreshold === undefined ? null : addDaysIso(inv.date, nextThreshold + 1),
    iofUntil: held < 30 ? addDaysIso(inv.date, 30) : null,
  };
}

/**
 * Valor bruto previsto no fim de cada um dos próximos `months` meses (índice 0 = hoje), por investimento.
 * Investimento ainda não aplicado entra com 0 até a data da aplicação.
 */
export function projectionSeries(investments: CdbInvestment[], cdiAnnualPct: number, today = new Date(), months = 12): Array<{ id: string; values: number[] }> {
  return investments.filter((i) => !i.redeemed).map((inv) => {
    const rate = annualRate(cdiAnnualPct, inv.cdiPct);
    const values: number[] = [];
    for (let k = 0; k <= months; k += 1) {
      const at = new Date(today.getFullYear(), today.getMonth() + k, today.getDate());
      const startsLater = parseDay(inv.date) > Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());
      values.push(startsLater ? 0 : grossValueCents(inv.amountCents, rate, daysBetween(inv.date, at)));
    }
    return { id: inv.id, values };
  });
}
