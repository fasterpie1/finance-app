import { useMemo, useState } from 'react';
import { useModalA11y } from '../hooks/useModalA11y';
import { usePreferences } from '../i18n';
import { centsToAmount } from '../services/cardTransactions';
import {
  boxBalanceCents, boxInvestedCents, estimateInvestment, monthDepositsCents, projectionSeries, vaultId,
  type CdbInvestment, type FinanceVault, type SavingsBox,
} from '../services/vault';
import { MONTH_SHORT, type BudgetMonth } from '../types';
import { StackedGrowthChart } from './VaultCharts';

export type VaultTab = 'metas' | 'investimentos';

interface Props {
  tab: VaultTab;
  onTabChange: (tab: VaultTab) => void;
  vault: FinanceVault;
  month: BudgetMonth;
  /** Sobra prevista do mês selecionado, em centavos. */
  remainingCents: number;
  hideValues?: boolean;
  onChange: (change: (vault: FinanceVault) => FinanceVault) => void;
  onInvest: (boxId?: string) => void;
  onClose: () => void;
}

const LAYER_COLORS = ['#059669', '#3b82f6', '#6ee7b7', '#a78bfa', '#f59e0b', '#22d3ee', '#f472b6'];
const kindLabel: Record<CdbInvestment['kind'], string> = { liquidez: 'CDB Liquidez diária', limite: 'CDB Limite Garantido', outro: 'CDB' };

