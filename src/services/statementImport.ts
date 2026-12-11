import { extractWithGroq, type ExtractionResult } from './groq';
import { suggestCategory } from './merchantCategories';
import { learnedCategoryFor, learningExamples } from './importLearning';
import { extractStatementTotalCents } from './statementTotals';
import type { CategoryId } from '../types';
import { parseCsvStatement, parseNubankPdf, parsePdfTransactionFallback, parseExtractedPurchases, parseExtractionKind, VALID_CATEGORIES, type ExtractedPurchase } from './statementParser';
export { extractStatementTotalCents } from './statementTotals';
export { parseExtractedPurchases } from './statementParser';
export type { ExtractedPurchase, ExpenseMethod } from './statementParser';

const SYSTEM_PROMPT = `Você extrai compras de faturas de cartão de crédito brasileiras.
Retorne APENAS JSON válido no formato: { "p": [ ...linhas... ] }
Cada linha é um VETOR posicional, nesta ordem exata e sem chaves:
[ nome, valor, parcelaAtual, totalParcelas, categoria, tipo, data, cartaoFinal, metodo ]
- nome: string — descrição/estabelecimento da compra
- valor: number em reais (ex: 252.09). Se parcelado, use o valor DA PARCELA (não o total)
- parcelaAtual e totalParcelas: inteiros (1 e 1 se a compra é à vista)
- categoria: string — uma de: ${VALID_CATEGORIES.join(', ')}
- tipo: uma letra — c=compra, p=parcelamento, e=estorno/crédito, g=pagamento/inclusão de pagamento, t=tarifa/anuidade/encargo, o=outro
- data: string "DD/MM" (ex: "25/01") ou "" — sempre que a fatura mostrar a data preencha; se aparecer só o dia, complete com o mês da fatura
- cartaoFinal: string dos últimos quatro dígitos ou ""
- metodo: 9ª posição, só em extrato de conta — como a saída foi paga: "pix", "debito", "boleto" ou "outro"; em fatura de cartão use ""
Exemplo: {"p":[["GRUPO CASAS BAHIA S.A.",252.09,10,10,"outros","p","03/01","3397"]]}

Regras:
- Se o documento for EXTRATO DE CONTA (lançamentos Pix, débito, tarifa bancária e boletos, com saldo/CPF, sem "vencimento/limite/lances da fatura"), retorne {"k":"extrato","p":[...]} com 1 e 1 nas parcelas e o metodo na nona posição. Ignore saldo anterior, saldo atual, limite, rendimentos/aplicações e transferências entre contas do mesmo titular; pagamento da fatura do cartão no extrato use tipo g
- Ignore totais da fatura, juros, IOF, multas, saldo anterior e encargos
- Extraia todos os lançamentos individuais, inclusive pagamentos, estornos, créditos, tarifas e anuidades
- Não trate pagamentos como compras ou despesa: use tipo g e preserve apenas como lançamento informativo da fatura
- Não descarte anuidade, tarifa ou estorno: use tipo t ou e; eles fazem parte do histórico da fatura, mas não devem ser confundidos com compras pessoais
- Existem quatro formatos possíveis: tabela Itaú em preto e branco; lista C6 em PDF; lista do app com status "Em processamento"; e lista do app com "Parcela X de Y".
- Em tabelas Itaú, "beautyglam 08/09 56,36" significa nome=beautyglam, parcela 8 de 9, valor=56.36. O mesmo vale para "AMAZON BR 07/12 31,59".
- Data e parcela não se confundem: o número que vem ANTES do estabelecimento ("25/01 SUBWAY 45,90") é a data, vai na sétima posição; o que vem DEPOIS do nome é a parcela, vai nas posições três e quatro.
- Em listas C6, "PONTO CERTO - Parcela 7/10 163,90" significa nome=PONTO CERTO, parcela 7 de 10, valor=163.90.
- Em prints do app, "O001 DI SANTINNI ROD6", "Parcela 2 de 2" e "R$ 249,99" pertencem à mesma compra.
- Se aparecer "3/12", "Parc 3 de 12" ou "Parcela 3 de 12", use parcelaAtual=3 e totalParcelas=12.
- Nunca use como nome: "Em processamento", "Cartão final 6852", "Cartão final 8649", cidades, "Subtotal", menus ou cabeçalhos.
- Compras à vista ou sem indicação de parcelas: 1 e 1 nas posições de parcela
- Valores brasileiros: R$ 1.234,56 → 1234.56
- Escreva o JSON cru, sem espaços de indentação, sem markdown, sem explicações antes ou depois.`;

