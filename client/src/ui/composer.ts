// Caixa de mensagem: manda um texto ao agente principal pelo Habblaud (POST /api/messages) e o plugin
// habblaud-mensagens o entrega à sessão como se você o tivesse digitado (no Codex, `codex queue` a põe na fila da
// sessão, que a usa quando fica ociosa). Fica na gaveta do agente e no rodapé do
// terminal (só a sessão ao vivo). Enter manda, Shift+Enter quebra a linha; a linha de situação acompanha a entrega
// (GET /api/messages/:id) até ela se resolver. As teclas digitadas aqui não disparam os atalhos globais. O rascunho de
// cada agente fica guardado (só na memória) ao trocar de agente. A lógica pura está em ui/composer-model.ts.
import { AttachmentPicker, encodeAttachments } from '../valemind-attachments';
import { MESSAGE_MAX } from '../../../shared/messages';
import type { AgentInfo, OutboxMessage, Provider } from '../../../shared/types';
import {
  canSend,
  composerMode,
  composerTip,
  enterSends,
  isSettled,
  LOST_ERROR,
  messageText,
  OFFLINE_ERROR,
  POLL_LIMIT_MS,
  pollDelay,
  sendStatusText,
  timeoutError,
  type ComposerMode,
  type SendState,
} from './composer-model';
import type { UiContext } from './context';
import { h, setAttr, setHidden, setText, setTitle } from './dom';
import { isLocalHostname } from './permission';

export type ComposerVariant = 'drawer' | 'terminal';

export interface ComposerOptions {
  /** Esc dentro da caixa: para onde vai o foco (padrão: só sai da caixa). */
  onEscape?: () => void;
}

interface Draft { text: string; files: readonly File[] }
interface Conversations {
  drafts: Map<string, Draft>;
  states: Map<string, SendState>;
  providers: Map<string, Provider>;
}

const conversations = new WeakMap<UiContext['store'], Conversations>();
const emptyDraft: Draft = { text: '', files: [] };

export class MessageComposer {
  readonly el: HTMLElement;
  /** Agente da caixa (ou a chave da conversa, no terminal do histórico). */
  private agentId = '';
  private mode: ComposerMode = { kind: 'off', text: '' };
  private readonly conversations: Conversations;
  private picker: AttachmentPicker;
  private attachmentError: HTMLElement;
  private syncingDraft = false;
  /** Ferramenta do agente da caixa. */
  private provider: Provider = 'claude';
  /** O que a caixa mostra agora ("<agente>|<pronta>"): ao mudar, o conteúdo vem do rascunho. */
  private shown = '';

  private row: HTMLElement;
  private box: HTMLTextAreaElement;
  private sendBtn: HTMLButtonElement;
  private hint: HTMLElement;
  private tip: HTMLElement | null;
  private status: HTMLElement;

  constructor(
    private ctx: UiContext,
    private variant: ComposerVariant,
    private opts: ComposerOptions = {},
  ) {
    const existing = conversations.get(ctx.store);
    this.conversations = existing ?? { drafts: new Map(), states: new Map(), providers: new Map() };
    if (!existing) conversations.set(ctx.store, this.conversations);
    const term = variant === 'terminal';
    this.box = h('textarea', {
      class: `ui-msg__input${term ? ' ui-term__input' : ''}`,
      attrs: { rows: 1, maxlength: MESSAGE_MAX, autocomplete: 'off', enterkeyhint: 'send' },
    });
    this.box.addEventListener('input', () => {
      this.updateDraft();
      this.resize();
      this.syncButton();
    });
    this.box.addEventListener('focus', () => this.resize());
    this.box.addEventListener('keydown', (e) => this.onKey(e));
    this.sendBtn = h(
      'button',
      {
        class: term ? 'ui-msg__send' : 'ui-btn ui-msg__send',
        type: 'button',
        title: 'Mandar (Enter)',
        attrs: { 'aria-label': 'Mandar a mensagem' },
        on: { click: () => void this.send() },
      },
      term ? '↵' : 'Enviar',
    );
    this.row = h('div', { class: `ui-msg__row${term ? ' ui-term__prompt' : ''}` });
    if (term) this.row.append(h('span', { class: 'ui-term__caret', text: '>', attrs: { 'aria-hidden': 'true' } }));
    this.row.append(this.box, this.sendBtn);
    // Clique na "linha do prompt" (fora do botão) põe o cursor na caixa, como num terminal.
    this.row.addEventListener('mousedown', (e) => {
      if (e.target === this.row && !this.box.disabled) {
        e.preventDefault();
        this.box.focus();
      }
    });
    this.hint = h('p', { class: 'ui-msg__hint', hidden: true });
    this.status = h('p', { class: 'ui-msg__status', role: 'status', hidden: true, attrs: { 'aria-live': 'polite' } });
    this.tip = term ? null : h('p', { class: 'ui-msg__tip', text: composerTip() });
    this.attachmentError = h('p', { class: 'ui-msg__status is-error', role: 'status', hidden: true });
    this.picker = new AttachmentPicker(this.box, (error) => {
      setText(this.attachmentError, error);
      setHidden(this.attachmentError, !error);
    }, () => {
      if (!this.syncingDraft) this.updateDraft();
      this.syncButton();
    });
    this.el = h('div', { class: 'ui-msg ui-msg--' + variant }, this.hint, this.row, this.picker.el, this.attachmentError, this.status, this.tip);
  }

