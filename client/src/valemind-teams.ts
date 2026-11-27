import {
  defaultEngineForProvider,
  dispatchModels,
  MEDIA_PROMPT_GUIDELINE,
  type DispatchEffort,
  type DispatchEngineConfig,
} from '../../shared/valemind-dispatch';
import {
  initialProjects,
  type ValeMindAgentSpec,
  type ValeMindProject,
} from '../../shared/valemind-projects';
import { safeLocalStorage } from './ui/prefs';
import { openDispatch } from './valemind-dispatch';

const ECONOMY_ENGINE: DispatchEngineConfig = {
  provider: 'antigravity',
  model: 'gemini-3.8-flash-low',
  effort: 'low',
};

const fallbackProjects: ValeMindProject[] = [
  {
    ...initialProjects[2],
    context: 'Coordenação entre projetos e site institucional estático. Validar alterações no preview e no build antes de publicar.',
    agents: [
      {
        name: 'Orquestrador geral',
        description: 'Recebe demandas, escolhe o projeto e o setor, encaminha decisões pendentes e consolida as entregas.',
        mediaFocus: 'Aceita prints de tela, diagramas, PDFs de briefing, planilhas e documentos para triagem e delegação.',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'medium' },
      },
      {
        name: 'Gerente',
        description: 'Define prioridade, critérios de aceite e responsável. Acompanha progresso e pede validação quando necessário.',
        mediaFocus: 'Aceita cronogramas, prints de quadro/status, atas em PDF/DOCX e evidências visuais de entrega.',
        defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      },
      {
        name: 'Jurídico',
        description: 'Organiza contratos, privacidade e conformidade. Encaminha decisões jurídicas para revisão humana.',
        mediaFocus: 'Aceita contratos em PDF/DOCX/MD, Cartão CNPJ, prints de termos/políticas, logos e anexos societários.',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'high' },
      },
      {
        name: 'Marketing',
        description: 'Cuida de posicionamento, conteúdo, identidade e campanhas.',
        mediaFocus: 'Aceita logos, artes, referências visuais, prints de campanhas, brandbooks em PDF e textos de briefing.',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-hydrogen-medium', effort: 'medium' },
      },
      {
        name: 'Desenvolvimento',
        description: 'Implementa e valida o site, integrações e ferramentas internas.',
        mediaFocus: 'Aceita prints de layout/bugs, mockups, logs, especificações em PDF/MD e arquivos de referência.',
        defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      },
      {
        name: 'Financeiro e operações',
        description: 'Acompanha custos, rotinas, documentação e pendências administrativas.',
        mediaFocus: 'Aceita planilhas CSV/XLSX, comprovantes, notas fiscais, propostas em PDF e prints financeiros.',
        defaultEngine: ECONOMY_ENGINE,
      },
      {
        name: 'Executor econômico (Alto volume)',
        tier: 'economy',
        description: 'Executa tarefas extensas e repetitivas que consomem muitos tokens: edições em lote, conversão de arquivos, varredura de repositórios, geração de docs e testes/build.',
        mediaFocus: 'Aceita lotes de prints, PDFs longos, planilhas, logs extensos e arquivos de texto para processamento econômico.',
        defaultEngine: ECONOMY_ENGINE,
      },
      {
        name: 'Triagem e resumo (Flash)',
        tier: 'economy',
        description: 'Lê documentos extensos, prints, atas e logs volumosos e devolve resumos objetivos para economizar tokens dos agentes sêniores.',
        mediaFocus: 'Aceita PDFs longos, contratos, prints múltiplos, planilhas CSV/XLSX e transcrições.',
        defaultEngine: ECONOMY_ENGINE,
      },
    ],
  },
  {
    ...initialProjects[1],
    context: 'Trabalhar no webapp Next.js, com Supabase e Prisma. Consultar .agents/AGENTS.md e a definição do papel antes de executar. Revisar regressões de catálogo, checkout e dados.',
    agents: [
      {
        name: 'Orquestração de segurança',
        description: 'Prioriza riscos e coordena modelagem de ameaças, segurança web e resposta a incidentes.',
        mediaFocus: 'Aceita relatórios de auditoria em PDF/MD, prints de alertas, diagramas de arquitetura e logs.',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'high' },
      },
      {
        name: 'API e acesso',
        description: 'Revisa autenticação, autorização e permissões por função.',
        mediaFocus: 'Aceita prints de fluxos de login/erro, especificações de API, payloads JSON e matrizes de permissão.',
        defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      },
      {
        name: 'Checkout e dados',
        description: 'Revisa pagamentos, integridade do pedido e proteção de dados.',
        mediaFocus: 'Aceita prints do checkout/Mercado Pago, comprovantes de teste, contratos LGPD e relatórios de dados.',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-carbon-high', effort: 'high' },
      },
      {
        name: 'QA de regressão',
        description: 'Valida fluxos críticos e registra evidências das verificações.',
        mediaFocus: 'Aceita screenshots de erro, vídeos curtos, checklists em PDF/MD e evidências de teste.',
        defaultEngine: { provider: 'antigravity', model: 'gemini-3.8-flash-low', effort: 'medium' },
      },
      {
        name: 'DevSecOps e infraestrutura',
        description: 'Cuida de pré-produção, automações do GitHub, verificações e monitoramento.',
        mediaFocus: 'Aceita prints de CI/CD, logs de deploy, diagramas de infraestrutura e relatórios de monitoramento.',
        defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      },
      {
        name: 'Executor mecânico (Alto volume)',
        tier: 'economy',
        description: 'Executa ajustes repetitivos de CSS/componentes, varreduras de código, documentação e rodadas de lint/typecheck/test/build com gasto mínimo de tokens.',
        mediaFocus: 'Aceita prints de UI, listas de ajustes, logs de build/testes e documentos em lote.',
        defaultEngine: ECONOMY_ENGINE,
      },
    ],
  },
  {
    ...initialProjects[0],
    context: 'Consultar os READMEs do projeto, do frontend e do backend. Validar os fluxos do ERP com dados de teste.',
    agents: [
      {
        name: 'Gerente do ERP',
        description: 'Organiza as demandas por fluxo e define critérios de aceite.',
        mediaFocus: 'Aceita prints de telas do ERP, fluxogramas, planilhas de requisitos e documentos em PDF/DOCX.',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-hydrogen-medium', effort: 'medium' },
      },
      {
        name: 'Frontend',
        description: 'Cuida da interface e dos fluxos de cadastro e consulta.',
        mediaFocus: 'Aceita prints de layout, protótipos, imagens de referência e relatórios visuais de ajustes.',
        defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      },
      {
        name: 'Backend',
        description: 'Cuida das regras de negócio, APIs e persistência.',
        mediaFocus: 'Aceita planilhas de regras, arquivos JSON/CSV, especificações em PDF/MD e prints de erros de API.',
        defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      },
      {
        name: 'QA',
        description: 'Verifica os fluxos de ponta a ponta e documenta regressões.',
        mediaFocus: 'Aceita capturas de tela de falhas, evidências de teste, logs e roteiros em PDF/MD.',
        defaultEngine: ECONOMY_ENGINE,
      },
      {
        name: 'Executor mecânico (Alto volume)',
        tier: 'economy',
        description: 'Executa tarefas repetitivas de telas/CRUDs, massas de dados de teste, revisão de logs extensos e documentação com baixo consumo de tokens.',
        mediaFocus: 'Aceita planilhas, prints em lote, logs extensos e roteiros em PDF/MD.',
        defaultEngine: ECONOMY_ENGINE,
      },
    ],
  },
];

