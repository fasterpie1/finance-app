import { useId, useState, type CSSProperties } from 'react';
import type { BudgetMonth, ReimbursementReceipt } from '../types';
import { formatMonthFull } from '../types';
import { usePreferences } from '../i18n';
import { centsToAmount } from '../services/cardTransactions';
import {
  getMonthlyReimbursementBalances,
  getReimbursementBalancesAcrossMonths,
  isValidReimbursementDate,
} from '../services/reimbursements';
import { createMonthReimbursementPng, createReimbursementPng, getReimbursementImageSummaryAcrossMonths, getReimbursementImageSummaryForMonth } from '../services/reimbursementImage';

export interface ReimbursementPanelProps {
  personName: string;
  periodLabel?: string;
  months: BudgetMonth[];
  selectedMonthId: string;
  hideValues?: boolean;
  onAdd: (receipt: Omit<ReimbursementReceipt, 'id'>, monthId: string) => void;
  onRemove: (receiptId: string) => void;
}

interface ReceiptWithMonth extends ReimbursementReceipt {
  monthId: string;
  monthName: string;
  year: number;
}

const copy = {
  'pt-BR': {
    title: 'Acerto de rateios', owed: 'Parte atribuída', received: 'Recebido', remaining: 'Em aberto',
    statusReceived: 'Em dia', statusPending: 'Pendente',
    credit: 'Crédito excedente', creditHint: 'O crédito continua no mês de origem e não abate outros meses.',
    register: 'Registrar recebimento', history: 'Histórico', undo: 'Desfazer', receipt: 'Recebimento',
    date: 'Data do recebimento', empty: 'Nenhum recebimento registrado.',
    hint: 'O saldo soma os meses em aberto. Cada recebimento abate somente o mês escolhido.',
    monthBreakdown: 'Saldo por mês de origem', applyToMonth: 'Abater do mês',
    amountRequired: 'Informe o valor recebido.', amountInvalid: 'Informe um valor positivo, com no máximo duas casas decimais.',
    overpayment: 'O valor não pode superar o saldo em aberto deste mês.', dateInvalid: 'Informe uma data válida no formato AAAA-MM-DD.',
    nameInvalid: 'O nome da pessoa deve ter entre 1 e 120 caracteres.',
    shareImage: 'Compartilhar imagem', downloadImage: 'Baixar PNG',
    imageUnavailable: 'Seu navegador não oferece compartilhamento de arquivos; a imagem foi baixada.',
    imageError: 'Não foi possível gerar a imagem.',
    imagePrivacy: 'Desative “ocultar valores” para gerar uma imagem com os valores visíveis.',
    noImageItems: 'Não há lançamentos desta pessoa para incluir na imagem.',
    noOpenMonths: 'Não há saldo pendente para registrar.',
  },
  en: {
    title: 'Shared expense settlement', owed: 'Assigned share', received: 'Received', remaining: 'Outstanding',
    statusReceived: 'Settled', statusPending: 'Pending',
    credit: 'Excess credit', creditHint: 'Credit stays with its source month and does not offset other months.',
    register: 'Record receipt', history: 'History', undo: 'Undo', receipt: 'Receipt',
    date: 'Receipt date', empty: 'No receipts recorded.',
    hint: 'The balance adds outstanding months. Each receipt applies only to the selected month.',
    monthBreakdown: 'Balance by source month', applyToMonth: 'Apply to month',
    amountRequired: 'Enter the amount received.', amountInvalid: 'Enter a positive amount with at most two decimal places.',
    overpayment: 'The amount cannot exceed this month’s outstanding balance.', dateInvalid: 'Enter a real date in YYYY-MM-DD format.',
    nameInvalid: 'The person’s name must contain 1 to 120 characters.',
    shareImage: 'Share image', downloadImage: 'Download PNG',
    imageUnavailable: 'File sharing is not available in this browser; the image was downloaded.',
    imageError: 'Could not generate the image.',
    imagePrivacy: 'Turn off “hide values” to generate an image with visible amounts.',
    noImageItems: 'There are no transactions for this person to include in the image.',
    noOpenMonths: 'There is no outstanding balance to record.',
  },
};

const rowStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' };
const buttonStyle: CSSProperties = {
  minHeight: 44, minWidth: 44, padding: '10px 14px', borderRadius: 8,
  border: '1px solid var(--spending-border)', background: 'var(--spending-surface)',
  color: 'var(--spending-accent)', cursor: 'pointer', font: 'inherit', outlineOffset: 3,
};
const fieldStyle: CSSProperties = {
  minHeight: 44, width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '10px 12px',
  borderRadius: 8, border: '1px solid var(--spending-border)',
  background: 'var(--spending-surface)', color: 'var(--spending-text)', font: 'inherit', outlineOffset: 3,
};

