import { getMonthIndex, type BudgetMonth } from '../types';
import { centsToAmount } from './cardTransactions';
import { normalizeChargeName } from './recurringCharges';
import { getSpendingEntries } from './spendingInsights';
import { getFinancingPlans, getInstallmentPlans, getInstallmentProjection, getMonthOffsetLabel, getSubscriptionSummary } from './monthOverview';
import type { AssistantUniverse } from './assistantContext';

/**
 * Fatos que a IA precisa e que o app calcula sozinho, em poucas linhas: o período que a pergunta
 * pede, se cada mês já fechou, compras que se repetem, parcelas e como cada parte do app funciona.
 * Tudo aqui é local e determinístico: a IA só raciocina sobre o resultado, não recalcula nada.
 */

function normalize(value: string): string {
  return value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
}

const NUMBER_WORDS: Record<string, number> = { dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, two: 2, three: 3, four: 4, five: 5, six: 6, twelve: 12 };
const MONTH_KEYS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MONTH_KEYS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function monthOrder(month: Pick<BudgetMonth, 'name' | 'year'>): number {
  return month.year * 12 + getMonthIndex(month.name);
}

function label(month: BudgetMonth): string {
  return `${month.name} ${month.year}`;
}

export type MonthStatus = 'closed' | 'current' | 'future';

/** Pelo calendário de hoje, não pelo mês aberto na tela: novembro já fechou mesmo com janeiro aberto. */
export function getMonthStatus(month: Pick<BudgetMonth, 'name' | 'year'>, today = new Date()): MonthStatus {
  const order = monthOrder(month);
  const now = today.getFullYear() * 12 + today.getMonth();
  return order < now ? 'closed' : order === now ? 'current' : 'future';
}

export function describeMonthStatus(month: BudgetMonth, today = new Date()): string {
  const status = getMonthStatus(month, today);
  if (status === 'closed') return 'encerrado';
  if (status === 'future') return 'futuro, só previsões';
  const days = new Date(month.year, getMonthIndex(month.name) + 1, 0).getDate();
  return `em andamento (dia ${today.getDate()} de ${days})`;
}

/** O mês do calendário de hoje, se estiver cadastrado. */
export function getCalendarMonth(universe: Pick<AssistantUniverse, 'months'>, today = new Date()): BudgetMonth | undefined {
  return universe.months.find((month) => getMonthStatus(month, today) === 'current');
}

export interface QuestionPeriod {
  months: BudgetMonth[];
  /** Texto curto que explica a escolha, para a IA repetir ao usuário se precisar. */
  description: string;
  explicit: boolean;
}

function monthsByName(universe: Pick<AssistantUniverse, 'months'>, key: string, today: Date): BudgetMonth | undefined {
  const index = MONTH_KEYS.indexOf(key) >= 0 ? MONTH_KEYS.indexOf(key) : MONTH_KEYS_EN.indexOf(key);
  if (index < 0) return undefined;
  const nowOrder = today.getFullYear() * 12 + today.getMonth();
  // Sem ano: o mais recente que não está no futuro; se só existir no futuro, o mais próximo.
  const candidates = universe.months.filter((month) => getMonthIndex(month.name) === index).sort((a, b) => monthOrder(b) - monthOrder(a));
  return candidates.find((month) => monthOrder(month) <= nowOrder) ?? candidates.at(-1);
}

/**
 * Período pedido na pergunta: "últimos 3 meses", "tirando dezembro", "setembro, outubro e novembro",
 * "mês passado", "este mês". Meses relativos usam o calendário de hoje. Sem período explícito,
 * devolve os 3 meses encerrados mais recentes (bom padrão para hábitos e repetições).
 */
