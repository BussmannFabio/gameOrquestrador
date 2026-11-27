import {
  defaultEngineForProvider,
  MEDIA_PROMPT_GUIDELINE,
  type DispatchEngineConfig,
} from './valemind-dispatch';
import {
  initialProjects,
  type ValeMindAgentSpec,
  type ValeMindProject,
} from './valemind-projects';

export type OrchestrationScope = 'auto' | 'pc' | (string & {});

export type TaskCriticalityInput = 'auto' | 'low' | 'medium' | 'high' | 'critical';
export type TaskCriticality = 'low' | 'medium' | 'high' | 'critical';

export interface OrchestrationRequest {
  task: string;
  scope: OrchestrationScope;
  criticality: TaskCriticalityInput;
  pcFolder?: string;
}

export interface OrchestrationOwner {
  projectId: string;
  projectName: string;
  roleName: string;
  reason: string;
  engine: DispatchEngineConfig;
  tier?: 'standard' | 'economy';
}

export interface OrchestrationPlan {
  scope: 'pc' | string;
  scopeLabel: string;
  pcFolder?: string;
  criticality: TaskCriticality;
  criticalityLabel: string;
  area: string;
  owner: OrchestrationOwner;
  steps: string[];
  requiresHumanApproval: boolean;
}

export const CRITICALITY_LABELS: Record<TaskCriticality, string> = {
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
  critical: 'Crítica',
};

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function hasAny(text: string, terms: readonly string[]): boolean {
  return terms.some((term) => {
    if (term.length <= 3 && /^[a-z0-9]+$/i.test(term)) {
      return new RegExp(`\\b${term}\\b`, 'i').test(text);
    }
    return text.includes(term);
  });
}

function adjustEngineForCriticality(
  base: DispatchEngineConfig | undefined,
  criticality: TaskCriticality,
): DispatchEngineConfig {
  const engine: DispatchEngineConfig = base ? { ...base } : defaultEngineForProvider('antigravity');
  if (criticality === 'critical' || criticality === 'high') {
    if (engine.provider === 'antigravity' && engine.model.includes('3.8-flash')) {
      return { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'high' };
    }
    if (engine.provider === 'antigravity' || engine.provider === 'codex') {
      return { ...engine, effort: 'high' };
    }
  }
  if (criticality === 'low' && engine.effort === 'high') {
    return { ...engine, effort: 'medium' };
  }
  return engine;
}

function detectScope(
  normalizedTask: string,
  requestedScope: OrchestrationScope,
  projects: readonly ValeMindProject[],
): { scope: 'pc' | string; project?: ValeMindProject; label: string } {
  if (requestedScope === 'pc') {
    return { scope: 'pc', label: 'PC local (Sistema)' };
  }
  if (requestedScope !== 'auto') {
    const chosen = projects.find((p) => p.id === requestedScope);
    if (chosen) return { scope: chosen.id, project: chosen, label: chosen.name };
  }

  // Checa menção explícita a algum projeto cadastrado.
  for (const project of projects) {
    const foldedName = fold(project.name);
    const foldedId = fold(project.id).replace(/-/g, ' ');
    const foldedFolder = project.defaultDesktopFolder ? fold(project.defaultDesktopFolder) : '';
    const extraTerms: string[] = [];
    if (project.id === 'real-mercado') extraTerms.push('real mercado', 'realmercado', 'mercado pago', 'checkout', 'supabase', 'prisma', 'catalogo');
    if (project.id === 'erp-kellynha') extraTerms.push('kellynha', 'erp');
    if (project.id === 'vale-mind') extraTerms.push('vale mind', 'valemind', 'escritorio virtual', 'habblaud', 'site institucional', 'orca');

    const candidates = [foldedName, foldedId, foldedFolder, ...extraTerms].filter((t) => t.length >= 3);
    if (hasAny(normalizedTask, candidates)) {
      return { scope: project.id, project, label: project.name };
    }
  }

  // Checa se a tarefa é local no computador / sistema operacional.
  if (
    hasAny(normalizedTask, [
      'no pc',
      'no computador',
      'meu pc',
      'minha maquina',
      'windows',
      'desktop',
      'area de trabalho',
      'downloads',
      'disco',
      'powershell',
      'pasta local',
      'arquivos locais',
      'instalar no pc',
      'limpar cache',
      'organizar pastas',
      'sistema operacional',
    ])
  ) {
    return { scope: 'pc', label: 'PC local (Sistema)' };
  }

  const fallback = projects.find((p) => p.id === 'vale-mind') ?? projects[0] ?? initialProjects[2];
  return { scope: fallback.id, project: fallback, label: fallback.name };
}

