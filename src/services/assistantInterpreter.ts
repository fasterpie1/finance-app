import { monthLabel, resolveMonthRef, type AssistantUniverse } from './assistantContext';
import { getMonthStatus } from './assistantInsights';
import type { Intent, Route } from './assistantRouter';

/**
 * Intérprete: a IA só ENTENDE a pergunta e devolve uma linha de JSON (intenção, mês, categoria,
 * loja). Não recebe nenhum dado financeiro, então a chamada é curta (~600 tokens) e não tem como
 * inventar número: quem consulta e escreve a resposta é o app.
 */

export const INTERPRETER_MODEL = 'openai/gpt-oss-20b';

const INTENTS: Record<Intent | 'acao' | 'outra', string> = {
  resumo: 'quanto gastou no total no mês, quanto sobra, se vai conseguir guardar, meta de guardar, como está o mês',
  categorias: 'ranking: onde/em que mais gastou, quais categorias pesaram',
  lista: 'compras ou lançamentos de UMA categoria (ou as maiores compras do mês); "quanto gastei com transporte"',
  loja: 'compras num estabelecimento, loja ou app pelo nome (Uber, iFood, Mercado Livre, Amazon)',
  comida: 'comida, comer fora, restaurante, delivery, bar; use foco "lazer" quando perguntar da comida/alimentação lançada na categoria Lazer',
  economia: 'onde economizar, o que cortar, análise ou diagnóstico dos gastos (não é "quanto sobra")',
  parte_mes: 'em que parte do mês, semana, fim de semana ou dia da semana gasta mais',
  assinaturas: 'assinaturas e cobranças recorrentes (Netflix, Spotify, academia)',
  parcelas: 'compras parceladas, financiamento, quanto falta pagar',
  fixas: 'contas fixas e mensais, vencimentos, boletos',
  acao: 'pedido para lançar, apagar, mudar, marcar ou cadastrar algo (não é pergunta)',
  outra: 'qualquer outra pergunta que não se encaixa acima',
};

export function buildInterpreterRequest(question: string, universe: AssistantUniverse, last: Route | null | undefined, today = new Date()): Record<string, unknown> {
  const current = universe.months.find((month) => getMonthStatus(month, today) === 'current') ?? universe.selectedMonth;
  const months = universe.months.slice(-8).map((month) => monthLabel(month)).join(', ');
  const system = [
    'Você classifica perguntas sobre finanças pessoais. Responda SOMENTE um JSON:',
    '{"intencao": "...", "mes": "Mês AAAA" ou null, "categoria": nome exato da lista ou null, "loja": texto ou null, "foco": "lazer" ou null, "economia": true/false}',
    'Intenções:',
    ...Object.entries(INTENTS).map(([key, help]) => `- ${key}: ${help}`),
    `Mês atual: ${monthLabel(current)} ("esse mês" = ele; "mês passado" = o anterior). Meses cadastrados: ${months}. Sem mês citado: null.`,
    `Categorias: ${universe.categoryNames.join(', ')}.`,
    'Use "categoria" só quando a pergunta falar de uma categoria; "compras" genérico não é a categoria Compras.',
    'economia = true quando, além da intenção, a pessoa quer saber onde economizar.',
    'Gíria conta: rango, lanche, comer fora, rolê de bar = comida; torrei, gastei, saiu = gastar.',
    'Exemplos:',
    `"quanto já gastei com alimentação na categoria lazer esse mês?" → {"intencao":"comida","mes":"${monthLabel(current)}","foco":"lazer"}`,
    '"quanto eu torrei com rango fora de casa?" → {"intencao":"comida"}',
    '"o que comprei na Shopee?" → {"intencao":"loja","loja":"Shopee"}',
    '"quanto gastei com transporte em outubro?" → {"intencao":"lista","categoria":"Transporte","mes":"Outubro ' + current.year + '"}',
    `"vou conseguir guardar alguma coisa esse mês?" → {"intencao":"resumo","mes":"${monthLabel(current)}"}`,
    '"onde posso cortar gastos?" → {"intencao":"economia"}',
    '"apaga a compra da padaria" → {"intencao":"acao"}',
    last ? `Pergunta anterior foi entendida como ${JSON.stringify(last)}. Se a nova for continuação ("e em outubro?", "e só lazer?"), repita o que não mudou.` : '',
  ].filter(Boolean).join('\n');
  return {
    model: INTERPRETER_MODEL,
    messages: [{ role: 'system', content: system }, { role: 'user', content: question.slice(0, 400) }],
    reasoning_effort: 'low',
    max_completion_tokens: 300,
    response_format: { type: 'json_object' },
  };
}

