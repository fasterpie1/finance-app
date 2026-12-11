/** Chave por navegador. A IA com ferramentas vale para todos; `?ia=antiga` desliga só neste navegador. */
export const AI_TOOLS_KEY = 'financa_ai_tools_v1';

/** Ligada por padrão. `?ia=antiga` desliga neste navegador e `?ia=nova` religa. */
export function isToolAnswersEnabled(search = typeof location === 'undefined' ? '' : location.search): boolean {
  try {
    const choice = new URLSearchParams(search).get('ia');
    if (choice === 'nova') window.localStorage.setItem(AI_TOOLS_KEY, '1');
    if (choice === 'antiga') window.localStorage.setItem(AI_TOOLS_KEY, '0');
    return window.localStorage.getItem(AI_TOOLS_KEY) !== '0';
  } catch {
    return true;
  }
}
