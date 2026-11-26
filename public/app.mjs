import {
  steps, providers, budgetSpent, grossUsage, cacheRate, training, moves, trainingResult
} from './game.mjs';
import { agentState, buildFixedTeam, mountOffice, officeActivities, officeActivity, roles } from './office.mjs';
import { createDispatch, displayMissionState } from './dispatch.mjs';
import { createActivity } from './activity.mjs';
import { createTasks } from './tasks.mjs';

const $ = selector => document.querySelector(selector);
const format = new Intl.NumberFormat('pt-BR');
const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const labels = { codex: 'Codex · Sol', antigravity: 'Gemini · Carbon', local: 'Terminal local' };
const parts = [['input', 'Entrada sem cache'], ['cache', 'Cache lido'], ['output', 'Saída']];
const stateKey = 'valemind-office:1';
const views = ['base', 'projetos', 'acervo', 'missoes', 'tarefas', 'central', 'treino'];

const demoAgents = [
  { id: 'demo-plan', role: 'planning', roleHint: 'manager', label: 'Orquestrando escopo', provider: 'antigravity', state: 'idle' },
  { id: 'demo-dev', role: 'development', roleHint: 'executor', intern: true, label: 'Implementando prévia responsiva', provider: 'codex', state: 'working', worktree: 'Real Mercado' }
];

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const count = number => format.format(number ?? 0);
const short = number => compact.format(number ?? 0);
const leaf = filePath => filePath?.split(/[\\/]/).filter(Boolean).at(-1);
const sessionLabel = value => {
  const id = String(value).split(':').at(-1);
  return id.length > 15 ? id.slice(0, 8) + '…' + id.slice(-4) : id;
};
const usageLabel = metrics => metrics?.events ? count(budgetSpent(metrics)) : '—';

function loadState() {
  try {
    const old = JSON.parse(localStorage.getItem(stateKey) || localStorage.getItem('turno-zero:1'));
    if (old && typeof old === 'object') {
      return {
        mission: old.mission ?? null,
        history: Array.isArray(old.history) ? old.history : [],
        choices: Array.isArray(old.choices) ? old.choices : [],
        staff: old.staff && typeof old.staff === 'object' ? old.staff : {},
        theme: old.theme === 'dark' ? 'dark' : 'light'
      };
    }
  } catch { /* default state */ }
  return { mission: null, history: [], choices: [], staff: {}, theme: 'light' };
}

let game = loadState();
let snapshot = null;
let fetchError = '';
let requestId = 0;
let noticeTimer;
let selectedAgent = 'staff:manager';
let team = [];

// Projects & Vault UI filter states
let projectSearch = '';
let draggedProject = null;
const projectMoves = new Set();
let editingProject = null;
let projectEditorTrigger;
let vaultFilter = 'design_marketing';
let vaultProjectFilter = '';
let activeModalDoc = null;
let activeModalTab = 'preview';
let previewViewport = 'desktop';

function applyTheme(theme) {
  game.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = game.theme;
  const label = $('#theme-toggle-label');
  if (label) label.textContent = game.theme === 'dark' ? '☀️ Modo Claro' : '🌙 Modo Escuro';
}
applyTheme(game.theme);

const office = mountOffice({ canvas: $('#office-art'), onSelect: selectAgent });
const activity = createActivity({
  escape, openDoc: openDocModal,
  async reply({ missionId, questionId }, answer) {
    const response = await fetch('/api/missions/' + encodeURIComponent(missionId) + '/answer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionId, answer }), signal: AbortSignal.timeout(25_000)
    });
    if (!response.ok) throw new Error((await response.json()).message);
    await dispatch.refresh();
  }
});
const dispatch = createDispatch({
  game,
  escape,
  labels,
  budgetPanel,
  budgetSpent,
  save,
  renderOffice: renderBase,
  getPlanners: () => snapshot?.planners ?? [],
  getProjects: () => snapshot?.projects ?? [],
  onOpenDoc: openDocModal,
  onActivity: activity.update
});
const tasks = createTasks({
  escape, announce: notice,
  onImport(task) {
    const brief = [
      'Tarefa do ValeMind OS: ' + task.title,
      task.projectName && 'Projeto no ValeMind OS: ' + task.projectName,
      task.dueDate && 'Prazo: ' + task.dueDate.slice(0, 10),
      task.description,
      'Origem: ' + task.url
    ].filter(Boolean).join('\n');
    dispatch.prefillForProject('', brief, true);
    notice('Tarefa copiada para o briefing. Confira o texto antes de despachar.');
  }
});

function save() {
  try {
    localStorage.setItem(stateKey, JSON.stringify(game));
  } catch {
    notice('Armazenamento local bloqueado neste navegador.');
  }
}

function notice(message) {
  activity.note(message);
  $('#notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('#notice').textContent = ''; }, 4200);
}

function renderMarkdownHtml(md = '') {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inList = false;
  let inCode = false;

  const inlineFmt = str => escape(str)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[(https?:\/\/[^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  for (const rawLine of lines) {
    if (rawLine.trim().startsWith('```')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(inCode ? '</code></pre>' : '<pre class="doc-code"><code>');
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(escape(rawLine));
      continue;
    }
    const line = rawLine.trim();
    if (!line) {
      if (inList) { out.push('</ul>'); inList = false; }
      continue;
    }
    if (line.startsWith('# ')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h1>${inlineFmt(line.slice(2))}</h1>`);
    } else if (line.startsWith('## ')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h2>${inlineFmt(line.slice(3))}</h2>`);
    } else if (line.startsWith('### ')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h3>${inlineFmt(line.slice(4))}</h3>`);
    } else if (line.startsWith('> ')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<blockquote>${inlineFmt(line.slice(2))}</blockquote>`);
    } else if (/^([-*]|\d+\.)\s+/.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inlineFmt(line.replace(/^([-*]|\d+\.)\s+/, ''))}</li>`);
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<p>${inlineFmt(line)}</p>`);
    }
  }
  if (inList) out.push('</ul>');
  if (inCode) out.push('</code></pre>');
  return out.join('\n');
}

