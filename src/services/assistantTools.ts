import type { BudgetMonth } from '../types';
import { centsToAmount, getBillPersonalAmountCents, getBillThirdPartyShares, getCardCharges, getMonthPlannedCents, isOnCreditCardBill } from './cardTransactions';
import { monthLabel, resolveMonthRef, type AssistantUniverse } from './assistantContext';
import { describeMonthStatus, findRepeatedCharges, getMonthStatus } from './assistantInsights';
import { getFinancingPlans, getInstallmentPlans } from './monthOverview';
import { getSpendingEntries, type SpendingEntry } from './spendingInsights';

/**
 * Ferramentas da IA. Em vez de mandar o app inteiro em texto para o modelo, ele escolhe quais
 * destas consultas precisa e o app as executa aqui, com as mesmas regras das telas. O modelo só
 * redige a resposta a partir de números prontos: não soma, não estima e não perde meses.
 */

export type ToolSource = 'tudo' | 'cartao' | 'conta';
export type ToolArgs = Record<string, unknown>;
export interface ToolCall { name: string; args?: ToolArgs }
export interface ToolResult { name: string; args: ToolArgs; ok: boolean; data?: unknown; error?: string }

const MAX_ROWS = 30;
const MAX_MONTHS = 12;

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
}

function money(universe: AssistantUniverse, cents: number): string {
  return universe.money(centsToAmount(cents));
}

function statusLabel(month: BudgetMonth, today: Date): string {
  return describeMonthStatus(month, today).replace('encerrado', 'fechado');
}

function source(value: unknown): ToolSource {
  const text = normalize(String(value ?? ''));
  if (/cart|credit/.test(text)) return 'cartao';
  if (/conta|debit|pix|fora/.test(text)) return 'conta';
  return 'tudo';
}

function chartSource(value: ToolSource): 'all' | 'card' | 'account' {
  return value === 'cartao' ? 'card' : value === 'conta' ? 'account' : 'all';
}

/** "Novembro 2026", "mês passado", "atual"; sem nada, o mês do calendário de hoje. */
function resolveMonth(universe: AssistantUniverse, value: unknown): BudgetMonth | undefined {
  const text = typeof value === 'string' ? value : '';
  return resolveMonthRef(universe, text || 'este mês');
}

/** Lista de meses ("meses") ou os últimos N antes/até um mês ("ultimos", "ate", "excluir_atual"). */
function resolveMonths(universe: AssistantUniverse, args: ToolArgs, today: Date): BudgetMonth[] {
  if (Array.isArray(args.meses) && args.meses.length > 0) {
    const picked = args.meses.map((ref) => resolveMonth(universe, ref)).filter((month): month is BudgetMonth => Boolean(month))
      // "Meses fechados" vale também para a lista explícita: o mês em andamento fica de fora.
      .filter((month) => args.excluir_atual !== true || getMonthStatus(month, today) !== 'current');
    return [...new Set(picked)].sort((a, b) => universe.months.indexOf(a) - universe.months.indexOf(b)).slice(-MAX_MONTHS);
  }
  const count = Math.max(1, Math.min(MAX_MONTHS, Number(args.ultimos) || 3));
  const anchor = resolveMonth(universe, args.ate) ?? universe.selectedMonth;
  let end = universe.months.indexOf(anchor);
  if (args.excluir_atual === true && getMonthStatus(anchor, today) === 'current') end -= 1;
  return universe.months.slice(Math.max(0, end - count + 1), end + 1);
}

function ownerLabel(entry: SpendingEntry): string {
  if (entry.owner === 'SHARED') return `compartilhado${entry.thirdPartyName ? ` com ${entry.thirdPartyName}` : ''}`;
  if (entry.owner === 'THIRD_PARTY') return `de terceiro${entry.thirdPartyName ? ` (${entry.thirdPartyName})` : ''}`;
  return 'meu';
}

