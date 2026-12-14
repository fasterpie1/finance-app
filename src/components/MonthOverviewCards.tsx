import { useMemo, useState, type ReactNode } from 'react';
import type { BudgetMonth } from '../types';
import { centsToAmount } from '../services/cardTransactions';
import { changeDifferenceCents, isLargeChange, loadSpendingScope } from '../services/spendingPeriod';
import { getInstallmentPlans, getInstallmentProjection, getCardCategorySummary, getSpendingComparison, getSubscriptionChange } from '../services/monthOverview';
import { usePreferences } from '../i18n';
import { RollingNumber } from './RollingNumber';

interface Props {
  month: BudgetMonth;
  months: BudgetMonth[];
  hideValues: boolean;
  /** Abre o gráfico "Gastos no cartão por categoria" mais abaixo. */
  onOpenCardCategories: () => void;
  onOpenInstallments: () => void;
  onOpenSpending: () => void;
  /** Abre a tela só de assinaturas (sem ela, cai nos gastos do mês). */
  onOpenSubscriptions?: () => void;
  /** Mostra/oculta os valores (o mesmo olho do topo), no centro dos quatro cards. */
  onTogglePrivacy: () => void;
}

const copy = {
  'pt-BR': {
    title: 'Resumo do mês',
    showValues: 'Mostrar valores',
    hideValuesLabel: 'Ocultar valores',
    hint: 'toque para ver detalhes',
    cardCategories: 'Cartão por categoria',
    noCategory: 'Sem categoria',
    noCardSpending: 'Sem compras no cartão',
    ofCard: (pct: number) => `${pct}% do cartão`,
    sameAs: (name: string) => `igual a ${name.slice(0, 3).toLowerCase()}.`,
    vsMonth: (name: string) => `vs ${name.slice(0, 3).toLowerCase()}.`,
    installments: 'Parcelamentos',
    installmentsCount: (n: number) => n === 1 ? '1 em andamento' : `${n} em andamento`,
    noInstallments: 'Nenhuma compra parcelada',
    thisMonth: 'neste mês',
    subscriptions: 'Assinaturas',
    subscriptionsCount: (n: number) => n === 1 ? '1 neste mês' : `${n} neste mês`,
    noSubscriptions: 'Nenhuma lançada',
    spending: 'Gastos do mês',
    spendingDaily: 'Gastos do dia a dia',
    vs: (name: string, partial: boolean) => partial ? `vs ${name.slice(0, 3).toLocaleLowerCase('pt-BR')}. até hoje` : `vs ${name.toLocaleLowerCase('pt-BR')}`,
    noPrevious: 'Sem mês anterior para comparar',
  },
  en: {
    title: 'Month overview',
    showValues: 'Show values',
    hideValuesLabel: 'Hide values',
    hint: 'tap for details',
    cardCategories: 'Card by category',
    noCategory: 'Uncategorized',
    noCardSpending: 'No card purchases',
    ofCard: (pct: number) => `${pct}% of card`,
    sameAs: (name: string) => `same as ${name.slice(0, 3)}`,
    vsMonth: (name: string) => `vs ${name.slice(0, 3)}`,
    installments: 'Installments',
    installmentsCount: (n: number) => n === 1 ? '1 in progress' : `${n} in progress`,
    noInstallments: 'No installment purchases',
    thisMonth: 'this month',
    subscriptions: 'Subscriptions',
    subscriptionsCount: (n: number) => n === 1 ? '1 this month' : `${n} this month`,
    noSubscriptions: 'None recorded',
    spending: 'Spending this month',
    spendingDaily: 'Day-to-day spending',
    vs: (name: string, partial: boolean) => partial ? `vs ${name.slice(0, 3)} so far` : `vs ${name}`,
    noPrevious: 'No previous month to compare',
  },
} as const;

function Tile({ label, onClick, aside, children, ariaLabel }: { label: string; onClick: () => void; aside?: ReactNode; children: ReactNode; ariaLabel: string }) {
  return (
    <button type="button" className="month-overview-tile" onClick={onClick} aria-label={ariaLabel}>
      <span className="month-overview-tile-head">
        <span className="month-overview-label">{label}</span>
        {aside}
      </span>
      {children}
    </button>
  );
}

