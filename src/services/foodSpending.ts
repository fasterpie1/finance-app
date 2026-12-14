/**
 * Muita comida é lançada como Lazer (pizzaria, hambúrguer, iFood, bar). Aqui o app reconhece o
 * tipo pelo nome, sem mudar a categoria que o usuário escolheu: só para análise e para a IA.
 */
export type FoodKind = 'comida_fora' | 'bebidas' | 'mercado';

const strip = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[*_.\-/’']/g, ' ');

const EAT_OUT = /\b(ifd|ifood|99food|rappi|ze delivery|hamburg\w*|burger\w*|burger king|mequi|mc ?donald\w*|popeyes|kfc|subway|pizza\w*|dominos|sushi\w*|temaki|japones\w*|lanche\w*|lanchonete|pastel\w*|salgad\w*|coxinha|esfiha|habib\w*|padaria|panificadora|cafe|cafeteria|bolo\w*|doce\w*|doceria|chocolate\w*|cookies?|brownie|gelato|sorvete\w*|casquinha|acai\w*|almoco|jantar|restaurante|rotisseria|churrasc\w*|comida|refeic\w*|marmita|quentinha|suco\w*|agua|coca ?cola|refri\w*|chiclete|chicharron|jilo\w*|bistro|cantina|spoleto|giraffas|madero|outback|coco bambu|mama jamma|food)\b/;
const DRINKS = /\b(cerveja\w*|chopp?|bar|boteco|botequim|cachaca\w*|distribuidora|bebidas?|adega|drinks?|vinho\w*|mate)\b/;
const GROCERY = /\b(mercado|supermercado\w*|prezunic|assai|atacad\w*|hortifruti|guanabara|carrefour|mundial|zona sul)\b/;

export function classifyFoodSpend(merchant: string): FoodKind | null {
  const text = strip(merchant);
  if (GROCERY.test(text) && !/\bmercado ?livre\b|\bmercadolivre\b|\bmercado pago\b/.test(text)) return 'mercado';
  if (DRINKS.test(text)) return 'bebidas';
  if (EAT_OUT.test(text)) return 'comida_fora';
  return null;
}

export const FOOD_KIND_LABELS: Record<FoodKind, string> = {
  comida_fora: 'Comida fora (restaurante, lanche, delivery)',
  bebidas: 'Bares e bebidas',
  mercado: 'Mercado',
};
