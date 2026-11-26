import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { workspaceKey } from './usage.mjs';

const execute = promisify(execFile);
let lastAttempt = 0;
let cached;
let pending;

export async function orcaCommand(args, timeout = 15_000) {
  const command = process.env.ORCA_BIN || process.env.ORCA_CLI_COMMAND ||
    (process.platform === 'linux' ? 'orca-ide' : 'orca');
  const parse = stdout => JSON.parse(stdout.replace(/^\uFEFF/, ''));
  try {
    const { stdout } = await execute(command, [...args, '--environment', 'local', '--json'], {
      maxBuffer: 10 * 1024 * 1024, timeout, windowsHide: true
    });
    return parse(stdout);
  } catch (error) {
    if (error.stdout) {
      try { return parse(error.stdout); } catch { /* interrupted output */ }
    }
    return { ok: false, error: { code: typeof error.code === 'string' ? error.code : 'UNAVAILABLE' } };
  }
}

export async function readOrca() {
  if (cached && Date.now() - lastAttempt < 15_000) return cached;
  if (!pending) pending = load().then(result => {
    cached = result;
    lastAttempt = Date.now();
    return result;
  }).finally(() => { pending = null; });
  return pending;
}

async function load() {
    const response = await orcaCommand(['worktree', 'ps', '--limit', '200'], 4500);
    if (!response.ok || !Array.isArray(response.result?.worktrees)) {
      return { online: false, error: response.error?.code ?? 'UNEXPECTED_RESPONSE', workspaces: [] };
    }
    const workspaces = new Map();
    for (const row of response.result.worktrees) {
      const key = workspaceKey(row.path);
      if (!key || workspaces.has(key)) continue;
      workspaces.set(key, {
        key, path: row.path, name: row.displayName ?? path.basename(row.path),
        repoId: row.repo ?? row.repoId, selector: row.address?.worktree,
        branch: row.branch?.replace(/^refs\/heads\//, '') ?? '',
        agents: (row.agents ?? []).map((agent, index) => ({
          id: agent.orcaSessionId ?? agent.paneKey ?? key + ':' + index,
          provider: agent.agentType, state: agent.state, interrupted: Boolean(agent.interrupted),
          label: agent.displayName || agent.conversationName || agent.taskTitle || '',
          primary: Boolean(agent.mainAgent),
          reply: typeof agent.lastAssistantMessage === 'string' ? agent.lastAssistantMessage.slice(0, 2400) : ''
        }))
      });
    }
    return { online: true, truncated: Boolean(response.result.truncated), workspaces: [...workspaces.values()] };
}
