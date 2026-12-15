import type { BudgetMonth } from '../types';
import { monthLabel, resolveMonthRef, type AssistantUniverse } from './assistantContext';
import { getMonthStatus } from './assistantInsights';
import { runAssistantTools, type AnswerBlock, type StructuredAnswer, type ToolCall, type ToolResult } from './assistantTools';
import { getSubscriptionDetails } from './monthOverview';
import { getSpendingEntries } from './spendingInsights';

/**
 * Roteador local: a maior parte das perguntas é de poucos tipos (quanto gastei, onde mais gastei,
 * quais compras, assinaturas, parcelas, economia, comida, parte do mês). Para esses, o app entende
 * a pergunta, consulta e escreve a resposta sozinho: zero token, resposta instantânea e sem número
 * inventado. A IA fica só para o que o roteador não reconhece, e mesmo assim só para escolher a consulta.
 */

export type Intent = 'economia' | 'parte_mes' | 'comida' | 'categorias' | 'lista' | 'resumo' | 'assinaturas' | 'parcelas' | 'fixas' | 'loja';

export interface Route {
  intent: Intent;
  mes?: string;
  categoria?: string;
  /** Nome da loja ou estabelecimento ("Mercado Livre", "Uber"). */
  busca?: string;
  /** Pergunta sobre a comida lançada dentro do Lazer. */
  foco?: 'lazer';
  /** "Onde economizar" junto com outra pergunta (ex.: parte do mês). */
  economia?: boolean;
}

const strip = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const MONTH_RE = /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|mes passado|este mes|esse mes|mes atual|neste mes|nesse mes)\b(?:\s+(?:de\s+)?(\d{4}))?/;
const ACTION_RE = /\b(apag\w*|exclu\w*|remov\w*|lanc(?:a|ar|e)|cadastr\w*|adicion\w*|marc(?:a|ar|e)|mud(?:a|ar|e)|troc(?:a|ar|e)|cri(?:a|ar|e)|registr\w*)\b/;

/** Pedido de mudança (lançar, apagar, marcar): nunca respondido como consulta. */
export function isActionRequest(question: string): boolean {
  return ACTION_RE.test(strip(question));
}

export function extractMonth(text: string): string | undefined {
  const match = strip(text).match(MONTH_RE);
  if (!match) return undefined;
  const ref = /^(neste|nesse|esse|mes atual)/.test(match[1]) ? 'este mes' : match[1];
  return `${ref}${match[2] ? ` ${match[2]}` : ''}`;
}

export function extractCategory(text: string, universe: AssistantUniverse): string | undefined {
  const value = strip(text);
  return universe.categoryNames.find((name) => {
    const key = strip(name);
    if (!new RegExp(`\\b${key}\\b`).test(value)) return false;
    // "minhas compras", "maiores compras": a palavra é genérica; a categoria Compras só quando dita como tal.
    if (key === 'compras') return /\b(categoria (de )?compras|em compras|com compras|so compras|e compras)\b/.test(value);
    return true;
  });
}

/** Nome de loja na pergunta: "no Mercado Livre", "da Amazon", "com Uber" (com inicial maiúscula). */
export function extractMerchant(question: string): string | undefined {
  const match = question.match(/\b(?:no|na|do|da|nos|nas|com o|com a|com|em)\s+((?:[A-Z0-9][\wÀ-ÿ&'.*-]*)(?:\s+[A-Z0-9][\wÀ-ÿ&'.*-]*){0,2})/);
  if (!match) return undefined;
  const name = match[1].trim();
  const generic = /^(Janeiro|Fevereiro|Março|Marco|Abril|Maio|Junho|Julho|Agosto|Setembro|Outubro|Novembro|Dezembro|Lazer|Alimentação|Compras|Transporte|Saúde|Pix|Cartão|Débito)$/i;
  return name.length >= 3 && !generic.test(name.split(/\s+/)[0]) ? name : undefined;
}

