import { copyFile, mkdir, readFile, rename, writeFile, lstat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { orcaCommand, readOrca } from './orca.mjs';
import { workspaceKey } from './usage.mjs';

const execFileAsync = promisify(execFile);
const finished = new Set(['done', 'blocked', 'failed', 'canceled']);

export const fixedRoles = {
  manager: { id: 'manager', name: 'Orquestrador', department: 'Diretoria & Arquitetura' },
  executor: { id: 'executor', name: 'Engenharia', department: 'Desenvolvimento & Tech' },
  marketing: { id: 'marketing', name: 'Marketing', department: 'Growth & Criativo' },
  legal: { id: 'legal', name: 'Jurídico', department: 'Jurídico & Compliance' },
  accounting: { id: 'accounting', name: 'Contábil', department: 'Contábil & Estratégia' }
};

const availableRoles = {
  development: {
    name: 'Engenharia',
    provider: 'codex',
    office: 'executor',
    internTitle: 'Estagiário · Engenharia',
    action: 'Implemente e valide a parte técnica. Faça as verificações relevantes e registre documentação clara do que foi feito.'
  },
  marketing: {
    name: 'Marketing',
    provider: 'antigravity',
    office: 'marketing',
    internTitle: 'Estagiário · Marketing',
    action: 'Cuide da análise de marketing, posicionamento, comunicação ou SEO. Entregue recomendações e materiais aplicáveis bem documentados.'
  },
  legal: {
    name: 'Jurídico',
    provider: 'antigravity',
    office: 'legal',
    internTitle: 'Estagiário · Jurídico',
    action: 'Pesquise fontes oficiais vigentes e prepare documentação informativa com jurisdição, data de consulta, links e limites da análise.'
  },
  accounting: {
    name: 'Contábil',
    provider: 'antigravity',
    office: 'accounting',
    internTitle: 'Estagiário · Contábil',
    action: 'Documente o tratamento contábil, financeiro ou fiscal em caráter informativo, cite fontes oficiais atuais e indique dados pendentes.'
  },
  management: {
    name: 'Orquestrador',
    provider: 'codex',
    office: 'manager',
    internTitle: 'Estagiário · Operações',
    action: 'Organize a entrega, estruture a documentação acionável e valide o resultado no contexto disponível.'
  }
};

const patterns = [
  ['development', /\b(desenvolvimento|desenvolvedor(?:es)?|engenharia|codex|front.?end|back.?end|codigo|implementar|refatorar|sistema|site|api|app)\b/],
  ['marketing', /\b(marketing|seo|campanha|branding|divulgacao|publicidade|instagram|vitrine|posts?|copy)\b/],
  ['legal', /\b(juridic[oa]|contratos?|lgpd|compliance|legislacao|termos)\b/],
  ['accounting', /\b(contabilidade|contabil|fiscal|contador(?:a)?|tributari[oa]|orcamento|financeiro)\b/]
];

const normalized = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const slug = value => normalized(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const missionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const safeFileName = name => {
  const parsed = path.parse(path.basename(String(name || 'anexo')));
  const base = slug(parsed.name).slice(0, 48) || 'arquivo';
  const ext = parsed.ext.toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
  return base + ext;
};

const imageMime = mime => /^image\/(png|jpe?g|webp|gif|svg\+xml|bmp)$/i.test(mime || '');
const imageExt = name => /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(name || '');

export function orchestratorLabel(provider, model = '') {
  const m = String(model).toLowerCase();
  if (m.includes('sol')) return 'Sol 6.2';
  if (m.includes('carbon')) return 'Carbon';
  return provider === 'codex' ? 'Sol 6.2' : 'Carbon';
}

export function enrichPlanners(planners, quotas) {
  return planners.map(item => {
    const quota = quotas?.[item.provider] ?? null;
    const available = quota ? Boolean(quota.available) : true;
    let unavailableReason = '';
    if (quota && !available) {
      if (quota.fiveHour && quota.fiveHour.remaining <= 0) {
        unavailableReason = `Sem saldo de 5h${quota.fiveHour.resetLabel ? ' (renova às ' + quota.fiveHour.resetLabel + ')' : ''}`;
      } else if (quota.weekly && quota.weekly.remaining <= 0) {
        unavailableReason = `Sem saldo semanal${quota.weekly.resetLabel ? ' (renova ' + quota.weekly.resetLabel + ')' : ''}`;
      } else {
        unavailableReason = 'Sem uso restante disponível';
      }
    }
    return {
      ...item,
      label: item.label || orchestratorLabel(item.provider, item.model),
      available,
      unavailableReason,
      fiveHour: quota?.fiveHour ?? null,
      weekly: quota?.weekly ?? null
    };
  });
}

export function planMission(prompt) {
  const text = normalized(prompt);
  const named = patterns.filter(([, pattern]) => pattern.test(text)).map(([role]) => role);
  const teamwork = /\b(equipe|especialistas|departamentos|responsaveis|agentes|estagiarios|cada area|multidisciplinar)\b/.test(text);
  const roles = teamwork && named.length ? named : [named.includes('development') ? 'development' : named[0] ?? 'management'];
  const amount = text.match(/(\d+(?:[.,]\d+)?)\s*(mil|k)?\s+tokens\b/);
  const target = amount
    ? amount[2] ? Number(amount[1].replace(',', '.')) * 1000 : Number(amount[1].replace(/[.,]/g, ''))
    : 25_000;
  const first = prompt.split(/\n|(?<=[.!?])\s/)[0].trim();
  const title = first.length > 70 ? first.slice(0, 67).trimEnd() + '…' : first;
  return {
    title,
    budget: Math.max(1000, Math.min(10_000_000, Math.round(target))),
    jobs: roles.map(role => ({ role, ...availableRoles[role], intern: true, status: 'queued' }))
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
  const found = repos.filter(repo => repo.kind !== 'folder' && !/^vm-bancada|^tz-/i.test(repo.displayName ?? '')).flatMap(repo => {
    const names = [repo.displayName, path.basename(repo.path ?? '')].filter(Boolean);
    const matches = names.map(name => slug(name).replaceAll('-', '')).filter(name => name.length >= 5 && text.includes(name));
    return matches.length ? [{ repo, weight: Math.max(...matches.map(name => name.length)) }] : [];
  }).sort((a, b) => b.weight - a.weight);
  return found[0] && found[0].weight !== found[1]?.weight ? found[0].repo : null;
}

const reportName = '.turno-zero-result.json';

function attachmentBlock(mission, workspacePath) {
  const list = mission.attachments ?? [];
  if (!list.length) return '';
  const lines = list.map(att => {
    const rel = `./anexos/${att.safeName}`;
    const full = workspacePath ? path.join(workspacePath, 'anexos', att.safeName) : att.savedPath;
    const tag = att.isImage ? '[IMAGEM]' : '[ARQUIVO]';
    return `- ${tag} ${att.name} -> relativo: ${rel}${full ? ` | absoluto: ${full}` : ''} (${att.mimeType || 'arquivo'})`;
  });
  return [
    'Arquivos e imagens anexados ao plano (copiados em ./anexos/ neste workspace — abra e inspecione visualmente as imagens e leia os documentos anexados usando suas ferramentas de leitura de arquivo):',
    ...lines
  ].join('\n');
}

export function buildOrder(mission, job) {
  const filesSection = [attachmentBlock(mission, job.path), 'Antes de concluir, consulte VALEMIND-CONTEXTO-' + mission.id + '.md na raiz se existir. Ele contém orientações enviadas durante a execução.', ...(mission.contextNotes ?? []).slice(-3)].filter(Boolean).join('\n');
  const projectNote = mission.projectName
    ? `Projeto ValeMind vinculado: ${mission.projectName}${mission.projectCategoryName ? ' (' + mission.projectCategoryName + ')' : ''}${mission.workspaceHint ? ' · Pasta base: ' + mission.workspaceHint : ''}`
    : '';

  if (mission.managed && job.role === 'planning') {
    const roles = Object.entries(availableRoles).map(([key, role]) => key + ' (' + role.name + ')').join(', ');
    const previous = mission.jobs.filter(item => item !== job && !item.superseded && item.role !== 'planning' && finished.has(item.status));
    const context = previous.slice(-4).map(item => ({
      role: item.role, status: item.status, workspace: item.path, docId: item.docId,
      summary: (item.result?.summary ?? item.detail)?.slice(0, 400),
      question: item.result?.attentionRequest ?? item.attentionContext
    }));
    const answers = mission.answers?.slice(-5).map(({ question, answer, attachments }) => ({
      question, answer, attachments: attachments?.map(a => a.safeName)
    }));
    return [
      'Você é o Orquestrador Fixo do escritório virtual da ValeMind. Determine o próximo trabalho para os estagiários temporários de cada área e, quando possível, resolva impasses usando o contexto. O sistema despacha os estagiários a partir do seu relatório e arquiva a documentação final de cada um. Faça apenas o planejamento.',
      projectNote,
      'Pedido original:\n' + mission.prompt,
      filesSection,
      answers?.length && 'Respostas do usuário:\n' + JSON.stringify(answers),
      context.length && 'Entregas e impasses anteriores:\n' + JSON.stringify(context),
      job.continuation && 'Objetivo restante previsto no plano anterior:\n' + job.continuation,
      'Use um único executor por padrão. Divida somente quando houver entregas independentes que exijam competências distintas. Aproveite os relatórios existentes e só abra nova rodada para trabalho indispensável. Áreas: ' + roles + '. Para cada área escolhida, defina uma entrega independente com escopo, documentação esperada e critérios de aceite em até 1500 caracteres. As tarefas de um plano rodam em paralelo. Faça apenas a próxima etapa; não repita entregas concluídas. Se houver imagens ou arquivos em ./anexos/, instrua explicitamente os estagiários sobre o que observar neles.',
      'Se houver aprovação após prévias, despache primeiro as prévias e use "nextQuestion" para a pergunta a mostrar depois que terminarem. Não autorize por conta própria etapas que dependem do usuário. Se a próxima etapa já estiver autorizada e precisar do resultado da atual, use "continueAfter" com o objetivo específico restante (apenas junto de tarefas e sem "nextQuestion").',
      'Meta indicativa para este planejamento: ' + jobBudget(mission, job) + ' tokens sem cache + saída.',
      'Crie ' + reportName + ' na raiz com JSON. Para despachar, use {"status":"done","summary":"resumo","tasks":{"development":"tarefa"}} e acrescente "nextQuestion" se precisar de resposta depois das entregas. Para perguntar antes de despachar, use {"status":"blocked","summary":"motivo","attentionRequest":"pergunta específica"}. Em rodada posterior, use {"status":"done","summary":"por que a demanda pode terminar","complete":true} apenas se tudo já tiver sido atendido.'
    ].filter(Boolean).join('\n\n');
  }
  if (job.role === 'planning') {
    const executors = mission.jobs.filter(item => item !== job);
    const tasks = Object.fromEntries(executors.map(item => [item.role, 'Escopo e critérios de aceite']));
    return [
      'Planeje a demanda da ValeMind. Produza apenas um plano estruturado, sem executar a demanda nem iniciar outros agentes.',
      projectNote,
      'Pedido do usuário:\n' + mission.prompt,
      filesSection,
      'Divida o trabalho entre as áreas indicadas. Para cada uma, descreva uma entrega independente com escopo, documentação esperada, restrições e critérios de aceite verificáveis. Se houver dependências essenciais que impeçam execução em paralelo, descreva-as e marque o plano como bloqueado.',
      'Use estas metas em tokens sem cache + saída: ' + jobBudget(mission, job) +
        ' para Planejamento e ' + jobBudget(mission, executors[0]) + ' para cada área de execução.',
      'Grave na raiz deste workspace o arquivo ' + reportName + ' com este formato JSON: ' +
        JSON.stringify({ status: 'done', summary: 'Resumo do plano', tasks }) +
        '. Cada tarefa deve ter até 1500 caracteres. Se faltar algo essencial, use status "blocked", explique no resumo e preencha "attentionRequest" com a pergunta necessária.'
    ].filter(Boolean).join('\n\n');
  }
  const planner = mission.jobs.find(item => item.role === 'planning');
  const task = mission.managed ? job.task : planner?.result?.tasks?.[job.role];
  return [
    `Você atua como estagiário especialista alocado em ${job.name} nesta demanda da ValeMind. Ao concluir, sua sessão será encerrada e apenas sua entrega e documentação serão preservadas.`,
    projectNote,
    'Pedido do usuário:\n' + mission.prompt,
    filesSection,
    mission.jobs.length - Number(Boolean(planner)) > 1 ? 'Trabalhe apenas na sua parte. A equipe tem diretórios independentes.' : 'Conduza esta entrega de ponta a ponta.',
    job.action,
    task && 'Sua tarefa definida pelo Orquestrador:\n' + task,
    mission.managed && 'Execute somente a tarefa do plano. As outras etapas do pedido original são contexto. Se o plano indicar entregas locais anteriores, consulte-as em leitura e grave suas alterações e documentações neste workspace.',
    'Conclua e verifique a entrega. Faça buscas direcionadas, leia apenas trechos relevantes, limite saídas de ferramentas e reutilize verificações existentes. Registre decisões e próximos passos no workspace. Meta indicativa para esta parte: ' + jobBudget(mission, job) + ' tokens sem cache + saída.',
    'Use somente este workspace para produzir a entrega e deixe tudo bem documentado (ex. em Markdown) para revisão local. Sem push, deploy, publicação ou alterações em produção.',
    'Ao terminar, crie na raiz do workspace o arquivo ' + reportName +
      ' com JSON: {"status":"done","summary":"documentação executiva do trabalho realizado, decisões e caminhos dos arquivos gerados","evidence":["checagem ou fonte"]}. Deixe este arquivo fora de commits. Se faltar algo essencial, use "blocked", explique o impedimento e preencha "attentionRequest" com a pergunta necessária. Não declare verificações que não executou.'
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
  runtime_unavailable: 'O Orca ainda não está disponível. A demanda fica na fila enquanto ele inicia.',
  runtime_access_denied: 'Sem acesso ao Orca local. Confira a configuração da CLI no Orca.',
  ENOENT: 'CLI do Orca não encontrada. Abra o Orca ou configure ORCA_BIN.',
  waiting: 'Conclua a ação pendente no Orca para a demanda continuar.'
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
  return { ...job, nameInOrca: 'vm-' + slug(mission.title).slice(0, 25) + '-' + job.role + phase + '-' + mission.id.slice(0, 8) };
}

function managerJob(mission, planner, round, continuation) {
  return nameJob(mission, {
    role: 'planning',
    name: round === 1 ? 'Orquestrador · Plano' : 'Orquestrador · Rodada ' + round,
    office: 'manager',
    intern: false,
    provider: planner.provider,
    model: planner.model,
    effort: planner.effort,
    round,
    continuation,
    budget: Math.min(12_000, Math.round(mission.budget * 0.15)),
    status: 'queued'
  });
}

function askForInput(mission, text, reason) {
  mission.question = { id: randomUUID(), text, reason };
}

function resolveExecutionTarget(config, executionModels, quotas) {
  let provider = config.provider;
  if (quotas) {
    const primaryOk = quotas[provider]?.available;
    const alt = provider === 'codex' ? 'antigravity' : 'codex';
    if (primaryOk === false && quotas[alt]?.available === true) {
      provider = alt;
    }
  }
  return { provider, model: executionModels[provider] };
}

function advanceManagedMission(mission, executionModels, quotas) {
  const manager = mission.jobs.findLast(job => job.role === 'planning');
  if (!finished.has(manager.status)) return;
  if (manager.status !== 'done') {
    askForInput(mission, manager.result?.attentionRequest || 'O que o Orquestrador precisa saber ou ajustar para prosseguir?',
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
      const target = resolveExecutionTarget(config, executionModels, quotas);
      mission.jobs.push(nameJob(mission, {
        ...config,
        role,
        intern: true,
        task,
        status: 'queued',
        round: manager.round,
        budget,
        provider: target.provider,
        model: target.model
      }));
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
  projectStore = null,
  useDefaultOrchestrators = false,
  plannerProvider = process.env.VALEMIND_PLANNER_PROVIDER || process.env.TURNO_ZERO_PLANNER_PROVIDER || 'codex',
  plannerModel = process.env.VALEMIND_SOL_MODEL || process.env.TURNO_ZERO_PLANNER_MODEL || (useDefaultOrchestrators ? 'gpt-6.2-sol' : undefined),
  plannerEffort = process.env.VALEMIND_SOL_EFFORT || process.env.TURNO_ZERO_PLANNER_EFFORT || (useDefaultOrchestrators ? 'medium' : undefined),
  geminiPlannerModel = process.env.VALEMIND_CARBON_MODEL || process.env.TURNO_ZERO_GEMINI_PLANNER_MODEL || (useDefaultOrchestrators ? 'gemini-4-carbon-high' : undefined),
  executionModels = {
    codex: process.env.VALEMIND_CODEX_INTERN_MODEL || process.env.TURNO_ZERO_CODEX_MODEL || (useDefaultOrchestrators ? 'gpt-6-luna' : undefined),
    antigravity: process.env.VALEMIND_AGY_INTERN_MODEL || process.env.TURNO_ZERO_ANTIGRAVITY_MODEL || (useDefaultOrchestrators ? 'gemini-3.8-flash-low' : undefined)
  },
  directory = process.env.VALEMIND_DATA_DIR || process.env.TURNO_ZERO_DATA_DIR ||
    path.join(process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'ValeMind')
}) {
  const file = path.join(directory, port === 4321 ? 'missions.json' : 'missions-' + port + '.json');
  const attachmentsRoot = path.join(directory, 'anexos');
  let missions = [];
  if (plannerModel && !['codex', 'antigravity'].includes(plannerProvider)) {
    throw new Error('TURNO_ZERO_PLANNER_PROVIDER deve ser codex ou antigravity.');
  }
  const planners = new Map();
  if (!demo) {
    if (plannerModel) {
      planners.set(plannerProvider, {
        provider: plannerProvider,
        model: plannerModel,
        effort: plannerEffort,
        label: orchestratorLabel(plannerProvider, plannerModel)
      });
    }
    if (geminiPlannerModel && !planners.has('antigravity')) {
      planners.set('antigravity', {
        provider: 'antigravity',
        model: geminiPlannerModel,
        label: orchestratorLabel('antigravity', geminiPlannerModel)
      });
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

  async function saveAttachments(targetMissionId, rawAttachments, round = 1) {
    if (!Array.isArray(rawAttachments) || !rawAttachments.length) return [];
    if (rawAttachments.length > 15) {
      throw Object.assign(new Error('Anexe no máximo 15 arquivos por envio.'), { status: 400 });
    }
    const saved = [];
    const targetDir = path.join(attachmentsRoot, targetMissionId);
    if (!demo) await mkdir(targetDir, { recursive: true });

    for (const [idx, item] of rawAttachments.entries()) {
      if (!item || typeof item !== 'object' || typeof item.dataBase64 !== 'string') continue;
      const base64Clean = item.dataBase64.includes(',') ? item.dataBase64.split(',').pop() : item.dataBase64;
      const buffer = Buffer.from(base64Clean, 'base64');
      if (!buffer.length) continue;
      if (buffer.length > 25 * 1024 * 1024) {
        throw Object.assign(new Error(`O arquivo ${item.name || ''} excede 25 MB.`), { status: 413 });
      }
      const originalName = String(item.name || `arquivo-${idx + 1}`).slice(0, 120);
      const safeName = `${round}-${idx + 1}-${safeFileName(originalName)}`;
      const mimeType = typeof item.type === 'string' ? item.type.slice(0, 100) : 'application/octet-stream';
      const savedPath = demo ? '' : path.join(targetDir, safeName);
      if (!demo) await writeFile(savedPath, buffer);
      saved.push({
        id: randomUUID(),
        name: originalName,
        safeName,
        mimeType,
        size: buffer.length,
        isImage: imageMime(mimeType) || imageExt(originalName),
        savedPath,
        round
      });
    }
    return saved;
  }

  async function stageAttachmentsToWorkspace(mission, workspacePath) {
    if (demo || !workspacePath || !Array.isArray(mission.attachments) || !mission.attachments.length) return;
    const destDir = path.join(workspacePath, 'anexos');
    await mkdir(destDir, { recursive: true });
    for (const att of mission.attachments) {
      if (!att.savedPath) continue;
      try {
        await copyFile(att.savedPath, path.join(destDir, att.safeName));
      } catch { /* attachment missing or unreadable */ }
    }
  }

  let bancadaRepoId = null;
  async function ensureBancadaRepo(repos) {
    if (bancadaRepoId) return bancadaRepoId;
    const bancadaPath = path.join(directory, 'bancada-estagio');
    const existing = repos.find(r => workspaceKey(r.path) === workspaceKey(bancadaPath));
    if (existing) {
      bancadaRepoId = existing.id;
      return bancadaRepoId;
    }
    try {
      await mkdir(bancadaPath, { recursive: true });
      const gitDir = path.join(bancadaPath, '.git');
      const hasGit = await lstat(gitDir).then(() => true).catch(() => false);
      if (!hasGit) {
        await execFileAsync('git', ['init'], { cwd: bancadaPath, windowsHide: true });
        await execFileAsync('git', ['config', 'user.email', 'office@valemind.tech'], { cwd: bancadaPath, windowsHide: true });
        await execFileAsync('git', ['config', 'user.name', 'ValeMind Office'], { cwd: bancadaPath, windowsHide: true });
        await writeFile(path.join(bancadaPath, 'README.md'), '# Bancada Temporária · ValeMind\n', 'utf8');
        await execFileAsync('git', ['add', 'README.md'], { cwd: bancadaPath, windowsHide: true });
        await execFileAsync('git', ['commit', '-m', 'init'], { cwd: bancadaPath, windowsHide: true });
      }
      const added = await run(['repo', 'add', '--path', bancadaPath, '--kind', 'git']);
      if (added.ok) {
        const repoObj = added.result?.repo ?? added.result;
        bancadaRepoId = repoObj?.id ?? null;
        if (bancadaRepoId) {
          void run(['repo', 'hide', '--repo', 'id:' + bancadaRepoId]).catch(() => {});
          return bancadaRepoId;
        }
      }
    } catch {
      /* fallback to folder workspace when git or custom mock run is used */
    }
    return null;
  }

  async function finalizeAndDiscardJob(mission, job) {
    if (job.archived) return;
    job.archived = true;
    job.discarded = job.role !== 'planning';
    if (projectStore) {
      try {
        const doc = await projectStore.archiveInternDoc({
          mission,
          job,
          preserveFiles: Boolean(job.tempWorkspace)
        });
        if (doc) job.docId = doc.id;
      } catch { /* keep mission state moving even if doc write fails */ }
    }
    if (job.tempWorktree && job.path) {
      void run(['worktree', 'rm', '--worktree', 'path:' + job.path, '--force'], 10_000).catch(() => {});
    } else if (job.tempFolder && job.path) {
      if (projectStore) void projectStore.discardTempFolder(job.path);
    }
  }

  async function currentQuotas() {
    if (demo) return null;
    try {
      const orca = await discover();
      return orca?.quotas ?? null;
    } catch {
      return null;
    }
  }

  async function submit({ id, prompt, workspaceHint, projectId, planner, attachments } = {}) {
    const previous = missions.find(mission => mission.id === id);
    if (previous) return previous;
    const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
    if (typeof id !== 'string' || !missionId.test(id) || (!cleanPrompt && (!Array.isArray(attachments) || !attachments.length)) || cleanPrompt.length > 4000) {
      throw Object.assign(new Error('Escreva um pedido de até 4.000 caracteres.'), { status: 400 });
    }
    if (missions.some(activeMission)) {
      throw Object.assign(new Error('O escritório já está conduzindo uma demanda ativa.'), { status: 409 });
    }

    const quotas = await currentQuotas();
    const enriched = enrichPlanners([...planners.values()], quotas);

    if (planner !== undefined && !planners.has(planner)) {
      throw Object.assign(new Error('Escolha um orquestrador disponível.'), { status: 400 });
    }
    if (planner !== undefined && quotas) {
      const chosen = enriched.find(item => item.provider === planner);
      if (chosen && !chosen.available) {
        throw Object.assign(new Error(`${chosen.label} está sem saldo restante (${chosen.unavailableReason}).`), { status: 400 });
      }
    }

    const matchedProject = projectStore?.matchProject(projectId, workspaceHint) ?? null;
    const resolvedHint = typeof workspaceHint === 'string' && workspaceHint.trim()
      ? workspaceHint.trim().slice(0, 600)
      : (matchedProject?.repoPath ?? '');

    const effectivePrompt = cleanPrompt || 'Analise os arquivos e imagens anexados e proponha o plano de ação.';
    const plan = planMission(effectivePrompt);
    const savedAttachments = await saveAttachments(id, attachments, 1);

    const mission = {
      ...plan,
      id,
      prompt: effectivePrompt,
      createdAt: now(),
      demo,
      projectId: matchedProject?.id ?? (typeof projectId === 'string' && projectId ? projectId : null),
      projectName: matchedProject?.name ?? null,
      projectCategory: matchedProject?.category ?? null,
      projectCategoryName: matchedProject ? projectStore?.categories?.[matchedProject.category]?.name : null,
      workspaceHint: resolvedHint,
      attachments: savedAttachments
    };

    if (!demo) {
      for (const job of mission.jobs) {
        const target = resolveExecutionTarget(job, executionModels, quotas);
        job.provider = target.provider;
        job.model = target.model;
      }
      let selected = null;
      if (planner !== undefined) {
        selected = planners.get(planner);
      } else if (enriched.length) {
        const availablePlanner = enriched.find(item => item.available);
        if (quotas && !availablePlanner) {
          throw Object.assign(new Error('Nenhum orquestrador (Sol 6.2 ou Carbon) possui saldo restante de 5h e semanal no momento.'), { status: 409 });
        }
        selected = availablePlanner ? planners.get(availablePlanner.provider) : planners.values().next().value;
      }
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

  async function addContext(id, text) {
    const mission = missions.find(item => item.id === id);
    const note = typeof text === 'string' ? text.trim() : '';
    if (!mission || !activeMission(mission) || mission.stopRequested) throw Object.assign(new Error('Operação encerrada.'), {status: 409});
    if (!note || note.length > 2000) throw Object.assign(new Error('Envie até 2.000 caracteres.'), {status: 400});
    mission.contextNotes = [...(mission.contextNotes ?? []), note];
    await persist();
    for (const job of mission.jobs.filter(item => item.path && !finished.has(item.status))) {
      await writeFile(path.join(job.path, 'VALEMIND-CONTEXTO-' + id + '.md'), mission.contextNotes.join('\n\n'), 'utf8');
    }
  }

  async function withdraw(id) {
    const mission = missions.find(item => item.id === id);
    if (!mission || !activeMission(mission)) {
      throw Object.assign(new Error('A demanda já saiu da fila.'), { status: 409 });
    }
    mission.stopRequested = true;
    await persist();
    if (pending) await pending;
    if (!mission.canceled) await tick();
  }

  async function stopJobs(mission) {
    for (const job of mission.jobs) {
      if (!demo && job.path && ['working','waiting','dispatched','launching'].includes(job.status)) {
        requireResult(await run(['terminal','close','--worktree','path:' + job.path,'--all']), 'O Orca não confirmou a parada.');
        job.status = 'canceled';
        job.finishedAt = now();
      }
    }
    const finishedAt = now();
    mission.finishedAt = finishedAt;
    mission.canceled = true;
    mission.connection = '';
    delete mission.question;
    delete mission.nextQuestion;
    delete mission.continueAfter;
    for (const job of mission.jobs) {
      if (!finished.has(job.status)) Object.assign(job, { status: 'canceled', discarded: job.role !== 'planning', finishedAt });
    }
    await persist();
  }

  async function answer(id, { questionId, answer: replyText, attachments } = {}) {
    const index = missions.findIndex(item => item.id === id);
    const previous = missions[index];
    const cleanAnswer = typeof replyText === 'string' ? replyText.trim() : '';
    if (typeof questionId !== 'string' || (!cleanAnswer && (!Array.isArray(attachments) || !attachments.length)) || cleanAnswer.length > 4000) {
      throw Object.assign(new Error('Escreva uma resposta de até 4.000 caracteres.'), { status: 400 });
    }
    if (previous?.answers?.some(item => item.id === questionId)) return;
    if (previous?.question?.id !== questionId) {
      throw Object.assign(new Error('Esta pergunta já mudou. Atualize a demanda.'), { status: 409 });
    }
    const manager = previous.jobs.findLast(job => job.role === 'planning');
    const nextRound = (manager?.round ?? 1) + 1;
    const newAttachments = await saveAttachments(id, attachments, nextRound);

    const quotas = await currentQuotas();
    let nextPlanner = manager;
    if (quotas && manager && quotas[manager.provider]?.available === false) {
      const alt = enrichPlanners([...planners.values()], quotas).find(item => item.available);
      if (alt) nextPlanner = planners.get(alt.provider);
    }

    const mission = {
      ...previous,
      question: undefined,
      recoveryAttempted: false,
      attachments: [...(previous.attachments ?? []), ...newAttachments],
      answers: [
        ...(previous.answers ?? []),
        {
          id: questionId,
          question: previous.question.text,
          answer: cleanAnswer || '(Arquivos anexados)',
          attachments: newAttachments
        }
      ],
      jobs: [
        ...previous.jobs.map(job => job === manager && job.status !== 'done' ? { ...job, superseded: true } : job),
        managerJob(previous, nextPlanner, nextRound)
      ]
    };
    missions[index] = mission;
    try { await persist(); }
    catch (error) { missions[index] = previous; throw error; }
  }

  async function rememberUsage(mission, usage) {
    if (demo || mission.recordedUsage || !usage.events || !mission.finishedAt || now() - mission.finishedAt < 15_000) return;
    mission.recordedUsage = usage;
    await persist();
  }

  async function prepare(mission, job, workspaces, repo, reposList = []) {
    job.status = 'preparing';
    await persist();
    let targetRepoId = repo?.id ?? null;
    let isTempBancada = false;
    if (!targetRepoId && useDefaultOrchestrators) {
      targetRepoId = await ensureBancadaRepo(reposList);
      isTempBancada = Boolean(targetRepoId);
    }
    if (targetRepoId) {
      const response = await run(['worktree', 'create', '--repo', 'id:' + targetRepoId, '--name', job.nameInOrca, '--no-parent', '--setup', 'skip'], 45_000);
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
      if (isTempBancada) {
        job.tempWorkspace = true;
        job.tempWorktree = true;
      }
    } else {
      job.path = path.join(directory, 'escritorio', mission.id, job.nameInOrca);
      job.tempWorkspace = true;
      job.tempFolder = true;
      await mkdir(job.path, { recursive: true });
      if (!workspaces.some(item => item.key === workspaceKey(job.path))) {
        const added = requireResult(await run(['repo', 'add', '--path', job.path, '--kind', 'folder']), 'O Orca não conseguiu abrir a pasta da demanda.');
        const addedId = (added?.repo ?? added)?.id;
        if (addedId && useDefaultOrchestrators) {
          void run(['repo', 'hide', '--repo', 'id:' + addedId]).catch(() => {});
        }
      }
    }
    if (!path.isAbsolute(job.path ?? '')) throw new Error('O Orca não retornou um caminho de trabalho local.');
    await stageAttachmentsToWorkspace(mission, job.path);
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
      await finalizeAndDiscardJob(mission, job);
      return;
    }
    if (!connected) return;
    if (agent?.interrupted || ['blocked', 'error'].includes(currentState)) {
      Object.assign(job, { status: 'blocked', detail: 'O Orca sinalizou uma interrupção na sessão.', finishedAt: now() });
      if (agent.reply?.trim()) job.attentionContext = agent.reply.trim().slice(0, 1200);
      await finalizeAndDiscardJob(mission, job);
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
        job.detail = 'O turno terminou sem o relatório estruturado de entrega.';
        job.result = agent.reply ? { summary: agent.reply, evidence: [] } : null;
        delete job.attentionContext;
        job.finishedAt = now();
        await finalizeAndDiscardJob(mission, job);
      }
      return;
    }
    if (now() - (job.seenAt ?? job.startedAt) > 150_000) {
      job.status = 'failed';
      job.detail = job.dispatchProblem || (job.seenAt ? 'A sessão deixou de aparecer no Orca.' : 'A sessão ainda não apareceu no Orca.');
      job.finishedAt = now();
      await finalizeAndDiscardJob(mission, job);
    }
  }

  let opening = false;
  let pending;
  async function advance() {
    const mission = missions.find(activeMission);
    if (!mission) return;
    if (mission.stopRequested) { await stopJobs(mission); return; }
    if (mission.question) return;
    if (demo) {
      for (const [index, job] of mission.jobs.entries()) {
        if (finished.has(job.status)) continue;
        const elapsed = now() - mission.createdAt - index * 1000;
        if (elapsed > 4200) {
          job.status = 'done';
          job.discarded = job.role !== 'planning';
          job.finishedAt = now();
          job.result = {
            summary: `Documentação simulada de ${job.name} salva com sucesso. Estagiário dispensado.`,
            evidence: ['Validação concluída na rodada simulada.']
          };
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
      mission.connection = messageFor(orca.error) ?? 'Orca indisponível. A demanda retoma quando a conexão voltar.';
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
            let repo = null;
            if (job.role !== 'planning') {
              repo = chooseRepo(mission.prompt, repoList, mission.workspaceHint, orca.workspaces);
            }
            await prepare(mission, job, orca.workspaces, repo, repoList);
          }
          if (mission.stopRequested) break;
          if (job.status === 'ready' && orca.online) await dispatch(mission, job);
          if (['launching', 'dispatched', 'waiting', 'working'].includes(job.status)) await updateJob(mission, job, orca.workspaces, orca.online);
        } catch (error) {
          if (job.status === 'queued' && disconnected(error.code)) mission.connection = error.message;
          else {
            Object.assign(job, { status: 'failed', detail: error.message, finishedAt: now() });
            await finalizeAndDiscardJob(mission, job);
          }
        }
      }
      if (mission.managed && !mission.stopRequested) advanceManagedMission(mission, executionModels, orca.quotas);
      if (!activeMission(mission)) mission.finishedAt ??= now();
    } finally {
      if (original !== JSON.stringify(mission)) await persist();
    }
  }

  function tick() {
    pending ??= advance().finally(() => { pending = null; });
    return pending;
  }

  return {
    submit,
    withdraw,
    addContext,
    answer,
    rememberUsage,
    tick,
    list: () => missions,
    planners: [...planners.values()],
    plannersForQuotas: quotas => enrichPlanners([...planners.values()], quotas),
    attachmentsRoot,
    directory
  };
}