function renderConnections() {
  if (!snapshot) return;
  $('#connections').innerHTML =
    `<span class="conn-chip"><i class="dot ${snapshot.orca.online ? 'on' : ''}"></i>Orca ${snapshot.orca.online ? 'ativo' : 'offline'}</span>`;

  const planners = snapshot.planners ?? [];
  const pill = $('#header-quota-pill');
  if (!pill) return;
  if (!planners.length) {
    pill.innerHTML = snapshot.demo ? 'Modo Simulação' : 'Orquestradores prontos';
    return;
  }
  pill.innerHTML = planners.map(p => {
    const ok = p.available !== false;
    const detail = p.fiveHour && p.weekly
      ? `5h ${p.fiveHour.remaining}% · Sem ${p.weekly.remaining}%`
      : (ok ? 'Ativo' : 'Sem saldo');
    return `<span class="orch-mini ${ok ? 'ok' : 'off'}"><b>${escape(p.label)}</b> ${escape(detail)}</span>`;
  }).join('');
}

async function refresh() {
  const id = ++requestId;
  const query = new URLSearchParams({ days: $('#period').value });
  const buttons = document.querySelectorAll('[data-refresh]');
  buttons.forEach(button => { button.disabled = true; button.textContent = 'Atualizando…'; });
  try {
    const response = await fetch('/api/state?' + query, { signal: AbortSignal.timeout(25_000) });
    if (!response.ok) throw new Error('local');
    const next = await response.json();
    if (id !== requestId) return null;
    snapshot = next;
    fetchError = '';
    return next;
  } catch {
    if (id === requestId) fetchError = 'Falha na leitura local. Verifique se o executável ValeMind está aberto.';
    return null;
  } finally {
    if (id === requestId) {
      buttons.forEach(button => { button.disabled = false; button.textContent = 'Atualizar'; });
      renderConnections();
      dispatch.render();
      renderBase();
      renderProjects();
      renderVault();
      renderCentral();
    }
  }
}

function renderBase() {
  const workspaces = snapshot?.workspaces ?? [];
  const activeOps = dispatch.operations().filter(m => m.active && !m.demo);
  const assignments = activeOps.flatMap(mission => {
    const manager = mission.question && mission.jobs.findLast(job => job.role === 'planning');
    return mission.jobs
      .filter(job => !job.superseded && !job.discarded)
      .map(job => ({ ...job, needsAnswer: job === manager }));
  });

  const pathKey = value => value?.replaceAll('\\', '/').toLowerCase();
  const attached = new Set();

  const liveOrcaAgents = workspaces.flatMap(worktree => worktree.agents
    .filter(agent => ['working', 'waiting', 'needs-you'].includes(agent.state) || agent.interrupted)
    .map(agent => {
      const job = assignments.find(item => item.session === agent.id ||
        (item.path && pathKey(item.path) === pathKey(worktree.path) && item.provider === agent.provider));
      if (job) attached.add(job.id);
      return {
        ...agent,
        id: String(agent.id),
        role: job?.role,
        intern: job ? Boolean(job.intern) : true,
        discarded: Boolean(job?.discarded),
        worktree: worktree.name,
        path: worktree.path,
        branch: worktree.branch,
        roleHint: job?.office,
        state: job?.needsAnswer ? 'needs-you' : agent.state
      };
    }));

  const pendingMissionJobs = assignments
    .filter(job => !attached.has(job.id) && (job.needsAnswer || !['done', 'blocked', 'failed', 'canceled'].includes(job.status)))
    .map(job => ({
      id: job.id,
      role: job.role,
      intern: Boolean(job.intern),
      label: job.name,
      state: job.needsAnswer ? 'needs-you' : job.status,
      roleHint: job.office,
      provider: job.provider,
      model: job.model,
      worktree: 'Demanda em andamento'
    }));

  const signals = snapshot?.demo ? demoAgents : [...liveOrcaAgents, ...pendingMissionJobs];
  team = buildFixedTeam(signals, game.staff);
  if (!team.some(agent => agent.id === selectedAgent)) selectedAgent = team[0]?.id ?? null;
  office.render(team, selectedAgent);
  renderOfficeActivity();
  renderRoster();
  if (!$('#office-profile').contains(document.activeElement)) renderAgentProfile();
}

function personState(agent) {
  const activity = officeActivity(agent);
  if (activity === 'queued') return displayMissionState(agent.state);
  return agentState(agent);
}

function renderOfficeActivity() {
  const counts = Object.fromEntries(Object.keys(officeActivities).map(key => [key, 0]));
  for (const agent of team) {
    const activity = officeActivity(agent);
    if (activity) counts[activity]++;
  }
  $('#office-activity').innerHTML = Object.entries(officeActivities).map(([key, { label }]) =>
    `<li class="activity-${key}"><strong>${counts[key]}</strong> ${label}</li>`).join('');
  const agent = team.find(item => item.id === selectedAgent);
  const status = $('#office-interaction');
  const text = agent ? `${agent.name} (${agent.fixed ? 'Equipe Fixa' : 'Estagiário Temporário'}) · ${personState(agent)}` : '';
  if (status.textContent !== text) status.textContent = text;
}

function rosterClass(agent) {
  const activity = officeActivity(agent);
  const visualRole = agent.intern ? (agent.departmentRole || 'intern') : agent.role;
  return 'agent-row role-' + visualRole + (activity ? ' activity-' + activity : '') + (agent.id === selectedAgent ? ' active' : '');
}

function renderRoster() {
  const list = $('#office-agent-list');
  const fixedList = team.filter(a => a.fixed);
  const internList = team.filter(a => a.intern);
  $('#office-count').textContent = internList.length
    ? `5 efetivos fixos · ${internList.length} ${internList.length === 1 ? 'estagiário em atuação' : 'estagiários em atuação'}`
    : '5 efetivos fixos permanentes · Bancada de estágio livre';

  const renderGroup = items => `<div class="agent-roster">${items.map(agent =>
    `<button type="button" class="${rosterClass(agent)}" aria-pressed="${agent.id === selectedAgent}" data-agent="${escape(agent.id)}">
      <i class="agent-icon" aria-hidden="true"></i>
      <span>
        <strong>${escape(agent.name)}</strong>
        <small>${escape(personState(agent))}</small>
      </span>
    </button>`).join('')}</div>`;

  list.innerHTML = `
    <div class="roster-block">
      <p class="roster-heading">Equipe Fixa ValeMind</p>
      ${renderGroup(fixedList)}
    </div>
    ${internList.length ? `<div class="roster-block intern-block">
      <p class="roster-heading">Ilha de Estagiários Temporários</p>
      ${renderGroup(internList)}
    </div>` : ''}`;
}

