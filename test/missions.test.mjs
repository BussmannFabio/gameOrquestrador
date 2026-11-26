import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { activeMission, buildOrder, chooseRepo, missionBoard, planMission } from '../lib/missions.mjs';
import { parseQuotas } from '../lib/orca.mjs';
import { createProjectStore } from '../lib/projects.mjs';
import { workspaceKey } from '../lib/usage.mjs';
import { attentionNotices } from '../public/dispatch.mjs';

test('a single prompt plans a multidisciplinary team and infers a budget', () => {
  const plan = planMission('Monte uma equipe de desenvolvimento, jurídico, marketing e contabilidade com 120 mil tokens.');
  assert.deepEqual(plan.jobs.map(job => job.role), ['development', 'marketing', 'legal', 'accounting']);
  assert.equal(plan.budget, 120_000);
  assert.equal(planMission('Revise os testes em até 50.000 tokens.').budget, 50_000);
  assert.deepEqual(planMission('Refatorar o código que exibe os resultados de marketing.').jobs.map(job => job.role), ['development']);
  assert.equal(planMission('Organize a documentação interna.').jobs.length, 1);
});

test('projects are inferred from explicit names and never chosen by list order', () => {
  const repos = [
    { id: 'first', path: '/games/realmercado', displayName: 'RealMercado', kind: 'git' },
    { id: 'second', path: '/games/valemind', displayName: 'ValeMind', kind: 'git' }
  ];
  assert.equal(chooseRepo('Corrija a prévia do Real Mercado', repos)?.id, 'first');
  assert.equal(chooseRepo('Organize a equipe', repos), null);
  assert.equal(chooseRepo('Continue o ajuste', repos, '/games/valemind')?.id, 'second');
});

test('starts once, stages attachments, archives intern documentation, and discards finished intern', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'valemind-missions-'));
  const target = path.join(directory, 'worktree');
  const repo = { id: 'repo', path: directory, displayName: 'Loja Exemplo', kind: 'git' };
  const room = { name: 'workspace', key: workspaceKey(target), agents: [] };
  const calls = [];
  const discover = async () => ({ online: true, workspaces: [room] });
  const run = async args => {
    calls.push(args);
    if (args.join(' ') === 'repo list') return { ok: true, result: { repos: [repo] } };
    if (args[1] === 'create') {
      await mkdir(target, { recursive: true });
      return { ok: true, result: { worktree: { path: target } } };
    }
    if (args[1] === 'launch') return { ok: true, result: {} };
    throw new Error('unexpected command: ' + args.join(' '));
  };
  const projectStore = await createProjectStore({ directory, seedDefaults: false });
  await projectStore.upsert({ name: 'Loja Exemplo', category: 'active', repoPath: directory });

  const options = { demo: false, directory, run, discover, projectStore, plannerModel: '', geminiPlannerModel: '' };
  const board = await missionBoard(options);
  const id = randomUUID();
  const prompt = 'Refatorar o código da Loja Exemplo conforme mockup.';
  const pngBase64 = Buffer.from('fake-png-bytes').toString('base64');
  assert.equal((await board.submit({
    id,
    prompt,
    attachments: [{ name: 'mockup-home.png', type: 'image/png', dataBase64: pngBase64 }]
  })).id, id);

  await board.tick();
  const [mission] = board.list();
  assert.equal(mission.jobs[0].status, 'dispatched');
  const orderText = buildOrder(mission, mission.jobs[0]);
  assert.match(orderText, /Refatorar o código/);
  assert.match(orderText, /\[IMAGEM\] mockup-home\.png/);
  const stagedContent = await readFile(path.join(target, 'anexos', mission.attachments[0].safeName), 'utf8');
  assert.equal(stagedContent, 'fake-png-bytes');

  const resumed = await missionBoard(options);
  room.agents = [{ id: 'agent-1', provider: 'codex', state: 'working' }];
  await resumed.tick();
  assert.equal(resumed.list()[0].jobs[0].status, 'working');

  room.agents[0].state = 'done';
  await writeFile(path.join(target, 'preview-home.html'), '<h1>Prévia Loja</h1>', 'utf8');
  await writeFile(path.join(target, '.turno-zero-result.json'), JSON.stringify({ status: 'done', summary: 'Prévia e layout entregues.', evidence: ['Teste passou'] }));
  await resumed.tick();

  const completed = resumed.list()[0];
  assert.equal(activeMission(completed), false);
  assert.equal(completed.jobs[0].discarded, true);
  assert.ok(completed.jobs[0].docId);
  const savedDocs = projectStore.listDocs({ vault: 'design_marketing' });
  assert.equal(savedDocs.length, 1);
  assert.equal(savedDocs[0].hasHtmlPreview, true);
});

