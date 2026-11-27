import { deliveryReferences, remoteDeliveryKind, type DeliveryBatch, type DeliveryFile, type DeliveryReply } from '../../../shared/deliveries';
import { demoTerminalEntries } from '../../../shared/demo/terminal';
import { webUrl } from '../../../shared/markdown';
import type { AgentInfo } from '../../../shared/types';
import type { UiContext } from './context';
import { h, KeyedList, setAttr, setHidden, setText } from './dom';
import { formatClock } from './format';
import { renderMarkdown } from './markdown';
import { isLocalHostname } from './permission';

const TABS = { replies: 'Respostas', links: 'Links', files: 'Mídias e arquivos' };
type Tab = keyof typeof TABS;
type Resource = { href: string; name: string; file?: DeliveryFile; host?: string };
const EMPTY: Record<Tab, string> = {
  replies: 'Ainda não há respostas nesta sessão.',
  links: 'Nenhum link publicado nas respostas recentes.',
  files: 'Nenhuma mídia ou arquivo disponível nesta sessão.',
};
const LIMIT = 60;

function readBatch(raw: string, feedUrl: string): DeliveryBatch | undefined {
  try {
    const data = JSON.parse(raw) as DeliveryBatch;
    if (!Array.isArray(data.replies) || !Array.isArray(data.files)) return undefined;
    const prefix = feedUrl + '/files/';
    return {
      replies: data.replies.filter((x) => x && typeof x.id === 'string' && Number.isFinite(x.at) && typeof x.text === 'string'),
      files: data.files.filter((x) => x && typeof x.name === 'string' && typeof x.href === 'string' &&
        x.href.startsWith(prefix) && /^[\w-]+\.[\w-]{43}$/.test(x.href.slice(prefix.length)) &&
        ['image', 'video', 'audio', 'file'].includes(x.kind) && (x.reference === undefined || typeof x.reference === 'string')),
      truncated: data.truncated === true,
    };
  } catch {
    return undefined;
  }
}

