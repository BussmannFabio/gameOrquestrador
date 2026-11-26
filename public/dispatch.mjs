const states = {
  queued: 'Na fila',
  preparing: 'Preparando bancada',
  ready: 'Pronto para iniciar',
  launching: 'Convocando agente',
  dispatched: 'Em despacho',
  working: 'Em atividade',
  waiting: 'Aguardando no Orca',
  done: 'Documentado',
  blocked: 'Requer atenção',
  failed: 'Falhou ao iniciar',
  canceled: 'Cancelado'
};

export function displayMissionState(state) {
  return states[state] ?? state;
}

export function attentionNotices(mission) {
  if (mission.canceled) return [];
  if (mission.question) {
    return [{
      title: 'O Orquestrador precisa da sua definição',
      action: mission.question.text,
      reason: mission.question.reason
    }];
  }
  const planning = mission.jobs.find(job => job.role === 'planning' && ['blocked', 'failed'].includes(job.status));
  const visible = mission.managed && mission.active ? ['waiting'] : ['waiting', 'blocked', 'failed'];
  return mission.jobs.filter(job => !job.superseded && visible.includes(job.status) &&
    !(planning && job !== planning && job.status === 'blocked' && !job.path)).map(job => {
    const workspace = job.path?.split(/[\\/]/).filter(Boolean).at(-1);
    if (job.status === 'waiting') {
      return {
        title: job.name + ' aguarda confirmação no Orca',
        action: (workspace ? 'Abra ' + workspace + ' no Orca.' : 'Abra a sessão desse agente no Orca.') +
          ' Confira a autorização pendente e responda na sessão para prosseguir.',
        context: job.attentionContext
      };
    }
    const action = job.attentionRequest || (job === planning
      ? 'Revise o pedido para incluir o que falta. Se a aprovação só puder acontecer depois das prévias, peça apenas as prévias nesta etapa e deixe a execução para depois da aprovação.'
      : workspace
        ? 'Confira os detalhes registrados por ' + job.name + ' ou ajuste o escopo e inicie uma nova demanda.'
        : 'Confira a conexão do Orca e o saldo dos modelos antes de reenviar.');
    return {
      title: job.name + (job.status === 'failed' ? ' não iniciou' : ' precisa de revisão'),
      action,
      reason: job.summary || job.detail,
      context: job.attentionContext
    };
  });
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function readFileAsAttachment(file) {
  return new Promise((resolve, reject) => {
    if (file.size > 25 * 1024 * 1024) {
      reject(new Error(`O arquivo "${file.name}" excede o limite de 25 MB.`));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Não foi possível ler "${file.name}".`));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const isImg = /^image\//i.test(file.type) || /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(file.name);
      resolve({
        localId: crypto.randomUUID(),
        name: file.name || 'anexo',
        type: file.type || 'application/octet-stream',
        size: file.size,
        isImage: isImg,
        previewUrl: isImg ? dataUrl : '',
        dataBase64: dataUrl
      });
    };
    reader.readAsDataURL(file);
  });
}

export function createDispatch({
  game, escape, labels, budgetPanel, budgetSpent, save, renderOffice, getPlanners, getProjects, onOpenDoc, onActivity = () => {}
}) {
  const board = document.querySelector('#mission-content');
  const base = document.querySelector('#office-mission');
  let operations = [];
  let waiting;
  let connectionError = '';
  let submitError = '';
  let draft = game.mission?.acceptance || game.mission?.title || '';
  let selectedProjectId = '';
  let draftAttachments = [];
  let answerDraft = '';
  let answerAttachments = [];
  let answering = false;
  let preferredPlanner;
  let sending = false;
  let requestId;
  let signature = '';

  function quotaBadgeText(planner) {
    const parts = [];
    if (planner.fiveHour) parts.push(`5h: ${planner.fiveHour.remaining}%`);
    if (planner.weekly) parts.push(`Semanal: ${planner.weekly.remaining}%`);
    if (!parts.length) return planner.available ? 'Disponível' : (planner.unavailableReason || 'Indisponível');
    return parts.join(' · ');
  }

  function renderOrchestratorSelector(planners) {
    if (!planners.length) return '';
    const available = planners.filter(item => item.available !== false);
    const activeChoice = available.some(p => p.provider === preferredPlanner)
      ? preferredPlanner
      : available[0]?.provider;

    return `<div class="orchestrator-picker">
      <div class="picker-head">
        <span class="picker-label">Orquestrador Fixo (saldo 5h + semanal)</span>
        ${available.length === 1 && planners.length > 1
          ? `<span class="small muted">Seleção automática pelo saldo disponível</span>`
          : ''}
      </div>
      <div class="orchestrator-cards">
        ${planners.map(item => {
          const isOk = item.available !== false;
          const isSelected = isOk && item.provider === activeChoice;
          const title = item.label || (item.provider === 'codex' ? 'Sol 6.2' : 'Carbon');
          return `<label class="orch-card ${isSelected ? 'selected' : ''} ${!isOk ? 'disabled' : ''}">
            <input type="radio" name="planner" value="${escape(item.provider)}"
              ${isSelected ? 'checked' : ''} ${!isOk ? 'disabled' : ''}>
            <div class="orch-card-top">
              <strong>${escape(title)}</strong>
              <span class="pill ${isOk ? 'good' : 'warn'}">${isOk ? 'Ativo' : 'Sem saldo'}</span>
            </div>
            <span class="orch-meta">${escape(isOk ? quotaBadgeText(item) : (item.unavailableReason || quotaBadgeText(item)))}</span>
          </label>`;
        }).join('')}
      </div>
    </div>`;
  }

  function renderProjectSelect() {
    const projects = getProjects ? getProjects() : [];
    if (!projects.length) return '';
    const activeList = projects.filter(p => p.category === 'active');
    const labList = projects.filter(p => p.category !== 'active');
    return `<label>Projeto ValeMind vinculado
      <select name="projectId">
        <option value=""${!selectedProjectId ? ' selected' : ''}>Identificar automaticamente pelo pedido</option>
        ${activeList.length ? `<optgroup label="Portfólio Ativo">${activeList.map(p =>
          `<option value="${escape(p.id)}"${p.id === selectedProjectId ? ' selected' : ''}>${escape(p.name)}</option>`
        ).join('')}</optgroup>` : ''}
        ${labList.length ? `<optgroup label="Laboratório">${labList.map(p =>
          `<option value="${escape(p.id)}"${p.id === selectedProjectId ? ' selected' : ''}>${escape(p.name)}</option>`
        ).join('')}</optgroup>` : ''}
      </select>
    </label>`;
  }

  function renderAttachmentZone(list, targetKind) {
    return `<div class="attachment-zone" data-dropzone="${targetKind}">
      <div class="attachment-bar">
        <label class="button quiet btn-attach">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
          Anexar imagens ou arquivos
          <input type="file" multiple data-file-input="${targetKind}" hidden>
        </label>
        <span class="small muted">Arraste arquivos, clique ao lado ou cole prints com Ctrl+V</span>
      </div>
      ${list.length ? `<div class="attachment-list">${list.map(att => `
        <div class="attachment-chip">
          ${att.isImage && att.previewUrl ? `<img src="${att.previewUrl}" alt="" class="attachment-thumb">` : `<span class="attachment-ext">${escape(att.name.split('.').pop()?.slice(0, 4).toUpperCase() || 'ARQ')}</span>`}
          <div class="attachment-info">
            <strong title="${escape(att.name)}">${escape(att.name)}</strong>
            <small>${formatBytes(att.size)}</small>
          </div>
          <button type="button" class="attachment-remove" data-remove-attachment="${escape(att.localId)}" data-target-kind="${targetKind}" aria-label="Remover anexo">×</button>
        </div>`).join('')}</div>` : ''}
    </div>`;
  }

  function renderSavedAttachments(attachments) {
    if (!attachments?.length) return '';
    return `<div class="saved-attachments">
      <span class="small muted">Anexos enviados no plano (${attachments.length}):</span>
      <div class="attachment-list">
        ${attachments.map(att => `<a class="attachment-chip link" href="${escape(att.url)}" target="_blank" rel="noopener">
          ${att.isImage ? `<img src="${escape(att.url)}" alt="${escape(att.name)}" class="attachment-thumb">` : `<span class="attachment-ext">${escape(att.name.split('.').pop()?.slice(0, 4).toUpperCase() || 'ARQ')}</span>`}
          <div class="attachment-info">
            <strong>${escape(att.name)}</strong>
            <small>${formatBytes(att.size)}</small>
          </div>
        </a>`).join('')}
      </div>
    </div>`;
  }

  function composer(title, compact = false) {
    const planners = getPlanners();
    const anyAvailable = !planners.length || planners.some(p => p.available !== false);
    return `<section class="panel command-card">
      <div class="panel-header compact-head">
        <div>
          <p class="eyebrow">Novo Plano de Trabalho</p>
          <h2>${title}</h2>
        </div>
      </div>
      <form class="form" data-dispatch>
        ${renderProjectSelect()}
        <label>Briefing e objetivo para o Orquestrador
          <textarea name="prompt" rows="${compact ? 3 : 4}" maxlength="4000" data-paste-target="draft"
            placeholder="Descreva a entrega desejada. O Orquestrador analisará o pedido (e quaisquer imagens/arquivos anexados), convocará estagiários temporários por área e salvará a documentação final.">${escape(draft)}</textarea>
        </label>
        ${renderAttachmentZone(draftAttachments, 'draft')}
        ${renderOrchestratorSelector(planners)}
        <div class="actions">
          <button type="submit" class="button primary"${sending || !anyAvailable ? ' disabled' : ''}>
            ${sending ? 'Despachando plano…' : 'Enviar ao Orquestrador'}
          </button>
        </div>
      </form>
      ${submitError ? `<p class="small error" role="alert">${escape(submitError)}</p>` : ''}
    </section>`;
  }

  function archive() {
    const entries = operations.slice(1);
    if (!entries.length && !game.history.length) return '';
    return `<details class="panel mission-archive"><summary>Histórico de Operações & Documentações</summary><div class="history">${
      entries.map(item => `<article>
        <div class="job-title">
          <h3>${escape(item.title)}</h3>
          ${item.projectName ? `<span class="pill">${escape(item.projectName)}</span>` : ''}
        </div>
        <p class="small muted">${item.completed} de ${item.total ?? item.jobs.length} entregas concluídas ${item.xp ? '· +' + item.xp + ' XP' : ''}</p>
        ${renderSavedAttachments(item.attachments)}
        <details><summary>Ver relatórios e documentações salvas</summary><div class="job-list">${item.jobs.map(jobCard).join('')}</div></details>
      </article>`).join('')
    }${game.history.map(item => `<article><h3>${escape(item.title)}</h3><p class="small muted">${escape(item.medal)}</p>
      ${item.evidence?.length ? `<details><summary>Ver evidências</summary><ul>${item.evidence.map(line => `<li>${escape(line)}</li>`).join('')}</ul></details>` : ''}</article>`).join('')}</div></details>`;
  }

  function jobCard(job) {
    const style = { done: 'good', waiting: 'warn', blocked: 'warn', failed: 'warn', working: 'good' }[job.status] ?? '';
    const modelLabel = job.model || labels[job.provider] || job.provider;
    const lifecycleBadge = job.intern && job.discarded
      ? `<span class="pill subtle">Estagiário dispensado · Doc salva</span>`
      : job.intern
        ? `<span class="pill subtle">Estagiário temporário</span>`
        : `<span class="pill subtle">Equipe fixa</span>`;
    return `<article class="job-card role-${escape(job.office)}">
      <i class="agent-icon" aria-hidden="true"></i>
      <div class="job-body">
        <div class="job-title">
          <h3>${escape(job.name)}</h3>
          <span class="pill ${job.superseded ? '' : style}">${escape(job.superseded ? 'Substituído' : displayMissionState(job.status))}</span>
          ${lifecycleBadge}
        </div>
        <p class="small muted">${escape(labels[job.provider] ?? job.provider)}${modelLabel ? ' · ' + escape(modelLabel) : ''}</p>
        ${job.detail ? `<p class="small muted">${escape(job.detail)}</p>` : ''}
        ${job.summary ? `<p class="job-result">${escape(job.summary)}</p>` : ''}
        <div class="actions job-actions">
          ${job.docId ? `<button type="button" class="button quiet btn-sm" data-open-doc="${escape(job.docId)}">Ler documentação salva</button>` : ''}
        </div>
        ${job.evidence?.length ? `<details><summary>Evidências registradas</summary><ul>${job.evidence.map(line => `<li>${escape(line)}</li>`).join('')}</ul></details>` : ''}
      </div>
    </article>`;
  }

  function noticeCard(notice, compact = false) {
    return `<aside class="attention-notice" aria-label="Ação necessária">
      <span class="attention-icon" aria-hidden="true">!</span>
      <div><h3>${escape(notice.title)}</h3><p>${escape(notice.action)}</p>
      ${!compact && notice.reason ? `<details><summary>Contexto informado</summary><p>${escape(notice.reason)}</p></details>` : ''}
      ${!compact && notice.context ? `<div class="attention-message"><strong>Última mensagem no Orca</strong><p>${escape(notice.context)}</p></div>` : ''}
      ${compact ? '<a class="attention-link" href="#missoes">Responder na aba Operações →</a>' : ''}</div>
    </aside>`;
  }

  function render(force = false) {
    const mission = operations[0];
    const notices = mission ? attentionNotices(mission) : [];
    const tokens = mission ? budgetSpent(mission.usage) : 0;
    const total = mission?.total ?? mission?.jobs.length;
    const next = JSON.stringify([
      mission, operations.length, connectionError, submitError, sending, answering,
      getPlanners(), selectedProjectId, draftAttachments.length, answerAttachments.length
    ]);
    const editing = area => area?.contains(document.activeElement) &&
      ['prompt', 'planner', 'context', 'answer', 'projectId'].includes(document.activeElement.name);
    if (!force && (next === signature || editing(board) || editing(base))) return;
    signature = next;
    const open = [...board.querySelectorAll('details')].map(element => element.open);
    const banner = mission?.stopReason || (mission?.demo ? 'Simulação' : mission?.canceled ? 'Demanda encerrada' : mission?.question ? 'Aguardando sua definição' : mission?.active ? 'Equipe em operação' :
      mission && mission.completed === total ? 'Entrega documentada' : notices.length ? 'Demanda aguardando revisão' : 'Operação concluída');
    const nextMission = mission?.active ? '' : composer(mission ? 'Nova demanda para a equipe' : 'Iniciar novo plano na ValeMind');
    const basePanel = mission?.active
      ? `<section class="panel command-card">
          <p class="eyebrow">Operação em andamento</p>
          <h2 class="wrap">${escape(mission.title)}</h2>
          ${mission.projectName ? `<span class="pill">${escape(mission.projectName)}</span>` : ''}
          <p class="small muted">${mission.completed} de ${total} entregas concluídas</p>
          <a class="button primary" href="#missoes">Acompanhar operação</a>
        </section>`
      : composer('Despachar demanda', true);
    base.innerHTML = basePanel;
    board.innerHTML = `
      ${connectionError ? `<p class="empty error">${escape(connectionError)}</p>` : ''}
      ${notices.length ? '' : nextMission}
      ${mission ? `<div class="operation-layout">
        <section class="panel mission-board">
          <header class="panel-header">
            <div>
              <p class="eyebrow">${banner}${mission.projectName ? ' · ' + escape(mission.projectName) : ''}</p>
              <h2 class="wrap">${escape(mission.title)}</h2>
            </div>
            ${mission.xp ? `<span class="pill good">+${mission.xp} XP${mission.medal ? ' · ' + mission.medal : ''}</span>` : ''}
          </header>
          <div class="operation-controls">
            <div class="operation-meter"><strong>Meta de tokens</strong><span>${escape(budgetSpent(mission.usage).toLocaleString('pt-BR'))} / ${mission.budget.toLocaleString('pt-BR')}</span><progress max="${mission.budget}" value="${tokens}"></progress>${mission.active && tokens >= mission.budget * 0.8 ? `<small class="token-notice">${tokens >= mission.budget ? "Meta ultrapassada" : "Perto da meta"}. A operação continua.</small>` : ""}</div>
            ${mission.active ? `<button type="button" class="button stop-operation" data-withdraw>${mission.stopRequested ? 'Confirmar parada no Orca' : 'Parar operação'}</button>
            <form data-context class="context-entry"><label for="operation-context">Adicionar contexto</label><textarea id="operation-context" name="context" required maxlength="2000" rows="2" placeholder="Oriente a equipe durante a execução"></textarea><button class="button primary">Enviar contexto</button></form>` : ''}
            ${mission.contextNotes?.length ? `<details><summary>Contexto enviado (${mission.contextNotes.length})</summary>${mission.contextNotes.map(note => '<p>' + escape(note) + '</p>').join('')}</details>` : ''}
          </div>
          ${mission.connection ? `<p class="feedback" role="status">${escape(mission.connection)}</p>` : ''}
          ${notices.length ? `<div class="attention-list">${notices.map(notice => noticeCard(notice)).join('')}
            ${!mission.active ? '<button type="button" class="button" data-revise-mission>Reaproveitar briefing como rascunho</button>' : ''}</div>` : ''}
          ${mission.question ? `<form class="form mission-answer" data-answer-mission>
            <label>Sua resposta ao Orquestrador
              <textarea name="answer" rows="3" maxlength="4000" data-paste-target="answer" placeholder="Responda às questões ou anexe referências visuais / arquivos complementares…">${escape(answerDraft)}</textarea>
            </label>
            ${renderAttachmentZone(answerAttachments, 'answer')}
            <div class="actions">
              <button type="submit" class="button primary"${answering ? ' disabled' : ''}>${answering ? 'Enviando…' : 'Enviar ao Orquestrador'}</button>
              <button type="button" class="button quiet" data-withdraw${answering ? ' disabled' : ''}>Encerrar demanda</button>
            </div>
          </form>` : ''}
          ${renderSavedAttachments(mission.attachments)}
          <div class="mission-progress">
            <progress max="${total}" value="${mission.completed}" aria-label="Entregas da operação"></progress>
            <p class="small muted">${mission.completed} de ${total} etapas documentadas</p>
          </div>
          <div class="job-list">${mission.jobs.map(jobCard).join('')}</div>
          <details class="mission-prompt"><summary>Ver briefing original</summary><p>${escape(mission.prompt)}</p></details>
        </section>
        <div class="stack">

          <a class="button" href="#base">Ver escritório ValeMind</a>
          ${mission.projectId ? `<a class="button quiet" href="#projetos">Ver pasta do projeto</a>` : ''}

          ${mission.active && submitError ? `<p class="small error" role="alert">${escape(submitError)}</p>` : ''}
        </div>
      </div>` : ''}
      ${notices.length ? nextMission : ''}
      ${archive()}`;
    [...board.querySelectorAll('details')].forEach((element, i) => { element.open = Boolean(open[i]); });
  }

  async function addFiles(fileList, targetKind) {
    const files = [...(fileList ?? [])];
    if (!files.length) return;
    submitError = '';
    try {
      const current = targetKind === 'answer' ? answerAttachments : draftAttachments;
      if (current.length + files.length > 15) {
        throw new Error('Limite de 15 arquivos anexados por envio.');
      }
      const loaded = await Promise.all(files.map(readFileAsAttachment));
      if (targetKind === 'answer') answerAttachments = [...answerAttachments, ...loaded];
      else draftAttachments = [...draftAttachments, ...loaded];
      requestId = null;
    } catch (error) {
      submitError = error.message || 'Falha ao anexar arquivo.';
    }
    render(true);
  }

  function refresh() {
    waiting ??= (async () => {
      try {
        const response = await fetch('/api/missions', { signal: AbortSignal.timeout(25_000) });
        if (!response.ok) throw new Error();
        operations = await response.json();
        connectionError = '';
        onActivity(operations);
      } catch {
        connectionError = 'O painel perdeu a conexão com o servidor local da ValeMind.';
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
    draft = (fields.get('prompt') || '').toString().trim();
    const planner = fields.get('planner') ? fields.get('planner').toString() : undefined;
    const projectId = (fields.get('projectId') || '').toString();
    selectedProjectId = projectId;
    if (!draft && !draftAttachments.length) return;
    sending = true;
    submitError = '';
    requestId ??= crypto.randomUUID();
    render(true);
    try {
      const projects = getProjects ? getProjects() : [];
      const linkedProj = projects.find(p => p.id === projectId);
      const workspaceHint = linkedProj?.repoPath || game.mission?.workspace || '';
      const payloadAttachments = draftAttachments.map(({ name, type, dataBase64 }) => ({ name, type, dataBase64 }));

      const response = await fetch('/api/missions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: requestId,
          prompt: draft,
          projectId: projectId || undefined,
          workspaceHint,
          planner,
          attachments: payloadAttachments
        }),
        signal: AbortSignal.timeout(25_000)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      requestId = null;
      draft = '';
      draftAttachments = [];
      delete game.mission;
      save();
      location.hash = 'missoes';
      await refresh();
    } catch (error) {
      submitError = error.message || 'Não foi possível enviar a demanda.';
    } finally {
      sending = false;
      render(true);
    }
  }

  async function answerManager(form) {
    const mission = operations[0];
    if (!mission?.question || answering) return;
    answerDraft = (new FormData(form).get('answer') || '').toString().trim();
    if (!answerDraft && !answerAttachments.length) return;
    answering = true;
    submitError = '';
    render(true);
    try {
      const payloadAttachments = answerAttachments.map(({ name, type, dataBase64 }) => ({ name, type, dataBase64 }));
      const response = await fetch('/api/missions/' + mission.id + '/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: mission.question.id,
          answer: answerDraft,
          attachments: payloadAttachments
        }),
        signal: AbortSignal.timeout(25_000)
      });
      if (!response.ok) throw new Error((await response.json()).message);
      answerDraft = '';
      answerAttachments = [];
      await refresh();
    } catch (error) {
      submitError = error.message || 'Não foi possível enviar sua resposta.';
    } finally {
      answering = false;
      render(true);
    }
  }

  document.addEventListener('input', event => {
    if (event.target.name === 'answer' && event.target.form?.matches('[data-answer-mission]')) {
      answerDraft = event.target.value;
    }
    if (event.target.name === 'prompt' && event.target.form?.matches('[data-dispatch]')) {
      if (draft !== event.target.value) requestId = null;
      draft = event.target.value;
    }
  });

  document.addEventListener('change', event => {
    const fileInput = event.target.closest('[data-file-input]');
    if (fileInput) {
      void addFiles(fileInput.files, fileInput.dataset.fileInput);
      fileInput.value = '';
      return;
    }
    if (event.target.name === 'projectId' && event.target.form?.matches('[data-dispatch]')) {
      selectedProjectId = event.target.value;
      requestId = null;
      return;
    }
    if (event.target.name === 'planner' && event.target.form?.matches('[data-dispatch]')) {
      preferredPlanner = event.target.value;
      requestId = null;
      render(true);
    }
  });

  document.addEventListener('paste', event => {
    const target = event.target.closest('[data-paste-target]');
    if (!target) return;
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) {
      event.preventDefault();
      void addFiles(files, target.dataset.pasteTarget);
    }
  });

  document.addEventListener('dragover', event => {
    const zone = event.target.closest('[data-dropzone]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.add('dragover');
  });

  document.addEventListener('dragleave', event => {
    const zone = event.target.closest('[data-dropzone]');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('dragover');
  });

  document.addEventListener('drop', event => {
    const zone = event.target.closest('[data-dropzone]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.remove('dragover');
    if (event.dataTransfer?.files?.length) {
      void addFiles(event.dataTransfer.files, zone.dataset.dropzone);
    }
  });

  document.addEventListener('click', event => {
    const rmBtn = event.target.closest('[data-remove-attachment]');
    if (rmBtn) {
      const id = rmBtn.dataset.removeAttachment;
      if (rmBtn.dataset.targetKind === 'answer') {
        answerAttachments = answerAttachments.filter(a => a.localId !== id);
      } else {
        draftAttachments = draftAttachments.filter(a => a.localId !== id);
      }
      render(true);
      return;
    }
    const docBtn = event.target.closest('[data-open-doc]');
    if (docBtn && onOpenDoc) {
      void onOpenDoc(docBtn.dataset.openDoc);
    }
  });

  document.addEventListener('submit', async event => {
    if (event.target.matches('[data-context]')) {
      event.preventDefault();
      const form = event.target;
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        const response = await fetch('/api/missions/' + operations[0].id + '/context', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({text:form.elements.context.value})});
        if (!response.ok) throw new Error((await response.json()).message);
        form.reset();
        await refresh();
        render(true);
      } catch (error) {
        button.textContent = error.message;
      } finally { button.disabled = false; }
      return;
    }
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
      selectedProjectId = mission.projectId || '';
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
        method: 'POST',
        signal: AbortSignal.timeout(8000)
      });
      if (!result.ok) throw new Error((await result.json()).message);
      answerDraft = '';
      answerAttachments = [];
      await refresh();
    } catch (error) {
      submitError = error.message;
      render(true);
    } finally {
      button.disabled = false;
    }
  });

  function prefillForProject(projectId, starterPrompt = '', append = false) {
    selectedProjectId = projectId || '';
    if (starterPrompt && (!draft || append)) draft = [draft, starterPrompt].filter(Boolean).join('\n\n').slice(0, 4000);
    requestId = null;
    location.hash = 'missoes';
    render(true);
    setTimeout(() => board.querySelector('textarea[name="prompt"]')?.focus(), 50);
  }

  return { render, refresh, operations: () => operations, prefillForProject };
}
