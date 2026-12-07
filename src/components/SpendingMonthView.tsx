import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { BudgetMonth } from '../types';
import { centsToAmount } from '../services/cardTransactions';
import { changeDifferenceCents, getSpendingPeriodView, isLargeChange, loadSpendingScope, saveSpendingScope, type SpendingPeriod, type SpendingScope } from '../services/spendingPeriod';
import { safeSetItem } from '../services/safeStorage';
import { usePreferences } from '../i18n';
import { RollingNumber } from './RollingNumber';

interface Props {
  month: BudgetMonth;
  months: BudgetMonth[];
  hideValues: boolean;
  onTogglePrivacy: () => void;
  onBack: () => void;
  /** Abre as contas mensais e fixas no dashboard. */
  onOpenFixed: () => void;
}

const PERIODS: SpendingPeriod[] = ['week', 'month', 'semester', 'year'];
const PERIOD_KEY = 'financa_spending_period_v1';

const copy = {
  'pt-BR': {
    title: 'Gastos do mês',
    back: 'Voltar ao dashboard',
    show: 'Mostrar valores',
    hide: 'Ocultar valores',
    periods: { week: 'Semana', month: 'Mês', semester: '6 meses', year: '1 ano' } as Record<SpendingPeriod, string>,
    heading: (period: SpendingPeriod, month: BudgetMonth) => period === 'week' ? 'Gastos nos últimos 7 dias' : period === 'month' ? `Gastos em ${month.name}` : period === 'semester' ? 'Gastos nos últimos 6 meses' : `Gastos em ${month.year}`,
    vs: (label: string, partial: boolean, period: SpendingPeriod) => `vs ${label}${partial && period === 'month' ? ' até o mesmo dia' : ''}`,
    noCompare: 'Sem período anterior para comparar',
    current: 'atual',
    previous: 'anterior',
    chart: 'Gasto acumulado no período comparado ao período anterior',
    where: 'Onde você mais gastou',
    swipe: 'deslize',
    times: (n: number) => n === 1 ? '1 vez' : `${n} vezes`,
    categories: 'Categorias do período',
    noCategory: 'Sem categoria',
    empty: 'Nenhum gasto nesse período.',
    undated: (n: number) => `${n} lançamento${n === 1 ? '' : 's'} sem data ficaram fora da semana.`,
    scopes: { daily: 'Dia a dia', all: 'Tudo' } as Record<SpendingScope, string>,
    scopeLabel: 'O que entra no total',
    fixedLine: (amount: string) => `+ ${amount} em contas fixas`,
    fixedIncluded: 'Inclui contas fixas e financiamento',
  },
  en: {
    title: 'Spending',
    back: 'Back to dashboard',
    show: 'Show values',
    hide: 'Hide values',
    periods: { week: 'Week', month: 'Month', semester: '6 months', year: '1 year' } as Record<SpendingPeriod, string>,
    heading: (period: SpendingPeriod, month: BudgetMonth) => period === 'week' ? 'Spending in the last 7 days' : period === 'month' ? `Spending in ${month.name}` : period === 'semester' ? 'Spending in the last 6 months' : `Spending in ${month.year}`,
    vs: (label: string, partial: boolean, period: SpendingPeriod) => `vs ${label}${partial && period === 'month' ? ' to the same day' : ''}`,
    noCompare: 'No previous period to compare',
    current: 'current',
    previous: 'previous',
    chart: 'Cumulative spending compared with the previous period',
    where: 'Where you spent most',
    swipe: 'swipe',
    times: (n: number) => n === 1 ? '1 time' : `${n} times`,
    categories: 'Categories in this period',
    noCategory: 'Uncategorized',
    empty: 'No spending in this period.',
    undated: (n: number) => `${n} undated entr${n === 1 ? 'y was' : 'ies were'} left out of the week.`,
    scopes: { daily: 'Day to day', all: 'Everything' } as Record<SpendingScope, string>,
    scopeLabel: 'What the total includes',
    fixedLine: (amount: string) => `+ ${amount} in fixed bills`,
    fixedIncluded: 'Includes fixed bills and financing',
  },
} as const;

function loadPeriod(): SpendingPeriod {
  try {
    const saved = localStorage.getItem(PERIOD_KEY) as SpendingPeriod | null;
    return saved && PERIODS.includes(saved) ? saved : 'month';
  } catch {
    return 'month';
  }
}

