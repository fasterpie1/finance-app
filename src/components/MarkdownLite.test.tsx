import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownLite } from './MarkdownLite';

describe('tabela em markdown no chat', () => {
  it('vira tabela de verdade, sem a linha de traços e sem barras soltas', () => {
    const html = renderToStaticMarkup(<MarkdownLite text={'Em dezembro:\n\n| Categoria | Bruto |\n|-----------|-------|\n| Compras | R$ 1.211,10 |\n| Viagem | R$ 911,69 |\n\nFim.'} />);
    expect(html).toContain('<table>');
    expect(html).toContain('<th>Categoria</th>');
    expect(html).toContain('<td>R$ 911,69</td>');
    expect(html).not.toContain('|');
    expect(html).not.toContain('---');
  });
});
