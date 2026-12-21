import { useId, useState, type CSSProperties } from 'react';
import type { ThirdPartyShare, ThirdPartySplitMode } from '../types';
import { usePreferences } from '../i18n';
import {
  isValidThirdPartyAllocation,
  isValidThirdPartyNames,
  splitAmountByPercentages,
  splitAmountByShares,
  splitAmountEqually,
} from '../services/cardTransactions';

interface Props {
  totalCents: number;
  names: string[];
  shares?: ThirdPartyShare[];
  splitMode?: ThirdPartySplitMode;
  knownNames?: string[];
  onChange: (names: string[], shares?: ThirdPartyShare[], mode?: ThirdPartySplitMode) => void;
}

const fieldStyle: CSSProperties = {
  minHeight: 40,
  minWidth: 0,
  flex: '1 1 160px',
  boxSizing: 'border-box',
  padding: '8px 10px',
  borderRadius: 6,
  border: '1px solid #2a2a2a',
  background: '#0e0e0e',
  color: '#e0e0e0',
  font: 'inherit',
};

function formatDraft(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(value);
}

function amountDraftsFor(
  totalCents: number,
  names: string[],
  shares: ThirdPartyShare[] | undefined,
  locale: string,
): string[] {
  const initialShares = shares ?? splitAmountEqually(totalCents, names).thirdPartyShares;
  return names.map((name, index) => {
    const share = initialShares.find((item) => item.personName.toLocaleLowerCase() === name.trim().toLocaleLowerCase())
      ?? initialShares[index];
    return formatDraft((share?.amountCents ?? 0) / 100, locale);
  });
}