export function resolveQuestionPeriod(universe: Pick<AssistantUniverse, 'months' | 'selectedMonth'>, question: string, today = new Date(), fallbackCount = 3): QuestionPeriod {
  const value = normalize(question);
  const sorted = [...universe.months].sort((a, b) => monthOrder(a) - monthOrder(b));
  const excluded = new Set<string>();
  for (const match of value.matchAll(/\b(?:tirando|sem|exceto|menos|fora|excluindo|nao inclua|nao incluir|without|except|excluding)\s+(?:o mes de\s+|o\s+|a\s+)?([a-z]+)/g)) {
    const month = monthsByName(universe, match[1], today);
    if (month) excluded.add(month.id);
    if (/^(este|esse|atual)$/.test(match[1])) {
      const current = getCalendarMonth(universe, today);
      if (current) excluded.add(current.id);
    }
  }
  const allowed = (month: BudgetMonth) => !excluded.has(month.id) && getMonthStatus(month, today) !== 'future';
  // "últimos 3 meses" e também "últimos 3 tirando dezembro meses" (a ordem que a pessoa digita varia).
  const lastMatch = /\b(?:meses|months)\b/.test(value) ? value.match(/\b(?:ultimos|ultimas|last)\s+(\d{1,2}|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|two|three|four|five|six|twelve)\b/) : null;
  const named = [...value.matchAll(/\b([a-z]+)\b/g)].map((match) => match[1]).filter((word) => MONTH_KEYS.includes(word) || MONTH_KEYS_EN.includes(word));
  const excludedNames = new Set([...value.matchAll(/\b(?:tirando|sem|exceto|menos|fora|excluindo|without|except|excluding)\s+(?:o mes de\s+|o\s+|a\s+)?([a-z]+)/g)].map((match) => match[1]));
  const included = named.filter((word) => !excludedNames.has(word));
  const suffix = excluded.size ? ` (sem ${sorted.filter((month) => excluded.has(month.id)).map(label).join(', ')})` : '';

  if (lastMatch) {
    const count = Number(lastMatch[1]) || NUMBER_WORDS[lastMatch[1]] || fallbackCount;
    const months = sorted.filter(allowed).slice(-count);
    return { months, description: `últimos ${count} meses${suffix}: ${months.map(label).join(', ') || 'nenhum cadastrado'}`, explicit: true };
  }
  if (included.length > 0) {
    const months = [...new Set(included.map((word) => monthsByName(universe, word, today)).filter((month): month is BudgetMonth => Boolean(month)))]
      .filter((month) => !excluded.has(month.id))
      .sort((a, b) => monthOrder(a) - monthOrder(b));
    if (included.length >= 2 && /\b(a|ate|to)\b/.test(value) && months.length === 2) {
      const [from, to] = months;
      const range = sorted.filter((month) => monthOrder(month) >= monthOrder(from) && monthOrder(month) <= monthOrder(to) && !excluded.has(month.id));
      return { months: range, description: `de ${label(from)} a ${label(to)}${suffix}`, explicit: true };
    }
    return { months, description: months.map(label).join(', ') || 'mês citado não cadastrado', explicit: true };
  }
  if (/\b(mes passado|mes anterior|last month|previous month)\b/.test(value)) {
    const current = getCalendarMonth(universe, today);
    const previous = current
      ? sorted.filter((month) => monthOrder(month) < monthOrder(current)).at(-1)
      : sorted.filter((month) => getMonthStatus(month, today) === 'closed').at(-1);
    return { months: previous ? [previous] : [], description: previous ? `mês passado: ${label(previous)}` : 'mês passado não cadastrado', explicit: true };
  }
  if (/\b(este mes|esse mes|neste mes|nesse mes|mes atual|this month|current month)\b/.test(value)) {
    const current = getCalendarMonth(universe, today) ?? universe.selectedMonth;
    return { months: [current], description: `este mês: ${label(current)}`, explicit: true };
  }
  const months = sorted.filter((month) => getMonthStatus(month, today) === 'closed' && !excluded.has(month.id)).slice(-fallbackCount);
  const fallback = months.length > 0 ? months : sorted.filter(allowed).slice(-fallbackCount);
  return { months: fallback, description: `sem período na pergunta; usando ${fallback.map(label).join(', ')}${suffix}`, explicit: false };
}

/** Uma linha com hoje, o mês do calendário e o mês aberto na tela, para nunca confundir os três. */
export function buildTimeSection(universe: AssistantUniverse, today = new Date()): string {
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const current = getCalendarMonth(universe, today);
  const screen = universe.selectedMonth;
  return `HOJE: ${date}. Mês do calendário: ${current ? label(current) : 'não cadastrado'}. Mês aberto na tela: ${label(screen)} (${describeMonthStatus(screen, today)}). "Mês passado" e "este mês" seguem o calendário, não a tela. Só o mês do calendário está em andamento; meses anteriores estão encerrados.`;
}

