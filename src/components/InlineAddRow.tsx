import React, { useState, useRef, useEffect } from 'react';
import {
  type Bill,
  type CategoryId,
  type BillType,
  BILL_TYPE_LABELS,
} from '../types';
import { CategorySelect } from './CategorySelect';
import { usePreferences } from '../i18n';

interface Props {
  monthName: string;
  onSave: (bill: Bill) => void;
  onCancel: () => void;
  defaultType?: BillType;
}

function uuid(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const fieldStyle: React.CSSProperties = {
  background: '#0e0e0e',
  border: '1px solid #222',
  borderRadius: 6,
  color: '#e0e0e0',
  padding: '6px 10px',
  fontSize: 13,
  outline: 'none',
  fontFamily: 'inherit',
};

export const InlineAddRow: React.FC<Props> = ({ monthName, onSave, onCancel, defaultType = 'mensal' }) => {
  const { parseAmount, currencySymbol, categoryColor, typeLabel, t, locale } = usePreferences();
  const [purchaseDate, setPurchaseDate] = useState('');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDay, setDueDay] = useState('1');
  const [category, setCategory] = useState<CategoryId>('outros');
  const [type, setType] = useState<BillType>(defaultType);
  // Parcela já nasce no cartão; nas demais o chip deixa vincular na hora de criar, sem editar depois.
  const [onCard, setOnCard] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => { nameRef.current?.focus(); }, []);

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) { nameRef.current?.focus(); return; }
    onSave({
      id: uuid(),
      name: trimmed,
      category,
      amount: parseAmount(amount),
      dueDay: Math.max(1, Math.min(31, parseInt(dueDay) || 1)),
      type,
      isPaid: false,
      month: monthName,
      note: '',
      isOnCreditCard: onCard || undefined,
      purchaseDate: type === 'variavel' ? purchaseDate || undefined : undefined,
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSave();
    if (e.key === 'Escape') onCancel();
  };

  return (
    <div className="theme-inline-row" style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#111', border: '1px dashed #2a2a2a', borderRadius: 10, padding: '10px 12px', flexWrap: 'wrap' }}>
      <div style={{ width: 8, height: 8, borderRadius: '50%', background: categoryColor(category), flexShrink: 0, opacity: 0.8 }} />
      <input ref={nameRef} placeholder="Nome da conta..." value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} style={{ ...fieldStyle, flex: '1 1 140px', minWidth: 120 }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
        <span style={{ fontSize: 11, color: '#8b8b8b' }}>{currencySymbol}</span>
        <input inputMode="decimal" pattern="[0-9.,]*" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))} onKeyDown={onKeyDown} style={{ ...fieldStyle, width: 90 }} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
        <span style={{ fontSize: 11, color: '#8b8b8b' }}>{t('dayPlaceholder')}</span>
        <input inputMode="numeric" pattern="[0-9]*" value={dueDay} onChange={(e) => setDueDay(e.target.value.replace(/[^0-9]/g, ''))} onKeyDown={onKeyDown} style={{ ...fieldStyle, width: 48 }} />
      </div>
      {type === 'variavel' && <label style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', fontSize: 11, color: '#8b8b8b' }}>
        {locale === 'en' ? 'Purchase date (optional)' : 'Data da compra (opcional)'}
        <input type="date" value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} style={{ ...fieldStyle, minHeight: 44 }} />
      </label>}
      <CategorySelect value={category} ariaLabel={t('category')} onChange={setCategory} style={{ ...fieldStyle, minWidth: 100 }} />
      <select value={type} onChange={(e) => setType(e.target.value as BillType)} style={{ ...fieldStyle, minWidth: 90 }}>
        {(Object.keys(BILL_TYPE_LABELS) as BillType[]).map((billType) => (
          <option key={billType} value={billType}>{typeLabel(billType)}</option>
        ))}
      </select>
      {type !== 'parcela' && (
        <button
          type="button"
          aria-pressed={onCard}
          className="inline-add-card-toggle"
          onClick={() => setOnCard((prev) => !prev)}
          title={onCard ? t('linkedToCardTitle') : t('linkToCardTitle')}
          style={{ ...fieldStyle, width: 'auto', padding: '6px 10px', fontSize: 12, fontWeight: 600, color: onCard ? '#60a5fa' : '#8b8b8b', background: onCard ? '#111520' : '#0e0e0e', borderColor: onCard ? '#1e2a3e' : '#222', cursor: 'pointer' }}
        >
          {onCard ? t('cardLinkedLabel') : t('cardLinkLabel')}
        </button>
      )}
      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
        <button type="button" onClick={handleSave} style={{ background: '#3b82f6', border: 'none', borderRadius: 6, color: '#fff', cursor: 'pointer', padding: '6px 14px', fontSize: 12, fontWeight: 600 }}>{t('save')}</button>
        <button type="button" onClick={onCancel} aria-label={t('cancel')} title={t('cancel')} style={{ background: 'transparent', border: '1px solid #222', borderRadius: 6, color: '#9a9a9a', cursor: 'pointer', padding: '6px 10px', fontSize: 12 }}>×</button>
      </div>
    </div>
  );
};