function detectCriticality(normalizedTask: string, requested: TaskCriticalityInput): TaskCriticality {
  if (requested !== 'auto') return requested;

  if (
    hasAny(normalizedTask, [
      'critico',
      'critica',
      'urgente',
      'emergencia',
      'producao',
      'fora do ar',
      'vazamento',
      'vulnerabilidade',
      'ataque',
      'pagamento',
      'checkout',
      'mercado pago',
      'banco de dados',
      'deletar',
      'apagar',
      'formatar',
      'seguranca',
      'lgpd',
    ])
  ) {
    return 'critical';
  }

  if (
    hasAny(normalizedTask, [
      'contrato',
      'juridico',
      'autenticacao',
      'permissao',
      'deploy',
      'publicar',
      'migracao',
      'migracoes',
      'regressao',
      'falha',
      'erro grave',
      'financeiro',
      'nota fiscal',
      'infraestrutura',
    ])
  ) {
    return 'high';
  }

  if (
    hasAny(normalizedTask, [
      'resumir',
      'resumo',
      'listar',
      'organizar',
      'documentacao',
      'readme',
      'renomear',
      'em lote',
      'varredura',
      'lint',
      'simples',
      'rapido',
      'texto',
    ])
  ) {
    return 'low';
  }

  return 'medium';
}

interface AreaMatch {
  area: string;
  roleHints: string[];
  preferEconomyOnLow?: boolean;
  requiresApproval?: boolean;
}

function detectArea(normalizedTask: string, scope: 'pc' | string): AreaMatch {
  if (hasAny(normalizedTask, ['seguranca', 'vulnerabilidade', 'ameaca', 'auditoria', 'rls', 'owasp', 'incidente'])) {
    return {
      area: 'Segurança & Compliance',
      roleHints: ['orquestracao de seguranca', 'api e acesso', 'devsecops', 'orquestrador geral'],
      requiresApproval: true,
    };
  }
  if (hasAny(normalizedTask, ['contrato', 'juridico', 'clausula', 'termo', 'privacidade', 'lgpd', 'cnpj', 'compliance'])) {
    return {
      area: 'Jurídico & Contratos',
      roleHints: ['juridico', 'orquestracao de seguranca', 'orquestrador geral'],
      requiresApproval: true,
    };
  }
  if (hasAny(normalizedTask, ['checkout', 'pagamento', 'mercado pago', 'pedido', 'carrinho', 'cobranca', 'pix'])) {
    return {
      area: 'Checkout & Pagamentos',
      roleHints: ['checkout e dados', 'backend', 'desenvolvimento'],
      requiresApproval: true,
    };
  }
  if (hasAny(normalizedTask, ['login', 'auth', 'autenticacao', 'permissao', 'acesso', 'token', 'api', 'endpoint'])) {
    return {
      area: 'API, Backend & Acesso',
      roleHints: ['api e acesso', 'backend', 'desenvolvimento'],
    };
  }
  if (hasAny(normalizedTask, ['deploy', 'ci/cd', 'github actions', 'docker', 'infra', 'servidor', 'monitoramento', 'build'])) {
    return {
      area: 'Infraestrutura & DevSecOps',
      roleHints: ['devsecops e infraestrutura', 'desenvolvimento', 'backend'],
    };
  }
  if (hasAny(normalizedTask, ['teste', 'qa', 'regressao', 'bug', 'e2e', 'validar fluxo', 'evidencia'])) {
    return {
      area: 'QA & Validação',
      roleHints: ['qa de regressao', 'qa', 'desenvolvimento'],
    };
  }
  if (hasAny(normalizedTask, ['layout', 'css', 'tela', 'interface', 'frontend', 'botao', 'responsivo', 'ui', 'ux', 'design'])) {
    return {
      area: 'Frontend & Interface',
      roleHints: ['frontend', 'desenvolvimento', 'marketing'],
    };
  }
  if (hasAny(normalizedTask, ['marketing', 'campanha', 'copy', 'post', 'logo', 'identidade', 'marca', 'brand', 'posicionamento'])) {
    return {
      area: 'Marketing & Conteúdo',
      roleHints: ['marketing', 'orquestrador geral'],
    };
  }
  if (hasAny(normalizedTask, ['financeiro', 'custo', 'orcamento', 'planilha', 'nota fiscal', 'proposta', 'faturamento'])) {
    return {
      area: 'Financeiro & Operações',
      roleHints: ['financeiro e operacoes', 'gerente', 'orquestrador geral'],
    };
  }
  if (hasAny(normalizedTask, ['resumir', 'resumo', 'triagem', 'em lote', 'varredura', 'converter', 'logs extensos', 'documentacao'])) {
    return {
      area: 'Alto Volume & Triagem',
      roleHints: ['triagem e resumo', 'executor economico', 'executor mecanico'],
      preferEconomyOnLow: true,
    };
  }
  if (scope === 'pc') {
    return {
      area: 'Sistema & Automação no PC',
      roleHints: ['desenvolvimento', 'executor economico', 'orquestrador geral'],
      preferEconomyOnLow: true,
    };
  }
  return {
    area: 'Desenvolvimento & Coordenação',
    roleHints: ['desenvolvimento', 'gerente', 'gerente do erp', 'orquestrador do projeto', 'orquestrador geral'],
    preferEconomyOnLow: true,
  };
}