/** Perguntas de continuação: "e em outubro?", "e só lazer?", "e no mês passado?", "agora setembro". */
function isFollowUp(text: string): boolean {
  return /^(e|e no|e na|e em|e o|e a|e os|e as|e so|e pro|e pra|e para|agora|mesma coisa|e se)\b/.test(text) || text.split(/\s+/).length <= 3;
}

export function routeQuestion(question: string, universe: AssistantUniverse, last?: Route | null): Route | null {
  const text = strip(question).replace(/[?!.]+$/, '');
  if (!text || ACTION_RE.test(text)) return null;
  const mes = extractMonth(text);
  const categoria = extractCategory(text, universe);
  const economia = /\b(economiz\w*|cortar|reduzir|gastar menos|diagnostic\w*|analis\w*|analise)\b/.test(text);
  const periods = /\b(parte do mes|inicio do mes|comeco do mes|meio do mes|fim do mes|final do mes|quinzena|fim de semana|final de semana|dia da semana|que dia|qual semana)\b/.test(text);
  const food = /\b(comida|comer fora|como fora|comendo fora|restaurante\w*|delivery|ifood|lanche\w*|pizza\w*|hamburguer\w*|bares|bar|bebida\w*|cerveja\w*)\b/.test(text);

  // Loja citada pelo nome: histórico de compras nela (antes das outras rotas, que olham só o texto).
  const merchant = extractMerchant(question);
  const merchantIsCategory = merchant ? universe.categoryNames.some((name) => strip(name) === strip(merchant)) : false;
  if (merchant && !merchantIsCategory && /\b(compr\w*|gast\w*|quanto|quais|cara|caro|vezes|pedi\w*|paguei)\b/.test(text) && !periods && !economia) return { intent: 'loja', busca: merchant, ...(mes ? { mes } : {}) };
  if (periods) return { intent: 'parte_mes', ...(mes ? { mes } : {}), ...(economia ? { economia: true } : {}) };
  // "vou conseguir guardar?" é sobra/meta do mês, não análise de cortes.
  if (/\b(vou conseguir|consigo|da pra|dá pra) (guardar|juntar|economizar)\b|\b(quanto (vai )?sobra\w*|vai sobrar)\b/.test(text) && !periods) return { intent: 'resumo', ...(mes ? { mes } : {}) };
  if (economia) return { intent: 'economia' };
  // "alimentação/comida na categoria lazer": é a comida lançada em Lazer, não o ranking de categorias.
  const foodWord = /\b(alimenta\w*|comida\w*|comer|comi|refeic\w*|lanche\w*|restaurante\w*|pizza\w*|hamburguer\w*|ifood|delivery)\b/.test(text);
  if (foodWord && /\blazer\b/.test(text)) return { intent: 'comida', foco: 'lazer', ...(mes ? { mes } : {}) };
  if (food) return { intent: 'comida', ...(mes ? { mes } : {}) };
  if (/\b(assinatura\w*|streaming|netflix|spotify|recorrent\w*)\b/.test(text)) return { intent: 'assinaturas', ...(mes ? { mes } : {}) };
  if (/\b(parcela\w*|parcelad\w*|parcelament\w*|financiament\w*|quanto falta)\b/.test(text)) return { intent: 'parcelas', ...(mes ? { mes } : {}) };
  if (/\b(contas? fixas?|contas do mes|vencimento\w*|vence\w*|boleto\w*)\b/.test(text)) return { intent: 'fixas', ...(mes ? { mes } : {}) };
  const list = /\b(quais|lista|liste|listar|mostr\w*|maiores compras|compras de|lancamentos|detalh\w*|o que (eu )?comprei)\b/.test(text);
  if (list && (categoria || /maiores compras|o que (eu )?comprei/.test(text))) return { intent: 'lista', ...(mes ? { mes } : {}), ...(categoria ? { categoria } : {}) };
  // "na categoria Lazer" pede uma categoria só; o ranking é para "onde mais gastei" / "por categoria".
  if (/\b(onde (mais )?gast\w*|em que (mais )?gast\w*|com o que (mais )?gast\w*|mais gastei|gastos por|por categoria|quais categorias|para onde (foi|vai))\b/.test(text) || (!categoria && /\bcategoria\w*\b/.test(text))) return { intent: 'categorias', ...(mes ? { mes } : {}) };
  if (categoria && /\b(quanto|gastei|gasto|gastos)\b/.test(text)) return { intent: 'lista', ...(mes ? { mes } : {}), categoria };
  if (/\b(quanto (eu )?gast\w*|gastei quanto|total do mes|sobra\w*|sobrou|meta|vou conseguir|consigo guardar|como (esta|ta) (o )?mes|resumo|balanco)\b/.test(text)) return { intent: 'resumo', ...(mes ? { mes } : {}) };

  // Continuação: troca só o que a pergunta nova trouxe e mantém o resto da anterior.
  if (last && isFollowUp(text) && (mes || categoria)) {
    if (categoria && !['lista', 'categorias'].includes(last.intent)) return { intent: 'lista', mes: mes ?? last.mes, categoria };
    return { ...last, ...(mes ? { mes } : {}), ...(categoria ? { categoria, intent: last.intent === 'categorias' ? 'lista' : last.intent } : {}) };
  }
  return null;
}

