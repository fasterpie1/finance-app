import { useMemo, useState } from 'react';
import type { BudgetMonth } from '../types';
import { centsToAmount } from '../services/cardTransactions';
import { getInstallmentPlans, getInstallmentProjection, getMonthOffsetLabel } from '../services/monthOverview';
import { usePreferences } from '../i18n';

interface Props {
  month: BudgetMonth;
  hideValues: boolean;
}

const MONTHS_AHEAD = 6;

const copy = {
  'pt-BR': {
    title: 'Parcelas',
    committed: (label: string) => `Comprometido em ${label}`,
    after: (value: string) => `Depois deste mês ainda faltam ${value}`,
    last: 'Este é o último mês com parcelas',
    list: (count: number, label: string) => count === 1 ? `1 parcela em ${label}` : `${count} parcelas em ${label}`,
    hint: 'toque num mês',
    installment: (n: number, total: number) => `Parcela ${n} de ${total}`,
    paid: 'Pago',
    left: 'Falta',
    lastIn: (label: string) => `Última parcela em ${label}`,
    lastNow: 'Última parcela neste mês',
    empty: 'Nenhuma compra parcelada neste mês. Compras parceladas no cartão ou contas do tipo Parcela aparecem aqui.',
    chart: 'Quanto as parcelas comprometem cada mês',
  },
  en: {
    title: 'Installments',
    committed: (label: string) => `Committed in ${label}`,
    after: (value: string) => `After this month, ${value} still remain`,
    last: 'This is the last month with installments',
    list: (count: number, label: string) => count === 1 ? `1 installment in ${label}` : `${count} installments in ${label}`,
    hint: 'tap a month',
    installment: (n: number, total: number) => `Installment ${n} of ${total}`,
    paid: 'Paid',
    left: 'Left',
    lastIn: (label: string) => `Last installment in ${label}`,
    lastNow: 'Last installment this month',
    empty: 'No installment purchases this month. Card installments or bills of type Installment show up here.',
    chart: 'How much installments take from each month',
  },
} as const;

/** Parcelas já assumidas: quanto pesam em cada mês à frente e quanto falta em cada compra. */
export function InstallmentsOverview({ month, hideValues }: Props) {
  const { locale, formatMoney, categoryColor } = usePreferences();
  const text = copy[locale];
  const [selected, setSelected] = useState(0);
  const plans = useMemo(() => getInstallmentPlans(month), [month]);
  const projection = useMemo(() => getInstallmentProjection(plans, MONTHS_AHEAD), [plans]);
  const labels = useMemo(() => Array.from({ length: MONTHS_AHEAD }, (_, offset) => getMonthOffsetLabel(month, offset, locale)), [month, locale]);
  const money = (cents: number) => hideValues ? '••••' : formatMoney(centsToAmount(cents));
  const max = Math.max(1, ...projection);
  const remaining = projection.slice(selected + 1).reduce((sum, cents) => sum + cents, 0);
  const active = plans.filter((plan) => plan.current + selected <= plan.total);

  return (
    <section id="installments-overview" className="installments-overview" aria-labelledby="installments-title">
      <h2 id="installments-title" className="installments-title">{text.title}</h2>
      {plans.length === 0 ? (
        <p className="installments-empty">{text.empty}</p>
      ) : (
        <>
          <div className="installments-total">
            <span>{text.committed(labels[selected])}</span>
            <strong className="privacy-mask" style={hideValues ? { color: 'var(--privacy-mask)' } : undefined}>{money(projection[selected])}</strong>
            <small>{remaining > 0 ? text.after(money(remaining)) : text.last}</small>
          </div>
          <div className="installments-chart" role="group" aria-label={text.chart}>
            {projection.map((cents, offset) => (
              <button
                key={offset}
                type="button"
                className={`installments-bar${offset === selected ? ' is-selected' : ''}`}
                aria-pressed={offset === selected}
                aria-label={`${labels[offset]}: ${money(cents)}`}
                onClick={() => setSelected(offset)}
              >
                <span className="installments-bar-fill" style={{ height: `${Math.max(4, Math.round((cents / max) * 100))}%`, animationDelay: `${offset * 70}ms` }} />
                <span className="installments-bar-label">{labels[offset]}</span>
              </button>
            ))}
          </div>
          <div className="installments-list-heading">
            <span>{text.list(active.length, labels[selected])}</span>
            <small>{text.hint}</small>
          </div>
          <ul key={selected} className="installments-list">
            {active.map((plan, index) => {
              const current = plan.current + selected;
              const paidCents = plan.monthlyCents * (current - 1);
              const leftCents = plan.monthlyCents * (plan.total - current + 1);
              const lastOffset = selected + (plan.total - current);
              const color = plan.category ? categoryColor(plan.category) : '#60a5fa';
              return (
                <li key={plan.id} className="installments-item" style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}>
                  <div className="installments-item-head">
                    <span className="installments-item-mark" style={{ background: color }} aria-hidden="true">{plan.name.trim().slice(0, 1).toLocaleUpperCase(locale)}</span>
                    <span className="installments-item-name">
                      <strong>{plan.name}</strong>
                      <small>{text.installment(current, plan.total)}</small>
                    </span>
                    <span className="installments-item-amount">{money(plan.monthlyCents)}</span>
                  </div>
                  <div className="installments-item-track" aria-hidden="true">
                    <span style={{ width: `${Math.round(((current - 1) / plan.total) * 100)}%`, background: color }} />
                  </div>
                  <div className="installments-item-foot">
                    <span>{text.paid} {money(paidCents)}</span>
                    <span>{text.left} {money(leftCents)}</span>
                  </div>
                  <small className="installments-item-last">{current === plan.total ? text.lastNow : text.lastIn(getMonthOffsetLabel(month, lastOffset, locale))}</small>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