function findAgentByHints(
  project: ValeMindProject | undefined,
  hints: readonly string[],
): ValeMindAgentSpec | undefined {
  const agents = project?.agents ?? [];
  for (const hint of hints) {
    const match = agents.find((a) => fold(a.name).includes(hint));
    if (match) return match;
  }
  return undefined;
}

function pickOwner(
  scopeInfo: { scope: 'pc' | string; project?: ValeMindProject; label: string },
  areaMatch: AreaMatch,
  criticality: TaskCriticality,
  projects: readonly ValeMindProject[],
): OrchestrationOwner {
  const valeMind = projects.find((p) => p.id === 'vale-mind') ?? projects[0] ?? initialProjects[2];
  const targetProject = scopeInfo.project ?? valeMind;

  // Em criticidade baixa e área compatível com alto volume/rotina, prioriza agente econômico para economizar tokens.
  if (criticality === 'low' && areaMatch.preferEconomyOnLow) {
    const eco = targetProject.agents?.find((a) => a.tier === 'economy')
      ?? valeMind.agents?.find((a) => a.tier === 'economy');
    if (eco) {
      const ownerProject = targetProject.agents?.includes(eco) ? targetProject : valeMind;
      return {
        projectId: ownerProject.id,
        projectName: ownerProject.name,
        roleName: eco.name,
        reason: `Criticidade baixa em ${areaMatch.area}: alocado ao perfil econômico para entrega rápida com menor consumo.`,
        engine: adjustEngineForCriticality(eco.defaultEngine, criticality),
        tier: eco.tier,
      };
    }
  }

  // Busca especialista respeitando a ordem de prioridade dos hints:
  // primeiro no projeto-alvo; se não existir, na equipe central da Vale Mind (ex.: Jurídico, Marketing, Financeiro).
  for (const hint of areaMatch.roleHints) {
    const projectSpecialist = findAgentByHints(targetProject, [hint]);
    if (projectSpecialist) {
      return {
        projectId: targetProject.id,
        projectName: targetProject.name,
        roleName: projectSpecialist.name,
        reason: `Especialista de ${areaMatch.area} no projeto ${targetProject.name} (criticidade ${CRITICALITY_LABELS[criticality].toLowerCase()}).`,
        engine: adjustEngineForCriticality(projectSpecialist.defaultEngine, criticality),
        tier: projectSpecialist.tier,
      };
    }
    if (targetProject.id !== valeMind.id) {
      const sharedSpecialist = findAgentByHints(valeMind, [hint]);
      if (sharedSpecialist) {
        return {
          projectId: valeMind.id,
          projectName: valeMind.name,
          roleName: sharedSpecialist.name,
          reason: `Área ${areaMatch.area} atendida pela equipe central da ${valeMind.name}, vinculada a ${targetProject.name}.`,
          engine: adjustEngineForCriticality(sharedSpecialist.defaultEngine, criticality),
          tier: sharedSpecialist.tier,
        };
      }
    }
  }

  // Fallback seguro: Orquestrador geral ou primeiro agente do projeto.
  const fallbackAgent =
    valeMind.agents?.find((a) => fold(a.name).includes('orquestrador')) ??
    targetProject.agents?.[0] ?? {
      name: 'Orquestrador geral',
      description: 'Recebe demandas, cria o plano e define o responsável.',
      mediaFocus: 'Aceita prints, PDFs e documentos.',
      defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'medium' },
    };
  const ownerProject = targetProject.agents?.includes(fallbackAgent) ? targetProject : valeMind;
  return {
    projectId: ownerProject.id,
    projectName: ownerProject.name,
    roleName: fallbackAgent.name,
    reason: `Coordenação geral para ${areaMatch.area} (${CRITICALITY_LABELS[criticality].toLowerCase()}).`,
    engine: adjustEngineForCriticality(fallbackAgent.defaultEngine, criticality),
    tier: fallbackAgent.tier,
  };
}

