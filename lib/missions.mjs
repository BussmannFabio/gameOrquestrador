import { mkdir, readFile, rename, writeFile, lstat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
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
  if (mission.managed && job.role === 'planning') {
    const roles = Object.entries(availableRoles).map(([key, role]) => key + ' (' + role.name + ')').join(', ');
    const previous = mission.jobs.filter(item => item !== job && !item.superseded && item.role !== 'planning' && finished.has(item.status));
    const context = previous.slice(-10).map(item => ({
      role: item.role, status: item.status, workspace: item.path, summary: (item.result?.summary ?? item.detail)?.slice(0, 700),
      question: item.result?.attentionRequest ?? item.attentionContext
    }));
    const answers = mission.answers?.slice(-5).map(({ question, answer }) => ({ question, answer }));
    return [
      'Você é o gerente do Turno Zero. Determine o próximo trabalho e, quando possível, resolva os impasses usando o contexto. O jogo despacha as tarefas do seu relatório. Faça apenas o planejamento.',
      'Pedido original:\n' + mission.prompt,
      answers?.length && 'Respostas do usuário:\n' + JSON.stringify(answers),
      context.length && 'Entregas e impasses anteriores:\n' + JSON.stringify(context),
      job.continuation && 'Objetivo restante previsto no plano anterior:\n' + job.continuation,
      'Escolha apenas as funções necessárias: ' + roles + '. Para cada função escolhida, defina uma entrega independente com escopo e critérios de aceite em até 1500 caracteres. As tarefas de um plano rodam em paralelo. Faça apenas a próxima etapa; não repita entregas concluídas. Ao corrigir um impasse, dê instruções concretas e inclua os caminhos de entregas anteriores que será preciso consultar.',
      'Se houver uma aprovação após prévias, despache primeiro as prévias. Use "nextQuestion" para a pergunta a mostrar depois que essas entregas terminarem. Não autorize por conta própria as etapas que dependem do usuário. Se a próxima etapa já estiver autorizada e precisar do resultado da atual, use "continueAfter" com o objetivo específico que ainda restará. Só use esse campo junto de tarefas e sem "nextQuestion".',
      'Meta indicativa para este planejamento: ' + jobBudget(mission, job) + ' tokens sem cache + saída.',
      'Crie ' + reportName + ' na raiz com JSON. Para despachar, use {"status":"done","summary":"resumo","tasks":{"development":"tarefa"}} e acrescente "nextQuestion" se precisar de resposta depois das entregas. Para perguntar antes de despachar, use {"status":"blocked","summary":"motivo","attentionRequest":"pergunta específica"}. Em uma rodada posterior, use {"status":"done","summary":"por que a missão pode terminar","complete":true} apenas se o pedido já tiver sido atendido ou o usuário tiver encerrado o trabalho.'
    ].filter(Boolean).join('\n\n');
  }
  if (job.role === 'planning') {
    const executors = mission.jobs.filter(item => item !== job);
    const tasks = Object.fromEntries(executors.map(item => [item.role, 'Escopo e critérios de aceite']));
    return [
      'Planeje a missão do Turno Zero. Produza apenas um plano, sem executar a missão nem iniciar outros agentes.',
      'Pedido do usuário:\n' + mission.prompt,
      'Divida o trabalho entre as funções indicadas. Para cada uma, descreva uma entrega independente, com escopo, restrições e critérios de aceite verificáveis. Preserve os requisitos do pedido. Se houver dependências essenciais entre funções que impeçam a execução em paralelo, descreva-as e marque o plano como bloqueado.',
      'O jogo calcula o orçamento. Use estas metas em tokens sem cache + saída: ' + jobBudget(mission, job) +
        ' para Planejamento e ' + jobBudget(mission, executors[0]) + ' para cada função de execução.',
      'Grave na raiz deste workspace o arquivo ' + reportName + ' com este formato JSON, substituindo os valores pelos textos do plano: ' +
        JSON.stringify({ status: 'done', summary: 'Resumo do plano', tasks }) +
        '. Cada tarefa deve ter até 1500 caracteres. Se faltar algo essencial, use status "blocked", explique no resumo e preencha "attentionRequest" com a pergunta ou a ação específica necessária para prosseguir.'
    ].join('\n\n');
  }
  const planner = mission.jobs.find(item => item.role === 'planning');
  const task = mission.managed ? job.task : planner?.result?.tasks?.[job.role];
  return [
    'Você é responsável por ' + job.name + ' nesta missão do Turno Zero.',
    'Pedido do usuário:\n' + mission.prompt,
    mission.jobs.length - Number(Boolean(planner)) > 1 ? 'Trabalhe apenas na sua parte. A equipe tem turnos e diretórios independentes.' : 'Conduza esta entrega de ponta a ponta.',
    job.action,
    task && 'Sua tarefa no plano de Gerência:\n' + task,
    mission.managed && 'Execute somente a tarefa do plano. As outras etapas do pedido original são contexto. Se o plano indicar entregas locais anteriores, consulte-as em leitura e grave suas alterações no workspace desta etapa.',
    'Mantenha o escopo e o contexto pequenos. Meta indicativa para esta parte: ' + jobBudget(mission, job) + ' tokens sem cache + saída.',
    'Use somente este workspace para produzir a entrega e respeite as instruções do projeto. Deixe mudanças para revisão local. Sem push, deploy, publicação ou alterações em produção.',
    'O relatório padrão do jogo é um arquivo novo. Ao terminar, crie na raiz do workspace o arquivo ' + reportName +
      ' com JSON: {"status":"done","summary":"resultado e caminhos dos arquivos","evidence":["checagem ou fonte"]}. Deixe este relatório fora de commits. Se faltar algo essencial, use "blocked", explique o impedimento e preencha "attentionRequest" com a pergunta ou a ação necessária para prosseguir. Não declare verificações que não executou.'
  ].filter(Boolean).join('\n\n');
}