let workspaceProjects: ValeMindProject[] = fallbackProjects;

const ENGINE_STORAGE_KEY = 'valemind.agent-engines.v1';

function engineKey(projectId: string, roleName: string): string {
  return `${projectId}:${roleName.trim().toLowerCase()}`;
}

function readEngineStore(): Record<string, DispatchEngineConfig> {
  const storage = safeLocalStorage();
  try {
    const raw = JSON.parse(storage?.getItem(ENGINE_STORAGE_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? raw as Record<string, DispatchEngineConfig> : {};
  } catch {
    return {};
  }
}

function findAgentSpec(projectId: string, roleName: string): { project?: ValeMindProject; agent?: ValeMindAgentSpec } {
  const project = workspaceProjects.find((p) => p.id === projectId);
  const agent = project?.agents?.find((a) => a.name.toLowerCase() === roleName.trim().toLowerCase());
  return { project, agent };
}

export function loadAgentEngine(projectId: string, roleName: string): DispatchEngineConfig {
  const saved = readEngineStore()[engineKey(projectId, roleName)];
  if (saved && (saved.provider === 'codex' || saved.provider === 'antigravity' || saved.provider === 'gemini')) {
    return {
      provider: saved.provider,
      model: typeof saved.model === 'string' ? saved.model : '',
      effort: (saved.effort === 'low' || saved.effort === 'medium' || saved.effort === 'high' || saved.effort === 'xhigh' ? saved.effort : '') as DispatchEffort | '',
    };
  }
  const { agent } = findAgentSpec(projectId, roleName);
  if (agent?.defaultEngine) return { ...agent.defaultEngine };
  return defaultEngineForProvider('codex');
}

export function saveAgentEngine(projectId: string, roleName: string, config: DispatchEngineConfig): void {
  const storage = safeLocalStorage();
  if (storage) {
    try {
      const store = readEngineStore();
      store[engineKey(projectId, roleName)] = config;
      storage.setItem(ENGINE_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Segue funcionando na sessão atual mesmo sem localStorage.
    }
  }
  // Persiste também em valemind-workspace.json para sincronizar via GitHub.
  void fetch('/api/valemind/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: projectId, agentEngine: { roleName, engine: config } }),
  }).catch(() => {});
}

export function formatEngineBadge(config: DispatchEngineConfig): string {
  const providerName = config.provider === 'antigravity'
    ? 'Antigravity'
    : config.provider === 'gemini'
      ? 'Gemini CLI'
      : 'Codex';
  const entry = dispatchModels[config.provider].find(([id]) => id === config.model);
  const modelLabel = entry ? entry[1].split(' · ')[0] : (config.model || 'Padrão');
  const effortLabel = config.effort ? ` (${config.effort.toUpperCase()})` : '';
  return `${providerName} · ${modelLabel}${effortLabel}`;
}

export function buildTeamBrief(projectId: string, roleName: string): string {
  const { project, agent } = findAgentSpec(projectId, roleName);
  const projectName = project?.name ?? initialProjects.find((p) => p.id === projectId)?.name ?? projectId;
  const description = agent?.description ?? 'Atua na função informada seguindo os padrões do projeto.';
  const mediaFocus = agent?.mediaFocus ?? 'Aceita imagens, prints, PDFs e documentos anexados para análise.';
  const context = project?.context ?? 'Consultar a documentação e regras do projeto antes de executar.';
  const docsLine = project?.docs?.length
    ? `Contratos e documentação: ${project.docs.map((d) => `${d.label} (${d.path})`).join('; ')}`
    : '';
  const economyLine = agent?.tier === 'economy'
    ? 'Modo econômico: priorize respostas diretas, edições objetivas e mínimo desperdício de tokens.'
    : '';

  return [
    `[VM:${projectId}:${agent?.name ?? roleName}]`,
    `Projeto: ${projectName}`,
    `Papel: ${agent?.name ?? roleName}`,
    description,
    `Mídias aceitas: ${mediaFocus}`,
    `Contexto: ${context}`,
    docsLine,
    economyLine,
    MEDIA_PROMPT_GUIDELINE,
    '',
    'Tarefa: ',
  ].filter((line, idx, arr) => line !== '' || idx === arr.length - 2).join('\n');
}

export interface TeamConversations {
  roles(projectId: string): string[];
  sessions(projectId: string, roleName: string): { id: string; label: string }[];
  open(id: string): boolean;
}

export function createTeamsPanel(conversations: TeamConversations) {
  const panel = document.createElement('dialog');
  panel.className = 'vm-projects';
  panel.setAttribute('aria-labelledby', 'vm-teams-title');
  panel.innerHTML =
    '<header><h1 id="vm-teams-title">Equipes e Motores</h1><form method="dialog"><button>Fechar</button></form></header>' +
    '<p>Abra uma conversa ativa para acrescentar contexto ou envie uma nova tarefa com arquivos pelo motor escolhido.</p>' +
    '<p role="status"></p>' +
    '<div data-teams-root></div>';
  const status = panel.querySelector<HTMLElement>('[role=status]')!;
  const root = panel.querySelector<HTMLElement>('[data-teams-root]')!;

  function renderTeams() {
    root.replaceChildren();
    for (const project of workspaceProjects) {
      const agents = [...(project.agents ?? [])];
      for (const name of conversations.roles(project.id)) {
        if (!agents.some((role) => role.name.toLowerCase() === name.toLowerCase())) {
          agents.push({ name, description: '', mediaFocus: 'Aceita imagens, prints, PDFs e documentos anexados.' });
        }
      }
      if (!agents.length) continue;

      const card = document.createElement('section');
      card.className = 'vm-team';
      const title = document.createElement('h2');
      title.textContent = project.name;
      const context = document.createElement('p');
      context.textContent = project.context ?? '';
      card.append(title, context);

      if (project.docs?.length) {
        const docsEl = document.createElement('p');
        docsEl.className = 'vm-team-docs';
        docsEl.textContent = `📄 Contratos/Docs: ${project.docs.map((d) => d.label).join(' · ')}`;
        card.append(docsEl);
      }

      const rolesList = document.createElement('ul');
      for (const role of agents) {
        const row = document.createElement('li');
        const head = document.createElement('div');
        head.className = 'vm-team-head';

        const nameWrap = document.createElement('div');
        nameWrap.className = 'vm-team-name';
        const label = document.createElement('strong');
        label.textContent = role.name;
        nameWrap.append(label);
        if (role.tier === 'economy') {
          const eco = document.createElement('span');
          eco.className = 'vm-eco-pill';
          eco.textContent = '⚡ Econômico';
          nameWrap.append(eco);
        }

        const badge = document.createElement('span');
        badge.className = 'vm-engine-badge';
        const refreshBadge = () => {
          const cfg = loadAgentEngine(project.id, role.name);
          badge.textContent = `Motor: ${formatEngineBadge(cfg)}`;
          badge.dataset.provider = cfg.provider;
        };
        refreshBadge();
        head.append(nameWrap, badge);

        const desc = document.createElement('span');
        desc.textContent = role.description;

        const mediaNote = document.createElement('small');
        mediaNote.className = 'vm-team-media';
        mediaNote.textContent = `📎 ${role.mediaFocus}`;

        const brief = buildTeamBrief(project.id, role.name);

        const dispatch = document.createElement('button');
        dispatch.textContent = 'Nova tarefa';
        dispatch.setAttribute('aria-label', 'Nova tarefa para ' + role.name);
        dispatch.onclick = () => {
          panel.close();
          openDispatch(project.id, `${project.name} · ${role.name}`, brief, {
            roleName: role.name,
            defaultFolder: project.folder,
            initialEngine: loadAgentEngine(project.id, role.name),
            onEngineSaved: () => refreshBadge(),
          });
        };

        const switchBtn = document.createElement('button');
        switchBtn.textContent = 'Alterar motor';
        switchBtn.className = 'vm-btn-secondary';
        switchBtn.setAttribute('aria-label', 'Alterar motor de ' + role.name);
        switchBtn.onclick = () => {
          panel.close();
          openDispatch(project.id, `${project.name} · ${role.name}`, brief, {
            roleName: role.name,
            mode: 'configure-engine',
            defaultFolder: project.folder,
            initialEngine: loadAgentEngine(project.id, role.name),
            onEngineSaved: (saved) => {
              refreshBadge();
              status.textContent = `Motor de ${role.name} atualizado para ${formatEngineBadge(saved)}.`;
            },
          });
        };

        const copy = document.createElement('button');
        copy.textContent = 'Copiar contexto';
        copy.className = 'vm-btn-secondary';
        copy.setAttribute('aria-label', 'Copiar contexto de ' + role.name);
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(brief);
            status.textContent = 'Contexto (com suporte a mídias e docs) copiado.';
          } catch {
            status.textContent = 'Não foi possível acessar a área de transferência.';
          }
        };

        const actions = document.createElement('div');
        actions.className = 'vm-team-actions';
        const sessions = conversations.sessions(project.id, role.name);
        if (sessions.length) {
          const open = document.createElement('button');
          open.type = 'button';
          open.className = 'vm-btn-secondary';
          open.textContent = 'Abrir conversa';
          open.setAttribute('aria-label', 'Abrir conversa de ' + role.name);
          const choice = document.createElement('select');
          choice.setAttribute('aria-label', 'Sessões de ' + role.name);
          for (const session of sessions) choice.add(new Option(session.label, session.id));
          if (sessions.length > 1) actions.append(choice);
          open.onclick = () => {
            const id = choice.value;
            panel.close();
            if (conversations.open(id)) return;
            panel.showModal();
            status.textContent = 'A sessão selecionada encerrou ou saiu do escritório.';
            renderTeams();
          };
          actions.append(open);
        }
        actions.append(dispatch, switchBtn, copy);
        row.append(head);
        if (role.description) row.append(desc);
        row.append(mediaNote, actions);
        rolesList.append(row);
      }

      card.append(rolesList);
      root.append(card);
    }
  }

  window.addEventListener('valemind:workspace-updated', (event) => {
    const detail = (event as CustomEvent<ValeMindProject[]>).detail;
    if (Array.isArray(detail) && detail.length) {
      workspaceProjects = detail;
      renderTeams();
    }
  });

  return { panel, open() { status.textContent = ''; renderTeams(); panel.showModal(); } };
}