/** Linha pequena: mês atual cheio e o anterior tracejado, ambos na mesma escala. */
function Sparkline({ current, previous }: { current: number[]; previous: number[] }) {
  const length = Math.max(current.length, previous.length, 2);
  const max = Math.max(1, ...current, ...previous);
  const toPath = (values: number[], total: number) => values.map((value, index) => `${index ? 'L' : 'M'}${(2 + index * (136 / (total - 1))).toFixed(1)} ${(24 - (value / max) * 20).toFixed(1)}`).join(' ');
  const total = Math.max(length, previous.length);
  return (
    <svg className="month-overview-spark" viewBox="0 0 140 26" preserveAspectRatio="none" aria-hidden="true">
      {previous.length > 1 && <path d={toPath(previous, total)} fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.5" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      {current.length > 1 && <path className="month-overview-spark-line" d={toPath(current, total)} pathLength={1} fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/**
 * Quatro atalhos abaixo do "Pode gastar" com o que está fora das contas fixas: fatura, parcelas,
 * assinaturas e o ritmo de gastos. Cada um leva para onde o detalhe já existe.
 */
export function MonthOverviewCards({ month, months, hideValues, onOpenCardCategories, onOpenInstallments, onOpenSpending, onOpenSubscriptions, onTogglePrivacy }: Props) {
  const { locale, formatMoney, categoryColor, categoryLabel } = usePreferences();
  const text = copy[locale];
  const money = (cents: number) => formatMoney(centsToAmount(cents));
  const value = (cents: number) => hideValues ? <span className="privacy-mask" style={{ color: 'var(--privacy-mask)' }}>••••</span> : <RollingNumber rollOnMount value={money(cents)} duration={800} />;

  const plans = useMemo(() => getInstallmentPlans(month), [month]);
  const projection = useMemo(() => getInstallmentProjection(plans, 6), [plans]);
  const subscriptions = useMemo(() => getSubscriptionChange(month, months), [month, months]);
  const cardCategories = useMemo(() => getCardCategorySummary(month), [month]);
  const topCategory = cardCategories.rows[0];
  const percentText = (value: number) => `${Math.abs(value).toLocaleString(locale === 'en' ? 'en-US' : 'pt-BR', { maximumFractionDigits: 1 })}%`;
  const subscriptionChange = subscriptions.changePercent;
  const subscriptionChangeText = subscriptionChange === undefined || !subscriptions.previousName
    ? ''
    : Math.abs(subscriptionChange) < 0.5
      ? `= ${text.sameAs(subscriptions.previousName)}`
      : `${subscriptionChange > 0 ? '↑' : '↓'} ${isLargeChange(subscriptionChange, subscriptions.previousCents)
        ? (hideValues ? '••••' : money(Math.abs(changeDifferenceCents(subscriptionChange, subscriptions.previousCents ?? 0))))
        : percentText(subscriptionChange)} ${text.vsMonth(subscriptions.previousName)}`;
  const subscriptionChangeClass = subscriptionChange === undefined || Math.abs(subscriptionChange) < 0.5 ? '' : subscriptionChange > 0 ? ' is-bad' : ' is-good';
  const [scope] = useState(loadSpendingScope);
  const comparison = useMemo(() => getSpendingComparison(month, months, new Date(), scope), [month, months, scope]);
  const maxProjection = Math.max(1, ...projection);

  const change = comparison.changePercent;
  const changeText = change === undefined || !comparison.previousName
    ? text.noPrevious
    : Math.abs(change) < 0.5
      ? `= ${text.sameAs(comparison.previousName)}`
      : `${change <= 0 ? '↓' : '↑'} ${isLargeChange(change, comparison.previousCents)
      ? (hideValues ? '••••' : money(Math.abs(changeDifferenceCents(change, comparison.previousCents ?? 0))))
      : `${Math.abs(change).toLocaleString(locale === 'en' ? 'en-US' : 'pt-BR', { maximumFractionDigits: 1 })}%`} ${text.vs(comparison.previousName, comparison.partial)}`;
  const topLabel = topCategory ? (topCategory.category ? categoryLabel(topCategory.category) : text.noCategory) : '';
  const cardSub = topCategory ? `${hideValues ? '••••' : money(topCategory.cents)} · ${text.ofCard(Math.round(topCategory.share * 100))}` : text.noCardSpending;

  return (
    <section id="month-overview" className="month-overview" aria-label={text.title}>
      <div className="month-overview-heading">
        <span>{text.title}</span>
        <small>{text.hint}</small>
      </div>
      <div className="month-overview-grid">
        <Tile label={text.cardCategories} onClick={onOpenCardCategories} ariaLabel={`${text.cardCategories}: ${topCategory ? `${topLabel}, ${cardSub}` : text.noCardSpending}`}>
          <span className="month-overview-value month-overview-category">
            {topCategory && <i aria-hidden="true" style={{ background: topCategory.category ? categoryColor(topCategory.category) : '#525252' }} />}
            <span>{topCategory ? topLabel : '—'}</span>
          </span>
          <span className="month-overview-sub">{cardSub}</span>
          {cardCategories.rows.length > 0 && (
            <span className="month-overview-stack" aria-hidden="true">
              {cardCategories.rows.slice(0, 5).map((row, index) => (
                <span key={row.category ?? 'none'} style={{ flexGrow: row.share, background: row.category ? categoryColor(row.category) : '#525252', animationDelay: `${index * 70}ms` }} />
              ))}
              {cardCategories.rows.length > 5 && <span style={{ flexGrow: cardCategories.rows.slice(5).reduce((sum, row) => sum + row.share, 0), background: '#3a3a3a' }} />}
            </span>
          )}
        </Tile>

        <Tile label={text.installments} onClick={onOpenInstallments} ariaLabel={`${text.installments}: ${plans.length ? text.installmentsCount(plans.length) : text.noInstallments}`}
          aside={plans.length > 0 ? (
            <span className="month-overview-bars" aria-hidden="true">
              {projection.map((cents, index) => (
                <span key={index} className={index === 0 ? 'is-current' : undefined} style={{ height: `${Math.max(3, Math.round((cents / maxProjection) * 22))}px`, animationDelay: `${index * 60}ms` }} />
              ))}
            </span>
          ) : undefined}>
          <span className="month-overview-value">{plans.length ? text.installmentsCount(plans.length) : '—'}</span>
          <span className="month-overview-sub">{plans.length ? `${hideValues ? '••••' : money(projection[0])} ${text.thisMonth}` : text.noInstallments}</span>
        </Tile>

        <Tile label={text.subscriptions} onClick={onOpenSubscriptions ?? onOpenSpending} ariaLabel={`${text.subscriptions}: ${hideValues ? '••••' : money(subscriptions.cents)}. ${subscriptionChangeText}`}>
          <span className="month-overview-value">{value(subscriptions.cents)}</span>
          <span className="month-overview-sub">{subscriptions.count ? text.subscriptionsCount(subscriptions.count) : text.noSubscriptions}</span>
          {subscriptionChangeText && <span className={`month-overview-sub${subscriptionChangeClass}`}>{subscriptionChangeText}</span>}
        </Tile>

        <Tile label={scope === 'daily' ? text.spendingDaily : text.spending} onClick={onOpenSpending} ariaLabel={`${scope === 'daily' ? text.spendingDaily : text.spending}: ${hideValues ? '••••' : money(comparison.cents)}. ${changeText}`}>
          <span className="month-overview-value">{value(comparison.cents)}</span>
          <span className={`month-overview-sub${change === undefined || Math.abs(change) < 0.5 ? '' : change <= 0 ? ' is-good' : ' is-bad'}`}>{changeText}</span>
          <Sparkline current={comparison.cumulative} previous={comparison.previousCumulative} />
        </Tile>
        <button
          type="button"
          className={`month-overview-eye${hideValues ? ' is-hidden' : ''}`}
          onClick={onTogglePrivacy}
          aria-pressed={hideValues}
          aria-label={hideValues ? text.showValues : text.hideValuesLabel}
          title={hideValues ? text.showValues : text.hideValuesLabel}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
            <path className="month-overview-eye-slash" d="M4 4l16 16" />
          </svg>
        </button>
      </div>
    </section>
  );
}
