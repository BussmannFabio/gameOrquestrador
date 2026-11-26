import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DAY = 86_400_000;
export const providers = ['codex', 'antigravity'];
export const emptyUsage = () => ({ input: 0, cache: 0, output: 0, events: 0 });
const number = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const sums = ['input', 'cache', 'output'];
export const spent = ({ input, output }) => input + output;

export function sumUsage(target, usage) {
  for (const key of [...sums, 'events']) target[key] += usage[key] ?? 0;
  return target;
}

export function workspaceKey(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    if (value.startsWith('file:')) value = fileURLToPath(value);
  } catch { return ''; }
  const cleaned = value.replaceAll('\\', '/').replace(/\/+$/, '') || '/';
  return /^[A-Za-z]:\//.test(cleaned + '/') || process.platform === 'win32'
    ? cleaned.toLowerCase()
    : cleaned;
}

function timestamp(value) {
  return typeof value === 'string' ? Date.parse(value) : Number.isFinite(value) ? value : NaN;
}

function codexUsage(usage, includesReasoning) {
  const totalInput = number(usage.input_tokens);
  const cache = Math.min(number(usage.cached_input_tokens ?? usage.cache_read_input_tokens), totalInput);
  const output = number(usage.output_tokens);
  const reportedTotal = number(usage.total_tokens);
  // The older format can report reasoning separately from visible output.
  const extra = includesReasoning === false ||
    (includesReasoning == null && reportedTotal > totalInput + output)
    ? number(usage.reasoning_output_tokens) : 0;
  return { input: totalInput - cache, cache, output: output + extra };
}

export async function parseCodex(records) {
  let id, cwd, parent, previous;
  const events = [];
  for await (const record of records) {
    const data = record.payload;
    if (record.type === 'session_meta' && !id && data) {
      id = data.id ?? data.session_id;
      cwd = data.cwd;
      parent = data.parent_thread_id ?? data.forked_from_id;
    }
    if (record.type !== 'event_msg' || data?.type !== 'token_count' || !data.info) continue;
    const { total_token_usage: total, last_token_usage: last, last_usage_includes_reasoning: includesReasoning } = data.info;
    const at = timestamp(record.timestamp);
    const valid = (counter) => Number.isSafeInteger(counter?.input_tokens) && Number.isSafeInteger(counter?.output_tokens);
    const current = valid(total) ? codexUsage(total, includesReasoning) : null;
    const lastUsage = valid(last) ? codexUsage(last, includesReasoning) : null;
    let usage = lastUsage;
    if (current) {
      if (!previous && !lastUsage && parent) {
        previous = current;
        continue;
      }
      if (previous && sums.every(key => current[key] >= previous[key])) {
        usage = Object.fromEntries(sums.map(key => [key, current[key] - previous[key]]));
      } else {
        usage = !previous && !parent ? current : lastUsage ?? current;
      }
      previous = current;
    }
    if (usage && Number.isFinite(at) && sums.some(key => usage[key] > 0)) {
      events.push({ at, ...usage, events: 1 });
    }
  }
  return { id, cwd, parent, events };
}

export async function parseAntigravity(records) {
  const steps = new Map();
  let unindexed = 0;
  for await (const record of records) {
    if (record.type !== 'PLANNER_RESPONSE') continue;
    const at = timestamp(record.created_at);
    if (!Number.isFinite(at) || ![record.input_tokens, record.cache_read_tokens, record.output_tokens].some(Number.isSafeInteger)) continue;
    const usage = {
      at, input: number(record.input_tokens), cache: number(record.cache_read_tokens),
      output: number(record.output_tokens), events: 1
    };
    if (!sums.some(key => usage[key] > 0)) continue;
    const key = record.step_index ?? ('row-' + unindexed++);
    steps.set(key, usage);
  }
  return [...steps.values()];
}

async function* readRecords(file) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  stream.on('error', error => lines.emit('error', error));
  for await (const line of lines) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record && typeof record === 'object') yield record;
  }
}