function jobBudget(mission, job) {
  if (job.budget !== undefined) return job.budget;
  const planner = mission.jobs.find(item => item.role === 'planning');
  if (!planner) return Math.round(mission.budget / mission.jobs.length);
  const planningBudget = Math.min(12_000, Math.round(mission.budget * 0.15));
  return job === planner ? planningBudget : Math.round((mission.budget - planningBudget) / (mission.jobs.length - 1));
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

async function readReport(directory, plannedRoles, managerRound) {
  const file = path.join(directory, reportName);
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > 40_000) return null;
    const value = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    if (!['done', 'blocked'].includes(value?.status) || typeof value.summary !== 'string' || !value.summary.trim()) return null;
    const result = { status: value.status, summary: value.summary.trim().slice(0, 4000) };
    if (value.status === 'blocked' && typeof value.attentionRequest === 'string' && value.attentionRequest.trim()) {
      result.attentionRequest = value.attentionRequest.trim().slice(0, 1200);
    }
    if (managerRound && value.status === 'done') {
      const tasks = value.tasks ?? {};
      if (!tasks || typeof tasks !== 'object' || Array.isArray(tasks)) return null;
      const entries = Object.entries(tasks);
      if (entries.some(([role, task]) => !Object.hasOwn(availableRoles, role) ||
        typeof task !== 'string' || !task.trim() || task.length > 1500)) return null;
      const question = typeof value.nextQuestion === 'string' ? value.nextQuestion.trim().slice(0, 1200) : '';
      if (!entries.length && !question && !(managerRound > 1 && value.complete === true)) return null;
      result.tasks = Object.fromEntries(entries);
      if (question) result.nextQuestion = question;
      if (!question && entries.length && typeof value.continueAfter === 'string' && value.continueAfter.trim()) {
        result.continueAfter = value.continueAfter.trim().slice(0, 600);
      }
      if (!entries.length && value.complete === true && !question) result.complete = true;
    } else if (plannedRoles && value.status === 'done') {
      const tasks = plannedRoles.map(role => [role, value.tasks?.[role]]);
      if (tasks.some(([, task]) => typeof task !== 'string' || !task.trim() || task.length > 1500)) return null;
      result.tasks = Object.fromEntries(tasks);
    }
    return {
      ...result,
      evidence: Array.isArray(value.evidence) ? value.evidence.filter(item => typeof item === 'string').slice(0, 10).map(item => item.slice(0, 500)) : []
    };
  } catch { return null; }
}

