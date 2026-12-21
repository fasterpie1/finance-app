import React, { useState, useRef, useEffect } from 'react';
import {
  type Bill,
  type BillType,
  type ThirdPartyShare,
  type ThirdPartySplitMode,
  BILL_TYPE_LABELS,
} from '../types';
import { amountToCents, centsToAmount, getBillPersonalAmountCents, getBillThirdPartyShares, isOnCreditCardBill, isValidThirdPartyAllocation, isValidThirdPartyNames } from '../services/cardTransactions';
import { type PaymentCard, resolveBillCardId } from '../services/paymentCards';
import { CalendarReminderButton } from './CalendarReminderButton';
import { CardSelect } from './CardSelect';
import { CategorySelect } from './CategorySelect';
import { SharedSplitEditor } from './SharedSplitEditor';
import { usePreferences } from '../i18n';

interface Props {
  bill: Bill;
  onTogglePaid: () => void;
  onSave: (bill: Bill) => void;
  onDelete: () => void;
  hideValues?: boolean;
  /** Mostrar o botão de marcar como pago (padrão: true) */
  showPaidToggle?: boolean;
  /** Mostrar a opção de vincular ao cartão (para contas fixas) */
  showCreditCardToggle?: boolean;
  /** Permitir configurar o rateio da conta com terceiros. */
  showSplitToggle?: boolean;
  /** Cadastro de cartões da conta: com ele, a conta no cartão ganha o seletor de qual cartão. */
  paymentCards?: PaymentCard[];
  knownThirdPartyNames?: string[];
  userId?: string | null;
  onCalendarReminder?: () => void;
  calendarReminderLoading?: boolean;
}

type EditField = 'name' | 'amount' | 'dueDay' | 'category' | 'type' | null;

const editInputStyle: React.CSSProperties = {
  background: '#0e0e0e',
  border: '1px solid #333',
  borderRadius: 6,
  color: '#e0e0e0',
  padding: '2px 7px',
  fontSize: 13,
  outline: 'none',
  fontFamily: 'inherit',
};