function todayLocal(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

function formatAmountDraft(cents: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(cents / 100);
}

/** The parent mounts this only for a person: filter.slice('person:'.length). */
export function ReimbursementPanel(props: ReimbursementPanelProps) {
  const name = props.personName.trim();
  if (!name) return null;
  return <PersonReimbursementPanel key={name.toLowerCase()} {...props} personName={name} />;
}

function PersonReimbursementPanel({ personName, periodLabel, months, selectedMonthId, hideValues, onAdd, onRemove }: ReimbursementPanelProps) {
  const { locale, t, formatMoney, parseAmount } = usePreferences();
  const text = copy[locale];
  const id = useId();
  const normalizedName = personName.toLocaleLowerCase();
  const monthlyBalances = getMonthlyReimbursementBalances(months)
    .filter((balance) => balance.name.toLocaleLowerCase() === normalizedName)
    .reverse();
  const availableMonths = monthlyBalances.filter((balance) => balance.remainingCents > 0);
  const initialTarget = availableMonths.find((balance) => balance.monthId === selectedMonthId)
    ?? availableMonths[0];
  const [targetMonthId, setTargetMonthId] = useState(initialTarget?.monthId ?? selectedMonthId);
  const [formOpen, setFormOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [amountDraft, setAmountDraft] = useState('');
  const [dateDraft, setDateDraft] = useState(todayLocal);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState('');
  const [imageNotice, setImageNotice] = useState('');
  const balance = getReimbursementBalancesAcrossMonths(months)
    .find((group) => group.name.toLocaleLowerCase() === normalizedName);
  const owedCents = balance?.owedCents ?? 0;
  const receivedCents = balance?.receivedCents ?? 0;
  const remainingCents = balance?.remainingCents ?? 0;
  const creditCents = balance?.creditCents ?? 0;
  const hasReimbursement = owedCents !== 0 || receivedCents > 0;
  const isSettled = remainingCents === 0;
  const targetBalance = availableMonths.find((item) => item.monthId === targetMonthId);
  const personReceipts: ReceiptWithMonth[] = months.flatMap((month) => (
    (month.reimbursementReceipts ?? [])
      .filter((receipt) => receipt.personName.trim().toLocaleLowerCase() === normalizedName)
      .map((receipt) => ({ ...receipt, monthId: month.id, monthName: month.name, year: month.year }))
  )).sort((first, second) => second.date.localeCompare(first.date));
  // A imagem é para a pessoa: só o mês escolhido, com a parte dela em cada despesa.
  const imageMonth = months.find((month) => month.id === selectedMonthId);
  const imageSummary = imageMonth
    ? getReimbursementImageSummaryForMonth(personName, `${imageMonth.name} ${imageMonth.year}`, imageMonth)
    : getReimbursementImageSummaryAcrossMonths(personName, periodLabel ?? (locale === 'en' ? 'Open balances by source month' : 'Saldos em aberto por mês de origem'), months);
  const money = (cents: number) => hideValues ? '••••' : formatMoney(centsToAmount(cents));
  const displayDate = (value: string) => isValidReimbursementDate(value)
    ? new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : locale, { dateStyle: 'short' }).format(new Date(`${value}T12:00:00`))
    : value;

  const numericDraft = /^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?)$/;
  const amount = parseAmount(amountDraft.trim());
  const amountCents = Math.round(amount * 100);
  const targetRemainingCents = targetBalance?.remainingCents ?? 0;
  const amountError = !amountDraft.trim() ? text.amountRequired
    : !numericDraft.test(amountDraft.trim()) || !Number.isFinite(amount)
      || !Number.isSafeInteger(amountCents) || amountCents <= 0 ? text.amountInvalid
      : amountCents > targetRemainingCents ? text.overpayment : '';
  const dateError = isValidReimbursementDate(dateDraft) ? '' : text.dateInvalid;
  const nameError = personName.length > 120 ? text.nameInvalid : '';
  const canSave = !amountError && !dateError && !nameError && Boolean(targetBalance);
  const stats = [
    { label: text.owed, cents: owedCents },
    { label: text.received, cents: receivedCents, color: receivedCents > 0 ? 'var(--spending-positive)' : owedCents > 0 ? 'var(--spending-negative)' : undefined },
    { label: text.remaining, cents: remainingCents, color: remainingCents > 0 ? 'var(--spending-negative)' : owedCents > 0 ? 'var(--spending-positive)' : undefined },
  ];

  const saveImage = (blob: Blob) => {
    const safeName = personName.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pessoa';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cobranca-${safeName}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImage = async (action: 'share' | 'download') => {
    setImageBusy(true);
    setImageError('');
    setImageNotice('');
    try {
      const blob = imageMonth ? await createMonthReimbursementPng(imageSummary, locale) : await createReimbursementPng(imageSummary, locale);
      const safeName = personName.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pessoa';
      if (action === 'share') {
        const file = new File([blob], `cobranca-${safeName}.png`, { type: 'image/png' });
        if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: locale === 'en' ? `Shared expenses — ${personName}` : `Cobrança de despesas — ${personName}`,
            text: locale === 'en' ? 'Here are the open shared expenses by source month.' : 'Aqui estão as despesas compartilhadas em aberto por mês de origem.',
          });
        } else {
          saveImage(blob);
          setImageNotice(text.imageUnavailable);
        }
      } else {
        saveImage(blob);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setImageError(error instanceof Error ? error.message : text.imageError);
    } finally {
      setImageBusy(false);
    }
  };

  const closeForm = () => {
    setAmountDraft('');
    setDateDraft(todayLocal());
    setFormOpen(false);
  };
  const openForm = () => {
    const preferred = availableMonths.find((item) => item.monthId === selectedMonthId) ?? availableMonths[0];
    if (!preferred) return;
    setTargetMonthId(preferred.monthId);
    setAmountDraft(hideValues ? '' : formatAmountDraft(preferred.remainingCents, locale));
    setDateDraft(todayLocal());
    setFormOpen(true);
  };

  return (
    <section className="spending-insights spending-card spending-reimbursements" aria-labelledby={`${id}-title`}
      style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 16, borderRadius: 12,
        border: '1px solid var(--spending-border)', background: 'var(--spending-surface)', color: 'var(--spending-text)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <h3 id={`${id}-title`} style={{ margin: 0, overflowWrap: 'anywhere' }}>{text.title} — {personName}</h3>
        {hasReimbursement && (
          <span role="status" style={{ color: isSettled ? 'var(--spending-positive)' : 'var(--spending-negative)',
            fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
            {isSettled ? text.statusReceived : text.statusPending}
          </span>
        )}
      </div>
      <p className="spending-muted" style={{ margin: 0, color: 'var(--spending-muted)', fontSize: 12 }}>{text.hint}</p>
      <dl className="spending-stats" style={{ ...rowStyle, margin: 0 }}>
        {stats.map(({ label, cents, color }) => (
          <div className="spending-stat" key={String(label)} style={{ flex: '1 1 120px', minWidth: 0 }}>
            <dt style={{ color: 'var(--spending-muted)', fontSize: 12 }}>{label}</dt>
            <dd style={{ margin: '4px 0 0', fontWeight: 600, overflowWrap: 'anywhere', color }}>{money(cents)}</dd>
          </div>
        ))}
      </dl>
      {monthlyBalances.length > 0 && (
        <div>
          <strong style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>{text.monthBreakdown}</strong>
          <ul className="spending-list" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {monthlyBalances.map((item) => (
              <li key={item.monthId} style={{ ...rowStyle, justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ color: 'var(--spending-muted)' }}>{formatMonthFull(item.monthName, item.year, locale)}</span>
                <span>{item.remainingCents > 0 ? `${text.remaining}: ${money(item.remainingCents)}` : `${text.credit}: ${money(item.creditCents)}`}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {creditCents > 0 && (
        <div className="spending-credit" style={{ color: 'var(--spending-positive)' }}>
          <strong>{text.credit}: {money(creditCents)}</strong>
          <p className="spending-muted" style={{ margin: '4px 0 0', color: 'var(--spending-muted)', fontSize: 12 }}>{text.creditHint}</p>
        </div>
      )}
      <div className="spending-actions" style={rowStyle}>
        {!formOpen && <button type="button" className="spending-button" style={buttonStyle}
          disabled={availableMonths.length === 0 || !!nameError} aria-expanded={false} aria-controls={`${id}-form`} onClick={openForm}>
          {text.register}
        </button>}
        <button type="button" className="spending-button spending-button-secondary" style={buttonStyle}
          aria-expanded={historyOpen} aria-controls={`${id}-history`} onClick={() => setHistoryOpen((open) => !open)}>
          {text.history}
        </button>
        <button type="button" className="spending-button spending-button-secondary" style={buttonStyle}
          disabled={hideValues || imageBusy || imageSummary.items.length === 0}
          onClick={() => void handleImage('share')}>
          {imageBusy ? '…' : text.shareImage}
        </button>
        <button type="button" className="spending-button spending-button-secondary" style={buttonStyle}
          disabled={hideValues || imageBusy || imageSummary.items.length === 0}
          onClick={() => void handleImage('download')}>
          {imageBusy ? '…' : text.downloadImage}
        </button>
      </div>
      {hideValues && <p className="spending-muted" style={{ margin: 0, color: 'var(--spending-muted)', fontSize: 12 }}>{text.imagePrivacy}</p>}
      {!hideValues && imageSummary.items.length === 0 && <p className="spending-muted" style={{ margin: 0, color: 'var(--spending-muted)', fontSize: 12 }}>{text.noImageItems}</p>}
      {imageNotice && <p role="status" style={{ margin: 0, color: 'var(--spending-muted)', fontSize: 12 }}>{imageNotice}</p>}
      {imageError && <p role="alert" style={{ margin: 0, color: 'var(--spending-negative)', fontSize: 12 }}>{imageError}</p>}
      <div id={`${id}-form`} hidden={!formOpen}>
      {formOpen && (
        <form className="spending-form" noValidate aria-label={text.register}
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave || !targetBalance) return;
            onAdd({ personName, amountCents, date: dateDraft }, targetMonthId);
            closeForm();
          }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="spending-field" style={{ minWidth: 0 }}>
            <label htmlFor={`${id}-month`}>{text.applyToMonth}</label>
            <select id={`${id}-month`} value={targetMonthId} onChange={(event) => {
              const nextMonthId = event.target.value;
              setTargetMonthId(nextMonthId);
              const nextBalance = availableMonths.find((item) => item.monthId === nextMonthId);
              setAmountDraft(hideValues ? '' : formatAmountDraft(nextBalance?.remainingCents ?? 0, locale));
            }} style={fieldStyle}>
              {availableMonths.map((item) => (
                <option key={item.monthId} value={item.monthId}>
                  {formatMonthFull(item.monthName, item.year, locale)} — {text.remaining}: {money(item.remainingCents)}
                </option>
              ))}
            </select>
          </div>
          {availableMonths.length === 0 && <p role="status" style={{ margin: 0, color: 'var(--spending-muted)', fontSize: 12 }}>{text.noOpenMonths}</p>}
          <div style={{ ...rowStyle, alignItems: 'flex-start' }}>
            <div className="spending-field" style={{ flex: '1 1 160px', minWidth: 0 }}>
              <label htmlFor={`${id}-amount`}>{t('amount')}</label>
              <input id={`${id}-amount`} className="spending-input" type={hideValues ? 'password' : 'text'} inputMode="decimal"
                autoComplete="off" required value={amountDraft} onChange={(event) => setAmountDraft(event.target.value)}
                aria-invalid={!!amountError} aria-describedby={amountError ? `${id}-amount-error` : undefined} style={fieldStyle} />
              {amountError && <p id={`${id}-amount-error`} className="spending-error" role="alert"
                style={{ margin: '4px 0 0', color: 'var(--spending-negative)', fontSize: 12 }}>{amountError}</p>}
            </div>
            <div className="spending-field" style={{ flex: '1 1 160px', minWidth: 0 }}>
              <label htmlFor={`${id}-date`}>{text.date}</label>
              <input id={`${id}-date`} className="spending-input" type="date" required value={dateDraft}
                onChange={(event) => setDateDraft(event.target.value)} aria-invalid={!!dateError}
                aria-describedby={dateError ? `${id}-date-error` : undefined} style={fieldStyle} />
              {dateError && <p id={`${id}-date-error`} className="spending-error" role="alert"
                style={{ margin: '4px 0 0', color: 'var(--spending-negative)', fontSize: 12 }}>{dateError}</p>}
            </div>
          </div>
          {nameError && <p className="spending-error" role="alert" style={{ color: 'var(--spending-negative)' }}>{nameError}</p>}
          <div className="spending-actions" style={rowStyle}>
            <button type="submit" className="spending-button" style={buttonStyle} disabled={!canSave}>{t('save')}</button>
            <button type="button" className="spending-button spending-button-secondary" style={buttonStyle} onClick={closeForm}>{t('cancel')}</button>
          </div>
        </form>
      )}
      </div>
      <div id={`${id}-history`} hidden={!historyOpen}>
        {historyOpen && (personReceipts.length === 0
          ? <p className="spending-muted" style={{ color: 'var(--spending-muted)' }}>{text.empty}</p>
          : <ul className="spending-list" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {personReceipts.map((receipt, index) => (
              <li className="spending-list-row" key={receipt.id} style={{ ...rowStyle, justifyContent: 'space-between' }}>
                <div style={{ ...rowStyle, minWidth: 0 }}>
                  <span style={{ color: 'var(--spending-muted)' }}>{formatMonthFull(receipt.monthName, receipt.year, locale)}</span>
                  <time dateTime={receipt.date} style={{ color: 'var(--spending-muted)' }}>{displayDate(receipt.date)}</time>
                  <strong>{money(receipt.amountCents)}</strong>
                </div>
                <button type="button" className="spending-button spending-button-secondary" style={buttonStyle}
                  aria-label={`${text.undo} — ${text.receipt} ${index + 1} — ${displayDate(receipt.date)} — ${money(receipt.amountCents)}`}
                  onClick={() => onRemove(receipt.id)}>{text.undo}</button>
              </li>
            ))}
          </ul>)}
      </div>
    </section>
  );
}