const VISION_MODELS = ['qwen/qwen3.8-27b'] as const;
const TEXT_MODEL = 'qwen/qwen3.8-27b';
/** O plano gratuito da Groq aceita no máximo 1000 tokens de saída por minuto e recusa a
 *  requisição inteira se o orçamento pedido passar disso ("Request too large ... OTPM"). */
const MAX_OUTPUT_TOKENS = 900;
const MAX_CONTINUATION_ROUNDS = 2;
const CONTINUATION_DELAY_MS = 2500;

type LoosePurchase = Omit<ExtractedPurchase, 'id' | 'selected'>;

/** Mesma compra lida duas vezes (IA e leitor local, ou continuação da IA): o nome muda de
 *  escrita ("Leroy Merlin" x "Leroy Merlin - Parcela 2/6"), então compara valor, parcela, tipo
 *  e data. Duas compras iguais no mesmo dia continuam duas: cada leitura casa com uma só. */
function samePurchase(a: LoosePurchase, b: LoosePurchase): boolean {
  if (Math.round(a.amount * 100) !== Math.round(b.amount * 100) || a.type !== b.type) return false;
  if ((a.installmentCurrent ?? 1) !== (b.installmentCurrent ?? 1) || (a.installmentTotal ?? 1) !== (b.installmentTotal ?? 1)) return false;
  return !a.date || !b.date || a.date === b.date;
}

function mergePurchases(existing: LoosePurchase[], incoming: LoosePurchase[]): LoosePurchase[] {
  const matched = new Set<number>();
  incoming.forEach((purchase) => {
    const index = existing.findIndex((candidate, position) => !matched.has(position) && samePurchase(candidate, purchase));
    if (index >= 0) { matched.add(index); return; }
    existing.push(purchase);
    matched.add(existing.length - 1);
  });
  return existing;
}

/**
 * O leitor local já trouxe as compras (CSV ou PDF reconhecido): a IA só escolhe a categoria de
 * cada nome. Pedido curto, sem risco de cortar a fatura no meio; se falhar, fica "compras".
 */