export function SharedSplitEditor({ totalCents, names, shares, splitMode = 'equal', knownNames = [], onChange }: Props) {
  const { locale, formatMoney, parseAmount } = usePreferences();
  const id = useId();
  const [unit, setUnit] = useState<'amount' | 'percent'>('amount');
  const [drafts, setDrafts] = useState(() => amountDraftsFor(totalCents, names, splitMode === 'custom' ? shares : undefined, locale));
  const text = locale === 'en'
    ? {
      title: 'Split including you',
      you: 'Your share',
      person: 'Person',
      amount: 'Amount',
      percent: 'Percent',
      equal: 'Equal split',
      custom: 'Custom split',
      add: 'Add person',
      remove: 'Remove',
      duplicate: 'Enter a valid, distinct name for each person.',
      customInvalid: 'Each share must be positive and the total cannot exceed the purchase amount.',
      percentInvalid: 'Use positive percentages that add up to no more than 100%.',
      totalInvalid: 'Enter a total greater than zero to customize the split.',
    }
    : {
      title: 'Rateio incluindo você',
      you: 'Sua parte',
      person: 'Pessoa',
      amount: 'Valor',
      percent: 'Percentual',
      equal: 'Dividir igualmente',
      custom: 'Personalizar',
      add: 'Adicionar pessoa',
      remove: 'Remover',
      duplicate: 'Informe um nome válido e diferente para cada pessoa.',
      customInvalid: 'Cada parte deve ser positiva e a soma não pode passar do valor da compra.',
      percentInvalid: 'Use percentuais positivos cuja soma não ultrapasse 100%.',
      totalInvalid: 'Informe um total maior que zero para personalizar o rateio.',
    };
  const displayedNames = names.length > 0 ? names : [''];
  const customMode = splitMode === 'custom';
  const validNames = isValidThirdPartyNames(displayedNames);
  const amountsCents = drafts.map((draft) => Math.round(parseAmount(draft) * 100));
  const percentagesHundredths = drafts.map((draft) => Math.round(parseAmount(draft) * 100));
  const allocation = !validNames
    ? undefined
    : customMode
      ? unit === 'amount'
        ? splitAmountByShares(totalCents, displayedNames, amountsCents)
        : splitAmountByPercentages(totalCents, displayedNames, percentagesHundredths)
      : splitAmountEqually(totalCents, displayedNames);
  const validCustomAllocation = !customMode || (
    allocation !== undefined
    && isValidThirdPartyAllocation(totalCents, displayedNames, allocation.thirdPartyShares)
  );
  // Antes de digitar qualquer nome não há erro a mostrar: o aviso vermelho aparecia ao abrir.
  const anyNameTyped = displayedNames.some((personName) => personName.trim().length > 0);
  const inputError = !validNames
    ? anyNameTyped ? text.duplicate : ''
    : customMode && !validCustomAllocation
      ? totalCents <= 0 ? text.totalInvalid : unit === 'percent' ? text.percentInvalid : text.customInvalid
      : '';
  const participantCount = displayedNames.length + 1;
  const datalistId = `shared-split-people-${id}`;

  const draftSharesFor = (nextNames: string[], nextDrafts: string[], nextUnit = unit): ThirdPartyShare[] => (
    nextNames.map((personName, index) => {
      const value = parseAmount(nextDrafts[index] ?? '');
      const amountCents = nextUnit === 'amount'
        ? Math.round(value * 100)
        : Number.isFinite(value) && value > 0 && value <= 100
          ? Number((BigInt(Math.max(0, totalCents)) * BigInt(Math.round(value * 100))) / 10000n)
          : 0;
      return { personName: personName.trim(), amountCents };
    })
  );

  const buildCustomAllocation = (nextNames: string[], nextDrafts: string[], nextUnit = unit) => {
    if (!isValidThirdPartyNames(nextNames) || totalCents <= 0) return undefined;
    const values = nextDrafts.map((draft) => Math.round(parseAmount(draft) * 100));
    if (nextUnit === 'amount') return splitAmountByShares(totalCents, nextNames, values);
    return splitAmountByPercentages(totalCents, nextNames, values);
  };

  const publishNames = (nextNames: string[], nextDrafts: string[]) => {
    if (!customMode) {
      onChange(nextNames, undefined, 'equal');
      return;
    }
    onChange(nextNames, buildCustomAllocation(nextNames, nextDrafts)?.thirdPartyShares
      ?? draftSharesFor(nextNames, nextDrafts), 'custom');
  };

  const changeName = (index: number, value: string) => {
    const nextNames = displayedNames.map((name, current) => current === index ? value : name);
    const nextDrafts = [...drafts];
    setDrafts(nextDrafts);
    publishNames(nextNames, nextDrafts);
  };

  const changeDraft = (index: number, value: string) => {
    const nextDrafts = displayedNames.map((_, current) => current === index ? value : drafts[current] ?? '');
    setDrafts(nextDrafts);
    if (unit === 'amount') {
      const nextAllocation = buildCustomAllocation(displayedNames, nextDrafts);
      if (nextAllocation) onChange(displayedNames, nextAllocation.thirdPartyShares, 'custom');
      return;
    }
    const basisPoints = nextDrafts.map((draft) => Math.round(parseAmount(draft) * 100));
    const nextAllocation = isValidThirdPartyNames(displayedNames)
      ? splitAmountByPercentages(totalCents, displayedNames, basisPoints)
      : undefined;
    if (nextAllocation) onChange(displayedNames, nextAllocation.thirdPartyShares, 'custom');
  };

  const changeUnit = (nextUnit: 'amount' | 'percent') => {
    if (nextUnit === unit) return;
    const currentAllocation = customMode
      ? unit === 'amount'
        ? splitAmountByShares(totalCents, displayedNames, amountsCents)
        : splitAmountByPercentages(totalCents, displayedNames, percentagesHundredths)
      : splitAmountEqually(totalCents, displayedNames);
    if (!currentAllocation) return;
    const nextDrafts = currentAllocation.thirdPartyShares.map((share) => (
      nextUnit === 'amount'
        ? formatDraft(share.amountCents / 100, locale)
        : formatDraft(totalCents > 0 ? share.amountCents / totalCents * 100 : 0, locale)
    ));
    setDrafts(nextDrafts);
    setUnit(nextUnit);
    if (customMode) {
      const nextAllocation = nextUnit === 'amount'
        ? splitAmountByShares(totalCents, displayedNames, nextDrafts.map((draft) => Math.round(parseAmount(draft) * 100)))
        : splitAmountByPercentages(totalCents, displayedNames, nextDrafts.map((draft) => Math.round(parseAmount(draft) * 100)));
      if (nextAllocation) onChange(displayedNames, nextAllocation.thirdPartyShares, 'custom');
    }
  };

  const toggleCustom = () => {
    if (customMode) {
      setUnit('amount');
      setDrafts(amountDraftsFor(totalCents, displayedNames, undefined, locale));
      onChange(displayedNames, undefined, 'equal');
      return;
    }
    if (!validNames || totalCents <= 0) return;
    const equalShares = splitAmountEqually(totalCents, displayedNames).thirdPartyShares;
    const nextDrafts = equalShares.map((share) => formatDraft(share.amountCents / 100, locale));
    setDrafts(nextDrafts);
    setUnit('amount');
    onChange(displayedNames, equalShares, 'custom');
  };

  const addPerson = () => {
    const nextNames = [...displayedNames, ''];
    const nextDrafts = [...drafts, '0'];
    setDrafts(nextDrafts);
    publishNames(nextNames, nextDrafts);
  };

  const removePerson = (index: number) => {
    const nextNames = displayedNames.filter((_, current) => current !== index);
    const nextDrafts = drafts.filter((_, current) => current !== index);
    setDrafts(nextDrafts);
    publishNames(nextNames, nextDrafts);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 11, color: '#9a9a9a' }}>
          {text.title} · {participantCount} {locale === 'en' ? 'parts' : 'partes'}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" aria-pressed={!customMode} onClick={() => customMode && toggleCustom()}
            style={{ minHeight: 34, padding: '5px 8px', borderRadius: 5, border: '1px solid #2a2a2a', background: customMode ? '#151515' : '#111520', color: customMode ? '#aaa' : '#93c5fd', cursor: 'pointer', font: 'inherit', fontSize: 10 }}>
            {text.equal}
          </button>
          <button type="button" aria-pressed={customMode} onClick={() => !customMode && toggleCustom()}
            style={{ minHeight: 34, padding: '5px 8px', borderRadius: 5, border: '1px solid #2a2a2a', background: customMode ? '#111520' : '#151515', color: customMode ? '#93c5fd' : '#aaa', cursor: validNames && totalCents > 0 ? 'pointer' : 'not-allowed', font: 'inherit', fontSize: 10 }}>
            {text.custom}
          </button>
        </div>
      </div>
      {knownNames.length > 0 && (
        <datalist id={datalistId}>
          {knownNames.map((name) => <option key={name.toLocaleLowerCase()} value={name} />)}
        </datalist>
      )}
      {displayedNames.map((name, index) => (
        <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label htmlFor={`${id}-person-${index}`} style={{ fontSize: 11, color: '#a3a3a3' }}>
            {text.person} {index + 1}
          </label>
          <input
            id={`${id}-person-${index}`}
            list={knownNames.length > 0 ? datalistId : undefined}
            value={name}
            maxLength={120}
            onChange={(event) => changeName(index, event.target.value)}
            placeholder={locale === 'en' ? 'Person name' : 'Nome da pessoa'}
            style={fieldStyle}
          />
          {customMode && (
            <input
              aria-label={`${unit === 'amount' ? text.amount : text.percent} — ${name || `${text.person} ${index + 1}`}`}
              inputMode="decimal"
              value={drafts[index] ?? ''}
              onChange={(event) => changeDraft(index, event.target.value.replace(/[^\d.,]/g, ''))}
              style={{ ...fieldStyle, flex: '1 1 112px', maxWidth: 140 }}
            />
          )}
          {displayedNames.length > 1 && (
            <button type="button" onClick={() => removePerson(index)}
              aria-label={`${text.remove} ${text.person.toLowerCase()} ${index + 1}`}
              style={{ minHeight: 40, padding: '8px 10px', borderRadius: 6, border: '1px solid #2a2a2a', background: '#151515', color: '#aaa', cursor: 'pointer' }}>
              {text.remove}
            </button>
          )}
          {allocation && (
            <span style={{ flex: '0 0 auto', color: '#d4d4d4', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
              {unit === 'percent' && customMode ? `${formatDraft(allocation.thirdPartyShares[index].amountCents / Math.max(1, totalCents) * 100, locale)}% · ` : ''}
              {formatMoney(allocation.thirdPartyShares[index].amountCents / 100)}
            </span>
          )}
        </div>
      ))}
      {unit === 'percent' && customMode && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#9a9a9a', fontSize: 11 }}>
          {locale === 'en' ? 'Enter third-party share as' : 'Informar a parte dos terceiros em'}
          <select value={unit} onChange={(event) => changeUnit(event.target.value as 'amount' | 'percent')} style={{ ...fieldStyle, flex: '0 0 auto', minHeight: 34, padding: '5px 8px', fontSize: 11 }}>
            <option value="amount">{text.amount}</option>
            <option value="percent">{text.percent}</option>
          </select>
        </label>
      )}
      {customMode && unit === 'amount' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#9a9a9a', fontSize: 11 }}>
          {locale === 'en' ? 'Enter third-party share as' : 'Informar a parte dos terceiros em'}
          <select value={unit} onChange={(event) => changeUnit(event.target.value as 'amount' | 'percent')} style={{ ...fieldStyle, flex: '0 0 auto', minHeight: 34, padding: '5px 8px', fontSize: 11 }}>
            <option value="amount">{text.amount}</option>
            <option value="percent">{text.percent}</option>
          </select>
        </label>
      )}
      {inputError && <div role="alert" style={{ fontSize: 11, color: '#f87171' }}>{inputError}</div>}
      {allocation && (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: '#93c5fd', fontSize: 12 }}>
          <span>{text.you}</span>
          <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(allocation.personalAmountCents / 100)}</strong>
        </div>
      )}
      <button type="button" onClick={addPerson}
        style={{ alignSelf: 'flex-start', minHeight: 38, padding: '7px 10px', borderRadius: 6, border: '1px solid #2a2a2a', background: '#151515', color: '#c4c4c4', cursor: 'pointer', font: 'inherit', fontSize: 11 }}>
        + {text.add}
      </button>
    </div>
  );
}
