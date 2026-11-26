const states = {
  queued: 'Na fila', preparing: 'Preparando espaço', ready: 'Pronto para o turno',
  launching: 'Chamando agente', dispatched: 'A caminho', working: 'Trabalhando',
  waiting: 'Aguardando no Orca', done: 'Entregue', blocked: 'Precisa de atenção', failed: 'Não iniciou', canceled: 'Retirada da fila'
};

export function displayMissionState(state) {
  return states[state] ?? state;
}

export function createDispatch({ game, escape, labels, budgetPanel, budgetSpent, save, renderOffice }) {
  const board = document.querySelector('#mission-content');
  const base = document.querySelector('#office-mission');
  let operations = [];
  let waiting;
  let connectionError = '';
  let submitError = '';
  let draft = game.mission?.acceptance || game.mission?.title || '';
  let sending = false;
  let requestId;
  let signature = '';

  function composer(title) {
    return `<section class="panel command-card">
      <h2>${title}</h2>
      <form class="form" data-dispatch>
        <label>O que a equipe precisa fazer?<textarea name="prompt" rows="4" maxlength="4000" required placeholder="Ex. Organize uma equipe de desenvolvimento, marketing e jurídico para revisar a loja.">${escape(draft)}</textarea></label>
        <button type="submit" class="button primary"${sending ? ' disabled' : ''}>${sending ? 'Iniciando…' : 'Iniciar missão'}</button>
      </form>
      ${submitError ? `<p class="small error" role="alert">${escape(submitError)}</p>` : ''}
    </section>`;
  }

  function archive() {
    const entries = operations.slice(1);
    if (!entries.length && !game.history.length) return '';
    return `<details class="panel mission-archive"><summary>Histórico do escritório</summary><div class="history">${
      entries.map(item => `<article><h3>${escape(item.title)}</h3><p class="small muted">${item.completed} de ${item.jobs.length} entregas ${item.xp ? '· +' + item.xp + ' XP' : ''}</p>
        <details><summary>Ver entregas</summary><div class="job-list">${item.jobs.map(jobCard).join('')}</div></details></article>`).join('')
    }${game.history.map(item => `<article><h3>${escape(item.title)}</h3><p class="small muted">${escape(item.medal)}</p>
      ${item.evidence?.length ? `<details><summary>Ver evidências</summary><ul>${item.evidence.map(line => `<li>${escape(line)}</li>`).join('')}</ul></details>` : ''}</article>`).join('')}</div></details>`;
  }

  function jobCard(job) {
    const style = { done: 'good', waiting: 'warn', blocked: 'warn', failed: 'warn', working: 'good' }[job.status] ?? '';
    const path = job.path?.split(/[\\/]/).filter(Boolean).at(-1);
    return `<article class="job-card role-${escape(job.office)}">
      <i class="agent-icon" aria-hidden="true"></i>
      <div class="job-body">
        <div class="job-title"><h3>${escape(job.name)}</h3><span class="pill ${style}">${escape(displayMissionState(job.status))}</span></div>
        <p class="small muted">${escape(labels[job.provider] ?? job.provider)}${path ? ' · ' + escape(path) : ''}</p>
        ${job.detail ? `<p class="small muted">${escape(job.detail)}</p>` : ''}
        ${job.summary ? `<p class="job-result">${escape(job.summary)}</p>` : ''}
        ${job.evidence?.length ? `<details><summary>Evidências da entrega</summary><ul>${job.evidence.map(line => `<li>${escape(line)}</li>`).join('')}</ul></details>` : ''}
      </div>
    </article>`;
  }

  function render(force = false) {
    const mission = operations[0];
    const next = JSON.stringify([mission, operations.length, connectionError, submitError, sending]);
    const editing = area => area.contains(document.activeElement) && document.activeElement.name === 'prompt';
    if (!force && (next === signature || editing(board) || editing(base))) return;
    signature = next;
    const open = [...board.querySelectorAll('details')].map(element => element.open);
    const banner = mission?.demo ? 'Simulação' : mission?.active ? 'Escritório em ação' :
      mission && mission.completed === mission.jobs.length ? 'Missão concluída' : 'Missão encerrada';
    base.innerHTML = mission?.active
      ? `<section class="panel command-card"><p class="eyebrow">Escritório em ação</p><h2 class="wrap">${escape(mission.title)}</h2>
          <p class="small muted">${mission.completed} de ${mission.jobs.length} entregas</p>
          <a class="button primary" href="#missoes">Acompanhar missão</a></section>`
      : composer('Comande o escritório');
    board.innerHTML = `
      ${connectionError ? `<p class="empty error">${escape(connectionError)}</p>` : ''}
      ${!mission?.active ? composer(mission ? 'Próxima missão' : 'Comande o escritório') : ''}
      ${mission ? `<div class="two-col">
        <section class="panel mission-board">
          <header class="panel-header"><div><p class="eyebrow">${banner}</p><h2 class="wrap">${escape(mission.title)}</h2></div>
            ${mission.xp ? `<span class="pill good">+${mission.xp} XP${mission.medal ? ' · ' + mission.medal : ''}</span>` : ''}</header>
          ${mission.connection ? `<p class="feedback" role="status">${escape(mission.connection)}</p>` : ''}
          <div class="mission-progress"><progress max="${mission.jobs.length}" value="${mission.completed}" aria-label="Entregas da missão"></progress>
            <p class="small muted">${mission.completed} de ${mission.jobs.length} entregas</p></div>
          <div class="job-list">${mission.jobs.map(jobCard).join('')}</div>
          <details class="mission-prompt"><summary>Ver pedido original</summary><p>${escape(mission.prompt)}</p></details>
        </section>
        <div class="stack">
          ${budgetPanel(mission.budget, mission.usage.events ? budgetSpent(mission.usage) : null, null, mission.usage)}
          <a class="button" href="#base">Ver equipe no escritório</a>
          ${mission.active && mission.jobs.every(job => job.status === 'queued') ? `<button type="button" class="button quiet" data-withdraw>Retirar da fila</button>` : ''}
          ${mission.active && submitError ? `<p class="small error" role="alert">${escape(submitError)}</p>` : ''}
        </div>
      </div>` : ''}
      ${archive()}`;
    [...board.querySelectorAll('details')].forEach((element, i) => { element.open = Boolean(open[i]); });
  }

  function refresh() {
    waiting ??= (async () => {
      try {
        const response = await fetch('/api/missions', { signal: AbortSignal.timeout(25_000) });
        if (!response.ok) throw new Error();
        operations = await response.json();
        connectionError = '';
      } catch {
        connectionError = 'O painel perdeu a conexão com o jogo.';
      } finally {
        render();
        renderOffice();
      }
    })().finally(() => { waiting = null; });
    return waiting;
  }

  async function launch(form) {
    if (sending || operations[0]?.active) return;
    draft = new FormData(form).get('prompt').trim();
    if (!draft) return;
    sending = true;
    submitError = '';
    requestId ??= crypto.randomUUID();
    render(true);
    try {
      const response = await fetch('/api/missions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: requestId, prompt: draft, workspaceHint: game.mission?.workspace }),
        signal: AbortSignal.timeout(8000) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      requestId = null;
      draft = '';
      delete game.mission;
      save();
      location.hash = 'missoes';
      await refresh();
    } catch (error) {
      submitError = error.message || 'Não foi possível enviar a missão.';
    } finally {
      sending = false;
      render(true);
    }
  }

  document.addEventListener('input', event => {
    if (event.target.name !== 'prompt' || !event.target.form?.matches('[data-dispatch]')) return;
    if (draft !== event.target.value) requestId = null;
    draft = event.target.value;
  });
  document.addEventListener('submit', event => {
    if (!event.target.matches('[data-dispatch]')) return;
    event.preventDefault();
    void launch(event.target);
  });
  board.addEventListener('click', async event => {
    const button = event.target.closest('[data-withdraw]');
    if (!button || !operations[0]?.active) return;
    button.disabled = true;
    submitError = '';
    try {
      const result = await fetch('/api/missions/' + operations[0].id + '/cancel', {
        method: 'POST', signal: AbortSignal.timeout(8000)
      });
      if (!result.ok) throw new Error((await result.json()).message);
      await refresh();
    } catch (error) {
      submitError = error.message;
      render(true);
    } finally {
      button.disabled = false;
    }
  });

  return { render, refresh, operations: () => operations };
}
