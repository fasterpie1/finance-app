import { describe, expect, it } from 'vitest';
import type { Bill, BudgetMonth, CreditCardInvoice } from '../types';
import { BILL_CATEGORY_LABELS, formatCurrency } from '../types';
import type { AssistantUniverse } from './assistantContext';
import { blocksToText, buildPlannerSystem, parsePlannerOutput, parseStructuredAnswer, runAssistantTools, serializeToolResults } from './assistantTools';
import { answerWithTools } from './assistantToolChat';
import { parseQuickPurchaseDetails, parseQuickPurchaseReply } from './quickPurchase';

const plain = (value: unknown) => JSON.stringify(value).replace(/[\u00a0\u202f]/g, ' ');

function bill(partial: Partial<Bill>): Bill {
  return { id: partial.name ?? 'b', name: 'Conta', category: 'outros', amount: 100, dueDay: 10, type: 'mensal', isPaid: false, month: 'Novembro', note: '', ...partial } as Bill;
}

function invoice(id: string, month: string, items: Array<[string, number, string, string?]>): CreditCardInvoice {
  return {
    id, month, year: 2026, isPaid: false,
    transactions: items.map(([merchant, cents, category, owner], index) => ({
      id: `${id}-${index}`, invoiceId: id, merchant, amountCents: cents, type: 'PURCHASE', owner: (owner ?? 'ME') as 'ME',
      category: category as 'lazer', date: `2026-${month === 'Outubro' ? '10' : month === 'Novembro' ? '11' : '12'}-0${index + 1}`,
      ...(owner === 'SHARED' ? { personalAmountCents: Math.round(cents / 2), thirdPartyName: 'Ana' } : {}),
    })),
  } as CreditCardInvoice;
}

const october: BudgetMonth = { id: 'o', name: 'Outubro', year: 2026, income: 9000, bills: [bill({ name: 'Internet', amount: 240, isPaid: true, month: 'Outubro' })], creditCardInvoices: [invoice('io', 'Outubro', [['IFD*PIZZARIA', 7900, 'lazer'], ['MP *MELIMAIS', 1990, 'assinatura']])] };
const november: BudgetMonth = {
  id: 'n', name: 'Novembro', year: 2026, income: 10228.75, savingsGoal: 5500, savedAmount: 0,
  bills: [bill({ name: 'Internet', amount: 240, isPaid: true }), bill({ name: 'Apple TV', amount: 34.9, category: 'assinatura', isOnCreditCard: false, thirdPartyNames: ['Jéssica'] })],
  creditCardInvoices: [invoice('in', 'Novembro', [['IFD*PIZZARIA', 11406, 'lazer'], ['MP *MELIMAIS', 1990, 'assinatura'], ['JANTAR', 20000, 'lazer', 'SHARED']])],
};
const december: BudgetMonth = { id: 'd', name: 'Dezembro', year: 2026, income: 8949.18, bills: [bill({ name: 'Internet', amount: 240, month: 'Dezembro' })], creditCardInvoices: [invoice('id', 'Dezembro', [['MP *MELIMAIS', 1990, 'assinatura']])] };
const today = new Date(2026, 11, 8);

const universe: AssistantUniverse = {
  months: [october, november, december], cards: [], selectedMonth: december,
  money: (amount) => formatCurrency(amount),
  categoryLabel: (category) => BILL_CATEGORY_LABELS[category as keyof typeof BILL_CATEGORY_LABELS] ?? category,
  categoryNames: ['Lazer', 'Assinatura', 'Internet'],
  dashboard: { totalPlanned: 0, totalPaid: 0, remaining: 0 },
};