export const activeMission = mission => Boolean(mission.question) || mission.jobs.some(job => !finished.has(job.status));
const nowMs = () => Date.now();

function nameJob(mission, job) {
  const phase = job.round > 1 ? '-r' + job.round : '';
  return { ...job, nameInOrca: 'tz-' + slug(mission.title).slice(0, 27) + '-' + job.role + phase + '-' + mission.id.slice(0, 8) };
}

function managerJob(mission, planner, round, continuation) {
  return nameJob(mission, { role: 'planning', name: round === 1 ? 'Planejamento' : 'Gerência · rodada ' + round,
    office: 'manager', provider: planner.provider, model: planner.model, effort: planner.effort, round, continuation,
    budget: Math.min(12_000, Math.round(mission.budget * 0.15)), status: 'queued' });
}

function askForInput(mission, text, reason) {
  mission.question = { id: randomUUID(), text, reason };
}

function advanceManagedMission(mission, executionModels) {
  const manager = mission.jobs.findLast(job => job.role === 'planning');
  if (!finished.has(manager.status)) return;
  if (manager.status !== 'done') {
    askForInput(mission, manager.result?.attentionRequest || 'O que o gerente precisa saber ou ajustar para prosseguir?',
      manager.result?.summary || manager.detail);
    return;
  }
  if (!manager.planApplied) {
    const tasks = Object.entries(manager.result.tasks);
    if (manager.result.nextQuestion) {
      mission.nextQuestion = manager.result.nextQuestion;
      delete mission.continueAfter;
    } else if (manager.result.continueAfter && !mission.nextQuestion) {
      mission.continueAfter = manager.result.continueAfter;
    }
    if (manager.result.complete) {
      delete mission.nextQuestion;
      delete mission.continueAfter;
    }
    const budget = Math.round((mission.budget - manager.budget) / Math.max(1, tasks.length));
    for (const [role, task] of tasks) {
      for (const prior of mission.jobs) {
        if (prior.role === role && ['blocked', 'failed'].includes(prior.status)) prior.superseded = true;
      }
      const config = availableRoles[role];
      mission.jobs.push(nameJob(mission, { ...config, role, task, status: 'queued', round: manager.round,
        budget, model: executionModels[config.provider] }));
    }
    manager.planApplied = true;
  }
  if (mission.jobs.some(job => !finished.has(job.status))) return;
  const blocked = mission.jobs.filter(job => job.role !== 'planning' && !job.superseded && ['blocked', 'failed'].includes(job.status));
  if (blocked.length && !manager.result.complete) {
    if (!mission.recoveryAttempted) {
      mission.recoveryAttempted = true;
      mission.jobs.push(managerJob(mission, manager, manager.round + 1));
      return;
    }
    const [first] = blocked;
    askForInput(mission, first.result?.attentionRequest || 'Como devo prosseguir com ' + first.name + '?',
      first.result?.summary || first.detail);
  } else if (mission.nextQuestion) {
    askForInput(mission, mission.nextQuestion);
    delete mission.nextQuestion;
  } else if (mission.continueAfter) {
    const continuation = mission.continueAfter;
    delete mission.continueAfter;
    if (mission.jobs.some(job => job.continuation && normalized(job.continuation) === normalized(continuation))) {
      askForInput(mission, 'Como devo prosseguir com esta etapa?', continuation);
      return;
    }
    mission.recoveryAttempted = false;
    mission.jobs.push(managerJob(mission, manager, manager.round + 1, continuation));
  }
}