export function planOrchestratedTask(
  request: OrchestrationRequest,
  projects: readonly ValeMindProject[] = initialProjects,
): OrchestrationPlan {
  const cleanTask = request.task.trim();
  const normalized = fold(cleanTask);
  const scopeInfo = detectScope(normalized, request.scope, projects);
  const criticality = detectCriticality(normalized, request.criticality);
  const areaMatch = detectArea(normalized, scopeInfo.scope);
  const owner = pickOwner(scopeInfo, areaMatch, criticality, projects);
  const requiresHumanApproval =
    criticality === 'critical' || criticality === 'high' || Boolean(areaMatch.requiresApproval);

  const steps: string[] = [
    `Triagem de escopo (${scopeInfo.label}) e validação de pré-requisitos/arquivos envolvidos.`,
    `Execução principal por ${owner.roleName} (${owner.projectName}) com foco em ${areaMatch.area}.`,
  ];
  if (requiresHumanApproval) {
    steps.push('Checkpoint de segurança: apresentar impacto/plano antes de ações destrutivas, jurídicas ou de produção.');
  }
  steps.push(
    scopeInfo.scope === 'pc'
      ? 'Verificação do resultado no sistema local e resumo objetivo do que foi alterado.'
      : 'Validação técnica (testes/build/preview aplicáveis) e consolidação da entrega.',
  );

  return {
    scope: scopeInfo.scope,
    scopeLabel: scopeInfo.label,
    pcFolder: scopeInfo.scope === 'pc' && request.pcFolder?.trim() ? request.pcFolder.trim() : undefined,
    criticality,
    criticalityLabel: CRITICALITY_LABELS[criticality],
    area: areaMatch.area,
    owner,
    steps,
    requiresHumanApproval,
  };
}

function summarizeTeamsCatalog(projects: readonly ValeMindProject[]): string {
  return projects
    .map((p) => {
      const roles = (p.agents ?? [])
        .map((a) => `${a.name}${a.tier === 'economy' ? ' [econômico]' : ''}`)
        .join(', ');
      return `- ${p.name} (${p.id}): ${roles || 'Orquestrador do projeto, Desenvolvimento'}`;
    })
    .join('\n');
}

