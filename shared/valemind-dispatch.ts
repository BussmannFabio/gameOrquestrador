export const dispatchModels = {
  codex: [
    ['gpt-6.2-sol', 'GPT-6.2 Sol · uso geral'],
    ['gpt-6.2-astra', 'GPT-6.2 Astra · tarefas complexas'],
    ['gpt-6-luna', 'GPT-6 Luna · tarefas leves'],
  ],
  antigravity: [
    ['gemini-4-neon-medium', 'Gemini 4 Neon · raciocínio avançado'],
    ['gemini-4-carbon-high', 'Gemini 4 Carbon · alta precisão'],
    ['gemini-4-argon-medium', 'Gemini 4 Argon · equilibrado'],
    ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen · rápido e capaz'],
    ['gemini-3.8-flash-low', 'Gemini 3.8 Flash · ultra econômico'],
    ['gemini-pro-orchestrator-neon', 'Orchestrator Neon · orquestração'],
    ['gemini-pro-orchestrator', 'Orchestrator Carbon · orquestração'],
    ['gemini-pro-orchestrator-argon', 'Orchestrator Argon · orquestração'],
    ['claude-opus-5-5-medium', 'Claude Opus 5.5 · via Antigravity'],
    ['claude-sonnet-5-5-medium', 'Claude Sonnet 5.5 · via Antigravity'],
    ['gpt-oss-120b-medium', 'GPT-OSS 120B · via Antigravity'],
  ],
  gemini: [
    ['gemini-3-pro-preview', 'Gemini 3 Pro · prévia'],
    ['gemini-3-flash-preview', 'Gemini 3 Flash · prévia'],
    ['gemini-2.5-pro', 'Gemini 2.5 Pro'],
    ['gemini-2.5-flash', 'Gemini 2.5 Flash'],
  ],
} as const;

export type DispatchProvider = keyof typeof dispatchModels;

export const dispatchProviderLabels: Record<DispatchProvider, string> = {
  codex: 'Codex',
  antigravity: 'Antigravity (Gemini 4 · Claude 5.5 · GPT-OSS)',
  gemini: 'Gemini CLI',
};

export const dispatchEfforts = [
  { value: 'low', label: 'Low · mais rápido' },
  { value: 'medium', label: 'Mid · equilibrado' },
  { value: 'high', label: 'High · análise mais profunda' },
  { value: 'xhigh', label: 'XHigh · raciocínio máximo' },
] as const;

export type DispatchEffort = (typeof dispatchEfforts)[number]['value'];

export interface DispatchEngineConfig {
  provider: DispatchProvider;
  model: string;
  effort: DispatchEffort | '';
}

export interface DispatchAttachmentPayload {
  name: string;
  type?: string;
  dataBase64: string;
}

export interface ProviderQuotaInfo {
  provider: DispatchProvider;
  account?: string;
  plan?: string;
  remaining5h?: number;
  remainingWeekly?: number;
  resetsAt5h?: string;
  exhausted: boolean;
}

export const MAX_DISPATCH_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export const MEDIA_PROMPT_GUIDELINE =
  'Mídias e documentos: você aceita imagens, prints, PDFs, planilhas e documentos anexados. Sempre que houver a seção [MÍDIAS E DOCUMENTOS ANEXADOS], abra e inspecione os arquivos pelos caminhos absolutos informados antes de concluir.';

const ANTIGRAVITY_XHIGH_VARIANT = /^(gemini-4-neon|gemini-4-hydrogen)-(low|medium|high|xhigh)$/;
const ANTIGRAVITY_STD_VARIANT = /^(gemini-4-carbon|gemini-4-argon|gemini-3\.8-flash|claude-opus-5-5|claude-sonnet-5-5)-(low|medium|high)$/;

export function supportedDispatchEfforts(provider: DispatchProvider, model: string): readonly DispatchEffort[] {
  if (!model) return [];
  if (provider === 'codex') {
    return dispatchModels.codex.some(([id]) => id === model) ? ['low', 'medium', 'high'] : [];
  }
  if (provider === 'antigravity') {
    if (ANTIGRAVITY_XHIGH_VARIANT.test(model)) return ['low', 'medium', 'high', 'xhigh'];
    if (ANTIGRAVITY_STD_VARIANT.test(model)) return ['low', 'medium', 'high'];
    return [];
  }
  return [];
}

export function supportsDispatchEffort(provider: DispatchProvider, model: string): boolean {
  return supportedDispatchEfforts(provider, model).length > 0;
}

export function defaultEngineForProvider(provider: DispatchProvider): DispatchEngineConfig {
  if (provider === 'antigravity') return { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'medium' };
  if (provider === 'gemini') return { provider: 'gemini', model: 'gemini-2.5-pro', effort: '' };
  return { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' };
}

export function dispatchModelChoice(provider: DispatchProvider, model: string, effort: unknown):
  { model: string; effort?: DispatchEffort } | { error: string } {
  if (effort === undefined || effort === '') return { model };
  const level = dispatchEfforts.find((option) => option.value === effort)?.value;
  if (!level) return { error: 'Selecione um esforço válido: Low, Mid, High ou XHigh.' };
  if (!model) return { error: 'Selecione um modelo antes de definir o esforço.' };
  const supported = supportedDispatchEfforts(provider, model);
  if (!supported.length) return { error: 'Este modelo não aceita ajuste de esforço pelo Orca.' };
  if (!supported.includes(level)) {
    return { error: `O modelo selecionado aceita apenas: ${supported.join(', ')}.` };
  }

  const family = provider === 'antigravity'
    ? (ANTIGRAVITY_XHIGH_VARIANT.exec(model)?.[1] ?? ANTIGRAVITY_STD_VARIANT.exec(model)?.[1])
    : undefined;
  return { model: family ? `${family}-${level}` : model, effort: level };
}
