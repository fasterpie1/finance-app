import { isValidElement, type ChangeEvent, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThirdPartyShare } from '../types';
import { SharedSplitEditor } from './SharedSplitEditor';

const hooks = vi.hoisted(() => ({ index: 0, values: [] as unknown[] }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useId: () => 'split-editor-test',
    useState: <T,>(initial: T | (() => T)) => {
      const index = hooks.index++;
      if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [hooks.values[index] as T, (next: T | ((previous: T) => T)) => {
        hooks.values[index] = typeof next === 'function'
          ? (next as (previous: T) => T)(hooks.values[index] as T)
          : next;
      }] as const;
    },
  };
});

vi.mock('../i18n', () => ({
  usePreferences: () => ({
    locale: 'pt-BR',
    formatMoney: (amount: number) => `R$ ${amount.toFixed(2).replace('.', ',')}`,
    parseAmount: (value: string) => {
      const normalized = value.includes(',')
        ? value.replace(/\./g, '').replace(',', '.')
        : value;
      const amount = Number.parseFloat(normalized);
      return Number.isFinite(amount) ? amount : 0;
    },
  }),
}));

type Props = {
  totalCents: number;
  names: string[];
  shares?: ThirdPartyShare[];
  splitMode?: 'equal' | 'custom';
  onChange: (names: string[], shares?: ThirdPartyShare[], mode?: 'equal' | 'custom') => void;
};
type ElementProps = {
  children?: ReactNode;
  type?: string;
  id?: string;
  value?: string;
  'aria-label'?: string;
  onClick?: () => void;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
};
type Element = ReactElement<ElementProps>;

function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<ElementProps>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return isValidElement<ElementProps>(node) ? textOf(node.props.children) : '';
}

function editor(initial: Omit<Props, 'onChange'>) {
  let props: Props;
  const onChange = vi.fn<Props['onChange']>((names, shares, mode) => {
    props = { ...props, names, shares, splitMode: mode ?? props.splitMode };
  });
  props = { ...initial, onChange };
  let tree: ReactNode;
  const render = () => {
    hooks.index = 0;
    tree = SharedSplitEditor(props);
  };
  const find = (predicate: (element: Element) => boolean) => {
    const matches = elements(tree).filter(predicate);
    expect(matches).toHaveLength(1);
    return matches[0];
  };
  const button = (label: string) => find((element) => (
    element.type === 'button' && textOf(element.props.children) === label
  ));
  const input = (label: string) => find((element) => (
    element.type === 'input' && element.props['aria-label'] === label
  ));
  const changeInput = (label: string, value: string) => {
    input(label).props.onChange!({ target: { value } } as ChangeEvent<HTMLInputElement>);
    render();
  };
  const changeUnit = (value: 'amount' | 'percent') => {
    find((element) => element.type === 'select').props.onChange!({ target: { value } } as ChangeEvent<HTMLInputElement>);
    render();
  };
  render();
  return { button, input, changeInput, changeUnit, render, onChange, text: () => textOf(tree) };
}

beforeEach(() => {
  hooks.index = 0;
  hooks.values = [];
});

describe('SharedSplitEditor interactions', () => {
  it('updates the custom share in cents, supports percentage input, and leaves the exact remainder to the titular', () => {
    const view = editor({ totalCents: 1234, names: ['Pessoa Fictícia'] });
    view.button('Personalizar').props.onClick!();
    view.render();
    expect(view.onChange).toHaveBeenLastCalledWith(
      ['Pessoa Fictícia'],
      [{ personName: 'Pessoa Fictícia', amountCents: 617 }],
      'custom',
    );

    view.changeInput('Valor — Pessoa Fictícia', '3,00');
    expect(view.onChange).toHaveBeenLastCalledWith(
      ['Pessoa Fictícia'],
      [{ personName: 'Pessoa Fictícia', amountCents: 300 }],
      'custom',
    );
    expect(view.text()).toContain('R$ 3,00');
    expect(view.text()).toContain('R$ 9,34');

    view.changeUnit('percent');
    view.changeInput('Percentual — Pessoa Fictícia', '25');
    expect(view.onChange).toHaveBeenLastCalledWith(
      ['Pessoa Fictícia'],
      [{ personName: 'Pessoa Fictícia', amountCents: 308 }],
      'custom',
    );
    expect(view.text()).toContain('R$ 3,08');
    expect(view.text()).toContain('R$ 9,26');
  });

  it('does not publish an invalid over-total share', () => {
    const view = editor({ totalCents: 1234, names: ['Pessoa Fictícia'] });
    view.button('Personalizar').props.onClick!();
    view.render();
    const validCalls = view.onChange.mock.calls.length;
    view.changeInput('Valor — Pessoa Fictícia', '12,35');
    expect(view.onChange).toHaveBeenCalledTimes(validCalls);
    expect(view.text()).toContain('Cada parte deve ser positiva e a soma não pode passar do valor da compra.');
    expect(view.text()).not.toContain('Sua parte');
  });
});
