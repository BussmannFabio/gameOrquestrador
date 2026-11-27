import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { MAX_ATTACHMENT_BYTES, MAX_DISPATCH_ATTACHMENTS, MAX_TOTAL_ATTACHMENT_BYTES, type DispatchAttachmentPayload } from '../../shared/valemind-dispatch';

export const MAX_ATTACHMENT_REQUEST_BYTES = 36 * 1024 * 1024;

function sanitizeFileName(raw: string, index: number): string {
  const base = basename(raw.replace(/\\/g, '/')).trim();
  const cleaned = base.replace(/[^\w.\-() ]+/g, '_').replace(/\s+/g, '_').replace(/^\.+/, '');
  const safe = cleaned.slice(0, 120).replace(/[. ]+$/, '');
  if (/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(safe)) return 'anexo-' + (index + 1) + '-' + safe;
  return safe || `anexo-${index + 1}.bin`;
}

function attachmentTag(name: string, mime = ''): string {
  const ext = extname(name).toLowerCase();
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'].includes(ext)) return 'IMAGEM';
  if (mime === 'application/pdf' || ext === '.pdf') return 'PDF';
  if (mime.startsWith('audio/') || mime.startsWith('video/') || ['.mp3', '.wav', '.m4a', '.mp4', '.webm', '.mov'].includes(ext)) return 'MÍDIA';
  if (['.doc', '.docx', '.odt', '.rtf', '.txt', '.md', '.csv', '.json', '.xml', '.xls', '.xlsx', '.ppt', '.pptx'].includes(ext)) return 'DOCUMENTO';
  return 'ARQUIVO';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function saveValeMindAttachments(rawAttachments: unknown): Promise<{ paths: string[]; section: string } | { error: string }> {
  if (rawAttachments === undefined || rawAttachments === null) return { paths: [], section: '' };
  if (!Array.isArray(rawAttachments)) return { error: 'Lista de anexos inválida.' };
  if (rawAttachments.length === 0) return { paths: [], section: '' };
  if (rawAttachments.length > MAX_DISPATCH_ATTACHMENTS) {
    return { error: `Envie no máximo ${MAX_DISPATCH_ATTACHMENTS} anexos por tarefa.` };
  }

  const decoded: Array<{ name: string; type: string; buffer: Buffer }> = [];
  let totalBytes = 0;

  for (let i = 0; i < rawAttachments.length; i++) {
    const item = rawAttachments[i] as Partial<DispatchAttachmentPayload> | null;
    if (!item || typeof item.name !== 'string' || typeof item.dataBase64 !== 'string' || !item.dataBase64.trim()) {
      return { error: 'Um dos anexos está incompleto ou inválido.' };
    }
    const base64 = item.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    if (base64.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
      return { error: `O anexo "${item.name}" não contém dados base64 válidos.` };
    }
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0) return { error: `O anexo "${item.name}" está vazio.` };
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      return { error: `O anexo "${item.name}" ultrapassa o limite de 15 MB.` };
    }
    totalBytes += buffer.length;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      return { error: 'O tamanho total dos anexos ultrapassa 25 MB.' };
    }
    decoded.push({
      name: sanitizeFileName(item.name, i),
      type: typeof item.type === 'string' ? item.type : '',
      buffer,
    });
  }

  const batchDir = join(homedir(), '.habblaud', 'valemind-attachments', `${Date.now()}-${randomUUID().slice(0, 8)}`);
  await mkdir(batchDir, { recursive: true });

  const lines: string[] = [];
  const paths: string[] = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < decoded.length; i++) {
    const file = decoded[i];
    let finalName = file.name;
    let suffix = i + 1;
    while (usedNames.has(finalName.toLowerCase())) {
      const ext = extname(finalName);
      const stem = finalName.slice(0, finalName.length - ext.length);
      finalName = `${stem}-${suffix++}${ext}`;
    }
    usedNames.add(finalName.toLowerCase());
    const fullPath = join(batchDir, finalName);
    await writeFile(fullPath, file.buffer, { flag: 'wx' });
    paths.push(fullPath);
    const tag = attachmentTag(finalName, file.type);
    lines.push(`- [${tag}] ${finalName} (${formatBytes(file.buffer.length)}): ${fullPath}`);
  }

  const section = [
    '',
    '[MÍDIAS E DOCUMENTOS ANEXADOS]',
    'Leia/inspecione os arquivos abaixo pelos caminhos absolutos antes de executar a tarefa:',
    ...lines,
  ].join('\n');

  return { paths, section };
}
