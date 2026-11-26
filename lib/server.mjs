import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { collectUsage, DAY, emptyUsage, localDay, spent, summarize, sumUsage, workspaceKey } from './usage.mjs';
import { readOrca } from './orca.mjs';
import { activeMission, missionBoard, missionId } from './missions.mjs';
import { createProjectStore } from './projects.mjs';
import { createValeMindOs, sessionCookie, sessionId } from './valemind-os.mjs';

const host = '127.0.0.1';
const windowDays = 30;
const previewPolicy = "sandbox allow-scripts; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; object-src 'none'";
const assets = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/app.mjs', ['public/app.mjs', 'text/javascript; charset=utf-8']],
  ['/dispatch.mjs', ['public/dispatch.mjs', 'text/javascript; charset=utf-8']],
  ['/activity.mjs', ['public/activity.mjs', 'text/javascript; charset=utf-8']],
  ['/tasks.mjs', ['public/tasks.mjs', 'text/javascript; charset=utf-8']],
  ['/office.mjs', ['public/office.mjs', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['public/styles.css', 'text/css; charset=utf-8']],
  ['/game.mjs', ['lib/game.mjs', 'text/javascript; charset=utf-8']],
  ['/logo.png', ['public/logo.png', 'image/png']],
  ['/favicon.ico', ['public/favicon.ico', 'image/x-icon']]
]);

export const assetFiles = [...assets.values()].map(([file]) => file);

const mimeByExt = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8'
};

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

async function readJson(req, maxBytes = 60 * 1024 * 1024) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw Object.assign(new Error('Envie os dados em JSON.'), { status: 415 });
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) throw Object.assign(new Error('O envio excede o limite de tamanho permitido (60 MB).'), { status: 413 });
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw Object.assign(new Error('Dados inválidos.'), { status: 400 });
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
      return {
        id: job.nameInOrca,
        role: job.role,
        name: job.name,
        intern: Boolean(job.intern ?? job.role !== 'planning'),
        internTitle: job.internTitle,
        discarded: Boolean(job.discarded),
        docId: job.docId ?? null,
        provider: job.provider,
        model: job.model,
        office: job.office,
        status: job.status,
        superseded: job.superseded,
        path: job.path,
        session: job.session,
        summary: job.result?.summary,
        evidence: job.result?.evidence,
        detail: job.detail,
        attentionRequest: job.result?.attentionRequest,
        attentionContext: job.attentionContext
      };
    });
    const current = jobs.filter(job => !job.superseded);
    const completed = current.filter(job => job.status === 'done').length;
    const active = activeMission(mission);
    if (!active) await board.rememberUsage(mission, usage);
    const tight = usage.events > 0 && spent(usage) <= mission.budget;
    const attachments = (mission.attachments ?? []).map(att => ({
      id: att.id,
      name: att.name,
      safeName: att.safeName,
      mimeType: att.mimeType,
      size: att.size,
      isImage: att.isImage,
      round: att.round,
      url: `/api/attachments/${mission.id}/${encodeURIComponent(att.safeName)}`
    }));
    return {
      id: mission.id,
      title: mission.title,
      prompt: mission.prompt,
      demo: mission.demo,
      active,
      jobs,
      usage,
      projectId: mission.projectId ?? null,
      projectName: mission.projectName ?? null,
      projectCategory: mission.projectCategory ?? null,
      projectCategoryName: mission.projectCategoryName ?? null,
      attachments,
      managed: mission.managed,
      question: mission.question,
      total: current.length,
      canceled: mission.canceled,
      stopReason: mission.stopReason,
      stopRequested: mission.stopRequested,
      contextNotes: mission.contextNotes ?? [],
      budget: mission.budget,
      completed,
      connection: mission.connection,
      xp: mission.demo || mission.canceled || active ? 0 : completed * 25 + (completed === current.length && tight ? 25 : 0),
      medal: !active && !mission.canceled && completed === current.length && tight ? 'Eficiência' : null
    };
  }));
}

function localMidnight(now, daysAgo) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date.getTime();
}