function selectAgent(id) {
  const agent = team.find(item => item.id === id);
  if (!agent) return;
  selectedAgent = id;
  renderOfficeActivity();
  office.render(team, selectedAgent);
  renderRoster();
  renderAgentProfile();
}

function vaultForRole(roleKey) {
  if (roleKey === 'marketing') return 'design_marketing';
  if (roleKey === 'legal') return 'legal_contracts';
  return 'tech_docs';
}

function renderAgentProfile() {
  const profile = $('#office-profile');
  const agent = team.find(item => item.id === selectedAgent);
  profile.hidden = !agent;
  if (!agent) return;
  const customName = game.staff?.[agent.id]?.name ?? '';
  const targetVault = vaultForRole(agent.departmentRole || agent.role);
  const vaultButtonLabel = targetVault === 'design_marketing'
    ? 'Abrir Prévias de Design & Marketing'
    : targetVault === 'legal_contracts'
      ? 'Abrir Contratos & Jurídico'
      : 'Abrir Documentação Técnica';

  profile.innerHTML = `
    <header class="panel-header compact-head">
      <div>
        <h2 class="wrap">${escape(agent.name)}</h2>
        <p class="small muted">${escape(agent.department || roles[agent.role]?.name || '')} · ${escape(personState(agent))}</p>
      </div>
      <span class="pill ${agent.fixed ? 'good' : ''}">${agent.fixed ? 'Fixo' : 'Estagiário'}</span>
    </header>
    <p class="small muted wrap">${escape(agent.worktree)}${agent.branch ? ' · ' + escape(agent.branch) : ''}</p>
    ${agent.intern
      ? `<p class="small muted agent-context">Agente temporário convocado para a demanda atual. Ao concluir, será dispensado salvando toda a documentação no acervo.</p>`
      : `<form class="form agent-form" id="agent-profile-form">
          <label>Nome personalizado na cadeira fixa
            <input name="name" maxlength="45" value="${escape(customName)}" placeholder="${escape(roles[agent.role]?.name || agent.name)}">
          </label>
          <div class="actions">
            <button type="submit" class="button">Salvar nome</button>
            <button type="button" class="button quiet" data-goto-vault="${escape(targetVault)}">${vaultButtonLabel}</button>
          </div>
        </form>`}`;
}

/* ==========================================================================
   PROJETOS: PORTFÓLIO ATIVO & LABORATÓRIO
   ========================================================================== */

function renderProjectEditor() {
  const wrap = $('#project-editor-wrap');
  if (!editingProject) {
    wrap.hidden = true;
    wrap.innerHTML = '';
    return;
  }
  wrap.hidden = false;
  const p = editingProject;
  wrap.innerHTML = `<section class="panel project-editor-panel">
    <header class="panel-header compact-head">
      <div>
        <p class="eyebrow">${p.id ? 'Editar Projeto' : 'Cadastrar Projeto'}</p>
        <h2>${p.id ? escape(p.name) : 'Novo projeto na ValeMind'}</h2>
      </div>
      <button type="button" class="button quiet" id="cancel-project-edit">Fechar</button>
    </header>
    <form class="form" id="project-form" method="post">
      <input type="hidden" name="id" value="${escape(p.id || '')}">
      <div class="fields">
        <label>Nome do Projeto
          <input name="name" required maxlength="90" value="${escape(p.name || '')}" placeholder="Ex.: Portal Cliente X">
        </label>
        <label>Classificação na ValeMind
          <select name="category">
            <option value="active"${p.category === 'active' ? ' selected' : ''}>Em andamento</option>
            <option value="lab"${p.category !== 'active' ? ' selected' : ''}>Laboratório</option>
          </select>
        </label>
      </div>
      <label>Resumo e objetivo de negócio
        <textarea name="summary" rows="2" maxlength="500" placeholder="Qual desafio este projeto resolve na ValeMind?">${escape(p.summary || '')}</textarea>
      </label>
      <div class="fields">
        <label>Caminho local do repositório (opcional)
          <input name="repoPath" maxlength="500" value="${escape(p.repoPath || '')}" placeholder="Caminho absoluto da pasta">
        </label>
        <label>URL externa / Site / Instagram (opcional)
          <input name="externalUrl" type="url" maxlength="500" value="${escape(p.externalUrl || '')}" placeholder="https://...">
        </label>
      </div>
      <label>Tecnologias / Tags (separadas por vírgula)
        <input name="tags" maxlength="200" value="${escape((p.tags || []).join(', '))}" placeholder="Next.js, Prisma, WhatsApp API">
      </label>
      <div class="actions">
        <button type="submit" class="button primary">Salvar Projeto</button>
        ${p.id ? `<button type="button" class="button quiet error" data-delete-project="${escape(p.id)}">Remover</button>` : ''}
      </div>
    </form>
  </section>`;
}

function renderProjectCard(project) {
  const isAct = project.category === 'active';
  const externalUrl = /^https?:\/\//i.test(project.externalUrl || '') ? project.externalUrl : '';
  return `<article class="panel project-card ${isAct ? 'cat-active' : 'cat-lab'}" data-project-card="${escape(project.id)}" draggable="true">
    <div class="project-card-top">
      <button type="button" class="button quiet btn-sm" data-edit-project="${escape(project.id)}">Editar</button>
      <div class="project-counters">
        ${project.designCount ? `<span class="small muted" title="Prévias de Design e Marketing">🎨 ${project.designCount}</span>` : ''}
        ${project.legalCount ? `<span class="small muted" title="Contratos e Jurídico">⚖️ ${project.legalCount}</span>` : ''}
        <span class="small muted" title="Total de documentos no acervo">📄 ${project.docCount || 0} docs</span>
      </div>
    </div>
    <h3>${escape(project.name)}</h3>
    <p class="muted project-desc">${escape(project.summary || 'Sem descrição cadastrada.')}</p>
    ${project.tags?.length ? `<div class="tag-row">${project.tags.map(t => `<span class="tag">${escape(t)}</span>`).join('')}</div>` : ''}
    ${project.repoPath ? `<p class="small muted wrap repo-path">📁 ${escape(project.repoPath)}</p>` : ''}
    ${externalUrl ? `<p class="small wrap"><a class="text-link-inline" href="${escape(externalUrl)}" target="_blank" rel="noopener">Abrir site do projeto</a></p>` : ''}
    <div class="actions project-actions">
      <button type="button" class="button primary btn-sm" data-dispatch-project="${escape(project.id)}">Nova Demanda</button>
      <button type="button" class="button quiet btn-sm" data-project-docs="${escape(project.id)}">Prévias &amp; Docs (${project.docCount || 0})</button>
      <button type="button" class="button quiet btn-sm" data-toggle-category="${escape(project.id)}" data-next-cat="${isAct ? 'lab' : 'active'}">
        ${isAct ? 'Mover para Laboratório' : 'Mover para Em andamento'}
      </button>
    </div>
  </article>`;
}

