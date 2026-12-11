import { beforeEach, describe, expect, it, vi } from 'vitest';

const { groqCall } = vi.hoisted(() => ({ groqCall: vi.fn() }));
vi.mock('./groq', () => ({ extractWithGroq: groqCall }));

import { extractPurchasesFromImage, extractPurchasesFromText } from './statementImport';
const SETEMBRO = 8;

function rows(...lines: unknown[][]) {
  return { content: JSON.stringify({ p: lines }), truncated: false };
}

describe('orçamento de tokens de saída na importação', () => {
  beforeEach(() => {
    groqCall.mockReset();
  });

  it('pede menos que o teto de 1000 tokens por minuto do plano gratuito', async () => {
    groqCall.mockResolvedValue(rows(['SUBWAY', 45.9, 1, 1, 'alimentacao', 'c', '18/09', '']));
    await extractPurchasesFromImage('base64', 'image/jpeg', SETEMBRO);
    expect(groqCall.mock.calls[0][0].max_tokens).toBeLessThanOrEqual(900);
  });

  it('usa modelo e JSON estruturado também para texto extraído de PDF', async () => {
    groqCall.mockResolvedValue(rows(['SUBWAY', 45.9, 1, 1, 'alimentacao', 'c', '18/09', '']));
    await extractPurchasesFromText('Texto de fatura sem formato local reconhecível.');
    const request = groqCall.mock.calls[0][0];
    expect(request.model).toBe('qwen/qwen3.8-27b');
    expect(request.response_format).toEqual({ type: 'json_object' });
    expect(request.max_tokens).toBe(900);
    expect(request).not.toHaveProperty('max_completion_tokens');
  });

  it('emenda a fatura quando o modelo é cortado no meio', async () => {
    groqCall
      .mockResolvedValueOnce({ content: JSON.stringify({ p: [['CASAS BAHIA', 252.09, 10, 10, 'outros', 'p', '03/01', '3397']] }), truncated: true })
      .mockResolvedValueOnce(rows(['NETSHOES', 199.99, 2, 3, 'compras', 'p', '07/09', '8649']));
    const outcome = await extractPurchasesFromImage('base64', 'image/jpeg', SETEMBRO);
    expect(outcome.complete).toBe(true);
    expect(outcome.purchases.map((p) => p.name)).toEqual(['CASAS BAHIA', 'NETSHOES']);
    expect(groqCall.mock.calls[1][0].messages[1].content[0].text).toContain('CASAS BAHIA 252.09');
  });

  it('não descarta a primeira leitura quando a continuação é barrada pelo limite', async () => {
    groqCall
      .mockResolvedValueOnce({ content: JSON.stringify({ p: [['CASAS BAHIA', 252.09, 10, 10, 'outros', 'p', '03/01', '3397']] }), truncated: true })
      .mockRejectedValueOnce(new Error('Request too large for model qwen/qwen3.8-27b on output tokens per minute (OTPM): Limit 1000, Requested 900'));
    const outcome = await extractPurchasesFromImage('base64', 'image/jpeg', SETEMBRO);
    expect(outcome.purchases).toHaveLength(1);
    expect(outcome.complete).toBe(false);
  });

  it('para de repetir pedidos quando o modelo devolve os mesmos lançamentos', async () => {
    groqCall.mockResolvedValue({ content: JSON.stringify({ p: [['CASAS BAHIA', 252.09, 10, 10, 'outros', 'p', '03/01', '3397']] }), truncated: true });
    const outcome = await extractPurchasesFromImage('base64', 'image/jpeg', SETEMBRO);
    expect(groqCall).toHaveBeenCalledTimes(2);
    expect(outcome.purchases).toHaveLength(1);
    expect(outcome.complete).toBe(false);
  });

  // Duas cervejas de R$ 12 no mesmo dia: a repetição é descartada, a compra nova fica.
  it('mantém a segunda compra igual quando a continuação repete a primeira', async () => {
    const beer = ['QUADRADO DE RIO', 12, 1, 1, 'alimentacao', 'p', '08/09', '8649'];
    groqCall
      .mockResolvedValueOnce({ content: JSON.stringify({ p: [beer] }), truncated: true })
      .mockResolvedValueOnce(rows(beer, beer));
    const outcome = await extractPurchasesFromImage('base64', 'image/jpeg', SETEMBRO);
    expect(outcome.purchases).toHaveLength(2);
    expect(outcome.complete).toBe(true);
  });

  it('trata print de fatura como fatura quando o modelo não marca extrato', async () => {
    groqCall.mockResolvedValue(rows(['SUBWAY', 45.9, 1, 1, 'alimentacao', 'c', '18/09', '']));
    const outcome = await extractPurchasesFromImage('base64', 'image/jpeg', SETEMBRO);
    expect(outcome.kind).toBe('fatura');
  });

  it('detecta extrato de conta e preserva o método de cada linha', async () => {
    groqCall.mockResolvedValue({
      content: JSON.stringify({ k: 'extrato', p: [
        ['UBER TRIP', 24.9, 1, 1, 'transporte', 'c', '08/09', '', 'pix'],
        ['FARMACIA RADAR', 40, 1, 1, 'saude', 'c', '10/09', '', 'DEBITO'],
        ['CONDOMINIO', 350, 1, 1, 'moradia', 'c', '05/09', '', 'boleto'],
      ] }),
      truncated: false,
    });
    const outcome = await extractPurchasesFromImage('base64', 'image/jpeg', SETEMBRO);
    expect(outcome.kind).toBe('extrato');
    expect(outcome.purchases.map((p) => p.method)).toEqual(['pix', 'debito', 'boleto']);
  });
});

