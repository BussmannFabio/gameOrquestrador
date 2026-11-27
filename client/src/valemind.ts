import './valemind.css';
import { initialProjects, type ValeMindProject, type ValeMindProjectCategory } from '../../shared/valemind-projects';
import { safeLocalStorage } from './ui/prefs';
import { createOrchestratorPanel } from './valemind-orchestrator';
import { createTeamsPanel, type TeamConversations } from './valemind-teams';

const storageKey = 'valemind.projects.v1';
const names = { active: 'Ativos', lab: 'Laboratório' };
let projects: ValeMindProject[] = initialProjects.map((project) => ({ ...project }));

const bar = document.createElement('div');
bar.className = 'vm-bar';
bar.innerHTML = `
  <div class="vm-bar__handle" tabindex="0" role="group" aria-label="Mover painel Vale Mind com as setas"
    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home"
    title="Arraste ou use as setas para mover. Home restaura a posição inicial.">
    <strong>Vale<span>Mind</span></strong>
  </div><button type="button">Projetos</button>`;
document.body.append(bar);

const teamsButton = document.createElement('button');
teamsButton.type = 'button';
teamsButton.textContent = 'Equipes';

const quickForm = document.createElement('form');
quickForm.className = 'vm-quick-prompt';
quickForm.innerHTML = `
  <input type="text" name="quickTask" maxlength="500"
    placeholder="Orquestrar tarefa rápida… (Ctrl+K)"
    aria-label="Prompt rápido para o Bot Orquestrador Geral" />
  <button type="submit" class="vm-orch-trigger" title="Abrir Bot Orquestrador Geral (Ctrl+K)">⚡ Orquestrar</button>`;

export function connectValeMindTeams(conversations: TeamConversations): void {
  const teams = createTeamsPanel(conversations);
  const orchestrator = createOrchestratorPanel(conversations);

  teamsButton.onclick = () => teams.open();
  quickForm.onsubmit = (event) => {
    event.preventDefault();
    const input = quickForm.elements.namedItem('quickTask') as HTMLInputElement;
    const text = input.value.trim();
    input.value = '';
    orchestrator.open(text);
  };

  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      orchestrator.open();
    }
  });

  bar.append(teamsButton, quickForm);
  document.body.append(teams.panel, orchestrator.panel);
}
makeBarMovable(bar, bar.querySelector<HTMLElement>('.vm-bar__handle')!);

function makeBarMovable(bar: HTMLElement, handle: HTMLElement) {
  type Point = { x: number; y: number };
  const key = 'valemind.bar-position.v1';
  const storage = safeLocalStorage();
  const topbar = document.querySelector('.ui-topbar');
  const gap = 8;
  let preferred: Point | null = null;
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? 'null');
    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) preferred = saved;
  } catch {
    // The default position also works when browser storage is unavailable.
  }

  function place(point: Point | null): Point {
    const maxX = Math.max(0, innerWidth - bar.offsetWidth - gap);
    const maxY = Math.max(0, innerHeight - bar.offsetHeight - gap);
    const minY = Math.min(maxY, (topbar?.getBoundingClientRect().bottom ?? 0) + gap);
    const x = Math.min(maxX, Math.max(Math.min(gap, maxX), point?.x ?? (innerWidth - bar.offsetWidth) / 2));
    const y = Math.min(maxY, Math.max(minY, point?.y ?? minY));
    bar.style.left = `${x}px`;
    bar.style.top = `${y}px`;
    return { x, y };
  }

  function remember() {
    try {
      if (preferred) storage?.setItem(key, JSON.stringify(preferred));
      else storage?.removeItem(key);
    } catch {
      // Moving still works for the current page.
    }
  }

  let drag: { id: number; offset: Point; moved: boolean } | null = null;
  handle.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    const { left, top } = bar.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, offset: { x: event.clientX - left, y: event.clientY - top }, moved: false };
    handle.classList.add('is-dragging');
  });
  handle.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    preferred = place({ x: event.clientX - drag.offset.x, y: event.clientY - drag.offset.y });
    drag.moved = true;
  });
  handle.addEventListener('lostpointercapture', (event) => {
    if (drag?.id !== event.pointerId) return;
    if (drag.moved) remember();
    drag = null;
    handle.classList.remove('is-dragging');
  });

  const arrows = new Map([
    ['ArrowLeft', { x: -16, y: 0 }], ['ArrowRight', { x: 16, y: 0 }],
    ['ArrowUp', { x: 0, y: -16 }], ['ArrowDown', { x: 0, y: 16 }],
  ]);
  handle.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = arrows.get(event.key);
    if (!step && event.key !== 'Home') return;
    event.preventDefault();
    const { left, top } = bar.getBoundingClientRect();
    preferred = step ? place({ x: left + step.x, y: top + step.y }) : null;
    if (!step) place(null);
    remember();
  });

  const reposition = () => place(preferred);
  addEventListener('resize', reposition);
  const observer = new ResizeObserver(reposition);
  observer.observe(bar);
  if (topbar) observer.observe(topbar);
  reposition();
}

