import { describe, expect, it } from 'vitest';
import type { Bill, BudgetMonth, CreditCardInvoice } from '../types';
import { BILL_CATEGORY_LABELS, formatCurrency } from '../types';
import type { AssistantUniverse } from './assistantContext';
import { buildOpeningHighlights, buildRouteAnswer, findSuspiciousMonths, routeCalls, routeQuestion, type Route } from './assistantRouter';
import { runAssistantTools } from './assistantTools';
import { answerWithTools } from './assistantToolChat';

const plain = (value: unknown) => JSON.stringify(value).replace(/[\u00a0\u202f]/g, ' ');

function bill(partial: Partial<Bill>): Bill {
  return { id: partial.name ?? 'b', name: 'Conta', category: 'outros', amount: 100, dueDay: 10, type: 'fixa', isPaid: false, month: 'Novembro', note: '', ...partial } as Bill;
}

const MONTH_NUMBER: Record<string, string> = { Agosto: '08', Setembro: '09', Outubro: '10', Novembro: '11', Dezembro: '12' };

function invoice(id: string, month: string, items: Array<[string, number, string, string?]>): CreditCardInvoice {
  return {
    id, month, year: 2026, isPaid: false,
    transactions: items.map(([merchant, cents, category, owner], index) => ({
      id: `${id}-${index}`, invoiceId: id, merchant, amountCents: cents, type: 'PURCHASE', owner: (owner ?? 'ME') as 'ME',
      category: category as 'lazer', date: `2026-${MONTH_NUMBER[month]}-${String(index + 2).padStart(2, '0')}`,
    })),
  } as CreditCardInvoice;
}

const month = (name: string, items: Array<[string, number, string, string?]>, bills: Bill[] = []): BudgetMonth => ({
  id: name, name, year: 2026, income: 9000, savingsGoal: 2000, bills, creditCardInvoices: [invoice(`i-${name}`, name, items)],
});

const normal: Array<[string, number, string, string?]> = [['IFD*PIZZARIA', 9000, 'lazer'], ['Hambúrguer', 5000, 'lazer'], ['Cinema', 6000, 'lazer'], ['Mercado Assai', 40000, 'alimentacao'], ['Uber', 4000, 'transporte']];
const agosto = month('Agosto', normal);
const setembro = month('Setembro', normal);
const outubro = month('Outubro', [...normal, ['NETFLIX.COM', 5590, 'assinatura'], ['PRESENTE DA ANA', 30000, 'lazer', 'THIRD_PARTY']]);
// Novembro com fatura faltando: quase nada de compra.
const novembro = month('Novembro', [['Padaria', 1500, 'alimentacao'], ['Wellhub', 13750, 'assinatura']], [bill({ name: 'Condomínio', amount: 610, category: 'condominio', isPaid: true })]);
const dezembro = month('Dezembro', [['IFD*PIZZARIA', 12000, 'lazer'], ['Mercado Assai', 30000, 'alimentacao']], [bill({ name: 'Internet', amount: 120, category: 'internet', month: 'Dezembro' })]);
const today = new Date(2026, 11, 15);

const universe: AssistantUniverse = {
  months: [agosto, setembro, outubro, novembro, dezembro], cards: [], selectedMonth: dezembro,
  money: (amount) => formatCurrency(amount),
  categoryLabel: (category) => BILL_CATEGORY_LABELS[category as keyof typeof BILL_CATEGORY_LABELS] ?? category,
  categoryNames: ['Lazer', 'Alimentação', 'Transporte', 'Assinatura', 'Condomínio', 'Internet'],
  dashboard: { totalPlanned: 0, totalPaid: 0, remaining: 0 },
};

const route = (q: string, last?: Route) => routeQuestion(q, universe, last);