/* ---------- consultas e respostas ---------- */

export function routeCalls(route: Route): ToolCall[] {
  const mes = route.mes ? { mes: route.mes } : {};
  switch (route.intent) {
    case 'economia': return [{ name: 'onde_economizar', args: {} }];
    case 'parte_mes': return [{ name: 'gastos_por_parte_do_mes', args: mes }, ...(route.economia ? [{ name: 'onde_economizar', args: {} }] : [])];
    case 'comida': return [{ name: 'gastos_com_comida', args: mes }];
    case 'categorias': return [{ name: 'gastos_por_categoria', args: { meses: [route.mes ?? 'este mes'] } }];
    case 'lista': return [{ name: 'lancamentos', args: { ...mes, ...(route.categoria ? { categoria: route.categoria } : { so_compras: true }), dono: 'meu', ordenar: 'valor', limite: 12 } }];
    case 'resumo': return [{ name: 'resumo_mes', args: mes }];
    case 'parcelas': return [{ name: 'parcelas', args: mes }];
    case 'fixas': return [{ name: 'contas_fixas', args: mes }];
    case 'assinaturas': return [];
    case 'loja': return [{ name: 'lancamentos', args: { ...(route.mes ? { mes: route.mes } : { ultimos: 6, ate: 'este mes' }), busca: route.busca, busca_todas: true, dono: 'meu', ordenar: 'valor', limite: 10 } }];
  }
}

type Row = Record<string, unknown>;

/** "R$ 1.234,56" → 1234.56 */
export function parseBRL(value: unknown): number {
  const text = String(value ?? '').replace(/[^\d,-]/g, '').replace(/\./g, '').replace(',', '.');
  const number = Number(text);
  return Number.isFinite(number) ? number : 0;
}

const lower = (label: string) => label.split(' ')[0].toLowerCase();
const brl = (universe: AssistantUniverse, value: number) => universe.money(value);

/** Mês fechado com bem menos compras que os outros costuma ser fatura que faltou importar. */
export function findSuspiciousMonths(universe: AssistantUniverse, today: Date): Array<{ month: BudgetMonth; cents: number; medianCents: number }> {
  const closed = universe.months.filter((month) => getMonthStatus(month, today) === 'closed').slice(-6);
  if (closed.length < 3) return [];
  const totals = closed.map((month) => getSpendingEntries(month, 'all', true)
    .filter((entry) => entry.isPurchase && !entry.isInstallment && !entry.isRefund && entry.cents > 0 && entry.owner !== 'THIRD_PARTY')
    .reduce((sum, entry) => sum + entry.cents, 0));
  const sorted = [...totals].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (median < 20000) return [];
  return closed.map((month, index) => ({ month, cents: totals[index], medianCents: median })).filter((item) => item.cents < item.medianCents * 0.45);
}