describe('falha de JSON estrito da Groq', () => {
  beforeEach(() => groqCall.mockReset());

  it('tenta de novo sem o modo estrito e aproveita a resposta', async () => {
    groqCall
      .mockRejectedValueOnce(new Error("Failed to generate JSON. Please adjust your prompt. See 'failed_generation' for more details."))
      .mockResolvedValueOnce({ content: `Aqui está: ${JSON.stringify({ p: [['SUBWAY', 45.9, 1, 1, 'alimentacao', 'c', '18/09', '']] })}`, truncated: false });
    const outcome = await extractPurchasesFromText('Texto de fatura sem formato local reconhecível.');
    expect(groqCall.mock.calls[1][0].response_format).toBeUndefined();
    expect(outcome.purchases.map((purchase) => purchase.name)).toEqual(['SUBWAY']);
  });

  it('se falhar de novo, mostra mensagem em português', async () => {
    const strictFailure = () => new Error("Failed to generate JSON. Please adjust your prompt. See 'failed_generation' for more details.");
    groqCall.mockRejectedValueOnce(strictFailure()).mockRejectedValueOnce(strictFailure());
    const failure = await extractPurchasesFromText('Texto de fatura sem formato local reconhecível.').catch((error: Error) => error);
    expect(groqCall.mock.calls.length).toBe(2);
    expect(String((failure as Error).message)).toContain('A IA não conseguiu ler esta fatura de uma vez');
  });
});

const NUBANK_PDF = [
  'TRANSAÇÕES', 'Fulano R$ 500,00',
  '05 NOV', '•••• 5190 Leroy Merlin - Parcela 2/6 R$ 221,19',
  '05 NOV', '•••• 5190 Apaixonados Por Quatro - Parcela 6/10 R$ 24,36',
  '05 NOV', '•••• 5190 Apaixonados Por Quatro - Parcela 6/10 R$ 75,59',
  '24 NOV', '•••• 5190 App *Dis00b0y R$ 39,00',
  '24 NOV', 'Crédito de Confiança de "App *Dis00b0y" −R$ 39,00',
  '30 NOV', 'Estorno de "App *Dis00b0y" −R$ 39,00',
  'Estorno referente a compra em App *Dis00b0y, de valor R$ 39,00, realizada',
  '30 NOV', 'Reversão do Crédito de Confiança de "App *Dis00b0y" R$ 39,00',
  '02 DEZ', '•••• 1788 Posto e Garagem Tres P R$ 100,00',
  '02 DEZ', '•••• 8816 Posto e Garagem Tres P R$ 13,40',
  'Pagamentos -R$ 8.032,80',
  '10 NOV', 'Pagamento em 10 NOV −R$ 8.032,80',
].join('\n');

