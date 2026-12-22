import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Liquid } from 'liquid-gooey';

export interface GooeyFabAction {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  actions: GooeyFabAction[];
  theme: 'dark' | 'light';
  label: string;
  closeLabel: string;
}

// Posições das ações em leque acima do botão (px, relativas ao centro do "+").
// Quatro ações em arco: Compra manual, Fatura ou Pix, Investir e Pedir à IA.
const SPREAD = [
  { x: -124, y: -92 },
  { x: -46, y: -158 },
  { x: 46, y: -158 },
  { x: 124, y: -92 },
];
const COMPACT_SPREAD = [
  { x: -132, y: -96 },
  { x: -48, y: -136 },
  { x: 48, y: -136 },
  { x: 132, y: -96 },
];

const GROUP_W = 340;
const GROUP_H = 230;
const FAB = 60;
const ACTION = 56;

/**
 * Botão "+" líquido: ao abrir, as ações saem dele como gotas e se separam; ao fechar, voltam e se fundem.
 * A superfície líquida é desenhada pela liquid-gooey (filtro SVG que funciona no Safari); ícones e textos
 * ficam fora do filtro e continuam nítidos.
 */
export function GooeyFab({ open, onOpenChange, triggerRef, actions, theme, label, closeLabel }: Props) {
  const fill = theme === 'light' ? '#151515' : '#f0f0f0';
  const ink = theme === 'light' ? '#ffffff' : '#0a0a0a';
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && (window.visualViewport?.height ?? window.innerHeight) < 440);

  useEffect(() => {
    const updateViewport = () => setCompact((window.visualViewport?.height ?? window.innerHeight) < 440);
    window.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      triggerRef.current?.focus();
      onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange, triggerRef]);

  const centerLeft = GROUP_W / 2;
  const centerTop = GROUP_H - FAB / 2 - 10;
  const spread = compact ? COMPACT_SPREAD : SPREAD;

  return (
    <div className={`gooey-fab${open ? ' is-open' : ''}`} style={{ position: 'relative', flex: `0 0 ${FAB}px`, width: FAB, height: FAB }}>
      <Liquid
        fill={fill}
        blur={5}
        contrast={16}
        shadow="0 5px 18px rgba(0,0,0,.24)"
        style={{ position: 'absolute', width: GROUP_W, height: GROUP_H, left: FAB / 2 - centerLeft, top: FAB / 2 - centerTop, pointerEvents: 'none' }}
      >
        {actions.slice(0, SPREAD.length).map((action, index) => (
          <Liquid.Item
            key={action.id}
            style={{ position: 'absolute', left: centerLeft - ACTION / 2, top: centerTop - ACTION / 2 }}
            x={open ? spread[index].x : 0}
            y={open ? spread[index].y : 0}
            transition="snappy"
            delay={open ? index * 24 : (SPREAD.length - 1 - index) * 15}
          >
            <button
              type="button"
              className="gooey-fab-action"
              aria-label={action.label}
              aria-hidden={!open}
              tabIndex={open ? 0 : -1}
              onClick={() => {
                triggerRef.current?.focus();
                onOpenChange(false);
                action.onSelect();
              }}
              style={{ width: ACTION, height: ACTION, color: ink, pointerEvents: open ? 'auto' : 'none' }}
            >
              <span className="gooey-fab-icon" aria-hidden="true">{action.icon}</span>
              <span className="gooey-fab-label" aria-hidden="true">{action.label}</span>
            </button>
          </Liquid.Item>
        ))}
        <Liquid.Item style={{ position: 'absolute', left: centerLeft - FAB / 2, top: centerTop - FAB / 2 }}>
          <button
            type="button"
            className="gooey-fab-core"
            ref={triggerRef}
            aria-expanded={open}
            aria-label={open ? closeLabel : label}
            title={open ? closeLabel : label}
            onClick={() => onOpenChange(!open)}
            style={{ width: FAB, height: FAB, color: ink, pointerEvents: 'auto' }}
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </Liquid.Item>
      </Liquid>
    </div>
  );
}