describe('ferramentas da IA', () => {
  it('meta: a previsão de sobra responde se vai bater, mesmo sem nada guardado ainda', () => {
    const [result] = runAssistantTools([{ name: 'resumo_mes', args: { mes: 'mês passado' } }], universe, today);
    const data = result.data as { mes: string; situacao: string; meta_de_guardar: Record<string, unknown> };
    expect(data.mes).toBe('Novembro 2026');
    expect(data.situacao).toBe('fechado');
    expect(data.meta_de_guardar.sobra_prevista_cobre_a_meta).toBe(true);
  });

  it('enxerga meses anteriores e compara categorias com diferença pronta', () => {
    const [result] = runAssistantTools([{ name: 'gastos_por_categoria', args: { meses: ['Outubro 2026', 'Novembro 2026'], fonte: 'cartao' } }], universe, today);
    const text = plain(result.data);
    expect(text).toContain('"categoria":"Lazer","Outubro 2026":"R$ 79,00","Novembro 2026":"R$ 214,06"');
    expect(text).toContain('"diferenca":"+R$ 135,06 (+171%)"');
    expect(text).toContain('"diferenca":"igual"');
    expect(text).toContain('"maior_mes":"igual em todos os meses"');
  });

  it('lista só os lançamentos meus, sem a parte da Ana', () => {
    const [result] = runAssistantTools([{ name: 'lancamentos', args: { mes: 'Novembro 2026', categoria: 'Lazer', dono: 'compartilhado' } }], universe, today);
    expect(plain(result.data)).toContain('"estabelecimento":"JANTAR"');
    expect(plain(result.data)).toContain('"bruto":"R$ 200,00","minha_parte":"R$ 100,00"');
  });

  it('acha uma assinatura pelo nome em vários meses e diz se já é conta fixa', () => {
    const [result] = runAssistantTools([{ name: 'historico_estabelecimento', args: { busca: 'melimais' } }], { ...universe, selectedMonth: november }, today);
    const data = result.data as { ja_cadastrado_como_conta_fixa: unknown; meses: Array<{ vezes: number }> };
    expect(data.ja_cadastrado_como_conta_fixa).toBe('não');
    expect(data.meses.map((month) => month.vezes)).toEqual([1, 1, 1]);
  });

  it('candidatos a fixo usam os meses fechados', () => {
    const [result] = runAssistantTools([{ name: 'candidatos_a_conta_fixa', args: { ultimos: 2 } }], universe, today);
    const data = result.data as { meses: string[]; itens: Array<{ nome: string }> };
    expect(data.meses).toEqual(['Outubro 2026', 'Novembro 2026']);
    expect(data.itens.map((item) => item.nome).join(' ')).toMatch(/MELIMAIS/i);
  });

  it('contas fixas mostram a divisão', () => {
    const [result] = runAssistantTools([{ name: 'contas_fixas', args: { mes: 'Novembro 2026' } }], universe, today);
    expect(plain(result.data)).toContain('"nome":"Apple TV","categoria":"Assinatura","valor":"R$ 34,90","minha_parte":"R$ 17,45","dividida_com":"Jéssica"');
  });

  it('ferramenta inventada ou mês inexistente vira erro explicado, não quebra', () => {
    const results = runAssistantTools([{ name: 'apagar_tudo' }, { name: 'resumo_mes', args: { mes: 'Março 2020' } }], universe, today);
    expect(results.map((result) => result.ok)).toEqual([false, false]);
    expect(serializeToolResults(results)).toContain('erro');
  });

  it('o planejador recebe o calendário certo', () => {
    const system = buildPlannerSystem(universe, today);
    expect(system).toContain('Mês atual: Dezembro 2026. Mês passado: Novembro 2026.');
  });
});