async function categorizeWithAi(purchases: LoosePurchase[], options: ExtractionOptions = {}): Promise<LoosePurchase[]> {
  const learned = options.learned;
  const result = purchases.map((purchase) => ({ ...purchase }));
  const noHistory = new Map<string, CategoryId>();
  // Só compra e parcela têm categoria; estorno e pagamento ficam de fora.
  const classifiable = result.filter((purchase) => purchase.type === 'PURCHASE' || purchase.type === 'INSTALLMENT');
  // 1) Regra fixa por nome ("posto" é transporte, "drogasil" é saúde): sem IA e sem erro.
  // 2) O resto vai para a IA uma vez por nome, com número na resposta. Antes a resposta era uma
  //    lista na ordem e, se o modelo pulasse um item, todas as categorias seguintes escorregavam.
  const pending = new Map<string, LoosePurchase[]>();
  classifiable.forEach((purchase) => {
    // 0) O que a pessoa já escolheu para este estabelecimento vale mais que tudo.
    const trusted = trustedCategory(purchase.name, options);
    if (trusted) { purchase.category = trusted as LoosePurchase['category']; return; }
    // Categoria que o próprio banco mandou no CSV ("Supermercados", "Restaurante") também ensina.
    const fromBank = purchase.bankCategory ? suggestCategory(purchase.bankCategory, noHistory) ?? bankCategoryGuess(purchase.bankCategory) : null;
    if (fromBank && (VALID_CATEGORIES as string[]).includes(fromBank)) { purchase.category = fromBank as LoosePurchase['category']; return; }
    const fixed = suggestCategory(purchase.name, noHistory);
    if (fixed && (VALID_CATEGORIES as string[]).includes(fixed)) { purchase.category = fixed as LoosePurchase['category']; return; }
    const key = purchase.name.trim().toLowerCase();
    pending.set(key, [...(pending.get(key) ?? []), purchase]);
  });
  const names = [...pending.keys()];
  const examples = learningExamples(learned);
  for (let start = 0; start < names.length; start += 60) {
    const chunk = names.slice(start, start + 60);
    try {
      const response = await extractOnce({
        model: TEXT_MODEL,
        messages: [
          { role: 'system', content: `Classifique compras de cartão brasileiras em categorias. Use somente: ${VALID_CATEGORIES.join(', ')}. Responda só JSON {"c":{"1":"categoria","2":"categoria", ...}}, usando o número de cada compra como chave. Na dúvida, use compras.${examples ? ` Como esta pessoa costuma classificar: ${examples}.` : ''}` },
          { role: 'user', content: chunk.map((name, index) => `${index + 1}. ${pending.get(name)?.[0]?.name ?? name}`).join('\n') },
        ],
        response_format: { type: 'json_object' },
        max_tokens: MAX_OUTPUT_TOKENS,
        temperature: 0,
      });
      const match = response.content.match(/\{[\s\S]*\}/);
      const raw = match ? JSON.parse(match[0]) as Record<string, unknown> : undefined;
      // O modelo às vezes devolve {"1":"..."} sem o envelope "c"; aceita os dois. Lista na ordem
      // só vale se tiver exatamente um item por compra — senão as categorias escorregariam.
      const inner = raw && 'c' in raw ? raw.c : raw;
      const parsed = Array.isArray(inner)
        ? (inner.length === chunk.length ? Object.fromEntries(inner.map((value, index) => [String(index + 1), value])) : undefined)
        : inner;
      if (!parsed || typeof parsed !== 'object') continue;
      Object.entries(parsed as Record<string, unknown>).forEach(([key, value]) => {
        const position = Number.parseInt(key, 10) - 1;
        const name = chunk[position];
        const category = String(value ?? '').trim().toLowerCase();
        if (!name || !(VALID_CATEGORIES as string[]).includes(category)) return;
        pending.get(name)?.forEach((purchase) => { purchase.category = category as LoosePurchase['category']; });
      });
    } catch {
      // Sem categoria da IA a importação segue: a pessoa ajusta na revisão.
    }
  }
  return result;
}

