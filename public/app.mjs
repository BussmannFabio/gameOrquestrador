import {
  steps, providers, budgetSpent, grossUsage, cacheRate, finishMission,
  buildBrief, training, moves, trainingResult
} from './game.mjs';
import { agentState, makeTeam, mountOffice, roles } from './office.mjs';

const $ = (selector) => document.querySelector(selector);
const format = new Intl.NumberFormat('pt-BR');
const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const labels = { ...providers, local: 'Terminal local' };
const parts = [['input', 'Entrada sem cache'], ['cache', 'Cache lido'], ['output', 'Saída']];
const stateKey = 'turno-zero:1';
const views = ['base', 'central', 'missoes', 'treino'];
const demoAgents = [
  { id: 'demo-1', label: 'Gerência da missão', provider: 'codex', state: 'idle' },
  { id: 'demo-2', label: 'Ajustar prévia mobile', provider: 'codex', state: 'working' },
  { id: 'demo-3', label: 'Marketing da loja', provider: 'antigravity', state: 'done' },
  { id: 'demo-4', label: 'Revisar contrato', provider: 'antigravity', state: 'waiting' }
].map(agent => ({ ...agent, worktree: 'Escritório de demonstração' }));

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const count = (number) => format.format(number ?? 0);
const short = (number) => compact.format(number ?? 0);
const leaf = (path) => path?.split(/[\\/]/).filter(Boolean).at(-1);
const sessionLabel = (value) => {
  const id = value.split(':').at(-1);
  return id.length > 15 ? id.slice(0, 8) + '…' + id.slice(-4) : id;
};
const usageLabel = (metrics) => metrics?.events ? count(budgetSpent(metrics)) : '—';

function loadState() {
  try {
    const old = JSON.parse(localStorage.getItem(stateKey));
    if (old && Array.isArray(old.history) && Array.isArray(old.choices)) return old;
  } catch { /* start with an empty ledger */ }
  return { mission: null, history: [], choices: [] };
}

let game = loadState();
let snapshot = null;
let fetchError = '';
let requestId = 0;
let noticeTimer;
let finishRunning = false;
let selectedAgent = null;
let team = [];
const office = mountOffice({
  canvas: $('#office-art'), screen: $('#office-screen'), controls: $('#office-controls'),
  onSelect: selectAgent,
  onHint: message => { $('#office-interaction').textContent = message; }
});

function save() {
  try {
    localStorage.setItem(stateKey, JSON.stringify(game));
  } catch {
    notice('O navegador bloqueou o armazenamento. A partida ficará disponível nesta aba.');
  }
}

