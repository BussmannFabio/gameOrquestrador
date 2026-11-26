import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { collectUsage, DAY, localDay, summarize, workspaceKey } from './lib/usage.mjs';
import { readOrca } from './lib/orca.mjs';

try {
  process.loadEnvFile('.env.local');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const demo = process.argv.includes('--demo');
const port = Number(process.env.PORT ?? 4321);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT deve estar entre 1 e 65535.');
const host = '127.0.0.1';
const windowDays = 30;
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/office.mjs', ['office.mjs', 'text/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/game.mjs', ['../lib/game.mjs', 'text/javascript']]
]);

let snapshot;
let pending;
function usage() {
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

async function state(params) {
  const [data, orca] = await Promise.all([
    usage(), demo ? { online: false, error: 'DEMO', workspaces: [] } : readOrca()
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

const server = createServer(async (req, res) => {
  // Avoid other sites reading loopback data through DNS rebinding.
  if (req.headers.host !== host + ':' + port && req.headers.host !== 'localhost:' + port) {
    return json(res, 403, { message: 'Use o endereço local mostrado no terminal.' });
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (req.method !== 'GET') return json(res, 405, { message: 'Método indisponível.' });
  try {
    const url = new URL(req.url, 'http://' + host + ':' + port);
    if (url.pathname === '/api/state') return json(res, 200, await state(url.searchParams));
    const asset = assets.get(url.pathname);
    if (!asset) return json(res, 404, { message: 'Página indisponível.' });
    const contents = await readFile(fileURLToPath(new URL('./public/' + asset[0], import.meta.url)));
    res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(contents);
  } catch {
    json(res, 500, { message: 'Falha na leitura local. Tente atualizar em instantes.' });
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'Porta em uso. Defina outra PORT em .env.local.' : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => console.log('Turno Zero disponível em http://' + host + ':' + port + (demo ? ' (treino)' : '')));
