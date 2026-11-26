import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { workspaceKey } from './usage.mjs';

const execute = promisify(execFile);
let lastAttempt = 0;
let cached;
let pending;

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
  const command = process.env.ORCA_BIN || process.env.ORCA_CLI_COMMAND ||
    (process.platform === 'linux' ? 'orca-ide' : 'orca');
  try {
    const { stdout } = await execute(command, ['worktree', 'ps', '--environment', 'local', '--limit', '200', '--json'], {
      maxBuffer: 10 * 1024 * 1024, timeout: 4500, windowsHide: true
    });
    const response = JSON.parse(stdout.replace(/^\uFEFF/, ''));
    if (!response.ok || !Array.isArray(response.result?.worktrees)) {
      return { online: false, error: response.error?.code ?? 'UNEXPECTED_RESPONSE', workspaces: [] };
    }
    const workspaces = new Map();
    for (const row of response.result.worktrees) {
      const key = workspaceKey(row.path);
      if (!key || workspaces.has(key)) continue;
      workspaces.set(key, {
        key, path: row.path, name: row.displayName ?? path.basename(row.path),
        branch: row.branch?.replace(/^refs\/heads\//, '') ?? '',
        agents: (row.agents ?? []).map((agent, index) => ({
          id: agent.orcaSessionId ?? agent.paneKey ?? key + ':' + index,
          provider: agent.agentType, state: agent.state, interrupted: Boolean(agent.interrupted),
          label: agent.displayName || agent.conversationName || agent.taskTitle || '',
          primary: Boolean(agent.mainAgent)
        }))
      });
    }
    return { online: true, truncated: Boolean(response.result.truncated), workspaces: [...workspaces.values()] };
  } catch (error) {
    let code = error.code;
    try { code = JSON.parse(error.stdout)?.error?.code ?? code; } catch { /* unavailable transport */ }
    return { online: false, error: typeof code === 'string' ? code : 'UNAVAILABLE', workspaces: [] };
  }
}
