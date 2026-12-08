// A abertura completa roda só na primeira vez do dia; nas outras o app abre direto.
export const OPENING_SEEN_KEY = 'financa_opening_seen_v1';

function todayKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Diz se a abertura deve aparecer agora e já marca o dia como visto. Sem armazenamento, mostra. */
export function shouldShowOpening(now = new Date()): boolean {
  const today = todayKey(now);
  try {
    if (window.localStorage.getItem(OPENING_SEEN_KEY) === today) return false;
    window.localStorage.setItem(OPENING_SEEN_KEY, today);
  } catch {
    // Navegação privada ou armazenamento bloqueado: segue mostrando, como antes.
  }
  return true;
}