const NUBANK_CSV = [
  'date,title,amount',
  '2026-12-02,Posto e Garagem Tres P,"100,00"',
  '2026-12-02,Posto e Garagem Tres P,"13,40"',
  '2026-11-30,"Reversão do Crédito de Confiança de ""App *Dis00b0y""","39,00"',
  '2026-11-30,"Estorno de ""App *Dis00b0y"" (Disney+)","- 39,00"',
  '2026-11-24,App *Dis00b0y,"39,00"',
  '2026-11-24,"Crédito de Confiança de ""App *Dis00b0y""","- 39,00"',
  '2026-11-10,Pagamento recebido,"- 8.032,80"',
  '2026-11-05,Apaixonados Por Quatro - Parcela 6/10,"75,59"',
  '2026-11-05,Apaixonados Por Quatro - Parcela 6/10,"24,36"',
  '2026-11-05,Leroy Merlin - Parcela 2/6,"221,19"',
].join('\n');

describe('faturas do Nubank (PDF e CSV) sem compras dobradas', () => {
  beforeEach(() => groqCall.mockReset());
  const net = (items: Array<{ amount: number; type: string }>) => Math.round(items.reduce((total, item) => total + (item.type === 'PAYMENT' ? 0 : item.type === 'REFUND' ? -item.amount : item.amount), 0) * 100);
  const key = (item: { date?: string; amount: number; installmentCurrent: number; installmentTotal: number; type: string }) => `${item.date}|${item.amount}|${item.installmentCurrent}/${item.installmentTotal}|${item.type}`;

  it('PDF e CSV da mesma fatura dão os mesmos lançamentos, com a IA só dando categoria', async () => {
    groqCall.mockImplementation(async (request?: { messages?: Array<{ content: string }> }) => {
      const count = String(request?.messages?.[1]?.content ?? '').split('\n').length;
      return { content: JSON.stringify({ c: Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index + 1), 'lazer'])) }), truncated: false };
    });
    const pdf = await extractPurchasesFromText(NUBANK_PDF, 11);
    const csv = await extractPurchasesFromText(NUBANK_CSV, 11);
    expect(pdf.purchases).toHaveLength(10);
    expect(pdf.purchases.map(key).sort()).toEqual(csv.purchases.map(key).sort());
    expect(net(pdf.purchases)).toBe(net(csv.purchases));
    expect(pdf.purchases[0]).toMatchObject({ name: 'Leroy Merlin', installmentCurrent: 2, installmentTotal: 6, cardLast4: '5190', date: '05/11', category: 'lazer' });
    expect(csv.purchases.find((item) => /Revers/.test(item.name))?.type).toBe('PURCHASE');
    expect(pdf.purchases.find((item) => /Revers/.test(item.name))?.type).toBe('PURCHASE');
    expect(groqCall.mock.calls.length).toBeGreaterThan(0);
    expect(String((groqCall.mock.calls[0] as unknown as [{ messages: Array<{ content: string }> }])[0]?.messages?.[0]?.content)).toContain('Classifique');
  });

  it('se a IA de categorias falhar, a importação segue com tudo lido', async () => {
    groqCall.mockRejectedValueOnce(new Error('rate limit'));
    const outcome = await extractPurchasesFromText(NUBANK_CSV, 11);
    expect(outcome.purchases).toHaveLength(10);
    expect(outcome.complete).toBe(true);
  });

  it('IA e leitor local escrevendo o nome diferente não duplicam a compra', async () => {
    // Texto sem formato local completo: a IA lê, e o fallback local traz a mesma compra com outro nome.
    groqCall.mockResolvedValue({ content: JSON.stringify({ p: [['Leroy Merlin', 221.19, 2, 6, 'casa', 'c', '05/11', '']] }), truncated: false });
    const outcome = await extractPurchasesFromText('05 NOV\n•••• 5190 Leroy Merlin - Parcela 2/6 R$ 221,19', 11);
    expect(outcome.purchases).toHaveLength(1);
  });
});