export function buildOrchestratorPrompt(
  request: OrchestrationRequest,
  plan: OrchestrationPlan,
  projects: readonly ValeMindProject[],
): string {
  const valeMind = projects.find((p) => p.id === 'vale-mind');
  const docsLine = valeMind?.docs?.length
    ? `Contratos e documentação: ${valeMind.docs.map((d) => `${d.label} (${d.path})`).join('; ')}`
    : '';
  const targetProject = plan.scope !== 'pc' ? projects.find((p) => p.id === plan.scope) : undefined;
  const targetContext = targetProject?.context ? `Contexto do projeto-alvo (${targetProject.name}): ${targetProject.context}` : '';
  const targetDocs = targetProject?.docs?.length && targetProject.id !== 'vale-mind'
    ? `Docs do projeto-alvo: ${targetProject.docs.map((d) => `${d.label} (${d.path})`).join('; ')}`
    : '';

  return [
    '[VM:vale-mind:Orquestrador geral]',
    'Projeto: Vale Mind',
    'Papel: Bot Orquestrador Geral (Modo Orquestração Rápida)',
    'Instruções de orquestração:',
    '1. Analise a demanda recebida e produza um PLANO objetivo em etapas.',
    '2. Confirme ou ajuste a CRITICIDADE, a ÁREA envolvida e o RESPONSÁVEL ideal dentre as equipes cadastradas.',
    '3. Se a criticidade for Alta ou Crítica (ou envolver produção, pagamentos, jurídico ou alterações destrutivas no PC), explicite os riscos e peça validação humana antes de executar ações irreversíveis.',
    '4. Quando o escopo permitir execução imediata e segura, execute ou delegue ao responsável adequado (usando subagentes/Orca quando aplicável) e consolide o resultado final.',
    '',
    '[PRÉ-TRIAGEM DO ESCRITÓRIO]',
    `Escopo detectado: ${plan.scopeLabel}${plan.pcFolder ? ` (${plan.pcFolder})` : ''}`,
    `Criticidade sugerida: ${plan.criticalityLabel}`,
    `Área envolvida: ${plan.area}`,
    `Responsável sugerido: ${plan.owner.projectName} · ${plan.owner.roleName} (${plan.owner.reason})`,
    `Aprovação humana recomendada: ${plan.requiresHumanApproval ? 'Sim' : 'Não (execução direta segura)'}`,
    'Plano inicial sugerido:',
    ...plan.steps.map((step, i) => `  ${i + 1}. ${step}`),
    '',
    '[EQUIPES E RESPONSÁVEIS DISPONÍVEIS]',
    summarizeTeamsCatalog(projects),
    targetContext,
    targetDocs,
    docsLine,
    MEDIA_PROMPT_GUIDELINE,
    '',
    `Tarefa: ${request.task.trim() || 'Analise os arquivos anexados e proponha o plano com o responsável.'}`,
  ]
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n');
}

export function buildOwnerDirectPrompt(
  request: OrchestrationRequest,
  plan: OrchestrationPlan,
  projects: readonly ValeMindProject[],
): string {
  const ownerProject = projects.find((p) => p.id === plan.owner.projectId);
  const ownerAgent = ownerProject?.agents?.find(
    (a) => a.name.toLowerCase() === plan.owner.roleName.toLowerCase(),
  );
  const docsLine = ownerProject?.docs?.length
    ? `Contratos e documentação: ${ownerProject.docs.map((d) => `${d.label} (${d.path})`).join('; ')}`
    : '';

  return [
    `[VM:${plan.owner.projectId}:${plan.owner.roleName}]`,
    `Projeto: ${plan.owner.projectName}`,
    `Papel: ${plan.owner.roleName}`,
    ownerAgent?.description ?? 'Atua na função definida seguindo o plano orquestrado.',
    ownerProject?.context ? `Contexto: ${ownerProject.context}` : '',
    docsLine,
    '',
    '[PLANO ORQUESTRADO]',
    `Escopo: ${plan.scopeLabel}${plan.pcFolder ? ` (${plan.pcFolder})` : ''}`,
    `Criticidade: ${plan.criticalityLabel} · Área: ${plan.area}`,
    ...plan.steps.map((step, i) => `${i + 1}. ${step}`),
    MEDIA_PROMPT_GUIDELINE,
    '',
    `Tarefa: ${request.task.trim() || 'Analise os arquivos anexados e execute conforme o plano.'}`,
  ]
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n');
}
