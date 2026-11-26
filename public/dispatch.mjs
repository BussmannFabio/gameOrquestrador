const states = {
  queued: 'Na fila', preparing: 'Preparando espaço', ready: 'Pronto para o turno',
  launching: 'Chamando agente', dispatched: 'A caminho', working: 'Trabalhando',
  waiting: 'Aguardando no Orca', done: 'Entregue', blocked: 'Precisa de atenção', failed: 'Não iniciou', canceled: 'Retirada da fila'
};

export function displayMissionState(state) {
  return states[state] ?? state;
}

export function attentionNotices(mission) {
  if (mission.canceled) return [];
  if (mission.question) return [{ title: 'O gerente precisa da sua resposta', action: mission.question.text, reason: mission.question.reason }];
  const planning = mission.jobs.find(job => job.role === 'planning' && ['blocked', 'failed'].includes(job.status));
  const visible = mission.managed && mission.active ? ['waiting'] : ['waiting', 'blocked', 'failed'];
  return mission.jobs.filter(job => !job.superseded && visible.includes(job.status) &&
    !(planning && job !== planning && job.status === 'blocked' && !job.path)).map(job => {
    const workspace = job.path?.split(/[\\/]/).filter(Boolean).at(-1);
    if (job.status === 'waiting') return {
      title: job.name + ' está aguardando no Orca',
      action: (workspace ? 'Abra ' + workspace + ' no Orca.' : 'Abra a sessão desse agente no Orca.') +
        ' Confira a pergunta ou autorização pendente e responda na sessão para continuar.',
      context: job.attentionContext
    };
    const action = job.attentionRequest || (job === planning
      ? 'Revise o pedido para incluir o que falta. Se a aprovação só puder acontecer depois das prévias, peça apenas as prévias nesta missão e deixe a execução para depois da aprovação.'
      : workspace
        ? 'Confira a sessão em ' + workspace + ' no Orca. Ao resolver o impedimento, revise o pedido e inicie uma nova missão.'
        : 'Confira a conexão do Orca e as configurações do agente antes de enviar o pedido novamente.');
    return { title: job.name + (job.status === 'failed' ? ' não iniciou' : ' precisa de revisão'),
      action, reason: job.summary || job.detail, context: job.attentionContext };
  });
}

const plannerLabels = { codex: 'Codex', antigravity: 'Gemini' };

