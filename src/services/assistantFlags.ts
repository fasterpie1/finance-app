/** Chave por navegador: a IA com ferramentas só liga onde alguém pediu, até ser aprovada para todos. */
export const AI_TOOLS_KEY = 'financa_ai_tools_v1';

/** `?ia=nova` liga neste navegador, `?ia=antiga` desliga; sem armazenamento, fica desligado. */
export function isToolAnswersEnabled(search = typeof location === 'undefined' ? '' : location.search): boolean {
  try {
    const choice = new URLSearchParams(search).get('ia');
    if (choice === 'nova') window.localStorage.setItem(AI_TOOLS_KEY, '1');
    if (choice === 'antiga') window.localStorage.removeItem(AI_TOOLS_KEY);
    return window.localStorage.getItem(AI_TOOLS_KEY) === '1';
  } catch {
    return false;
  }
}