async function entries(dir) {
  try { return await readdir(dir, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function info(file) {
  try { return await stat(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function* codexFiles(dir, earliest, calendar = false) {
  for (const entry of await entries(dir)) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (calendar && /^\d{4}$/.test(entry.name) && Number(entry.name) < new Date(earliest).getFullYear()) continue;
      yield* codexFiles(file, earliest);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      const stats = await info(file);
      if (stats && stats.mtimeMs >= earliest) yield [file, stats];
    }
  }
}

const parsed = new Map();
async function cachedParse(file, stats, parse, seen) {
  seen.add(file);
  const key = stats.mtimeMs + ':' + stats.size;
  const old = parsed.get(file);
  if (old?.key === key) return old.data;
  const data = await parse(readRecords(file));
  parsed.set(file, { key, data });
  return data;
}

async function codexSessions(earliest, seen) {
  const home = process.env.CODEX_HOME || path.join(homedir(), '.codex');
  const active = path.join(home, 'sessions');
  const archive = path.join(home, 'archived_sessions');
  const existing = await Promise.all([info(active), info(archive)]);
  const dirs = existing.some(Boolean) ? [active, archive] : [home];
  const sessions = new Map();
  for (const dir of dirs) {
    for await (const [file, stats] of codexFiles(dir, earliest, dir === active)) {
      const log = await cachedParse(file, stats, parseCodex, seen);
      if (!log.id || sessions.has(log.id) || !log.events.length) continue;
      sessions.set(log.id, {
        id: 'codex:' + log.id, provider: 'codex', parent: log.parent ? 'codex:' + log.parent : null,
        workspace: workspaceKey(log.cwd), path: log.cwd ?? '', events: log.events
      });
    }
  }
  return [...sessions.values()];
}

async function readAgyHistory(records) {
  const workspaces = new Map();
  for await (const row of records) {
    if (typeof row.workspace === 'string' && row.workspace && typeof row.conversationId === 'string') {
      workspaces.set(row.conversationId, row.workspace);
    }
  }
  return workspaces;
}

async function readAgyWorkspaceIndex(home) {
  const workspaces = new Map();
  const file = path.join(home, 'conversation_summaries.db');
  let db;
  try {
    if (!(await info(file))?.isFile()) return workspaces;
    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare('SELECT conversation_id, workspace_uris FROM conversation_summaries');
    for (const row of rows.iterate()) {
      try {
        const uris = JSON.parse(row.workspace_uris);
        if (Array.isArray(uris) && uris.length === 1 && typeof uris[0] === 'string') {
          workspaces.set(row.conversation_id, fileURLToPath(uris[0]));
        }
      } catch { /* leave ambiguous or unreadable workspaces unassigned */ }
    }
  } catch { /* older Node versions and profiles can still use the JSONL history */ }
  finally { db?.close(); }
  return workspaces;
}

async function agySessions(earliest, seen) {
  const gemini = path.join(homedir(), '.gemini');
  const sources = [
    ['cli', process.env.ANTIGRAVITY_DIR || path.join(gemini, 'antigravity-cli')],
    ['app', process.env.ANTIGRAVITY_APP_DIR || path.join(gemini, 'antigravity')]
  ];
  const sessions = [];
  const visited = new Set();
  for (const [source, home] of sources) {
    const canonical = workspaceKey(path.resolve(home));
    if (visited.has(canonical)) continue;
    visited.add(canonical);
    const historyFile = path.join(home, 'history.jsonl');
    const historyInfo = await info(historyFile);
    const history = historyInfo ? await cachedParse(historyFile, historyInfo, readAgyHistory, seen) : new Map();
    const workspaceIndex = await readAgyWorkspaceIndex(home);
    const brain = path.join(home, 'brain');
    const parents = new Map();
    const local = [];
    for (const folder of await entries(brain)) {
      if (!folder.isDirectory()) continue;
      const generated = path.join(brain, folder.name, '.system_generated');
      const plain = path.join(generated, 'logs', 'transcript.jsonl');
      const full = path.join(generated, 'logs', 'transcript_full.jsonl');
      const [shortInfo, fullInfo] = await Promise.all([info(plain), info(full)]);
      const useShort = shortInfo && (!fullInfo || shortInfo.mtimeMs >= fullInfo.mtimeMs - 1000);
      const selected = useShort ? shortInfo : fullInfo;
      if (!selected || selected.mtimeMs < earliest) continue;
      const events = await cachedParse(useShort ? plain : full, selected, parseAntigravity, seen);
      const id = 'antigravity:' + source + ':' + folder.name;
      const cwd = history.get(folder.name) ?? workspaceIndex.get(folder.name) ?? '';
      local.push({ id, provider: 'antigravity', source, parent: null, workspace: workspaceKey(cwd), path: cwd, events });
      for (const child of await entries(path.join(generated, 'subagents'))) {
        if (child.isFile() && child.name.endsWith('.json')) {
          parents.set('antigravity:' + source + ':' + child.name.slice(0, -5), id);
        }
      }
    }
    for (const session of local) session.parent = parents.get(session.id) ?? null;
    sessions.push(...local);
  }
  return sessions;
}

export async function collectUsage(earliest) {
  const seen = new Set();
  const results = await Promise.allSettled([codexSessions(earliest, seen), agySessions(earliest, seen)]);
  for (const key of parsed.keys()) if (!seen.has(key)) parsed.delete(key);
  const sources = Object.fromEntries(results.map((item, index) => [
    providers[index], item.status === 'fulfilled'
      ? { available: item.value.some(session => session.events.some(event => event.at >= earliest)) }
      : { available: false, error: item.reason.code ?? 'READ_FAILED' }
  ]));
  const all = results.flatMap(item => item.status === 'fulfilled' ? item.value : []);
  const byId = new Map(all.map(session => [session.id, session]));
  for (const session of all) {
    const visited = new Set([session.id]);
    let parent = byId.get(session.parent);
    while (!session.workspace && parent && !visited.has(parent.id)) {
      visited.add(parent.id);
      session.workspace = parent.workspace;
      session.path = parent.path;
      parent = byId.get(parent.parent);
    }
  }
  return { sessions: all.filter(session => session.events.length), sources };
}

export function summarize(sessions, from, to, filter = null) {
  const totals = emptyUsage();
  const byProvider = Object.fromEntries(providers.map(provider => [provider, emptyUsage()]));
  const days = new Map();
  const used = [];
  const byId = new Map(sessions.map(session => [session.id, session]));
  const selected = new Set(filter?.sessions ?? []);
  function matches(session) {
    if (!filter) return true;
    if (filter.workspace && session.workspace === filter.workspace) return true;
    const seen = new Set();
    let current = session;
    while (current && !seen.has(current.id)) {
      if (selected.has(current.id)) return true;
      seen.add(current.id);
      current = byId.get(current.parent);
    }
    return false;
  }
  for (const session of sessions) {
    if (!matches(session)) continue;
    const subtotal = emptyUsage();
    let lastAt = 0;
    for (const event of session.events) {
      if (event.at < from || event.at > to) continue;
      sumUsage(subtotal, event);
      lastAt = Math.max(lastAt, event.at);
      const date = localDay(event.at);
      if (!days.has(date)) days.set(date, emptyUsage());
      sumUsage(days.get(date), event);
    }
    if (!subtotal.events) continue;
    sumUsage(totals, subtotal);
    sumUsage(byProvider[session.provider], subtotal);
    used.push({ id: session.id, provider: session.provider, source: session.source, path: session.path, lastAt, ...subtotal });
  }
  return {
    totals, byProvider,
    days: Object.fromEntries(days),
    sessions: used.sort((a, b) => b.lastAt - a.lastAt)
  };
}

export function localDay(at) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
}
