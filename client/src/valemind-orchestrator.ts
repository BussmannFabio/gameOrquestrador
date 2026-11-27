import {
  dispatchEfforts,
  dispatchModelChoice,
  dispatchModels,
  dispatchProviderLabels,
  supportedDispatchEfforts,
  type DispatchEffort,
  type DispatchEngineConfig,
  type DispatchProvider,
} from '../../shared/valemind-dispatch';
import {
  buildOrchestratorPrompt,
  buildOwnerDirectPrompt,
  planOrchestratedTask,
  type OrchestrationPlan,
  type OrchestrationScope,
  type TaskCriticalityInput,
} from '../../shared/valemind-orchestrator';
import { initialProjects, type ValeMindProject } from '../../shared/valemind-projects';
import { AttachmentPicker, encodeAttachments } from './valemind-attachments';
import { formatEngineBadge, loadAgentEngine, saveAgentEngine, type TeamConversations } from './valemind-teams';

export interface OrchestratorPanelHandle {
  panel: HTMLDialogElement;
  open: (initialTask?: string) => void;
}

export function createOrchestratorPanel(conversations: TeamConversations): OrchestratorPanelHandle {
  const panel = document.createElement('dialog');
  panel.className = 'vm-projects vm-orchestrator-dialog';
  panel.setAttribute('aria-labelledby', 'vm-orch-title');
  panel.innerHTML = `
    <header class="vm-orch-header">
      <div>
        <h1 id="vm-orch-title">⚡ Bot Orquestrador Geral</h1>
        <p class="vm-orch-subtitle">Prompt rápido estilo Orca: cria o plano e define o responsável por criticidade e área (projetos ou PC local).</p>
      </div>
      <div class="vm-orch-header-actions">
        <button type="button" class="vm-btn-secondary" data-open-active hidden>Abrir chat ativo</button>
        <form method="dialog"><button>Fechar</button></form>
      </div>
    </header>
    <form class="vm-dispatch vm-orch-form">
      <div class="vm-engine-grid">
        <label>Escopo / Destino
          <select name="scope"></select>
        </label>
        <label>Criticidade
          <select name="criticality">
            <option value="auto">Auto (detectar pelo prompt)</option>
            <option value="low">Baixa · rotina / econômico</option>
            <option value="medium">Média · entrega padrão</option>
            <option value="high">Alta · atenção / revisão</option>
            <option value="critical">Crítica · aprovação obrigatória</option>
          </select>
        </label>
        <label>Execução
          <select name="executionMode">
            <option value="auto">Automático (Orca → Direto)</option>
            <option value="direct">Direto no escritório (ao vivo)</option>
            <option value="orca">Somente Orca</option>
          </select>
        </label>
      </div>
      <label data-pc-folder-wrap hidden>Pasta no PC (opcional)
        <input name="pcFolder" maxlength="260" placeholder="Ex.: C:\\Users\\Pichau\\Desktop (vazio = pasta do usuário)" />
      </label>
      <label>Pedido para o Orquestrador
        <textarea name="task" rows="4" maxlength="12000" placeholder="Ex.: Organizar os PDFs da pasta Downloads no PC, ou revisar o checkout do Real Mercado antes do deploy... (Ctrl+Enter envia · Ctrl+V cola prints)"></textarea>
      </label>
      <div data-attachment-picker></div>

      <section class="vm-orch-preview" aria-live="polite" data-plan-preview>
        <div class="vm-orch-preview__head">
          <strong>Plano e responsável sugeridos</strong>
          <div class="vm-orch-pills" data-plan-pills></div>
        </div>
        <div class="vm-orch-owner" data-plan-owner></div>
        <ol class="vm-orch-steps" data-plan-steps></ol>
        <p class="vm-orch-approval" data-plan-approval hidden>⚠️ Criticidade/área sensível: o bot pedirá validação humana antes de ações destrutivas ou de produção.</p>
      </section>

      <details class="vm-orch-engine-details">
        <summary>Motor do Bot Orquestrador: <span data-orch-engine-summary></span></summary>
        <div class="vm-engine-grid">
          <label>Motor (Provedor)
            <select name="provider">
              <option value="antigravity">${dispatchProviderLabels.antigravity}</option>
              <option value="codex">${dispatchProviderLabels.codex}</option>
              <option value="gemini">${dispatchProviderLabels.gemini}</option>
            </select>
          </label>
          <label>Modelo<select name="model"></select></label>
          <label>Esforço<select name="effort"></select></label>
        </div>
        <label class="vm-checkbox">
          <input type="checkbox" name="saveEngine" />
          <span>Salvar como motor padrão do Orquestrador geral</span>
        </label>
      </details>

      <div class="vm-dispatch-footer">
        <button type="submit" data-submit-orch>⚡ Enviar ao Orquestrador</button>
        <button type="button" class="vm-btn-secondary" data-submit-direct>Delegar direto ao responsável</button>
      </div>
      <p role="status" class="vm-status"></p>
    </form>`;

  const form = panel.querySelector<HTMLFormElement>('.vm-orch-form')!;
  const scopeSelect = form.elements.namedItem('scope') as HTMLSelectElement;
  const criticalitySelect = form.elements.namedItem('criticality') as HTMLSelectElement;
  const executionSelect = form.elements.namedItem('executionMode') as HTMLSelectElement;
  const pcFolderWrap = panel.querySelector<HTMLElement>('[data-pc-folder-wrap]')!;
  const pcFolderInput = form.elements.namedItem('pcFolder') as HTMLInputElement;
  const taskInput = form.elements.namedItem('task') as HTMLTextAreaElement;
  const providerSelect = form.elements.namedItem('provider') as HTMLSelectElement;
  const modelSelect = form.elements.namedItem('model') as HTMLSelectElement;
  const effortSelect = form.elements.namedItem('effort') as HTMLSelectElement;
  const saveEngineBox = form.elements.namedItem('saveEngine') as HTMLInputElement;
  const engineSummary = panel.querySelector<HTMLElement>('[data-orch-engine-summary]')!;
  const planPills = panel.querySelector<HTMLElement>('[data-plan-pills]')!;
  const planOwner = panel.querySelector<HTMLElement>('[data-plan-owner]')!;
  const planSteps = panel.querySelector<HTMLOListElement>('[data-plan-steps]')!;
  const planApproval = panel.querySelector<HTMLElement>('[data-plan-approval]')!;
  const openActiveBtn = panel.querySelector<HTMLButtonElement>('[data-open-active]')!;
  const submitOrchBtn = panel.querySelector<HTMLButtonElement>('[data-submit-orch]')!;
  const submitDirectBtn = panel.querySelector<HTMLButtonElement>('[data-submit-direct]')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;

  const picker = new AttachmentPicker(taskInput, (error) => { status.textContent = error; });
  panel.querySelector('[data-attachment-picker]')!.replaceWith(picker.el);

  let projects: ValeMindProject[] = initialProjects.map((p) => ({ ...p }));
  let currentPlan: OrchestrationPlan = planOrchestratedTask(
    { task: '', scope: 'auto', criticality: 'auto' },
    projects,
  );

  function populateScopes() {
    const prev = scopeSelect.value || 'auto';
    scopeSelect.replaceChildren(
      new Option('Auto (Orquestrador escolhe o projeto ou PC)', 'auto'),
      new Option('🖥️ PC local / Sistema operacional', 'pc'),
      ...projects.map((p) => new Option(`📁 ${p.name}${p.category === 'lab' ? ' (Lab)' : ''}`, p.id)),
    );
    if ([...scopeSelect.options].some((o) => o.value === prev)) scopeSelect.value = prev;
    else scopeSelect.value = 'auto';
    pcFolderWrap.hidden = scopeSelect.value !== 'pc';
  }

  function refreshActiveSessionButton() {
    const sessions = conversations.sessions('vale-mind', 'Orquestrador geral');
    openActiveBtn.hidden = sessions.length === 0;
    openActiveBtn.onclick = () => {
      if (!sessions[0]) return;
      panel.close();
      conversations.open(sessions[0].id);
    };
  }

  function selectedProvider(): DispatchProvider {
    return providerSelect.value as DispatchProvider;
  }

  function currentEngineConfig(): DispatchEngineConfig {
    return {
      provider: selectedProvider(),
      model: modelSelect.value,
      effort: (effortSelect.disabled ? '' : effortSelect.value) as DispatchEffort | '',
    };
  }

  function updateEngineSummary() {
    engineSummary.textContent = formatEngineBadge(currentEngineConfig());
  }

  function populateEfforts(preferred?: string) {
    const supported = supportedDispatchEfforts(selectedProvider(), modelSelect.value);
    const prev = preferred ?? effortSelect.value;
    effortSelect.replaceChildren(
      new Option('Padrão do modelo', ''),
      ...dispatchEfforts
        .filter((opt) => supported.includes(opt.value))
        .map(({ label, value }) => new Option(label, value)),
    );
    effortSelect.disabled = supported.length === 0;
    effortSelect.value = supported.includes(prev as DispatchEffort) ? prev : '';
    updateEngineSummary();
  }

  function populateModels(preferredModel?: string, preferredEffort?: string) {
    const entries = dispatchModels[selectedProvider()];
    modelSelect.replaceChildren(
      new Option('Padrão do provedor', ''),
      ...entries.map(([id, label]) => new Option(label, id)),
    );
    if (preferredModel && entries.some(([id]) => id === preferredModel)) {
      modelSelect.value = preferredModel;
    } else if (entries.length > 0 && preferredModel === undefined) {
      modelSelect.value = entries[0][0];
    } else {
      modelSelect.value = '';
    }
    populateEfforts(preferredEffort);
  }

  function renderPlanPreview() {
    currentPlan = planOrchestratedTask(
      {
        task: taskInput.value,
        scope: scopeSelect.value as OrchestrationScope,
        criticality: criticalitySelect.value as TaskCriticalityInput,
        pcFolder: pcFolderInput.value,
      },
      projects,
    );

    planPills.replaceChildren();
    const pills: Array<{ text: string; cls: string }> = [
      { text: currentPlan.scope === 'pc' ? '🖥️ PC local' : `📁 ${currentPlan.scopeLabel}`, cls: 'vm-orch-pill' },
      { text: `Criticidade: ${currentPlan.criticalityLabel}`, cls: `vm-orch-pill is-crit-${currentPlan.criticality}` },
      { text: currentPlan.area, cls: 'vm-orch-pill' },
    ];
    for (const item of pills) {
      const span = document.createElement('span');
      span.className = item.cls;
      span.textContent = item.text;
      planPills.append(span);
    }

    planOwner.replaceChildren();
    const ownerLine = document.createElement('div');
    ownerLine.className = 'vm-orch-owner__line';
    const ownerStrong = document.createElement('strong');
    ownerStrong.textContent = `Responsável: ${currentPlan.owner.projectName} · ${currentPlan.owner.roleName}`;
    const ownerBadge = document.createElement('span');
    ownerBadge.className = 'vm-engine-badge';
    ownerBadge.dataset.provider = currentPlan.owner.engine.provider;
    ownerBadge.textContent = formatEngineBadge(currentPlan.owner.engine);
    ownerLine.append(ownerStrong, ownerBadge);

    const ownerReason = document.createElement('small');
    ownerReason.className = 'vm-team-media';
    ownerReason.textContent = currentPlan.owner.reason;
    planOwner.append(ownerLine, ownerReason);

    planSteps.replaceChildren();
    for (const step of currentPlan.steps) {
      const li = document.createElement('li');
      li.textContent = step;
      planSteps.append(li);
    }

    planApproval.hidden = !currentPlan.requiresHumanApproval;
    submitDirectBtn.textContent = `Delegar direto → ${currentPlan.owner.roleName}`;
  }

  function openAgentWhenReady(agentId: string) {
    let attempts = 0;
    const tryOpen = () => {
      if (conversations.open(agentId)) return;
      if (++attempts < 20) setTimeout(tryOpen, 250);
    };
    setTimeout(tryOpen, 200);
  }

  async function syncProjects() {
    try {
      const res = await fetch('/api/valemind/projects');
      if (!res.ok) return;
      const data = await res.json() as { projects?: ValeMindProject[] };
      if (Array.isArray(data.projects) && data.projects.length) {
        projects = data.projects;
        populateScopes();
        renderPlanPreview();
      }
    } catch {
      // Usa lista local se o servidor não responder.
    }
  }

  async function dispatch(targetMode: 'orchestrator' | 'direct-owner') {
    if (submitOrchBtn.disabled) return;
    const task = taskInput.value.trim();
    const files = picker.selection;
    if (!task && !files.length) {
      status.textContent = 'Descreva a tarefa ou anexe um arquivo para o Orquestrador.';
      taskInput.focus();
      return;
    }

    renderPlanPreview();
    const request = {
      task,
      scope: scopeSelect.value as OrchestrationScope,
      criticality: criticalitySelect.value as TaskCriticalityInput,
      pcFolder: pcFolderInput.value.trim() || undefined,
    };

    const isDirectOwner = targetMode === 'direct-owner';
    const engine = isDirectOwner ? currentPlan.owner.engine : currentEngineConfig();
    const choice = dispatchModelChoice(engine.provider, engine.model, engine.effort);
    if ('error' in choice) {
      status.textContent = choice.error;
      return;
    }

    if (!isDirectOwner && saveEngineBox.checked) {
      saveAgentEngine('vale-mind', 'Orquestrador geral', engine);
    }

    const dispatchProject = isDirectOwner ? currentPlan.owner.projectId : 'vale-mind';
    const linkedProject = currentPlan.scope !== 'pc' && currentPlan.scope !== dispatchProject
      ? currentPlan.scope
      : undefined;
    const promptText = isDirectOwner
      ? buildOwnerDirectPrompt(request, currentPlan, projects)
      : buildOrchestratorPrompt(request, currentPlan, projects);

    submitOrchBtn.disabled = true;
    submitDirectBtn.disabled = true;
    status.textContent = files.length ? 'Enviando anexos e plano…' : 'Acionando bot no escritório…';

    try {
      const attachments = await encodeAttachments(files);
      const response = await fetch(choice.effort ? '/api/valemind/dispatch/effort' : '/api/valemind/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: dispatchProject,
          provider: engine.provider,
          model: engine.model,
          effort: choice.effort,
          executionMode: executionSelect.value,
          scope: currentPlan.scope === 'pc' ? 'pc' : 'project',
          pcFolder: currentPlan.scope === 'pc' ? request.pcFolder : undefined,
          linkedProject,
          prompt: promptText,
          attachments: attachments.length ? attachments : undefined,
        }),
      });
      const result = await response.json() as { accepted?: boolean; via?: string; agentId?: string; error?: string };
      if (!response.ok || !result.accepted) {
        throw new Error(result.error ?? 'O servidor não confirmou a abertura da sessão.');
      }

      const viaLabel = result.via === 'direct'
        ? 'Executando direto no escritório.'
        : result.via === 'direct-fallback'
          ? 'Orca fechado: iniciado via CLI direta no escritório.'
          : 'Sessão aberta no Orca e acompanhada no escritório.';
      status.textContent = `${isDirectOwner ? `Delegado para ${currentPlan.owner.roleName}` : 'Plano enviado ao Bot Orquestrador'}. ${viaLabel}`;

      taskInput.value = '';
      picker.setFiles(picker.selection.filter((file) => !files.includes(file)));
      renderPlanPreview();

      if (typeof result.agentId === 'string' && result.agentId) {
        const agentId = result.agentId;
        setTimeout(() => {
          if (panel.open) panel.close();
          openAgentWhenReady(agentId);
        }, 500);
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Falha ao enviar para o Orquestrador.';
    } finally {
      submitOrchBtn.disabled = false;
      submitDirectBtn.disabled = false;
    }
  }

  providerSelect.onchange = () => populateModels();
  modelSelect.onchange = () => populateEfforts();
  effortSelect.onchange = updateEngineSummary;

  scopeSelect.onchange = () => {
    pcFolderWrap.hidden = scopeSelect.value !== 'pc';
    renderPlanPreview();
  };
  criticalitySelect.onchange = renderPlanPreview;
  pcFolderInput.oninput = renderPlanPreview;
  taskInput.oninput = renderPlanPreview;
  taskInput.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void dispatch('orchestrator');
    }
  });

  form.onsubmit = (event) => {
    event.preventDefault();
    void dispatch('orchestrator');
  };
  submitDirectBtn.onclick = () => void dispatch('direct-owner');

  window.addEventListener('valemind:workspace-updated', (event) => {
    const detail = (event as CustomEvent<ValeMindProject[]>).detail;
    if (Array.isArray(detail) && detail.length) {
      projects = detail;
      populateScopes();
      renderPlanPreview();
    }
  });

  populateScopes();
  const initialEngine = loadAgentEngine('vale-mind', 'Orquestrador geral');
  providerSelect.value = initialEngine.provider;
  populateModels(initialEngine.model, initialEngine.effort);
  renderPlanPreview();

  return {
    panel,
    open(initialTask?: string) {
      status.textContent = '';
      if (typeof initialTask === 'string' && initialTask.trim()) {
        taskInput.value = initialTask.trim();
      }
      const cfg = loadAgentEngine('vale-mind', 'Orquestrador geral');
      providerSelect.value = cfg.provider;
      populateModels(cfg.model, cfg.effort);
      refreshActiveSessionButton();
      renderPlanPreview();
      void syncProjects();
      if (!panel.open) panel.showModal();
      requestAnimationFrame(() => taskInput.focus());
    },
  };
}