describe('roteador local: cada pergunta vai para a consulta certa, sem IA', () => {
  it('perguntas comuns', () => {
    expect(route('Onde posso economizar?')).toEqual({ intent: 'economia' });
    expect(route('Em qual parte do mês gastei mais em novembro?')).toEqual({ intent: 'parte_mes', mes: 'novembro' });
    expect(route('Em qual parte do mês consigo economizar mais?')).toEqual({ intent: 'parte_mes', economia: true });
    expect(route('Quanto gasto com comida?')).toEqual({ intent: 'comida' });
    expect(route('Quanto gastei em dezembro e em quais categorias mais?')).toEqual({ intent: 'categorias', mes: 'dezembro' });
    expect(route('Onde mais gastei no mês passado?')).toEqual({ intent: 'categorias', mes: 'mes passado' });
    expect(route('Quais foram minhas compras de alimentação em novembro?')).toEqual({ intent: 'lista', mes: 'novembro', categoria: 'Alimentação' });
    expect(route('Quanto gastei com transporte?')).toEqual({ intent: 'lista', categoria: 'Transporte' });
    expect(route('Quanto gastei em dezembro?')).toEqual({ intent: 'resumo', mes: 'dezembro' });
    expect(route('Vou conseguir bater a meta?')).toEqual({ intent: 'resumo' });
    expect(route('Quais assinaturas eu pago?')).toEqual({ intent: 'assinaturas' });
    expect(route('Quanto falta das parcelas?')).toEqual({ intent: 'parcelas' });
    expect(route('Quais contas fixas eu tenho?')).toEqual({ intent: 'fixas' });
  });
  it('"maiores" não vira maio, e "compras" genérico não vira a categoria Compras', () => {
    const u = { ...universe, categoryNames: [...universe.categoryNames, 'Compras'] };
    expect(routeQuestion('Quais foram minhas maiores compras em novembro?', u)).toEqual({ intent: 'lista', mes: 'novembro' });
    expect(routeQuestion('Quanto gastei em compras em outubro?', u)).toEqual({ intent: 'lista', mes: 'outubro', categoria: 'Compras' });
    expect(routeQuestion('E só compras?', u, { intent: 'categorias', mes: 'dezembro' })).toEqual({ intent: 'lista', mes: 'dezembro', categoria: 'Compras' });
  });
  it('loja pelo nome: "no Mercado Livre", "no Uber"', () => {
    expect(route('Qual foi a compra mais cara que fiz no Mercado Livre?')).toEqual({ intent: 'loja', busca: 'Mercado Livre' });
    expect(route('Quanto gastei no Uber em outubro?')).toEqual({ intent: 'loja', busca: 'Uber', mes: 'outubro' });
    // Nome que é categoria continua sendo categoria.
    expect(route('Quanto gastei com Transporte?')).toEqual({ intent: 'lista', categoria: 'Transporte' });
  });
  it('"alimentação na categoria lazer" é a comida lançada em Lazer, não o ranking de categorias', () => {
    expect(route('Quanto já gastei com alimentação na categoria lazer esse mês até o momento?')).toEqual({ intent: 'comida', foco: 'lazer', mes: 'este mes' });
    expect(route('Quanto de comida eu lancei em lazer?')).toEqual({ intent: 'comida', foco: 'lazer' });
    expect(route('Quanto gastei na categoria transporte?')).toEqual({ intent: 'lista', categoria: 'Transporte' });
    expect(route('Quais categorias mais pesaram?')).toEqual({ intent: 'categorias' });
  });
  it('pedido de mudança nunca é respondido pelo roteador', () => {
    expect(route('Apaga a compra da padaria')).toBeNull();
    expect(route('Lança uma conta fixa de academia de R$ 99')).toBeNull();
  });
  it('pergunta desconhecida fica para a IA', () => {
    expect(route('Qual foi a compra mais estranha do ano?')).toBeNull();
  });
  it('continuação: "e em outubro?" e "e só lazer?" reaproveitam a pergunta anterior', () => {
    const last: Route = { intent: 'comida', mes: 'novembro' };
    expect(route('E em outubro?', last)).toEqual({ intent: 'comida', mes: 'outubro' });
    expect(route('e no mês passado', { intent: 'categorias', mes: 'dezembro' })).toEqual({ intent: 'categorias', mes: 'mes passado' });
    expect(route('E só lazer?', { intent: 'categorias', mes: 'dezembro' })).toEqual({ intent: 'lista', mes: 'dezembro', categoria: 'Lazer' });
    expect(route('e alimentação?', { intent: 'lista', mes: 'novembro', categoria: 'Lazer' })).toEqual({ intent: 'lista', mes: 'novembro', categoria: 'Alimentação' });
    // Sem pergunta anterior, "e em outubro?" sozinho não diz o que mostrar: vai para a IA.
    expect(route('E em outubro?')).toBeNull();
  });
});

