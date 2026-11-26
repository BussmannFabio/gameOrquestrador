import { createServer } from 'node:http';
import { collectUsage, DAY, emptyUsage, localDay, spent, summarize, sumUsage, workspaceKey } from './usage.mjs';
import { readOrca } from './orca.mjs';
import { activeMission, missionBoard } from './missions.mjs';

const host = '127.0.0.1';
const windowDays = 30;
const assets = new Map([
  ['/', ['public/index.html', 'text/html']],
  ['/app.mjs', ['public/app.mjs', 'text/javascript']],
  ['/dispatch.mjs', ['public/dispatch.mjs', 'text/javascript']],
  ['/office.mjs', ['public/office.mjs', 'text/javascript']],
  ['/styles.css', ['public/styles.css', 'text/css']],
  ['/game.mjs', ['lib/game.mjs', 'text/javascript']]
]);

export const assetFiles = [...assets.values()].map(([file]) => file);

export function loadConfiguration(file) {
  try {
    process.loadEnvFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function appAddress(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT deve estar entre 1 e 65535.');
  return new URL('http://' + host + ':' + port);
}

function usageReader(demo) {
  let snapshot;
  let pending;
  return () => {
    if (snapshot && Date.now() - snapshot.scannedAt < 8000) return Promise.resolve(snapshot);
    if (!pending) {
      const earliest = Date.now() - windowDays * DAY - DAY;
      pending = (demo
        ? Promise.resolve({ sessions: [], sources: { codex: { available: false }, antigravity: { available: false } } })
        : collectUsage(earliest)
      ).then(data => {
        snapshot = { ...data, scannedAt: Date.now() };
        return snapshot;
      }).finally(() => { pending = null; });
    }
    return pending;
  };
}

function json(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw Object.assign(new Error('Envie a missão em JSON.'), { status: 415 });
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 20_000) chunks.push(chunk);
  }
  if (size > 20_000) throw Object.assign(new Error('O pedido excede o tamanho máximo.'), { status: 413 });
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw Object.assign(new Error('Pedido inválido.'), { status: 400 });
  }
}

async function missionStatus(board, readUsage) {
  const list = board.list().slice(0, 25);
  const needsCounters = list.some(mission => !mission.recordedUsage && mission.jobs.some(job => job.path && job.startedAt));
  const sessions = needsCounters ? (await readUsage()).sessions : [];
  return Promise.all(list.map(async mission => {
    const usage = mission.recordedUsage ?? emptyUsage();
    const jobs = mission.jobs.map(job => {
      const totals = !mission.recordedUsage && job.path && job.startedAt
        ? summarize(sessions, job.startedAt, job.finishedAt ?? Date.now(), { workspace: workspaceKey(job.path) }).totals
        : emptyUsage();
      if (!mission.recordedUsage) sumUsage(usage, totals);
      return { id: job.nameInOrca, role: job.role, name: job.name, provider: job.provider, model: job.model, office: job.office, status: job.status,
        superseded: job.superseded,
        path: job.path, session: job.session, summary: job.result?.summary, evidence: job.result?.evidence, detail: job.detail,
        attentionRequest: job.result?.attentionRequest, attentionContext: job.attentionContext };
    });
    const current = jobs.filter(job => !job.superseded);
    const completed = current.filter(job => job.status === 'done').length;
    const active = activeMission(mission);
    if (!active) await board.rememberUsage(mission, usage);
    const tight = usage.events > 0 && spent(usage) <= mission.budget;
    return { id: mission.id, title: mission.title, prompt: mission.prompt, demo: mission.demo, active, jobs, usage,
      managed: mission.managed, question: mission.question, total: current.length, canceled: mission.canceled,
      budget: mission.budget, completed, connection: mission.connection,
      xp: mission.demo || mission.canceled || active ? 0 : completed * 25 + (completed === current.length && tight ? 25 : 0),
      medal: !active && !mission.canceled && completed === current.length && tight ? 'Eficiência' : null };
  }));
}

function localMidnight(now, daysAgo) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date.getTime();
}