describe('categoria das compras lidas localmente', () => {
  beforeEach(() => groqCall.mockReset());
  const CSV = 'date,title,amount\n2026-11-20,Posto de Gasolina Boug,"100,00"\n2026-11-19,Loja Alfa,"10,00"\n2026-11-18,Loja Beta,"20,00"\n2026-11-17,Loja Gama,"30,00"\n2026-11-14,Petz Vila Isabel,"91,77"\n2026-11-13,Raia Drogasil,"39,78"\n2026-11-10,Pagamento recebido,"- 500,00"\n';

  it('regra fixa vem primeiro e a resposta numerada não escorrega quando a IA pula um item', async () => {
    // A IA "esquece" o item 2: só ele fica sem categoria, os outros não deslizam.
    groqCall.mockResolvedValue({ content: JSON.stringify({ c: { 1: 'lazer', 3: 'educacao' } }), truncated: false });
    const result = await extractPurchasesFromText(CSV, 10);
    const byName = Object.fromEntries(result.purchases.map((item) => [item.name, item]));
    expect(byName['Posto de Gasolina Boug'].category).toBe('transporte');
    expect(byName['Petz Vila Isabel'].category).toBe('pet');
    expect(byName['Raia Drogasil'].category).toBe('saude');
    expect(byName['Loja Alfa'].category).toBe('lazer');
    expect(byName['Loja Beta'].category).not.toBe('educacao');
    expect(byName['Loja Gama'].category).toBe('educacao');
    expect(byName['Pagamento recebido'].type).toBe('PAYMENT');
    const prompt = String((groqCall.mock.calls[0] as unknown as [{ messages: Array<{ content: string }> }])[0]?.messages?.[1]?.content);
    expect(prompt).not.toContain('Posto');
    expect(prompt.split('\n')).toHaveLength(3);
  });
});

describe('resposta da IA sem envelope', () => {
  beforeEach(() => groqCall.mockReset());
  it('aceita {"1":"..."} sem a chave c, como o modelo devolve em produção', async () => {
    groqCall.mockResolvedValue({ content: JSON.stringify({ 1: 'lazer', 2: 'alimentacao' }), truncated: false });
    const csv = 'date,title,amount\n2026-11-20,Loja Alfa,"10,00"\n2026-11-19,Romanaobebidas,"54,00"\n2026-11-18,Loja Gama,"30,00"\n2026-11-17,Google One,"14,99"\n';
    const result = await extractPurchasesFromText(csv, 10);
    const byName = Object.fromEntries(result.purchases.map((item) => [item.name, item.category]));
    expect(byName['Loja Alfa']).toBe('lazer');
    expect(byName['Romanaobebidas']).toBe('alimentacao');
    expect(byName['Google One']).toBe('assinatura');
  });
});