export async function missionBoard({
  demo, run = orcaCommand, discover = readOrca, now = nowMs, port = 4321,
  plannerProvider = process.env.TURNO_ZERO_PLANNER_PROVIDER || 'codex',
  plannerModel = process.env.TURNO_ZERO_PLANNER_MODEL,
  plannerEffort = process.env.TURNO_ZERO_PLANNER_EFFORT,
  geminiPlannerModel = process.env.TURNO_ZERO_GEMINI_PLANNER_MODEL,
  executionModels = { codex: process.env.TURNO_ZERO_CODEX_MODEL, antigravity: process.env.TURNO_ZERO_ANTIGRAVITY_MODEL },
  directory = process.env.TURNO_ZERO_DATA_DIR ||
    path.join(process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'Turno Zero')
}) {
  const file = path.join(directory, port === 4321 ? 'missions.json' : 'missions-' + port + '.json');
  let missions = [];
  if (plannerModel && !['codex', 'antigravity'].includes(plannerProvider)) {
    throw new Error('TURNO_ZERO_PLANNER_PROVIDER deve ser codex ou antigravity.');
  }
  const planners = new Map();
  if (!demo) {
    if (plannerModel) planners.set(plannerProvider, { provider: plannerProvider, model: plannerModel, effort: plannerEffort });
    if (geminiPlannerModel && !planners.has('antigravity')) {
      planners.set('antigravity', { provider: 'antigravity', model: geminiPlannerModel });
    }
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

  async function submit({ id, prompt, workspaceHint, planner } = {}) {
    const previous = missions.find(mission => mission.id === id);
    if (previous) return previous;
    if (typeof id !== 'string' || !missionId.test(id) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) {
      throw Object.assign(new Error('Escreva um pedido de até 4.000 caracteres.'), { status: 400 });
    }
    if (planner !== undefined && !planners.has(planner)) {
      throw Object.assign(new Error('Escolha um planejador disponível.'), { status: 400 });
    }
    if (missions.some(activeMission)) throw Object.assign(new Error('O escritório já está cuidando de uma missão.'), { status: 409 });
    const plan = planMission(prompt.trim());
    const mission = { ...plan, id, prompt: prompt.trim(), createdAt: now(), demo,
      workspaceHint: typeof workspaceHint === 'string' ? workspaceHint.slice(0, 600) : '' };
    if (!demo) {
      for (const job of mission.jobs) job.model = executionModels[job.provider];
      const selected = planner === undefined ? planners.values().next().value : planners.get(planner);
      if (selected) {
        mission.managed = true;
        mission.jobs = [managerJob(mission, selected, 1)];
      }
    }
    if (!mission.managed) mission.jobs = mission.jobs.map(job => nameJob(mission, job));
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
    if (!mission || (!mission.question && !mission.jobs.every(job => job.status === 'queued'))) {
      throw Object.assign(new Error('A missão já saiu da fila.'), { status: 409 });
    }
    const finishedAt = now();
    mission.finishedAt = finishedAt;
    mission.canceled = true;
    mission.connection = '';
    delete mission.question;
    delete mission.nextQuestion;
    delete mission.continueAfter;
    for (const job of mission.jobs) if (!finished.has(job.status)) Object.assign(job, { status: 'canceled', finishedAt });
    await persist();
  }

  async function answer(id, { questionId, answer } = {}) {
    const index = missions.findIndex(item => item.id === id);
    const previous = missions[index];
    if (typeof questionId !== 'string' || typeof answer !== 'string' || !answer.trim() || answer.length > 4000) {
      throw Object.assign(new Error('Escreva uma resposta de até 4.000 caracteres.'), { status: 400 });
    }
    if (previous?.answers?.some(item => item.id === questionId)) return;
    if (previous?.question?.id !== questionId) {
      throw Object.assign(new Error('Esta pergunta já mudou. Atualize a missão.'), { status: 409 });
    }
    const manager = previous.jobs.findLast(job => job.role === 'planning');
    const mission = { ...previous, question: undefined, recoveryAttempted: false,
      answers: [...(previous.answers ?? []), { id: questionId, question: previous.question.text, answer: answer.trim() }],
      jobs: [...previous.jobs.map(job => job === manager && job.status !== 'done' ? { ...job, superseded: true } : job),
        managerJob(previous, manager, manager.round + 1)] };
    missions[index] = mission;
    try { await persist(); }
    catch (error) { missions[index] = previous; throw error; }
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
    const args = ['agent', 'launch', '--agent', job.provider, '--worktree', 'path:' + job.path];
    if (job.model) {
      args.push('--model', job.model);
      if (job.effort) args.push('--effort', job.effort);
    }
    args.push('--prompt', buildOrder(mission, job));
    const response = await run(args, 35_000);
    const op = response.error?.data?.operationId;
    const verified = !response.ok && typeof op === 'string'
      ? await run([...args, '--retry-launch', op], 35_000)
      : response;
    job.status = 'dispatched';
    if (!verified.ok) job.dispatchProblem = messageFor(verified.error?.code) ?? verified.error?.message ?? 'O Orca não confirmou o despacho.';
    await persist();
  }

  async function updateJob(mission, job, workspaces, connected) {
    if (!job.path) return;
    const room = workspaces.find(item => item.key === workspaceKey(job.path));
    const agent = room?.agents.find(item => item.id === job.session) ??
      room?.agents.find(item => item.provider === job.provider && item.primary) ??
      room?.agents.find(item => item.provider === job.provider);
    if (agent) {
      job.session = agent.id;
      if (['working', 'waiting', 'needs-you', 'done'].includes(agent.state)) job.seenAt = now();
    }
    const planning = job.role === 'planning';
    const plannedRoles = planning && !mission.managed ? mission.jobs.filter(item => item !== job).map(item => item.role) : undefined;
    const report = await readReport(job.path, plannedRoles, planning && mission.managed ? job.round : undefined);
    const currentState = agent?.state;
    if (report && ['done', undefined].includes(currentState)) {
      Object.assign(job, { status: report.status, result: report, detail: '', finishedAt: now() });
      delete job.attentionContext;
      return;
    }
    if (!connected) return;
    if (agent?.interrupted || ['blocked', 'error'].includes(currentState)) {
      Object.assign(job, { status: 'blocked', detail: 'O Orca sinalizou uma interrupção. Confira a sessão do agente.', finishedAt: now() });
      if (agent.reply?.trim()) job.attentionContext = agent.reply.trim().slice(0, 1200);
      return;
    }
    if (['waiting', 'needs-you'].includes(currentState)) {
      job.status = 'waiting';
      job.detail = messageFor('waiting');
      if (agent.reply?.trim()) job.attentionContext = agent.reply.trim().slice(0, 1200);
      return;
    }
    if (currentState === 'working') {
      job.status = 'working';
      job.detail = '';
      delete job.endedWithoutReportAt;
      delete job.attentionContext;
      return;
    }
    if (currentState === 'done') {
      job.endedWithoutReportAt ??= now();
      if (now() - job.endedWithoutReportAt > 22_000) {
        job.status = 'blocked';
        job.detail = 'O turno terminou sem o relatório de entrega.';
        job.result = agent.reply ? { summary: agent.reply, evidence: [] } : null;
        delete job.attentionContext;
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
    if (!mission || mission.question) return;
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
      const planner = mission.jobs.find(job => job.role === 'planning');
      for (const job of mission.jobs) {
        if (finished.has(job.status)) continue;
        if (!mission.managed && planner && planner !== job && planner.status !== 'done') {
          if (finished.has(planner.status)) {
            Object.assign(job, { status: 'blocked', finishedAt: now(), detail: 'A execução depende da revisão do planejamento.' });
          }
          continue;
        }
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
            let repo = null;
            if (job.role !== 'planning') {
              repos ??= requireResult(await run(['repo', 'list']), 'Não foi possível consultar os projetos.');
              const repoList = Array.isArray(repos) ? repos : repos.repos ?? [];
              repo = chooseRepo(mission.prompt, repoList, mission.workspaceHint, orca.workspaces);
            }
            await prepare(mission, job, orca.workspaces, repo);
          }
          if (job.status === 'ready' && orca.online) await dispatch(mission, job);
          if (['launching', 'dispatched', 'waiting', 'working'].includes(job.status)) await updateJob(mission, job, orca.workspaces, orca.online);
        } catch (error) {
          if (job.status === 'queued' && disconnected(error.code)) mission.connection = error.message;
          else Object.assign(job, { status: 'failed', detail: error.message, finishedAt: now() });
        }
      }
      if (mission.managed) advanceManagedMission(mission, executionModels);
      if (!activeMission(mission)) mission.finishedAt ??= now();
    } finally {
      if (original !== JSON.stringify(mission)) await persist();
    }
  }

  function tick() {
    pending ??= advance().finally(() => { pending = null; });
    return pending;
  }
  return { submit, withdraw, answer, rememberUsage, tick, list: () => missions, planners: [...planners.values()] };
}
