import { useLayoutEffect, useState, type RefObject } from 'react';
import { Liquid } from 'liquid-gooey';

interface Props {
  navRef: RefObject<HTMLElement | null>;
  activeKey: string;
  theme: 'dark' | 'light';
}

/** Destaque da aba ativa que escorre como gota até a aba nova (efeito "move" da liquid-gooey). */
export function LiquidNavIndicator({ navRef, activeKey, theme }: Props) {
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const active = nav.querySelector<HTMLElement>('button.is-active:not(.gooey-fab-core):not(.gooey-fab-action)');
      if (!active) { setRect(null); return; }
      setRect({ x: active.offsetLeft, y: active.offsetTop, w: active.offsetWidth, h: active.offsetHeight });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [navRef, activeKey]);

  const fill = theme === 'light' ? '#e6e9ef' : '#1d1d1d';

  return (
    <Liquid fill={fill} blur={6} contrast={18} className="liquid-nav-indicator" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
      <Liquid.Item effect="move" move={{ stretch: 0.6, trail: 0.35 }}>
        <div
          className="liquid-nav-pill"
          style={{
            position: 'absolute',
            left: 0,
            top: rect?.y ?? 0,
            width: rect?.w ?? 0,
            height: rect?.h ?? 0,
            borderRadius: 14,
            opacity: rect ? 1 : 0,
            transform: `translateX(${rect?.x ?? 0}px)`,
          }}
        />
      </Liquid.Item>
    </Liquid>
  );
}
