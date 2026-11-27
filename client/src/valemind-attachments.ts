import { MAX_ATTACHMENT_BYTES, MAX_DISPATCH_ATTACHMENTS, MAX_TOTAL_ATTACHMENT_BYTES, type DispatchAttachmentPayload } from '../../shared/valemind-dispatch';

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

const markup = `
<div class="vm-dropzone" data-dropzone>
    <div class="vm-dropzone__bar">
      <button type="button" class="vm-btn-secondary" data-pick-files>📎 Anexar imagens ou documentos</button>
      <span class="vm-dropzone__hint">Arraste arquivos, clique ou cole prints (Ctrl+V) · imagens, PDF, DOCX, CSV, JSON, áudio/vídeo · 15 MB por arquivo · 25 MB no total</span>
    </div>
    <input type="file" data-file-input multiple hidden accept="image/*,.pdf,.doc,.docx,.odt,.txt,.md,.csv,.json,.xml,.xls,.xlsx,.ppt,.pptx,.mp3,.wav,.m4a,.mp4,.webm" />
    <ul class="vm-attachments" data-attachments hidden></ul>
  </div>
`;

export class AttachmentPicker {
  readonly el: HTMLElement;
  private readonly list: HTMLUListElement;
  private files: readonly File[] = [];

  constructor(input: HTMLTextAreaElement, private readonly report: (error: string) => void, private readonly changed: () => void = () => {}) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    this.el = template.content.firstElementChild as HTMLElement;
    this.list = this.el.querySelector('ul')!;
    const picker = this.el.querySelector('input')!;
    this.el.querySelector('button')!.onclick = () => picker.click();
    picker.onchange = () => {
      this.add(Array.from(picker.files ?? []));
      picker.value = '';
    };
    for (const target of [this.el, input]) {
      target.addEventListener('dragover', (event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        this.el.classList.add('is-dragover');
      });
      target.addEventListener('dragleave', () => this.el.classList.remove('is-dragover'));
      target.addEventListener('drop', (event) => {
        this.el.classList.remove('is-dragover');
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault();
        this.add(Array.from(event.dataTransfer.files));
      });
    }
    input.addEventListener('paste', (event) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (!files.length) return;
      if (!event.clipboardData?.getData('text/plain')) event.preventDefault();
      this.add(files);
    });
  }

  get selection(): readonly File[] { return this.files; }

  setFiles(files: readonly File[]): void {
    if (files === this.files) return;
    this.files = files;
    this.list.replaceChildren();
    this.list.hidden = !files.length;
    for (const [index, file] of files.entries()) {
      const item = document.createElement('li');
      item.className = 'vm-att-chip';
      if (file.type.startsWith('image/')) {
        const img = document.createElement('img');
        const url = URL.createObjectURL(file);
        const release = () => URL.revokeObjectURL(url);
        img.addEventListener('load', release, { once: true });
        img.addEventListener('error', release, { once: true });
        img.src = url;
        img.alt = '';
        img.className = 'vm-att-thumb';
        item.append(img);
      }
      const label = document.createElement('span');
      label.className = 'vm-att-meta';
      label.textContent = file.name + ' (' + formatSize(file.size) + ')';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'vm-att-remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remover ' + file.name);
      remove.onclick = () => {
        this.report('');
        this.setFiles(this.files.filter((_, i) => i !== index));
      };
      item.append(label, remove);
      this.list.append(item);
    }
    this.changed();
  }

  private add(files: File[]): void {
    if (!files.length) return;
    const next = [...this.files];
    let total = next.reduce((sum, file) => sum + file.size, 0);
    const errors: string[] = [];
    for (const file of files) {
      if (next.length >= MAX_DISPATCH_ATTACHMENTS) {
        errors.push('Limite de ' + MAX_DISPATCH_ATTACHMENTS + ' anexos atingido.');
        break;
      }
      if (!file.size || file.size > MAX_ATTACHMENT_BYTES) {
        errors.push(file.name + (file.size ? ' excede 15 MB.' : ' está vazio.'));
      } else if (total + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        errors.push(file.name + ' excede o limite total de 25 MB.');
      } else {
        next.push(file);
        total += file.size;
      }
    }
    this.setFiles(next);
    this.report(errors.join(' '));
  }
}

export function encodeAttachments(files: readonly File[]): Promise<DispatchAttachmentPayload[]> {
  return Promise.all(files.map(async (file) => ({
    name: file.name || 'print.png',
    type: file.type,
    dataBase64: await readFileAsBase64(file),
  })));
}