describe('formato das respostas', () => {
  it('lê o plano e ignora ferramentas desconhecidas', () => {
    expect(parsePlannerOutput('{"ferramentas":[{"nome":"resumo_mes","args":{"mes":"Novembro 2026"}},{"nome":"x"}]}'))
      .toEqual({ calls: [{ name: 'resumo_mes', args: { mes: 'Novembro 2026' } }], reply: undefined });
    expect(parsePlannerOutput('{"ferramentas":[],"resposta":"Oi!"}')).toEqual({ calls: [], reply: 'Oi!' });
    expect(parsePlannerOutput('sem json')).toBeNull();
  });

  it('valida blocos e descarta o que veio quebrado', () => {
    const answer = parseStructuredAnswer(JSON.stringify({
      blocos: [
        { tipo: 'destaques', itens: [{ rotulo: 'Sobra prevista', valor: 'R$ 5.667,21', tom: 'bom' }, { rotulo: '' }] },
        { tipo: 'tabela', colunas: ['Categoria', 'Nov'], linhas: [['Lazer', 'R$ 1.030,17']] },
        { tipo: 'barras', itens: [{ rotulo: 'Lazer', valor: 'abc', texto: 'x' }] },
        { tipo: 'desconhecido' },
      ],
      sugestoes: ['E em outubro?'],
    }));
    expect(answer?.blocks.map((block) => block.tipo)).toEqual(['destaques', 'tabela']);
    expect(blocksToText(answer!)).toContain('Lazer | R$ 1.030,17');
  });

  it('fluxo completo: plano → app calcula → resposta em blocos', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const replies = [
      '{"ferramentas":[{"nome":"resumo_mes","args":{"mes":"Novembro 2026"}}]}',
      '{"blocos":[{"tipo":"texto","texto":"Sim, a previsão cobre a meta."}]}',
    ];
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'vou bater a meta de novembro?' }], async (request) => { sent.push(request); return replies.shift()!; }, today);
    expect(outcome?.kind).toBe('answer');
    const answerSystem = String((sent[1].messages as Array<{ content: string }>)[0].content);
    expect(answerSystem.replace(/[\u00a0\u202f]/g, ' ')).toContain('"sobra_prevista_cobre_a_meta":true');
  });
});

describe('lançamento rápido', () => {
  it('entende "1 real"', () => {
    expect(parseQuickPurchaseDetails('Almoço 1 real, categoria alimentação, comprei hoje, no débito', ['Alimentação']).amount).toBe(1);
  });
  it('"Confirmado" não vira nome da compra', () => {
    expect(parseQuickPurchaseReply('Confirmado', 'name', [])).toEqual({});
    expect(parseQuickPurchaseReply('Teste comida', 'name', [])).toEqual({ name: 'Teste comida' });
  });
});

describe('recusa de função nativa', () => {
  it('tenta de novo uma vez quando a Groq recusa a chamada de função', async () => {
    const { GroqRequestError, classifyGroqError } = await import('./groq');
    expect(classifyGroqError('Tool choice is none, but model called a tool', 400).kind).toBe('format');
    let calls = 0;
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'oi' }], async () => {
      calls += 1;
      if (calls === 1) throw new GroqRequestError('Tool choice is none, but model called a tool', 'format');
      return '{"consultas":[],"resposta":"Oi! Posso ajudar com seus gastos."}';
    }, today);
    expect(calls).toBe(2);
    expect(outcome).toEqual({ kind: 'text', text: 'Oi! Posso ajudar com seus gastos.' });
  });
});

describe('comparações prontas e busca por palavra', () => {
  it('três meses: maior mês, menor mês e variação de um para o outro', () => {
    const [result] = runAssistantTools([{ name: 'gastos_por_categoria', args: { meses: ['Outubro 2026', 'Novembro 2026', 'Dezembro 2026'], categoria: 'Lazer' } }], universe, today);
    const text = plain(result.data);
    expect(text).toContain('"maior_mes":"Novembro 2026 (R$ 214,06)"');
    expect(text).toContain('Outubro 2026 → Novembro 2026: +R$ 135,06 (+171%)');
  });
  it('"Apple TV" acha a conta fixa Apple TV e qualquer cobrança com "apple"', () => {
    const [result] = runAssistantTools([{ name: 'historico_estabelecimento', args: { busca: 'Apple TV' } }], { ...universe, selectedMonth: november }, today);
    expect(plain(result.data)).toContain('Apple TV (R$ 34,90, dia 10)');
  });
  it('cor verde/vermelha só em resultado, e sugestões na voz do usuário', () => {
    const answer = parseStructuredAnswer('{"blocos":[{"tipo":"destaques","itens":[{"rotulo":"Lazer","valor":"R$ 1,00","tom":"bom"},{"rotulo":"Sobra prevista","valor":"R$ 2,00","tom":"bom"}]}],"sugestoes":["Quer que eu mostre mais?","E em outubro?"]}');
    expect(answer?.blocks[0]).toMatchObject({ itens: [{ tom: 'neutro' }, { tom: 'bom' }] });
    expect(answer?.suggestions).toEqual(['E em outubro?']);
  });
});