function renderProjects() {
  const container = $('#projects-content');
  if (draggedProject) return;
  const projects = snapshot?.projects ?? [];
  const needle = projectSearch.trim().toLocaleLowerCase('pt-BR');
  const matching = projects.filter(project =>
    [project.name, project.summary, ...(project.tags ?? [])].join(' ').toLocaleLowerCase('pt-BR').includes(needle));

  const column = (category, title, empty) => {
    const all = projects.filter(project => project.category === category);
    const cards = matching.filter(project => project.category === category);
    return `<section class="project-lane" data-project-lane="${category}">
      <header><h2>${title}</h2><span class="pill" aria-label="${all.length} projetos">${all.length}</span>
        <button type="button" class="button quiet btn-sm" data-new-category="${category}">Novo projeto</button></header>
      <div class="project-lane-cards">${cards.length ? cards.map(renderProjectCard).join('') :
      `<p class="empty">${needle ? 'Nenhum resultado nesta coluna.' : empty}</p>`}</div>
    </section>`;
  };

  const columns = column('active', 'Em andamento', 'Nenhum projeto em andamento.') +
    column('lab', 'Laboratório', 'Nenhum projeto no Laboratório.');
  if (container.contains(document.activeElement) && document.activeElement.name === 'projectSearch') {
    container.querySelector('.portfolio-board').innerHTML = columns;
    return;
  }
  container.innerHTML = `<div class="portfolio-toolbar"><label>Buscar projetos
    <input type="search" name="projectSearch" value="${escape(projectSearch)}" placeholder="Nome, descrição ou tag"></label>
    <p class="small muted">Arraste um projeto ou use o botão do cartão para mudar de coluna.</p></div>
    <div class="portfolio-board">${columns}</div>`;
}

function showProjectEditor(project, trigger) {
  editingProject = project;
  projectEditorTrigger = trigger;
  renderProjectEditor();
  $('#project-editor-wrap').scrollIntoView({ block: 'nearest' });
  $('#project-form input[name="name"]')?.focus({ preventScroll: true });
}

function closeProjectEditor() {
  editingProject = null;
  renderProjectEditor();
  if (projectEditorTrigger?.isConnected) projectEditorTrigger.focus();
  else $('#btn-new-project').focus();
}

async function moveProject(id, category) {
  const project = snapshot?.projects.find(item => item.id === id);
  if (!project || project.category === category || projectMoves.has(id)) return;
  projectMoves.add(id);
  try {
    const res = await fetch('/api/projects/' + encodeURIComponent(id) + '/category', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category })
    });
    const updated = await res.json();
    if (!res.ok) throw new Error(updated.message);
    Object.assign(project, updated);
    if (editingProject?.id === id) {
      editingProject.category = category;
      const select = $('#project-form select[name="category"]');
      if (select) select.value = category;
    }
    renderProjects();
    notice(project.name + ' movido para ' + (category === 'active' ? 'Em andamento' : 'Laboratório') + '.');
    void refresh();
  } catch (error) {
    notice(error.message || 'Não foi possível mover o projeto.');
  } finally {
    projectMoves.delete(id);
  }
}

/* ==========================================================================
   ACERVO: PRÉVIAS DE DESIGN (MARKETING) & CONTRATOS (JURÍDICO)
   ========================================================================== */

function renderVault() {
  const container = $('#vault-content');
  if (!container) return;
  const allDocs = snapshot?.recentDocs ?? [];
  const projects = snapshot?.projects ?? [];

  const counts = {
    all: allDocs.length,
    design_marketing: allDocs.filter(d => d.vault === 'design_marketing').length,
    legal_contracts: allDocs.filter(d => d.vault === 'legal_contracts').length,
    tech_docs: allDocs.filter(d => d.vault === 'tech_docs').length
  };

  const filtered = allDocs.filter(doc =>
    (vaultFilter === 'all' || doc.vault === vaultFilter) &&
    (!vaultProjectFilter || doc.projectId === vaultProjectFilter)
  );

  container.innerHTML = `
    <div class="vault-toolbar">
      <div class="filter-bar">
        <button type="button" class="filter-pill ${vaultFilter === 'design_marketing' ? 'active' : ''}" data-vault-filter="design_marketing">
          🎨 Prévias de Design &amp; Marketing (${counts.design_marketing})
        </button>
        <button type="button" class="filter-pill ${vaultFilter === 'legal_contracts' ? 'active' : ''}" data-vault-filter="legal_contracts">
          ⚖️ Contratos &amp; Jurídico (${counts.legal_contracts})
        </button>
        <button type="button" class="filter-pill ${vaultFilter === 'tech_docs' ? 'active' : ''}" data-vault-filter="tech_docs">
          🛠️ Engenharia &amp; Contábil (${counts.tech_docs})
        </button>
        <button type="button" class="filter-pill ${vaultFilter === 'all' ? 'active' : ''}" data-vault-filter="all">
          Todos (${counts.all})
        </button>
      </div>

      <select id="vault-project-select" aria-label="Filtrar acervo por projeto">
        <option value="">Todos os projetos ValeMind</option>
        ${projects.map(p => `<option value="${escape(p.id)}"${p.id === vaultProjectFilter ? ' selected' : ''}>${escape(p.name)}</option>`).join('')}
      </select>
    </div>

    ${filtered.length ? `<div class="vault-grid">${filtered.map(doc => {
      const badgeLabel = doc.hasHtmlPreview
        ? 'Prévia HTML Interativa'
        : doc.vault === 'legal_contracts'
          ? 'Contrato / Jurídico'
          : doc.vault === 'design_marketing'
            ? 'Design & Marketing'
            : 'Relatório Técnico';
      const badgeTone = doc.vault === 'legal_contracts' ? 'warn' : 'good';
      return `<article class="panel vault-card">
        <div class="project-card-top">
          <span class="pill ${badgeTone}">${escape(badgeLabel)}</span>
          <span class="small muted">${dateTime.format(doc.createdAt)}</span>
        </div>
        <h3>${escape(doc.roleName)} · ${escape(doc.projectName)}</h3>
        <p class="muted vault-summary">${escape(doc.summary)}</p>
        ${doc.files?.length ? `<div class="tag-row">${doc.files.slice(0, 4).map(f => `<span class="tag">${escape(f.name)}</span>`).join('')}</div>` : ''}
        <div class="actions project-actions">
          <button type="button" class="button primary btn-sm" data-open-doc="${escape(doc.id)}">
            ${doc.hasHtmlPreview ? 'Abrir Prévia Interativa' : doc.vault === 'legal_contracts' ? 'Abrir Contrato' : 'Ler Documentação'}
          </button>
          ${doc.previewUrl && doc.hasHtmlPreview ? `<a class="button quiet btn-sm" href="${escape(doc.previewUrl)}" target="_blank" rel="noopener">Tela cheia ↗</a>` : ''}
        </div>
      </article>`;
    }).join('')}</div>` : `<div class="empty">
      <p>Nenhum item encontrado neste filtro ainda.</p>
      <div class="actions" style="margin-top:10px">
        <button type="button" class="button primary btn-sm" data-quick-brief="${vaultFilter === 'legal_contracts' ? 'legal' : 'marketing'}">
          ${vaultFilter === 'legal_contracts' ? 'Gerar novo contrato com o Jurídico' : 'Solicitar nova prévia ao Marketing & Engenharia'}
        </button>
      </div>
    </div>`}`;
}

