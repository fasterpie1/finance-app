import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BudgetMonth } from '../types';
import './MonthDangerZone.css';

interface MonthDangerZoneProps {
  month: BudgetMonth;
  /** Com um mês só não dá para excluir a aba, apenas limpar. */
  canDelete: boolean;
  hideValues: boolean;
  formatMoney: (amount: number) => string;
  onClear: () => void;
  onDelete: () => void;
}

/** Ação de fim de tela para limpar ou excluir só o mês aberto, com confirmação que lista o que sai. */
export function MonthDangerZone({ month, canDelete, hideValues, formatMoney, onClear, onDelete }: MonthDangerZoneProps) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const label = `${month.name} ${month.year}`;
  const invoices = month.creditCardInvoices ?? [];
  const purchases = invoices.reduce((total, invoice) => total + invoice.transactions.length, 0);
  const receipts = month.reimbursementReceipts?.length ?? 0;
  const money = (amount: number) => (hideValues ? '••••' : formatMoney(amount));
  const rows: Array<[string, string]> = [
    ['Contas fixas e mensais', String(month.bills.length)],
    ['Faturas do cartão', invoices.length ? `${invoices.length} · ${purchases} lançamento${purchases === 1 ? '' : 's'}` : '0'],
    ['Entrada do mês', money(month.income)],
    ['Meta e valor guardado', month.savingsGoal ? money(month.savingsGoal) : '—'],
    ['Recebimentos de rateio', String(receipts)],
  ];

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="month-danger">
      <button type="button" className="month-danger-open" onClick={() => setOpen(true)}>
        Limpar ou excluir {label}
      </button>
      <p className="month-danger-hint">Só este mês. Os outros meses não mudam.</p>
      {/* Portal no body: dentro do card a janela ficaria atrás da barra de navegação. */}
      {open && createPortal(
        <div className="month-danger-backdrop month-danger-layer" onClick={() => setOpen(false)}>
          <div className="month-danger-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()}>
            <h2 id={titleId}>{label}</h2>
            <p className="month-danger-sub">Isto sai do mês:</p>
            <dl className="month-danger-list">
              {rows.map(([name, value]) => (
                <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            <p className="month-danger-keep">
              Continuam como estão: os outros meses, as parcelas dos meses seguintes, seus cartões e categorias
              e os lembretes já criados no Google Agenda. Você tem 10 segundos para desfazer.
            </p>
            <div className="month-danger-actions">
              <button type="button" className="month-danger-clear" onClick={() => { setOpen(false); onClear(); }}>
                Limpar dados
                <small>o mês fica, vazio</small>
              </button>
              <button type="button" className="month-danger-delete" disabled={!canDelete} onClick={() => { setOpen(false); onDelete(); }}>
                Excluir o mês
                <small>{canDelete ? 'sai da lista de meses' : 'é o único mês'}</small>
              </button>
            </div>
            <button type="button" className="month-danger-cancel" onClick={() => setOpen(false)}>Cancelar</button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** Aviso com "Desfazer" depois de limpar ou excluir. */
export function MonthUndoToast({ text, onUndo, onClose }: { text: string; onUndo: () => void; onClose: () => void }) {
  const [seconds, setSeconds] = useState(10);
  useEffect(() => {
    if (seconds <= 0) { onClose(); return; }
    const timer = window.setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds, onClose]);
  return createPortal(
    <div className="month-undo-toast month-danger-layer" role="status">
      <span>{text}</span>
      <button type="button" onClick={onUndo}>Desfazer · {seconds}s</button>
    </div>,
    document.body,
  );
}