async function state(params, readUsage, demo, board, projectStore) {
  const [data, orca] = await Promise.all([
    readUsage(), demo ? { online: false, error: 'DEMO', workspaces: [], quotas: null } : readOrca()
  ]);
  const now = Date.now();
  const days = [1, 7, 30].includes(Number(params.get('days'))) ? Number(params.get('days')) : 7;
  const overview = summarize(data.sessions, localMidnight(now, days - 1), now);
  const daily = Array.from({ length: days }, (_, index) => localDay(localMidnight(now, days - index - 1)));

  const filteredOrcaWorkspaces = orca.workspaces.filter(ws => {
    if (/^(tz-|vm-)/i.test(ws.name ?? '')) {
      return ws.agents.some(a => ['working', 'waiting', 'needs-you'].includes(a.state));
    }
    return true;
  });

  const workspaces = new Map(filteredOrcaWorkspaces.map(workspace => [workspace.key, workspace]));
  for (const { workspace, path: sessionPath } of data.sessions) {
    if (!workspace || !sessionPath || workspaces.has(workspace)) continue;
    const leafName = sessionPath.split(/[\\/]/).filter(Boolean).at(-1) ?? sessionPath;
    if (/^(tz-|vm-)/i.test(leafName)) continue;
    workspaces.set(workspace, { key: workspace, path: sessionPath, name: leafName, branch: '', agents: [] });
  }

  return {
    demo,
    planners: board.plannersForQuotas(orca.quotas),
    quotas: orca.quotas ?? null,
    projects: projectStore.list(),
    projectCategories: projectStore.categories,
    deliverableVaults: projectStore.vaults,
    recentDocs: projectStore.listDocs().slice(0, 60),
    asOf: now,
    scannedAt: data.scannedAt,
    sources: data.sources,
    orca: { online: orca.online, error: orca.error, truncated: orca.truncated },
    workspaces: [...workspaces.values()].map(({ agents, ...item }) => ({
      ...item, agents: agents.map(({ reply, ...agent }) => agent)
    })),
    overview: { ...overview, sessions: overview.sessions.slice(0, 12), dates: daily }
  };
}

