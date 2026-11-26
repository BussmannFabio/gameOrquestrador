export const steps = [
  { title: 'Investigar', detail: 'Localizar o problema e definir como reproduzir.' },
  { title: 'Executar', detail: 'Aplicar a menor mudança que atende ao objetivo.' },
  { title: 'Validar', detail: 'Verificar o resultado na revisão que será entregue.' }
];

export const providers = { codex: 'Codex', antigravity: 'Gemini / Antigravity' };
export const budgetSpent = usage => (usage?.input ?? 0) + (usage?.output ?? 0);
export const grossUsage = usage => budgetSpent(usage) + (usage?.cache ?? 0);
export const cacheRate = usage => usage && usage.input + usage.cache > 0
  ? Math.round(100 * usage.cache / (usage.input + usage.cache))
  : null;


export const training = {
  title: 'Real Mercado · Corrigir a prévia mobile',
  goal: 'Corrija o corte da logo, preserve o layout e entregue um check da versão final.',
  budget: 52_000,
  baseline: 70_000
};

export const moves = [
  [
    { label: 'Buscar a regra em 360 px', provider: 'antigravity', input: 6800, cache: 0, output: 1100,
      result: 'Gemini encontrou a regra que corta a logo em 360 px e devolveu o arquivo e a linha.' },
    { label: 'Pedir auditoria visual ampla', provider: 'antigravity', input: 29_000, cache: 0, output: 2500,
      result: 'A auditoria encontrou o mesmo corte e analisou mais cinco telas fora do escopo.' }
  ],
  [
    { label: 'Passar achado e trecho relevante', provider: 'codex', input: 13_400, cache: 18_000, output: 2100,
      result: 'Codex corrigiu a largura da logo e usou a sessão de implementação com contexto estável.' },
    { label: 'Reabrir o diagnóstico em sessão nova', provider: 'codex', input: 27_600, cache: 0, output: 3500,
      result: 'Codex reconstruiu o diagnóstico e aplicou a mesma correção.' }
  ],
  [
    { label: 'Rodar check local com saída curta', provider: 'local', input: 0, cache: 0, output: 0,
      result: 'O check local verificou a prévia em 360 px e preservou o código de saída.' },
    { label: 'Pedir análise de todo o log', provider: 'codex', input: 18_000, cache: 12_000, output: 2600,
      result: 'Codex confirmou o check, mas teve de ler o log completo.' }
  ]
];

export function trainingResult(choices) {
  const selected = choices.map((choice, stage) => moves[stage]?.[choice]).filter(Boolean);
  const usage = selected.reduce((total, move) => ({
    input: total.input + move.input, cache: total.cache + move.cache, output: total.output + move.output
  }), { input: 0, cache: 0, output: 0 });
  return {
    selected, usage, spent: budgetSpent(usage), done: selected.length === moves.length,
    withinBudget: budgetSpent(usage) <= training.budget
  };
}
