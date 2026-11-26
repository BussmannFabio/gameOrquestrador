import {
  steps, providers, budgetSpent, grossUsage, cacheRate, training, moves, trainingResult
} from './game.mjs';
import { agentState, makeTeam, mountOffice, officeActivities, officeActivity, roles } from './office.mjs';
import { createDispatch, displayMissionState } from './dispatch.mjs';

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
let selectedAgent = null;
let team = [];
const office = mountOffice({ canvas: $('#office-art'), onSelect: selectAgent });
const dispatch = createDispatch({ game, escape, labels, budgetPanel, budgetSpent, save, renderOffice: renderBase,
  getPlanners: () => snapshot?.planners ?? [] });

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
  const query = new URLSearchParams({ days: $('#period').value });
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
      dispatch.render();
      renderBase();
      renderCentral();
    }
  }
}

function renderBase() {
  const workspaces = snapshot?.workspaces ?? [];
  const assignments = dispatch.operations().flatMap(mission => {
    const manager = mission.question && mission.jobs.findLast(job => job.role === 'planning');
    return mission.jobs.map(job => ({ ...job, active: mission.active && !mission.demo, needsAnswer: job === manager }));
  });
  const pathKey = value => value?.replaceAll('\\', '/').toLowerCase();
  const attached = new Set();
  const agents = workspaces.flatMap(worktree => worktree.agents.map(agent => {
    const job = assignments.find(item => item.session === agent.id ||
      (item.path && pathKey(item.path) === pathKey(worktree.path) && item.provider === agent.provider));
    if (job) attached.add(job.id);
    return { ...agent, id: String(agent.id), worktree: worktree.name, path: worktree.path, branch: worktree.branch,
      roleHint: job?.office, state: job?.needsAnswer ? 'needs-you' : agent.state };
  }));
  const preparing = assignments.filter(job => job.active && !attached.has(job.id) &&
    (job.needsAnswer || !['done', 'blocked', 'failed'].includes(job.status)))
    .map(job => ({ id: job.id, label: job.name, state: job.needsAnswer ? 'needs-you' : job.status,
      roleHint: job.office, provider: job.provider, worktree: 'Missão atual' }));
  const desk = snapshot?.demo ? demoAgents : agents;
  team = makeTeam([...desk, ...preparing], game.staff);
  if (!team.some(agent => agent.id === selectedAgent)) selectedAgent = null;
  office.render(team, selectedAgent);
  renderOfficeActivity();
  renderRoster();
  if (!$('#office-profile').contains(document.activeElement)) renderAgentProfile();
}

function personState(agent) {
  const activity = officeActivity(agent);
  if (activity === 'idle' && agent.state === 'done') return 'Ocioso · Concluído';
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
  const text = agent ? agent.name + ' · ' + personState(agent) : '';
  if (status.textContent !== text) status.textContent = text;
}

function rosterClass(agent) {
  const activity = officeActivity(agent);
  return 'agent-row role-' + agent.role + (activity ? ' activity-' + activity : '') + (agent.id === selectedAgent ? ' active' : '');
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
        button.className = rosterClass(agent);
        button.querySelector('strong').textContent = agent.name;
        button.querySelector('small').textContent = personState(agent);
      }
      return;
    }
  }
  list.innerHTML = team.length ?
    `<div class="agent-roster">${team.map(agent =>
      `<button type="button" class="${rosterClass(agent)}" aria-pressed="${agent.id === selectedAgent}" data-agent="${escape(agent.id)}">
        <i class="agent-icon" aria-hidden="true"></i><span><strong>${escape(agent.name)}</strong>
        <small>${escape(personState(agent))}</small></span>
      </button>`).join('')}</div>` :
    `<p class="empty">${snapshot?.orca.online ? 'Nenhuma sessão visível no Orca.' : 'Abra o Orca e atualize para trazer seus agentes para o escritório.'}</p>`;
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

function renderAgentProfile() {
  const profile = $('#office-profile');
  const agent = team.find(item => item.id === selectedAgent);
  profile.hidden = !agent;
  if (!agent) return;
  const customName = game.staff?.[agent.id]?.name ?? '';
  profile.innerHTML = `<header class="panel-header"><div><h2 class="wrap">${escape(agent.name)}</h2>
    <p class="small muted">${escape(providerName(agent))} · ${escape(personState(agent))}</p></div>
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
  if (view === 'base' || view === 'missoes') dispatch.render(true);
}

document.addEventListener('submit', event => {
  const form = event.target;
  if (form.id !== 'agent-profile-form') return;
  event.preventDefault();
  const data = new FormData(form);
  const role = data.get('role');
  if (!selectedAgent || !Object.hasOwn(roles, role)) return;
  game.staff = { ...game.staff, [selectedAgent]: { name: data.get('name').trim(), role } };
  save();
  renderBase();
  selectAgent(selectedAgent);
  notice('Ficha atualizada.');
});

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-refresh')) { void refresh(); void dispatch.refresh(); }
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
});

$('#period').addEventListener('change', refresh);
window.addEventListener('hashchange', route);
renderTraining();
route();
void refresh();
void dispatch.refresh();
setInterval(() => { if (!document.hidden) void refresh(); }, 15_000);
setInterval(() => { if (!document.hidden) void dispatch.refresh(); }, 3000);
