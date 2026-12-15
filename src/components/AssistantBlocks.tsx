import { MarkdownLite } from './MarkdownLite';
import type { StructuredAnswer } from '../services/assistantTools';
import './AssistantBlocks.css';

/** Resposta da IA em blocos visuais. Todo texto vem do modelo e é renderizado como texto, nunca HTML. */
export function AssistantBlocks({ answer, onSuggestion }: { answer: StructuredAnswer; onSuggestion?: (text: string) => void }) {
  return (
    <div className="ai-blocks">
      {answer.understood && <p className="ai-block-understood">Entendi: {answer.understood}</p>}
      {answer.blocks.map((block, index) => {
        if (block.tipo === 'texto') return <div key={index} className="ai-block-text"><MarkdownLite text={block.texto} /></div>;
        if (block.tipo === 'aviso') return <p key={index} className="ai-block-note">{block.texto}</p>;
        if (block.tipo === 'destaques') return (
          <div key={index} className="ai-block-kpis" data-count={block.itens.length}>
            {block.itens.map((item, itemIndex) => (
              <div key={itemIndex} className="ai-kpi" data-tone={item.tom ?? 'neutro'}>
                <span className="ai-kpi-label">{item.rotulo}</span>
                <span className="ai-kpi-value">{item.valor}</span>
                {item.nota && <span className="ai-kpi-note">{item.nota}</span>}
              </div>
            ))}
          </div>
        );
        if (block.tipo === 'tabela') return (
          <figure key={index} className="ai-block-table">
            {block.titulo && <figcaption>{block.titulo}</figcaption>}
            <div className="ai-table-scroll">
              <table>
                <thead><tr>{block.colunas.map((column, columnIndex) => <th key={columnIndex} scope="col">{column}</th>)}</tr></thead>
                <tbody>
                  {block.linhas.map((row, rowIndex) => (
                    <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex} data-numeric={cellIndex > 0 && /^[+−-]?\s*(R\$|\d)/.test(cell) ? '' : undefined}>{cell}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          </figure>
        );
        if (block.tipo === 'barras') {
          const max = Math.max(...block.itens.map((item) => item.valor), 0) || 1;
          return (
            <figure key={index} className="ai-block-bars">
              {block.titulo && <figcaption>{block.titulo}</figcaption>}
              {block.itens.map((item, itemIndex) => (
                <div key={itemIndex} className="ai-bar-row">
                  <span className="ai-bar-label">{item.rotulo}</span>
                  <span className="ai-bar-track" aria-hidden="true"><span className="ai-bar-fill" style={{ width: `${Math.max(2, (item.valor / max) * 100)}%` }} /></span>
                  <span className="ai-bar-value">{item.texto}</span>
                </div>
              ))}
            </figure>
          );
        }
        return <ul key={index} className="ai-block-list">{block.itens.map((item, itemIndex) => <li key={itemIndex}><MarkdownLite text={item} /></li>)}</ul>;
      })}
      {answer.suggestions.length > 0 && onSuggestion && (
        <div className="ai-block-suggestions">
          {answer.suggestions.map((suggestion) => (
            <button key={suggestion} type="button" onClick={() => onSuggestion(suggestion)}>{suggestion}</button>
          ))}
        </div>
      )}
    </div>
  );
}