/** Como cada produto do app funciona, só nas linhas que a pergunta precisa. */
export function buildAppKnowledgeSection(topics: Array<'budget' | 'owner' | 'bills' | 'card' | 'installments' | 'subscriptions' | 'recurring' | 'goal'>): string {
  const lines: Record<(typeof topics)[number], string> = {
    budget: 'Sobra prevista = entrada do mês − contas do mês (inclui minha parte da fatura). Pode gastar = sobra prevista − meta financeira. Não é saldo bancário.',
    owner: 'Minha parte é o que é do usuário; terceiros e a parte dividida ficam fora. "Só meus" = minha parte.',
    bills: 'Contas: mensal e fixa repetem todo mês; variável é compra avulsa; parcela é compra parcelada (N de M). Paga ≠ vencida.',
    card: 'Cartão: a fatura soma as compras do cartão no mês; Débito/Pix fica fora da fatura. Cada cartão tem fatura própria.',
    installments: 'Parcelas já assumidas comprometem os próximos meses até a última parcela; o app projeta quanto cada mês já está comprometido.',
    subscriptions: 'Assinatura é a categoria Assinatura (streaming, apps, nuvem). Costuma ter o mesmo valor todo mês.',
    recurring: 'Gasto fixo candidato: aparece em todos ou quase todos os meses do período com valor parecido, ou é assinatura. Se já está cadastrado como conta mensal/fixa, não é novidade.',
    goal: 'Meta financeira é o valor a guardar no mês; guardado é o que o usuário informou. Limites por categoria só existem se cadastrados.',
  };
  return `COMO O APP FUNCIONA:\n${[...new Set(topics)].map((topic) => `- ${lines[topic]}`).join('\n')}`;
}

export interface RepeatedCharge {
  name: string;
  category?: string;
  months: BudgetMonth[];
  averageCents: number;
  minCents: number;
  maxCents: number;
  isSubscription: boolean;
  alreadyFixed: boolean;
  source: 'card' | 'account' | 'both';
}

/**
 * Compras do usuário (minha parte) que se repetem nos meses do período. Junta nomes iguais com
 * o mesmo normalizador das assinaturas; parcelas ficam de fora (já têm data para acabar).
 */
