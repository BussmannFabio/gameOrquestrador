import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { workspaceKey } from './usage.mjs';

const execute = promisify(execFile);
let lastAttempt = 0;
let cached;
let pending;
let cachedQuotas = null;
let lastQuotaAttempt = 0;
let quotaPending = null;

export async function orcaCommand(args, timeout = 15_000, { global = false } = {}) {
  const command = process.env.ORCA_BIN || process.env.ORCA_CLI_COMMAND ||
    (process.platform === 'linux' ? 'orca-ide' : 'orca');
  const parse = stdout => JSON.parse(stdout.replace(/^\uFEFF/, ''));
  const flags = global ? ['--json'] : ['--environment', 'local', '--json'];
  try {
    const { stdout } = await execute(command, [...args, ...flags], {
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

function windowQuota(windowInfo) {
  if (!windowInfo || typeof windowInfo.usedPercent !== 'number' || !Number.isFinite(windowInfo.usedPercent)) {
    return null;
  }
  const used = Math.max(0, Math.min(100, Math.round(windowInfo.usedPercent)));
  return {
    used,
    remaining: Math.max(0, 100 - used),
    resetsAt: typeof windowInfo.resetsAt === 'number' && windowInfo.resetsAt > 0 ? windowInfo.resetsAt : null,
    resetLabel: typeof windowInfo.resetDescription === 'string' && windowInfo.resetDescription.trim()
      ? windowInfo.resetDescription.trim()
      : null
  };
}

export function parseQuotas(rateLimits) {
  if (!rateLimits || typeof rateLimits !== 'object') return null;

  const codexRaw = rateLimits.codex;
  const codexFiveHour = windowQuota(codexRaw?.session);
  const codexWeekly = windowQuota(codexRaw?.weekly);
  const codexAvailable = codexRaw?.status === 'ok' &&
    Boolean(codexFiveHour && codexFiveHour.remaining > 0) &&
    Boolean(codexWeekly && codexWeekly.remaining > 0);

  const agyRaw = rateLimits.antigravity;
  const geminiBuckets = Array.isArray(agyRaw?.buckets)
    ? agyRaw.buckets.filter(item => item?.group === 'Gemini Models')
    : [];
  const agyFiveHourBucket = geminiBuckets.find(item => item.windowMinutes === 300 || /five hour/i.test(item.name ?? ''));
  const agyWeeklyBucket = geminiBuckets.find(item => item.windowMinutes === 10080 || /weekly/i.test(item.name ?? ''));
  const agyFiveHour = windowQuota(agyFiveHourBucket ?? agyRaw?.session);
  const agyWeekly = windowQuota(agyWeeklyBucket ?? agyRaw?.weekly);
  const agyAvailable = agyRaw?.status === 'ok' &&
    Boolean(agyFiveHour && agyFiveHour.remaining > 0) &&
    Boolean(agyWeekly && agyWeekly.remaining > 0);

  return {
    codex: {
      provider: 'codex',
      status: codexRaw?.status ?? 'unavailable',
      fiveHour: codexFiveHour,
      weekly: codexWeekly,
      available: codexAvailable,
      error: codexRaw?.error ?? null
    },
    antigravity: {
      provider: 'antigravity',
      status: agyRaw?.status ?? 'unavailable',
      fiveHour: agyFiveHour,
      weekly: agyWeekly,
      available: agyAvailable,
      error: agyRaw?.error ?? null
    }
  };
}

async function readQuotas() {
  if (cachedQuotas && Date.now() - lastQuotaAttempt < 30_000) return cachedQuotas;
  if (!quotaPending) {
    quotaPending = orcaCommand(['account', 'list'], 20_000, { global: true })
      .then(res => {
        if (res.ok) {
          cachedQuotas = parseQuotas(res.result?.rateLimits);
          lastQuotaAttempt = Date.now();
        }
        return cachedQuotas;
      })
      .finally(() => { quotaPending = null; });
  }
  return quotaPending;
}

export async function readOrca() {
  if (cached && Date.now() - lastAttempt < 12_000) {
    const quotas = cachedQuotas ?? await readQuotas();
    return { ...cached, quotas };
  }
  if (!pending) pending = load().then(result => {
    cached = result;
    lastAttempt = Date.now();
    return result;
  }).finally(() => { pending = null; });
  return pending;
}

async function load() {
  const [psResponse, quotas] = await Promise.all([
    orcaCommand(['worktree', 'ps', '--limit', '200'], 6000),
    readQuotas()
  ]);
  if (!psResponse.ok || !Array.isArray(psResponse.result?.worktrees)) {
    return { online: false, error: psResponse.error?.code ?? 'UNEXPECTED_RESPONSE', workspaces: [], quotas };
  }
  const workspaces = new Map();
  for (const row of psResponse.result.worktrees) {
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
  return { online: true, truncated: Boolean(psResponse.result.truncated), workspaces: [...workspaces.values()], quotas };
}