describe('respostas montadas pelo app', () => {
  const answer = (r: Route) => buildRouteAnswer(r, runAssistantTools(routeCalls(r), universe, today), universe, today);

  it('categorias: total da minha parte, barras e terceiro fora', () => {
    const text = plain(answer({ intent: 'categorias', mes: 'outubro' }));
    expect(text).toContain('Em outubro, sua parte somou **R$ 695,90**');
    expect(text).not.toContain('PRESENTE');
    expect(text).toContain('Por categoria · Outubro 2026');
  });
  it('lista só com a minha parte, em tabela', () => {
    const text = plain(answer({ intent: 'lista', mes: 'outubro', categoria: 'Lazer' }));
    expect(text).toContain('Em outubro, 3 lançamentos de lazer somam **R$ 200,00** da sua parte');
    expect(text).toContain('"IFD PIZZARIA","R$ 90,00"');
    expect(text).not.toContain('PRESENTE DA ANA');
  });
  it('resumo do mês com sobra e meta', () => {
    const text = plain(answer({ intent: 'resumo', mes: 'dezembro' }));
    expect(text).toContain('Em dezembro (em andamento)');
    expect(text).toContain('Pela previsão, sobram');
    expect(text).toContain('Pela previsão, a sobra cobre a meta de R$ 2.000,00');
  });
  it('assinaturas: as do mês e as que pararam de vir', () => {
    const text = plain(answer({ intent: 'assinaturas', mes: 'novembro' }));
    expect(text).toContain('Em novembro, suas assinaturas somam **R$ 137,50** (1 cobrança)');
    expect(text).toContain('Estavam em outubro e ainda não vieram: NETFLIX.COM (R$ 55,90)');
  });
  it('loja com nome de duas palavras exige as duas; nome colado ou cortado na fatura também vale', () => {
    const u = { ...universe, months: [month('Outubro', [['MERCADO*MERCADOLIVR', 9300, 'compras'], ['MERCADOLIVRE', 5000, 'compras'], ['Mercado Assai', 29650, 'alimentacao'], ['Mercado', 3550, 'alimentacao']]), dezembro] };
    const r: Route = { intent: 'loja', busca: 'Mercado Livre' };
    const text = plain(buildRouteAnswer(r, runAssistantTools(routeCalls(r), u, today), u, today));
    expect(text).toContain('2 compras com \\"Mercado Livre\\" somam **R$ 143,00**');
    expect(text).not.toContain('Assai');
  });
  it('"maiores compras" sem categoria não traz contas fixas', () => {
    const text = plain(answer({ intent: 'lista', mes: 'novembro' }));
    expect(text).not.toContain('Condomínio');
    expect(text).toContain('Padaria');
  });
  it('loja: total, a mais cara e a tabela com o mês', () => {
    const text = plain(answer({ intent: 'loja', busca: 'Uber' }));
    expect(text).toContain('compras com \\"Uber\\" somam **R$ 120,00** da sua parte. A mais cara foi **R$ 40,00**');
  });
  it('mês que não existe vira frase clara', () => {
    expect(plain(answer({ intent: 'resumo', mes: 'março' }))).toContain('Não encontrei março entre os meses cadastrados');
  });
});

describe('mês com dados faltando', () => {
  it('novembro tem bem menos compras que os outros e é apontado', () => {
    const hits = findSuspiciousMonths(universe, today);
    expect(hits.map((hit) => hit.month.name)).toEqual(['Novembro']);
  });
  it('a análise de economia avisa que novembro puxa a média para baixo', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'Onde posso economizar?' }], async () => { throw new Error('não deveria chamar a IA'); }, today);
    const text = plain(outcome);
    expect(text).toContain('Atenção: novembro tem bem menos compras do dia a dia');
    expect(outcome && 'route' in outcome ? outcome.route : null).toEqual({ intent: 'economia' });
  });
  it('a continuação chega pelo chat sem chamar a IA', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'E em setembro?' }], async () => { throw new Error('não deveria chamar a IA'); }, today, { lastRoute: { intent: 'comida', mes: 'outubro' } });
    expect(plain(outcome)).toContain('Em setembro, comida somou');
  });
});

describe('comida lançada em Lazer', () => {
  it('responde o valor, lista as compras e soma com Alimentação', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'Quanto já gastei com alimentação na categoria lazer esse mês até o momento?' }], async () => { throw new Error('não deveria chamar a IA'); }, today);
    const text = plain(outcome);
    expect(text).toContain('Em dezembro, até agora, a comida que você lançou em Lazer soma **R$ 120,00** da sua parte. Com a categoria Alimentação (R$ 300,00), sua comida dá R$ 420,00.');
    expect(text).toContain('"IFD PIZZARIA","comida fora","R$ 120,00"');
    expect(text).not.toContain('Por categoria');
  });
});

describe('destaques ao abrir o chat', () => {
  it('compras do mês, comida, assinaturas e mês suspeito, cada um com a pergunta pronta', () => {
    const highlights = buildOpeningHighlights(universe, today);
    expect(highlights.map((item) => item.pergunta)).toEqual(['Onde posso economizar?', 'Quanto gasto com comida?', 'Quais foram minhas maiores compras em novembro?']);
    expect(plain(highlights[0])).toContain('Compras do dia a dia · dezembro');
  });
});