export function findRepeatedCharges(months: BudgetMonth[], source: 'all' | 'card' | 'account' = 'all'): RepeatedCharge[] {
  type Group = { name: string; category?: string; perMonth: Map<string, number>; sources: Set<'card' | 'account'>; months: BudgetMonth[]; subscription: boolean; fixed: boolean };
  const groups = new Map<string, Group>();
  for (const month of months) {
    const fixedNames = new Set(month.bills.filter((bill) => bill.type === 'mensal' || bill.type === 'fixa').map((bill) => normalizeChargeName(bill.name)));
    for (const entry of getSpendingEntries(month, source === 'all' ? 'all' : source, true)) {
      if (entry.isInstallment || entry.cents <= 0) continue;
      const key = normalizeChargeName(entry.merchant);
      if (!key) continue;
      const group: Group = groups.get(key) ?? { name: entry.merchant, category: entry.category, perMonth: new Map<string, number>(), sources: new Set<'card' | 'account'>(), months: [], subscription: false, fixed: false };
      if (!group.perMonth.has(month.id)) group.months.push(month);
      group.perMonth.set(month.id, (group.perMonth.get(month.id) ?? 0) + entry.cents);
      group.sources.add(entry.source);
      group.subscription ||= entry.category === 'assinatura';
      group.fixed ||= entry.id.startsWith('bill:') && fixedNames.has(key);
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .filter((group) => group.months.length >= 2 || group.subscription)
    .map((group) => {
      const values = [...group.perMonth.values()];
      return {
        name: group.name,
        category: group.category,
        months: group.months.sort((a, b) => monthOrder(a) - monthOrder(b)),
        averageCents: Math.round(values.reduce((sum, cents) => sum + cents, 0) / values.length),
        minCents: Math.min(...values),
        maxCents: Math.max(...values),
        isSubscription: group.subscription,
        alreadyFixed: group.fixed,
        source: (group.sources.size > 1 ? 'both' : [...group.sources][0]) as RepeatedCharge['source'],
      };
    })
    .sort((a, b) => b.months.length - a.months.length || Number(b.isSubscription) - Number(a.isSubscription) || b.averageCents - a.averageCents);
}

function shortMonth(month: BudgetMonth): string {
  return month.name.slice(0, 3).toLocaleLowerCase('pt-BR');
}

export function buildRepeatedChargesSection(universe: AssistantUniverse, period: QuestionPeriod, source: 'all' | 'card' | 'account', maxLines = 15): string {
  const money = (cents: number) => universe.money(centsToAmount(cents));
  const total = period.months.length;
  const rows = findRepeatedCharges(period.months, source);
  const sourceLabel = source === 'card' ? 'só cartão' : source === 'account' ? 'só fora do cartão (Débito/Pix e contas)' : 'cartão e fora do cartão';
  const header = `REPETIÇÕES (minha parte, ${sourceLabel}, ${period.description}; parcelas excluídas):`;
  if (total === 0) return `${header}\nNenhum mês encerrado nesse período.`;
  if (rows.length === 0) return `${header}\nNenhuma compra se repete em 2 ou mais desses ${total} meses.`;
  const lines = rows.slice(0, maxLines).map((row) => {
    const stable = row.maxCents - row.minCents <= Math.max(500, row.averageCents * 0.15);
    const tags = [
      `${row.months.length}/${total} meses (${row.months.map(shortMonth).join(',')})`,
      `média ${money(row.averageCents)}`,
      stable ? 'valor estável' : `varia ${money(row.minCents)}–${money(row.maxCents)}`,
      row.isSubscription ? 'assinatura' : '',
      row.alreadyFixed ? 'já cadastrada como fixa' : '',
    ].filter(Boolean).join(' | ');
    return `- ${row.name}${row.category ? ` [${universe.categoryLabel(row.category as never)}]` : ''}: ${tags}`;
  });
  const hidden = rows.length > maxLines ? `\n(+${rows.length - maxLines} itens menores omitidos)` : '';
  return `${header}\n${lines.join('\n')}${hidden}`;
}

export function buildInstallmentsSection(universe: AssistantUniverse, month: BudgetMonth, maxLines = 12): string {
  const money = (cents: number) => universe.money(centsToAmount(cents));
  const plans = getInstallmentPlans(month);
  const financing = getFinancingPlans(month).map((plan) => `FINANCIAMENTO (custo fixo, fora das parcelas): ${plan.name} ${money(plan.monthlyCents)}/mês, parcela ${plan.current} de ${plan.total}, última em ${getMonthOffsetLabel(month, plan.total - plan.current)}`).join('\n');
  const tail = financing ? `\n${financing}` : '';
  if (plans.length === 0) return `PARCELAS (${label(month)}): nenhuma compra parcelada.${tail}`;
  const projection = getInstallmentProjection(plans, 6);
  const ahead = projection.map((cents, offset) => `${getMonthOffsetLabel(month, offset)} ${money(cents)}`).join(' | ');
  const lines = plans.slice(0, maxLines).map((plan) => `- ${plan.name}: ${money(plan.monthlyCents)}/mês, parcela ${plan.current} de ${plan.total}, falta ${money(plan.monthlyCents * (plan.total - plan.current + 1))}, última em ${getMonthOffsetLabel(month, plan.total - plan.current)}`);
  return `PARCELAS a partir de ${label(month)} (minha parte): ${plans.length} em andamento.\nComprometido por mês: ${ahead}\n${lines.join('\n')}${tail}`;
}

export function buildSubscriptionsLine(universe: AssistantUniverse, month: BudgetMonth): string {
  const summary = getSubscriptionSummary(month);
  return `Assinaturas lançadas em ${label(month)}: ${summary.count} (${universe.money(centsToAmount(summary.cents))}).`;
}

/** Gasto por categoria (minha parte) em cada mês do período, numa tabela compacta. */
export function buildPeriodCategorySection(universe: AssistantUniverse, period: QuestionPeriod, source: 'all' | 'card' | 'account', categoryFilter?: string, maxLines = 12): string {
  const money = (cents: number) => universe.money(centsToAmount(cents));
  const totals = new Map<string, Map<string, number>>();
  for (const month of period.months) {
    for (const entry of getSpendingEntries(month, source === 'all' ? 'all' : source)) {
      const name = entry.category ? universe.categoryLabel(entry.category) : 'Sem categoria';
      if (categoryFilter && normalize(name) !== normalize(categoryFilter)) continue;
      const row = totals.get(name) ?? new Map<string, number>();
      row.set(month.id, (row.get(month.id) ?? 0) + entry.cents);
      totals.set(name, row);
    }
  }
  const rows = [...totals.entries()]
    .map(([name, perMonth]) => ({ name, perMonth, sum: [...perMonth.values()].reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.sum - a.sum)
    .slice(0, maxLines);
  const head = `GASTO POR CATEGORIA (minha parte, ${source === 'card' ? 'só cartão' : source === 'account' ? 'fora do cartão' : 'tudo'}; ${period.description}). Colunas: ${period.months.map(shortMonth).join(' | ')} | total`;
  if (rows.length === 0) return `${head}\nSem gastos nesse período.`;
  return `${head}\n${rows.map((row) => `- ${row.name}: ${period.months.map((month) => money(row.perMonth.get(month.id) ?? 0)).join(' | ')} | ${money(row.sum)}`).join('\n')}`;
}
