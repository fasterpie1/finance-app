import { useEffect, useMemo, useRef } from 'react';
import type { BudgetMonth } from '../types';
import { centsToAmount } from '../services/cardTransactions';
import { getSubscriptionDetails } from '../services/monthOverview';
import { usePreferences } from '../i18n';

interface Props {
  month: BudgetMonth;
  months: BudgetMonth[];
  hideValues: boolean;
  onBack: () => void;
  /** Leva para o Cartão, onde as assinaturas cobradas no cartão aparecem na fatura. */
  onOpenCard: () => void;
}

/** Tela aberta pelo card "Assinaturas" do Início: o que é assinatura no mês, de onde sai e o que mudou. */
export function SubscriptionsView({ month, months, hideValues, onBack, onOpenCard }: Props) {
  const { formatMoney, locale } = usePreferences();
  const en = locale === 'en';
  const headingRef = useRef<HTMLHeadingElement>(null);
  const details = useMemo(() => getSubscriptionDetails(month, months), [month, months]);
  const money = (cents: number) => (hideValues ? '••••' : formatMoney(centsToAmount(cents)));

  useEffect(() => {
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const diff = details.previousTotalCents !== undefined ? details.totalCents - details.previousTotalCents : undefined;
  const cardCents = details.items.filter((item) => item.source === 'card').reduce((sum, item) => sum + item.cents, 0);

  return (
    <section className="spending-view subs-view" aria-labelledby="subs-view-title">
      <div className="spending-view-top">
        <button type="button" className="spending-view-icon" onClick={onBack} aria-label={en ? 'Back' : 'Voltar'} title={en ? 'Back' : 'Voltar'}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <h2 id="subs-view-title" ref={headingRef} tabIndex={-1}>{en ? 'Subscriptions' : 'Assinaturas'}</h2>
        <span aria-hidden="true" style={{ width: 40 }} />
      </div>

      <div className="subs-total">
        <span className="spending-view-label">{en ? `Subscriptions in ${month.name}` : `Assinaturas de ${month.name.toLowerCase()}`}</span>
        <strong className="privacy-mask">{money(details.totalCents)}</strong>
        <span className="subs-total-meta">
          {details.items.length} {details.items.length === 1 ? (en ? 'subscription' : 'assinatura') : (en ? 'subscriptions' : 'assinaturas')}
          {cardCents > 0 && ` · ${money(cardCents)} ${en ? 'on the card' : 'no cartão'}`}
        </span>
        {diff !== undefined && details.previousName && (
          <span className={`subs-total-change${diff > 0 ? ' is-bad' : diff < 0 ? ' is-good' : ''}`}>
            {diff === 0
              ? (en ? `Same as ${details.previousName}` : `Igual a ${details.previousName.toLowerCase()}`)
              : `${diff > 0 ? '↑' : '↓'} ${money(Math.abs(diff))} ${en ? `vs ${details.previousName}` : `vs ${details.previousName.toLowerCase()}`}`}
          </span>
        )}
      </div>

      {details.items.length === 0 ? (
        <p className="spending-view-note">
          {en
            ? 'No subscriptions this month. Mark a purchase or a monthly bill with the "Subscription" category and it shows up here.'
            : 'Nenhuma assinatura neste mês. Coloque uma compra ou conta mensal na categoria "Assinatura" e ela aparece aqui.'}
        </p>
      ) : (
        <ul className="subs-list">
          {details.items.map((item) => {
            const change = item.previousCents === undefined ? undefined : item.cents - item.previousCents;
            return (
              <li key={item.name}>
                <span className="subs-mark" aria-hidden="true">{item.name.trim().slice(0, 1).toUpperCase()}</span>
                <span className="subs-main">
                  <strong>{item.name}</strong>
                  <small>
                    {item.source === 'card' ? (en ? 'Card' : 'Cartão') : (en ? 'Account' : 'Conta')}
                    {item.isFixedBill ? ` · ${en ? 'monthly bill' : 'conta fixa'}` : ''}
                    {change === undefined
                      ? ` · ${en ? 'new this month' : 'nova neste mês'}`
                      : change === 0 ? '' : ` · ${change > 0 ? (en ? 'went up' : 'subiu') : (en ? 'went down' : 'caiu')} ${money(Math.abs(change))}`}
                  </small>
                </span>
                <span className="subs-value privacy-mask">{money(item.cents)}</span>
              </li>
            );
          })}
        </ul>
      )}

      {details.missing.length > 0 && (
        <div className="subs-missing">
          <h3 className="spending-view-section-title">{en ? `Was in ${details.previousName}, not here yet` : `Estava em ${details.previousName?.toLowerCase()} e ainda não apareceu`}</h3>
          <ul className="subs-list is-muted">
            {details.missing.map((item) => (
              <li key={item.name}>
                <span className="subs-mark" aria-hidden="true">{item.name.trim().slice(0, 1).toUpperCase()}</span>
                <span className="subs-main"><strong>{item.name}</strong><small>{en ? 'Cancelled, or not charged yet' : 'Cancelada ou ainda não cobrada'}</small></span>
                <span className="subs-value privacy-mask">{money(item.cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {cardCents > 0 && (
        <button type="button" className="subs-open-card" onClick={onOpenCard}>
          {en ? 'See them on the card invoice' : 'Ver na fatura do cartão'} →
        </button>
      )}
    </section>
  );
}