/* ==========================================================================
   MODAL INTERATIVO: PRÉVIAS HTML/DESIGN + LEITOR DE CONTRATOS E DOCS
   ========================================================================== */

async function openDocModal(docId) {
  if (!docId) return;
  const modal = $('#doc-modal');
  const title = $('#doc-modal-title');
  const eyebrow = $('#doc-modal-eyebrow');
  const body = $('#doc-modal-body');
  const tabs = $('#doc-modal-tabs');
  const actions = $('#doc-modal-actions');

  modal.hidden = false;
  title.textContent = 'Carregando entrega…';
  tabs.innerHTML = '';
  actions.innerHTML = `<button type="button" class="button quiet btn-sm" id="close-doc-modal">Fechar</button>`;
  body.innerHTML = `<p class="empty">Abrindo arquivo do acervo ValeMind…</p>`;

  try {
    const res = await fetch('/api/docs/' + encodeURIComponent(docId), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error('Não foi possível abrir o documento.');
    activeModalDoc = await res.json();
    const htmlFile = activeModalDoc.files?.find(f => f.isHtml);
    const imgFiles = activeModalDoc.files?.filter(f => f.isImage) ?? [];
    activeModalTab = htmlFile ? 'html' : imgFiles.length ? 'images' : 'markdown';
    previewViewport = 'desktop';
    renderModalContents();
  } catch (error) {
    body.innerHTML = `<p class="empty error">${escape(error.message)}</p>`;
  }
}

function renderModalContents() {
  if (!activeModalDoc) return;
  const doc = activeModalDoc;
  const htmlFile = doc.files?.find(f => f.isHtml);
  const imgFiles = doc.files?.filter(f => f.isImage) ?? [];

  $('#doc-modal-eyebrow').textContent = `${doc.vaultName} · ${doc.projectName}`;
  $('#doc-modal-title').textContent = `${doc.roleName} (${doc.missionTitle})`;

  $('#doc-modal-actions').innerHTML = `
    ${htmlFile ? `<a class="button quiet btn-sm" href="${escape(htmlFile.url)}" target="_blank" rel="noopener">Abrir prévia em nova aba ↗</a>` : ''}
    <button type="button" class="button quiet btn-sm" id="print-doc-btn">Imprimir / PDF</button>
    <button type="button" class="button quiet btn-sm" id="revise-doc-btn">Pedir ajustes</button>
    <button type="button" class="button primary btn-sm" id="close-doc-modal">Fechar</button>
  `;

  const tabButtons = [];
  if (htmlFile) {
    tabButtons.push(`<button type="button" class="filter-pill ${activeModalTab === 'html' ? 'active' : ''}" data-modal-tab="html">🖥️ Prévia Visual Navegável (${escape(htmlFile.name)})</button>`);
  }
  if (imgFiles.length) {
    tabButtons.push(`<button type="button" class="filter-pill ${activeModalTab === 'images' ? 'active' : ''}" data-modal-tab="images">🖼️ Artes &amp; Imagens (${imgFiles.length})</button>`);
  }
  tabButtons.push(`<button type="button" class="filter-pill ${activeModalTab === 'markdown' ? 'active' : ''}" data-modal-tab="markdown">📄 ${doc.vault === 'legal_contracts' ? 'Texto do Contrato / Parecer' : 'Documentação Completa'}</button>`);

  $('#doc-modal-tabs').innerHTML = tabButtons.length > 1 ? tabButtons.join('') : '';

  const body = $('#doc-modal-body');
  if (activeModalTab === 'html' && htmlFile) {
    body.innerHTML = `
      <div class="preview-stage">
        <div class="viewport-bar">
          <span class="small muted">Simular tela:</span>
          <button type="button" class="filter-pill ${previewViewport === 'desktop' ? 'active' : ''}" data-viewport="desktop">Desktop (100%)</button>
          <button type="button" class="filter-pill ${previewViewport === 'tablet' ? 'active' : ''}" data-viewport="tablet">Tablet (768px)</button>
          <button type="button" class="filter-pill ${previewViewport === 'mobile' ? 'active' : ''}" data-viewport="mobile">Mobile (375px)</button>
        </div>
        <div class="iframe-shell vp-${previewViewport}">
          <iframe src="${escape(htmlFile.url)}" title="Prévia visual de design" sandbox="allow-scripts"></iframe>
        </div>
      </div>`;
  } else if (activeModalTab === 'images' && imgFiles.length) {
    body.innerHTML = `<div class="modal-gallery">${imgFiles.map(img => `
      <figure class="gallery-item">
        <img src="${escape(img.url)}" alt="${escape(img.name)}">
        <figcaption class="small muted">${escape(img.name)} · <a href="${escape(img.url)}" target="_blank" rel="noopener">Abrir original ↗</a></figcaption>
      </figure>`).join('')}</div>`;
  } else {
    body.innerHTML = `<article class="doc-sheet" id="printable-doc">${renderMarkdownHtml(doc.markdown)}</article>`;
  }
}

/* ==========================================================================
   TELEMETRIA & QUOTAS (5H E SEMANAL + TOKENS)
   ========================================================================== */

function renderQuotaCards() {
  const planners = snapshot?.planners ?? [];
  if (!planners.length) return '';
  return `<section class="panel">
    <header class="panel-header compact-head">
      <div>
        <h2>Saldo Restante dos Orquestradores (5h &amp; Semanal)</h2>
        <p class="small muted">Apenas modelos com saldo simultâneo nas janelas de 5 horas e semanal ficam elegíveis para comandar operações.</p>
      </div>
    </header>
    <div class="quota-grid">
      ${planners.map(p => {
        const ok = p.available !== false;
        const fh = p.fiveHour;
        const wk = p.weekly;
        return `<article class="quota-card ${ok ? 'ok' : 'exhausted'}">
          <div class="project-card-top">
            <div>
              <h3>${escape(p.label)}</h3>
              <p class="small muted">${escape(p.model)}</p>
            </div>
            <span class="pill ${ok ? 'good' : 'warn'}">${ok ? 'Elegível' : 'Bloqueado p/ escolha'}</span>
          </div>
          <div class="quota-bars">
            <div class="quota-row">
              <div class="quota-row-head">
                <span>Janela de 5 horas</span>
                <strong>${fh ? fh.remaining + '% restante' : '—'}</strong>
              </div>
              <meter min="0" max="100" value="${fh ? fh.remaining : 0}"></meter>
              ${fh?.resetLabel ? `<small class="muted">Renova: ${escape(fh.resetLabel)}</small>` : ''}
            </div>
            <div class="quota-row">
              <div class="quota-row-head">
                <span>Janela Semanal</span>
                <strong>${wk ? wk.remaining + '% restante' : '—'}</strong>
              </div>
              <meter min="0" max="100" value="${wk ? wk.remaining : 0}"></meter>
              ${wk?.resetLabel ? `<small class="muted">Renova: ${escape(wk.resetLabel)}</small>` : ''}
            </div>
          </div>
        </article>`;
      }).join('')}
    </div>
  </section>`;
}

function providerBreakdown(values) {
  return `<div class="providers">${Object.entries(providers).map(([key, name]) => {
    const usage = values?.[key];
    return `<div class="provider"><span>${name}</span><strong>${usageLabel(usage)}</strong>
      <span class="muted small">${usage?.events ? 'Cache ' + (cacheRate(usage) ?? 0) + '% do contexto · ' + count(usage.events) + ' chamadas' : 'Sem chamadas registradas no recorte'}</span></div>`;
  }).join('')}</div>`;
}

function chart(overview) {
  const max = Math.max(1, ...Object.values(overview.days).map(grossUsage));
  const series = overview.dates.map((date, index) => {
    const data = overview.days[date] ?? {};
    const [, month, day] = date.split('-');
    const label = day + '/' + month;
    const description = label + ' · ' + parts.map(([key, name]) => name + ' ' + count(data[key])).join(' · ');
    return `<div class="bar-slot" role="img" aria-label="${description}" title="${description}">
      <div class="bar-track" aria-hidden="true">${parts.map(([key]) =>
        `<i class="bar ${key}" data-height="${((data[key] ?? 0) / max) * 100}"></i>`).join('')}</div>
      <span class="bar-label" aria-hidden="true">${overview.dates.length <= 7 || index % 5 === 0 || index === overview.dates.length - 1 ? label : ''}</span></div>`;
  }).join('');
  return `<div class="chart" aria-label="Contagem diária de tokens">${series}</div>
    <ul class="legend">${parts.map(([key, label]) => `<li><i class="swatch ${key}" aria-hidden="true"></i>${label}</li>`).join('')}</ul>`;
}

function renderCentral() {
  const container = $('#central-data');
  if (!snapshot) {
    if (fetchError) container.innerHTML = `<p class="empty error">${fetchError}</p>`;
    return;
  }
  const { overview } = snapshot;
  const usage = overview.totals;
  const metrics = [
    ['Tokens no orçamento', budgetSpent(usage), 'Entrada sem cache + saída'],
    ['Entrada sem cache', usage.input, 'Contexto processado sem cache'],
    ['Cache lido', usage.cache, 'Reuso de contexto'],
    ['Saída', usage.output, 'Tokens gerados']
  ];
  const rows = overview.sessions.map(session => `<tr>
    <td title="${escape(session.path)}">${escape(leaf(session.path) ?? 'Sem worktree')} · <span class="muted small">${escape(sessionLabel(session.id))}</span></td>
    <td>${labels[session.provider] ?? session.provider}${session.source ? ' · ' + session.source.toUpperCase() : ''}</td>
    <td>${dateTime.format(session.lastAt)}</td>
    <td class="num">${count(budgetSpent(session))}</td><td class="num">${count(session.cache)}</td></tr>`).join('');
  container.innerHTML = `
    ${fetchError ? `<p class="empty error">${fetchError} Mostrando a última leitura.</p>` : ''}
    ${renderQuotaCards()}
    <div class="metrics">${metrics.map(([label, value, description], index) => `<article class="panel metric ${index === 0 ? 'highlight' : ''}">
      <span>${label}</span><strong class="value" title="${count(value)}">${usage.events ? short(value) : '—'}</strong><span class="small">${description}</span>
      </article>`).join('')}</div>
    <div class="two-col">
      <section class="panel"><header class="panel-header"><div><h2>Consumo diário</h2>
        <p class="small muted">${usage.events ? count(grossUsage(usage)) + ' tokens processados com cache incluído' : 'Sem uso registrado neste período'}</p></div></header>
        ${chart(overview)}
      </section>
      <section class="panel"><header class="panel-header"><div><h2>Por provedor</h2><p class="small muted">Entrada sem cache + saída</p></div></header>
        ${providerBreakdown(overview.byProvider)}
        <p class="small muted">Leitura local · ${dateTime.format(snapshot.scannedAt)}</p>
      </section>
    </div>
    <section class="panel"><header class="panel-header"><div><h2>Sessões recentes auditadas</h2><p class="small muted">Valores do período selecionado.</p></div></header>
      ${rows ? `<div class="table-wrap"><table><thead><tr><th>Projeto / Pasta</th><th>Provedor</th><th>Última atividade</th><th class="num">No orçamento</th><th class="num">Cache</th></tr></thead><tbody>${rows}</tbody></table></div>` :
      `<p class="empty">${snapshot.demo ? 'Modo simulação sem leitura de logs locais.' : 'Nenhuma sessão contabilizada no período selecionado.'}</p>`}
    </section>`;
  for (const bar of container.querySelectorAll('[data-height]')) {
    bar.style.setProperty('--h', bar.dataset.height + '%');
  }
}

function budgetPanel(limit, used, baseline, data) {
  const remaining = used === null ? null : limit - used;
  const diff = baseline && used !== null ? baseline - used : null;
  const ratio = used === null ? 0 : Math.min(100, used / limit * 100);
  return `<section class="panel budget">
      <header class="panel-header compact-head"><div><h2>Meta de Tokens</h2><p class="small muted">Entrada sem cache + saída</p></div></header>
      <p class="amount ${remaining < 0 ? 'over' : ''}">${remaining === null ? '—' : count(Math.abs(remaining))}</p>
      <p class="small">${remaining === null ? 'Aguardando medição local' : remaining < 0 ? 'tokens acima da meta' : 'tokens disponíveis na meta'}</p>
      <meter min="0" max="100" low="65" high="85" optimum="0" value="${ratio}" aria-label="Porcentagem da meta usada">${Math.round(ratio)}%</meter>
      <p class="small muted">${used === null ? '—' : count(used)} / ${count(limit)} tokens · ${data ? count(data.cache) : '—'} em cache</p>
      ${diff === null ? '' : `<p class="small muted">${count(Math.abs(diff))} tokens ${diff >= 0 ? 'abaixo' : 'acima'} da referência de ${count(baseline)}.</p>`}
    </section>`;
}

function stepLine(stage) {
  return `<ol class="steps" aria-label="Etapas">${steps.map((step, index) =>
    `<li class="${index === stage ? 'current' : index < stage ? 'done' : ''}" ${index === stage ? 'aria-current="step"' : ''}>${step.title}</li>`).join('')}</ol>`;
}

function renderTraining() {
  const result = trainingResult(game.choices);
  const stage = result.selected.length;
  const previous = result.selected.at(-1);
  $('#training-content').innerHTML = `<div class="two-col">
    <section class="panel training-box">
      <header class="panel-header"><div><h2>${training.title}</h2><p class="muted">${training.goal}</p></div></header>
      ${stepLine(stage)}
      ${previous ? `<p class="feedback" role="status">${previous.result}</p>` : ''}
      ${result.done ? `<div class="stack"><div><span class="pill ${result.withinBudget ? 'good' : 'warn'}">${result.withinBudget ? 'Dentro da meta' : 'Acima da meta'}</span>
        <p class="subtitle">Validação concluída em 360 px consumindo ${count(result.spent)} tokens do orçamento.</p></div>
        <button class="button primary" type="button" id="reset-training">Simular novamente</button></div>` :
        `<h3>${steps[stage].detail}</h3><div class="moves">${moves[stage].map((move, index) => `
          <button type="button" class="button move" data-move="${index}">
            <strong>${move.label}</strong>
            <span class="move-meta">${labels[move.provider] ?? move.provider} · ${count(budgetSpent(move))} tokens${move.cache ? ' · ' + count(move.cache) + ' em cache' : ''}</span>
          </button>`).join('')}</div>`}
    </section>
    <div class="stack">${budgetPanel(training.budget, result.spent, training.baseline, result.usage)}
      ${result.selected.length ? `<section class="panel"><header class="panel-header"><h2>Decisões simuladas</h2></header><div class="history">${result.selected.map((move, index) =>
        `<article><span class="small muted">${steps[index].title}</span><h3>${move.label}</h3></article>`).join('')}</div></section>` : ''}
    </div>
  </div>`;
}

function route() {
  const target = location.hash.slice(1);
  const view = views.includes(target) ? target : 'base';
  for (const name of views) {
    document.getElementById(name).hidden = view !== name;
    const nav = $(`a[data-view="${name}"]`);
    if (nav) {
      if (view === name) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    }
  }
  const titles = {
    base: 'Escritório Virtual',
    projetos: 'Projetos e Laboratório',
    acervo: 'Prévias de Design & Contratos',
    missoes: 'Operações',
    tarefas: 'Tarefas da empresa',
    central: 'Telemetria & Quotas',
    treino: 'Simulador'
  };
  document.title = `${titles[view]} · ValeMind.`;
  office.show(view === 'base');
  if (view === 'base') renderBase();
  if (view === 'projetos') renderProjects();
  if (view === 'acervo') renderVault();
  if (view === 'tarefas') void tasks.refresh();
  if (view === 'base' || view === 'missoes') dispatch.render(true);
}

/* ==========================================================================
   EVENT LISTENERS
   ========================================================================== */

const navDrawer = $('#navigation-drawer');
const navToggle = $('#menu-toggle');
navToggle.addEventListener('click', () => {
  navDrawer.showModal();
  navToggle.setAttribute('aria-expanded', 'true');
});
navDrawer.addEventListener('close', () => navToggle.setAttribute('aria-expanded', 'false'));
navDrawer.addEventListener('click', event => {
  if (event.target === navDrawer || event.target.closest('a, #menu-close')) navDrawer.close();
});

$('#theme-toggle').addEventListener('click', () => {
  applyTheme(game.theme === 'dark' ? 'light' : 'dark');
  save();
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id === 'agent-profile-form') {
    event.preventDefault();
    const data = new FormData(form);
    if (!selectedAgent) return;
    game.staff = { ...game.staff, [selectedAgent]: { name: data.get('name').toString().trim() } };
    save();
    renderBase();
    selectAgent(selectedAgent);
    notice('Nome atualizado na cadeira fixa.');
    return;
  }

  if (form.matches('#project-form')) {
    event.preventDefault();
    const fd = new FormData(form);
    const payload = {
      id: fd.get('id').toString() || undefined,
      name: fd.get('name').toString(),
      category: fd.get('category').toString(),
      summary: fd.get('summary').toString(),
      repoPath: fd.get('repoPath').toString(),
      externalUrl: fd.get('externalUrl').toString(),
      tags: fd.get('tags').toString()
    };
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.message);
      closeProjectEditor();
      if (snapshot) {
        const saved = snapshot.projects.find(item => item.id === out.id);
        if (saved) Object.assign(saved, out);
        else snapshot.projects.unshift(out);
        renderProjects();
      }
      notice('Projeto salvo na ValeMind.');
      await refresh();
    } catch (error) {
      notice(error.message || 'Erro ao salvar projeto.');
    }
  }
});