  /**
   * Atualiza a caixa para `agent` (undefined = nenhum: sessão do histórico ou agente que saiu); `key` identifica o
   * rascunho. Devolve o modo: a gaveta esconde a seção quando é 'off'.
   */
  render(agent: AgentInfo | undefined, key = agent?.id ?? ''): ComposerMode['kind'] {
    const store = this.ctx.store;
    const mode = composerMode(agent, {
      enabled: store.mock || !!store.snapshot?.meta.messages,
      local: store.mock || isLocalHostname(location.hostname),
      replaying: store.replaying,
    });
    this.mode = mode;
    const ready = mode.kind === 'ready';
    const term = this.variant === 'terminal';
    this.provider = agent?.provider ?? 'claude';

    // Troca de agente (ou a caixa passou a valer/deixou de valer): o conteúdo vem do rascunho guardado.
    const shown = `${key}|${ready}`;
    if (shown !== this.shown) {
      this.shown = shown;
      this.agentId = key;
      setHidden(this.attachmentError, true);
      this.box.style.height = '';
    }
    const draft = ready ? this.conversations.drafts.get(key) ?? emptyDraft : emptyDraft;
    if (this.box.value !== draft.text) {
      this.box.value = draft.text;
      requestAnimationFrame(() => this.resize());
    }
    this.syncingDraft = true;
    this.picker.setFiles(draft.files);
    this.syncingDraft = false;
    this.box.disabled = !ready;
    setHidden(this.picker.el, !ready);
    const name = agent?.name ?? 'o agente';
    const placeholder = ready ? (term ? `Mensagem para ${name} (Enter manda, Shift+Enter quebra a linha)` : `Mensagem para ${name}…`) : mode.text;
    setAttr(this.box, 'placeholder', placeholder);
    setAttr(this.box, 'aria-label', ready ? `Mensagem para ${name}` : mode.text);
    setTitle(this.box, ready ? '' : mode.text);
    this.row.classList.toggle('is-disabled', !ready);
    setHidden(this.sendBtn, !ready);
    // Na gaveta, a dica do plugin entra no lugar da caixa; no terminal ela já está no lugar do texto.
    setHidden(this.row, !term && !ready);
    if (this.tip) {
      setHidden(this.tip, !ready);
      setText(this.tip, composerTip(this.provider));
    }
    setHidden(this.hint, term || mode.kind !== 'hint');
    setText(this.hint, mode.kind === 'hint' ? mode.text : '');
    this.syncButton();

    const state = this.conversations.states.get(key);
    const text = sendStatusText(state, Date.now(), this.conversations.providers.get(key) ?? this.provider);
    setText(this.status, text);
    setHidden(this.status, !text);
    this.status.classList.toggle('is-error', state?.phase === 'failed' || state?.phase === 'rejected');
    this.status.classList.toggle('is-ok', state?.phase === 'delivered');
    return mode.kind;
  }

  // ---------------------------------------------------------------- internos