function entryDate(entry: SpendingEntry): string {
  const iso = entry.date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[3]}/${iso[2]}` : 'sem data';
}

const GENERIC_WORDS = new Set(['conta', 'compra', 'compras', 'pagamento', 'mensal', 'assinatura', 'loja']);

function matchesSearch(name: string, search: string, words: string[]): boolean {
  const target = normalize(name);
  return target.includes(search) || words.some((word) => target.includes(word));
}

function filterEntries(entries: SpendingEntry[], universe: AssistantUniverse, args: ToolArgs): SpendingEntry[] {
  const categories = (Array.isArray(args.categorias) ? args.categorias : typeof args.categoria === 'string' ? [args.categoria] : [])
    .filter((value): value is string => typeof value === 'string').map(normalize);
  const search = typeof args.busca === 'string' ? normalize(args.busca) : '';
  // "Apple TV" precisa achar "APPLE.COM/BILL": basta uma palavra forte do nome.
  const words = search.split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !GENERIC_WORDS.has(word));
  const owner = typeof args.dono === 'string' ? normalize(args.dono) : '';
  return entries.filter((entry) => {
    if (entry.isRefund) return false;
    if (categories.length && !categories.includes(normalize(entry.category ? universe.categoryLabel(entry.category) : 'sem categoria'))) return false;
    if (search && !matchesSearch(entry.merchant, search, words)) return false;
    if (owner === 'meu' && entry.owner && entry.owner !== 'ME') return false;
    if (owner === 'compartilhado' && entry.owner !== 'SHARED') return false;
    if (owner === 'terceiro' && entry.owner !== 'THIRD_PARTY') return false;
    return true;
  });
}

function monthSummary(universe: AssistantUniverse, month: BudgetMonth, today: Date) {
  const invoices = month.creditCardInvoices ?? [];
  const charges = getCardCharges(invoices, month.bills);
  const plainBills = month.bills.filter((bill) => !isOnCreditCardBill(bill));
  const plainCents = plainBills.reduce((total, bill) => total + getBillPersonalAmountCents(bill), 0);
  const plainPaidCents = plainBills.filter((bill) => bill.isPaid).reduce((total, bill) => total + getBillPersonalAmountCents(bill), 0);
  const plannedCents = getMonthPlannedCents(month.bills, invoices);
  const incomeCents = Math.round(month.income * 100);
  const leftoverCents = incomeCents - plannedCents;
  const goalCents = Math.round((month.savingsGoal ?? 0) * 100);
  const savedCents = Math.round((month.savedAmount ?? 0) * 100);
  const spendingCents = getSpendingEntries(month, 'all').reduce((total, entry) => total + entry.cents, 0);
  return {
    mes: monthLabel(month),
    situacao: statusLabel(month, today),
    entrada: money(universe, incomeCents),
    contas_fora_do_cartao: { minha_parte: money(universe, plainCents), pagas: money(universe, plainPaidCents), pendentes: money(universe, plainCents - plainPaidCents), quantidade: plainBills.length },
    cartao: { fatura_bruta: money(universe, charges.totalCents), minha_parte: money(universe, charges.personalCents), de_terceiros: money(universe, charges.thirdPartyCents) },
    gasto_total_minha_parte: money(universe, spendingCents),
    sobra_prevista: money(universe, leftoverCents),
    meta_de_guardar: goalCents > 0 ? {
      meta: money(universe, goalCents),
      ja_guardado: money(universe, savedCents),
      falta_guardar: money(universe, Math.max(0, goalCents - savedCents)),
      // A pergunta "vou conseguir?" se responde pela sobra prevista, não pelo que já foi guardado.
      meta_ja_atingida: savedCents >= goalCents,
      sobra_prevista_cobre_a_meta: leftoverCents >= goalCents,
      diferenca_sobra_menos_meta: money(universe, leftoverCents - goalCents),
    } : 'sem meta cadastrada',
  };
}

function categoryTable(universe: AssistantUniverse, months: BudgetMonth[], src: ToolSource, filter: ToolArgs = {}) {
  const byCategory = new Map<string, number[]>();
  const grossByCategory = new Map<string, number[]>();
  months.forEach((month, index) => {
    for (const entry of filterEntries(getSpendingEntries(month, chartSource(src), true), universe, filter)) {
      const label = entry.category ? universe.categoryLabel(entry.category) : 'Sem categoria';
      if (!byCategory.has(label)) { byCategory.set(label, months.map(() => 0)); grossByCategory.set(label, months.map(() => 0)); }
      byCategory.get(label)![index] += entry.cents;
      grossByCategory.get(label)![index] += entry.grossCents ?? entry.cents;
    }
  });
  const last = months.length - 1;
  const rows = [...byCategory.entries()]
    .sort((a, b) => b[1][last] - a[1][last] || b[1].reduce((s, v) => s + v, 0) - a[1].reduce((s, v) => s + v, 0))
    .slice(0, 20)
    .map(([label, values]) => {
      const row: Record<string, unknown> = { categoria: label };
      months.forEach((month, index) => { row[monthLabel(month)] = money(universe, values[index]); });
      if (months.length === 1) row.bruto = money(universe, grossByCategory.get(label)![0]);
      if (months.length >= 2) {
        // Comparações prontas: o modelo erra "qual mês foi maior" quando tem que comparar sozinho.
        const step = (from: number, to: number) => {
          const diff = values[to] - values[from];
          if (diff === 0) return 'igual';
          const pct = values[from] > 0 ? ` (${diff >= 0 ? '+' : '−'}${Math.round(Math.abs(diff) / values[from] * 100)}%)` : '';
          return `${diff >= 0 ? '+' : '−'}${money(universe, Math.abs(diff))}${pct}`;
        };
        if (months.length === 2) row.diferenca = step(0, 1);
        else row.variacoes = months.slice(1).map((month, index) => `${monthLabel(months[index])} → ${monthLabel(month)}: ${step(index, index + 1)}`);
        const order = values.map((_, index) => index).sort((a, b) => values[b] - values[a]);
        const parts = months.slice(1).map((month, index) => `${monthLabel(months[index]).split(' ')[0]}→${monthLabel(month).split(' ')[0]} ${step(index, index + 1)}`);
        row.resumo = values[order[0]] === values[order[order.length - 1]]
          ? `${label}: igual em todos os meses (${money(universe, values[0])})`
          : `${label}: maior em ${monthLabel(months[order[0]])} (${money(universe, values[order[0]])}), menor em ${monthLabel(months[order[order.length - 1]])} (${money(universe, values[order[order.length - 1]])}); ${parts.join('; ')}`;
        if (values[order[0]] === values[order[order.length - 1]]) row.maior_mes = 'igual em todos os meses';
        else {
          row.maior_mes = `${monthLabel(months[order[0]])} (${money(universe, values[order[0]])})`;
          row.menor_mes = `${monthLabel(months[order[order.length - 1]])} (${money(universe, values[order[order.length - 1]])})`;
        }
      }
      return row;
    });
  const totals: Record<string, string> = {};
  months.forEach((month, index) => { totals[monthLabel(month)] = money(universe, [...byCategory.values()].reduce((sum, values) => sum + values[index], 0)); });
  return { rows, totals };
}

type Tool = {
  description: string;
  args: string;
  run: (universe: AssistantUniverse, args: ToolArgs, today: Date) => unknown;
};

export const ASSISTANT_TOOLS: Record<string, Tool> = {
  resumo_mes: {
    description: 'Visão do mês: entrada, contas fora do cartão, fatura (bruta, minha parte, terceiros), gasto total, sobra prevista e meta de guardar (inclui se a sobra prevista cobre a meta).',
    args: '{"mes"?: "Novembro 2026" | "mês passado" | "este mês"}',
    run: (universe, args, today) => {
      const month = resolveMonth(universe, args.mes);
      if (!month) throw new Error('mês não cadastrado');
      return monthSummary(universe, month, today);
    },
  },
  gastos_por_categoria: {
    description: 'Gasto por categoria (minha parte) em um ou vários meses, com totais; com 2 meses traz diferença e variação. Use para "onde mais gastei", comparações e evolução.',
    args: '{"meses"?: ["Outubro 2026","Novembro 2026"], "ultimos"?: 3, "ate"?: "mês", "excluir_atual"?: true, "fonte"?: "tudo"|"cartao"|"conta", "categorias"?: ["Lazer","Alimentação"]}',
    run: (universe, args, today) => {
      const months = resolveMonths(universe, args, today);
      const src = source(args.fonte);
      return {
        meses: months.map((month) => `${monthLabel(month)} (${statusLabel(month, today)})`),
        fonte: src,
        ...categoryTable(universe, months, src, { categoria: args.categoria, categorias: args.categorias }),
      };
    },
  },
  lancamentos: {
    description: 'Lista de lançamentos (compras e contas) com data, estabelecimento, categoria, fonte, dono, valor bruto e minha parte. Filtra por categoria, busca no nome e dono.',
    args: '{"meses"?: [...], "mes"?: "...", "ultimos"?: 3, "fonte"?: "...", "categoria"?: "...", "busca"?: "apple", "dono"?: "meu"|"compartilhado"|"terceiro", "ordenar"?: "valor"|"data", "limite"?: 15}',
    run: (universe, args, today) => {
      const months = args.mes ? [resolveMonth(universe, args.mes)].filter((month): month is BudgetMonth => Boolean(month)) : resolveMonths(universe, { ultimos: 1, ...args }, today);
      const src = source(args.fonte);
      const limit = Math.max(1, Math.min(MAX_ROWS, Number(args.limite) || 15));
      const rows = months.flatMap((month) => filterEntries(getSpendingEntries(month, chartSource(src), true), universe, args).map((entry) => ({ month, entry })));
      const byValue = normalize(String(args.ordenar ?? '')) !== 'data';
      rows.sort((a, b) => byValue ? (b.entry.grossCents ?? b.entry.cents) - (a.entry.grossCents ?? a.entry.cents) : String(b.entry.date ?? '').localeCompare(String(a.entry.date ?? '')));
      const total = rows.reduce((sum, row) => sum + row.entry.cents, 0);
      return {
        meses: months.map((month) => monthLabel(month)),
        encontrados: rows.length,
        total_minha_parte: money(universe, total),
        mostrando: Math.min(limit, rows.length),
        itens: rows.slice(0, limit).map(({ month, entry }) => ({
          mes: monthLabel(month),
          data: entryDate(entry),
          estabelecimento: entry.merchant,
          categoria: entry.category ? universe.categoryLabel(entry.category) : 'Sem categoria',
          fonte: entry.source === 'card' ? 'cartão' : 'débito/pix/conta',
          dono: ownerLabel(entry),
          bruto: money(universe, entry.grossCents ?? entry.cents),
          minha_parte: money(universe, entry.cents),
          ...(entry.isInstallment ? { parcela: true } : {}),
        })),
      };
    },
  },
  historico_estabelecimento: {
    description: 'Histórico de um estabelecimento ou assinatura pelo nome (ex.: "apple", "melimais", "uber") mês a mês: quantas vezes, valores e se já é conta fixa.',
    args: '{"busca": "apple", "ultimos"?: 6}',
    run: (universe, args, today) => {
      const search = normalize(String(args.busca ?? ''));
      if (search.length < 2) throw new Error('informe parte do nome');
      const months = resolveMonths(universe, { ultimos: 6, ...args }, today);
      const words = search.split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !GENERIC_WORDS.has(word));
      const fixed = universe.selectedMonth.bills.filter((bill) => matchesSearch(bill.name, search, words)).map((bill) => `${bill.name} (${universe.money(bill.amount)}, dia ${bill.dueDay})`);
      return {
        busca: args.busca,
        ja_cadastrado_como_conta_fixa: fixed.length ? fixed : 'não',
        meses: months.map((month) => {
          const hits = filterEntries(getSpendingEntries(month, 'all', true), universe, { busca: String(args.busca) });
          return {
            mes: monthLabel(month),
            vezes: hits.length,
            minha_parte: money(universe, hits.reduce((sum, entry) => sum + entry.cents, 0)),
            valores: hits.slice(0, 6).map((entry) => `${entryDate(entry)} ${entry.merchant} ${money(universe, entry.grossCents ?? entry.cents)}`),
          };
        }),
      };
    },
  },
  candidatos_a_conta_fixa: {
    description: 'Compras minhas que se repetem nos meses (média, mínimo, máximo, em quantos meses) e se já são conta fixa. Use para "o que pode virar fixo" e assinaturas esquecidas.',
    args: '{"ultimos"?: 3, "excluir_atual"?: true, "fonte"?: "tudo"|"cartao"|"conta"}',
    run: (universe, args, today) => {
      const months = resolveMonths(universe, { excluir_atual: true, ...args }, today);
      const charges = findRepeatedCharges(months, chartSource(source(args.fonte)));
      return {
        meses: months.map((month) => monthLabel(month)),
        itens: charges.slice(0, 15).map((charge) => ({
          nome: charge.name,
          categoria: charge.category ?? '—',
          em_quantos_meses: `${charge.months.length}/${months.length}`,
          media: money(universe, charge.averageCents),
          faixa: `${money(universe, charge.minCents)} a ${money(universe, charge.maxCents)}`,
          assinatura: charge.isSubscription,
          ja_e_conta_fixa: charge.alreadyFixed,
        })),
      };
    },
  },
  contas_fixas: {
    description: 'Contas fixas/mensais do mês: valor cobrado, minha parte, com quem divide, vencimento, se está no cartão e se está paga.',
    args: '{"mes"?: "..."}',
    run: (universe, args) => {
      const month = resolveMonth(universe, args.mes);
      if (!month) throw new Error('mês não cadastrado');
      const bills = month.bills.filter((bill) => bill.type !== 'parcela');
      return {
        mes: monthLabel(month),
        total_minha_parte: money(universe, bills.reduce((sum, bill) => sum + getBillPersonalAmountCents(bill), 0)),
        contas: bills.map((bill) => {
          const shares = getBillThirdPartyShares(bill);
          return {
            nome: bill.name,
            categoria: universe.categoryLabel(bill.category),
            valor: universe.money(bill.amount),
            minha_parte: money(universe, getBillPersonalAmountCents(bill)),
            ...(shares.length ? { dividida_com: shares.map((share) => share.personName).join(', ') } : {}),
            vencimento: `dia ${bill.dueDay}`,
            no_cartao: isOnCreditCardBill(bill),
            paga: bill.isPaid,
          };
        }),
      };
    },
  },
  parcelas: {
    description: 'Parcelamentos ativos do mês (parcela atual/total, minha parte por mês, quanto falta) e financiamentos (custo fixo, separado).',
    args: '{"mes"?: "..."}',
    run: (universe, args) => {
      const month = resolveMonth(universe, args.mes);
      if (!month) throw new Error('mês não cadastrado');
      const describe = (plan: ReturnType<typeof getInstallmentPlans>[number]) => ({
        nome: plan.name,
        parcela: `${plan.current}/${plan.total}`,
        por_mes: money(universe, plan.monthlyCents),
        falta: money(universe, plan.monthlyCents * (plan.total - plan.current)),
      });
      const plans = getInstallmentPlans(month);
      return {
        mes: monthLabel(month),
        total_no_mes: money(universe, plans.reduce((sum, plan) => sum + plan.monthlyCents, 0)),
        parcelamentos: plans.map(describe),
        financiamentos: getFinancingPlans(month).map(describe),
      };
    },
  },
};

export function runAssistantTools(calls: ToolCall[], universe: AssistantUniverse, today = new Date()): ToolResult[] {
  return calls.slice(0, 4).map((call) => {
    const args = call.args && typeof call.args === 'object' ? call.args : {};
    const tool = ASSISTANT_TOOLS[call.name];
    if (!tool) return { name: call.name, args, ok: false, error: 'ferramenta inexistente' };
    try {
      return { name: call.name, args, ok: true, data: tool.run(universe, args, today) };
    } catch (error) {
      return { name: call.name, args, ok: false, error: error instanceof Error ? error.message : 'falhou' };
    }
  });
}

/** Catálogo curto que vai para o modelo escolher as ferramentas. */
export function buildToolCatalog(): string {
  return Object.entries(ASSISTANT_TOOLS).map(([name, tool]) => `- ${name}: ${tool.description} Argumentos: ${tool.args}`).join('\n');
}

export function buildPlannerSystem(universe: AssistantUniverse, today = new Date()): string {
  const calendar = universe.months.find((month) => getMonthStatus(month, today) === 'current');
  const index = calendar ? universe.months.indexOf(calendar) : universe.months.indexOf(universe.selectedMonth);
  return [
    'Você escolhe quais consultas o app Salvei deve executar para responder à pergunta financeira do usuário. Não responda a pergunta: só planeje.',
    `Hoje: ${today.toLocaleDateString('pt-BR')}. Mês atual: ${calendar ? monthLabel(calendar) : monthLabel(universe.selectedMonth)}. Mês passado: ${universe.months[index - 1] ? monthLabel(universe.months[index - 1]) : 'não cadastrado'}. Mês aberto na tela: ${monthLabel(universe.selectedMonth)}.`,
    `Meses cadastrados: ${universe.months.map((month) => monthLabel(month)).join(', ')}.`,
    `Categorias: ${universe.categoryNames.join(', ')}.`,
    'Consultas disponíveis:',
    buildToolCatalog(),
    'Regras: escolha de 1 a 3 consultas, com os meses escritos como "Mês AAAA". Use o histórico só para entender referências ("e no mês passado?", "organize melhor": repita as consultas da pergunta anterior). "Só meus" = dono "meu". Fatura/cartão = fonte "cartao". "Meses fechados" ou "sem contar este mês" = excluir_atual true. Comparar categorias = UMA consulta gastos_por_categoria com "categorias": [...].',
    'Se for só cumprimento ou agradecimento, não use consultas: responda curto em "resposta". Nunca descreva telas, menus ou botões do app.',
    'Se o usuário pedir para MUDAR algo (apagar, lançar, cadastrar, mover, marcar como paga, trocar categoria ou dono), não planeje consultas: retorne {"consultas":[],"acao":true}.',
    'Análise, diagnóstico ou "onde economizar": use resumo_mes do mês pedido + gastos_por_categoria comparando com os meses anteriores (+ candidatos_a_conta_fixa se falar de assinaturas ou gastos repetidos).',
    'Você não tem funções para chamar: apenas escreva o plano. Retorne só JSON: {"consultas":[{"nome":"...","args":{...}}]} ou {"consultas":[],"resposta":"..."}.',
  ].join('\n');
}

export function parsePlannerOutput(content: string): { calls: ToolCall[]; reply?: string; action?: boolean } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try { parsed = JSON.parse(match[0]); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  const list = Array.isArray(record.consultas) ? record.consultas : Array.isArray(record.ferramentas) ? record.ferramentas : Array.isArray(record.tools) ? record.tools : [];
  const calls = list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({ name: String(item.nome ?? item.name ?? ''), args: (item.args && typeof item.args === 'object' ? item.args : {}) as ToolArgs }))
    .filter((call) => call.name in ASSISTANT_TOOLS);
  const reply = typeof record.resposta === 'string' ? record.resposta : typeof record.response === 'string' ? record.response : undefined;
  if (record.acao === true) return { calls: [], action: true };
  if (calls.length === 0 && !reply) return null;
  return { calls, reply };
}

const RESULT_BUDGET = 7500;

export function serializeToolResults(results: ToolResult[]): string {
  let text = JSON.stringify(results.map((result) => result.ok ? { ferramenta: result.name, dados: result.data } : { ferramenta: result.name, erro: result.error }));
  if (text.length <= RESULT_BUDGET) return text;
  // Corta itens das listas mais longas até caber; avisa que a lista foi resumida.
  const trimmed = results.map((result) => {
    const data = result.data as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object') return result;
    const copy: Record<string, unknown> = { ...data };
    for (const key of ['itens', 'rows', 'contas', 'meses']) {
      if (Array.isArray(copy[key]) && (copy[key] as unknown[]).length > 10) {
        copy[key] = (copy[key] as unknown[]).slice(0, 10);
        copy.lista_resumida = true;
      }
    }
    return { ...result, data: copy };
  });
  text = JSON.stringify(trimmed.map((result) => result.ok ? { ferramenta: result.name, dados: result.data } : { ferramenta: result.name, erro: result.error }));
  return text.slice(0, RESULT_BUDGET);
}

export function buildAnswerSystem(): string {
  return [
    'Você é a IA do Salvei, app de finanças pessoais. Responda em português brasileiro usando SOMENTE os RESULTADOS das consultas abaixo; eles já foram calculados pelo app com as regras certas. Não some, não estime e não invente valores, meses ou estabelecimentos: copie os valores formatados.',
    '"Minha parte" é o que o usuário paga; "bruto" inclui a parte de outras pessoas. Priorize minha parte e diga quando citar bruto.',
    'Mês "em andamento" é parcial; mês "fechado" está completo — nunca chame um mês fechado de parcial.',
    'Meta de guardar: se meta_ja_atingida for true, diga que a meta já foi batida. Senão, "vou conseguir?" se responde por sobra_prevista_cobre_a_meta, deixando claro que é previsão.',
    'Nunca descreva telas, menus ou botões do app nem diga que não pode alterar dados: pelo chat o app apaga, lança e cadastra quando o usuário pede. Se um resultado tiver erro ou vier vazio, diga isso em uma frase e sugira o que o usuário pode fazer. Nunca diga que não tem acesso a outros meses: o app consulta qualquer mês cadastrado.',
    'Você não tem funções para chamar. Formato: retorne só JSON {"blocos":[...],"sugestoes":["até 2 perguntas"]}. Blocos possíveis:',
    '{"tipo":"texto","texto":"1 a 3 frases; **negrito** para o número principal"}',
    '{"tipo":"destaques","itens":[{"rotulo":"Sobra prevista","valor":"R$ 5.667,21","nota":"novembro","tom":"bom"|"ruim"|"neutro"}]} (2 a 4 itens)',
    '{"tipo":"tabela","titulo":"...","colunas":["Categoria","Nov 2026"],"linhas":[["Lazer","R$ 1.030,17"]]} (até 12 linhas, colunas curtas)',
    '{"tipo":"barras","titulo":"...","itens":[{"rotulo":"Lazer","valor":1030.17,"texto":"R$ 1.030,17"}]} (ranking de até 8; valor numérico igual ao texto)',
    '{"tipo":"lista","itens":["..."]}',
    '{"tipo":"aviso","texto":"limitação ou observação curta"}',
    'Sempre comece com um bloco texto que responde direto e diz o período (ex.: "Em novembro, ..."). Para dizer qual mês foi maior/menor ou quanto variou, use o campo resumo de cada linha (ou maior_mes, menor_mes, diferenca, variacoes); nunca compare valores por conta própria. Em comparações, o texto inicial traz o resumo de cada categoria. Depois, se ajudar: destaques só para 1 a 4 números-chave da pergunta; tabela para qualquer lista de itens (compras, contas, estabelecimentos, meses) com as colunas que os dados trazem; barras para ranking de categorias. Nunca use destaques para listar itens.',
    'Tom "bom" só para notícia boa (meta batida, gasto que caiu); "ruim" para alerta; gasto comum é "neutro". Nota de destaque só com informação que está nos resultados. Pergunta simples = 1 ou 2 blocos. Sem markdown de tabela dentro de texto.',
    'Sugestões: perguntas curtas que o USUÁRIO faria a seguir, na voz dele (ex.: "E em outubro?", "Quais compras de lazer?"), nunca perguntas suas para ele.',
  ].join('\n');
}

export type AnswerBlock =
  | { tipo: 'texto'; texto: string }
  | { tipo: 'destaques'; itens: Array<{ rotulo: string; valor: string; nota?: string; tom?: 'bom' | 'ruim' | 'neutro' }> }
  | { tipo: 'tabela'; titulo?: string; colunas: string[]; linhas: string[][] }
  | { tipo: 'barras'; titulo?: string; itens: Array<{ rotulo: string; valor: number; texto: string }> }
  | { tipo: 'lista'; itens: string[] }
  | { tipo: 'aviso'; texto: string };

export interface StructuredAnswer { blocks: AnswerBlock[]; suggestions: string[] }

const str = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

/** Lê e valida a resposta do modelo; blocos malformados são descartados, não quebram a tela. */
export function parseStructuredAnswer(content: string): StructuredAnswer | null {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try { parsed = JSON.parse(match[0]); } catch { return null; }
  }
  const record = parsed as Record<string, unknown>;
  const raw = Array.isArray(record?.blocos) ? record.blocos : Array.isArray(record?.blocks) ? record.blocks : null;
  if (!raw) return null;
  const blocks: AnswerBlock[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const block = item as Record<string, unknown>;
    const type = str(block.tipo ?? block.type);
    if (type === 'texto' || type === 'aviso') {
      const text = str(block.texto ?? block.text);
      if (text) blocks.push({ tipo: type, texto: text.slice(0, 1200) });
    } else if (type === 'destaques' && Array.isArray(block.itens)) {
      const items = block.itens.slice(0, 4).map((entry) => entry as Record<string, unknown>).map((entry) => ({
        rotulo: str(entry.rotulo), valor: str(entry.valor), nota: str(entry.nota) || undefined,
        // Cor só para o que é resultado (sobra, meta, economia); gasto alto ou baixo não é verde nem vermelho.
        tom: (/sobra|meta|guard|econom|folga|saldo|diferen|varia/i.test(str(entry.rotulo)) && ['bom', 'ruim'].includes(str(entry.tom)) ? str(entry.tom) : 'neutro') as 'bom' | 'ruim' | 'neutro',
      })).filter((entry) => entry.rotulo && entry.valor);
      if (items.length) blocks.push({ tipo: 'destaques', itens: items });
    } else if (type === 'tabela' && Array.isArray(block.colunas) && Array.isArray(block.linhas)) {
      const columns = block.colunas.slice(0, 5).map(str);
      const rows = block.linhas.slice(0, 15).filter(Array.isArray).map((row) => columns.map((_, index) => str((row as unknown[])[index])));
      if (columns.length && rows.length) blocks.push({ tipo: 'tabela', titulo: str(block.titulo) || undefined, colunas: columns, linhas: rows });
    } else if (type === 'barras' && Array.isArray(block.itens)) {
      const items = block.itens.slice(0, 8).map((entry) => entry as Record<string, unknown>).map((entry) => ({
        rotulo: str(entry.rotulo), valor: Number(entry.valor), texto: str(entry.texto),
      })).filter((entry) => entry.rotulo && Number.isFinite(entry.valor) && entry.valor >= 0);
      if (items.length) blocks.push({ tipo: 'barras', titulo: str(block.titulo) || undefined, itens: items });
    } else if (type === 'lista' && Array.isArray(block.itens)) {
      const items = block.itens.slice(0, 12).map(str).filter(Boolean);
      if (items.length) blocks.push({ tipo: 'lista', itens: items });
    }
  }
  if (blocks.length === 0) return null;
  // Sugestão é uma pergunta que o usuário toca para enviar; "Quer que eu...?" não serve como pergunta dele.
  const suggestions = Array.isArray(record.sugestoes)
    ? record.sugestoes.map(str).filter((text) => text && text.length <= 80 && !/^(gostaria|quer|deseja|precisa|posso)\b|(^|\s)voc[eê](?=[\s?,.!]|$)|\bposso\b|te ajudar/i.test(text)).slice(0, 2)
    : [];
  return { blocks, suggestions };
}

/** Versão em texto da resposta, para o histórico da conversa e para quem copiar. */
export function blocksToText(answer: StructuredAnswer): string {
  return answer.blocks.map((block) => {
    if (block.tipo === 'texto' || block.tipo === 'aviso') return block.texto;
    if (block.tipo === 'destaques') return block.itens.map((item) => `${item.rotulo}: ${item.valor}${item.nota ? ` (${item.nota})` : ''}`).join('\n');
    if (block.tipo === 'tabela') return [block.titulo, block.colunas.join(' | '), ...block.linhas.map((row) => row.join(' | '))].filter(Boolean).join('\n');
    if (block.tipo === 'barras') return [block.titulo, ...block.itens.map((item) => `${item.rotulo}: ${item.texto}`)].filter(Boolean).join('\n');
    return block.itens.map((item) => `• ${item}`).join('\n');
  }).join('\n\n');
}
