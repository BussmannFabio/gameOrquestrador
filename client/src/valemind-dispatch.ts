const models: Record<string, string[]> = {
  codex: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-luna'],
  gemini: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  antigravity: ['gemini-4-carbon-high', 'gemini-3.8-flash-low'],
};

export function openDispatch(project: string, role: string, context: string) {
  const panel = document.createElement('dialog');
  panel.className = 'vm-projects';
  panel.innerHTML = `
    <header><h1>Nova tarefa</h1><form method="dialog"><button>Fechar</button></form></header>
    <p data-role></p>
    <form class="vm-dispatch">
      <label>Provedor<select name="provider"><option value="codex">Codex</option><option value="gemini">Gemini CLI</option><option value="antigravity">Gemini via Antigravity</option></select></label>
      <label>Modelo<input name="model" list="vm-models" maxlength="100" placeholder="Padrão do provedor" /><datalist id="vm-models"></datalist></label>
      <label>Pasta local do projeto<input name="folder" placeholder="Pasta padrão na Área de Trabalho" /></label>
      <label>Tarefa<textarea name="task" rows="5" required maxlength="9500" placeholder="Descreva a entrega"></textarea></label>
      <button type="submit">Enviar ao Orca</button>
      <p role="status"></p>
    </form>`;
  panel.querySelector('[data-role]')!.textContent = role;
  const form = panel.querySelector<HTMLFormElement>('.vm-dispatch')!;
  const provider = form.elements.namedItem('provider') as HTMLSelectElement;
  const model = form.elements.namedItem('model') as HTMLInputElement;
  const list = panel.querySelector('datalist')!;
  function populateModels() {
    model.value = '';
    list.replaceChildren(...(models[provider.value] ?? []).map(id => {
      const option = document.createElement('option');
      option.value = id;
      return option;
    }));
  }
  provider.onchange = populateModels;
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
