import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { safeSetItem } from '../services/safeStorage';

export interface SpendingSlide {
  id: string;
  label: string;
  content: ReactNode;
}

interface Props {
  slides: SpendingSlide[];
  storageKey: string;
  ariaLabel: string;
  swipeHint: string;
}

function loadIndex(key: string, slides: SpendingSlide[]) {
  try {
    const saved = localStorage.getItem(key);
    const index = slides.findIndex((slide) => slide.id === saved);
    return index >= 0 ? index : 0;
  } catch {
    return 0;
  }
}

/**
 * Visualizações em cards que deslizam para o lado (scroll-snap nativo, sem biblioteca).
 * A altura acompanha o card ativo, então um card curto não deixa espaço vazio e um card que
 * cresce (calendário completo, detalhes de um dia) empurra a página com suavidade.
 * Cards fora da tela ficam inertes: o Tab e o leitor de tela só chegam ao card visível.
 */
export function SpendingCarousel({ slides, storageKey, ariaLabel, swipeHint }: Props) {
  const id = useId();
  const [active, setActive] = useState(() => loadIndex(storageKey, slides));
  const [height, setHeight] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const programmatic = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Começa no card salvo, sem animação.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (track && active > 0) track.scrollLeft = active * track.clientWidth;
    // Só na montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    safeSetItem(storageKey, slides[active]?.id ?? '');
  }, [active, slides, storageKey]);

  // Altura do trilho = altura do card ativo, atualizada quando o conteúdo dele muda.
  useLayoutEffect(() => {
    const slide = slideRefs.current[active];
    if (!slide) return;
    const update = () => setHeight(slide.offsetHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(slide);
    return () => observer.disconnect();
  }, [active]);

  const goTo = useCallback((index: number) => {
    const track = trackRef.current;
    if (!track) return;
    programmatic.current = true;
    setActive(index);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({ left: index * track.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => { programmatic.current = false; }, 600);
  }, []);

  useEffect(() => () => { if (settleTimer.current) clearTimeout(settleTimer.current); }, []);

  const onScroll = () => {
    if (programmatic.current) return;
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    const index = Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / track.clientWidth)));
    if (index !== active) setActive(index);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next = event.key === 'ArrowRight' ? Math.min(slides.length - 1, active + 1) : Math.max(0, active - 1);
    goTo(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };

  return (
    <div className="spending-carousel" aria-roledescription="carrossel" aria-label={ariaLabel}>
      <div className="spending-carousel-nav" role="tablist" aria-label={ariaLabel} onKeyDown={onKeyDown} style={{ '--tabs': slides.length, '--active': active } as CSSProperties}>
        <span className="spending-carousel-pill" aria-hidden="true" />
        {slides.map((slide, index) => (
          <button
            key={slide.id}
            id={`${id}-tab-${index}`}
            type="button"
            role="tab"
            aria-selected={index === active}
            aria-controls={`${id}-panel-${index}`}
            tabIndex={index === active ? 0 : -1}
            className="spending-carousel-tab"
            onClick={() => goTo(index)}
          >
            {slide.label}
          </button>
        ))}
      </div>
      <div className="spending-carousel-dots" aria-hidden="true">
        {slides.map((slide, index) => <span key={slide.id} className={index === active ? 'is-active' : undefined} />)}
      </div>
      <div
        ref={trackRef}
        className="spending-carousel-track"
        onScroll={onScroll}
        style={height != null ? { height } : undefined}
      >
        {slides.map((slide, index) => (
          <div
            key={slide.id}
            id={`${id}-panel-${index}`}
            ref={(element) => { slideRefs.current[index] = element; }}
            className="spending-carousel-slide"
            role="tabpanel"
            aria-labelledby={`${id}-tab-${index}`}
            aria-hidden={index !== active}
            inert={index !== active}
          >
            {slide.content}
          </div>
        ))}
      </div>
      <p className="spending-carousel-hint">{swipeHint}</p>
    </div>
  );
}
