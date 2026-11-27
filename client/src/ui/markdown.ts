import { tokenizeBlocks, tokenizeInline, type MdInline } from '../../../shared/markdown';
export { tokenizeBlocks, tokenizeInline, type MdBlock } from '../../../shared/markdown';

// ---------------------------------------------------------------- montagem (DOM)

/** Marcadores de lista por nível, como no Claude Code. */
const BULLETS = ['•', '◦', '▪', '▫'];

type LinkResolver = (reference: string) => string | undefined;

function appendInline(parent: HTMLElement, nodes: readonly MdInline[], resolveLink?: LinkResolver): void {
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        parent.append(document.createTextNode(n.text));
        break;
      case 'code': {
        const el = document.createElement('code');
        el.className = 'ui-md__code';
        el.textContent = n.text;
        parent.append(el);
        break;
      }
      case 'strong':
      case 'em': {
        const el = document.createElement(n.type);
        appendInline(el, n.children, resolveLink);
        parent.append(el);
        break;
      }
      case 'link': {
        const href = resolveLink?.(n.href);
        const el = document.createElement(href ? 'a' : 'span');
        el.className = 'ui-md__link';
        el.textContent = n.text || n.href;
        el.title = href ? (n.text || n.href) : n.href;
        if (href && el instanceof HTMLAnchorElement) {
          el.href = href;
          el.target = '_blank';
          el.rel = 'noopener noreferrer';
        }
        parent.append(el);
        break;
      }
    }
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = cls;
  return node;
}

/** Monta o markdown como nós de DOM (só textContent: seguro para texto vindo do transcript). */
export function renderMarkdown(src: string, resolveLink?: LinkResolver): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const b of tokenizeBlocks(src)) {
    switch (b.type) {
      case 'paragraph': {
        const p = el('p', 'ui-md__p');
        appendInline(p, tokenizeInline(b.text), resolveLink);
        frag.append(p);
        break;
      }
      case 'heading': {
        const p = el('p', `ui-md__h ui-md__h${Math.min(b.level, 3)}`);
        appendInline(p, tokenizeInline(b.text), resolveLink);
        frag.append(p);
        break;
      }
      case 'code': {
        const box = el('div', 'ui-md__block');
        if (b.lang) {
          const lang = el('span', 'ui-md__lang');
          lang.textContent = b.lang;
          box.append(lang);
        }
        const pre = el('pre', 'ui-md__pre');
        pre.textContent = b.text;
        box.append(pre);
        frag.append(box);
        break;
      }
      case 'list': {
        const list = el(b.ordered ? 'ol' : 'ul', 'ui-md__list');
        for (const it of b.items) {
          const li = el('li', 'ui-md__li');
          li.style.setProperty('--d', String(it.depth));
          const mark = el('span', 'ui-md__mark');
          mark.textContent = it.ordered ? it.marker : BULLETS[it.depth % BULLETS.length];
          mark.setAttribute('aria-hidden', 'true');
          const body = el('span', 'ui-md__item');
          appendInline(body, tokenizeInline(it.text), resolveLink);
          li.append(mark, body);
          list.append(li);
        }
        frag.append(list);
        break;
      }
      case 'quote': {
        const q = el('blockquote', 'ui-md__quote');
        appendInline(q, tokenizeInline(b.text), resolveLink);
        frag.append(q);
        break;
      }
      case 'table': {
        const pre = el('pre', 'ui-md__table');
        pre.textContent = b.text;
        frag.append(pre);
        break;
      }
      case 'rule':
        frag.append(el('hr', 'ui-md__rule'));
        break;
    }
  }
  return frag;
}
