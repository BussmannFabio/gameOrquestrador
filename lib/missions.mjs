import { mkdir, readFile, rename, writeFile, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { orcaCommand, readOrca } from './orca.mjs';
import { workspaceKey } from './usage.mjs';

const finished = new Set(['done', 'blocked', 'failed', 'canceled']);
const availableRoles = {
  development: { name: 'Desenvolvimento', provider: 'codex', office: 'executor', action: 'Implemente e valide a parte técnica. Faça as verificações relevantes e registre o resultado.' },
  marketing: { name: 'Marketing', provider: 'antigravity', office: 'marketing', action: 'Cuide da análise de marketing, comunicação ou SEO. Entregue recomendações ou materiais aplicáveis.' },
  legal: { name: 'Jurídico', provider: 'antigravity', office: 'legal', action: 'Pesquise fontes oficiais vigentes e prepare documentação informativa, com jurisdição, data de consulta, links e limites da análise.' },
  accounting: { name: 'Contabilidade', provider: 'antigravity', office: 'accounting', action: 'Documente o tratamento contábil ou fiscal em caráter informativo, cite fontes oficiais atuais e indique quais dados faltam para conclusões.' },
  management: { name: 'Gerência', provider: 'codex', office: 'manager', action: 'Organize a entrega, escreva um resultado acionável e valide o que puder no contexto disponível.' }
};

const patterns = [
  ['development', /\b(desenvolvimento|desenvolvedor(?:es)?|codex|front.?end|back.?end|codigo|implementar|refatorar)\b/],
  ['marketing', /\b(marketing|seo|campanha|branding|divulgacao|publicidade)\b/],
  ['legal', /\b(juridic[oa]|contratos?|lgpd|compliance|legislacao)\b/],
  ['accounting', /\b(contabilidade|contabil|fiscal|contador(?:a)?)\b/]
];
const normalized = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const slug = value => normalized(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const missionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function planMission(prompt) {
  const text = normalized(prompt);
  const named = patterns.filter(([, pattern]) => pattern.test(text)).map(([role]) => role);
  const teamwork = /\b(equipe|especialistas|departamentos|responsaveis|agentes|cada area|multidisciplinar)\b/.test(text);
  const roles = teamwork && named.length ? named : [named.includes('development') ? 'development' : named[0] ?? 'management'];
  const amount = text.match(/(\d+(?:[.,]\d+)?)\s*(mil|k)?\s+tokens\b/);
  const target = amount
    ? amount[2] ? Number(amount[1].replace(',', '.')) * 1000 : Number(amount[1].replace(/[.,]/g, ''))
    : roles.length * 75_000;
  const first = prompt.split(/\n|(?<=[.!?])\s/)[0].trim();
  const title = first.length > 70 ? first.slice(0, 67).trimEnd() + '…' : first;
  return {
    title, budget: Math.max(1000, Math.min(10_000_000, Math.round(target))),
    jobs: roles.map(role => ({ role, ...availableRoles[role], status: 'queued' }))
  };
}

export function chooseRepo(prompt, repos, workspaceHint = '', workspaces = []) {
  const hint = workspaceKey(workspaceHint);
  const linked = hint && workspaces.find(item => item.key === hint)?.repoId;
  if (hint) {
    const candidate = repos.find(repo => repo.id === linked || workspaceKey(repo.path) === hint);
    if (candidate?.kind !== 'folder' && candidate) return candidate;
  }
  const text = slug(prompt).replaceAll('-', '');
  const found = repos.filter(repo => repo.kind !== 'folder').flatMap(repo => {
    const names = [repo.displayName, path.basename(repo.path ?? '')].filter(Boolean);
    const matches = names.map(name => slug(name).replaceAll('-', '')).filter(name => name.length >= 5 && text.includes(name));
    return matches.length ? [{ repo, weight: Math.max(...matches.map(name => name.length)) }] : [];
  }).sort((a, b) => b.weight - a.weight);
  return found[0] && found[0].weight !== found[1]?.weight ? found[0].repo : null;
}

const reportName = '.turno-zero-result.json';

export function buildOrder(mission, job) {
  return [
    'Você é responsável por ' + job.name + ' nesta missão do Turno Zero.',
    'Pedido do usuário:\n' + mission.prompt,
    mission.jobs.length > 1 ? 'Trabalhe apenas na sua parte. A equipe tem turnos e diretórios independentes.' : 'Conduza esta entrega de ponta a ponta.',
    job.action,
    'Mantenha o escopo e o contexto pequenos. Meta indicativa para esta parte: ' + Math.round(mission.budget / mission.jobs.length) + ' tokens sem cache + saída.',
    'Use somente este workspace para produzir a entrega e respeite as instruções do projeto. Deixe mudanças para revisão local. Sem push, deploy, publicação ou alterações em produção.',
    'Ao terminar, grave na raiz do workspace o arquivo ' + reportName +
      ' com JSON: {"status":"done","summary":"resultado e caminhos dos arquivos","evidence":["checagem ou fonte"]}. Deixe este relatório fora de commits. Se faltar algo essencial, use "blocked" e explique o impedimento. Não declare verificações que não executou.'
  ].join('\n\n');
}

const disconnected = error => ['runtime_unavailable', 'runtime_access_denied', 'UNAVAILABLE', 'ENOENT'].includes(error);
const messageFor = error => ({
  runtime_unavailable: 'O Orca ainda não está disponível. A missão fica na fila enquanto ele inicia.',
  runtime_access_denied: 'Sem acesso ao Orca local. Confira a configuração da CLI no Orca.',
  ENOENT: 'CLI do Orca não encontrada. Abra o Orca ou configure ORCA_BIN.',
  waiting: 'Conclua a ação pendente no Orca para a missão continuar.'
})[error];

function requireResult(response, fallback) {
  if (response.ok) return response.result;
  const code = response.error?.code ?? 'UNAVAILABLE';
  throw Object.assign(new Error(messageFor(code) ?? response.error?.message ?? fallback), { code });
}

async function readReport(directory) {
  const file = path.join(directory, reportName);
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > 40_000) return null;
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (!['done', 'blocked'].includes(value?.status) || typeof value.summary !== 'string' || !value.summary.trim()) return null;
    return {
      status: value.status,
      summary: value.summary.trim().slice(0, 4000),
      evidence: Array.isArray(value.evidence) ? value.evidence.filter(item => typeof item === 'string').slice(0, 10).map(item => item.slice(0, 500)) : []
    };
  } catch { return null; }
}