function parseCents(raw: string): number {
  const clean = raw.replace(/[^0-9.,]/g, '');
  if (!clean) return 0;
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function monthsUntil(deadline: string, today = new Date()): number {
  const [y, m] = deadline.split('-').map(Number);
  return Math.max(1, (y - today.getFullYear()) * 12 + (m - 1 - today.getMonth()) + 1);
}

export function VaultSheet({ tab, onTabChange, vault, month, remainingCents, hideValues, onChange, onInvest, onClose }: Props) {
  const { formatMoney, locale } = usePreferences();
  const en = locale === 'en';
  const ref = useModalA11y<HTMLElement>(true, onClose);
  const money = (cents: number) => (hideValues ? '••••' : formatMoney(centsToAmount(cents)));
  const boxes = vault.boxes.filter((b) => !b.archived);
  const monthSaved = monthDepositsCents(vault, month.id);
  const canSave = Math.max(0, remainingCents - monthSaved);

  // ---- Guardar ----
  const [amountChoice, setAmountChoice] = useState<number | 'outro'>(() => (canSave >= 80000 ? 80000 : canSave >= 50000 ? 50000 : 'outro'));
  const [customAmount, setCustomAmount] = useState('');
  const [boxChoice, setBoxChoice] = useState(() => boxes[0]?.id ?? '');
  const [saveError, setSaveError] = useState('');
  const [savedFlash, setSavedFlash] = useState('');

  // ---- Nova meta ----
  const [creating, setCreating] = useState(boxes.length === 0);
  const [newName, setNewName] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [newDeadline, setNewDeadline] = useState('');

  // ---- Tirar ----
  const [withdrawing, setWithdrawing] = useState<{ boxId: string; value: string; error: string } | null>(null);
  const [editingCdi, setEditingCdi] = useState<string | null>(null);

  const guard = () => {
    const cents = amountChoice === 'outro' ? parseCents(customAmount) : amountChoice;
    if (!boxChoice) { setSaveError(en ? 'Create a goal first.' : 'Crie uma meta primeiro.'); return; }
    if (cents <= 0) { setSaveError(en ? 'Enter an amount.' : 'Informe um valor.'); return; }
    if (cents > canSave) { setSaveError(en ? `More than this month's remainder (${money(canSave)}).` : `Passa da sobra que ainda dá para guardar neste mês (${money(canSave)}).`); return; }
    const today = new Date().toISOString().slice(0, 10);
    onChange((v) => ({ ...v, deposits: [...v.deposits, { id: vaultId(), boxId: boxChoice, amountCents: cents, monthId: month.id, date: today }] }));
    setSaveError('');
    setCustomAmount('');
    setSavedFlash(`${money(cents)} ${en ? 'saved in' : 'guardados em'} ${boxes.find((b) => b.id === boxChoice)?.name ?? ''}`);
  };

  const createBox = () => {
    const name = newName.trim();
    if (!name) return;
    const box: SavingsBox = { id: vaultId(), name, targetCents: parseCents(newTarget) || undefined, deadline: newDeadline || undefined, createdAt: new Date().toISOString() };
    onChange((v) => ({ ...v, boxes: [...v.boxes, box] }));
    setBoxChoice(box.id);
    setNewName(''); setNewTarget(''); setNewDeadline(''); setCreating(false);
  };

  const withdraw = () => {
    if (!withdrawing) return;
    const cents = parseCents(withdrawing.value);
    const free = boxBalanceCents(vault, withdrawing.boxId) - boxInvestedCents(vault, withdrawing.boxId);
    if (cents <= 0 || cents > free) {
      setWithdrawing({ ...withdrawing, error: en ? `Up to ${money(Math.max(0, free))} (the rest is invested).` : `Até ${money(Math.max(0, free))} (o resto está investido).` });
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    onChange((v) => ({ ...v, deposits: [...v.deposits, { id: vaultId(), boxId: withdrawing.boxId, amountCents: -cents, monthId: month.id, date: today }] }));
    setWithdrawing(null);
  };

  const removeBox = (box: SavingsBox) => {
    // Arquiva em vez de apagar: os guardados de meses passados continuam valendo no Pode gastar daqueles meses.
    onChange((v) => ({ ...v, boxes: v.boxes.map((b) => (b.id === box.id ? { ...b, archived: true } : b)) }));
  };

  // ---- Investimentos ----
  const active = useMemo(() => vault.investments.filter((i) => !i.redeemed), [vault.investments]);
  const estimates = useMemo(() => new Map(active.map((inv) => [inv.id, estimateInvestment(inv, vault.cdiAnnualPct)])), [active, vault.cdiAnnualPct]);
  const investedTotal = active.reduce((sum, i) => sum + i.amountCents, 0);
  const monthlyNet = active.reduce((sum, i) => sum + (estimates.get(i.id)?.nextMonthNetCents ?? 0), 0);
  const yearNet = active.reduce((sum, i) => sum + (estimates.get(i.id)?.next12NetCents ?? 0), 0);
  const series = useMemo(() => projectionSeries(active, vault.cdiAnnualPct), [active, vault.cdiAnnualPct]);
  const today = new Date();
  const chartLabels = Array.from({ length: 13 }, (_, k) => {
    const d = new Date(today.getFullYear(), today.getMonth() + k, 1);
    return k === 12 ? `${MONTH_SHORT[d.getMonth()].toLowerCase()}/${String(d.getFullYear()).slice(-2)}` : MONTH_SHORT[d.getMonth()].toLowerCase();
  });
  const endTotal = series.reduce((sum, s) => sum + s.values[12], 0);
  const nowTotal = series.reduce((sum, s) => sum + s.values[0], 0);
  const maxMonthly = Math.max(1, ...active.map((i) => estimates.get(i.id)?.nextMonthNetCents ?? 0));
  const boxName = (id?: string) => boxes.find((b) => b.id === id)?.name ?? vault.boxes.find((b) => b.id === id)?.name;

  const saveCdi = () => {
    if (editingCdi === null) return;
    const value = Number(editingCdi.replace(',', '.'));
    if (Number.isFinite(value) && value > 0 && value < 100) onChange((v) => ({ ...v, cdiAnnualPct: Math.round(value * 100) / 100 }));
    setEditingCdi(null);
  };

  const totalSaved = boxes.reduce((sum, b) => sum + boxBalanceCents(vault, b.id), 0);
  const totalTarget = boxes.reduce((sum, b) => sum + (b.targetCents ?? 0), 0);
  const presets = [50000, 80000, 100000].filter((c) => c <= Math.max(canSave, 50000));

  return (
    <div className="vault-backdrop" role="presentation" onClick={onClose}>
      <article ref={ref} className="vault-sheet is-tall" role="dialog" aria-modal="true" aria-labelledby="vault-title" onClick={(event) => event.stopPropagation()}>
        <div className="vault-grip" aria-hidden="true" />
        <header className="vault-header">
          <h2 id="vault-title" className="vault-title">{en ? 'Goals and investments' : 'Metas e investimentos'}</h2>
          <button type="button" className="vault-close" onClick={onClose} aria-label={en ? 'Close' : 'Fechar'}>×</button>
        </header>
        <div className="vault-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'metas'} className={tab === 'metas' ? 'is-on' : ''} onClick={() => onTabChange('metas')}>{en ? 'Goals' : 'Metas'}</button>
          <button type="button" role="tab" aria-selected={tab === 'investimentos'} className={tab === 'investimentos' ? 'is-on' : ''} onClick={() => onTabChange('investimentos')}>{en ? 'Investments' : 'Investimentos'}</button>
        </div>

        {tab === 'metas' ? (
          <div className="vault-body">
            <span className="vault-kicker">{en ? 'Saved in goals' : 'Guardado nas metas'}</span>
            <div className="vault-big">{money(totalSaved)}</div>
            {totalTarget > 0 && <div className="vault-small">{Math.round((totalSaved / totalTarget) * 100)}% {en ? 'of' : 'de'} {money(totalTarget)}</div>}

            <section className="vault-card is-green">
              <span className={`vault-kicker ${remainingCents > 0 ? 'is-green' : 'is-red'}`}>{en ? `Remainder of ${month.name}` : `Sobra de ${month.name}`}: {money(remainingCents)}</span>
              <div className="vault-small">
                {monthSaved > 0 ? `${en ? 'Already saved this month' : 'Já guardado neste mês'}: ${money(monthSaved)} · ` : ''}
                {en ? 'It comes out of "Available to spend".' : 'Sai do "Pode gastar".'}
              </div>
              {canSave <= 0 ? (
                <p className="vault-small">{remainingCents <= 0
                  ? (en ? 'No remainder this month, so there is nothing to save from it.' : 'Este mês não tem sobra, então não há o que guardar dele.')
                  : (en ? 'This month\'s remainder is already saved.' : 'A sobra deste mês já foi toda guardada.')}</p>
              ) : boxes.length > 0 ? (
                <>
                  <div className="vault-chips" role="group" aria-label={en ? 'Amount' : 'Quanto guardar'}>
                    {presets.map((cents) => (
                      <button key={cents} type="button" className={amountChoice === cents ? 'is-on' : ''} onClick={() => { setAmountChoice(cents); setSaveError(''); }}>{hideValues ? '••••' : formatMoney(centsToAmount(cents)).replace(/,00$/, '')}</button>
                    ))}
                    <button type="button" className={amountChoice === 'outro' ? 'is-on' : ''} onClick={() => setAmountChoice('outro')}>{en ? 'other' : 'outro'}</button>
                  </div>
                  {amountChoice === 'outro' && (
                    <input className="vault-input" inputMode="decimal" placeholder="0,00" value={customAmount} onChange={(e) => { setCustomAmount(e.target.value.replace(/[^0-9.,]/g, '')); setSaveError(''); }} aria-label={en ? 'Amount' : 'Valor'} />
                  )}
                  <div className="vault-grid2">
                    <select className="vault-input" value={boxChoice} onChange={(e) => setBoxChoice(e.target.value)} aria-label={en ? 'Goal' : 'Meta'}>
                      {boxes.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                    <button type="button" className="vault-btn is-green" onClick={guard}>{en ? 'Save' : 'Guardar'}</button>
                  </div>
                  {saveError && <p className="vault-error" role="alert">{saveError}</p>}
                  {savedFlash && !saveError && <p className="vault-ok" role="status">✓ {savedFlash}</p>}
                </>
              ) : (
                <p className="vault-small">{en ? 'Create your first goal below.' : 'Crie sua primeira meta logo abaixo.'}</p>
              )}
            </section>

            {boxes.map((box) => {
              const balance = boxBalanceCents(vault, box.id);
              const invested = boxInvestedCents(vault, box.id);
              const pct = box.targetCents ? Math.min(100, Math.round((balance / box.targetCents) * 100)) : 0;
              const missing = box.targetCents ? Math.max(0, box.targetCents - balance) : 0;
              const inv = active.find((i) => i.boxId === box.id);
              return (
                <section key={box.id} className="vault-card">
                  <div className="vault-row">
                    <div>
                      <strong className="vault-name">{box.name}</strong>
                      <div className="vault-mid">{money(balance)}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      {inv && <span className="vault-tag">CDB {inv.cdiPct}% CDI</span>}
                      {box.targetCents ? <div className="vault-small">{en ? 'of' : 'de'} {money(box.targetCents)}</div> : null}
                    </div>
                  </div>
                  {box.targetCents ? <div className="vault-progress"><i style={{ width: `${pct}%` }} /></div> : null}
                  <div className="vault-small">
                    {invested > 0 ? `${money(invested)} ${en ? 'invested' : 'investido'}` : en ? 'Not invested yet' : 'Ainda não investido'}
                    {missing > 0 && box.deadline ? ` · ${en ? 'missing' : 'faltam'} ${money(missing)} ${en ? 'by' : 'até'} ${box.deadline.slice(5)}/${box.deadline.slice(2, 4)} (${money(Math.ceil(missing / monthsUntil(box.deadline)))}/${en ? 'mo' : 'mês'})` : ''}
                    {missing > 0 && !box.deadline ? ` · ${en ? 'missing' : 'faltam'} ${money(missing)}` : ''}
                    {box.targetCents && missing === 0 ? ` · ${en ? 'goal reached' : 'meta atingida'} ✓` : ''}
                  </div>
                  {withdrawing?.boxId === box.id ? (
                    <div className="vault-grid2" style={{ marginTop: 8 }}>
                      <input className="vault-input" autoFocus inputMode="decimal" placeholder="0,00" value={withdrawing.value} onChange={(e) => setWithdrawing({ ...withdrawing, value: e.target.value.replace(/[^0-9.,]/g, ''), error: '' })} aria-label={en ? 'Amount to take out' : 'Valor a tirar'} />
                      <button type="button" className="vault-btn" onClick={withdraw}>{en ? 'Take out' : 'Tirar'}</button>
                      {withdrawing.error && <p className="vault-error" role="alert" style={{ gridColumn: '1 / -1' }}>{withdrawing.error}</p>}
                    </div>
                  ) : (
                    <div className="vault-actions is-inline">
                      <button type="button" className="vault-btn is-small is-green" onClick={() => onInvest(box.id)} disabled={balance - invested <= 0}>{en ? 'Invest' : 'Investir'}</button>
                      <button type="button" className="vault-btn is-small" onClick={() => setWithdrawing({ boxId: box.id, value: '', error: '' })} disabled={balance - invested <= 0}>{en ? 'Take out' : 'Tirar'}</button>
                      {balance === 0 && invested === 0 && <button type="button" className="vault-btn is-small" onClick={() => removeBox(box)}>{en ? 'Delete' : 'Excluir'}</button>}
                    </div>
                  )}
                </section>
              );
            })}

            {creating ? (
              <section className="vault-card">
                <span className="vault-kicker">{en ? 'New goal' : 'Nova meta'}</span>
                <input className="vault-input" placeholder={en ? 'Name (e.g. Emergency fund)' : 'Nome (ex.: Reserva de emergência)'} value={newName} onChange={(e) => setNewName(e.target.value)} aria-label={en ? 'Goal name' : 'Nome da meta'} />
                <div className="vault-grid2">
                  <input className="vault-input" inputMode="decimal" placeholder={en ? 'Target (optional)' : 'Valor alvo (opcional)'} value={newTarget} onChange={(e) => setNewTarget(e.target.value.replace(/[^0-9.,]/g, ''))} aria-label={en ? 'Target' : 'Valor alvo'} />
                  <input className="vault-input" type="month" value={newDeadline} onChange={(e) => setNewDeadline(e.target.value)} aria-label={en ? 'Deadline (optional)' : 'Prazo (opcional)'} />
                </div>
                <div className="vault-actions is-inline">
                  <button type="button" className="vault-btn is-primary is-small" onClick={createBox} disabled={!newName.trim()}>{en ? 'Create goal' : 'Criar meta'}</button>
                  {boxes.length > 0 && <button type="button" className="vault-btn is-small" onClick={() => setCreating(false)}>{en ? 'Cancel' : 'Cancelar'}</button>}
                </div>
              </section>
            ) : (
              <button type="button" className="vault-btn" onClick={() => setCreating(true)}>+ {en ? 'New goal' : 'Nova meta'}</button>
            )}
          </div>
        ) : (
          <div className="vault-body">
            <div className="vault-row" style={{ alignItems: 'flex-end' }}>
              <div>
                <span className="vault-kicker">{en ? 'Invested' : 'Investido'}</span>
                <div className="vault-big">{money(investedTotal)}</div>
              </div>
              <button type="button" className="vault-invest-btn" onClick={() => onInvest()}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>
                {en ? 'Invest' : 'Investir'}
              </button>
            </div>
            {active.length > 0 ? (
              <>
                <div className="vault-small">{en ? 'earns' : 'rende'} <b className="is-green">~{money(monthlyNet)}/{en ? 'mo' : 'mês'}</b> {en ? 'after tax' : 'líquido'} · ~{money(yearNet)} {en ? 'in 12 months' : 'em 12 meses'}</div>

                <section className="vault-card is-green">
                  <div className="vault-row"><span className="vault-kicker is-green">{en ? 'Expected, month by month' : 'Quanto deve ter, mês a mês'}</span><span className="vault-small">{en ? 'before tax' : 'antes do IR'}</span></div>
                  <div className="vault-row" style={{ alignItems: 'flex-end' }}>
                    <div><div className="vault-mid">{money(endTotal)}</div><div className="vault-small">{en ? 'in 12 months, if it stays invested' : 'em 12 meses, se ficar tudo investido'}</div></div>
                    <span className="vault-pill is-green">+{money(endTotal - nowTotal)}</span>
                  </div>
                  {!hideValues && (
                    <StackedGrowthChart
                      layers={series.map((s, i) => ({ id: s.id, color: LAYER_COLORS[i % LAYER_COLORS.length], values: s.values }))}
                      labels={chartLabels}
                      ariaLabel={en ? 'Expected value month by month' : 'Valor previsto mês a mês'}
                    />
                  )}
                  <div className="vault-legend">
                    {active.map((inv, i) => <span key={inv.id}><i style={{ background: LAYER_COLORS[i % LAYER_COLORS.length] }} />{inv.label}</span>)}
                  </div>
                </section>

                <section className="vault-card">
                  <div className="vault-row"><span className="vault-kicker">{en ? 'Monthly earnings by CDB' : 'Rende por mês, por CDB'}</span><span className="vault-small">{en ? 'after tax' : 'líquido de IR'}</span></div>
                  {active.map((inv, i) => {
                    const est = estimates.get(inv.id);
                    const value = est?.nextMonthNetCents ?? 0;
                    return (
                      <div key={inv.id} className="vault-bar">
                        <div className="vault-row"><span className="vault-small">{inv.label} · {inv.cdiPct}% ({money(inv.amountCents)})</span><b className="is-green">~{money(value)}</b></div>
                        <div className="vault-bar-track"><i style={{ width: hideValues ? '0%' : `${(value / maxMonthly) * 100}%`, background: LAYER_COLORS[i % LAYER_COLORS.length] }} /></div>
                      </div>
                    );
                  })}
                </section>

                {active.map((inv) => {
                  const est = estimates.get(inv.id)!;
                  return (
                    <section key={inv.id} className="vault-card">
                      <div className="vault-row">
                        <div>
                          <strong className="vault-name">{inv.label}</strong>
                          <div className="vault-small">{kindLabel[inv.kind]} · {en ? 'applied' : 'aplicado'} {formatDate(inv.date)} · {money(inv.amountCents)}{boxName(inv.boxId) && boxName(inv.boxId) !== inv.label ? ` · ${boxName(inv.boxId)}` : ''}</div>
                        </div>
                        <span className="vault-tag">{inv.cdiPct}% CDI</span>
                      </div>
                      <div className="vault-grid2" style={{ marginTop: 8 }}>
                        <div className="vault-stat"><span>{en ? `So far (${est.daysHeld} days)` : `Até hoje (${est.daysHeld} dias)`}</span><b className="is-green">+{money(est.earnedGrossCents)}</b><small>{en ? 'before tax' : 'antes do IR'}</small></div>
                        <div className="vault-stat"><span>{en ? 'Next month' : 'Em 1 mês'}</span><b>~{money(est.nextMonthNetCents)}</b><small>{en ? 'after tax' : 'líquido'}</small></div>
                        <div className="vault-stat"><span>{en ? 'In 12 months' : 'Em 12 meses'}</span><b>~{money(est.next12NetCents)}</b><small>{en ? 'after tax' : 'líquido'}</small></div>
                        <div className="vault-stat"><span>{en ? 'Income tax now' : 'IR hoje'}</span><b>{String(est.irNow * 100).replace('.', ',')}%</b><small>{est.irDropsOn ? `${en ? 'drops on' : 'cai em'} ${formatDate(est.irDropsOn)}` : en ? 'lowest rate' : 'menor alíquota'}</small></div>
                      </div>
                      <p className="vault-note">
                        {est.iofUntil ? `${en ? 'Redeeming before' : 'Resgate antes de'} ${formatDate(est.iofUntil)} ${en ? 'pays IOF.' : 'paga IOF.'} ` : ''}
                        {inv.maturity ? `${en ? 'Matures on' : 'Vence em'} ${formatDate(inv.maturity)}.` : en ? 'Daily liquidity.' : 'Liquidez diária: pode resgatar quando quiser.'}
                      </p>
                      <div className="vault-actions is-inline">
                        <button type="button" className="vault-btn is-small" onClick={() => onChange((v) => ({ ...v, investments: v.investments.map((i) => (i.id === inv.id ? { ...i, redeemed: true } : i)) }))}>{en ? 'I redeemed it' : 'Resgatei'}</button>
                        <button type="button" className="vault-btn is-small" onClick={() => onChange((v) => ({ ...v, investments: v.investments.filter((i) => i.id !== inv.id) }))}>{en ? 'Delete' : 'Excluir'}</button>
                      </div>
                    </section>
                  );
                })}
              </>
            ) : (
              <section className="vault-card">
                <p className="vault-small">{en ? 'Register here what you applied at the bank to follow how much it yields. The app does not move money.' : 'Registre aqui o que você aplicou no banco para acompanhar quanto rende. O app não movimenta dinheiro.'}</p>
              </section>
            )}

            <section className="vault-card is-muted">
              <span className="vault-kicker">{en ? 'How the app calculates' : 'Como o app calcula'}</span>
              <p className="vault-small">
                {en ? 'Amount and date you registered × % of CDI × CDI of' : 'Valor e data que você registrou × % do CDI × CDI de'}{' '}
                {editingCdi === null ? (
                  <button type="button" className="vault-link" onClick={() => setEditingCdi(String(vault.cdiAnnualPct).replace('.', ','))}>{String(vault.cdiAnnualPct).replace('.', ',')}% {en ? 'a year (edit)' : 'ao ano (editar)'}</button>
                ) : (
                  <span className="vault-inline-edit">
                    <input className="vault-input is-small" inputMode="decimal" autoFocus value={editingCdi} onChange={(e) => setEditingCdi(e.target.value.replace(/[^0-9.,]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && saveCdi()} aria-label={en ? 'CDI per year' : 'CDI ao ano'} />
                    <button type="button" className="vault-btn is-small is-primary" onClick={saveCdi}>OK</button>
                  </span>
                )}
                . {en ? 'Income tax by the regressive table. It is an estimate: the exact value is in your bank app.' : 'Desconta o IR pela tabela regressiva. É uma estimativa: o valor exato está no app do banco.'}
              </p>
            </section>
          </div>
        )}
      </article>
    </div>
  );
}