function guessKind(statementText: string): 'fatura' | 'extrato' {
  const head = statementText.slice(0, 600).toLowerCase();
  return /identificador|saldo do dia|extrato/.test(head) && !/fatura/.test(head) ? 'extrato' : 'fatura';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

const JSON_GENERATION_FAILED = /failed to generate json|failed_generation|json_validate_failed/i;

/** Mensagem que a pessoa vê quando a IA não conseguiu montar a lista de compras. */
export const FRIENDLY_EXTRACTION_ERROR = 'A IA não conseguiu ler esta fatura de uma vez. Tente de novo; se repetir, envie um print das compras ou o arquivo CSV da fatura.';

function errorMessage(error: unknown): string {
  return typeof (error as { message?: unknown })?.message === 'string' ? (error as { message: string }).message : String(error);
}

async function extractOnce(request: Record<string, unknown>): Promise<ExtractionResult> {
  try {
    return await extractWithGroq(request);
  } catch (error) {
    if (!JSON_GENERATION_FAILED.test(errorMessage(error))) throw error;
    // Fatura longa às vezes estoura o formato JSON estrito da Groq. Sem o modo estrito o modelo
    // ainda devolve JSON, e o leitor aceita o objeto mesmo com texto em volta.
    const loose = { ...request };
    delete loose.response_format;
    try {
      return await extractWithGroq(loose);
    } catch (retryError) {
      if (JSON_GENERATION_FAILED.test(errorMessage(retryError))) throw new Error(FRIENDLY_EXTRACTION_ERROR);
      throw retryError;
    }
  }
}

async function runRound(request: Record<string, unknown>, canDegrade: boolean): Promise<ExtractionResult | null> {
  try {
    return await extractOnce(request);
  } catch (error) {
    // Numa continuação, o limite por minuto da Groq pode barrar o pedido extra. Havendo
    // lançamentos já lidos, devolve null em vez de descartar a importação inteira.
    if (canDegrade) return null;
    throw error;
  }
}

/**
 * Roda a extração e, quando o modelo é cortado no meio da fatura (finish_reason "length"),
 * pede só os lançamentos que faltam.
 */
async function extractInRounds(
  buildRequest: (missingPrompt: string) => Record<string, unknown>,
  monthIndex: number,
): Promise<{ purchases: LoosePurchase[]; complete: boolean; kind: 'fatura' | 'extrato' }> {
  let purchases: LoosePurchase[] = [];
  let complete = true;
  let kind: 'fatura' | 'extrato' = 'fatura';

  for (let round = 0; round <= MAX_CONTINUATION_ROUNDS; round += 1) {
    const missingPrompt = round === 0 ? '' : purchases
      .slice(-60)
      .map((purchase) => `${purchase.name} ${purchase.amount}`)
      .join('; ');
    const result = await runRound(buildRequest(missingPrompt), purchases.length > 0);
    if (!result) { complete = false; break; }
    if (parseExtractionKind(result.content) === 'extrato') kind = 'extrato';
    const before = purchases.length;
    purchases = mergePurchases(purchases, parseExtractedPurchases(result.content, monthIndex));
    // finish_reason "length" é o único sinal de que a fatura parou no meio.
    if (!result.truncated) { complete = true; break; }
    complete = false;
    if (purchases.length === before || round === MAX_CONTINUATION_ROUNDS) break;
    await sleep(CONTINUATION_DELAY_MS);
  }

  return { purchases, complete, kind };
}

function continuationText(missingPrompt: string): string {
  if (!missingPrompt) return '';
  return `\n\nSua resposta anterior foi cortada. Estes já foram retornados e NÃO devem se repetir: ${missingPrompt}. Devolva {"p":[...]} SOMENTE com os lançamentos que ainda faltam, na mesma ordem em que aparecem na fatura.`;
}

export interface ExtractionOutcome {
  purchases: LoosePurchase[];
  /** false quando a fatura é maior que o orçamento de saída e a leitura parou antes do fim. */
  complete: boolean;
  /** 'extrato' quando o documento é extrato de conta (Pix/débito), não fatura de cartão. */
  kind: 'fatura' | 'extrato';
}

export async function extractPurchasesFromImage(
  imageBase64: string,
  mimeType: string,
  monthIndex = -1,
  options: ExtractionOptions = {},
): Promise<ExtractionOutcome> {
  const outcome = await extractFromImageRaw(imageBase64, mimeType, monthIndex);
  return { ...outcome, purchases: applyLearned(outcome.purchases, options) };
}

async function extractFromImageRaw(
  imageBase64: string,
  mimeType: string,
  monthIndex: number,
): Promise<ExtractionOutcome> {
  let lastError = 'Não foi possível interpretar a imagem da fatura.';

  for (const model of VISION_MODELS) {
    try {
      const outcome = await extractInRounds((missing) => ({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: [{ type: 'text', text: `Leia a imagem e retorne somente JSON válido no formato {"p":[]}. Extraia as compras individuais.${continuationText(missing)}` }, { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } }] },
        ],
        response_format: { type: 'json_object' },
        max_tokens: MAX_OUTPUT_TOKENS,
        temperature: 0.1,
      }), monthIndex);
      if (outcome.purchases.length > 0) return outcome;
      lastError = 'O modelo não retornou compras em JSON válido.';
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }

  throw new Error(lastError);
}