describe('outros bancos e aprendizado', () => {
  beforeEach(() => groqCall.mockReset());
  const noAi = () => groqCall.mockResolvedValue({ content: '{}', truncated: false });

  it('CSV do C6: descrição (não o titular), valor em reais (não em dólar), final e categoria do banco', async () => {
    noAi();
    const csv = [
      'Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)',
      '05/11/2026;PAULO A;8649;Supermercados;MUNDIAL LJ 12;Única;0;0;245.90',
      '07/11/2026;PAULO A;8649;Vestuário;ZARA BRASIL;2/6;0;0;120.00',
      '09/11/2026;PAULO A;8649;Restaurante / Lanchonete / Bar;KOTORI;Única;0;0;88.50',
    ].join('\n');
    const result = await extractPurchasesFromText(csv, 10);
    expect(result.purchases.map((item) => [item.name, item.amount, item.cardLast4, item.category, `${item.installmentCurrent}/${item.installmentTotal}`])).toEqual([
      ['MUNDIAL LJ 12', 245.9, '8649', 'alimentacao', '1/1'],
      ['ZARA', 120, '8649', 'compras', '2/6'],
      ['KOTORI', 88.5, '8649', 'alimentacao', '1/1'],
    ]);
  });

  it('CSV com linhas de banco antes do cabeçalho e colunas de débito e crédito', async () => {
    noAi();
    const csv = [
      'Extrato do cartão;;;',
      'Período: 01/11 a 30/11;;;',
      'Data;Histórico;Débito;Crédito',
      '03/11/2026;PADARIA REAL;23,50;',
      '04/11/2026;ESTORNO LOJA X;;10,00',
      '05/11/2026;POSTO SHELL;150,00;',
    ].join('\n');
    const result = await extractPurchasesFromText(csv, 10);
    expect(result.purchases.map((item) => [item.name, item.amount, item.type])).toEqual([
      ['PADARIA REAL', 23.5, 'PURCHASE'],
      ['ESTORNO LOJA X', 10, 'REFUND'],
      ['POSTO SHELL', 150, 'PURCHASE'],
    ]);
  });

  it('CSV com "C" e "D" ao lado do valor', async () => {
    noAi();
    const csv = ['data,lançamento,valor', '03/11/2026,LOJA A,"50,00 D"', '04/11/2026,CREDITO LOJA A,"50,00 C"', '05/11/2026,LOJA B,"10,00 D"'].join('\n');
    const result = await extractPurchasesFromText(csv, 10);
    expect(result.purchases.map((item) => [item.name, item.type])).toEqual([['LOJA A', 'PURCHASE'], ['CREDITO LOJA A', 'REFUND'], ['LOJA B', 'PURCHASE']]);
  });

  it('PDF de outro banco: confia na leitura local quando a soma bate com o total da fatura', async () => {
    noAi();
    const pdf = [
      'Fatura do cartão', 'Total desta fatura R$ 163,50',
      '03/11 PADARIA REAL 23,50', '05/11 POSTO SHELL R$ 150,00', '06/11 ESTORNO LOJA X 10,00-', '07/11 TOTAL PARCIAL 163,50',
    ].join('\n');
    const result = await extractPurchasesFromText(pdf, 10);
    expect(result.purchases.map((item) => [item.name, item.amount, item.type])).toEqual([
      ['PADARIA REAL', 23.5, 'PURCHASE'], ['POSTO SHELL', 150, 'PURCHASE'], ['ESTORNO LOJA X', 10, 'REFUND'],
    ]);
    // Só pedidos de categoria: a fatura não foi relida pela IA.
    groqCall.mock.calls.forEach((call) => {
      expect(String((call as unknown as [{ messages: Array<{ content: string }> }])[0].messages[0].content)).toContain('Classifique');
    });
  });

  it('PDF de outro banco que não fecha com o total: a IA lê a fatura e as leituras se juntam', async () => {
    groqCall.mockImplementation(async (request?: { messages?: Array<{ content: string }> }) => {
      if (String(request?.messages?.[0]?.content).includes('Classifique')) return { content: '{}', truncated: false };
      return rows(['PADARIA REAL', 23.5, 1, 1, 'alimentacao', 'c', '03/11', ''], ['FARMACIA SAO JOAO', 40, 1, 1, 'saude', 'c', '04/11', '']);
    });
    const pdf = ['Total desta fatura R$ 213,50', '03/11 PADARIA REAL 23,50', '05/11 POSTO SHELL 150,00', '06/11 LOJA Z 0,00'].join('\n');
    const result = await extractPurchasesFromText(pdf, 10);
    expect(result.purchases.map((item) => item.name).sort()).toEqual(['FARMACIA SAO JOAO', 'PADARIA REAL', 'POSTO SHELL']);
  });

  it('o histórico da pessoa vale mais que regra e IA, e vai como exemplo para a IA', async () => {
    groqCall.mockResolvedValue({ content: JSON.stringify({ 1: 'lazer' }), truncated: false });
    const learned = new Map([['romanaobebidas', 'alimentacao'], ['posto de gasolina boug', 'lazer'], ['decolar', 'transporte'], ['amazon', 'cat_minha']]);
    const corrections = new Map([['posto de gasolina boug', 'lazer']]);
    const csv = 'date,title,amount\n2026-11-20,Posto de Gasolina Boug,"100,00"\n2026-11-19,ROMANAOBEBIDAS,"54,00"\n2026-11-18,Loja Desconhecida,"20,00"\n2026-11-17,Loja Outra,"5,00"\n2026-11-16,DECOLAR,"210,00"\n2026-11-15,AMAZON BR,"59,90"\n';
    const result = await extractPurchasesFromText(csv, 10, { learned, corrections });
    const byName = Object.fromEntries(result.purchases.map((item) => [item.name, item.category]));
    expect(byName['Posto de Gasolina Boug']).toBe('lazer');
    expect(byName.ROMANAOBEBIDAS).toBe('alimentacao');
    expect(byName['Loja Desconhecida']).toBe('lazer');
    // Histórico com categoria padrão perde para a regra da marca; categoria criada pela pessoa, não.
    expect(byName.DECOLAR).toBe('viagem');
    expect(byName['AMAZON BR']).toBe('cat_minha');
    const system = String((groqCall.mock.calls[0] as unknown as [{ messages: Array<{ content: string }> }])[0].messages[0].content);
    expect(system).toContain('romanaobebidas = alimentacao');
  });

  it('print (imagem) também usa o histórico', async () => {
    groqCall.mockResolvedValue(rows(['UTILICASA', 45.97, 1, 1, 'compras', 'c', '29/11', '']));
    const result = await extractPurchasesFromImage('abc', 'image/png', 10, { learned: new Map([['utilicasa', 'limpeza']]) });
    expect(result.purchases[0].category).toBe('limpeza');
  });
});