export const BillRow: React.FC<Props> = ({ bill, onTogglePaid, onSave, onDelete, hideValues, showPaidToggle = true, showCreditCardToggle = false, showSplitToggle = false, paymentCards, knownThirdPartyNames = [], userId = null, onCalendarReminder, calendarReminderLoading = false }) => {
  const { formatMoney, parseAmount, categoryLabel, categoryColor, typeLabel, currencySymbol, locale, t } = usePreferences();
  const [editField, setEditField] = useState<EditField>(null);
  const [editStr, setEditStr] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const [hovered, setHovered] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  // Linha compacta: ações e ajustes aparecem só ao tocar em "mais" (ou ao editar a divisão).
  const [detailsOpen, setDetailsOpen] = useState(false);
  const showDetails = detailsOpen || splitOpen || editField === 'type';
  const billShares = getBillThirdPartyShares(bill);
  const [splitNames, setSplitNames] = useState<string[]>(bill.thirdPartyNames ?? ['']);
  const [splitShares, setSplitShares] = useState<ThirdPartyShare[] | undefined>(bill.thirdPartyShares);
  const [splitMode, setSplitMode] = useState<ThirdPartySplitMode>(bill.thirdPartySplitMode ?? 'equal');
  const [editError, setEditError] = useState('');

  useEffect(() => {
    if (editField && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editField]);

  const startEdit = (field: 'name' | 'amount' | 'dueDay') => {
    if (field === 'name') setEditStr(bill.name);
    else if (field === 'amount') setEditStr(String(bill.amount));
    else if (field === 'dueDay') setEditStr(String(bill.dueDay));
    setEditField(field);
  };

  const commit = () => {
    if (!editField) return;
    let updated = { ...bill };
    if (editField === 'name') updated = { ...updated, name: editStr.trim() || bill.name };
    else if (editField === 'amount') {
      const amount = parseAmount(editStr);
      const totalCents = amountToCents(amount);
      const sharedCents = bill.thirdPartySplitMode === 'custom'
        ? bill.thirdPartyShares?.reduce((sum, share) => sum + share.amountCents, 0) ?? 0
        : 0;
      if (bill.thirdPartySplitMode === 'custom' && totalCents < sharedCents) {
        setEditError(locale === 'en'
          ? 'The total cannot be lower than the saved third-party shares.'
          : 'O total não pode ser menor que as partes personalizadas dos terceiros.');
        return;
      }
      updated = { ...updated, amount };
    }
    else if (editField === 'dueDay') updated = { ...updated, dueDay: Math.max(1, Math.min(31, parseInt(editStr) || 1)) };
    onSave(updated);
    setEditError('');
    setEditField(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') commit();
    if (e.key === 'Escape') setEditField(null);
  };

  const openEditOnKey = (open: () => void) => (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  };

  const isCardInstallment = bill.type === 'parcela' && bill.category !== 'financiamento' && bill.cardPaymentMethod !== 'debito_pix';
  // O seletor só aparece na conta que pesa na fatura; nas outras ele seria um campo morto.
  const showCardPicker = Boolean(paymentCards && paymentCards.length > 0) && isOnCreditCardBill(bill);
  const splitIsValid = isValidThirdPartyNames(splitNames)
    && (splitMode !== 'custom' || isValidThirdPartyAllocation(amountToCents(bill.amount), splitNames, splitShares ?? []));
  const splitLabel = locale === 'en'
    ? { edit: 'Edit split', add: 'Split with others', save: 'Save split', cancel: 'Cancel', remove: 'Stop sharing' }
    : { edit: 'Editar rateio', add: 'Dividir com terceiros', save: 'Salvar rateio', cancel: 'Cancelar', remove: 'Parar de dividir' };
  const openSplitEditor = () => {
    setSplitNames(bill.thirdPartyNames ?? ['']);
    setSplitShares(bill.thirdPartyShares);
    setSplitMode(bill.thirdPartySplitMode ?? 'equal');
    setSplitOpen((open) => !open);
  };
  const saveSplit = () => {
    if (!splitIsValid) return;
    onSave({
      ...bill,
      thirdPartyNames: splitNames.map((name) => name.trim()),
      thirdPartyShares: splitMode === 'custom' ? splitShares : undefined,
      thirdPartySplitMode: splitMode,
    });
    setSplitOpen(false);
  };

  return (
    <div
      className="theme-bill-row"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        background: editField ? '#161616' : '#131313',
        border: `1px solid ${editField ? '#252525' : hovered ? '#222' : '#1a1a1a'}`,
        borderRadius: 10,
        padding: '10px 14px',
        opacity: bill.isPaid ? 0.55 : 1,
        transition: 'all 0.15s',
      }}
    >
      {/* Toggle pago — alvo de 44px com círculo visual de 20px dentro */}
      {showPaidToggle ? (
        <button type="button"
          onClick={onTogglePaid}
          role="checkbox"
          aria-checked={bill.isPaid}
          aria-label={bill.isPaid ? t('markAsUnpaid') : t('markAsPaid')}
          title={bill.isPaid ? t('markAsUnpaid') : t('markAsPaid')}
          style={{
            width: 44,
            height: 44,
            margin: -12,
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            padding: 0,
          }}
        >
          <span
            style={{
              width: 20,
              height: 20,
              borderRadius: '50%',
              border: `2px solid ${bill.isPaid ? '#10b981' : '#6b6b6b'}`,
              background: bill.isPaid ? '#10b981' : 'transparent',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s',
            }}
          >
            {bill.isPaid && (
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                <path d="M2 6l3 3 5-5" stroke="#000" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
        </button>
      ) : (
        <div
          style={{ width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
          role="img"
          aria-label={bill.isPaid ? t('paid') : t('unpaid')}
        >
          {bill.isPaid ? (
            <svg width="14" height="14" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path d="M2 6l3 3 5-5" stroke="#10b981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <div aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: '#6b6b6b' }} />
          )}
        </div>
      )}

      {/* Color dot */}
      <div aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: categoryColor(bill.category), flexShrink: 0, opacity: 0.8 }} />

      {/* Nome */}
      <div className="bill-row-main" style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {editField === 'name' ? (
            <input ref={inputRef} value={editStr} onChange={(e) => setEditStr(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} style={{ ...editInputStyle, width: 160, fontWeight: 600 }} />
          ) : (
            <span role="button" tabIndex={0} onClick={() => startEdit('name')} onKeyDown={openEditOnKey(() => startEdit('name'))} style={{ fontSize: 13, fontWeight: 600, color: bill.isPaid ? '#8b8b8b' : '#d4d4d4', textDecoration: bill.isPaid ? 'line-through' : 'none', cursor: 'text' }}>
              {bill.name}
            </span>
          )}
          {bill.installmentCurrent != null && bill.installmentTotal != null && (
            <span className="theme-installment-pill" style={{ fontSize: 10, fontWeight: 600, color: '#8b8b8b', background: '#1a1a1a', border: '1px solid #252525', borderRadius: 4, padding: '1px 6px' }}>
              {bill.installmentCurrent}/{bill.installmentTotal}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
          {editField === 'category' ? (
            <CategorySelect autoFocus value={bill.category} ariaLabel={t('categoryAria')} onChange={(category) => onSave({ ...bill, category })} onFinished={() => setEditField(null)} onBlur={() => setEditField(null)} style={{ ...editInputStyle, fontSize: 11, padding: '1px 5px' }} />
          ) : (
            <span className="theme-category-pill" role="button" tabIndex={0} onClick={() => setEditField('category')} onKeyDown={openEditOnKey(() => setEditField('category'))} style={{ fontSize: 10, color: '#8b8b8b', background: '#151515', border: '1px solid #1e1e1e', borderRadius: 4, padding: '1px 6px', cursor: 'pointer' }}>
              {categoryLabel(bill.category)}
            </span>
          )}

          {/* Conta dividida: o valor à direita é o total cobrado; aqui fica com quem e quanto é meu. */}
          {billShares.length > 0 && (
            <span className="bill-split-chip" style={{ order: 99, flexBasis: '100%', fontSize: 10, color: '#a78bfa' }}>
              {locale === 'en' ? 'With' : 'Com'} {billShares.map((share) => share.personName).join(', ')}
              {' · '}{locale === 'en' ? 'your share' : 'sua parte'} {hideValues ? '••••' : formatMoney(centsToAmount(getBillPersonalAmountCents(bill)))}
            </span>
          )}

          {!isCardInstallment && (
            <>
              {/* Sem "·" antes do vencimento: no celular ele ficava sozinho no começo ou no fim da linha. */}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
              {editField === 'dueDay' ? (
                <input ref={inputRef} inputMode="numeric" pattern="[0-9]*" value={editStr} onChange={(e) => setEditStr(e.target.value.replace(/[^0-9]/g, ''))} onBlur={commit} onKeyDown={onKeyDown} style={{ ...editInputStyle, width: 48, fontSize: 11 }} />
              ) : (
                <span role="button" tabIndex={0} onClick={() => startEdit('dueDay')} onKeyDown={openEditOnKey(() => startEdit('dueDay'))} style={{ fontSize: 10, color: '#8b8b8b', cursor: 'text' }}>
                  {locale === 'en' ? `Due on the ${bill.dueDay}` : `vence dia ${bill.dueDay}`}
                </span>
              )}
              </span>
              {showDetails && <span className="theme-muted-text" style={{ fontSize: 10 }}>·</span>}
            </>
          )}

          {showDetails && (editField === 'type' ? (
            <select autoFocus value={bill.type} onChange={(e) => { onSave({ ...bill, type: e.target.value as BillType }); setEditField(null); }} onBlur={() => setEditField(null)} style={{ ...editInputStyle, fontSize: 11, padding: '1px 5px' }}>
              {(Object.keys(BILL_TYPE_LABELS) as BillType[]).map((type) => (
                <option key={type} value={type}>{typeLabel(type)}</option>
              ))}
            </select>
          ) : (
            <span role="button" tabIndex={0} onClick={() => setEditField('type')} onKeyDown={openEditOnKey(() => setEditField('type'))} style={{ fontSize: 10, color: '#8b8b8b', cursor: 'pointer' }}>
              {typeLabel(bill.type)}
            </span>
          ))}

          {/* Tag Cartão — para contas fixas vinculadas ao cartão */}
          {showCreditCardToggle && showDetails && (
            <>
              <span className="theme-muted-text" style={{ fontSize: 10 }}>·</span>
              <span
                role="button"
                tabIndex={0}
                onClick={() => onSave({ ...bill, isOnCreditCard: !bill.isOnCreditCard })}
                onKeyDown={openEditOnKey(() => onSave({ ...bill, isOnCreditCard: !bill.isOnCreditCard }))}
                className={bill.isOnCreditCard ? 'theme-chip-card is-linked' : 'theme-chip-card'}
                style={{
                  fontSize: 9,
                  fontWeight: 600,
                  color: bill.isOnCreditCard ? '#60a5fa' : '#8b8b8b',
                  background: bill.isOnCreditCard ? '#111520' : '#151515',
                  border: `1px solid ${bill.isOnCreditCard ? '#1e2a3e' : '#1e1e1e'}`,
                  borderRadius: 4,
                  padding: '1px 6px',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  userSelect: 'none',
                }}
                title={bill.isOnCreditCard ? t('linkedToCardTitle') : t('linkToCardTitle')}
              >
                {bill.isOnCreditCard ? t('cardLinkedLabel') : t('cardLinkLabel')}
              </span>
            </>
          )}
          {/* Qual cartão cobra a conta: o mesmo seletor do lançamento, cartão novo nasce aqui. */}
          {showCardPicker && showDetails && (
            <CardSelect
              userId={userId}
              cards={paymentCards ?? []}
              // Mostra o cartão que realmente cobra, herdado ou escolhido: a linha e a barra têm que concordar.
              value={resolveBillCardId(bill, paymentCards ?? []) ?? ''}
              ariaLabel={`${t('selectCardAria')} — ${bill.name}`}
              onChange={(cardId) => onSave({ ...bill, cardId: cardId || undefined })}
              style={{ ...editInputStyle, fontSize: 10, padding: '1px 6px', width: 132 }}
            />
          )}
          {/* Indicador visual quando está no cartão (fora do modo edit) */}
          {(!showDetails || (!showCardPicker && !showCreditCardToggle)) && bill.isOnCreditCard && (
            <>
              <span className="theme-muted-text" style={{ fontSize: 10 }}>·</span>
              <span className="theme-chip-card is-linked" style={{ fontSize: 9, fontWeight: 600, color: '#60a5fa', background: '#111520', border: '1px solid #1e2a3e', borderRadius: 4, padding: '1px 6px' }}>💳</span>
            </>
          )}
        </div>
      </div>

      {/* Valor */}
      {editField === 'amount' ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <span style={{ fontSize: 11, color: '#8b8b8b' }}>{currencySymbol}</span>
          <input ref={inputRef} inputMode="decimal" pattern="[0-9.,]*" value={editStr} onChange={(e) => setEditStr(e.target.value.replace(/[^0-9.,]/g, ''))} onBlur={commit} onKeyDown={onKeyDown} style={{ ...editInputStyle, width: 90, fontWeight: 700, fontSize: 14 }} />
        </div>
      ) : (
        <span className={bill.isPaid ? 'privacy-mask theme-value-green' : 'privacy-mask'} role="button" tabIndex={0} onClick={() => startEdit('amount')} onKeyDown={openEditOnKey(() => startEdit('amount'))} style={{ fontSize: 14, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : (bill.isPaid ? '#10b981' : '#d4d4d4'), flexShrink: 0, cursor: 'text', letterSpacing: '-0.01em', transition: 'color 0.2s' }}>
          {hideValues ? '••••' : formatMoney(bill.amount)}
        </span>
      )}
      <button type="button"
        className="bill-row-more"
        onClick={() => { if (showDetails) { setSplitOpen(false); setDetailsOpen(false); } else setDetailsOpen(true); }}
        aria-expanded={showDetails}
        aria-label={showDetails ? `${locale === 'en' ? 'Fewer options' : 'Menos opções'} — ${bill.name}` : `${locale === 'en' ? 'More options' : 'Mais opções'} — ${bill.name}`}
        title={showDetails ? (locale === 'en' ? 'Fewer options' : 'Menos opções') : (locale === 'en' ? 'More options' : 'Mais opções')}
        style={{ background: 'transparent', border: 'none', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', padding: 0, width: 36, height: 44, margin: '-6px -8px -6px -4px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: showDetails ? 'rotate(180deg)' : 'none', transition: 'transform 320ms cubic-bezier(0.34, 1.4, 0.64, 1)' }}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {showDetails && (
        <div className="bill-row-details" style={{ flexBasis: '100%', minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingLeft: 30 }}>
        {showSplitToggle && (
          <div style={{ minWidth: 0 }}>
            <button type="button" onClick={openSplitEditor} aria-expanded={splitOpen}
              style={{ minHeight: 34, padding: '5px 8px', borderRadius: 5, border: '1px solid #252525', background: '#151515', color: bill.thirdPartyNames?.length || bill.thirdPartyShares?.length ? '#93c5fd' : '#9a9a9a', cursor: 'pointer', font: 'inherit', fontSize: 10 }}>
              {bill.thirdPartyNames?.length || bill.thirdPartyShares?.length ? splitLabel.edit : splitLabel.add}
            </button>
            {splitOpen && (
              <div style={{ marginTop: 8, width: '100%', maxWidth: 420, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <SharedSplitEditor
                  totalCents={amountToCents(bill.amount)}
                  names={splitNames}
                  shares={splitShares}
                  splitMode={splitMode}
                  knownNames={knownThirdPartyNames}
                  onChange={(names, shares, mode) => {
                    setSplitNames(names);
                    setSplitShares(shares);
                    if (mode) setSplitMode(mode);
                  }}
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" onClick={saveSplit} disabled={!splitIsValid}
                    style={{ minHeight: 36, padding: '6px 10px', borderRadius: 5, border: '1px solid #234', background: splitIsValid ? '#111520' : '#151515', color: splitIsValid ? '#93c5fd' : '#666', cursor: splitIsValid ? 'pointer' : 'not-allowed', font: 'inherit', fontSize: 10 }}>
                    {splitLabel.save}
                  </button>
                  {bill.thirdPartyNames?.length || bill.thirdPartyShares?.length ? (
                    <button type="button" onClick={() => { onSave({ ...bill, thirdPartyNames: undefined, thirdPartyShares: undefined, thirdPartySplitMode: undefined }); setSplitOpen(false); }}
                      style={{ minHeight: 36, padding: '6px 10px', borderRadius: 5, border: '1px solid #252525', background: '#151515', color: '#b0b0b0', cursor: 'pointer', font: 'inherit', fontSize: 10 }}>
                      {splitLabel.remove}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => setSplitOpen(false)}
                    style={{ minHeight: 36, padding: '6px 10px', borderRadius: 5, border: '1px solid #252525', background: '#151515', color: '#b0b0b0', cursor: 'pointer', font: 'inherit', fontSize: 10 }}>
                    {splitLabel.cancel}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {onCalendarReminder && !bill.isPaid && (
          <div>
            <CalendarReminderButton added={Boolean(bill.calendarEventId)} loading={calendarReminderLoading} onClick={onCalendarReminder} />
          </div>
        )}
      <button type="button"
        onClick={onDelete}
        aria-label={t('deleteBill')}
        title={t('deleteBill')}
        style={{ marginLeft: 'auto', background: 'transparent', border: 'none', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', padding: 0, width: 44, height: 44, fontSize: 12, transition: 'color 0.15s', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = '#ef4444'; }}
        onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = '#8b8b8b'; }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
        </svg>
      </button>
        </div>
      )}
      {editError && <div role="alert" style={{ flexBasis: '100%', color: '#f87171', fontSize: 11 }}>{editError}</div>}

      {/* Deletar — ícone sempre visível e alvo de 44px: invisível só no hover
          quebrava o uso por toque e o botão não tinha nome acessível. */}
    </div>
  );
};
