import { useEffect, useRef, useState } from 'react';

interface Props {
  /** Texto já formatado (ex.: "R$ 1.750,30"). Só os dígitos rolam; o resto aparece direto. */
  value: string;
  className?: string;
  /** Duração do giro de cada dígito, em ms. */
  duration?: number;
  /** Rola a partir do zero na primeira pintura. Sem isso, só rola quando o valor muda. */
  rollOnMount?: boolean;
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Contador estilo odômetro: cada dígito é uma fita 0–9 que desliza até o valor. Na primeira
 * pintura os dígitos partem do zero; nas trocas seguintes giram do valor anterior para o novo.
 * O texto completo fica em aria-label, então leitores de tela não ouvem a fita.
 */
export function RollingNumber({ value, className, duration = 900, rollOnMount = false }: Props) {
  const [armed, setArmed] = useState(() => !rollOnMount || prefersReducedMotion());
  const frame = useRef(0);

  useEffect(() => {
    if (armed) return;
    // Dois frames: o primeiro pinta tudo no zero, o segundo dispara a transição.
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => setArmed(true));
    });
    return () => cancelAnimationFrame(frame.current);
  }, [armed]);

  const chars = Array.from(value);
  const digitCount = chars.filter((c) => c >= '0' && c <= '9').length;
  let digitIndex = 0;

  return (
    <span className={`rolling-number${className ? ` ${className}` : ''}`} aria-label={value} role="img">
      {chars.map((char, index) => {
        if (char < '0' || char > '9') {
          return <span key={`s${index}`} className="rolling-static" aria-hidden="true">{char}</span>;
        }
        const position = digitIndex++;
        const target = armed ? Number(char) : 0;
        // Da direita para a esquerda: os centavos param primeiro, como num contador mecânico.
        const delay = (digitCount - position - 1) * 45;
        return (
          <span key={`d${digitCount - position}`} className="rolling-digit" aria-hidden="true">
            <span
              className="rolling-strip"
              style={{
                transform: `translate3d(0, ${-target * 10}%, 0)`,
                transitionDuration: `${duration}ms`,
                transitionDelay: `${delay}ms`,
              }}
            >
              {DIGITS.map((digit) => <span key={digit}>{digit}</span>)}
            </span>
            <span className="rolling-sizer">{char}</span>
          </span>
        );
      })}
    </span>
  );
}
