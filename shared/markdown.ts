// Tokenização de Markdown para as respostas dos agentes.

export type MdInline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; children: MdInline[] }
  | { type: 'em'; children: MdInline[] }
  | { type: 'link'; text: string; href: string; image?: true };

export interface MdListItem {
  /** Nível de aninhamento (0 = primeiro nível). */
  depth: number;
  /** Marcador original: "-", "*", "+" ou "1.", "2)"... */
  marker: string;
  ordered: boolean;
  text: string;
}

export type MdBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; lang: string; text: string }
  | { type: 'list'; ordered: boolean; items: MdListItem[] }
  | { type: 'quote'; text: string }
  | { type: 'table'; text: string }
  | { type: 'rule' };

const MAX_DEPTH = 5;

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING_RE = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*$/;
const RULE_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE_RE = /^ {0,3}>\s?(.*)$/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
/** Linha separadora de tabela: | --- | :---: | (com ou sem as barras das pontas). */
const TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$|^\s*\|\s*:?-+:?\s*\|\s*$/;

function isFenceClose(line: string, fence: string): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return !!m && m[1][0] === fence[0] && m[1].length >= fence.length;
}

function isTableStart(lines: readonly string[], i: number): boolean {
  const line = lines[i];
  if (!line.includes('|')) return false;
  if (i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) return true;
  // Sem separador: só conta como tabela se houver ao menos duas linhas seguidas começando com "|".
  return line.trimStart().startsWith('|') && i + 1 < lines.length && lines[i + 1].trimStart().startsWith('|');
}

/** Uma linha que interrompe um parágrafo (começa outro bloco). */
function startsBlock(lines: readonly string[], i: number): boolean {
  const line = lines[i];
  if (FENCE_RE.test(line) || HEADING_RE.test(line) || QUOTE_RE.test(line) || RULE_RE.test(line)) return true;
  const li = LIST_RE.exec(line);
  // Como no CommonMark, uma lista numerada só interrompe um parágrafo se começar em 1.
  if (li && (!/^\d/.test(li[2]) || /^1[.)]$/.test(li[2]))) return true;
  return isTableStart(lines, i);
}

const blank = (line: string) => line.trim() === '';