function suspiciousNote(universe: AssistantUniverse, today: Date, months: string[]): AnswerBlock | null {
  const hits = findSuspiciousMonths(universe, today).filter((item) => months.length === 0 || months.includes(monthLabel(item.month)));
  if (!hits.length) return null;
  const item = hits[0];
  return { tipo: 'aviso', texto: `Atenção: ${lower(monthLabel(item.month))} tem bem menos compras do dia a dia que os outros meses (${brl(universe, item.cents / 100)} contra ${brl(universe, item.medianCents / 100)} num mês típico). Se faltou importar alguma fatura ou Pix, os números desse mês ficam baixos e puxam a média para baixo.` };
}

const MINE = 'Só a sua parte: compras de terceiros ficam fora e as divididas entram só com o seu pedaço.';

export function buildRouteAnswer(route: Route, results: ToolResult[], universe: AssistantUniverse, today: Date): StructuredAnswer | null {
  const data = (name: string) => results.find((result) => result.name === name && result.ok)?.data as Row | undefined;
  const failed = results.find((result) => !result.ok);
  if (failed && route.intent !== 'assinaturas') {
    return { blocks: [{ tipo: 'texto', texto: failed.error === 'mês não cadastrado' ? `Não encontrei ${route.mes ?? 'esse mês'} entre os meses cadastrados. Os meses que existem são ${universe.months.slice(-6).map((month) => monthLabel(month)).join(', ')}.` : `Não consegui calcular isso agora (${failed.error}).` }], suggestions: [] };
  }
  const blocks: AnswerBlock[] = [];

  if (route.intent === 'categorias') {
    const table = data('gastos_por_categoria');
    if (!table) return null;
    const label = String((table.meses as string[])[0] ?? '');
    const monthName = label.replace(/ \(.*\)$/, '');
    const partial = /andamento/.test(label);
    const rows = ((table.rows as Row[]) ?? []).map((row) => ({ categoria: String(row.categoria), valor: parseBRL(row[monthName]), texto: String(row[monthName]) })).filter((row) => row.valor > 0);
    const total = String((table.totals as Record<string, string>)[monthName] ?? '');
    if (!rows.length) return { blocks: [{ tipo: 'texto', texto: `Em ${lower(monthName)} ainda não há gastos da sua parte.` }], suggestions: ['E no mês passado?'] };
    const top = rows.slice(0, 3).map((row) => `${row.categoria} (${row.texto})`).join(', ');
    blocks.push({ tipo: 'texto', texto: `Em ${lower(monthName)}${partial ? ' (mês em andamento)' : ''}, sua parte somou **${total}**. O que mais pesou: ${top}.` });
    blocks.push({ tipo: 'barras', titulo: `Por categoria · ${monthName}`, itens: rows.slice(0, 8).map((row) => ({ rotulo: row.categoria, valor: row.valor, texto: row.texto })) });
    const lazer = rows.find((row) => row.categoria === 'Lazer');
    if (lazer && lazer.valor > 100) blocks.push({ tipo: 'aviso', texto: 'Parte do seu Lazer costuma ser comida e bar. Pergunte "quanto gasto com comida?" para ver separado.' });
    const note = suspiciousNote(universe, today, [monthName]);
    if (note) blocks.push(note);
    return { blocks, suggestions: [rows[0] ? `E só ${rows[0].categoria.toLowerCase()}?` : 'Onde posso economizar?', 'E no mês passado?'] };
  }

  if (route.intent === 'lista') {
    const list = data('lancamentos');
    if (!list) return null;
    const monthName = String((list.meses as string[])[0] ?? '');
    const items = (list.itens as Row[]) ?? [];
    const what = route.categoria ? `de ${route.categoria.toLowerCase()}` : 'de compras';
    if (!items.length) return { blocks: [{ tipo: 'texto', texto: `Não achei compras ${what} da sua parte em ${lower(monthName)}.` }], suggestions: ['E no mês passado?'] };
    const found = Number(list.encontrados);
    blocks.push({ tipo: 'texto', texto: `Em ${lower(monthName)}, ${found} ${found === 1 ? 'lançamento' : 'lançamentos'} ${what} somam **${String(list.total_minha_parte)}** da sua parte${found > items.length ? `; os ${items.length} maiores abaixo` : ''}.` });
    blocks.push({ tipo: 'tabela', colunas: ['Data', 'Onde', 'Sua parte'], linhas: items.map((item) => [String(item.data), String(item.estabelecimento).replace(/\*/g, ' '), String(item.minha_parte)]) });
    blocks.push({ tipo: 'aviso', texto: route.categoria === 'Alimentação' ? `${MINE} Comida que você lançou em Lazer (pizzaria, hambúrguer, iFood) não entra aqui: pergunte "quanto gasto com comida?" para ver tudo junto.` : MINE });
    return { blocks, suggestions: ['E no mês passado?', 'Onde posso economizar?'] };
  }

  if (route.intent === 'loja') {
    const list = data('lancamentos');
    if (!list) return null;
    const items = (list.itens as Row[]) ?? [];
    const months = (list.meses as string[]) ?? [];
    const period = months.length === 1 ? `Em ${lower(months[0])}` : `De ${lower(months[0])} a ${lower(months[months.length - 1])}`;
    if (!items.length) return { blocks: [{ tipo: 'texto', texto: `${period}, não achei compras da sua parte com "${route.busca}" no nome.` }, { tipo: 'aviso', texto: 'A busca olha o nome que aparece na fatura ou no lançamento: tente uma parte do nome (ex.: "Mercado" em vez de "Mercado Livre").' }], suggestions: [] };
    const top = items[0];
    const found = Number(list.encontrados);
    blocks.push({ tipo: 'texto', texto: `${period}, ${found} ${found === 1 ? 'compra' : 'compras'} com "${route.busca}" somam **${String(list.total_minha_parte)}** da sua parte. A mais cara foi **${String(top.minha_parte)}** (${String(top.estabelecimento).replace(/\*/g, ' ')}, ${String(top.data)}${months.length > 1 ? `, ${lower(String(top.mes))}` : ''}).` });
    blocks.push({ tipo: 'tabela', colunas: months.length > 1 ? ['Mês', 'Data', 'Onde', 'Sua parte'] : ['Data', 'Onde', 'Sua parte'], linhas: items.map((item) => [...(months.length > 1 ? [lower(String(item.mes))] : []), String(item.data), String(item.estabelecimento).replace(/\*/g, ' '), `${String(item.minha_parte)}${item.parcela ? ' (parcela)' : ''}`]) });
    blocks.push({ tipo: 'aviso', texto: MINE });
    return { blocks, suggestions: ['Onde posso economizar?', 'Quais assinaturas eu pago?'] };
  }

  if (route.intent === 'resumo') {
    const summary = data('resumo_mes');
    if (!summary) return null;
    const card = summary.cartao as Row;
    const bills = summary.contas_fora_do_cartao as Row;
    const goal = summary.meta_de_guardar;
    const monthName = String(summary.mes);
    const partial = String(summary.situacao) !== 'fechado';
    let goalText = '';
    if (goal && typeof goal === 'object') {
      const g = goal as Row;
      goalText = g.meta_ja_atingida ? ` A meta de guardar (${String(g.meta)}) já foi batida.` : g.sobra_prevista_cobre_a_meta ? ` Pela previsão, a sobra cobre a meta de ${String(g.meta)}.` : ` Pela previsão, falta ${String(g.diferenca_sobra_menos_meta).replace('-', '')} para a meta de ${String(g.meta)}.`;
    }
    const leftover = parseBRL(summary.sobra_prevista);
    const verdict = leftover < 0
      ? ` Pela previsão, **não sobra nada**: o mês fecha ${brl(universe, Math.abs(leftover))} no vermelho.`
      : leftover > 0 ? ` Pela previsão, sobram **${String(summary.sobra_prevista)}**.` : '';
    blocks.push({ tipo: 'texto', texto: `Em ${lower(monthName)}${partial ? ' (em andamento)' : ''}, sua parte de gastos é **${String(summary.gasto_total_minha_parte)}** para uma entrada de ${String(summary.entrada)}.${verdict}${goalText}` });
    blocks.push({ tipo: 'destaques', itens: [
      { rotulo: 'Entrada', valor: String(summary.entrada) },
      { rotulo: 'Cartão (sua parte)', valor: String(card.minha_parte), nota: `de ${String(card.fatura_bruta)} da fatura` },
      { rotulo: 'Contas fora do cartão', valor: String(bills.minha_parte), nota: `${String(bills.pendentes)} pendente` },
      { rotulo: 'Sobra prevista', valor: String(summary.sobra_prevista), tom: parseBRL(summary.sobra_prevista) >= 0 ? 'bom' : 'ruim' },
    ] });
    blocks.push({ tipo: 'aviso', texto: 'Sobra prevista = entrada − contas do mês (com a sua parte da fatura). Não é saldo no banco.' });
    return { blocks, suggestions: ['Onde mais gastei?', 'Onde posso economizar?'] };
  }

  if (route.intent === 'parcelas') {
    const plans = data('parcelas');
    if (!plans) return null;
    const rows = [...((plans.parcelamentos as Row[]) ?? []), ...((plans.financiamentos as Row[]) ?? [])];
    if (!rows.length) return { blocks: [{ tipo: 'texto', texto: `Em ${lower(String(plans.mes))} não há parcelas ativas.` }], suggestions: [] };
    blocks.push({ tipo: 'texto', texto: `Em ${lower(String(plans.mes))}, as parcelas da sua parte somam **${String(plans.total_no_mes)}** no mês.` });
    blocks.push({ tipo: 'tabela', colunas: ['Compra', 'Parcela', 'Por mês', 'Falta'], linhas: rows.slice(0, 12).map((row) => [String(row.nome).replace(/\*/g, ' '), String(row.parcela), String(row.por_mes), String(row.falta)]) });
    return { blocks, suggestions: ['Quais contas fixas eu tenho?', 'Onde posso economizar?'] };
  }

  if (route.intent === 'fixas') {
    const fixed = data('contas_fixas');
    if (!fixed) return null;
    const rows = (fixed.contas as Row[]) ?? [];
    const pending = rows.filter((row) => !row.paga);
    blocks.push({ tipo: 'texto', texto: `Em ${lower(String(fixed.mes))}, suas contas somam **${String(fixed.total_minha_parte)}** da sua parte${pending.length ? `; ${pending.length} ainda ${pending.length === 1 ? 'está' : 'estão'} em aberto` : ', todas pagas'}.` });
    blocks.push({ tipo: 'tabela', colunas: ['Conta', 'Sua parte', 'Vence', 'Situação'], linhas: rows.slice(0, 15).map((row) => [String(row.nome), String(row.minha_parte), String(row.vencimento), row.paga ? 'paga' : row.no_cartao ? 'no cartão' : 'em aberto']) });
    return { blocks, suggestions: ['Quais assinaturas eu pago?', 'Quanto sobra no mês?'] };
  }

  if (route.intent === 'assinaturas') {
    const month = resolveMonthRef(universe, route.mes ?? 'este mes');
    if (!month) return null;
    const details = getSubscriptionDetails(month, universe.months);
    const name = lower(monthLabel(month));
    if (!details.items.length && !details.missing.length) return { blocks: [{ tipo: 'texto', texto: `Não encontrei assinaturas em ${name}.` }], suggestions: [] };
    const change = details.previousTotalCents != null ? details.totalCents - details.previousTotalCents : 0;
    blocks.push({ tipo: 'texto', texto: `Em ${name}, suas assinaturas somam **${brl(universe, details.totalCents / 100)}** (${details.items.length} ${details.items.length === 1 ? 'cobrança' : 'cobranças'})${details.previousName && change !== 0 ? `, ${change > 0 ? 'mais' : 'menos'} ${brl(universe, Math.abs(change) / 100)} que em ${details.previousName.toLowerCase()}` : ''}.` });
    if (details.items.length) blocks.push({ tipo: 'tabela', colunas: ['Assinatura', 'Sua parte', 'Onde'], linhas: details.items.map((item) => [item.name.replace(/\*/g, ' '), brl(universe, item.cents / 100), `${item.source === 'card' ? 'cartão' : 'conta'}${item.isFixedBill ? ' · fixa' : ''}`]) });
    if (details.missing.length) blocks.push({ tipo: 'lista', itens: [`Estavam em ${details.previousName?.toLowerCase() ?? 'mês anterior'} e ainda não vieram: ${details.missing.map((item) => `${item.name.replace(/\*/g, ' ')} (${brl(universe, item.cents / 100)})`).join(', ')}. Se cancelou, ótimo; se não, confira se a cobrança mudou de cartão.`] });
    return { blocks, suggestions: ['Onde posso economizar?', 'E no mês passado?'] };
  }
  return null;
}

