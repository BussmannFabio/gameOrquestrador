const stateLabels = {
  todo: 'A fazer', pending: 'Pendente', in_progress: 'Em andamento', done: 'Concluída',
  blocked: 'Bloqueada', canceled: 'Cancelada', completed: 'Concluída', backlog: 'Fila'
};
const priorityLabels = { low: 'Baixa', medium: 'Média', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
const sourceUrl = 'https://valemind-os.vercel.app/tarefas';

export function createTasks({ escape, onImport, announce }) {
  const view = document.querySelector('#tasks-content');
  let status = 'unknown';
  let tasks = [];
  let failure = '';
  let lastRead = 0;
  let reading = false;
  let filter = '';

  function taskCards() {
    const text = filter.trim().toLocaleLowerCase('pt-BR');
    const matches = tasks.filter(task => [task.title, task.projectName, stateLabels[task.status.toLowerCase()] ?? task.status]
      .join(' ').toLocaleLowerCase('pt-BR').includes(text));
    if (!matches.length) return `<p class="empty">${text ? 'Nenhuma tarefa corresponde à busca.' : 'Não há tarefas nesta conta.'}</p>`;
    return matches.map(task => {
      const date = /^\d{4}-\d{2}-\d{2}/.test(task.dueDate) ? task.dueDate.slice(0, 10).split('-').reverse().join('/') : '';
      return `<article class="panel os-task">
        <div><div class="task-tags">
          <span class="pill">${escape(stateLabels[task.status.toLowerCase()] ?? (task.status || 'Tarefa'))}</span>
          ${task.priority ? `<span class="small muted">Prioridade ${escape(priorityLabels[task.priority.toLowerCase()] ?? task.priority)}</span>` : ''}
        </div><h3>${escape(task.title)}</h3></div>
        ${task.description ? `<p class="small muted task-description">${escape(task.description)}</p>` : ''}
        ${task.projectName || date ? `<p class="small muted">${escape([task.projectName, date ? 'Prazo ' + date : ''].filter(Boolean).join(' · '))}</p>` : ''}
        <div class="actions"><button type="button" class="button primary btn-sm" data-import-task="${escape(task.id)}">Usar no briefing</button>
          <a class="button quiet btn-sm" href="${escape(task.url)}" target="_blank" rel="noopener">Abrir no ValeMind OS</a></div>
      </article>`;
    }).join('');
  }

  function render() {
    if (status === 'connected') {
      view.innerHTML = `<section class="panel os-toolbar">
        <div><h2>Tarefas da conta</h2><p class="small muted">${tasks.length} ${tasks.length === 1 ? 'tarefa' : 'tarefas'} disponíveis</p></div>
        <button type="button" class="button btn-sm" data-refresh-tasks>Atualizar tarefas</button>
        <button type="button" class="button quiet btn-sm" data-disconnect-os>Desconectar</button>
      </section>
      ${failure ? `<p class="empty error" role="alert">${escape(failure)}</p>` : ''}
      <label class="task-search">Buscar por tarefa, projeto ou status<input type="search" name="taskSearch" value="${escape(filter)}"></label>
      <div id="task-list" class="task-grid">${taskCards()}</div>`;
    } else if (status === 'unknown' || reading) {
      view.innerHTML = '<p class="empty" role="status">Consultando a conexão…</p>';
    } else {
      view.innerHTML = `<section class="panel os-connect">
        <div class="panel-header"><div><h2>Conectar ao ValeMind OS</h2><p class="small muted">Traga tarefas da empresa para um briefing do escritório.</p></div></div>
        <form class="form" id="os-connect-form" method="post" action="/api/valemind-os/connect">
          <label>E-mail <input name="email" type="email" autocomplete="username" required maxlength="254"></label>
          <label>Senha <input name="password" type="password" autocomplete="current-password" required maxlength="256"></label>
          ${failure ? `<p class="small error" role="alert">${escape(failure)}</p>` : ''}
          <div class="actions"><button class="button primary" type="submit">Conectar</button>
            <a class="button quiet" href="${sourceUrl}" target="_blank" rel="noopener">Abrir ValeMind OS</a></div>
        </form>
      </section>`;
    }
  }

  async function api(route, options) {
    const response = await fetch('/api/valemind-os/' + route, { ...options, signal: AbortSignal.timeout(16_000) });
    const body = await response.json();
    if (!response.ok) throw Object.assign(new Error(body.message), { status: response.status });
    return body;
  }

  async function refresh(force = false) {
    if (reading || !force && Date.now() - lastRead < 30_000 && status !== 'unknown') return;
    reading = true;
    failure = '';
    const button = view.querySelector('[data-refresh-tasks]');
    if (button) button.disabled = true;
    try {
      const session = await api('session');
      if (session.connected) {
        ({ tasks } = await api('tasks'));
        status = 'connected';
      } else {
        status = 'disconnected';
        tasks = [];
      }
      lastRead = Date.now();
    } catch (error) {
      if (error.status === 401 || status === 'unknown') status = 'disconnected';
      failure = error.message || 'Falha ao consultar tarefas.';
    } finally {
      reading = false;
      render();
    }
  }

  view.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id !== 'os-connect-form' || reading) return;
    event.preventDefault();
    const values = new FormData(form);
    const button = form.querySelector('[type="submit"]');
    reading = true;
    failure = '';
    button.disabled = true;
    button.textContent = 'Conectando…';
    try {
      ({ tasks } = await api('connect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: values.get('email'), password: values.get('password') })
      }));
      status = 'connected';
      lastRead = Date.now();
      announce('ValeMind OS conectado.');
    } catch (error) {
      status = 'disconnected';
      failure = error.message || 'Falha ao conectar.';
    } finally {
      reading = false;
      form.reset();
      render();
    }
  });

  view.addEventListener('input', event => {
    if (event.target.name !== 'taskSearch') return;
    filter = event.target.value;
    view.querySelector('#task-list').innerHTML = taskCards();
  });
  view.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.matches('[data-refresh-tasks]')) void refresh(true);
    if (button.matches('[data-disconnect-os]') && !reading) {
      button.disabled = true;
      try {
        await api('disconnect', { method: 'POST' });
        tasks = [];
        filter = '';
        status = 'disconnected';
        failure = '';
        announce('ValeMind OS desconectado.');
      } catch (error) {
        failure = error.message;
      }
      render();
    }
    if (button.dataset.importTask) {
      const task = tasks.find(item => item.id === button.dataset.importTask);
      if (task) onImport(task);
    }
  });

  return { refresh };
}
