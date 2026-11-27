import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  dispatchModelChoice,
  type DispatchProvider,
  type ProviderQuotaInfo,
} from '../../shared/valemind-dispatch';
import { orca } from '../sources/valemind/orca';
import { parseOrcaAccountQuotas, type ValeMindSource } from '../sources/valemind/source';
import { readJson, HttpError, sendJson } from './app';
import { isLoopbackHost } from './guard';
import { MAX_ATTACHMENT_REQUEST_BYTES, saveValeMindAttachments } from './valemind-attachments';
import { resolveProjectCwd } from './valemind-projects';

const QUOTA_CACHE_TTL_MS = 15_000;
let launching = false;
let quotaCache: { at: number; data: { ok: boolean; providers: Partial<Record<DispatchProvider, ProviderQuotaInfo>> } } | null = null;

function isLocalRequest(req: IncomingMessage): boolean {
  const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  return isLoopbackHost(req.headers.host) && isLoopbackHost(remote === '::1' ? '[::1]' : remote);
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
    const data = await readJson(req, MAX_ATTACHMENT_REQUEST_BYTES) as Record<string, unknown> | null;
    const { project, provider, model, effort, prompt, folder, linkedProject, prospectName, replaceAgentId, attachments, executionMode, scope, pcFolder } = data ?? {};
    const oldAgentId = typeof replaceAgentId === 'string' && replaceAgentId.trim() ? replaceAgentId.trim() : undefined;
    const mode = executionMode === 'direct' || executionMode === 'orca' ? executionMode : 'auto';
    if (typeof project !== 'string' || !project.trim() ||
      (provider !== 'codex' && provider !== 'gemini' && provider !== 'antigravity') ||
      typeof prompt !== 'string' || !prompt.startsWith(`[VM:${project}:`) || prompt.length > 24000 ||
      typeof model !== 'string' || (model && !/^[a-zA-Z0-9][\w./:-]{0,99}$/.test(model))) {
      return sendJson(res, 400, { error: 'Confira o projeto, provedor, modelo e tarefa.' });
    }
    const choice = dispatchModelChoice(provider, model, effort);
    if ('error' in choice) return sendJson(res, 400, { error: choice.error });

    const resolved = await resolveProjectCwd(project, {
      folder: typeof folder === 'string' ? folder : undefined,
      linkedProject: typeof linkedProject === 'string' ? linkedProject : undefined,
      prospectName: typeof prospectName === 'string' ? prospectName : undefined,
      scope: scope === 'pc' ? 'pc' : 'project',
      pcFolder: typeof pcFolder === 'string' ? pcFolder : undefined,
    });
    if ('error' in resolved) return sendJson(res, 400, { error: resolved.error });
    const cwd = resolved.cwd;

    const saved = await saveValeMindAttachments(attachments);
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
        const outcome = (launch.data as { outcome?: { kind?: unknown; handle?: unknown } } | undefined)?.outcome;
        const handle = outcome?.kind === 'terminal' && typeof outcome.handle === 'string' ? outcome.handle : undefined;
        agentId = source.trackOrcaSession({
          project,
          provider,
          model: choice.model,
          effort: choice.effort,
          cwd,
          prompt: fullPrompt,
        }, handle);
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
    if (error instanceof HttpError) return sendJson(res, error.status, { error: error.message });
    return sendJson(res, 502, { error: error instanceof Error ? error.message : 'Falha ao abrir a sessão.' });
  } finally {
    launching = false;
  }
}