export async function startTurnoZero({ readAsset, demo, port, missionOptions = {}, valeMindOs = createValeMindOs() }) {
  const address = appAddress(port);
  const localHosts = new Set([address.host, address.host.replace(host, 'localhost')]);
  const readUsage = usageReader(demo);

  const dataDir = missionOptions.directory ||
    process.env.VALEMIND_DATA_DIR ||
    process.env.TURNO_ZERO_DATA_DIR ||
    path.join(process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'ValeMind');

  const projectStore = await createProjectStore({ directory: dataDir, seedDefaults: false });
  const board = await missionBoard({
    demo,
    port,
    directory: dataDir,
    projectStore,
    measureSpend: async mission => {
      const { sessions } = await readUsage();
      return mission.jobs.reduce((sum, job) => sum + (job.path && job.startedAt
        ? spent(summarize(sessions, job.startedAt, job.finishedAt ?? Date.now(), { workspace: workspaceKey(job.path) }).totals) : 0), 0);
    },
    useDefaultOrchestrators: !Object.hasOwn(missionOptions, 'plannerModel'),
    ...missionOptions
  });
  if (!demo) {
    await projectStore.importHistoricalMissions(board.list()).catch(() => {});
  }

  const advance = () => void board.tick().catch(error => console.error('Falha no escritório ValeMind:', error.code ?? error.message));
  const requireSameOrigin = req => req.headers.origin === 'http://' + req.headers.host;

  const server = createServer(async (req, res) => {
    if (!localHosts.has(req.headers.host)) {
      return json(res, 403, { message: 'Use o endereço local mostrado no terminal.' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; img-src 'self' data: blob: https:; frame-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'"
    );
    try {
      const url = new URL(req.url, address);

      if (url.pathname.startsWith('/api/valemind-os/')) {
        const source = req.headers['sec-fetch-site'];
        if (source && !['same-origin', 'none'].includes(source)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        const id = sessionId(req.headers.cookie);
        if (url.pathname === '/api/valemind-os/session' && req.method === 'GET') {
          return json(res, 200, { connected: valeMindOs.connected(id) });
        }
        if (url.pathname === '/api/valemind-os/tasks' && req.method === 'GET') {
          return json(res, 200, { tasks: await valeMindOs.tasks(id) });
        }
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        if (url.pathname === '/api/valemind-os/connect' && req.method === 'POST') {
          const connected = await valeMindOs.connect(await readJson(req, 4000));
          valeMindOs.disconnect(id);
          res.setHeader('Set-Cookie', sessionCookie(connected.id));
          return json(res, 200, { tasks: connected.tasks });
        }
        if (url.pathname === '/api/valemind-os/disconnect' && req.method === 'POST') {
          valeMindOs.disconnect(id);
          res.setHeader('Set-Cookie', sessionCookie());
          return json(res, 200, { connected: false });
        }
        return json(res, 405, { message: 'Ação indisponível.' });
      }

      const context = url.pathname.match(/^\/api\/missions\/([a-f0-9-]{36})\/context$/i);
      if (context && req.method === 'POST') {
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local.' });
        await board.addContext(context[1], (await readJson(req, 16000)).text);
        return json(res, 200, { saved: true });
      }
      const withdrawal = url.pathname.match(/^\/api\/missions\/([a-f0-9-]{36})\/cancel$/i);
      if (withdrawal && req.method === 'POST') {
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        await board.withdraw(withdrawal[1]);
        return json(res, 200, { canceled: true });
      }

      const answer = url.pathname.match(/^\/api\/missions\/([a-f0-9-]{36})\/answer$/i);
      if (answer && req.method === 'POST') {
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        await board.answer(answer[1], await readJson(req));
        advance();
        return json(res, 202, { accepted: true });
      }

      if (url.pathname === '/api/missions' && req.method === 'POST') {
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        const mission = await board.submit(await readJson(req));
        advance();
        return json(res, 202, { id: mission.id });
      }

      if (url.pathname === '/api/projects' && req.method === 'POST') {
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        const saved = await projectStore.upsert(await readJson(req, 200_000));
        return json(res, 200, saved);
      }

      const categoryChange = url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/category$/i);
      if (categoryChange && req.method === 'POST') {
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        const body = await readJson(req, 50_000);
        const updated = await projectStore.setCategory(categoryChange[1], body.category);
        return json(res, 200, updated);
      }

      const projectDelete = url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)$/i);
      if (projectDelete && req.method === 'DELETE') {
        if (!requireSameOrigin(req)) return json(res, 403, { message: 'Use a página local da ValeMind.' });
        await projectStore.remove(projectDelete[1]);
        return json(res, 200, { deleted: true });
      }

      if (req.method !== 'GET') return json(res, 405, { message: 'Método indisponível.' });

      const attachmentMatch = url.pathname.match(/^\/api\/attachments\/([a-f0-9-]{36})\/([a-z0-9._-]+)$/i);
      if (attachmentMatch && missionId.test(attachmentMatch[1])) {
        const safeName = decodeURIComponent(attachmentMatch[2]);
        if (!/^[a-z0-9._-]+$/i.test(safeName) || safeName.includes('..')) {
          return json(res, 400, { message: 'Nome de anexo inválido.' });
        }
        const filePath = path.join(board.attachmentsRoot, attachmentMatch[1], safeName);
        try {
          const buf = await readFile(filePath);
          const ext = path.extname(safeName).toLowerCase();
          const mime = mimeByExt[ext] ?? 'application/octet-stream';
          if (ext === '.html' || ext === '.htm' || ext === '.svg') res.setHeader('Content-Security-Policy', previewPolicy);
          const inline = mime.startsWith('image/') || mime.startsWith('text/') || mime === 'application/pdf';
          res.writeHead(200, {
            'Content-Type': mime,
            'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`,
            'Cache-Control': 'private, max-age=3600'
          });
          res.end(buf);
          return;
        } catch {
          return json(res, 404, { message: 'Anexo não encontrado.' });
        }
      }

      const deliverableMatch = url.pathname.match(/^\/api\/deliverables\/([a-z0-9-]+)\/(.+)$/i);
      if (deliverableMatch) {
        const docId = decodeURIComponent(deliverableMatch[1]);
        const relPath = deliverableMatch[2].split('/').map(decodeURIComponent).join('/');
        const fullFile = projectStore.resolveDeliverableFile(docId, relPath);
        if (!fullFile) return json(res, 404, { message: 'Arquivo de entrega não localizado.' });
        try {
          const buf = await readFile(fullFile);
          const ext = path.extname(fullFile).toLowerCase();
          const mime = mimeByExt[ext] ?? 'application/octet-stream';
          if (ext === '.html' || ext === '.htm' || ext === '.svg') res.setHeader('Content-Security-Policy', previewPolicy);
          res.writeHead(200, {
            'Content-Type': mime,
            'Cache-Control': 'no-cache'
          });
          res.end(buf);
          return;
        } catch {
          return json(res, 404, { message: 'Arquivo de entrega indisponível.' });
        }
      }

      const docMatch = url.pathname.match(/^\/api\/docs\/([a-z0-9-]+)$/i);
      if (docMatch) {
        return json(res, 200, await projectStore.readDoc(docMatch[1]));
      }

      if (url.pathname === '/api/projects') {
        const projectId = url.searchParams.get('projectId') || '';
        const vault = url.searchParams.get('vault') || '';
        return json(res, 200, {
          categories: projectStore.categories,
          vaults: projectStore.vaults,
          projects: projectStore.list(),
          docs: projectStore.listDocs({ projectId, vault })
        });
      }

      if (url.pathname === '/api/missions') return json(res, 200, await missionStatus(board, readUsage));
      if (url.pathname === '/api/health') return json(res, 200, { app: 'turno-zero', brand: 'valemind', demo, protocol: 4 });
      if (url.pathname === '/api/state') return json(res, 200, await state(url.searchParams, readUsage, demo, board, projectStore));

      const asset = assets.get(url.pathname);
      if (!asset) return json(res, 404, { message: 'Página indisponível.' });
      const contents = await readAsset(asset[0]);
      res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-cache' });
      res.end(contents);
    } catch (error) {
      json(res, error.status ?? 500, { message: error.status ? error.message : 'Falha no escritório ValeMind. Tente atualizar em instantes.' });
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

export const startValeMind = startTurnoZero;