document.addEventListener('change', event => {
  if (event.target.id === 'vault-project-select') {
    vaultProjectFilter = event.target.value;
    renderVault();
  }
});

document.addEventListener('click', async event => {
  if (event.target.id === 'doc-modal' || event.target.id === 'close-doc-modal') {
    $('#doc-modal').hidden = true;
    activeModalDoc = null;
    return;
  }

  if (event.target.id === 'print-doc-btn') {
    window.print();
    return;
  }

  if (event.target.id === 'revise-doc-btn' && activeModalDoc) {
    const doc = activeModalDoc;
    $('#doc-modal').hidden = true;
    const starter = doc.vault === 'legal_contracts'
      ? `Jurídico: revise e adapte a minuta "${doc.roleName}" para o projeto ${doc.projectName}, contemplando: `
      : `Marketing e Engenharia: ajustem a prévia "${doc.roleName}" do projeto ${doc.projectName} com as seguintes melhorias: `;
    dispatch.prefillForProject(doc.projectId || '', starter);
    return;
  }

  const button = event.target.closest('button');
  if (!button) return;

  if (button.hasAttribute('data-refresh')) {
    void refresh();
    void dispatch.refresh();
    return;
  }
  if (button.dataset.agent) {
    selectAgent(button.dataset.agent);
    return;
  }
  if (button.dataset.gotoVault) {
    vaultFilter = button.dataset.gotoVault;
    vaultProjectFilter = '';
    location.hash = 'acervo';
    renderVault();
    return;
  }
  if (button.dataset.vaultFilter) {
    vaultFilter = button.dataset.vaultFilter;
    renderVault();
    return;
  }
  if (button.dataset.modalTab) {
    activeModalTab = button.dataset.modalTab;
    renderModalContents();
    return;
  }
  if (button.dataset.viewport) {
    previewViewport = button.dataset.viewport;
    renderModalContents();
    return;
  }
  if (button.dataset.openDoc) {
    void openDocModal(button.dataset.openDoc);
    return;
  }
  if (button.dataset.quickBrief) {
    const sector = button.dataset.quickBrief;
    const prompt = sector === 'legal'
      ? 'Acione o setor Jurídico para elaborar minuta contratual e checklist LGPD sob medida para o projeto selecionado.'
      : 'Acione Marketing e Engenharia para criar diagnóstico visual, campanha e prévia navegável (index.html) para validação.';
    dispatch.prefillForProject(vaultProjectFilter || '', prompt);
    return;
  }
  if (button.id === 'btn-new-project' || button.dataset.newCategory) {
    showProjectEditor({ category: button.dataset.newCategory || 'lab', tags: [] }, button);
    return;
  }
  if (button.id === 'cancel-project-edit') {
    closeProjectEditor();
    return;
  }
  if (button.dataset.editProject) {
    const found = (snapshot?.projects ?? []).find(p => p.id === button.dataset.editProject);
    if (found) showProjectEditor({ ...found }, button);
    return;
  }
  if (button.dataset.dispatchProject) {
    const found = (snapshot?.projects ?? []).find(p => p.id === button.dataset.dispatchProject);
    dispatch.prefillForProject(found?.id || '', found ? `Atuar no projeto ${found.name}: ` : '');
    return;
  }
  if (button.dataset.projectDocs) {
    vaultProjectFilter = button.dataset.projectDocs;
    vaultFilter = 'all';
    location.hash = 'acervo';
    renderVault();
    return;
  }
  if (button.dataset.toggleCategory) {
    await moveProject(button.dataset.toggleCategory, button.dataset.nextCat);
    return;
  }
  if (button.dataset.deleteProject) {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(button.dataset.deleteProject)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json()).message);
      closeProjectEditor();
      notice('Projeto removido.');
      await refresh();
    } catch (error) {
      notice(error.message || 'Erro ao remover projeto.');
    }
    return;
  }
  if (button.hasAttribute('data-move') && game.choices.length < moves.length) {
    game.choices.push(Number(button.dataset.move));
    save();
    renderTraining();
  }
  if (button.id === 'reset-training') {
    game.choices = [];
    save();
    renderTraining();
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('#doc-modal').hidden) {
    $('#doc-modal').hidden = true;
    activeModalDoc = null;
  }
});

