import './valemind.css';
import { initialProjects } from '../../shared/valemind-projects';
import { createTeamsPanel } from './valemind-teams';

type Category = 'active' | 'lab';
type Project = { id: string; name: string; category: Category };
const storageKey = 'valemind.projects.v1';
const names = { active: 'Ativos', lab: 'Laboratório' };
const firstProjects: Project[] = initialProjects.map(project => ({ ...project }));
let projects: Project[] = firstProjects;
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (Array.isArray(saved)) {
    projects = [...saved, ...firstProjects.filter(project => !saved.some(item => item?.id === project.id))];
  }
} catch {
  // The starter list is also usable with a fresh browser profile.
}

const bar = document.createElement('div');
bar.className = 'vm-bar';
bar.innerHTML = '<strong>Vale<span>Mind</span></strong><button type="button">Projetos</button>';
document.body.append(bar);
const teamsPanel = createTeamsPanel();
const teamsButton = document.createElement('button');
teamsButton.textContent = 'Equipes';
teamsButton.onclick = () => teamsPanel.showModal();
bar.append(teamsButton);
document.body.append(teamsPanel);

const panel = document.createElement('dialog');
panel.className = 'vm-projects';
panel.setAttribute('aria-labelledby', 'vm-project-title');
panel.innerHTML = `
  <header><h1 id="vm-project-title">Projetos</h1><form method="dialog"><button>Fechar</button></form></header>
  <form class="vm-add">
    <label>Nome do projeto<input name="name" required maxlength="100" /></label>
    <label>Categoria<select name="category"><option value="active">Ativos</option><option value="lab">Laboratório</option></select></label>
    <button type="submit">Adicionar</button>
  </form>
  <p role="status" class="vm-status"></p>
  <div class="vm-columns">
    <section><h2>Ativos</h2><ul data-category="active"></ul></section>
    <section><h2>Laboratório</h2><ul data-category="lab"></ul></section>
  </div>`;
document.body.append(panel);

const status = panel.querySelector<HTMLElement>('.vm-status')!;
function update(next: Project[], message: string) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
    projects = next;
    render();
    status.textContent = message;
  } catch {
    status.textContent = 'O navegador não conseguiu salvar os projetos.';
  }
}

function render() {
  for (const category of ['active', 'lab'] as const) {
    const list = panel.querySelector<HTMLUListElement>(`[data-category="${category}"]`)!;
    list.replaceChildren();
    for (const project of projects.filter(item => item.category === category)) {
      const row = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = project.name;
      const move = document.createElement('button');
      const target = category === 'active' ? 'lab' : 'active';
      move.textContent = `Mover para ${names[target]}`;
      move.onclick = () => update(projects.map(item => item.id === project.id ? {...item, category: target} : item), `Projeto movido para ${names[target]}.`);
      row.append(name, move);
      list.append(row);
    }
    if (!list.childElementCount) {
      const empty = document.createElement('li');
      empty.textContent = 'Nenhum projeto.';
      list.append(empty);
    }
  }
}

bar.querySelector('button')!.onclick = () => panel.showModal();
const form = panel.querySelector<HTMLFormElement>('.vm-add')!;
form.addEventListener('submit', event => {
  event.preventDefault();
  const fields = new FormData(form);
  const name = String(fields.get('name') ?? '').trim();
  const category = fields.get('category') === 'lab' ? 'lab' : 'active';
  if (!name) {
    status.textContent = 'Digite o nome do projeto.';
    return;
  }
  const project = {id: crypto.randomUUID(), name, category} satisfies Project;
  update([...projects, project], 'Projeto adicionado.');
  if (projects.includes(project)) form.reset();
});
render();
