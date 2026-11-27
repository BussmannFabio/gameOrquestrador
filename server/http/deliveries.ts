import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, readdirSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DeliveryFile, DeliveryKind } from '../../shared/deliveries';
import type { AgentInfo } from '../../shared/types';

const MEDIA: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.flac': 'audio/flac',
};
const DOWNLOAD = new Set(['.pdf', '.svg', '.docx', '.xlsx', '.pptx', '.zip', '.md', '.txt', '.csv', '.html']);
const SESSION_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const MAX_GENERATED = 60;

function within(root: string, file: string): boolean {
  const path = relative(root, file);
  return !!path && !isAbsolute(path) && path.split(sep).every((segment) => !segment.startsWith('.') && segment.toLowerCase() !== 'node_modules');
}

function localPath(reference: string, cwd: string): string | undefined {
  if (!reference || reference.length > 2_048 || /[\u0000-\u001f]/.test(reference)) return undefined;
  try {
    let path = reference.replace(/#L?\d+(?:-L?\d+)?$/i, '').replace(/:\d+(?::\d+)?$/, '');
    if (path.startsWith('file://')) {
      const url = new URL(path);
      if (url.hostname) return undefined;
      path = fileURLToPath(url);
    } else {
      path = decodeURIComponent(path.replace(/^sandbox:(?=\/mnt\/data\/)/, ''));
    }
    if (process.platform === 'win32' && /^\/[a-z]:\//i.test(path)) path = path.slice(1);
    if (/^(?:[/\\]{2}|~)|[\u0000-\u001f]/.test(path) || /^[a-z][a-z\d+.-]*:(?![/\\])/i.test(path)) return undefined;
    const drive = process.platform === 'win32' ? path.replace(/^[a-z]:[/\\]/i, '') : path;
    if (drive.includes(':')) return undefined;
    if (isAbsolute(path)) return resolve(path);
    return isAbsolute(cwd) ? resolve(cwd, path) : undefined;
  } catch {
    return undefined;
  }
}

function fileType(path: string): { mime: string; kind: DeliveryKind } | undefined {
  const ext = extname(path).toLowerCase();
  const mime = MEDIA[ext];
  if (mime) return { mime, kind: mime.split('/')[0] as DeliveryKind };
  if (DOWNLOAD.has(ext)) return { mime: 'application/octet-stream', kind: 'file' };
  return undefined;
}

function byteRange(raw: string, size: number): { start: number; end: number } | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(raw);
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < size ? { start, end } : undefined;
}

export class DeliveryFiles {
  private readonly secret = randomBytes(32);

  constructor(
    private readonly agent: (id: string) => AgentInfo | undefined,
    private readonly accountDir?: (id: string) => string | undefined,
  ) {}

  private generatedDirs(agent: AgentInfo): string[] {
    if (agent.provider !== 'codex' || !SESSION_ID.test(agent.sessionId)) return [];
    const account = this.accountDir?.(agent.account);
    const roots = [account, join(homedir(), '.codex')].filter((dir): dir is string => !!dir && isAbsolute(dir));
    return [...new Set(roots.map((dir) => join(dir, 'generated_images', agent.sessionId)))].filter((dir) => {
      try {
        const accountRoot = realpathSync(resolve(dir, '..', '..'));
        return relative(accountRoot, realpathSync(dir)) === join('generated_images', agent.sessionId);
      } catch {
        return false;
      }
    });
  }

  private find(agent: AgentInfo, candidate: string) {
    const type = fileType(candidate);
    if (!type) return undefined;
    const workspace = agent.roomId;
    const workspaceRoot = isAbsolute(workspace) ? resolve(workspace) : '';
    const roots = this.generatedDirs(agent);
    if (workspaceRoot && workspaceRoot !== resolve(homedir()) && resolve(workspaceRoot, '..') !== workspaceRoot) roots.push(workspaceRoot);
    if (process.platform !== 'win32') roots.push('/mnt/data');
    try {
      const path = realpathSync(candidate);
      if (extname(path).toLowerCase() !== extname(candidate).toLowerCase()) return undefined;
      const inside = roots.some((root) => {
        if (!within(root, candidate)) return false;
        const realRoot = realpathSync(root);
        return relative(realRoot, homedir()) !== '' && resolve(realRoot, '..') !== realRoot && within(realRoot, path);
      });
      if (!inside) return undefined;
      const stat = statSync(path);
      return stat.isFile() ? { ...type, path, name: basename(path), size: stat.size, at: stat.mtimeMs } : undefined;
    } catch {
      return undefined;
    }
  }

  private signature(value: string): Buffer {
    return createHmac('sha256', this.secret).update(value).digest();
  }

  private link(agent: AgentInfo, candidate: string, reference?: string): (DeliveryFile & { at: number }) | undefined {
    const file = this.find(agent, candidate);
    if (!file) return undefined;
    const value = Buffer.from(JSON.stringify([agent.id, agent.sessionId, candidate])).toString('base64url');
    const token = value + '.' + this.signature(value).toString('base64url');
    return {
      href: '/api/agents/' + encodeURIComponent(agent.id) + '/deliveries/files/' + token,
      name: file.name, kind: file.kind, at: file.at, ...(reference ? { reference } : {}),
    };
  }

  reference(agentId: string, reference: string): DeliveryFile | undefined {
    const agent = this.agent(agentId);
    if (!agent) return undefined;
    const candidate = localPath(reference, agent.roomId);
    return candidate ? this.link(agent, candidate, reference) : undefined;
  }

  generated(agentId: string): DeliveryFile[] {
    const agent = this.agent(agentId);
    if (!agent) return [];
    return this.generatedDirs(agent).flatMap((dir) => {
      try {
        return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          if (!entry.isFile() || fileType(entry.name)?.kind !== 'image') return [];
          return this.link(agent, join(dir, entry.name)) ?? [];
        });
      } catch {
        return [];
      }
    }).sort((a, b) => b.at - a.at).slice(0, MAX_GENERATED);
  }

  serve(req: IncomingMessage, res: ServerResponse, agentId: string, token: string): void {
    const agent = this.agent(agentId);
    const parts = token.length <= 12_000 && /^([\w-]+)\.([\w-]{43})$/.exec(token);
    if (!agent || !parts || !timingSafeEqual(this.signature(parts[1]), Buffer.from(parts[2], 'base64url'))) {
      res.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    let file: ReturnType<DeliveryFiles['find']>;
    try {
      const [id, session, candidate] = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (id === agentId && session === agent.sessionId) file = this.find(agent, candidate);
    } catch {
      // Invalid token.
    }
    if (!file) {
      res.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    const range = req.headers.range ? byteRange(req.headers.range, file.size) : undefined;
    if (req.headers.range && !range) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + file.size, 'Cache-Control': 'no-store' }).end();
      return;
    }
    const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16));
    res.writeHead(range ? 206 : 200, {
      'Content-Type': file.mime,
      'Content-Length': range ? range.end - range.start + 1 : file.size,
      'Content-Disposition': (file.kind === 'file' ? 'attachment' : 'inline') + "; filename*=UTF-8''" + encoded,
      'Accept-Ranges': 'bytes',
      ...(range ? { 'Content-Range': 'bytes ' + range.start + '-' + range.end + '/' + file.size } : {}),
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return void res.end();
    const stream = createReadStream(file.path, range);
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
}
