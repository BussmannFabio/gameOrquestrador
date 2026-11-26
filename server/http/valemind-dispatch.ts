import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { projectForPath } from '../../shared/valemind-projects';
import { readJson, sendJson } from './app';
import { isLoopbackHost } from './guard';

const exec = promisify(execFile);
const folders: Record<string, string> = { 'erp-kellynha': 'kellynha-PI', 'real-mercado': 'RealMercadoWebAPP', 'vale-mind': 'valemind' };
let launching = false;

async function orca(args: string[]) {
  const command = process.env.ORCA_BIN || process.env.ORCA_CLI_COMMAND ||
    (process.platform === 'linux' ? 'orca-ide' : 'orca');
  const options = { timeout: 45000, maxBuffer: 2 * 1024 * 1024, windowsHide: true };
  let stdout: string;
  try {
    ({ stdout } = await exec(command, [...args, '--environment', 'local', '--json'], options));
  } catch (error) {
    const output = (error as {stdout?: string}).stdout;
    if (!output) throw new Error('O Orca não respondeu. Confira se ele está aberto e disponível no PATH.');
    stdout = output;
  }
  return JSON.parse(stdout.replace(/^\uFEFF/, '')) as { ok: boolean; error?: {message?: string} };
}

export async function dispatchValeMind(req: IncomingMessage, res: ServerResponse) {
  if (!isLoopbackHost(req.headers.host) || !isLoopbackHost(req.socket.remoteAddress?.replace(/^::ffff:/, '') === '::1' ? '[::1]' : req.socket.remoteAddress?.replace(/^::ffff:/, ''))) {
    return sendJson(res, 403, { error: 'Envie a tarefa pelo escritório neste computador.' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST.' });
  if (launching) return sendJson(res, 409, { error: 'O Orca já está abrindo uma sessão.' });
  launching = true;
  try {
    const data = await readJson(req) as Record<string, unknown> | null;
    const { project, provider, model, prompt, folder } = data ?? {};
    if (typeof project !== 'string' || !Object.hasOwn(folders, project) ||
      (provider !== 'codex' && provider !== 'gemini' && provider !== 'antigravity') ||
      typeof prompt !== 'string' || !prompt.startsWith(`[VM:${project}:`) || prompt.length > 12000 ||
      typeof model !== 'string' || (model && !/^[a-zA-Z0-9][\w./:-]{0,99}$/.test(model))) {
      return sendJson(res, 400, { error: 'Confira o projeto, provedor, modelo e tarefa.' });
    }
    const defaultPath = join(homedir(), 'Desktop', folders[project]);
    const cwd = typeof folder === 'string' && folder.trim() ? folder.trim() : defaultPath;
    if (!isAbsolute(cwd) || projectForPath(cwd)?.id !== project || !(await stat(cwd).catch(() => null))?.isDirectory()) {
      return sendJson(res, 400, { error: 'Informe uma pasta absoluta que exista e corresponda ao projeto.' });
    }
    const selector = 'path:' + cwd;
    const workspace = await orca(['worktree', 'show', '--worktree', selector]);
    if (!workspace.ok) {
      const added = await orca(['repo', 'add', '--path', cwd, '--kind', 'folder']);
      if (!added.ok) return sendJson(res, 502, { error: added.error?.message ?? 'O Orca não abriu a pasta.' });
    }
    const args = ['agent', 'launch', '--agent', provider, '--worktree', selector, '--surface', 'terminal', '--prompt', prompt];
    if (model) args.push('--model', model);
    const launch = await orca(args);
    return sendJson(res, launch.ok ? 202 : 502, launch.ok ? { accepted: true } : { error: launch.error?.message ?? 'O Orca não confirmou a abertura da sessão. Confira no Orca antes de tentar novamente.' });
  } catch (error) {
    return sendJson(res, 502, { error: error instanceof Error ? error.message : 'Falha ao abrir a sessão.' });
  } finally {
    launching = false;
  }
}
