import { initialProjects } from '../../shared/valemind-projects';
import { openDispatch } from './valemind-dispatch';

const teams = [
  {
    project: 'Vale Mind',
    context: 'Coordenação entre projetos e site institucional estático. Validar alterações no preview e no build antes de publicar.',
    roles: [
      ['Orquestrador geral', 'Recebe demandas, escolhe o projeto e o setor, encaminha decisões pendentes e consolida as entregas.'],
      ['Gerente', 'Define prioridade, critérios de aceite e responsável. Acompanha progresso e pede validação quando necessário.'],
      ['Jurídico', 'Organiza contratos, privacidade e conformidade. Encaminha decisões jurídicas para revisão humana.'],
      ['Marketing', 'Cuida de posicionamento, conteúdo, identidade e campanhas.'],
      ['Desenvolvimento', 'Implementa e valida o site, integrações e ferramentas internas.'],
      ['Financeiro e operações', 'Acompanha custos, rotinas, documentação e pendências administrativas.'],
    ],
  },
  {
    project: 'Real Mercado',
    context: 'Trabalhar no webapp Next.js, com Supabase e Prisma. Consultar .agents/AGENTS.md e a definição do papel antes de executar. Revisar regressões de catálogo, checkout e dados.',
    roles: [
      ['Orquestração de segurança', 'Prioriza riscos e coordena modelagem de ameaças, segurança web e resposta a incidentes.'],
      ['API e acesso', 'Revisa autenticação, autorização e permissões por função.'],
      ['Checkout e dados', 'Revisa pagamentos, integridade do pedido e proteção de dados.'],
      ['QA de regressão', 'Valida fluxos críticos e registra evidências das verificações.'],
      ['DevSecOps e infraestrutura', 'Cuida de pré-produção, automações do GitHub, verificações e monitoramento.'],
    ],
  },
  {
    project: 'ERP Kellynha',
    context: 'Consultar os READMEs do projeto, do frontend e do backend. Validar os fluxos do ERP com dados de teste.',
    roles: [
      ['Gerente do ERP', 'Organiza as demandas por fluxo e define critérios de aceite.'],
      ['Frontend', 'Cuida da interface e dos fluxos de cadastro e consulta.'],
      ['Backend', 'Cuida das regras de negócio, APIs e persistência.'],
      ['QA', 'Verifica os fluxos de ponta a ponta e documenta regressões.'],
    ],
  },
];

export function createTeamsPanel() {
  const panel = document.createElement('dialog');
  panel.className = 'vm-projects';
  panel.setAttribute('aria-labelledby', 'vm-teams-title');
  panel.innerHTML = '<header><h1 id="vm-teams-title">Equipes</h1><form method="dialog"><button>Fechar</button></form></header><p>Copie o contexto, acrescente a tarefa e envie como primeira mensagem em uma nova sessão do Codex na pasta do projeto. A sessão aparece no mapa com o nome da função.</p><p role="status"></p>';
  const status = panel.querySelector<HTMLElement>('[role=status]')!;
  for (const team of teams) {
    const projectId = initialProjects.find(project => project.name === team.project)!.id;
    const card = document.createElement('section');
    card.className = 'vm-team';
    const title = document.createElement('h2');
    title.textContent = team.project;
    const context = document.createElement('p');
    context.textContent = team.context;
    const roles = document.createElement('ul');
    for (const [name, description] of team.roles) {
      const row = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = name;
      const copy = document.createElement('button');
      copy.textContent = 'Copiar contexto';
      copy.setAttribute('aria-label', 'Copiar contexto de ' + name);
      const brief = `[VM:${projectId}:${name}]\nProjeto: ${team.project}\nPapel: ${name}\n${description}\nContexto: ${team.context}\n\nTarefa: `;
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(brief);
          status.textContent = 'Contexto copiado.';
        } catch {
          status.textContent = 'Não foi possível acessar a área de transferência.';
        }
      };
      const dispatch = document.createElement('button');
      dispatch.textContent = 'Nova tarefa';
      dispatch.setAttribute('aria-label', 'Nova tarefa para ' + name);
      dispatch.onclick = () => {
        panel.close();
        openDispatch(projectId, team.project + ' · ' + name, brief);
      };
      const actions = document.createElement('div');
      actions.className = 'vm-team-actions';
      actions.append(dispatch, copy);
      row.append(label, document.createTextNode(description), actions);
      roles.append(row);
    }
    card.append(title, context, roles);
    panel.append(card);
  }
  return panel;
}