function link(label: string, href: string): HTMLAnchorElement {
  return h('a', { class: 'ui-deliveries__link', text: label, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
}

export class AgentDeliveries {
  readonly el: HTMLElement;
  private readonly buttons = new Map<Tab, HTMLButtonElement>();
  private readonly status = h('p', { class: 'ui-muted', role: 'status' });
  private readonly nav = h('div', { class: 'ui-deliveries__tabs', role: 'group', attrs: { 'aria-label': 'Conteúdo das entregas' } });
  private readonly retry: HTMLButtonElement;
  private readonly replyList = h('div', { class: 'ui-deliveries__replies' });
  private readonly resources = h('ul', { class: 'ui-deliveries__resources' });
  private readonly resourceCards: KeyedList<Resource>;
  private readonly cards: KeyedList<DeliveryReply>;
  private readonly replies = new Map<string, DeliveryReply>();
  private readonly files = new Map<string, DeliveryFile>();
  private source: EventSource | null = null;
  private agent: AgentInfo | undefined;
  private tab: Tab = 'replies';
  private state: 'loading' | 'ready' | 'reconnecting' | 'error' | 'unavailable' = 'loading';
  private truncated = false;

  constructor(private readonly ctx: UiContext) {
    for (const [tab, label] of Object.entries(TABS) as [Tab, string][]) {
      const button = h('button', {
        class: 'ui-btn ui-btn--sm', type: 'button', text: label,
        on: { click: () => { this.tab = tab; this.render(); } },
      });
      this.buttons.set(tab, button);
      this.nav.append(button);
    }
    this.retry = h('button', { class: 'ui-btn ui-btn--sm', type: 'button', text: 'Tentar novamente', on: { click: () => this.connect() } });
    this.cards = new KeyedList(this.replyList, {
      key: (reply) => reply.id, animate: false, create: (reply) => this.replyCard(reply), update: () => {},
    });
    this.resourceCards = new KeyedList(this.resources, {
      key: (resource) => resource.href, animate: false,
      create: ({ file, href, name, host }) => {
        const media = file?.kind === 'image'
          ? h('img', { attrs: { src: href, alt: name, loading: 'lazy', decoding: 'async' } })
          : file?.kind === 'video' || file?.kind === 'audio'
            ? h(file.kind, { attrs: { src: href, controls: '', preload: 'none' } })
            : null;
        return h('li', { class: 'ui-deliveries__resource' }, media, link(name, href), host ? h('span', { class: 'ui-muted', text: host }) : null);
      },
      update: () => {},
    });
    this.el = h('section', { class: 'ui-sec ui-deliveries', attrs: { 'aria-labelledby': 'ui-deliveries-title' }, hidden: true },
      h('h3', { class: 'ui-sec__title', text: 'Entregas', attrs: { id: 'ui-deliveries-title' } }),
      this.nav, this.status, this.retry, this.replyList, this.resources);
  }

  update(agent?: AgentInfo): void {
    const current = this.ctx.store.replaying ? undefined : agent;
    const mockChanged = this.ctx.store.mock && this.agent?.recent !== current?.recent;
    const changed = this.agent?.id !== current?.id || this.agent?.sessionId !== current?.sessionId;
    this.agent = current;
    setHidden(this.el, !current);
    if (!changed && !mockChanged) return;
    if (changed) {
      this.disconnect();
      this.reset();
      this.tab = 'replies';
    }
    if (!current) return;
    if (this.ctx.store.mock) {
      const replies = demoTerminalEntries(current, current.recent).filter((entry) => entry.kind === 'assistant');
      this.accept({ replies, files: [] });
    } else if (this.ctx.store.snapshot?.meta.terminal && isLocalHostname(location.hostname)) {
      this.connect();
    } else {
      this.state = 'unavailable';
      this.render();
    }
  }

  private reset(): void {
    this.replies.clear();
    this.files.clear();
    this.cards.clear();
    this.resourceCards.clear();
    this.truncated = false;
  }

  private disconnect(): void {
    this.source?.close();
    this.source = null;
  }

  private connect(): void {
    const agent = this.agent;
    if (!agent) return;
    this.disconnect();
    this.state = 'loading';
    this.render();
    const url = '/api/agents/' + encodeURIComponent(agent.id) + '/deliveries';
    let source: EventSource;
    try {
      source = new EventSource(url);
    } catch {
      this.state = 'error';
      this.render();
      return;
    }
    this.source = source;
    const receive = (event: Event, reset: boolean) => {
      if (this.source !== source) return;
      const batch = readBatch((event as MessageEvent<string>).data, url);
      if (!batch) return;
      if (reset) this.reset();
      this.accept(batch);
    };
    source.addEventListener('init', (event) => receive(event, true));
    source.addEventListener('append', (event) => receive(event, false));
    source.addEventListener('error', () => {
      if (this.source !== source) return;
      this.state = source.readyState === EventSource.CLOSED ? 'error' : 'reconnecting';
      this.render();
    });
  }

  private accept(batch: DeliveryBatch): void {
    for (const reply of batch.replies) this.replies.set(reply.id, reply);
    for (const file of batch.files) this.files.set(file.reference || file.href, file);
    this.truncated ||= !!batch.truncated;
    while (this.replies.size > LIMIT) {
      this.replies.delete(this.replies.keys().next().value!);
      this.truncated = true;
    }
    while (this.files.size > LIMIT * 2) this.files.delete(this.files.keys().next().value!);
    this.state = 'ready';
    this.render();
  }

  private replyCard(reply: DeliveryReply): HTMLDetailsElement {
    const summary = reply.text.trim().split('\n')[0].replace(/^[#>*\s]+/, '').slice(0, 120) || 'Resposta';
    const body = h('div', { class: 'ui-deliveries__markdown' });
    body.append(renderMarkdown(reply.text, (reference) => this.files.get(reference)?.href ?? webUrl(reference)?.href));
    return h('details', { class: 'ui-deliveries__reply' },
      h('summary', {}, h('span', { text: summary }), h('time', { text: formatClock(reply.at) })), body);
  }

  private resourceList(tab: 'links' | 'files'): Resource[] {
    const seen = new Set<string>();
    const rows: Resource[] = [];
    if (tab === 'files') {
      for (const file of this.files.values()) {
        if (seen.has(file.href)) continue;
        seen.add(file.href);
        rows.push({ href: file.href, name: file.name, file });
        if (rows.length >= LIMIT) return rows;
      }
    }
    for (const reply of [...this.replies.values()].reverse()) {
      for (const ref of deliveryReferences(reply.text)) {
        const url = webUrl(ref.href);
        if (!url || seen.has(url.href) || (tab === 'files') !== !!remoteDeliveryKind(ref)) continue;
        seen.add(url.href);
        rows.push({ href: url.href, name: ref.label, host: url.host });
        if (rows.length >= LIMIT) return rows;
      }
    }
    return rows;
  }

  private render(): void {
    for (const [tab, button] of this.buttons) setAttr(button, 'aria-pressed', String(tab === this.tab));
    const rows = this.tab === 'replies' ? [] : this.resourceList(this.tab);
    const replies = this.tab === 'replies';
    if (replies) {
      this.cards.sync([...this.replies.values()].reverse());
      if (!this.replyList.querySelector('details[open]')) this.replyList.firstElementChild?.setAttribute('open', '');
    }
    this.resourceCards.sync(rows);
    setHidden(this.replyList, !replies);
    setHidden(this.resources, !rows.length);
    setHidden(this.nav, this.state === 'unavailable');
    setHidden(this.retry, this.state !== 'error');
    const count = replies ? this.replies.size : rows.length;
    const message = this.state === 'unavailable' ? 'As entregas estão disponíveis no acesso local ao escritório.'
      : this.state === 'loading' ? 'Carregando entregas…'
      : this.state === 'reconnecting' ? 'Reconectando às entregas…'
      : this.state === 'error' ? 'Não foi possível carregar as entregas desta sessão.'
      : !count ? EMPTY[this.tab]
      : this.truncated && replies ? 'Exibindo as respostas recentes desta sessão.' : '';
    setText(this.status, message);
    setHidden(this.status, !message);
  }
}