describe('intérprete: a IA só entende, o app responde', () => {
  it('lê o JSON da IA e valida mês, categoria e loja', async () => {
    const { parseInterpretation } = await import('./assistantInterpreter');
    expect(parseInterpretation('{"intencao":"comida","mes":"Dezembro 2026","categoria":null,"foco":"lazer"}', universe)).toEqual({ kind: 'route', route: { intent: 'comida', mes: 'Dezembro 2026', foco: 'lazer' } });
    expect(parseInterpretation('{"intencao":"lista","categoria":"lazer","mes":"mês passado"}', universe)).toEqual({ kind: 'route', route: { intent: 'lista', categoria: 'Lazer', mes: 'Novembro 2026' } });
    // Categoria que não existe é descartada; loja sem nome vira "outra".
    expect(parseInterpretation('{"intencao":"lista","categoria":"Pets"}', universe)).toEqual({ kind: 'route', route: { intent: 'lista' } });
    expect(parseInterpretation('{"intencao":"loja"}', universe)).toEqual({ kind: 'outra' });
    expect(parseInterpretation('{"intencao":"acao"}', universe)).toEqual({ kind: 'acao' });
    expect(parseInterpretation('isso não é json', universe)).toBeNull();
    expect(parseInterpretation('{"intencao":"hackear"}', universe)).toBeNull();
  });
  it('pergunta entendida pela IA: resposta do app com "Entendi" no topo; a IA não recebe nenhum dado', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'quanto eu torrei com rango no lazer esse mês?' }], async (request) => {
      sent.push(request);
      return '{"intencao":"comida","mes":"Dezembro 2026","foco":"lazer"}';
    }, today);
    expect(sent).toHaveLength(1);
    const system = String((sent[0].messages as Array<{ content: string }>)[0].content);
    expect(system).not.toContain('R$');
    expect(JSON.stringify(sent[0]).length).toBeLessThan(3500);
    const answer = outcome?.kind === 'answer' ? outcome.answer : null;
    expect(answer?.understood).toBe('comida lançada em Lazer · Dezembro 2026');
    expect(answer?.understoodBy).toBe('ia');
    expect(plain(answer)).toContain('a comida que você lançou em Lazer soma **R$ 120,00**');
  });
  it('IA no limite: o app entende sozinho e responde mesmo assim', async () => {
    const { GroqRequestError } = await import('./groq');
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'Quanto já gastei com alimentação na categoria lazer esse mês?' }], async () => { throw new GroqRequestError('limite', 'rate_limit', 30, 'groq'); }, today);
    const answer = outcome?.kind === 'answer' ? outcome.answer : null;
    expect(answer?.understoodBy).toBe('app');
    expect(answer?.understood).toBe('comida lançada em Lazer · este mês');
  });
  it('a IA diz "outra": segue para o fluxo com consultas (não responde com rota errada)', async () => {
    const sent: string[] = [];
    await answerWithTools(universe, [{ role: 'user', content: 'Qual foi a compra mais estranha do ano?' }], async (request) => {
      const system = String((request.messages as Array<{ content: string }>)[0].content);
      sent.push(system.slice(0, 20));
      return system.startsWith('Você classifica') ? '{"intencao":"outra"}' : '{"consultas":[],"resposta":"ok"}';
    }, today);
    expect(sent.length).toBe(2);
  });
  it('a IA ignora o "na categoria lazer": o sinal claro do texto prevalece', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'Quanto já gastei com alimentação na categoria lazer esse mês até o momento?' }], async () => '{"intencao":"lista","categoria":"Lazer","mes":"Dezembro 2026"}', today);
    const answer = outcome?.kind === 'answer' ? outcome.answer : null;
    expect(answer?.understood).toBe('comida lançada em Lazer · este mês');
  });
  it('a IA diz "outra" mas o app reconhece a pergunta: responde pelo app', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'Quanto eu gastei em lazer?' }], async () => '{"intencao":"outra"}', today);
    expect(outcome?.kind === 'answer' ? outcome.answer.understood : null).toBe('compras de Lazer · este mês');
  });
  it('"vou conseguir guardar?" é o resumo do mês, mesmo se a IA disser economia', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'vou conseguir guardar alguma coisa esse mês?' }], async () => '{"intencao":"economia"}', today);
    expect(outcome?.kind === 'answer' ? outcome.answer.understood : null).toBe('resumo do mês · este mês');
  });
});