export function createDispatch({ game, escape, labels, budgetPanel, budgetSpent, save, renderOffice, getPlanners }) {
  const board = document.querySelector('#mission-content');
  const base = document.querySelector('#office-mission');
  let operations = [];
  let waiting;
  let connectionError = '';
  let submitError = '';
  let draft = game.mission?.acceptance || game.mission?.title || '';
  let answerDraft = '';
  let answering = false;
  let preferredPlanner;
  let sending = false;
  let requestId;
  let signature = '';

  function composer(title) {
    const planners = getPlanners();
    const selected = preferredPlanner ?? planners[0]?.provider;
    return `<section class="panel command-card">
      <h2>${title}</h2>
      <form class="form" data-dispatch>
        <label>O que a equipe precisa fazer?<textarea name="prompt" rows="4" maxlength="4000" required placeholder="Ex. Organize uma equipe de desenvolvimento, marketing e jurídico para revisar a loja.">${escape(draft)}</textarea></label>
        ${planners.length > 1 ? `<label>Planejador<select name="planner">${planners.map(({ provider, model }) =>
          `<option value="${escape(provider)}"${provider === selected ? ' selected' : ''}>${escape(plannerLabels[provider] ?? provider)} · ${escape(model)}</option>`
        ).join('')}</select></label>` : ''}
        <button type="submit" class="button primary"${sending ? ' disabled' : ''}>${sending ? 'Iniciando…' : 'Iniciar missão'}</button>
      </form>
      ${submitError ? `<p class="small error" role="alert">${escape(submitError)}</p>` : ''}
    </section>`;
  }

  function archive() {
    const entries = operations.slice(1);
    if (!entries.length && !game.history.length) return '';
    return `<details class="panel mission-archive"><summary>Histórico do escritório</summary><div class="history">${
      entries.map(item => `<article><h3>${escape(item.title)}</h3><p class="small muted">${item.completed} de ${item.total ?? item.jobs.length} entregas ${item.xp ? '· +' + item.xp + ' XP' : ''}</p>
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
        <div class="job-title"><h3>${escape(job.name)}</h3><span class="pill ${job.superseded ? '' : style}">${escape(job.superseded ? 'Substituído' : displayMissionState(job.status))}</span></div>
        <p class="small muted">${escape(labels[job.provider] ?? job.provider)}${job.model ? ' · ' + escape(job.model) : ''}${path ? ' · ' + escape(path) : ''}</p>
        ${job.detail ? `<p class="small muted">${escape(job.detail)}</p>` : ''}
        ${job.summary ? `<p class="job-result">${escape(job.summary)}</p>` : ''}
        ${job.status === 'done' && job.path && job.role !== 'planning' ? `<details><summary>Pasta da entrega</summary><p class="small wrap">${escape(job.path)}</p></details>` : ''}
        ${job.evidence?.length ? `<details><summary>Evidências da entrega</summary><ul>${job.evidence.map(line => `<li>${escape(line)}</li>`).join('')}</ul></details>` : ''}
      </div>
    </article>`;
  }

  function noticeCard(notice, compact = false) {
    return `<aside class="attention-notice" aria-label="Ação necessária">
      <span class="attention-icon" aria-hidden="true">!</span>
      <div><h3>${escape(notice.title)}</h3><p>${escape(notice.action)}</p>
      ${!compact && notice.reason ? `<details><summary>Motivo informado pelo agente</summary><p>${escape(notice.reason)}</p></details>` : ''}
      ${!compact && notice.context ? `<div class="attention-message"><strong>Última mensagem disponível no Orca</strong><p>${escape(notice.context)}</p></div>` : ''}
      ${compact ? '<a class="attention-link" href="#missoes">Ver detalhes da missão</a>' : ''}</div>
    </aside>`;
  }

  function render(force = false) {
    const mission = operations[0];
    const notices = mission ? attentionNotices(mission) : [];
    const total = mission?.total ?? mission?.jobs.length;
    const next = JSON.stringify([mission, operations.length, connectionError, submitError, sending, answering, getPlanners()]);
    const editing = area => area.contains(document.activeElement) && ['prompt', 'planner', 'answer'].includes(document.activeElement.name);
    if (!force && (next === signature || editing(board) || editing(base))) return;
    signature = next;
    const open = [...board.querySelectorAll('details')].map(element => element.open);
    const banner = mission?.demo ? 'Simulação' : mission?.canceled ? 'Missão encerrada' : mission?.question ? 'Aguardando sua resposta' : mission?.active ? 'Escritório em ação' :
      mission && mission.completed === total ? 'Missão concluída' : notices.length ? 'Missão bloqueada' : 'Missão encerrada';
    const nextMission = mission?.active ? '' : composer(mission ? 'Próxima missão' : 'Comande o escritório');
    const basePanel = mission?.active
      ? `<section class="panel command-card"><p class="eyebrow">Escritório em ação</p><h2 class="wrap">${escape(mission.title)}</h2>
          <p class="small muted">${mission.completed} de ${total} entregas</p>
          <a class="button primary" href="#missoes">Acompanhar missão</a></section>`
      : composer('Comande o escritório');
    base.innerHTML = (notices.length ? noticeCard(notices[0], true) : '') + basePanel;
    board.innerHTML = `
      ${connectionError ? `<p class="empty error">${escape(connectionError)}</p>` : ''}
      ${notices.length ? '' : nextMission}
      ${mission ? `<div class="two-col">
        <section class="panel mission-board">
          <header class="panel-header"><div><p class="eyebrow">${banner}</p><h2 class="wrap">${escape(mission.title)}</h2></div>
            ${mission.xp ? `<span class="pill good">+${mission.xp} XP${mission.medal ? ' · ' + mission.medal : ''}</span>` : ''}</header>
          ${mission.connection ? `<p class="feedback" role="status">${escape(mission.connection)}</p>` : ''}
          ${notices.length ? `<div class="attention-list">${notices.map(notice => noticeCard(notice)).join('')}
            ${!mission.active ? '<button type="button" class="button" data-revise-mission>Usar pedido como rascunho</button>' : ''}</div>` : ''}
          ${mission.question ? `<form class="form mission-answer" data-answer-mission>
            <label>Sua resposta ao gerente<textarea name="answer" rows="3" maxlength="4000" required>${escape(answerDraft)}</textarea></label>
            <div class="actions"><button type="submit" class="button primary"${answering ? ' disabled' : ''}>${answering ? 'Enviando…' : 'Responder ao gerente'}</button>
            <button type="button" class="button quiet" data-withdraw${answering ? ' disabled' : ''}>Encerrar missão</button></div>
          </form>` : ''}
          <div class="mission-progress"><progress max="${total}" value="${mission.completed}" aria-label="Entregas da missão"></progress>
            <p class="small muted">${mission.completed} de ${total} entregas</p></div>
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
      ${notices.length ? nextMission : ''}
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
    const fields = new FormData(form);
    draft = fields.get('prompt').trim();
    const planner = fields.get('planner') ?? undefined;
    if (!draft) return;
    sending = true;
    submitError = '';
    requestId ??= crypto.randomUUID();
    render(true);
    try {
      const response = await fetch('/api/missions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: requestId, prompt: draft, workspaceHint: game.mission?.workspace, planner }),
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

  async function answerManager(form) {
    const mission = operations[0];
    if (!mission?.question || answering) return;
    answerDraft = new FormData(form).get('answer').trim();
    if (!answerDraft) return;
    answering = true;
    submitError = '';
    render(true);
    try {
      const response = await fetch('/api/missions/' + mission.id + '/answer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: mission.question.id, answer: answerDraft }), signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error((await response.json()).message);
      answerDraft = '';
      await refresh();
    } catch (error) {
      submitError = error.message || 'Não foi possível enviar sua resposta.';
    } finally {
      answering = false;
      render(true);
    }
  }

  document.addEventListener('input', event => {
    if (event.target.name === 'answer' && event.target.form?.matches('[data-answer-mission]')) answerDraft = event.target.value;
    if (event.target.name !== 'prompt' || !event.target.form?.matches('[data-dispatch]')) return;
    if (draft !== event.target.value) requestId = null;
    draft = event.target.value;
  });
  document.addEventListener('change', event => {
    if (event.target.name !== 'planner' || !event.target.form?.matches('[data-dispatch]')) return;
    preferredPlanner = event.target.value;
    requestId = null;
    for (const select of document.querySelectorAll('[data-dispatch] select[name="planner"]')) select.value = preferredPlanner;
  });
  document.addEventListener('submit', event => {
    if (event.target.matches('[data-answer-mission]')) {
      event.preventDefault();
      void answerManager(event.target);
      return;
    }
    if (!event.target.matches('[data-dispatch]')) return;
    event.preventDefault();
    void launch(event.target);
  });
  board.addEventListener('click', async event => {
    if (event.target.closest('[data-revise-mission]')) {
      const mission = operations[0];
      if (!mission || mission.active) return;
      draft = mission.prompt;
      requestId = null;
      submitError = '';
      render(true);
      board.querySelector('textarea[name="prompt"]')?.focus();
      return;
    }
    const button = event.target.closest('[data-withdraw]');
    if (!button || !operations[0]?.active || answering) return;
    button.disabled = true;
    submitError = '';
    try {
      const result = await fetch('/api/missions/' + operations[0].id + '/cancel', {
        method: 'POST', signal: AbortSignal.timeout(8000)
      });
      if (!result.ok) throw new Error((await result.json()).message);
      answerDraft = '';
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