$('#period').addEventListener('change', refresh);
const portfolio = $('#projects-content');
portfolio.addEventListener('input', event => {
  if (event.target.name !== 'projectSearch') return;
  projectSearch = event.target.value;
  renderProjects();
});
portfolio.addEventListener('dragstart', event => {
  const card = event.target.closest('[data-project-card]');
  if (!card || event.target !== card) return;
  draggedProject = card.dataset.projectCard;
  event.dataTransfer.setData('text/plain', draggedProject);
  event.dataTransfer.effectAllowed = 'move';
  card.classList.add('dragging');
});
function clearDrag() {
  draggedProject = null;
  for (const node of portfolio.querySelectorAll('.drop-ready, .dragging')) node.classList.remove('drop-ready', 'dragging');
}
portfolio.addEventListener('dragend', clearDrag);
portfolio.addEventListener('dragover', event => {
  const lane = event.target.closest('[data-project-lane]');
  if (!draggedProject || !lane) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  for (const column of portfolio.querySelectorAll('[data-project-lane]')) column.classList.toggle('drop-ready', column === lane);
});
portfolio.addEventListener('drop', event => {
  const lane = event.target.closest('[data-project-lane]');
  if (!draggedProject || !lane) return;
  event.preventDefault();
  const projectId = draggedProject;
  clearDrag();
  void moveProject(projectId, lane.dataset.projectLane);
});
window.addEventListener('hashchange', route);
renderTraining();
route();
void refresh();
void dispatch.refresh();
setInterval(() => { if (!document.hidden) void refresh(); }, 15_000);
setInterval(() => { if (!document.hidden) void dispatch.refresh(); }, 3000);