const panel = document.createElement('dialog');
panel.className = 'vm-projects';
panel.setAttribute('aria-labelledby', 'vm-project-title');
panel.innerHTML = `
  <header><h1 id="vm-project-title">Projetos (GitHub Sync)</h1><form method="dialog"><button>Fechar</button></form></header>
  <p class="vm-model-id">Salvo em <code>valemind-workspace.json</code> (apenas contextos de agentes e contratos/documentação, pronto para sincronizar via GitHub).</p>
  <form class="vm-add">
    <label>Nome do projeto / prospecção<input name="name" required maxlength="100" placeholder="Ex.: Novo Cliente" /></label>
    <label>Categoria<select name="category"><option value="active">Ativos</option><option value="lab">Laboratório / Prospecção</option></select></label>
    <label>Vínculo de projeto
      <select name="linkedTo">
        <option value="vale-mind">Atrelado a Vale Mind</option>
        <option value="real-mercado">Atrelado a Real Mercado</option>
        <option value="erp-kellynha">Atrelado a ERP Kellynha</option>
        <option value="">Workspace próprio independente</option>
      </select>
    </label>
    <button type="submit">Adicionar</button>
  </form>
  <p role="status" class="vm-status"></p>
  <div class="vm-columns">
    <section><h2>Ativos</h2><ul data-category="active"></ul></section>
    <section><h2>Laboratório</h2><ul data-category="lab"></ul></section>
  </div>`;
document.body.append(panel);

const status = panel.querySelector<HTMLElement>('.vm-status')!;

function broadcastProjects() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(projects));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent('valemind:workspace-updated', { detail: projects }));
}

async function syncFromServer() {
  try {
    const res = await fetch('/api/valemind/projects');
    if (!res.ok) return;
    const data = await res.json() as { projects?: ValeMindProject[] };
    if (Array.isArray(data.projects) && data.projects.length) {
      projects = data.projects;
      broadcastProjects();
      render();
    }
  } catch {
    // Fallback local
  }
}

async function saveProjectServer(payload: Record<string, unknown>, successMsg: string): Promise<boolean> {
  try {
    const res = await fetch('/api/valemind/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json() as { projects?: ValeMindProject[]; error?: string };
    if (!res.ok || !Array.isArray(data.projects)) {
      status.textContent = data.error ?? 'Falha ao salvar projeto no servidor.';
      return false;
    }
    projects = data.projects;
    broadcastProjects();
    render();
    status.textContent = successMsg;
    return true;
  } catch {
    status.textContent = 'Não foi possível comunicar com o servidor.';
    return false;
  }
}

function render() {
  for (const category of ['active', 'lab'] as const) {
    const list = panel.querySelector<HTMLUListElement>(`[data-category="${category}"]`)!;
    list.replaceChildren();
    for (const project of projects.filter((item) => item.category === category)) {
      const row = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = project.name;
      row.append(name);

      if (project.folder) {
        const pathNote = document.createElement('small');
        pathNote.className = 'vm-team-media';
        pathNote.textContent = `📁 ${project.folder}`;
        row.append(pathNote);
      }

      if (project.docs?.length) {
        const docsNote = document.createElement('small');
        docsNote.className = 'vm-team-media';
        docsNote.textContent = `📄 ${project.docs.map((d) => d.label).join(' · ')}`;
        row.append(docsNote);
      }

      const actions = document.createElement('div');
      actions.className = 'vm-team-actions';

      const move = document.createElement('button');
      const target: ValeMindProjectCategory = category === 'active' ? 'lab' : 'active';
      move.textContent = `Mover para ${names[target]}`;
      move.onclick = () => void saveProjectServer({ id: project.id, category: target }, `Projeto movido para ${names[target]}.`);
      actions.append(move);

      const addDoc = document.createElement('button');
      addDoc.className = 'vm-btn-secondary';
      addDoc.textContent = '+ Contrato/Doc';
      addDoc.onclick = () => {
        const label = prompt(`Nome do contrato ou documento para ${project.name}:`);
        if (!label?.trim()) return;
        const docPath = prompt('Caminho relativo ou absoluto do documento (ex.: docs/contrato.md):');
        if (!docPath?.trim()) return;
        void saveProjectServer(
          { id: project.id, doc: { label: label.trim(), path: docPath.trim() } },
          `Documento "${label.trim()}" vinculado a ${project.name}.`,
        );
      };
      actions.append(addDoc);

      row.append(actions);
      list.append(row);
    }
    if (!list.childElementCount) {
      const empty = document.createElement('li');
      empty.textContent = 'Nenhum projeto.';
      list.append(empty);
    }
  }
}

bar.querySelector('button')!.onclick = () => {
  void syncFromServer();
  panel.showModal();
};
const form = panel.querySelector<HTMLFormElement>('.vm-add')!;
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const fields = new FormData(form);
  const name = String(fields.get('name') ?? '').trim();
  const category: ValeMindProjectCategory = fields.get('category') === 'lab' ? 'lab' : 'active';
  const linkedTo = String(fields.get('linkedTo') ?? '').trim();
  if (!name) {
    status.textContent = 'Digite o nome do projeto.';
    return;
  }
  const ok = await saveProjectServer({ name, category, linkedTo: linkedTo || undefined }, 'Projeto salvo em valemind-workspace.json (pronto para Equipes e Dispatch).');
  if (ok) form.reset();
});

render();
void syncFromServer();