export const activeMission = mission => mission.jobs.some(job => !finished.has(job.status));
const nowMs = () => Date.now();

export async function missionBoard({
  demo, run = orcaCommand, discover = readOrca, now = nowMs, port = 4321,
  directory = process.env.TURNO_ZERO_DATA_DIR ||
    path.join(process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'Turno Zero')
}) {
  const file = path.join(directory, port === 4321 ? 'missions.json' : 'missions-' + port + '.json');
  let missions = [];
  if (!demo) {
    try {
      const data = JSON.parse(await readFile(file, 'utf8'));
      if (!Array.isArray(data)) throw new Error('Formato inválido no histórico de missões.');
      missions = data;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  let write = Promise.resolve();
  function persist() {
    if (demo) return Promise.resolve();
    const payload = JSON.stringify(missions);
    write = write.catch(() => {}).then(async () => {
      await mkdir(directory, { recursive: true });
      await writeFile(file + '.next', payload, 'utf8');
      await rename(file + '.next', file);
    });
    return write;
  }

  async function submit({ id, prompt, workspaceHint } = {}) {
    const previous = missions.find(mission => mission.id === id);
    if (previous) return previous;
    if (typeof id !== 'string' || !missionId.test(id) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) {
      throw Object.assign(new Error('Escreva um pedido de até 4.000 caracteres.'), { status: 400 });
    }
    if (missions.some(activeMission)) throw Object.assign(new Error('O escritório já está cuidando de uma missão.'), { status: 409 });
    const plan = planMission(prompt.trim());
    const mission = { ...plan, id, prompt: prompt.trim(), createdAt: now(), demo,
      workspaceHint: typeof workspaceHint === 'string' ? workspaceHint.slice(0, 600) : '' };
    for (const job of mission.jobs) {
      job.nameInOrca = 'tz-' + slug(mission.title).slice(0, 27) + '-' + job.role + '-' + id.slice(0, 8);
    }
    missions.unshift(mission);
    try {
      await persist();
    } catch (error) {
      missions = missions.filter(item => item.id !== id);
      throw error;
    }
    return mission;
  }

  async function withdraw(id) {
    const mission = missions.find(item => item.id === id);
    if (!mission || !mission.jobs.every(job => job.status === 'queued')) {
      throw Object.assign(new Error('A missão já saiu da fila.'), { status: 409 });
    }
    const finishedAt = now();
    mission.finishedAt = finishedAt;
    mission.connection = '';
    for (const job of mission.jobs) Object.assign(job, { status: 'canceled', finishedAt });
    await persist();
  }

  async function rememberUsage(mission, usage) {
    if (demo || mission.recordedUsage || !usage.events || !mission.finishedAt || now() - mission.finishedAt < 15_000) return;
    mission.recordedUsage = usage;
    await persist();
  }

  async function prepare(mission, job, workspaces, repo) {
    job.status = 'preparing';
    await persist();
    if (repo) {
      const response = await run(['worktree', 'create', '--repo', 'id:' + repo.id, '--name', job.nameInOrca, '--no-parent', '--setup', 'skip'], 45_000);
      if (!response.ok) {
        const latest = await run(['worktree', 'show', '--worktree', 'name:' + job.nameInOrca], 5000);
        if (!latest.ok) requireResult(response, 'O Orca não conseguiu preparar o worktree.');
        const item = latest.result.worktree ?? latest.result;
        job.path = item.path;
      } else {
        const item = response.result.worktree ?? response.result;
        job.path = item.path;
      }
      if (!job.path) {
        const shown = requireResult(await run(['worktree', 'show', '--worktree', 'name:' + job.nameInOrca]), 'Worktree não localizado.');
        job.path = (shown.worktree ?? shown).path;
      }
    } else {
      job.path = path.join(directory, 'escritorio', mission.id, job.nameInOrca);
      await mkdir(job.path, { recursive: true });
      if (!workspaces.some(item => item.key === workspaceKey(job.path))) {
        requireResult(await run(['repo', 'add', '--path', job.path, '--kind', 'folder']), 'O Orca não conseguiu abrir a pasta da missão.');
      }
    }
    if (!path.isAbsolute(job.path ?? '')) throw new Error('O Orca não retornou um caminho de trabalho local.');
    job.status = 'ready';
    await persist();
  }

  async function dispatch(mission, job) {
    job.status = 'launching';
    job.startedAt = now();
    await persist();
    const response = await run(['agent', 'launch', '--agent', job.provider, '--worktree', 'path:' + job.path, '--prompt', buildOrder(mission, job)], 35_000);
    const op = response.error?.data?.operationId;
    const verified = !response.ok && typeof op === 'string'
      ? await run(['agent', 'launch', '--agent', job.provider, '--worktree', 'path:' + job.path, '--prompt', buildOrder(mission, job), '--retry-launch', op], 35_000)
      : response;
    job.status = 'dispatched';
    if (!verified.ok) job.dispatchProblem = messageFor(verified.error?.code) ?? verified.error?.message ?? 'O Orca não confirmou o despacho.';
    await persist();
  }

  async function updateJob(job, workspaces, connected) {
    if (!job.path) return;
    const room = workspaces.find(item => item.key === workspaceKey(job.path));
    const agent = room?.agents.find(item => item.id === job.session) ??
      room?.agents.find(item => item.provider === job.provider && item.primary) ??
      room?.agents.find(item => item.provider === job.provider);
    if (agent) {
      job.session = agent.id;
      if (['working', 'waiting', 'needs-you', 'done'].includes(agent.state)) job.seenAt = now();
    }
    const report = await readReport(job.path);
    const currentState = agent?.state;
    if (report && ['done', undefined].includes(currentState)) {
      Object.assign(job, { status: report.status, result: report, detail: '', finishedAt: now() });
      return;
    }
    if (!connected) return;
    if (agent?.interrupted || ['blocked', 'error'].includes(currentState)) {
      Object.assign(job, { status: 'blocked', detail: 'O Orca sinalizou uma interrupção. Confira a sessão do agente.', finishedAt: now() });
      return;
    }
    if (['waiting', 'needs-you'].includes(currentState)) {
      job.status = 'waiting';
      job.detail = messageFor('waiting');
      return;
    }
    if (currentState === 'working') {
      job.status = 'working';
      job.detail = '';
      delete job.endedWithoutReportAt;
      return;
    }
    if (currentState === 'done') {
      job.endedWithoutReportAt ??= now();
      if (now() - job.endedWithoutReportAt > 22_000) {
        job.status = 'blocked';
        job.detail = 'O turno terminou sem o relatório de entrega.';
        job.result = agent.reply ? { summary: agent.reply, evidence: [] } : null;
        job.finishedAt = now();
      }
      return;
    }
    if (now() - (job.seenAt ?? job.startedAt) > 150_000) {
      job.status = 'failed';
      job.detail = job.dispatchProblem || (job.seenAt ? 'A sessão deixou de aparecer no Orca.' : 'A sessão ainda não apareceu no Orca.');
      job.finishedAt = now();
    }
  }

  let opening = false;
  let pending;
  async function advance() {
    const mission = missions.find(activeMission);
    if (!mission) return;
    if (demo) {
      for (const [index, job] of mission.jobs.entries()) {
        if (finished.has(job.status)) continue;
        const elapsed = now() - mission.createdAt - index * 1000;
        if (elapsed > 4200) {
          job.status = 'done';
          job.finishedAt = now();
          job.result = { summary: 'Entrega simulada de ' + job.name + ' concluída.', evidence: ['Verificação da rodada de treino.'] };
        } else if (elapsed > 800) job.status = 'working';
      }
      return;
    }
    const original = JSON.stringify(mission);
    const orca = await discover();
    if (orca.online) {
      mission.connection = '';
      opening = false;
    } else {
      mission.connection = messageFor(orca.error) ?? 'Orca indisponível. A missão retoma quando a conexão voltar.';
      if (!opening && orca.error === 'runtime_unavailable') {
        opening = true;
        void run(['open'], 45_000).catch(() => {});
      }
    }
    try {
      let repos;
      for (const job of mission.jobs) {
        if (finished.has(job.status)) continue;
        if (job.status === 'preparing') {
          // After a restart, recover the prepared workspace without creating a duplicate.
          const existing = orca.workspaces.find(item => item.name === job.nameInOrca);
          if (existing) {
            job.path = existing.path;
            job.status = 'ready';
          } else if (orca.online) {
            Object.assign(job, { status: 'failed', finishedAt: now(), detail: 'A preparação foi interrompida antes de o Orca confirmar o workspace.' });
          }
        }
        try {
          if (job.status === 'queued' && orca.online) {
            repos ??= requireResult(await run(['repo', 'list']), 'Não foi possível consultar os projetos.');
            const repoList = Array.isArray(repos) ? repos : repos.repos ?? [];
            const repo = chooseRepo(mission.prompt, repoList, mission.workspaceHint, orca.workspaces);
            await prepare(mission, job, orca.workspaces, repo);
          }
          if (job.status === 'ready' && orca.online) await dispatch(mission, job);
          if (['launching', 'dispatched', 'waiting', 'working'].includes(job.status)) await updateJob(job, orca.workspaces, orca.online);
        } catch (error) {
          if (job.status === 'queued' && disconnected(error.code)) mission.connection = error.message;
          else Object.assign(job, { status: 'failed', detail: error.message, finishedAt: now() });
        }
      }
      if (!activeMission(mission)) mission.finishedAt ??= now();
    } finally {
      if (original !== JSON.stringify(mission)) await persist();
    }
  }

  function tick() {
    pending ??= advance().finally(() => { pending = null; });
    return pending;
  }
  return { submit, withdraw, rememberUsage, tick, list: () => missions };
}
