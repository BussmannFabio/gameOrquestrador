const models: Record<string, [string, string][]> = {
  codex: [
    ['gpt-6.2-sol', 'GPT-6.2 Sol · uso geral'],
    ['gpt-6.2-astra', 'GPT-6.2 Astra · tarefas complexas'],
    ['gpt-6-luna', 'GPT-6 Luna · tarefas leves'],
  ],
  gemini: [
    ['gemini-3-pro-preview', 'Gemini 3 Pro · prévia'],
    ['gemini-3-flash-preview', 'Gemini 3 Flash · prévia'],
    ['gemini-2.5-pro', 'Gemini 2.5 Pro'],
    ['gemini-2.5-flash', 'Gemini 2.5 Flash'],
  ],
  antigravity: [
    ['gemini-4-carbon-high', 'Gemini 4 Carbon · alto'],
    ['gemini-3.8-flash-low', 'Gemini 3.8 Flash · baixo'],
  ],
};

export function openDispatch(project: string, role: string, context: string) {
  const panel = document.createElement('dialog');
  panel.className = 'vm-projects';
  panel.innerHTML = `
    <header><h1>Nova tarefa</h1><form method="dialog"><button>Fechar</button></form></header>
    <p data-role></p>
    <form class="vm-dispatch">
      <label>Provedor<select name="provider"><option value="codex">Codex</option><option value="gemini">Gemini CLI</option><option value="antigravity">Gemini via Antigravity</option></select></label>
      <label>Modelo<select name="model"></select></label>
      <p class="vm-model-id" aria-live="polite"></p>
      <label>Pasta local do projeto<input name="folder" placeholder="Pasta padrão na Área de Trabalho" /></label>
      <label>Tarefa<textarea name="task" rows="5" required maxlength="9500" placeholder="Descreva a entrega"></textarea></label>
      <button type="submit">Enviar ao Orca</button>
      <p role="status"></p>
    </form>`;
  panel.querySelector('[data-role]')!.textContent = role;
  const form = panel.querySelector<HTMLFormElement>('.vm-dispatch')!;
  const provider = form.elements.namedItem('provider') as HTMLSelectElement;
  const model = form.elements.namedItem('model') as HTMLSelectElement;
  const modelId = panel.querySelector<HTMLElement>('.vm-model-id')!;
  function describeModel() {
    modelId.textContent = model.value ? 'ID no Orca: ' + model.value : 'Usa o modelo configurado no provedor.';
  }
  function populateModels() {
    model.replaceChildren(new Option('Padrão do provedor', ''),
      ...(models[provider.value] ?? []).map(([id, label]) => new Option(label, id)));
    describeModel();
  }
  provider.onchange = populateModels;
  model.onchange = describeModel;
  populateModels();
  form.onsubmit = async event => {
    event.preventDefault();
    const fields = new FormData(form);
    const task = String(fields.get('task') ?? '').trim();
    const status = form.querySelector<HTMLElement>('[role=status]')!;
    if (!task) { status.textContent = 'Descreva a tarefa.'; return; }
    const button = form.querySelector('button')!;
    button.disabled = true;
    status.textContent = 'Abrindo sessão no Orca…';
    try {
      const response = await fetch('/api/valemind/dispatch', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ project, provider: provider.value, model: model.value.trim(), folder: fields.get('folder'), prompt: context + task }),
      });
      const result = await response.json();
      if (!response.ok || !result.accepted) throw new Error(result.error ?? 'O Orca não confirmou a sessão.');
      status.textContent = 'Tarefa enviada. Acompanhe a sessão no Orca.';
      (form.elements.namedItem('task') as HTMLTextAreaElement).value = '';
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Falha ao enviar.';
    } finally {
      button.disabled = false;
    }
  };
  panel.addEventListener('close', () => panel.remove(), { once: true });
  document.body.append(panel);
  panel.showModal();
}