test('an unavailable Orca starts once and queued missions await the connection', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'valemind-wait-'));
  const calls = [];
  const board = await missionBoard({
    directory, demo: false, plannerModel: '', geminiPlannerModel: '',
    discover: async () => ({ online: false, error: 'runtime_unavailable', workspaces: [] }),
    run: async args => { calls.push(args); return { ok: false }; }
  });
  const mission = await board.submit({ id: randomUUID(), prompt: 'Revise o SEO da loja.' });
  await board.tick();
  await board.tick();
  assert.deepEqual(calls, [['open']]);
  assert.equal(mission.jobs[0].status, 'queued');
  assert.match(mission.connection, /Orca/);
  await board.withdraw(mission.id);
  assert.equal(activeMission(mission), false);
  assert.equal(mission.jobs[0].status, 'canceled');
});

test('the orchestrator chooses interns, repairs a failure and resumes after the user answers', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'valemind-planning-'));
  const calls = [];
  const workspaces = [];
  const options = {
    directory, demo: false, plannerProvider: 'codex', plannerModel: 'gpt-6.2-sol', plannerEffort: 'high',
    geminiPlannerModel: '',
    executionModels: { codex: 'gpt-6-luna', antigravity: 'gemini-3.8-flash-low' },
    discover: async () => ({ online: true, workspaces }),
    run: async args => {
      calls.push(args);
      if (args[0] === 'repo' && args[1] === 'list') return { ok: true, result: { repos: [] } };
      if (args[0] === 'repo' && args[1] === 'add') {
        workspaces.push({ key: workspaceKey(args[3]), agents: [] });
      }
      return { ok: true, result: {} };
    }
  };
  const board = await missionBoard(options);
  const mission = await board.submit({ id: randomUUID(), prompt: 'Envie prévias do site da loja para minha aprovação com 40 mil tokens.' });
  await board.tick();
  const [planner] = mission.jobs;
  const launches = () => calls.filter(args => args[0] === 'agent');
  assert.equal(launches().length, 1);
  assert.deepEqual(launches()[0].slice(6, 10), ['--model', 'gpt-6.2-sol', '--effort', 'high']);

  const report = (job, data) => writeFile(path.join(job.path, '.turno-zero-result.json'), JSON.stringify(data));
  await report(planner, {
    status: 'done',
    summary: 'Plano pronto.',
    nextQuestion: 'Você aprova as prévias?',
    tasks: {
      development: 'Validar o fluxo de cadastro.',
      marketing: 'Escrever três chamadas para a campanha.'
    }
  });
  const resumed = await missionBoard(options);
  await resumed.tick();
  await resumed.tick();
  assert.deepEqual(launches().slice(1).map(args => args[7]), ['gpt-6-luna', 'gemini-3.8-flash-low']);

  const [, development, marketing] = resumed.list()[0].jobs;
  await report(development, { status: 'blocked', summary: 'Validação visual indisponível.', attentionRequest: 'Posso validar pelo HTML?' });
  await report(marketing, { status: 'done', summary: 'Três chamadas prontas.' });
  await resumed.tick();
  const recovery = resumed.list()[0].jobs.at(-1);
  assert.equal(recovery.role, 'planning');
  await resumed.tick();
  await report(recovery, { status: 'done', summary: 'Alternativa encontrada.', tasks: { development: 'Valide o HTML local.' } });
  await resumed.tick();
  await resumed.tick();
  assert.equal(development.superseded, true);
  await report(resumed.list()[0].jobs.at(-1), { status: 'done', summary: 'Prévia validada.' });
  await resumed.tick();

  const paused = await missionBoard(options);
  const question = paused.list()[0].question;
  assert.equal(question.text, 'Você aprova as prévias?');
  await paused.answer(mission.id, { questionId: question.id, answer: 'Aprovo, prossiga.' });
  await paused.tick();
  const updated = paused.list()[0];
  await report(updated.jobs.at(-1), { status: 'done', summary: 'Tudo já foi entregue.', complete: true });
  await paused.tick();
  assert.equal(activeMission(updated), false);
});

