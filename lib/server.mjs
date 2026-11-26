import { createServer } from 'node:http';
import { collectUsage, DAY, localDay, summarize, workspaceKey } from './usage.mjs';
import { readOrca } from './orca.mjs';

const host = '127.0.0.1';
const windowDays = 30;
const assets = new Map([
  ['/', ['public/index.html', 'text/html']],
  ['/app.mjs', ['public/app.mjs', 'text/javascript']],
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

function localMidnight(now, daysAgo) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date.getTime();
}

async function state(params, readUsage, demo) {
  const [data, orca] = await Promise.all([
    readUsage(), demo ? { online: false, error: 'DEMO', workspaces: [] } : readOrca()
  ]);
  const now = Date.now();
  const days = [1, 7, 30].includes(Number(params.get('days'))) ? Number(params.get('days')) : 7;
  const overview = summarize(data.sessions, localMidnight(now, days - 1), now);
  const catalog = summarize(data.sessions, now - windowDays * DAY, now);
  const daily = Array.from({ length: days }, (_, index) => localDay(localMidnight(now, days - index - 1)));
  const workspaces = new Map(orca.workspaces.map(workspace => [workspace.key, workspace]));
  for (const { workspace, path } of data.sessions) {
    if (!workspace || !path || workspaces.has(workspace)) continue;
    workspaces.set(workspace, { key: workspace, path, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path, branch: '', agents: [] });
  }

  const from = Number(params.get('from'));
  const workspace = workspaceKey(params.get('workspace'));
  const sessions = params.getAll('session').slice(0, 25);
  const hasMission = from > 0 && (workspace || sessions.length);
  const coverage = hasMission && from >= now - windowDays * DAY ? 'available' : 'outside';
  const mission = hasMission && coverage === 'available' ? summarize(data.sessions, from, now, { workspace, sessions }) : null;
  return {
    demo, asOf: now, scannedAt: data.scannedAt, sources: data.sources,
    orca: { online: orca.online, error: orca.error, truncated: orca.truncated },
    workspaces: [...workspaces.values()], overview: { ...overview, sessions: overview.sessions.slice(0, 12), dates: daily },
    catalog: catalog.sessions.slice(0, 100).map(({ id, path, provider, source, lastAt }) => ({ id, path, provider, source, lastAt })),
    mission: mission ? { totals: mission.totals, byProvider: mission.byProvider, sessions: mission.sessions.length } : null,
    missionCoverage: hasMission ? coverage : null
  };
}

export async function startTurnoZero({ readAsset, demo, port }) {
  const address = appAddress(port);
  const localHosts = new Set([address.host, address.host.replace(host, 'localhost')]);
  const readUsage = usageReader(demo);
  const server = createServer(async (req, res) => {
    // Avoid other sites reading loopback data through DNS rebinding.
    if (!localHosts.has(req.headers.host)) {
      return json(res, 403, { message: 'Use o endereço local mostrado no terminal.' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    if (req.method !== 'GET') return json(res, 405, { message: 'Método indisponível.' });
    try {
      const url = new URL(req.url, address);
      if (url.pathname === '/api/health') return json(res, 200, { app: 'turno-zero', demo });
      if (url.pathname === '/api/state') return json(res, 200, await state(url.searchParams, readUsage, demo));
      const asset = assets.get(url.pathname);
      if (!asset) return json(res, 404, { message: 'Página indisponível.' });
      const contents = await readAsset(asset[0]);
      res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(contents);
    } catch {
      json(res, 500, { message: 'Falha na leitura local. Tente atualizar em instantes.' });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return { server, address };
}
