/** Gráficos pequenos das telas de previsão e investimentos: SVG puro, sem biblioteca. */

export interface StackLayer {
  id: string;
  color: string;
  values: number[];
}

export function StackedGrowthChart({ layers, labels, height = 132, ariaLabel }: { layers: StackLayer[]; labels: string[]; height?: number; ariaLabel: string }) {
  const n = layers[0]?.values.length ?? 0;
  if (n < 2) return null;
  const width = 330;
  const totals = Array.from({ length: n }, (_, i) => layers.reduce((sum, layer) => sum + (layer.values[i] ?? 0), 0));
  // Eixo começa perto do valor de hoje, não no zero: senão o rendimento some numa linha reta.
  const max = Math.max(...totals, 1) * 1.01;
  const floor = Math.max(0, Math.min(...totals) * 0.96);
  const x = (i: number) => 6 + (i * (width - 12)) / (n - 1);
  const y = (v: number) => 6 + (height - 26) * (1 - Math.max(0, v - floor) / Math.max(1, max - floor));
  // Base de cada camada = soma das camadas de baixo, calculada antes (sem reatribuir no map).
  const bases = layers.map((_, li) => Array.from({ length: n }, (_, i) => layers.slice(0, li).reduce((sum, layer) => sum + (layer.values[i] ?? 0), 0)));
  const paths = layers.map((layer, li) => {
    const base = bases[li];
    const top = base.map((b, i) => b + (layer.values[i] ?? 0));
    const d = `${top.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} ${base.map((_, i) => `L${x(n - 1 - i).toFixed(1)},${y(base[n - 1 - i]).toFixed(1)}`).join(' ')}Z`;
    return <path key={layer.id} d={d} fill={layer.color} fillOpacity={0.85} />;
  });
  const line = totals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const ticks = [0, Math.round((n - 1) / 4), Math.round((n - 1) / 2), Math.round((3 * (n - 1)) / 4), n - 1];
  return (
    <svg className="vault-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={0} x2={width} y1={6 + (height - 26) * f} y2={6 + (height - 26) * f} stroke="currentColor" strokeOpacity={0.12} strokeDasharray="2 3" />)}
      {paths}
      <path d={line} fill="none" stroke="#d1fae5" strokeWidth={1.6} />
      <circle cx={x(0)} cy={y(totals[0])} r={3.5} fill="#fff" />
      <circle cx={x(n - 1)} cy={y(totals[n - 1])} r={4} fill="#10b981" stroke="#fff" strokeWidth={1.5} />
      {ticks.map((i) => (
        <text key={i} x={Math.min(Math.max(x(i), 14), width - 20)} y={height - 6} fontSize={9.5} textAnchor="middle" fill="currentColor" fillOpacity={0.55}>{labels[i]}</text>
      ))}
    </svg>
  );
}

/** Linha do saldo até o salário: o ponto mais baixo fica marcado. */
export function ForecastLine({ points, labels, ariaLabel }: { points: number[]; labels: string[]; ariaLabel: string }) {
  if (points.length < 2) return null;
  const width = 330;
  const height = 92;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const lo = min < 0 ? min : min * 0.9;
  const span = Math.max(max - lo, 1);
  const x = (i: number) => 8 + (i * (width - 16)) / (points.length - 1);
  const y = (v: number) => 8 + (height - 26) * (1 - (v - lo) / span);
  const low = points.indexOf(min);
  const path = points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg className="vault-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      {min < 0 && <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke="#7f1d1d" strokeDasharray="3 3" />}
      <path d={path} fill="none" stroke="#60a5fa" strokeWidth={2.2} strokeLinejoin="round" />
      <circle cx={x(low)} cy={y(min)} r={4.5} fill={min < 0 ? '#f87171' : '#fbbf24'} />
      <circle cx={x(points.length - 1)} cy={y(points[points.length - 1])} r={4} fill="#10b981" />
      {labels.map((label, i) => (i === 0 || i === labels.length - 1 || i === low) ? (
        <text key={i} x={Math.min(Math.max(x(i), 14), width - 14)} y={height - 3} fontSize={9.5} textAnchor="middle" fill="currentColor" fillOpacity={0.55}>{label}</text>
      ) : null)}
    </svg>
  );
}
