import {
  defaultEngineForProvider,
  dispatchEfforts,
  dispatchModelChoice,
  dispatchModels,
  dispatchProviderLabels,
  MAX_ATTACHMENT_BYTES,
  MAX_DISPATCH_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
  supportedDispatchEfforts,
  type DispatchAttachmentPayload,
  type DispatchEffort,
  type DispatchEngineConfig,
  type DispatchProvider,
  type ProviderQuotaInfo,
} from '../../shared/valemind-dispatch';
import { initialProjects, type ValeMindProject } from '../../shared/valemind-projects';
import { saveAgentEngine } from './valemind-teams';

export interface OpenDispatchOptions {
  roleName?: string;
  initialEngine?: Partial<DispatchEngineConfig>;
  defaultFolder?: string;
  initialTask?: string;
  mode?: 'new' | 'switch-engine' | 'configure-engine';
  replaceAgentId?: string;
  onEngineSaved?: (engine: DispatchEngineConfig) => void;
  onDispatched?: (newAgentId?: string) => void;
}

interface PendingAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataBase64: string;
  previewUrl?: string;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Não foi possível ler "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function openDispatch(project: string, role: string, context: string, options: OpenDispatchOptions = {}) {
  const mode = options.mode ?? 'new';
  const heading = mode === 'switch-engine'
    ? 'Trocar motor do agente'
    : mode === 'configure-engine'
      ? 'Configurar motor do agente'
      : 'Nova tarefa';

  const panel = document.createElement('dialog');
  panel.className = 'vm-projects vm-dispatch-dialog';
  panel.innerHTML = `
    <header><h1>${heading}</h1><form method="dialog"><button>Fechar</button></form></header>
    <p data-role class="vm-dispatch-role"></p>
    <div class="vm-quotas" data-quotas hidden></div>
    <div class="vm-quota-warn" data-quota-warn hidden>
      <span data-quota-warn-text></span>
      <button type="button" data-quick-switch></button>
    </div>
    <form class="vm-dispatch">
      <div class="vm-engine-grid">
        <label>Motor (Provedor)
          <select name="provider">
            <option value="codex">${dispatchProviderLabels.codex}</option>
            <option value="antigravity">${dispatchProviderLabels.antigravity}</option>
            <option value="gemini">${dispatchProviderLabels.gemini}</option>
          </select>
        </label>
        <label>Modelo<select name="model"></select></label>
        <label>Esforço de raciocínio<select name="effort" aria-describedby="vm-effort-help"></select></label>
      </div>
      <p id="vm-effort-help" class="vm-model-id" aria-live="polite"></p>
      <p class="vm-model-id" data-model-id aria-live="polite"></p>
      <label class="vm-checkbox" data-save-wrap>
        <input type="checkbox" name="saveEngine" />
        <span>Salvar como motor padrão deste agente</span>
      </label>
      <div class="vm-engine-grid">
        <label>Execução
          <select name="executionMode">
            <option value="auto">Automático (Orca → Direto se fechado)</option>
            <option value="direct">Direto no escritório (sem Orca · ao vivo)</option>
            <option value="orca">Somente Orca</option>
          </select>
        </label>
        <label>Projeto / Vínculo da tarefa
          <select name="linkedProject"></select>
        </label>
      </div>
      <label data-prospect-wrap hidden>Nome da nova prospecção / projeto
        <input name="prospectName" maxlength="100" placeholder="Ex.: Rede Supermercados Silva (cria e vincula ao projeto)" />
      </label>
      <label>Tarefa
        <textarea name="task" rows="5" maxlength="12000" placeholder="Descreva a entrega (você também pode colar prints com Ctrl+V aqui)"></textarea>
      </label>
      <div class="vm-dropzone" data-dropzone>
        <div class="vm-dropzone__bar">
          <button type="button" class="vm-btn-secondary" data-pick-files>📎 Anexar imagens ou documentos</button>
          <span class="vm-dropzone__hint">Arraste arquivos, clique ou cole prints (Ctrl+V) · imagens, PDF, DOCX, CSV, JSON, áudio/vídeo · até 25 MB</span>
        </div>
        <input type="file" data-file-input multiple hidden accept="image/*,.pdf,.doc,.docx,.odt,.txt,.md,.csv,.json,.xml,.xls,.xlsx,.ppt,.pptx,.mp3,.wav,.m4a,.mp4,.webm" />
        <ul class="vm-attachments" data-attachments hidden></ul>
      </div>
      <div class="vm-dispatch-footer">
        <button type="submit" data-submit-btn>${mode === 'switch-engine' ? 'Continuar no novo motor' : 'Enviar ao Orca'}</button>
        <button type="button" class="vm-btn-secondary" data-save-only hidden>Salvar motor padrão</button>
      </div>
      <p role="status"></p>
    </form>`;

  panel.querySelector('[data-role]')!.textContent = role;
  const form = panel.querySelector<HTMLFormElement>('.vm-dispatch')!;
  const provider = form.elements.namedItem('provider') as HTMLSelectElement;
  const model = form.elements.namedItem('model') as HTMLSelectElement;
  const effort = form.elements.namedItem('effort') as HTMLSelectElement;
  const saveEngineBox = form.elements.namedItem('saveEngine') as HTMLInputElement;
  const saveWrap = panel.querySelector<HTMLElement>('[data-save-wrap]')!;
  const linkedProjectSelect = form.elements.namedItem('linkedProject') as HTMLSelectElement;
  const prospectWrap = panel.querySelector<HTMLElement>('[data-prospect-wrap]')!;
  const prospectInput = form.elements.namedItem('prospectName') as HTMLInputElement;
  const taskInput = form.elements.namedItem('task') as HTMLTextAreaElement;
  const effortHelp = panel.querySelector<HTMLElement>('#vm-effort-help')!;
  const modelId = panel.querySelector<HTMLElement>('[data-model-id]')!;
  const quotasBox = panel.querySelector<HTMLElement>('[data-quotas]')!;
  const quotaWarn = panel.querySelector<HTMLElement>('[data-quota-warn]')!;
  const quotaWarnText = panel.querySelector<HTMLElement>('[data-quota-warn-text]')!;
  const quickSwitchBtn = panel.querySelector<HTMLButtonElement>('[data-quick-switch]')!;
  const dropzone = panel.querySelector<HTMLElement>('[data-dropzone]')!;
  const fileInput = panel.querySelector<HTMLInputElement>('[data-file-input]')!;
  const pickFilesBtn = panel.querySelector<HTMLButtonElement>('[data-pick-files]')!;
  const attachmentsList = panel.querySelector<HTMLUListElement>('[data-attachments]')!;
  const submitBtn = panel.querySelector<HTMLButtonElement>('[data-submit-btn]')!;
  const saveOnlyBtn = panel.querySelector<HTMLButtonElement>('[data-save-only]')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;

  const pendingAttachments: PendingAttachment[] = [];
  let quotas: Partial<Record<DispatchProvider, ProviderQuotaInfo>> = {};

  if (!options.roleName) {
    saveWrap.hidden = true;
  } else {
    saveEngineBox.checked = mode === 'switch-engine' || mode === 'configure-engine';
    if (mode === 'configure-engine') saveOnlyBtn.hidden = false;
  }

  if (options.initialTask) taskInput.value = options.initialTask;

  function populateLinkedProjects(list: readonly ValeMindProject[]) {
    const home = list.find((p) => p.id === project) ?? initialProjects.find((p) => p.id === project);
    const homeLabel = home ? `${home.name} (projeto próprio do agente)` : `${project} (projeto próprio do agente)`;
    const others = list.filter((p) => p.id !== project);
    linkedProjectSelect.replaceChildren(
      new Option(homeLabel, ''),
      ...others.map((p) => new Option(`Atrelar a: ${p.name}${p.category === 'lab' ? ' (Prospecção/Lab)' : ''}`, p.id)),
      new Option('+ Nova prospecção / novo projeto…', '__new_prospect__'),
    );
    prospectWrap.hidden = linkedProjectSelect.value !== '__new_prospect__';
  }

  populateLinkedProjects(initialProjects);
  void fetch('/api/valemind/projects')
    .then((r) => (r.ok ? r.json() : null))
    .then((data: { projects?: ValeMindProject[] } | null) => {
      if (Array.isArray(data?.projects) && data.projects.length) {
        populateLinkedProjects(data.projects);
      }
    })
    .catch(() => {});

  linkedProjectSelect.onchange = () => {
    const isProspect = linkedProjectSelect.value === '__new_prospect__';
    prospectWrap.hidden = !isProspect;
    if (isProspect) prospectInput.focus();
  };

  const selectedProvider = () => provider.value as DispatchProvider;

  function currentConfig(): DispatchEngineConfig {
    return {
      provider: selectedProvider(),
      model: model.value,
      effort: (effort.disabled ? '' : effort.value) as DispatchEffort | '',
    };
  }

  function updateQuotaWarning() {
    const src = selectedProvider();
    const q = quotas[src];
    if (q?.exhausted) {
      const fallback: DispatchProvider = src === 'codex' ? 'antigravity' : 'codex';
      const fallbackName = fallback === 'antigravity' ? 'Antigravity' : 'Codex';
      quotaWarnText.textContent = `⚠️ A cota de ${src === 'codex' ? 'Codex' : 'Antigravity'} parece esgotada.`;
      quickSwitchBtn.textContent = `Trocar para ${fallbackName}`;
      quickSwitchBtn.onclick = () => {
        const def = defaultEngineForProvider(fallback);
        provider.value = def.provider;
        populateModels(def.model, def.effort);
        status.textContent = `Motor alterado para ${fallbackName}.`;
      };
      quotaWarn.hidden = false;
    } else {
      quotaWarn.hidden = true;
    }
  }

  function populateEfforts(preferredEffort?: string) {
    const source = selectedProvider();
    const supported = supportedDispatchEfforts(source, model.value);
    const prev = preferredEffort ?? effort.value;
    effort.replaceChildren(
      new Option('Padrão do modelo', ''),
      ...dispatchEfforts
        .filter((opt) => supported.includes(opt.value))
        .map(({ label, value }) => new Option(label, value)),
    );
    effort.disabled = supported.length === 0;
    effort.value = supported.includes(prev as DispatchEffort) ? prev : '';
  }

  function describeSelection() {
    const source = selectedProvider();
    const supported = supportedDispatchEfforts(source, model.value);
    effortHelp.textContent = source === 'gemini'
      ? 'O Gemini CLI usa a configuração de esforço do provedor.'
      : supported.length === 0
        ? (model.value ? 'Este modelo usa esforço fixo definido pelo provedor.' : 'Selecione um modelo para ajustar o esforço.')
        : supported.includes('xhigh')
          ? 'Suporta Low, Mid, High e XHigh.'
          : '';
    effortHelp.hidden = !effortHelp.textContent;
    const choice = dispatchModelChoice(source, model.value, effort.value);
    const id = 'model' in choice ? choice.model : model.value;
    modelId.textContent = id ? 'ID no Orca: ' + id : 'Usa o modelo configurado no provedor.';
    updateQuotaWarning();
  }

  function populateModels(preferredModel?: string, preferredEffort?: string) {
    const entries = dispatchModels[selectedProvider()];
    model.replaceChildren(
      new Option('Padrão do provedor', ''),
      ...entries.map(([id, label]) => new Option(label, id)),
    );
    if (preferredModel && entries.some(([id]) => id === preferredModel)) {
      model.value = preferredModel;
    } else if (entries.length > 0 && preferredModel === undefined) {
      model.value = entries[0][0];
    } else {
      model.value = '';
    }
    populateEfforts(preferredEffort);
    describeSelection();
  }

  function renderAttachments() {
    attachmentsList.replaceChildren();
    attachmentsList.hidden = pendingAttachments.length === 0;
    for (const att of pendingAttachments) {
      const li = document.createElement('li');
      li.className = 'vm-att-chip';
      if (att.previewUrl) {
        const img = document.createElement('img');
        img.src = att.previewUrl;
        img.alt = att.name;
        img.className = 'vm-att-thumb';
        li.append(img);
      }
      const meta = document.createElement('span');
      meta.className = 'vm-att-meta';
      meta.textContent = `${att.name} (${formatSize(att.size)})`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'vm-att-remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remover ${att.name}`);
      remove.onclick = () => {
        const idx = pendingAttachments.findIndex((item) => item.id === att.id);
        if (idx >= 0) {
          if (pendingAttachments[idx].previewUrl) URL.revokeObjectURL(pendingAttachments[idx].previewUrl!);
          pendingAttachments.splice(idx, 1);
          renderAttachments();
        }
      };
      li.append(meta, remove);
      attachmentsList.append(li);
    }
  }

  async function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length) return;
    let totalBytes = pendingAttachments.reduce((acc, item) => acc + item.size, 0);
    for (const file of files) {
      if (pendingAttachments.length >= MAX_DISPATCH_ATTACHMENTS) {
        status.textContent = `Limite de ${MAX_DISPATCH_ATTACHMENTS} anexos atingido.`;
        break;
      }
      if (file.size === 0) {
        status.textContent = `Arquivo "${file.name}" está vazio e foi ignorado.`;
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        status.textContent = `"${file.name}" excede 15 MB e foi ignorado.`;
        continue;
      }
      if (totalBytes + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        status.textContent = 'Limite total de 25 MB em anexos atingido.';
        break;
      }
      try {
        const dataBase64 = await readFileAsBase64(file);
        const name = file.name || `print-${Date.now()}.png`;
        const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
        pendingAttachments.push({
          id: crypto.randomUUID(),
          name,
          type: file.type,
          size: file.size,
          dataBase64,
          previewUrl,
        });
        totalBytes += file.size;
      } catch (err) {
        status.textContent = err instanceof Error ? err.message : 'Falha ao ler arquivo.';
      }
    }
    renderAttachments();
  }

  pickFilesBtn.onclick = () => fileInput.click();
  fileInput.onchange = () => {
    if (fileInput.files) void addFiles(fileInput.files);
    fileInput.value = '';
  };

  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('is-dragover');
    if (event.dataTransfer?.files?.length) void addFiles(event.dataTransfer.files);
  });

  taskInput.addEventListener('paste', (event) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const files: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      void addFiles(files);
      status.textContent = `${files.length} mídia(s) colada(s) nos anexos.`;
    }
  });

  provider.onchange = () => populateModels();
  model.onchange = () => {
    populateEfforts();
    describeSelection();
  };
  effort.onchange = describeSelection;

  const init = options.initialEngine ?? defaultEngineForProvider('codex');
  provider.value = init.provider ?? 'codex';
  populateModels(init.model ?? '', init.effort ?? '');

  // Busca cota ao vivo dos provedores no Orca (silencioso se o Orca estiver fechado).
  void fetch('/api/valemind/quotas')
    .then((r) => (r.ok ? r.json() : null))
    .then((res: { ok?: boolean; providers?: Partial<Record<DispatchProvider, ProviderQuotaInfo>> } | null) => {
      if (!res?.ok || !res.providers) return;
      quotas = res.providers;
      const entries = Object.values(quotas).filter(Boolean) as ProviderQuotaInfo[];
      if (!entries.length) return;
      quotasBox.replaceChildren();
      for (const q of entries) {
        const pill = document.createElement('span');
        pill.className = `vm-quota-pill${q.exhausted ? ' is-exhausted' : ''}`;
        const label = q.provider === 'antigravity' ? 'Antigravity' : q.provider === 'gemini' ? 'Gemini CLI' : 'Codex';
        const parts: string[] = [];
        if (typeof q.remaining5h === 'number') parts.push(`5h: ${q.remaining5h}% livre`);
        if (typeof q.remainingWeekly === 'number') parts.push(`sem: ${q.remainingWeekly}% livre`);
        if (q.exhausted && !parts.length) parts.push('sem cota');
        pill.textContent = `${label}${parts.length ? ' · ' + parts.join(' · ') : ' · conectado'}`;
        quotasBox.append(pill);
      }
      quotasBox.hidden = false;
      updateQuotaWarning();
    })
    .catch(() => {
      // Sem cota disponível: o formulário funciona normalmente.
    });

  saveOnlyBtn.onclick = () => {
    if (!options.roleName) return;
    const cfg = currentConfig();
    saveAgentEngine(project, options.roleName, cfg);
    options.onEngineSaved?.(cfg);
    status.textContent = 'Motor padrão salvo para este agente.';
    panel.close();
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const task = String(fields.get('task') ?? '').trim();
    if (!task) {
      status.textContent = 'Descreva a tarefa (ou clique em "Salvar motor padrão" para apenas trocar o modelo).';
      return;
    }
    const isNewProspect = linkedProjectSelect.value === '__new_prospect__';
    const prospectName = isNewProspect ? prospectInput.value.trim() : '';
    if (isNewProspect && !prospectName) {
      status.textContent = 'Informe o nome da nova prospecção ou projeto.';
      prospectInput.focus();
      return;
    }
    const linkedProject = !isNewProspect && linkedProjectSelect.value ? linkedProjectSelect.value : undefined;

    const level = String(fields.get('effort') ?? '');
    const choice = dispatchModelChoice(selectedProvider(), model.value, level);
    if ('error' in choice) {
      status.textContent = choice.error;
      return;
    }

    if (options.roleName && saveEngineBox.checked) {
      const cfg = currentConfig();
      saveAgentEngine(project, options.roleName, cfg);
      options.onEngineSaved?.(cfg);
    }

    submitBtn.disabled = true;
    status.textContent = pendingAttachments.length
      ? `Salvando ${pendingAttachments.length} anexo(s) e abrindo sessão no Orca…`
      : 'Abrindo sessão no Orca…';

    const attachments: DispatchAttachmentPayload[] = pendingAttachments.map((att) => ({
      name: att.name,
      type: att.type,
      dataBase64: att.dataBase64,
    }));

    try {
      const response = await fetch(choice.effort ? '/api/valemind/dispatch/effort' : '/api/valemind/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project,
          provider: selectedProvider(),
          model: model.value,
          effort: choice.effort,
          executionMode: String(fields.get('executionMode') ?? 'auto'),
          linkedProject,
          prospectName: prospectName || undefined,
          replaceAgentId: options.replaceAgentId,
          prompt: context + task,
          attachments: attachments.length ? attachments : undefined,
        }),
      });
      if (response.status === 404 && choice.effort) {
        throw new Error('Esta versão do servidor ainda não aplica o esforço. Abra a versão atualizada e tente novamente.');
      }
      const result = await response.json();
      if (!response.ok || !result.accepted) throw new Error(result.error ?? 'O servidor não confirmou a abertura da sessão.');
      options.onDispatched?.(typeof result.agentId === 'string' ? result.agentId : undefined);
      const viaLabel = result.via === 'direct'
        ? 'Executando direto no escritório (veja o agente na sala e abra o terminal).'
        : result.via === 'direct-fallback'
          ? 'Orca fechado: iniciado via CLI direta no escritório (veja o agente na sala).'
          : 'Sessão aberta no Orca e acompanhada no escritório.';
      status.textContent = pendingAttachments.length
        ? `Tarefa enviada com ${pendingAttachments.length} anexo(s). ${viaLabel}`
        : `Tarefa enviada. ${viaLabel}`;
      if (mode === 'switch-engine') {
        setTimeout(() => {
          if (panel.open) panel.close();
        }, 900);
      }
      taskInput.value = '';
      for (const att of pendingAttachments) {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      }
      pendingAttachments.length = 0;
      renderAttachments();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Falha ao enviar.';
    } finally {
      submitBtn.disabled = false;
    }
  };

  panel.addEventListener('close', () => {
    for (const att of pendingAttachments) {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    }
    panel.remove();
  }, { once: true });

  document.body.append(panel);
  panel.showModal();
}