/** Divide o texto em blocos. Puro. */
export function tokenizeBlocks(src: string): MdBlock[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) {
      i++;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const indent = line.length - line.trimStart().length;
      const body: string[] = [];
      i++;
      // Bloco sem fechamento (resposta ainda sendo escrita ou cortada): vai até o fim.
      while (i < lines.length && !isFenceClose(lines[i], fence[1])) {
        body.push(lines[i].replace(new RegExp(`^ {0,${indent}}`), ''));
        i++;
      }
      i++;
      out.push({ type: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      out.push({ type: 'heading', level: heading[1].length, text: (heading[2] ?? '').replace(/\s+#+$/, '') });
      i++;
      continue;
    }

    if (RULE_RE.test(line)) {
      out.push({ type: 'rule' });
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const rows: string[] = [];
      while (i < lines.length && !blank(lines[i]) && lines[i].includes('|')) rows.push(lines[i++]);
      out.push({ type: 'table', text: rows.join('\n') });
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const body: string[] = [];
      let m: RegExpExecArray | null;
      while (i < lines.length && (m = QUOTE_RE.exec(lines[i]))) {
        body.push(m[1]);
        i++;
      }
      out.push({ type: 'quote', text: body.join('\n') });
      continue;
    }

    if (LIST_RE.test(line)) {
      const items: MdListItem[] = [];
      const indents: number[] = [];
      const indentOf = (m: RegExpExecArray) => m[1].replace(/\t/g, '    ').length;
      // Trocar de marcador para número (ou o contrário) no primeiro nível começa outra lista.
      const sameList = (m: RegExpExecArray) => !items.length || indentOf(m) > indents[0] || /^\d/.test(m[2]) === items[0].ordered;
      while (i < lines.length) {
        const cur = lines[i];
        const m = LIST_RE.exec(cur);
        if (m && sameList(m)) {
          const indent = indentOf(m);
          while (indents.length && indent < indents[indents.length - 1]) indents.pop();
          if (!indents.length || indent > indents[indents.length - 1]) indents.push(indent);
          const ordered = /^\d/.test(m[2]);
          items.push({ depth: Math.min(MAX_DEPTH, indents.length - 1), marker: m[2], ordered, text: m[3] });
          i++;
          continue;
        }
        if (blank(cur)) {
          // Lista "solta" (itens separados por linha em branco): continua se o próximo item vier logo depois.
          let j = i;
          while (j < lines.length && blank(lines[j])) j++;
          const next = j < lines.length ? LIST_RE.exec(lines[j]) : null;
          if (next && sameList(next)) {
            i = j;
            continue;
          }
          break;
        }
        // Continuação do item anterior (linha recuada que não é outro bloco).
        if (/^\s{2,}\S/.test(cur) && !FENCE_RE.test(cur)) {
          items[items.length - 1].text += `\n${cur.trim()}`;
          i++;
          continue;
        }
        break;
      }
      out.push({ type: 'list', ordered: items[0].ordered, items });
      continue;
    }

    const para: string[] = [line];
    i++;
    while (i < lines.length && !blank(lines[i]) && !startsBlock(lines, i)) para.push(lines[i++]);
    out.push({ type: 'paragraph', text: para.join('\n') });
  }
  return out;
}

const PUNCT = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;
const LINK = /^(?<image>!)?\[(?<text>[^\]\n]*)\]\(\s*(?:<(?<angle>[^>\n]+)>|(?<href>(?:[^\s()<>]|\([^()\n]*\))+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/;
const AUTOLINK = /^<(https?:\/\/[^<>\s]+)>/i;
const WEB_URL = /^https?:\/\/[^\s<>"'`[\]\u0000-\u001f]+/i;

export function webUrl(raw: string): URL | undefined {
  if (!/^https?:\/\//i.test(raw)) return undefined;
  try {
    const url = new URL(raw);
    return url.username || url.password ? undefined : url;
  } catch {
    return undefined;
  }
}

function pushText(out: MdInline[], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last?.type === 'text') last.text += text;
  else out.push({ type: 'text', text });
}

/** Fim de um delimitador simples (* ou _) a partir de `from`, pulando os duplos (**, __). -1 se não houver. */
function findSingleClose(src: string, from: number, ch: string): number {
  let j = from;
  while (j < src.length) {
    if (src[j] === '\\') {
      j += 2;
      continue;
    }
    if (src[j] === '`') {
      // Não fecha dentro de código inline.
      const end = src.indexOf('`', j + 1);
      if (end === -1) return -1;
      j = end + 1;
      continue;
    }
    if (src[j] === ch) {
      if (src[j + 1] === ch) {
        j += 2;
        continue;
      }
      if (!/\s/.test(src[j - 1] ?? ' ') && (ch !== '_' || !WORD.test(src[j + 1] ?? ''))) return j;
    }
    j++;
  }
  return -1;
}

/** Trechos inline de uma linha/parágrafo (código, negrito, itálico, links). Puro. */
export function tokenizeInline(src: string): MdInline[] {
  const out: MdInline[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    if (ch === '\\' && i + 1 < src.length && PUNCT.test(src[i + 1])) {
      pushText(out, src[i + 1]);
      i += 2;
      continue;
    }

    if (ch === '`') {
      let run = 1;
      while (src[i + run] === '`') run++;
      const fence = '`'.repeat(run);
      let j = src.indexOf(fence, i + run);
      // A sequência de fechamento precisa ter exatamente o mesmo tamanho.
      while (j !== -1 && src[j + run] === '`') {
        let k = j;
        while (src[k] === '`') k++;
        j = src.indexOf(fence, k);
      }
      if (j === -1) {
        pushText(out, fence);
        i += run;
        continue;
      }
      let code = src.slice(i + run, j).replace(/\n/g, ' ');
      if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
      out.push({ type: 'code', text: code });
      i = j + run;
      continue;
    }

    if (ch === '[' || (ch === '!' && src[i + 1] === '[')) {
      const match = LINK.exec(src.slice(i));
      if (match?.groups) {
        const { image, text, angle, href } = match.groups;
        out.push({ type: 'link', text, href: angle ?? href, ...(image ? { image: true } : {}) });
        i += match[0].length;
        continue;
      }
    }

    const angleUrl = ch === '<' ? AUTOLINK.exec(src.slice(i)) : null;
    if (angleUrl) {
      out.push({ type: 'link', text: angleUrl[1], href: angleUrl[1] });
      i += angleUrl[0].length;
      continue;
    }
    if ((ch === 'h' || ch === 'H') && (i === 0 || /[\s("'=]/.test(src[i - 1]))) {
      const raw = WEB_URL.exec(src.slice(i))?.[0];
      if (raw) {
        let url = raw.replace(/[.,;:!?]+$/, '');
        while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1);
        out.push({ type: 'link', text: url, href: url });
        i += url.length;
        continue;
      }
    }

    if ((ch === '*' || ch === '_') && src[i + 1] === ch) {
      const prev = src[i - 1] ?? ' ';
      const opensOk = !/\s/.test(src[i + 2] ?? ' ') && (ch === '*' || !WORD.test(prev));
      const close = opensOk ? src.indexOf(ch + ch, i + 2) : -1;
      if (close > i + 2 && !/\s/.test(src[close - 1]) && (ch === '*' || !WORD.test(src[close + 2] ?? ''))) {
        out.push({ type: 'strong', children: tokenizeInline(src.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
      pushText(out, ch + ch);
      i += 2;
      continue;
    }

    if (ch === '*' || ch === '_') {
      const prev = src[i - 1] ?? ' ';
      const opensOk = !/\s/.test(src[i + 1] ?? ' ') && (ch === '*' || !WORD.test(prev));
      const close = opensOk ? findSingleClose(src, i + 1, ch) : -1;
      if (close > i + 1) {
        out.push({ type: 'em', children: tokenizeInline(src.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    }

    pushText(out, ch);
    i++;
  }
  return out;
}