describe('meses fechados e várias categorias', () => {
  it('lista explícita com o mês em andamento: fica de fora quando pedem meses fechados', () => {
    const [result] = runAssistantTools([{ name: 'gastos_por_categoria', args: { meses: ['Outubro 2026', 'Novembro 2026', 'Dezembro 2026'], excluir_atual: true, categorias: ['Lazer', 'Assinatura'] } }], universe, today);
    const data = result.data as { meses: string[]; rows: Array<{ categoria: string; resumo: string }> };
    expect(data.meses).toEqual(['Outubro 2026 (fechado)', 'Novembro 2026 (fechado)']);
    expect(data.rows.map((row) => row.categoria)).toEqual(['Lazer', 'Assinatura']);
    expect(data.rows[0].resumo.replace(/[\u00a0\u202f]/g, ' ')).toBe('Lazer: maior em Novembro 2026 (R$ 214,06), menor em Outubro 2026 (R$ 79,00); Outubro→Novembro +R$ 135,06 (+171%)');
  });
});

describe('regras fixas no fluxo', () => {
  it('"meses fechados" tira o mês em andamento mesmo se o modelo esquecer', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const replies = ['{"consultas":[{"nome":"gastos_por_categoria","args":{"meses":["Outubro 2026","Novembro 2026","Dezembro 2026"]}}]}', '{"blocos":[{"tipo":"texto","texto":"ok"}]}'];
    await answerWithTools(universe, [{ role: 'user', content: 'compare os últimos 3 meses fechados' }], async (request) => { sent.push(request); return replies.shift()!; }, today);
    expect(String((sent[1].messages as Array<{ content: string }>)[0].content)).not.toContain('Dezembro 2026 (em andamento');
  });
  it('sugestão com "você" é descartada', () => {
    expect(parseStructuredAnswer('{"blocos":[{"tipo":"texto","texto":"a"}],"sugestoes":["Quais outras categorias você quer analisar?","E em outubro?"]}')?.suggestions).toEqual(['E em outubro?']);
  });
});

describe('pedido de mudança no planejador', () => {
  it('"acao": true devolve o pedido para o fluxo de ações', async () => {
    const { parsePlannerOutput } = await import('./assistantTools');
    expect(parsePlannerOutput('{"consultas":[],"acao":true}')).toEqual({ calls: [], action: true });
  });
});