function notice(message) {
  $('#notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('#notice').textContent = ''; }, 4000);
}

function connection(name, on, detail) {
  return `<div class="connection"><span class="dot ${on ? 'on' : ''}" aria-hidden="true"></span>${name} · ${detail}</div>`;
}

function renderConnections() {
  if (!snapshot) return;
  $('#connections').innerHTML =
    connection('Orca', snapshot.orca.online, snapshot.orca.online ? 'conectado' : 'indisponível') +
    Object.entries(providers).map(([key, label]) => {
      const source = snapshot.sources[key];
      return connection(key === 'antigravity' ? 'Antigravity' : label, source?.available,
        source?.available ? 'com registros' : source?.error ? 'erro de leitura' : 'sem registros');
    }).join('');
}

async function refresh() {
  const id = ++requestId;
  const mission = game.mission;
  const query = new URLSearchParams({ days: $('#period').value });
  if (mission) {
    query.set('from', mission.startedAt);
    query.set('workspace', mission.workspace);
    for (const session of mission.sessions) query.append('session', session);
  }
  const buttons = document.querySelectorAll('[data-refresh]');
  buttons.forEach(button => { button.disabled = true; button.textContent = 'Atualizando…'; });
  try {
    const response = await fetch('/api/state?' + query, { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error('local');
    const next = await response.json();
    if (id !== requestId) return null;
    snapshot = next;
    fetchError = '';
    return next;
  } catch {
    if (id === requestId) fetchError = 'Falha na atualização. Verifique se o servidor está rodando.';
    return null;
  } finally {
    if (id === requestId) {
      buttons.forEach(button => { button.disabled = false; button.textContent = 'Atualizar'; });
      renderConnections();
      renderBase();
      renderCentral();
      renderMissionTelemetry();
      updateMissionOptions();
    }
  }
}

function renderBase() {
  const workspaces = snapshot?.workspaces ?? [];
  const agents = workspaces.flatMap(worktree => worktree.agents.map(agent => ({
    ...agent, id: String(agent.id), worktree: worktree.name, path: worktree.path, branch: worktree.branch
  })));
  team = makeTeam(snapshot?.demo ? demoAgents : agents, game.staff);
  if (!team.some(agent => agent.id === selectedAgent)) selectedAgent = null;
  office.render(team, selectedAgent);
  renderRoster();
  if (!$('#office-profile').contains(document.activeElement)) renderAgentProfile();
  const mission = game.mission;
  const countNow = snapshot?.mission?.totals;
  $('#office-mission').innerHTML = mission ?
    `<section class="panel"><header class="panel-header"><div><p class="small muted">Missão em andamento</p><h2>${escape(mission.title)}</h2></div></header>
      ${countNow?.events ? `<p class="feedback">${count(budgetSpent(countNow))} / ${count(mission.budget)} tokens do orçamento</p>` : ''}
      <a class="button primary" href="#missoes">Continuar missão</a></section>` :
    `<section class="panel"><header class="panel-header"><div><h2>Planeje a próxima entrega</h2><p class="small muted">Escolha um worktree e o limite de tokens da sua equipe.</p></div></header>
      <div class="actions"><a class="button primary" href="#missoes">Criar missão</a><a class="button" href="#treino">Jogar treino</a></div></section>`;
}

function providerName(agent) {
  return labels[agent.provider] ?? agent.provider ?? 'Agente';
}

function renderRoster() {
  const list = $('#office-agent-list');
  $('#office-count').textContent = snapshot?.demo ? 'Equipe de demonstração' :
    team.length + (team.length === 1 ? ' sessão do Orca' : ' sessões do Orca') +
    (snapshot?.orca.truncated ? ' · lista parcial' : '');
  if (list.contains(document.activeElement)) {
    const buttons = [...list.querySelectorAll('[data-agent]')];
    const byId = new Map(team.map(agent => [agent.id, agent]));
    if (buttons.length === team.length && buttons.every(button => byId.has(button.dataset.agent))) {
      for (const button of buttons) {
        const agent = byId.get(button.dataset.agent);
        const active = agent.id === selectedAgent;
        button.setAttribute('aria-pressed', String(active));
        button.className = 'agent-row role-' + agent.role + (active ? ' active' : '');
        button.querySelector('strong').textContent = agent.name;
        button.querySelector('small').textContent = agentState(agent);
      }
      return;
    }
  }
  list.innerHTML = team.length ?
    `<div class="agent-roster">${team.map(agent =>
      `<button type="button" class="agent-row role-${agent.role}${agent.id === selectedAgent ? ' active' : ''}" aria-pressed="${agent.id === selectedAgent}" data-agent="${escape(agent.id)}">
        <i class="agent-icon" aria-hidden="true"></i><span><strong>${escape(agent.name)}</strong>
        <small>${escape(agentState(agent))}</small></span>
      </button>`).join('')}</div>` :
    `<p class="empty">${snapshot?.orca.online ? 'Nenhuma sessão visível no Orca.' : 'Abra o Orca e atualize para trazer seus agentes para o escritório.'}</p>`;
}

function selectAgent(id) {
  const agent = team.find(item => item.id === id);
  if (!agent) return;
  selectedAgent = id;
  $('#office-interaction').textContent = agent.name + ' · ' + agentState(agent);
  office.render(team, selectedAgent);
  renderRoster();
  renderAgentProfile();
}

function renderAgentProfile() {
  const profile = $('#office-profile');
  const agent = team.find(item => item.id === selectedAgent);
  profile.hidden = !agent;
  if (!agent) return;
  const customName = game.staff?.[agent.id]?.name ?? '';
  profile.innerHTML = `<header class="panel-header"><div><h2 class="wrap">${escape(agent.name)}</h2>
    <p class="small muted">${escape(providerName(agent))} · ${escape(agentState(agent))}</p></div>
    <span class="pill">${roles[agent.role].name}</span></header>
    <p class="small muted wrap">${escape(agent.worktree)}${agent.branch ? ' · ' + escape(agent.branch) : ''}</p>
    ${agent.label ? `<p class="small muted wrap agent-context">${escape(agent.label)}</p>` : ''}
    <form class="form agent-form" id="agent-profile-form">
      <label>Nome no jogo<input name="name" maxlength="45" value="${escape(customName)}" placeholder="${escape(agent.name)}"></label>
      <label>Função<select name="role">${Object.entries(roles).map(([key, role]) =>
        `<option value="${key}"${key === agent.role ? ' selected' : ''}>${role.name}</option>`).join('')}</select></label>
      <button type="submit" class="button">Salvar ficha</button>
    </form>`;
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
    <td>${labels[session.provider]}${session.source ? ' · ' + session.source.toUpperCase() : ''}</td>
    <td>${dateTime.format(session.lastAt)}</td>
    <td class="num">${count(budgetSpent(session))}</td><td class="num">${count(session.cache)}</td></tr>`).join('');
  container.innerHTML = `
    ${fetchError ? `<p class="empty error">${fetchError} Mostrando a última leitura.</p>` : ''}
    <div class="metrics">${metrics.map(([label, value, description], index) => `<article class="panel metric ${index === 0 ? 'highlight' : ''}">
      <span>${label}</span><strong class="value" title="${count(value)}">${usage.events ? short(value) : '—'}</strong><span class="small">${description}</span>
      </article>`).join('')}</div>
    <div class="two-col">
      <section class="panel"><header class="panel-header"><div><h2>Consumo diário</h2>
        <p class="small muted">${usage.events ? count(grossUsage(usage)) + ' tokens processados com cache incluído' : 'Sem uso registrado neste período'}</p></div></header>
        ${chart(overview)}
      </section>
      <section class="panel"><header class="panel-header"><div><h2>Por agente</h2><p class="small muted">Entrada sem cache + saída</p></div></header>
        ${providerBreakdown(overview.byProvider)}
        <p class="small muted">Leitura local · ${dateTime.format(snapshot.scannedAt)}</p>
      </section>
    </div>
    <section class="panel"><header class="panel-header"><div><h2>Sessões recentes</h2><p class="small muted">Valores do período selecionado.</p></div></header>
      ${rows ? `<div class="table-wrap"><table><thead><tr><th>Worktree</th><th>Agente</th><th>Última atividade</th><th class="num">No orçamento</th><th class="num">Cache</th></tr></thead><tbody>${rows}</tbody></table></div>` :
      `<p class="empty">${snapshot.demo ? 'O modo demo funciona apenas com a missão simulada.' : 'Inicie uma sessão do Codex ou Antigravity e atualize quando o primeiro turno terminar.'} <a href="#treino">Abrir treino</a></p>`}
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
      <header class="panel-header"><div><h2>Orçamento da missão</h2><p class="small muted">Entrada sem cache + saída</p></div></header>
      <p class="amount ${remaining < 0 ? 'over' : ''}">${remaining === null ? '—' : count(Math.abs(remaining))}</p>
      <p class="small">${remaining === null ? 'Aguardando uso vinculado' : remaining < 0 ? 'tokens acima do orçamento' : 'tokens restantes'}</p>
      <meter min="0" max="100" low="65" high="85" optimum="0" value="${ratio}" aria-label="Porcentagem do orçamento usada">${Math.round(ratio)}%</meter>
      <p class="small muted">${used === null ? '—' : count(used)} / ${count(limit)} tokens · ${data ? count(data.cache) : '—'} em cache</p>
      ${diff === null ? '' : `<p class="small muted">${count(Math.abs(diff))} tokens ${diff >= 0 ? 'abaixo' : 'acima'} da referência de ${count(baseline)}.</p>`}
    </section>`;
}

function stepLine(stage) {
  return `<ol class="steps" aria-label="Etapas">${steps.map((step, index) =>
    `<li class="${index === stage ? 'current' : index < stage ? 'done' : ''}" ${index === stage ? 'aria-current="step"' : ''}>${step.title}</li>`).join('')}</ol>`;
}

function renderHistory() {
  if (!game.history.length) return '<p class="empty">Suas entregas aprovadas e os resultados de orçamento aparecem aqui.</p>';
  return `<div class="history">${game.history.map(item => `<article>
      <div class="actions"><span class="pill ${item.spent <= item.budget ? 'good' : 'warn'}">${escape(item.medal)}</span>
      <span class="muted small">${dateTime.format(item.endedAt)}</span></div>
      <h3>${escape(item.title)}</h3>
      <p class="small muted">${count(item.spent)} / ${count(item.budget)} tokens · revisão ${escape(item.revision.slice(0, 12))}</p>
      ${item.delta === null ? '' : `<p class="small muted">${count(Math.abs(item.delta))} tokens ${item.delta >= 0 ? 'abaixo' : 'acima'} da referência.</p>`}
      <details><summary>Ver evidências</summary><ul class="evidence-list">${item.evidence.map((value, index) => `<li><strong>${steps[index].title}</strong><p>${escape(value)}</p></li>`).join('')}</ul></details>
    </article>`).join('')}</div>`;
}

function missionSetup() {
  return `<div class="two-col">
    <section class="panel">
      <header class="panel-header"><div><h2>Nova missão</h2><p class="muted small">Defina um resultado verificável e o limite da partida.</p></div></header>
      <form class="form" id="new-mission">
        <label>Objetivo<input name="title" maxlength="110" required placeholder="Ex. Corrigir o corte da logo na prévia mobile"></label>
        <label>Critério de aceitação<textarea name="acceptance" maxlength="420" required placeholder="Ex. A logo cabe em 360 px e o check local passa."></textarea></label>
        <label>Worktree detectado<select name="workspace" id="workspaces"><option value="">Selecionar worktree</option></select></label>
        <label id="manual-path-label">Ou informe o caminho local<input name="manual" maxlength="450" autocomplete="off" placeholder="Caminho absoluto do worktree"></label>
        <div class="fields">
          <label>Orçamento em tokens<input name="budget" type="number" min="1" max="1000000000" step="1" value="150000" required></label>
          <label>Referência anterior <small>Opcional · missão de escopo parecido</small><input name="baseline" type="number" min="1" max="1000000000" step="1" placeholder="Ex. 200000"></label>
        </div>
        <button class="button primary" type="submit">Começar missão</button>
      </form>
    </section>
    <section class="panel"><header class="panel-header"><h2>Histórico</h2></header>${renderHistory()}</section>
  </div>`;
}

function missionSteps(mission) {
  const stage = mission.evidence.findIndex(value => !value);
  const step = steps[stage];
  const revision = stage === 2 ? `<label>Revisão validada<input name="revision" maxlength="90" required placeholder="Hash do commit ou identificador do artefato"></label>` : '';
  const evidence = mission.evidence.map((value, index) => value ? `<li><strong>${steps[index].title}</strong><p>${escape(value)}</p>
    <button class="button quiet" type="button" data-reopen="${index}">Refazer a partir daqui</button></li>` : '').join('');
  return `${stepLine(stage < 0 ? 3 : stage)}
    ${step ? `<div class="current-step">
      <h3>${step.title}</h3><p class="muted">${step.detail}</p>
      <form id="brief-form" class="form">
        <div class="fields">
          <label>Executar com<select name="agent">${Object.entries(labels).map(([key, name]) => `<option value="${key}" ${key === ['antigravity', 'codex', 'local'][stage] ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
          <label>Escopo da ordem<select name="strategy"><option value="compact">Direcionado</option><option value="broad">Amplo</option></select></label>
        </div>
        <button class="button" type="button" id="prepare-brief">Preparar ordem</button>
        <div class="copy-box" id="copy-box" hidden>
          <p class="hint small muted" id="brief-hint"></p>
          <label>Ordem preparada<textarea id="brief" readonly></textarea></label>
          <button class="button" type="button" id="copy-brief">Copiar ordem</button>
        </div>
      </form>
      <form id="evidence-form" class="form">
        <label>${step.evidence}<textarea name="evidence" maxlength="480" required></textarea></label>${revision}
        <button class="button primary" type="submit">Registrar evidência</button>
      </form>
    </div>` : `<form id="finish-form" class="form">
      <label>Revisão que você vai aprovar<input name="revision" maxlength="90" required value="${escape(mission.revision)}"></label>
      <p class="small muted">Validação registrada na revisão ${escape(mission.validatedRevision)}.</p>
      <label class="checkline"><input type="checkbox" name="attested" required>Revisei as evidências e confirmei que o uso registrado corresponde à missão.</label>
      <button type="submit" class="button primary">Aprovar entrega</button>
    </form>`}
    ${evidence ? `<ul class="evidence-list" aria-label="Evidências registradas">${evidence}</ul>` : ''}`;
}

function renderMission() {
  const mission = game.mission;
  const content = $('#mission-content');
  if (!mission) {
    content.innerHTML = missionSetup();
  } else {
    content.innerHTML = `<div class="two-col">
      <section class="panel">
        <header class="panel-header"><div><h2 class="wrap">${escape(mission.title)}</h2><p class="muted small wrap">${escape(mission.workspace || 'Vínculo manual de sessões')}</p></div></header>
        <p class="feedback">${escape(mission.acceptance)}</p>${missionSteps(mission)}
      </section>
      <div class="stack">
        <div id="mission-telemetry"></div>
        <section class="panel">
          <header class="panel-header"><div><h2>Vincular sessões</h2><p class="muted small">Inclua sessões cujo caminho o coletor ainda desconhece. Só entra o uso desde a abertura da missão.</p></div></header>
          <form id="attach-form" class="form">
            <label>Sessão recente<select name="session" id="available-sessions"><option value="">Selecionar sessão</option></select></label>
            <button class="button" type="submit">Vincular sessão</button>
          </form>
          <div id="linked-sessions"></div>
        </section>
        <details class="panel"><summary>Encerrar sem aprovação</summary><p class="small muted">Retira esta missão do painel ativo.</p>
          <button class="button quiet" type="button" id="discard">Abandonar missão</button></details>
      </div>
    </div>`;
  }
  renderMissionTelemetry();
  updateMissionOptions();
}

function updateMissionOptions() {
  if (!snapshot) return;
  const available = $('#available-sessions');
  const workspaces = $('#workspaces');
  if (workspaces && document.activeElement !== workspaces) {
    const selected = workspaces.value;
    workspaces.innerHTML = '<option value="">Selecionar worktree</option>' + snapshot.workspaces.map(item =>
      `<option value="${escape(item.path)}">${escape(item.name)}${item.branch ? ' · ' + escape(item.branch) : ''}</option>`).join('');
    workspaces.value = selected;
  }
  const mission = game.mission;
  if (!mission || !available) return;
  if (document.activeElement !== available) {
    const selected = available.value;
    available.innerHTML = '<option value="">Selecionar sessão</option>' + snapshot.catalog
      .filter(session => session.lastAt >= mission.startedAt && !mission.sessions.includes(session.id))
      .map(session => `<option value="${escape(session.id)}">${labels[session.provider]} · ${escape(leaf(session.path) ?? 'Sem worktree')} · ${escape(sessionLabel(session.id))}</option>`).join('');
    available.value = selected;
  }
  $('#linked-sessions').innerHTML = mission.sessions.length ? `<ul class="evidence-list">${mission.sessions.map(id => `
    <li class="actions"><span class="small">${labels[id.split(':')[0]]} · ${escape(sessionLabel(id))}</span>
    <button class="button quiet" type="button" data-unlink="${escape(id)}">Desvincular</button></li>`).join('')}</ul>` : '';
}

function renderMissionTelemetry() {
  const node = $('#mission-telemetry');
  const mission = game.mission;
  if (!node || !mission) return;
  const usage = snapshot?.mission?.totals;
  const worktree = snapshot?.workspaces.find(item => item.path === mission.workspace);
  const active = worktree?.agents.filter(agent => agent.state === 'working' && !agent.interrupted).length;
  node.innerHTML = budgetPanel(mission.budget, usage?.events ? budgetSpent(usage) : null, mission.baseline, usage) +
    `<section class="panel"><header class="panel-header"><div><h2>Uso da missão</h2>
    <p class="small muted">Desde ${dateTime.format(mission.startedAt)}${active ? ' · ' + active + ' agente(s) trabalhando' : ''}</p></div></header>
    ${snapshot?.missionCoverage === 'outside' ? '<p class="empty warn">A missão começou fora da janela de 30 dias do coletor.</p>' : ''}
    ${fetchError ? `<p class="empty error">${fetchError}</p>` : ''}
    ${providerBreakdown(snapshot?.mission?.byProvider)}
    <p class="small muted">${snapshot?.mission?.sessions ? count(snapshot.mission.sessions) + ' sessão(ões) incluída(s).' : 'Quando terminar o primeiro turno, atualize e confira o vínculo da sessão.'}</p>
    </section>`;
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
      ${result.done ? `<div class="stack"><div><span class="pill ${result.withinBudget ? 'good' : 'warn'}">${result.withinBudget ? 'Entrega no orçamento' : 'Entrega acima do orçamento'}</span>
        <p class="subtitle">Você validou a mudança em 360 px. A operação usou ${count(result.spent)} tokens do orçamento.</p></div>
        <button class="button primary" type="button" id="reset-training">Jogar novamente</button></div>` :
        `<h3>${steps[stage].detail}</h3><div class="moves">${moves[stage].map((move, index) => `
          <button type="button" class="button move" data-move="${index}">
            <strong>${move.label}</strong>
            <span class="move-meta">${labels[move.provider]} · ${count(budgetSpent(move))} tokens${move.cache ? ' · ' + count(move.cache) + ' em cache' : ''}</span>
          </button>`).join('')}</div>`}
    </section>
    <div class="stack">${budgetPanel(training.budget, result.spent, training.baseline, result.usage)}
      ${result.selected.length ? `<section class="panel"><header class="panel-header"><h2>Decisões tomadas</h2></header><div class="history">${result.selected.map((move, index) =>
        `<article><span class="small muted">${steps[index].title}</span><h3>${move.label}</h3></article>`).join('')}</div></section>` : ''}
    </div>
  </div>`;
}

function route() {
  const target = location.hash.slice(1);
  const view = views.includes(target) ? target : 'base';
  for (const name of views) {
    document.getElementById(name).hidden = view !== name;
    const nav = $([ 'a[data-view="', name, '"]' ].join(''));
    if (view === name) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
  document.title = ({ base: 'Base', central: 'Central', missoes: 'Missões', treino: 'Treino' })[view] + ' · Turno Zero';
  office.show(view === 'base');
  if (view === 'base') renderBase();
}

function startMission(form) {
  const title = form.get('title').trim();
  const acceptance = form.get('acceptance').trim();
  if (!title || !acceptance) return notice('Preencha o objetivo e o critério de aceitação.');
  const workspace = form.get('workspace') || form.get('manual').trim();
  if (workspace && !/^([A-Za-z]:[\\/]|[\\/]|file:)/.test(workspace)) return notice('Informe um caminho absoluto de workspace.');
  game.mission = {
    title, acceptance, workspace, budget: Number(form.get('budget')), baseline: Number(form.get('baseline')) || null,
    startedAt: Date.now(), sessions: [], evidence: Array(steps.length).fill(''), revision: '', validatedRevision: ''
  };
  save();
  if (snapshot) snapshot.mission = null;
  renderMission();
  void refresh();
}

function recordEvidence(form) {
  const mission = game.mission;
  if (!mission) return;
  const text = form.get('evidence').trim();
  if (!text) return notice('Escreva uma evidência para avançar.');
  const index = mission.evidence.findIndex(item => !item);
  if (index < 0) return;
  if (index === steps.length - 1) {
    const revision = form.get('revision').trim();
    if (!revision) return notice('Informe a revisão que foi validada.');
    mission.revision = revision;
    mission.validatedRevision = revision;
  }
  mission.evidence[index] = text;
  save();
  renderMission();
  void refresh();
}

async function closeMission(form, button) {
  const mission = game.mission;
  if (finishRunning || !mission) return;
  mission.revision = form.get('revision').trim();
  save();
  if (mission.revision !== mission.validatedRevision) return notice('A revisão mudou. Refaça a validação antes de aprovar.');
  finishRunning = true;
  button.disabled = true;
  try {
    const current = await refresh();
    if (game.mission !== mission) return;
    if (!current) return notice('Atualize o uso local antes de aprovar.');
    const totals = current.mission?.totals;
    const result = finishMission(mission, totals, form.get('attested') === 'on');
    if (result.error) return notice(result.error);
    game.history.unshift({ ...mission, ...result, usage: totals, endedAt: Date.now() });
    game.mission = null;
    save();
    renderMission();
    notice('Entrega registrada · ' + result.medal);
  } finally {
    finishRunning = false;
    button.disabled = false;
  }
}

document.addEventListener('submit', event => {
  const form = event.target;
  const { id } = form;
  if (!['new-mission', 'evidence-form', 'finish-form', 'attach-form', 'brief-form', 'agent-profile-form'].includes(id)) return;
  event.preventDefault();
  const data = new FormData(form);
  if (id === 'agent-profile-form') {
    const role = data.get('role');
    if (!selectedAgent || !Object.hasOwn(roles, role)) return;
    game.staff = { ...game.staff, [selectedAgent]: { name: data.get('name').trim(), role } };
    save();
    renderBase();
    selectAgent(selectedAgent);
    notice('Ficha atualizada.');
    return;
  }
  if (id === 'new-mission') startMission(data);
  if (id === 'evidence-form') recordEvidence(data);
  if (id === 'finish-form') void closeMission(data, form.querySelector('button[type="submit"]'));
  if (id === 'attach-form' && game.mission) {
    const session = data.get('session');
    if (!snapshot?.catalog.some(item => item.id === session) || game.mission.sessions.includes(session)) return notice('Selecione uma sessão recente.');
    if (game.mission.sessions.length >= 25) return notice('O limite é de 25 sessões vinculadas por missão.');
    game.mission.sessions.push(session);
    save();
    updateMissionOptions();
    void refresh();
  }
});

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-refresh')) void refresh();
  if (button.dataset.agent) selectAgent(button.dataset.agent);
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
  if (button.id === 'prepare-brief' && game.mission) {
    const data = new FormData($('#brief-form'));
    const stage = game.mission.evidence.findIndex(item => !item);
    const current = snapshot?.mission?.totals;
    $('#brief').value = buildBrief(game.mission, stage, data.get('strategy'), current?.events ? budgetSpent(current) : null);
    $('#brief-hint').textContent = data.get('agent') === 'local' ?
      'Use a ordem como roteiro no terminal do worktree. Registre o comando e o resultado.' :
      'Cole a ordem no ' + labels[data.get('agent')] + ' pelo Orca, no worktree da missão.';
    $('#copy-box').hidden = false;
  }
  if (button.id === 'copy-brief') {
    const field = $('#brief');
    try {
      await navigator.clipboard.writeText(field.value);
      notice('Ordem copiada.');
    } catch {
      field.select();
      notice('Use o atalho do seu sistema para copiar o texto selecionado.');
    }
  }
  if (button.dataset.reopen != null && game.mission && !finishRunning) {
    const index = Number(button.dataset.reopen);
    game.mission.evidence.fill('', index);
    game.mission.validatedRevision = '';
    save();
    renderMission();
  }
  if (button.dataset.unlink && game.mission && !finishRunning) {
    game.mission.sessions = game.mission.sessions.filter(id => id !== button.dataset.unlink);
    save();
    updateMissionOptions();
    void refresh();
  }
  if (button.id === 'discard' && !finishRunning && confirm('Abandonar a missão ativa?')) {
    game.mission = null;
    save();
    renderMission();
    void refresh();
  }
});

$('#period').addEventListener('change', refresh);
window.addEventListener('hashchange', route);
renderMission();
renderTraining();
route();
void refresh();
setInterval(() => { if (!document.hidden && !finishRunning) void refresh(); }, 15_000);