const W = 358;
const H = 160;
const TOP = 10;
const BOTTOM = 150;

/** Tela de gastos: total, comparação com o período anterior, onde mais gastou e categorias. */
export function SpendingMonthView({ month, months, hideValues, onTogglePrivacy, onBack, onOpenFixed }: Props) {
  const { locale, formatMoney, categoryColor, categoryLabel } = usePreferences();
  const text = copy[locale];
  const [period, setPeriod] = useState<SpendingPeriod>(loadPeriod);
  const [scope, setScope] = useState<SpendingScope>(loadSpendingScope);
  const view = useMemo(() => getSpendingPeriodView(months, month, period, locale, new Date(), scope), [months, month, period, locale, scope]);
  const pickScope = (next: SpendingScope) => {
    setScope(next);
    saveSpendingScope(next);
  };
  const money = (cents: number) => hideValues ? '••••' : formatMoney(centsToAmount(cents));
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Ao abrir, a tela começa do topo e o foco vai para o título (leitor de tela anuncia a troca).
  useEffect(() => {
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const pick = (next: SpendingPeriod) => {
    setPeriod(next);
    safeSetItem(PERIOD_KEY, next);
  };

  const max = Math.max(1, ...view.points, ...view.previousPoints);
  const x = (index: number) => 4 + index * ((W - 8) / Math.max(1, view.slots - 1));
  const y = (value: number) => BOTTOM - (value / max) * (BOTTOM - TOP);
  const path = (values: number[]) => values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');
  const currentPath = path(view.points.length === 1 ? [view.points[0], view.points[0]] : view.points);
  const endIndex = Math.max(0, view.points.length - 1);
  const endX = x(view.points.length === 1 ? 1 : endIndex);
  const endY = y(view.points[endIndex] ?? 0);
  const change = view.changePercent;
  const changeText = change === undefined || !view.previousLabel
    ? text.noCompare
    : isLargeChange(change, view.previousCents)
      ? `${change > 0 ? '+' : '−'}${money(Math.abs(changeDifferenceCents(change, view.previousCents ?? 0)))}`
      : `${Math.abs(change).toLocaleString(locale === 'en' ? 'en-US' : 'pt-BR', { maximumFractionDigits: 1 })}%`;
  const chartKey = `${period}:${scope}:${month.id}`;

  return (
    <section className="spending-view" aria-labelledby="spending-view-title">
      <div className="spending-view-top">
        <button type="button" className="spending-view-icon" onClick={onBack} aria-label={text.back} title={text.back}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <h2 id="spending-view-title" ref={headingRef} tabIndex={-1}>{text.title}</h2>
        <button type="button" className="spending-view-icon" onClick={onTogglePrivacy} aria-pressed={hideValues} aria-label={hideValues ? text.show : text.hide} title={hideValues ? text.show : text.hide}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
            {hideValues && <path d="M4 4l16 16" />}
          </svg>
        </button>
      </div>

      <div className="spending-view-total">
        <div className="spending-view-label-row">
          <span className="spending-view-label">{text.heading(period, month)}</span>
          <div className="spending-view-scope" role="radiogroup" aria-label={text.scopeLabel} style={{ '--scope-index': scope === 'daily' ? 0 : 1 } as CSSProperties}>
            <span className="spending-view-scope-pill" aria-hidden="true" />
            {(['daily', 'all'] as SpendingScope[]).map((item) => (
              <button key={item} type="button" role="radio" aria-checked={scope === item} className={scope === item ? 'is-active' : undefined} onClick={() => pickScope(item)}>{text.scopes[item]}</button>
            ))}
          </div>
        </div>
        <strong>{hideValues ? '••••' : <RollingNumber key={chartKey} rollOnMount value={formatMoney(centsToAmount(view.totalCents))} duration={800} />}</strong>
        <span className="spending-view-change">
          {change !== undefined && view.previousLabel && (
            <span className={change <= 0 ? 'is-good' : 'is-bad'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{change <= 0 ? <path d="M12 5v14M5 12l7 7 7-7" /> : <path d="M12 19V5M5 12l7-7 7 7" />}</svg>
              {changeText}
            </span>
          )}
          <span className="spending-view-muted">{change !== undefined && view.previousLabel ? text.vs(view.previousLabel, view.partial, period) : changeText}</span>
        </span>
        {scope === 'daily' && view.fixedCents > 0 && (
          <button type="button" className="spending-view-fixed" onClick={onOpenFixed}>
            {text.fixedLine(money(view.fixedCents))}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        )}
        {scope === 'all' && <span className="spending-view-fixed-note">{text.fixedIncluded}</span>}
      </div>

      <figure className="spending-view-chart">
        <svg key={chartKey} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={text.chart}>
          <defs>
            <linearGradient id="spending-view-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#34d399" stopOpacity="0.22" />
              <stop offset="1" stopColor="#34d399" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" x2={W} y1={BOTTOM} y2={BOTTOM} className="spending-view-axis" />
          <line x1="0" x2={W} y1={(TOP + BOTTOM) / 2} y2={(TOP + BOTTOM) / 2} className="spending-view-grid" />
          {view.previousPoints.length > 1 && <path d={path(view.previousPoints)} className="spending-view-previous" />}
          {view.points.length > 0 && (
            <>
              <path d={`${currentPath} L${endX.toFixed(1)} ${BOTTOM} L4 ${BOTTOM} Z`} fill="url(#spending-view-area)" className="spending-view-area" />
              <path d={currentPath} pathLength={1} className="spending-view-line" />
              <circle cx={endX} cy={endY} r="4" className="spending-view-pulse" />
              <circle cx={endX} cy={endY} r="4" className="spending-view-dot" />
            </>
          )}
        </svg>
        <figcaption>
          <span>{view.startLabel}</span>
          <span className="spending-view-legend">
            <span><i className="is-current" aria-hidden="true" />{text.current}</span>
            <span><i className="is-previous" aria-hidden="true" />{text.previous}</span>
          </span>
          <span>{view.endLabel}</span>
        </figcaption>
      </figure>

      <div className="spending-view-periods" role="tablist" aria-label={text.title} style={{ '--period-index': PERIODS.indexOf(period) } as CSSProperties}>
        <span className="spending-view-period-pill" aria-hidden="true" />
        {PERIODS.map((item) => (
          <button key={item} type="button" role="tab" aria-selected={item === period} className={item === period ? 'is-active' : undefined} onClick={() => pick(item)}>
            {text.periods[item]}
          </button>
        ))}
      </div>

      {view.undatedCount > 0 && period === 'week' && <p className="spending-view-note">{text.undated(view.undatedCount)}</p>}

      {view.merchants.length === 0 ? (
        <p className="spending-view-note">{text.empty}</p>
      ) : (
        <>
          <div className="spending-view-section-head">
            <h3>{text.where}</h3>
            <small>{text.swipe}</small>
          </div>
          <ul key={`m:${chartKey}`} className="spending-view-merchants">
            {view.merchants.map((merchant, index) => {
              const color = merchant.category ? categoryColor(merchant.category) : '#8b8b8b';
              return (
                <li key={merchant.name} style={{ animationDelay: `${index * 50}ms` }}>
                  <span className="spending-view-mark" style={{ background: color }} aria-hidden="true">{merchant.name.trim().slice(0, 1).toLocaleUpperCase(locale)}</span>
                  <span className="spending-view-merchant-name">{merchant.name}</span>
                  <strong>{money(merchant.cents)}</strong>
                  <small>{text.times(merchant.count)}</small>
                </li>
              );
            })}
          </ul>

          <h3 className="spending-view-section-title">{text.categories}</h3>
          <ul key={`c:${chartKey}`} className="spending-view-categories">
            {view.categories.map((row, index) => {
              const color = row.category ? categoryColor(row.category) : '#6b6b6b';
              const percent = `${Math.round(row.share * 100)}%`;
              return (
                <li key={row.category ?? 'none'} style={{ animationDelay: `${index * 45}ms` }}>
                  <span className="spending-view-category-line">
                    <i style={{ background: color }} aria-hidden="true" />
                    <span className="spending-view-category-name">{row.category ? categoryLabel(row.category) : text.noCategory}</span>
                    <small>{percent}</small>
                    <strong>{money(row.cents)}</strong>
                  </span>
                  <span className="spending-view-bar" aria-hidden="true"><span style={{ width: percent, background: color, animationDelay: `${index * 45}ms` }} /></span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