export interface ExtractionOptions {
  /** Categorias que a pessoa já usou, por estabelecimento (ver importLearning). */
  learned?: Map<string, CategoryId>;
  /** Correções feitas na revisão: valem mais que histórico e regra. */
  corrections?: Map<string, CategoryId>;
}

/**
 * Ordem de confiança da categoria: correção feita na revisão > categoria criada pela pessoa no
 * histórico > regra fixa de marca (Decolar é Viagem) > histórico com categoria padrão (pode ter
 * vindo de uma IA antiga) > nada (segue para banco/IA).
 */
function trustedCategory(name: string, options: ExtractionOptions): CategoryId | undefined {
  const corrected = learnedCategoryFor(name, options.corrections);
  if (corrected) return corrected;
  const fromHistory = learnedCategoryFor(name, options.learned);
  if (fromHistory && !(VALID_CATEGORIES as string[]).includes(fromHistory)) return fromHistory;
  const fixed = suggestCategory(name, new Map());
  if (fixed && (VALID_CATEGORIES as string[]).includes(fixed)) return fixed;
  return fromHistory;
}

/** Depois da IA, o histórico da pessoa ainda corrige a categoria de quem ela já conhece. */
function applyLearned(purchases: LoosePurchase[], options: ExtractionOptions): LoosePurchase[] {
  return purchases.map((purchase) => {
    if (purchase.type !== 'PURCHASE' && purchase.type !== 'INSTALLMENT') return purchase;
    const category = trustedCategory(purchase.name, options);
    return category ? { ...purchase, category: category as LoosePurchase['category'] } : purchase;
  });
}

function netCents(purchases: LoosePurchase[]): number {
  return purchases.reduce((sum, purchase) => {
    if (purchase.type === 'PAYMENT') return sum;
    const cents = Math.round(purchase.amount * 100);
    return purchase.type === 'REFUND' ? sum - cents : sum + cents;
  }, 0);
}

/**
 * A lista local só dispensa a IA quando dá para confiar que está completa: CSV com cabeçalho,
 * PDF do Nubank, ou qualquer PDF cuja soma bate com o total impresso na fatura. Um PDF de outro
 * banco lido pela metade passa pela IA e as duas leituras se juntam sem duplicar.
 */
function localListIsComplete(statementText: string, purchases: LoosePurchase[], source: 'csv' | 'nubank' | 'generic'): boolean {
  if (purchases.length < 3) return false;
  if (source !== 'generic') return true;
  const total = extractStatementTotalCents(statementText);
  return total !== undefined && Math.abs(netCents(purchases) - total) <= 100;
}

export async function extractPurchasesFromText(
  statementText: string,
  monthIndex = -1,
  options: ExtractionOptions = {},
): Promise<ExtractionOutcome> {
  const outcome = await extractFromTextRaw(statementText, monthIndex, options);
  return { ...outcome, purchases: applyLearned(outcome.purchases, options) };
}

