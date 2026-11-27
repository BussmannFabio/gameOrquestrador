import { tokenizeBlocks, tokenizeInline, webUrl, type MdInline } from './markdown';

type Reference = { href: string; label: string; image?: true };
export type DeliveryKind = 'image' | 'audio' | 'video' | 'file';
export type DeliveryFile = { href: string; name: string; kind: DeliveryKind; reference?: string };
export type DeliveryReply = { id: string; at: number; text: string };
export interface DeliveryBatch {
  replies: DeliveryReply[];
  files: DeliveryFile[];
  truncated?: boolean;
}

/** Referências publicadas na resposta, sem vasculhar comandos ou blocos de código. */
export function deliveryReferences(markdown: string): Reference[] {
  const unique = new Map<string, Reference>();
  function add(nodes: MdInline[]): void {
    for (const node of nodes) {
      if (node.type === 'link') unique.set(node.href, { href: node.href, label: node.text || node.href, image: node.image });
      else if (node.type === 'em' || node.type === 'strong') add(node.children);
      else if (node.type === 'code' && /^(?:sandbox:|file:\/\/|\/|[a-z]:[/\\]|\.\.?[/\\])/i.test(node.text)) {
        unique.set(node.text, { href: node.text, label: node.text });
      }
    }
  }
  for (const block of tokenizeBlocks(markdown)) {
    if (block.type === 'list') block.items.forEach((item) => add(tokenizeInline(item.text)));
    else if (block.type !== 'rule' && block.type !== 'code') add(tokenizeInline(block.text));
  }
  return [...unique.values()];
}

export function remoteDeliveryKind(reference: Reference): DeliveryKind | undefined {
  const url = webUrl(reference.href);
  if (!url) return undefined;
  if (reference.image || /\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(url.pathname)) return 'image';
  if (/\.(?:mp4|webm|mov|m4v)$/i.test(url.pathname)) return 'video';
  if (/\.(?:mp3|ogg|m4a|wav|flac)$/i.test(url.pathname)) return 'audio';
  if (/\.(?:pdf|docx|xlsx|pptx|zip|csv|txt|md)$/i.test(url.pathname)) return 'file';
  return undefined;
}
