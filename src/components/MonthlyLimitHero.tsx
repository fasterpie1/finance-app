import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { safeSetItem } from '../services/safeStorage';
import { centsToAmount } from '../services/cardTransactions';
import { getMonthlyBudgetSummary, getSavingsGoalProgress } from '../services/monthlyBudget';
import { usePreferences } from '../i18n';
import { RollingNumber } from './RollingNumber';

interface Props {
  predictedRemainderCents: number;
  savingsGoalCents: number;
  paidBillCount: number;
  totalBillCount: number;
  hasCardItems: boolean;
  allObligationsPaid: boolean;
  celebrationKey: number;
  hideValues?: boolean;
  /** Valor das contas ainda a pagar: aparece no resumo quando os detalhes estão fechados. */
  pendingCents?: number;
  /** Números que formam o "Pode gastar" (entrada, contas, pago, sobra). Ficam recolhíveis dentro do card. */
  details?: ReactNode;
  /** Nome do que foi reservado quando não é a Meta financeira (ex.: "Guardado nas metas"). */
  goalLabel?: string;
  /** Linha "Até o salário"; quando existe, ocupa o lugar da "Sobra prevista" (que continua em "De onde vem"). */
  forecast?: ReactNode;
}

const DETAILS_KEY = 'financa_hero_details_open_v1';

/** Abre sozinho no primeiro uso, para a pessoa descobrir os números; depois lembra a escolha. */
function loadDetailsOpen() {
  try {
    const saved = localStorage.getItem(DETAILS_KEY);
    return saved === null ? true : saved === '1';
  } catch {
    return true;
  }
}

const colors = {
  healthy: { stroke: '#10b981', text: '#34d399' },
  caution: { stroke: '#f59e0b', text: '#fbbf24' },
  over: { stroke: '#ef4444', text: '#f87171' },
} as const;

const copy = {
  'pt-BR': {
    title: 'Pode gastar',
    availableLabel: 'disponível',
    predicted: 'Sobra prevista',
    goal: 'Meta financeira',
    noGoal: 'Meta não definida',
    paid: 'contas pagas',
    paidLabel: 'Contas pagas',
    invoicePaid: 'fatura paga',
    invoicePending: 'fatura pendente',
    allPaid: 'Fatura e contas em dia.',
    monthButtonGreen: 'Nos meses encerrados, o botão fica verde quando tudo estiver pago.',
    achievable: 'Pela sobra prevista, você pode guardar até',
    nearly: 'Você está perto da meta: pode guardar até',
    inProgress: 'Pela sobra prevista, você pode guardar até',
    projected: 'Meta atingível',
    goalOf: 'de',
    shortfall: 'A meta supera a sobra prevista em',
    noGoalMessage: 'Sem meta definida: “Pode gastar” é a sobra prevista. Defina uma meta para reservar esse valor antes de calcular o disponível.',
    privacy: 'Valor oculto',
    toPay: 'a pagar',
    paidShort: 'pagas',
    nothingPending: 'nada pendente',
    showDetails: 'De onde vem',
    hideDetails: 'Fechar',
    detailsLabel: 'Entrada, contas, total pago e sobra prevista',
  },
  en: {
    title: 'Available to spend',
    availableLabel: 'available',
    predicted: 'Predicted remainder',
    goal: 'Savings goal',
    noGoal: 'No goal set',
    paid: 'bills paid',
    paidLabel: 'Bills paid',
    invoicePaid: 'invoice paid',
    invoicePending: 'invoice pending',
    allPaid: 'All bills and card invoices are paid.',
    monthButtonGreen: 'Past months turn green once everything is paid.',
    achievable: 'Based on the predicted remainder, you can save up to',
    nearly: 'You are close to your goal: you can save up to',
    inProgress: 'Based on the predicted remainder, you can save up to',
    projected: 'Goal potential',
    goalOf: 'of',
    shortfall: 'The savings goal exceeds the predicted remainder by',
    noGoalMessage: 'No savings goal set: “Available to spend” equals your predicted remainder. Set a goal to reserve that amount before calculating what is available.',
    privacy: 'Amount hidden',
    toPay: 'to pay',
    paidShort: 'paid',
    nothingPending: 'nothing pending',
    showDetails: 'Breakdown',
    hideDetails: 'Close',
    detailsLabel: 'Income, bills, total paid and predicted remainder',
  },
} as const;