/** Destaques para abrir o chat: calculados pelo app, cada um vira uma pergunta com um toque. */
export interface OpeningHighlight { titulo: string; valor: string; texto: string; pergunta: string; tom?: 'alerta' | 'neutro' }

export function buildOpeningHighlights(universe: AssistantUniverse, today = new Date()): OpeningHighlight[] {
  const highlights: OpeningHighlight[] = [];
  const results = runAssistantTools([{ name: 'onde_economizar', args: {} }, { name: 'gastos_com_comida', args: {} }], universe, today);
  const savings = results[0].ok ? results[0].data as Row : undefined;
  const food = results[1].ok ? results[1].data as Row : undefined;
  const current = universe.months.find((month) => getMonthStatus(month, today) === 'current');
  if (savings && current) {
    const average = parseBRL(savings.media_mensal_compras_do_dia_a_dia);
    const spent = getSpendingEntries(current, 'all', true)
      .filter((entry) => entry.isPurchase && !entry.isInstallment && !entry.isRefund && entry.cents > 0 && entry.owner !== 'THIRD_PARTY' && entry.category !== 'assinatura')
      .reduce((sum, entry) => sum + entry.cents, 0) / 100;
    if (average > 0) highlights.push({
      titulo: `Compras do dia a dia · ${lower(monthLabel(current))}`,
      valor: brl(universe, spent),
      texto: spent > average ? `${brl(universe, spent - average)} acima da sua média (${brl(universe, average)})` : `cabem mais ${brl(universe, average - spent)} até a sua média`,
      pergunta: 'Onde posso economizar?',
      tom: spent > average ? 'alerta' : 'neutro',
    });
  }
  if (food) {
    const v = food.valores_numero as Record<string, number>;
    const months = (food.meses as string[]).length || 1;
    if (v.comida_total > 0) highlights.push({
      titulo: 'Comida por mês',
      valor: brl(universe, v.comida_total / months),
      texto: v.comida_fora > 0 ? `${brl(universe, v.comida_fora / months)} é comida fora lançada em Lazer` : 'média dos meses fechados',
      pergunta: 'Quanto gasto com comida?',
    });
  }
  const subscriptionMonth = current ?? universe.selectedMonth;
  const subscriptions = getSubscriptionDetails(subscriptionMonth, universe.months);
  if (subscriptions.items.length) highlights.push({
    titulo: 'Assinaturas',
    valor: brl(universe, subscriptions.totalCents / 100),
    texto: `${subscriptions.items.length} no mês${subscriptions.missing.length ? ` · ${subscriptions.missing.length} pararam de vir` : ''}`,
    pergunta: 'Quais assinaturas eu pago?',
  });
  const suspicious = findSuspiciousMonths(universe, today)[0];
  if (suspicious) highlights.push({
    titulo: 'Mês com dados faltando?',
    valor: lower(monthLabel(suspicious.month)),
    texto: `${brl(universe, suspicious.cents / 100)} em compras, contra ${brl(universe, suspicious.medianCents / 100)} num mês típico`,
    pergunta: `Quais foram minhas maiores compras em ${lower(monthLabel(suspicious.month))}?`,
    tom: 'alerta',
  });
  return highlights.slice(0, 4);
}