async function state(params, readUsage, demo, planners) {
  const [data, orca] = await Promise.all([
    readUsage(), demo ? { online: false, error: 'DEMO', workspaces: [] } : readOrca()
  ]);
  const now = Date.now();
  const days = [1, 7, 30].includes(Number(params.get('days'))) ? Number(params.get('days')) : 7;
  const overview = summarize(data.sessions, localMidnight(now, days - 1), now);
  const daily = Array.from({ length: days }, (_, index) => localDay(localMidnight(now, days - index - 1)));
  const workspaces = new Map(orca.workspaces.map(workspace => [workspace.key, workspace]));
  for (const { workspace, path } of data.sessions) {
    if (!workspace || !path || workspaces.has(workspace)) continue;
    workspaces.set(workspace, { key: workspace, path, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path, branch: '', agents: [] });
  }

  return {
    demo, planners, asOf: now, scannedAt: data.scannedAt, sources: data.sources,
    orca: { online: orca.online, error: orca.error, truncated: orca.truncated },
    workspaces: [...workspaces.values()].map(({ agents, ...item }) => ({
      ...item, agents: agents.map(({ reply, ...agent }) => agent)
    })), overview: { ...overview, sessions: overview.sessions.slice(0, 12), dates: daily }
  };
}

export async function startTurnoZero({ readAsset, demo, port, missionOptions = {} }) {
  const address = appAddress(port);
  const localHosts = new Set([address.host, address.host.replace(host, 'localhost')]);
  const readUsage = usageReader(demo);
  const board = await missionBoard({ demo, port, ...missionOptions });
  const advance = () => void board.tick().catch(error => console.error('Falha no escritório:', error.code ?? error.message));
  const server = createServer(async (req, res) => {
    // Avoid other sites reading loopback data through DNS rebinding.
    if (!localHosts.has(req.headers.host)) {
      return json(res, 403, { message: 'Use o endereço local mostrado no terminal.' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    try {
      const url = new URL(req.url, address);
      const withdrawal = url.pathname.match(/^\/api\/missions\/([a-f0-9-]{36})\/cancel$/i);
      if (withdrawal && req.method === 'POST') {
        if (req.headers.origin !== 'http://' + req.headers.host) return json(res, 403, { message: 'Use a página local do Turno Zero.' });
        await board.withdraw(withdrawal[1]);
        return json(res, 200, { canceled: true });
      }
      const answer = url.pathname.match(/^\/api\/missions\/([a-f0-9-]{36})\/answer$/i);
      if (answer && req.method === 'POST') {
        if (req.headers.origin !== 'http://' + req.headers.host) return json(res, 403, { message: 'Use a página local do Turno Zero.' });
        await board.answer(answer[1], await readJson(req));
        advance();
        return json(res, 202, { accepted: true });
      }
      if (url.pathname === '/api/missions' && req.method === 'POST') {
        if (req.headers.origin !== 'http://' + req.headers.host) return json(res, 403, { message: 'Use a página local do Turno Zero.' });
        const mission = await board.submit(await readJson(req));
        advance();
        return json(res, 202, { id: mission.id });
      }
      if (req.method !== 'GET') return json(res, 405, { message: 'Método indisponível.' });
      if (url.pathname === '/api/missions') return json(res, 200, await missionStatus(board, readUsage));
      if (url.pathname === '/api/health') return json(res, 200, { app: 'turno-zero', demo, protocol: 2 });
      if (url.pathname === '/api/state') return json(res, 200, await state(url.searchParams, readUsage, demo, board.planners));
      const asset = assets.get(url.pathname);
      if (!asset) return json(res, 404, { message: 'Página indisponível.' });
      const contents = await readAsset(asset[0]);
      res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(contents);
    } catch (error) {
      json(res, error.status ?? 500, { message: error.status ? error.message : 'Falha no escritório. Tente atualizar em instantes.' });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const turn = setInterval(advance, demo ? 650 : 3000);
  turn.unref();
  server.once('close', () => clearInterval(turn));
  advance();
  return { server, address };
}