test('Sol 6.2 and Carbon strictly enforce 5h and weekly remaining usage quotas', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'valemind-quotas-'));
  const quotas = parseQuotas({
    codex: {
      status: 'ok',
      session: { usedPercent: 100, windowMinutes: 300, resetDescription: '11:45' },
      weekly: { usedPercent: 52, windowMinutes: 10080 }
    },
    antigravity: {
      status: 'ok',
      buckets: [
        { group: 'Gemini Models', windowMinutes: 300, usedPercent: 7 },
        { group: 'Gemini Models', windowMinutes: 10080, usedPercent: 3 }
      ]
    }
  });
  assert.equal(quotas.codex.available, false);
  assert.equal(quotas.antigravity.available, true);
  assert.equal(quotas.antigravity.fiveHour.remaining, 93);
  assert.equal(quotas.antigravity.weekly.remaining, 97);

  const board = await missionBoard({
    directory,
    demo: false,
    useDefaultOrchestrators: true,
    plannerProvider: 'codex',
    plannerModel: 'gpt-6.2-sol',
    geminiPlannerModel: 'gemini-4-carbon-high',
    discover: async () => ({ online: true, workspaces: [], quotas })
  });

  const enriched = board.plannersForQuotas(quotas);
  assert.deepEqual(enriched.map(p => [p.label, p.available]), [
    ['Sol 6.2', false],
    ['Carbon', true]
  ]);

  // Explicit choice of exhausted Sol 6.2 must be rejected
  await assert.rejects(
    board.submit({ id: randomUUID(), prompt: 'Revisar contrato do cliente.', planner: 'codex' }),
    { status: 400 }
  );

  // Automatic choice picks Carbon because only Carbon has 5h + weekly remaining
  const autoMission = await board.submit({ id: randomUUID(), prompt: 'Revisar contrato do cliente.' });
  assert.equal(autoMission.jobs[0].provider, 'antigravity');
  assert.equal(autoMission.jobs[0].model, 'gemini-4-carbon-high');
});

test('demo automatically finishes without touching Orca or files', async () => {
  let time = 1000;
  const board = await missionBoard({
    demo: true, now: () => time,
    run: () => assert.fail('unexpected Orca call'), discover: () => assert.fail('unexpected Orca discovery')
  });
  const mission = await board.submit({ id: randomUUID(), prompt: 'Organize as entregas.' });
  time += 2000;
  await board.tick();
  assert.equal(mission.jobs[0].status, 'working');
  time += 4000;
  await board.tick();
  assert.equal(mission.jobs[0].status, 'done');
  assert.equal(mission.jobs[0].discarded, true);
});

test('attention notices show the actionable blocker and omit dependent jobs that never started', () => {
  const planning = { role: 'planning', name: 'Orquestrador · Plano', status: 'blocked', summary: 'Repositório ausente.' };
  const dependent = { role: 'development', name: 'Engenharia', status: 'blocked' };
  const oldNotice = attentionNotices({ jobs: [planning, dependent] });
  assert.equal(oldNotice.length, 1);
  assert.match(oldNotice[0].action, /peça apenas as prévias/);
  const request = 'Qual é o repositório do site?';
  const notice = attentionNotices({ jobs: [{ ...planning, attentionRequest: request }, dependent] })[0];
  assert.equal(notice.action, request);
  assert.equal(notice.reason, planning.summary);
  const waiting = attentionNotices({ jobs: [{ ...dependent, status: 'waiting', path: '/work/site', attentionContext: request }] })[0];
  assert.match(waiting.action, /Abra site no Orca/);
  assert.equal(waiting.context, request);
});

test('a running operation stores new context and closes its workspace when measured usage reaches budget', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'valemind-control-'));
  const calls = [];
  const board = await missionBoard({ directory, demo: false, measureSpend: async () => 25000,
    run: async args => { calls.push(args); return { ok: true, result: {} }; } });
  const mission = await board.submit({ id: randomUUID(), prompt: 'Revise o orçamento' });
  const job = mission.jobs[0];
  Object.assign(job, { status: 'working', path: directory, startedAt: Date.now() });
  await board.addContext(mission.id, 'Priorize o mês atual.');
  assert.match(await readFile(path.join(directory, 'VALEMIND-CONTEXTO-' + mission.id + '.md'), 'utf8'), /mês atual/);
  assert.match(buildOrder(mission, job), /Priorize/);
  await board.tick();
  assert.deepEqual(calls, [['terminal', 'close', '--worktree', 'path:' + directory, '--all']]);
  assert.equal(mission.canceled, true);
  assert.equal(activeMission(mission), false);
});
