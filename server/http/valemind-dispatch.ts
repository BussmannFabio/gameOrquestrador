import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { promisify } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  dispatchModelChoice,
  MAX_ATTACHMENT_BYTES,
  MAX_DISPATCH_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
  type DispatchAttachmentPayload,
  type DispatchProvider,
  type ProviderQuotaInfo,
} from '../../shared/valemind-dispatch';
import { parseOrcaAccountQuotas, type ValeMindSource } from '../sources/valemind/source';
import { sendJson } from './app';
import { isLoopbackHost } from './guard';
import { resolveProjectCwd } from './valemind-projects';

const exec = promisify(execFile);
const MAX_DISPATCH_BODY = 36 * 1024 * 1024;
const QUOTA_CACHE_TTL_MS = 15_000;
let launching = false;
let quotaCache: { at: number; data: { ok: boolean; providers: Partial<Record<DispatchProvider, ProviderQuotaInfo>> } } | null = null;

type OrcaResult = { ok: boolean; data?: unknown; error?: { message?: string } };

async function orca(args: string[]): Promise<OrcaResult> {
  const command = process.env.ORCA_BIN || process.env.ORCA_CLI_COMMAND ||
    (process.platform === 'linux' ? 'orca-ide' : 'orca');
  const options = { timeout: 45000, maxBuffer: 2 * 1024 * 1024, windowsHide: true };
  let stdout: string;
  try {
    ({ stdout } = await exec(command, [...args, '--environment', 'local', '--json'], options));
  } catch (error) {
    const output = (error as { stdout?: string }).stdout;
    if (!output) throw new Error('O Orca não respondeu. Confira se ele está aberto e disponível no PATH.');
    stdout = output;
  }
  return JSON.parse(stdout.replace(/^\uFEFF/, '')) as OrcaResult;
}

function isLocalRequest(req: IncomingMessage): boolean {
  const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  return isLoopbackHost(req.headers.host) && isLoopbackHost(remote === '::1' ? '[::1]' : remote);
}

function readDispatchJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_DISPATCH_BODY) {
        over = true;
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) {
        reject(new Error('Anexos excedem o tamanho máximo permitido (25 MB).'));
        return;
      }
      if (!chunks.length) {
        resolve(null);
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null);
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function sanitizeFileName(raw: string, index: number): string {
  const base = basename(raw.replace(/\\/g, '/')).trim();
  const cleaned = base.replace(/[^\w.\-() ]+/g, '_').replace(/\s+/g, '_').replace(/^\.+/, '');
  const safe = cleaned.slice(0, 120);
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

async function saveDispatchAttachments(rawAttachments: unknown): Promise<{ paths: string[]; section: string } | { error: string }> {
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
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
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
    if (usedNames.has(finalName.toLowerCase())) {
      const ext = extname(finalName);
      const stem = finalName.slice(0, finalName.length - ext.length);
      finalName = `${stem}-${i + 1}${ext}`;
    }
    usedNames.add(finalName.toLowerCase());
    const fullPath = join(batchDir, finalName);
    await writeFile(fullPath, file.buffer);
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

export async function getValeMindQuotas(
  req: IncomingMessage,
  res: ServerResponse,
  runOrca = orca,
  source?: ValeMindSource,
) {
  if (!isLocalRequest(req)) {
    return sendJson(res, 403, { error: 'Acesso restrito ao escritório local.' });
  }
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Use GET.' });

  const now = Date.now();
  if (quotaCache && now - quotaCache.at < QUOTA_CACHE_TTL_MS) {
    return sendJson(res, 200, quotaCache.data);
  }

  const fromDaemon = source ? { ...source.cachedQuotas() } : {};
  try {
    const response = await runOrca(['account', 'list']);
    const fromOrca = response.ok ? parseOrcaAccountQuotas(response.data) : {};
    const merged = { ...fromOrca, ...fromDaemon };
    const data = { ok: Object.keys(merged).length > 0 || response.ok, providers: merged };
    quotaCache = { at: now, data };
    return sendJson(res, 200, data);
  } catch {
    const data = { ok: Object.keys(fromDaemon).length > 0, providers: fromDaemon };
    quotaCache = { at: now, data };
    return sendJson(res, 200, data);
  }
}

export async function dispatchValeMind(
  req: IncomingMessage,
  res: ServerResponse,
  runOrca = orca,
  source?: ValeMindSource,
) {
  if (!isLocalRequest(req)) {
    return sendJson(res, 403, { error: 'Envie a tarefa pelo escritório neste computador.' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST.' });
  if (launching) return sendJson(res, 409, { error: 'Uma sessão já está sendo iniciada.' });
  launching = true;
  try {
    const data = await readDispatchJson(req);
    const { project, provider, model, effort, prompt, folder, linkedProject, prospectName, replaceAgentId, attachments, executionMode } = data ?? {};
    const oldAgentId = typeof replaceAgentId === 'string' && replaceAgentId.trim() ? replaceAgentId.trim() : undefined;
    const mode = executionMode === 'direct' || executionMode === 'orca' ? executionMode : 'auto';
    if (typeof project !== 'string' || !project.trim() ||
      (provider !== 'codex' && provider !== 'gemini' && provider !== 'antigravity') ||
      typeof prompt !== 'string' || !prompt.startsWith(`[VM:${project}:`) || prompt.length > 16000 ||
      typeof model !== 'string' || (model && !/^[a-zA-Z0-9][\w./:-]{0,99}$/.test(model))) {
      return sendJson(res, 400, { error: 'Confira o projeto, provedor, modelo e tarefa.' });
    }
    const choice = dispatchModelChoice(provider, model, effort);
    if ('error' in choice) return sendJson(res, 400, { error: choice.error });

    const resolved = await resolveProjectCwd(project, {
      folder: typeof folder === 'string' ? folder : undefined,
      linkedProject: typeof linkedProject === 'string' ? linkedProject : undefined,
      prospectName: typeof prospectName === 'string' ? prospectName : undefined,
    });
    if ('error' in resolved) return sendJson(res, 400, { error: resolved.error });
    const cwd = resolved.cwd;

    const saved = await saveDispatchAttachments(attachments);
    if ('error' in saved) return sendJson(res, 400, { error: saved.error });
    const fullPrompt = `${prompt}${resolved.linkSection}${saved.section}`;

    // Modo Direto (sem depender do Orca): executa agy / codex / gemini localmente e anima o agente no mapa.
    if (mode === 'direct') {
      if (!source) return sendJson(res, 500, { error: 'Executor direto indisponível nesta instância.' });
      if (oldAgentId) source.retireAgent(oldAgentId);
      const launched = source.launchDirectCli({
        project,
        provider,
        model: choice.model,
        effort: choice.effort,
        cwd,
        prompt: fullPrompt,
      });
      return sendJson(res, 202, {
        accepted: true,
        via: 'direct',
        agentId: launched.id,
        attachments: saved.paths.length,
      });
    }

    // Tenta via Orca; em modo 'auto', cai automaticamente para CLI direta se o Orca estiver fechado.
    try {
      const selector = 'path:' + cwd;
      const workspace = await runOrca(['worktree', 'show', '--worktree', selector]);
      if (!workspace.ok) {
        const added = await runOrca(['repo', 'add', '--path', cwd, '--kind', 'folder']);
        if (!added.ok) throw new Error(added.error?.message ?? 'O Orca não abriu a pasta.');
      }
      const args = ['agent', 'launch', '--agent', provider, '--worktree', selector, '--surface', 'terminal', '--prompt', fullPrompt];
      if (choice.model) args.push('--model', choice.model);
      if (choice.effort) args.push('--effort', choice.effort);
      const launch = await runOrca(args);
      if (!launch.ok) throw new Error(launch.error?.message ?? 'O Orca não confirmou a abertura da sessão.');

      if (oldAgentId && source) source.retireAgent(oldAgentId);
      // Garante que agentes Antigravity / Gemini lançados pelo Orca também apareçam animados no mapa.
      let agentId: string | undefined;
      if (source && (provider === 'antigravity' || provider === 'gemini')) {
        agentId = source.trackOrcaSession({
          project,
          provider,
          model: choice.model,
          effort: choice.effort,
          cwd,
          prompt: fullPrompt,
        });
      }
      return sendJson(res, 202, {
        accepted: true,
        via: 'orca',
        agentId,
        attachments: saved.paths.length,
      });
    } catch (orcaError) {
      if (mode === 'auto' && source) {
        if (oldAgentId) source.retireAgent(oldAgentId);
        const launched = source.launchDirectCli({
          project,
          provider,
          model: choice.model,
          effort: choice.effort,
          cwd,
          prompt: fullPrompt,
        });
        return sendJson(res, 202, {
          accepted: true,
          via: 'direct-fallback',
          agentId: launched.id,
          attachments: saved.paths.length,
        });
      }
      return sendJson(res, 502, {
        error: orcaError instanceof Error ? orcaError.message : 'Falha ao abrir a sessão no Orca.',
      });
    }
  } catch (error) {
    return sendJson(res, 502, { error: error instanceof Error ? error.message : 'Falha ao abrir a sessão.' });
  } finally {
    launching = false;
  }
}
