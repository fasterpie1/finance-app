import { type CSSProperties } from 'react';

interface Props {
  title: string;
  /** Valor já formatado (ex.: "R$ 412,30"). */
  total?: string;
  totalLabel?: string;
  lines?: string[];
  note?: string;
  fullScreen?: boolean;
}

/** Card de confirmação que entra com a onda verde: visto desenhado, título, total e detalhes. */
export function SavedWave({ title, total, totalLabel, lines, note, fullScreen = false }: Props) {
  const fullscreenStyle: CSSProperties | undefined = fullScreen
    ? { position: 'fixed', inset: 0, zIndex: 260, display: 'grid', placeItems: 'center', margin: 0, borderRadius: 0 }
    : undefined;
  const bodyStyle: CSSProperties | undefined = fullScreen
    ? { width: '100%', height: '100%', boxSizing: 'border-box', justifyContent: 'center', padding: 24, border: 0, borderRadius: 0 }
    : undefined;

  return (
    <div className={`chat-saved-wave${fullScreen ? ' chat-saved-wave-fullscreen' : ''}`} role="status" style={fullscreenStyle}>
      <div className="chat-saved-wave-body" style={bodyStyle}>
        <svg className="chat-saved-wave-check" width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="20" r="18" fill="rgba(16,185,129,.14)" stroke="#34d399" strokeWidth="1.6" />
          <path d="M12.5 20.5 L18 26 L28 15" fill="none" stroke="#34d399" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
        </svg>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="chat-saved-wave-title">{title}</div>
          {total && (
            <div className="chat-saved-wave-total">
              <strong>{total}</strong>{totalLabel ? <span> {totalLabel}</span> : null}
            </div>
          )}
          {lines && lines.length > 0 && <ul className="chat-saved-wave-lines">{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>}
          {note && <div className="chat-saved-wave-note">{note}</div>}
        </div>
      </div>
      <span className="chat-saved-wave-ring" aria-hidden="true" />
      <span className="chat-saved-wave-ring is-echo" aria-hidden="true" />
    </div>
  );
}