export type Interpretation = { kind: 'route'; route: Route } | { kind: 'acao' } | { kind: 'outra' };

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function parseInterpretation(raw: string, universe: AssistantUniverse): Interpretation | null {
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')) as Record<string, unknown>; } catch { return null; }
  const intent = typeof parsed.intencao === 'string' ? normalize(parsed.intencao).replace(/\s+/g, '_') : '';
  if (intent === 'acao') return { kind: 'acao' };
  if (intent === 'outra') return { kind: 'outra' };
  if (!(intent in INTENTS)) return null;
  const route: Route = { intent: intent as Intent };
  if (typeof parsed.mes === 'string' && parsed.mes.trim()) {
    const month = resolveMonthRef(universe, parsed.mes);
    if (month) route.mes = monthLabel(month);
  }
  if (typeof parsed.categoria === 'string' && parsed.categoria.trim()) {
    const category = universe.categoryNames.find((name) => normalize(name) === normalize(parsed.categoria as string));
    if (category) route.categoria = category;
  }
  if (typeof parsed.loja === 'string' && parsed.loja.trim()) route.busca = parsed.loja.trim().slice(0, 40);
  if (parsed.foco === 'lazer' && intent === 'comida') route.foco = 'lazer';
  if (parsed.economia === true && intent === 'parte_mes') route.economia = true;
  // Rotas que precisam de um dado para funcionar.
  if (intent === 'loja' && !route.busca) return { kind: 'outra' };
  if (intent === 'lista' && route.categoria && normalize(route.categoria) === 'comida') return { kind: 'route', route: { intent: 'comida', ...(route.mes ? { mes: route.mes } : {}) } };
  return { kind: 'route', route };
}

const INTENT_LABELS: Record<Intent, string> = {
  resumo: 'resumo do mês',
  categorias: 'onde mais gastou, por categoria',
  lista: 'compras',
  loja: 'compras na loja',
  comida: 'gastos com comida',
  economia: 'onde economizar',
  parte_mes: 'gastos por parte do mês',
  assinaturas: 'assinaturas',
  parcelas: 'parcelas e financiamento',
  fixas: 'contas fixas',
};

/** "Entendi: comida lançada em Lazer · Dezembro 2026" — mostra o que foi entendido, para corrigir rápido. */
export function describeRoute(route: Route): string {
  let what = INTENT_LABELS[route.intent];
  if (route.intent === 'lista') what = route.categoria ? `compras de ${route.categoria}` : 'maiores compras';
  if (route.intent === 'loja' && route.busca) what = `compras em "${route.busca}"`;
  if (route.intent === 'comida' && route.foco === 'lazer') what = 'comida lançada em Lazer';
  if (route.intent === 'parte_mes' && route.economia) what = 'onde economizar, por parte do mês';
  const when = route.mes ? (/^este mes$/i.test(route.mes) ? 'este mês' : /mes passado/i.test(route.mes) ? 'mês passado' : route.mes) : route.intent === 'economia' || route.intent === 'comida' || route.intent === 'parte_mes' || route.intent === 'loja' ? 'últimos meses' : 'este mês';
  return `${what} · ${when}`;
}
