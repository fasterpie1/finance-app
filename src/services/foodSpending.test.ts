import { describe, expect, it } from 'vitest';
import { classifyFoodSpend } from './foodSpending';

describe('comida lançada como lazer', () => {
  it('reconhece comida fora, bar e mercado pelo nome', () => {
    for (const name of ['Hambúrguer', 'IFD*DANIDU PIZZARIA GR', 'Sushi da praça', 'PASTEL DOS IRMAOS R', 'Dominos', 'Gelato', 'Açai', 'Almoço SERTAO RIO', 'CAPPTA *JOIA COMIDA RE', 'Casquinha mequi', 'POPEYES', 'Café', 'Padaria'])
      expect(classifyFoodSpend(name), name).toBe('comida_fora');
    for (const name of ['Cerveja', 'Bar do Canedo', 'COFRE BAR', 'Chopp hocus pocus', 'CASA DA CACHACA', 'DEPOSITO DE BEBIDAS'])
      expect(classifyFoodSpend(name), name).toBe('bebidas');
    for (const name of ['Mercado', 'PREZUNIC 743', 'ASSAI ATACADISTA LJ294'])
      expect(classifyFoodSpend(name), name).toBe('mercado');
  });
  it('lazer de verdade e nomes parecidos não viram comida', () => {
    for (const name of ['Cinema', 'KINOPLEX TIJUCA', 'Ingresso vôlei', 'Passagem bonito', 'Hostel trancoso', 'Barbeiro', 'Show Bk’', 'MERCADO*MERCADOLIVRE', 'Peça Gregório'])
      expect(classifyFoodSpend(name), name).toBeNull();
  });
});
