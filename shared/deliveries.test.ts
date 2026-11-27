import { describe, expect, it } from 'vitest';
import { deliveryReferences, remoteDeliveryKind } from './deliveries';
import { webUrl } from './markdown';

describe('referências de entregas', () => {
  it('identifica links simples, mídias e caminhos publicados, preservando o código como texto', () => {
    const refs = deliveryReferences([
      '- **[PR](https://example.com/pr_(draft))**.',
      '- ![Prévia](https://example.com/render?id=1)',
      '- [Relatório](<sandbox:/mnt/data/relatório de hoje.pdf>)',
      '- https://example.com/docs.',
      '',
      '~~~',
      'https://example.com/interno',
      '~~~',
    ].join('\n'));
    expect(refs.map((ref) => ref.href)).toEqual([
      'https://example.com/pr_(draft)', 'https://example.com/render?id=1', 'sandbox:/mnt/data/relatório de hoje.pdf', 'https://example.com/docs',
    ]);
    expect(remoteDeliveryKind(refs[1])).toBe('image');
    expect(remoteDeliveryKind({ href: 'https://example.com/v.webm?x=1', label: 'Vídeo' })).toBe('video');
  });

  it('recusa esquemas ativos, URLs relativas e credenciais em links externos', () => {
    for (const href of ['javascript:alert(1)', 'data:image/svg+xml,x', 'file:///tmp/file', '//exemplo.com/x', 'https://user:pass@exemplo.com/']) {
      expect(webUrl(href)).toBeUndefined();
    }
  });
});