async function extractFromTextRaw(
  statementText: string,
  monthIndex: number,
  options: ExtractionOptions,
): Promise<ExtractionOutcome> {
  // Um texto pode ser PDF extraído ou planilha exportada; o parser local de cada formato ganha
  // de si mesmo e o que achar mais linhas vira o fallback da IA.
  const pdfFallback = parsePdfTransactionFallback(statementText, monthIndex);
  const csvFallback = parseCsvStatement(statementText, monthIndex);
  const fallback = csvFallback.length > pdfFallback.length ? csvFallback : pdfFallback;
  const source = fallback === csvFallback && csvFallback.length > 0 ? 'csv'
    : parseNubankPdf(statementText, monthIndex).length > 0 ? 'nubank' : 'generic';
  // Formato conhecido (CSV de banco, PDF do Nubank): a lista local é completa e exata, então a IA
  // não relê a fatura inteira — só dá categoria. Mais rápido, mais barato e sem compras dobradas.
  if (localListIsComplete(statementText, fallback, source)) {
    return { purchases: await categorizeWithAi(fallback, options), complete: true, kind: guessKind(statementText) };
  }
  let extracted: LoosePurchase[] = [];
  let complete = true;
  let kind: 'fatura' | 'extrato' = 'fatura';
  try {
    const outcome = await extractInRounds((missing) => ({
      model: TEXT_MODEL,
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: `Extraia todos os lançamentos individuais das seções de transações desta fatura, no formato de vetores posicionais descrito no sistema. Percorra todas as páginas e não pare antes de incluir todos os lançamentos. Aceite datas numéricas como 25/01 e linhas quebradas, sempre levando a data para a sétima posição em DD/MM. Não transforme valores de resumo como "Compras nacionais", "Total a pagar", "Valor da fatura", subtotais de cartão, limite, opções de parcelamento ou saldo de obrigações em lançamentos. Pagamentos, estornos, tarifas e anuidades devem ser preservados como lançamentos tipados, nunca como compras. O total oficial da fatura é informado separadamente e não deve ser somado novamente.${continuationText(missing)}\n\n${statementText.slice(0, 120000)}` }],
      response_format: { type: 'json_object' },
      max_tokens: MAX_OUTPUT_TOKENS,
    }), monthIndex);
    extracted = outcome.purchases;
    complete = outcome.complete;
    kind = outcome.kind;
  } catch (error) {
    // Se a IA falhou e o parser local também não encontrou nada, propaga o erro real
    // em vez de um "nenhuma compra encontrada" enganoso. Havendo fallback, degrada.
    if (fallback.length === 0) {
      throw error instanceof Error ? error : new Error('Falha ao interpretar a fatura com a IA.');
    }
    console.warn('Extração via IA falhou; usando parser local.', error);
    extracted = [];
  }

  // O que veio só do leitor local ainda não tem categoria da IA.
  const merged = mergePurchases([...extracted], fallback);
  const onlyLocal = merged.filter((purchase) => fallback.includes(purchase) && purchase.category === 'compras');
  if (onlyLocal.length > 0) {
    const categorized = await categorizeWithAi(onlyLocal, options);
    onlyLocal.forEach((purchase, index) => { purchase.category = categorized[index].category; });
  }
  return { purchases: merged, complete, kind };
}

/** Nomes de categoria que os bancos mandam no CSV e que a regra por estabelecimento não pega. */
function bankCategoryGuess(bankCategory: string): string | null {
  const text = bankCategory.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  if (/supermerc|restaura|aliment|lanchon|padaria|bar\b|food/.test(text)) return 'alimentacao';
  if (/transport|combust|posto|estacion|veicul|auto/.test(text)) return 'transporte';
  if (/saude|farmac|drogar|medic|hospital|odonto/.test(text)) return 'saude';
  if (/viage|turism|hotel|hosped|aere|passage|cia aerea/.test(text)) return 'viagem';
  if (/lazer|entreten|cinema|show|ingresso/.test(text)) return 'lazer';
  if (/educa|escola|livr/.test(text)) return 'educacao';
  if (/servico.*(digit|assin)|assinatura|streaming/.test(text)) return 'assinatura';
  if (/pet|veterin/.test(text)) return 'pet';
  if (/seguro/.test(text)) return 'seguro';
  if (/vestu|moda|loja|depart|eletro|compra|varej|casa|constru/.test(text)) return 'compras';
  return null;
}
