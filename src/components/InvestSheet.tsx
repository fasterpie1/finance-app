import { useMemo, useState } from 'react';
import { useModalA11y } from '../hooks/useModalA11y';
import { usePreferences } from '../i18n';
import { centsToAmount } from '../services/cardTransactions';
import {
  boxBalanceCents, boxInvestedCents, CDB_KIND_DEFAULT_PCT, estimateInvestment, projectionSeries, vaultId,
  type CdbInvestment, type CdbKind, type FinanceVault,
} from '../services/vault';
import { MONTH_SHORT } from '../types';
import { StackedGrowthChart } from './VaultCharts';

interface Props {
  vault: FinanceVault;
  presetBoxId?: string;
  hideValues?: boolean;
  onSave: (investment: CdbInvestment) => void;
  onClose: () => void;
}

function parseCents(raw: string): number {
  const clean = raw.replace(/[^0-9.,]/g, '');
  if (!clean) return 0;
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Novo investimento": registra o que foi aplicado no banco; o app não movimenta dinheiro. */
export function InvestSheet({ vault, presetBoxId, hideValues, onSave, onClose }: Props) {
  const { formatMoney, locale } = usePreferences();
  const en = locale === 'en';
  const ref = useModalA11y<HTMLElement>(true, onClose);
  const money = (cents: number) => (hideValues ? '••••' : formatMoney(centsToAmount(cents)));
  const boxes = vault.boxes.filter((b) => !b.archived);
  const freeIn = (id: string) => Math.max(0, boxBalanceCents(vault, id) - boxInvestedCents(vault, id));
  const [boxId, setBoxId] = useState(presetBoxId ?? '');
  const [amount, setAmount] = useState(() => {
    const free = presetBoxId ? freeIn(presetBoxId) : 0;
    return free > 0 ? centsToAmount(free).toFixed(2).replace('.', ',') : '';
  });
  const [date, setDate] = useState(todayIso);
  const [kind, setKind] = useState<CdbKind>('liquidez');
  const [pct, setPct] = useState(String(CDB_KIND_DEFAULT_PCT.liquidez));
  const [maturity, setMaturity] = useState('');
  const [error, setError] = useState('');

  const amountCents = parseCents(amount);
  const pctValue = Number(pct.replace(',', '.'));
  const draft: CdbInvestment | null = amountCents > 0 && pctValue > 0
    ? { id: 'draft', boxId: boxId || undefined, label: '', amountCents, date: todayIso(), cdiPct: pctValue, kind }
    : null;
  const estimate = draft ? estimateInvestment(draft, vault.cdiAnnualPct) : null;
  const series = useMemo(() => (draft ? projectionSeries([draft], vault.cdiAnnualPct)[0].values : []), [draft?.amountCents, draft?.cdiPct, vault.cdiAnnualPct]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = new Date();
  const labels = Array.from({ length: 13 }, (_, k) => {
    const d = new Date(now.getFullYear(), now.getMonth() + k, 1);
    return k === 12 ? `${MONTH_SHORT[d.getMonth()].toLowerCase()}/${String(d.getFullYear()).slice(-2)}` : MONTH_SHORT[d.getMonth()].toLowerCase();
  });

  const pickKind = (next: CdbKind) => {
    setKind(next);
    setPct(String(CDB_KIND_DEFAULT_PCT[next]));
  };

  const save = () => {
    if (amountCents <= 0) { setError(en ? 'Enter the amount you applied.' : 'Informe o valor aplicado.'); return; }
    if (!(pctValue > 0 && pctValue <= 300)) { setError(en ? 'Enter the % of CDI (e.g. 101).' : 'Informe o % do CDI (ex.: 101).'); return; }
    if (!date) { setError(en ? 'Enter the date.' : 'Informe a data da aplicação.'); return; }
    if (boxId && amountCents > freeIn(boxId)) {
      setError(en ? `This goal has ${money(freeIn(boxId))} not invested yet.` : `Essa meta tem ${money(freeIn(boxId))} ainda não investidos. Guarde mais nela ou escolha "Sem meta".`);
      return;
    }
    const box = boxes.find((b) => b.id === boxId);
    onSave({
      id: vaultId(),
      boxId: boxId || undefined,
      label: box?.name ?? (kind === 'limite' ? 'CDB Limite Garantido' : 'CDB'),
      amountCents,
      date,
      cdiPct: Math.round(pctValue * 100) / 100,
      kind,
      maturity: maturity || undefined,
    });
  };

  return (
    <div className="vault-backdrop" role="presentation" onClick={onClose}>
      <article ref={ref} className="vault-sheet" role="dialog" aria-modal="true" aria-labelledby="invest-title" onClick={(event) => event.stopPropagation()}>
        <div className="vault-grip" aria-hidden="true" />
        <header className="vault-header">
          <div>
            <span className="vault-kicker">{en ? 'Invest' : 'Investir'}</span>
            <h2 id="invest-title" className="vault-title">{en ? 'New investment' : 'Novo investimento'}</h2>
          </div>
          <button type="button" className="vault-close" onClick={onClose} aria-label={en ? 'Close' : 'Fechar'}>×</button>
        </header>
        <p className="vault-small">{en ? 'A record of what you applied at the bank, to follow it here. The app does not move money.' : 'Registro do que você aplicou no banco, para acompanhar o rendimento aqui. O app não movimenta dinheiro.'}</p>

        <label className="vault-field">
          <span>{en ? 'From which goal' : 'De qual meta'}</span>
          <select className="vault-input" value={boxId} onChange={(e) => {
            const next = e.target.value;
            setBoxId(next);
            setError('');
            // Escolher a meta já sugere o que nela ainda não foi investido.
            if (next && !amount) { const free = freeIn(next); if (free > 0) setAmount(centsToAmount(free).toFixed(2).replace('.', ',')); }
          }}>
            <option value="">{en ? 'No goal' : 'Sem meta'}</option>
            {boxes.map((b) => <option key={b.id} value={b.id}>{b.name} · {money(freeIn(b.id))} {en ? 'free' : 'livres'}</option>)}
          </select>
        </label>
        <div className="vault-grid2">
          <label className="vault-field"><span>{en ? 'Amount' : 'Valor'}</span><input className="vault-input" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.,]/g, '')); setError(''); }} /></label>
          <label className="vault-field"><span>{en ? 'Applied on' : 'Data da aplicação'}</span><input className="vault-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        </div>
        <div className="vault-field">
          <span>{en ? 'CDB type' : 'Tipo de CDB'}</span>
          <div className="vault-chips">
            <button type="button" className={kind === 'liquidez' ? 'is-on' : ''} onClick={() => pickKind('liquidez')}>{en ? 'Daily liquidity' : 'Liquidez diária'} · ~101%</button>
            <button type="button" className={kind === 'limite' ? 'is-on' : ''} onClick={() => pickKind('limite')}>Limite Garantido · ~99%</button>
            <button type="button" className={kind === 'outro' ? 'is-on' : ''} onClick={() => pickKind('outro')}>{en ? 'Other' : 'Outro'}</button>
          </div>
        </div>
        <div className="vault-grid2">
          <label className="vault-field"><span>% {en ? 'of CDI' : 'do CDI'}</span><input className="vault-input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value.replace(/[^0-9.,]/g, ''))} /></label>
          <label className="vault-field"><span>{en ? 'Maturity (optional)' : 'Vencimento (opcional)'}</span><input className="vault-input" type="date" value={maturity} onChange={(e) => setMaturity(e.target.value)} /></label>
        </div>

        {estimate && (
          <section className="vault-card is-green">
            <span className="vault-kicker is-green">{en ? 'Roughly how much it yields' : 'Mais ou menos quanto rende'}</span>
            <div className="vault-grid2">
              <div className="vault-stat"><span>{en ? 'In 1 month' : 'Em 1 mês'}</span><b className="is-green">+{money(estimate.nextMonthNetCents)}</b><small>{money(estimate.nextMonthGrossCents)} {en ? 'before tax' : 'antes do IR'}</small></div>
              <div className="vault-stat"><span>{en ? 'In 12 months' : 'Em 12 meses'}</span><b className="is-green">+{money(estimate.next12NetCents)}</b><small>{money(estimate.next12GrossCents)} {en ? 'before tax' : 'antes do IR'}</small></div>
            </div>
            {!hideValues && series.length > 0 && <StackedGrowthChart layers={[{ id: 'draft', color: '#10b981', values: series }]} labels={labels} height={96} ariaLabel={en ? 'Expected value in 12 months' : 'Valor previsto em 12 meses'} />}
            <p className="vault-note">{en ? 'Estimate with CDI' : 'Estimativa com CDI de'} {String(vault.cdiAnnualPct).replace('.', ',')}% {en ? 'a year' : 'ao ano'} × {pct || '0'}% {en ? 'and regressive income tax. Redeeming before 30 days pays IOF.' : 'e IR regressivo. Resgate antes de 30 dias paga IOF. O valor exato fica no app do banco.'}</p>
          </section>
        )}
        {error && <p className="vault-error" role="alert">{error}</p>}
        <button type="button" className="vault-btn is-primary is-full" onClick={save}>{en ? 'Register investment' : 'Registrar investimento'}</button>
      </article>
    </div>
  );
}