export function MonthlyLimitHero({
  predictedRemainderCents,
  savingsGoalCents,
  paidBillCount,
  totalBillCount,
  hasCardItems,
  allObligationsPaid,
  celebrationKey,
  hideValues = false,
  pendingCents = 0,
  details,
  goalLabel,
  forecast,
}: Props) {
  const { formatMoney, locale } = usePreferences();
  const text = copy[locale];
  const id = useId();
  const summary = getMonthlyBudgetSummary(predictedRemainderCents, savingsGoalCents);
  const progress = getSavingsGoalProgress(predictedRemainderCents, savingsGoalCents);
  const [detailsOpen, setDetailsOpen] = useState(loadDetailsOpen);
  const toggleDetails = () => setDetailsOpen((open) => { safeSetItem(DETAILS_KEY, open ? '0' : '1'); return !open; });
  const previousCelebrationKey = useRef(celebrationKey);
  const [celebrating, setCelebrating] = useState(false);
  useEffect(() => {
    if (celebrationKey === previousCelebrationKey.current) return;
    previousCelebrationKey.current = celebrationKey;
    setCelebrating(true);
    const timer = window.setTimeout(() => setCelebrating(false), 1200);
    return () => window.clearTimeout(timer);
  }, [celebrationKey]);
  const status = summary.status;
  const state = colors[status];
  const circumference = 2 * Math.PI * 48;
  const percentage = Math.round(summary.remainingRatio * 100);
  const paymentPercentage = totalBillCount > 0
    ? Math.round(Math.max(0, Math.min(paidBillCount / totalBillCount, 1)) * 100)
    : 100;
  const maskedMoney = hideValues ? '••••' : undefined;
  const paymentStatus = [
    `${paidBillCount}/${totalBillCount} ${text.paid}`,
    ...(hasCardItems ? [allObligationsPaid ? text.invoicePaid : text.invoicePending] : []),
  ].join(' · ');
  const projectedAmountCents = Math.min(progress.projectedSavingsCents, progress.goalCents);
  const projectedGoalMessage = `${progress.status === 'achieved' ? text.achievable : progress.status === 'nearly' ? text.nearly : text.inProgress} ${hideValues ? maskedMoney : formatMoney(centsToAmount(projectedAmountCents))} ${text.goalOf} ${hideValues ? maskedMoney : formatMoney(centsToAmount(progress.goalCents))} (${progress.progressPercent}% ${text.projected.toLowerCase()}).`;
  const message = savingsGoalCents <= 0
    ? text.noGoalMessage
    : allObligationsPaid
      ? `${text.allPaid} ${projectedGoalMessage}`
      : '';

  return (
    <section className={`monthly-limit-hero is-${status}${celebrating ? ' is-celebrating' : ''}`} aria-labelledby={`${id}-title`}>
      <div className="monthly-limit-heading">
        <span id={`${id}-title`} className="monthly-limit-title">{text.title}</span>
        <span className="monthly-limit-badge" style={{ color: state.text }}>
          {percentage}% {text.availableLabel}
        </span>
      </div>
      <div className="monthly-limit-main">
        <div className="monthly-limit-gauge" style={{ color: state.stroke }}>
          <svg aria-hidden="true" viewBox="0 0 112 112">
            <circle cx="56" cy="56" r="48" fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="7" />
            <circle
              cx="56"
              cy="56"
              r="48"
              fill="none"
              stroke="currentColor"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - summary.remainingRatio)}
              transform="rotate(-90 56 56)"
              className="monthly-limit-arc"
            />
          </svg>
          <span className="monthly-limit-gauge-label" aria-hidden="true">{percentage}%</span>
        </div>
        <div className="monthly-limit-values">
          <div className="monthly-limit-amount privacy-mask" aria-label={hideValues ? text.privacy : undefined} style={{ color: hideValues ? 'var(--privacy-mask)' : state.text }}>
            {hideValues ? maskedMoney : <RollingNumber rollOnMount value={formatMoney(centsToAmount(summary.availableCents))} />}
          </div>
          {forecast ? <div className="monthly-limit-context">{forecast}</div> : (
            <div className="monthly-limit-context">
              {text.predicted}: {hideValues ? maskedMoney : formatMoney(centsToAmount(summary.predictedRemainderCents))}
            </div>
          )}
          <div className="monthly-limit-context">
            {summary.savingsGoalCents > 0
              ? `${goalLabel ?? text.goal}: ${hideValues ? maskedMoney : formatMoney(centsToAmount(summary.savingsGoalCents))}`
              : text.noGoal}
          </div>
        </div>
      </div>
      {details ? (
        <>
          <button type="button" className="monthly-limit-details-toggle" aria-expanded={detailsOpen} aria-controls={`${id}-details`} onClick={toggleDetails}>
            <span className={`monthly-limit-details-dot${pendingCents > 0 ? ' is-pending' : ''}`} aria-hidden="true" />
            <span className="monthly-limit-details-summary">
              {`${paidBillCount}/${totalBillCount} ${text.paidShort}`}
              {' · '}
              {pendingCents > 0 ? `${hideValues ? maskedMoney : formatMoney(centsToAmount(pendingCents))} ${text.toPay}` : text.nothingPending}
            </span>
            <span className="monthly-limit-details-label">{detailsOpen ? text.hideDetails : text.showDetails}</span>
            <svg className="monthly-limit-details-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
          <div id={`${id}-details`} className={`monthly-limit-details${detailsOpen ? ' is-open' : ''}`} role="region" aria-label={text.detailsLabel} aria-hidden={!detailsOpen} inert={!detailsOpen}>
            <div className="monthly-limit-details-inner">
              {details}
            {message && <p className="monthly-limit-message" role="status">{message}</p>}
            <div className="monthly-limit-payment">
              <div className="monthly-limit-payment-heading">
                <span>{paymentStatus}</span>
                <span className={paymentPercentage === 100 ? 'is-complete' : undefined}>{paymentPercentage}%</span>
              </div>
              <div
                className="monthly-limit-payment-track"
                role="progressbar"
                aria-label={text.paidLabel}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={paymentPercentage}
              >
                <div
                  className={`monthly-limit-payment-fill${paymentPercentage === 100 ? ' is-complete' : ''}`}
                  style={{ width: `${paymentPercentage}%` }}
                />
              </div>
              <p className="monthly-limit-color-hint">{text.monthButtonGreen}</p>
            </div>
            </div>
          </div>
        </>
      ) : (
        <>
          {message && <p className="monthly-limit-message" role="status">{message}</p>}
          <div className="monthly-limit-payment">
            <div className="monthly-limit-payment-heading">
              <span>{paymentStatus}</span>
              <span className={paymentPercentage === 100 ? 'is-complete' : undefined}>{paymentPercentage}%</span>
            </div>
            <div
              className="monthly-limit-payment-track"
              role="progressbar"
              aria-label={text.paidLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={paymentPercentage}
            >
              <div
                className={`monthly-limit-payment-fill${paymentPercentage === 100 ? ' is-complete' : ''}`}
                style={{ width: `${paymentPercentage}%` }}
              />
            </div>
            <p className="monthly-limit-color-hint">{text.monthButtonGreen}</p>
          </div>
        </>
      )}
    </section>
  );
}