  private onKey(e: KeyboardEvent): void {
    // Os atalhos globais (F, T, P, /, setas...) não valem dentro da caixa. Com Ctrl/⌘ a tecla segue adiante
    // (Ctrl/⌘+F busca na conversa do terminal; os atalhos globais ignoram essas combinações).
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
    if (e.key === 'Escape') {
      // Esc só sai da caixa (o próximo fecha o terminal ou a gaveta).
      e.preventDefault();
      e.stopPropagation();
      if (this.opts.onEscape) this.opts.onEscape();
      else this.box.blur();
      return;
    }
    if (enterSends(e)) {
      e.preventDefault();
      void this.send();
    }
  }

  private updateDraft(): void {
    this.conversations.drafts.set(this.agentId, { text: this.box.value, files: this.picker.selection });
    this.ctx.invalidate();
  }

  private canSubmit(): boolean {
    return canSend(this.box.value) || (!this.box.value.trim() && this.picker.selection.length > 0);
  }

  private syncButton(): void {
    this.sendBtn.disabled = this.mode.kind !== 'ready' || !this.canSubmit() || this.conversations.states.get(this.agentId)?.phase === 'sending';
  }

  /** Cresce com o texto até o limite do CSS (~6 linhas; depois rola). Escondida, mede quando aparecer. */
  private resize(): void {
    const box = this.box;
    if (!box.isConnected || box.offsetParent === null) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  }

  private setState(agentId: string, state: SendState): void {
    this.conversations.states.set(agentId, state);
    if (agentId === this.agentId) this.syncButton();
    this.ctx.invalidate();
  }

  private async send(): Promise<void> {
    const agentId = this.agentId;
    const draft = { text: this.box.value, files: this.picker.selection };
    if (this.mode.kind !== 'ready' || !this.canSubmit() || this.conversations.states.get(agentId)?.phase === 'sending') return;
    this.conversations.providers.set(agentId, this.provider);
    this.setState(agentId, { phase: 'sending', at: Date.now() });
    let r: { message: OutboxMessage } | { error: string };
    try {
      const attachments = await encodeAttachments(draft.files);
      r = await this.ctx.store.sendMessage(agentId, messageText(draft.text), attachments.length ? attachments : undefined);
    } catch (error) {
      r = { error: error instanceof Error && !(error instanceof TypeError) ? error.message : OFFLINE_ERROR };
    }
    if ('error' in r) {
      // Recusada: o texto continua na caixa para tentar de novo.
      this.setState(agentId, { phase: 'rejected', error: r.error, at: Date.now() });
      return;
    }
    const current = this.conversations.drafts.get(agentId) ?? emptyDraft;
    this.conversations.drafts.set(agentId, {
      text: current.text === draft.text ? '' : current.text,
      files: current.files.filter((file) => !draft.files.includes(file)),
    });
    const m = r.message;
    this.setState(agentId, { phase: m.status, id: m.id, route: m.route, error: m.error, at: Date.now() });
    if (!isSettled(m.status)) this.poll(agentId, m.id, Date.now(), draft);
  }

  /** Consulta a situação até ela se resolver (ou o prazo acabar). Para quando outro envio toma a linha de situação. */
  private poll(agentId: string, id: string, since: number, draft: Draft): void {
    const step = async () => {
      if (this.conversations.states.get(agentId)?.id !== id) return;
      let m: OutboxMessage | null | undefined;
      try {
        m = await this.ctx.store.messageStatus(id);
      } catch {
        // Sem conexão agora: tenta de novo na próxima volta.
      }
      const cur = this.conversations.states.get(agentId);
      if (cur?.id !== id) return;
      const now = Date.now();
      if (m === null) return this.setState(agentId, { phase: 'failed', id, error: LOST_ERROR, at: now });
      if (m && (m.status !== cur.phase || m.error !== cur.error)) this.setState(agentId, { phase: m.status, id, route: m.route, error: m.error, at: now });
      if (m && isSettled(m.status)) {
        if (m.status === 'failed') {
          const current = this.conversations.drafts.get(agentId) ?? emptyDraft;
          if (!current.text && !current.files.length) {
            this.conversations.drafts.set(agentId, draft);
            this.ctx.invalidate();
          }
        }
        return;
      }
      const elapsed = now - since;
      if (elapsed >= POLL_LIMIT_MS && !(cur.route === 'direct' && m?.status === 'queued')) return this.setState(agentId, { phase: 'failed', id, error: timeoutError(this.conversations.providers.get(agentId)), at: now });
      setTimeout(() => void step(), pollDelay(elapsed));
    };
    setTimeout(() => void step(), pollDelay(0));
  }
}
