import { useModalA11y } from '../hooks/useModalA11y';
import { usePreferences } from '../i18n';
import { centsToAmount } from '../services/cardTransactions';
import type { SalaryForecast } from '../services/salaryForecast';
import { getMonthIndex } from '../types';
import { ForecastLine } from './VaultCharts';

interface Props {
  forecast: SalaryForecast;
  hideValues?: boolean;
  onClose: () => void;
  onEditIncome: () => void;
}

/** Linha "Até o salário" do Pode gastar: só o resumo, para caber na primeira tela. */
export function SalaryForecastChip({ forecast, hideValues, onOpen }: { forecast: SalaryForecast; hideValues?: boolean; onOpen: () => void }) {
  const { formatMoney, locale } = usePreferences();
  const negative = forecast.lowestCents < 0;
  const monthNum = getMonthIndex(forecast.payMonthName) + 1;
  const when = forecast.lowestDay > 0 ? ` ${locale === 'en' ? 'on' : 'em'} ${forecast.lowestDay}/${monthNum}` : '';
  return (
    <button type="button" className={`salary-chip${negative ? ' is-negative' : ''}`} onClick={onOpen} aria-haspopup="dialog">
      {locale === 'en' ? 'Until payday' : 'Até o salário'}: {hideValues ? '••••' : formatMoney(centsToAmount(forecast.lowestCents))}{when} <span aria-hidden="true">›</span>
    </button>
  );
}

export function SalaryForecastSheet({ forecast, hideValues, onClose, onEditIncome }: Props) {
  const { formatMoney, locale } = usePreferences();
  const ref = useModalA11y<HTMLElement>(true, onClose);
  const en = locale === 'en';
  const money = (cents: number) => (hideValues ? '••••' : formatMoney(centsToAmount(cents)));
  const monthNum = getMonthIndex(forecast.payMonthName) + 1;
  const negative = forecast.lowestCents < 0;
  const points: number[] = [forecast.startCents - forecast.reservedCents];
  const labels: string[] = [en ? 'today' : 'hoje'];
  forecast.items.forEach((item) => {
    points.push(points[points.length - 1] + item.cents);
    labels.push(`${item.day}/${monthNum}`);
  });
  points.push(points[points.length - 1] + forecast.salaryCents);
  labels.push(`${forecast.payDay}/${monthNum}`);

  return (
    <div className="vault-backdrop" role="presentation" onClick={onClose}>
      <article ref={ref} className="vault-sheet" role="dialog" aria-modal="true" aria-labelledby="salary-forecast-title" onClick={(event) => event.stopPropagation()}>
        <div className="vault-grip" aria-hidden="true" />
        <span className="vault-kicker">{en ? 'Forecast' : 'Previsão'}</span>
        <h2 id="salary-forecast-title" className="vault-title">{en ? `Until payday, ${forecast.payDay}/${monthNum}` : `Até o salário, dia ${forecast.payDay}`}</h2>
        <p className="vault-small">
          {en
            ? 'Starts from the predicted remainder of the month and takes out what is due before payday, on its due day.'
            : 'Começa pela sobra prevista do mês e tira o que vence antes do salário, no dia em que vence.'}
        </p>

        <section className="vault-card">
          <div className="vault-row">
            <span className="vault-kicker">{en ? 'Lowest before payday' : 'Menor sobra até o salário'}</span>
            <span className={`vault-pill ${negative ? 'is-red' : 'is-green'}`}>{negative ? (en ? 'goes negative' : 'fica negativo') : (en ? 'stays positive' : 'fica positivo')}</span>
          </div>
          <div className={`vault-big ${negative ? 'is-red' : 'is-green'}`}>{money(forecast.lowestCents)}</div>
          <div className="vault-small">
            {forecast.lowestDay > 0
              ? `${en ? 'on' : 'em'} ${forecast.lowestDay}/${monthNum}`
              : en ? 'nothing else is due before payday' : 'nada mais vence antes do salário'}
          </div>
          {!hideValues && <ForecastLine points={points} labels={labels} ariaLabel={en ? 'Balance until payday' : 'Sobra até o salário'} />}
          <ul className="vault-list">
            <li><span>{en ? 'Predicted remainder' : 'Sobra prevista do mês'}</span><span className={forecast.startCents < 0 ? 'is-red' : 'is-green'}>{money(forecast.startCents)}</span></li>
            {forecast.reservedCents > 0 && <li><span>{en ? 'Saved / goal' : 'Guardado / meta do mês'}</span><span className="is-red">−{money(forecast.reservedCents)}</span></li>}
            {forecast.items.map((item, index) => (
              <li key={`${item.label}-${index}`}>
                <span>{item.day}/{monthNum} · {item.label}{item.estimated ? ' *' : ''}</span>
                <span className={item.cents < 0 ? 'is-red' : 'is-green'}>{item.cents < 0 ? '−' : '+'}{money(Math.abs(item.cents))}</span>
              </li>
            ))}
            <li><span>{forecast.payDay}/{monthNum} · {en ? 'Payday' : 'Salário'}</span><span className="is-green">+{money(forecast.salaryCents)}</span></li>
          </ul>
          <p className="vault-note">
            {forecast.payDayIsDefault
              ? (en ? 'Payday not set: using the 5th business day. ' : 'Dia do salário não informado: usando o 5º dia útil. ')
              : ''}
            {!forecast.nextMonthExists
              ? (en ? '* Projected from this month: fixed bills and installments that continue.' : '* Projeção a partir deste mês: contas fixas e parcelas que continuam.')
              : ''}
            {forecast.cardNotCounted ? (en ? ' New card purchases of next month are not counted yet (set the card due day to include installments).' : ' Compras novas no cartão do mês que vem ainda não entram (com o vencimento do cartão cadastrado, as parcelas entram).') : ''}
          </p>
        </section>

        <div className="vault-actions">
          <button type="button" className="vault-btn" onClick={onEditIncome}>{en ? 'Payday' : 'Dia do salário'}</button>
          <button type="button" className="vault-btn is-primary" onClick={onClose}>{en ? 'Close' : 'Fechar'}</button>
        </div>
      </article>
    </div>
  );
}