describe('análise e economia', () => {
  it('pedido de análise vai direto às contas prontas de economia, sem gastar o planejador', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'Vendo minhas compras no cartão e pix onde posso economizar?' }], async (request) => { sent.push(request); return '{"blocos":[{"tipo":"texto","texto":"ok"},{"tipo":"aviso","texto":"renegocie os custos listados no relatório"}]}'; }, today);
    expect(sent).toHaveLength(1);
    const system = String((sent[0].messages as Array<{ content: string }>)[0].content).replace(/[\u00a0\u202f]/g, ' ');
    expect(system).toContain('ANÁLISE PEDIDA');
    expect(system).toContain('"base":"média de Outubro, Novembro (meses fechados)"');
    expect(system).toContain('Lazer: média de R$ 146,53/mês. Cortar 20% libera cerca de R$ 29,31/mês. Seu melhor mês foi Outubro, com R$ 79,00. Onde mais pesa: IFD PIZZARIA');
    // Dezembro está em andamento: vem em frase pronta e nunca entra na média.
    expect(system).toContain('Dezembro (em andamento) soma R$ 0,00 em compras do dia a dia até agora');
    // O aviso vago do modelo sai; entra o aviso do app com os custos fixos de verdade.
    const avisos = outcome?.kind === 'answer' ? outcome.answer.blocks.filter((block) => block.tipo === 'aviso') : [];
    expect(avisos).toHaveLength(1);
    expect(JSON.stringify(avisos[0]).replace(/[\u00a0\u202f]/g, ' ')).toContain('Custos fixos ficam fora dos cortes rápidos (só renegociando): Outros R$ 240,00/mês');
  });
  it('assinatura que parou de vir não entra na soma das ativas', () => {
    const [result] = runAssistantTools([{ name: 'onde_economizar', args: {} }], { ...universe, months: [october, { ...november, bills: [], creditCardInvoices: [invoice('in', 'Novembro', [['IFD*PIZZARIA', 11406, 'lazer']])] }, { ...december, creditCardInvoices: [] }] }, today);
    const text = plain(result.data);
    expect(text).not.toContain('Assinaturas ativas');
    expect(text).toContain('Não vieram em Novembro: MP MELIMAIS');
  });
  it('"em qual parte do mês" responde por períodos, com o mês citado', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'Em qual parte do mês gastei mais em novembro?' }], async (request) => { sent.push(request); return '{"blocos":[{"tipo":"texto","texto":"ok"}]}'; }, today);
    expect(sent).toHaveLength(1);
    const system = String((sent[0].messages as Array<{ content: string }>)[0].content).replace(/[\u00a0\u202f]/g, ' ');
    expect(system).toContain('PERGUNTA SOBRE PARTE DO MÊS');
    expect(system).toContain('"meses":["Novembro 2026 (fechado)"]');
    expect(system).toContain('"parte_com_mais_compras":"Início (dias 1 a 10): R$ 214,06 (100% das compras)"');
    expect(system).not.toContain('"ferramenta":"gastos_por_categoria"');
    // Se o modelo esquecer, o app completa com onde mais gastou.
    expect(JSON.stringify(outcome)).toContain('Onde mais gastou no início: IFD PIZZARIA');
  });
  it('"apaga" com "fim do mês" segue pelo planejador (pode ser ação)', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'apaga a compra do fim do mês' }], async () => '{"consultas":[],"acao":true}', today);
    expect(outcome).toEqual({ kind: 'action' });
  });
  it('parte do mês sem mês citado olha os meses fechados', () => {
    const [result] = runAssistantTools([{ name: 'gastos_por_parte_do_mes', args: {} }], universe, today);
    const text = plain(result.data);
    expect(text).toContain('"meses":["Outubro 2026 (fechado)","Novembro 2026 (fechado)"]');
    expect(text).toContain('"contas_por_vencimento"');
  });
  it('limite por minuto da Groq: espera os segundos e tenta de novo sozinho', async () => {
    const { GroqRequestError } = await import('./groq');
    const { setToolChatWait } = await import('./assistantToolChat');
    const waits: number[] = [];
    setToolChatWait(async (ms) => { waits.push(ms); });
    let calls = 0;
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'oi' }], async () => {
      calls += 1;
      if (calls === 1) throw new GroqRequestError('rate limit', 'rate_limit', 4, 'groq');
      return '{"consultas":[],"resposta":"Oi!"}';
    }, today);
    expect(waits).toEqual([5000]);
    expect(outcome).toEqual({ kind: 'text', text: 'Oi!' });
  });
  it('barras sempre do maior para o menor', () => {
    const answer = parseStructuredAnswer('{"blocos":[{"tipo":"barras","itens":[{"rotulo":"Compras","valor":181.1,"texto":"R$ 181,10"},{"rotulo":"Financiamento","valor":692.51,"texto":"R$ 692,51"}]}]}');
    expect(answer?.blocks[0]).toMatchObject({ itens: [{ rotulo: 'Financiamento' }, { rotulo: 'Compras' }] });
  });
  it('o planejador devolve pedido de mudança para as ações', async () => {
    const outcome = await answerWithTools(universe, [{ role: 'user', content: 'some com essa compra' }], async () => '{"consultas":[],"acao":true}', today);
    expect(outcome).toEqual({ kind: 'action' });
  });
});
