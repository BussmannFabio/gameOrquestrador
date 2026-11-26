import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { activeMission, buildOrder, chooseRepo, missionBoard, planMission } from '../lib/missions.mjs';
import { workspaceKey } from '../lib/usage.mjs';
import { attentionNotices } from '../public/dispatch.mjs';

test('a single prompt plans a multidisciplinary team and infers a budget', () => {
  const plan = planMission('Monte uma equipe de desenvolvimento, jurídico, marketing e contabilidade com 120 mil tokens.');
  assert.deepEqual(plan.jobs.map(job => job.role), ['development', 'marketing', 'legal', 'accounting']);
  assert.equal(plan.budget, 120_000);
  assert.equal(planMission('Revise os testes em até 50.000 tokens.').budget, 50_000);
  assert.deepEqual(planMission('Refatorar o código que exibe os resultados de marketing.').jobs.map(job => job.role), ['development']);
  assert.equal(planMission('Organize a documentação do projeto.').jobs.length, 1);
});

test('projects are inferred from explicit names and never chosen by list order', () => {
  const repos = [
    { id: 'first', path: '/games/realmercado', displayName: 'RealMercado', kind: 'git' },
    { id: 'second', path: '/games/turno-zero', displayName: 'Turno Zero', kind: 'git' }
  ];
  assert.equal(chooseRepo('Corrija a prévia do Real Mercado', repos)?.id, 'first');
  assert.equal(chooseRepo('Organize a equipe', repos), null);
  assert.equal(chooseRepo('Continue o ajuste', repos, '/games/turno-zero')?.id, 'second');
});

test('starts once, automatically gathers the report, and preserves results over restart', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'turno-zero-missions-'));
  const target = path.join(directory, 'worktree');
  const repo = { id: 'repo', path: directory, displayName: 'Loja Exemplo', kind: 'git' };
  const room = { name: 'workspace', key: workspaceKey(target), agents: [] };
  const calls = [];
  const discover = async () => ({ online: true, workspaces: [room] });
  const run = async (args) => {
    calls.push(args);
    if (args.join(' ') === 'repo list') return { ok: true, result: { repos: [repo] } };
    if (args[1] === 'create') {
      await mkdir(target);
      return { ok: true, result: { worktree: { path: target } } };
    }
    if (args[1] === 'launch') return { ok: true, result: {} };
    throw new Error('unexpected command: ' + args.join(' '));
  };
  const options = { demo: false, directory, run, discover };
  const board = await missionBoard(options);
  const id = randomUUID();
  const prompt = 'Refatorar o código da Loja Exemplo.';
  assert.equal((await board.submit({ id, prompt })).id, id);
  assert.equal((await board.submit({ id, prompt })).id, id);
  await assert.rejects(board.submit({ id: randomUUID(), prompt }), { status: 409 });
  await board.tick();
  const [mission] = board.list();
  assert.equal(mission.jobs[0].status, 'dispatched');
  assert.equal(calls.filter(as => as[1] === 'launch').length, 1);
  assert.match(buildOrder(mission, mission.jobs[0]), /Refatorar o código/);

  const resumed = await missionBoard(options);
  room.agents = [{ id: 'agent-1', provider: 'codex', state: 'working' }];
  await resumed.tick();
  assert.equal(resumed.list()[0].jobs[0].status, 'working');
  room.agents[0].state = 'needs-you';
  room.agents[0].reply = 'Qual versão devo usar?';
  await resumed.tick();
  assert.equal(resumed.list()[0].jobs[0].status, 'waiting');
  assert.equal(resumed.list()[0].jobs[0].attentionContext, 'Qual versão devo usar?');
  room.agents[0].state = 'working';
  await resumed.tick();
  assert.equal(resumed.list()[0].jobs[0].attentionContext, undefined);
  room.agents[0].state = 'done';
  await writeFile(path.join(target, '.turno-zero-result.json'), JSON.stringify({ status: 'done', summary: 'Layout entregue.', evidence: ['Teste passou'] }));
  await resumed.tick();
  const completed = resumed.list()[0];
  assert.equal(activeMission(completed), false);
  assert.equal(completed.jobs[0].session, 'agent-1');
  assert.deepEqual(completed.jobs[0].result, { status: 'done', summary: 'Layout entregue.', evidence: ['Teste passou'] });
  assert.equal(calls.filter(as => as[1] === 'launch').length, 1);
});

test('an unavailable Orca starts once and queued missions await the connection', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'turno-zero-wait-'));
  const calls = [];
  const board = await missionBoard({
    directory, demo: false,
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

test('the manager chooses executors, repairs a failure and resumes after the user answers', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'turno-zero-planning-'));
  const calls = [];
  const workspaces = [];
  const options = {
    directory, demo: false, plannerModel: 'strong-codex', plannerEffort: 'high',
    executionModels: { codex: 'small-codex', antigravity: 'fast-gemini' },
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
  assert.deepEqual(launches()[0].slice(6, 10), ['--model', 'strong-codex', '--effort', 'high']);
  assert.match(launches()[0].at(-1), /planejamento: 6000 tokens/);
  assert.equal(mission.jobs.length, 1);

  const report = (job, data) => writeFile(path.join(job.path, '.turno-zero-result.json'), JSON.stringify(data));
  await report(planner, { status: 'done', summary: 'Plano inválido.', tasks: { invalid: 'Validar fluxo.' } });
  await board.tick();
  assert.equal(launches().length, 1);
  assert.equal(planner.status, 'dispatched');

  await report(planner, { status: 'done', summary: 'Plano pronto.', nextQuestion: 'Você aprova as prévias?', tasks: {
    development: 'Validar o fluxo de cadastro.', marketing: 'Escrever três chamadas para a campanha.'
  } });
  const resumed = await missionBoard(options);
  await resumed.tick();
  assert.equal(resumed.list()[0].jobs[0].status, 'done');
  assert.equal(resumed.list()[0].question, undefined);
  await resumed.tick();
  assert.deepEqual(launches().slice(1).map(args => args[7]), ['small-codex', 'fast-gemini']);
  assert.match(launches()[1].at(-1), /Validar o fluxo de cadastro/);
  assert.match(launches()[1].at(-1), /17000 tokens/);
  assert.match(launches()[2].at(-1), /Escrever três chamadas/);
  await resumed.tick();
  assert.equal(launches().length, 3);
  const [, development, marketing] = resumed.list()[0].jobs;
  await report(development, { status: 'blocked', summary: 'Validação visual indisponível.', attentionRequest: 'Posso validar pelo HTML?' });
  await report(marketing, { status: 'done', summary: 'Três chamadas prontas.' });
  await resumed.tick();
  assert.equal(resumed.list()[0].question, undefined);
  const recovery = resumed.list()[0].jobs.at(-1);
  assert.equal(recovery.role, 'planning');
  await resumed.tick();
  assert.match(launches().at(-1).at(-1), /Posso validar pelo HTML\?/);
  await report(recovery, { status: 'done', summary: 'Alternativa encontrada.', tasks: { development: 'Valide o HTML local.' } });
  await resumed.tick();
  await resumed.tick();
  assert.equal(development.superseded, true);
  assert.equal(launches().filter(args => args[3] === 'antigravity').length, 1);
  await report(resumed.list()[0].jobs.at(-1), { status: 'done', summary: 'Prévia validada.' });
  await resumed.tick();
  const paused = await missionBoard(options);
  const question = paused.list()[0].question;
  assert.equal(question.text, 'Você aprova as prévias?');
  assert.equal(activeMission(paused.list()[0]), true);
  await assert.rejects(paused.answer(mission.id, { questionId: 'wrong', answer: 'Sim' }), { status: 409 });
  await paused.answer(mission.id, { questionId: question.id, answer: 'Aprovo, prossiga.' });
  const updated = paused.list()[0];
  assert.equal(updated.id, mission.id);
  assert.equal(updated.question, undefined);
  await paused.answer(mission.id, { questionId: question.id, answer: 'Aprovo, prossiga.' });
  assert.equal(updated.answers.length, 1);
  await paused.tick();
  assert.match(launches().at(-1).at(-1), /Aprovo, prossiga\./);
  await report(updated.jobs.at(-1), { status: 'done', summary: 'Prévia aprovada.', tasks: { development: 'Implemente a prévia aprovada.' },
    continueAfter: 'Consolide as entregas aprovadas.' });
  await paused.tick();
  await paused.tick();
  await report(updated.jobs.at(-1), { status: 'done', summary: 'Prévia implementada.' });
  await paused.tick();
  await paused.tick();
  assert.match(launches().at(-1).at(-1), /Consolide as entregas aprovadas\./);
  await report(updated.jobs.at(-1), { status: 'done', summary: 'Tudo já foi entregue.', complete: true });
  await paused.tick();
  assert.equal(activeMission(updated), false);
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
});

test('a mission can choose Gemini planning without changing the default or the execution model', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'turno-zero-gemini-planning-'));
  const board = await missionBoard({
    directory, demo: false, plannerProvider: 'codex', plannerModel: 'strong-codex', plannerEffort: 'high',
    geminiPlannerModel: 'strong-gemini', executionModels: { antigravity: 'fast-gemini' }
  });
  assert.deepEqual(board.planners.map(({ provider, model }) => [provider, model]), [
    ['codex', 'strong-codex'], ['antigravity', 'strong-gemini']
  ]);
  const prompt = 'Revise a campanha de marketing.';
  await assert.rejects(board.submit({ id: randomUUID(), prompt, planner: 'unknown' }), { status: 400 });
  const selected = await board.submit({ id: randomUUID(), prompt, planner: 'antigravity' });
  assert.deepEqual(selected.jobs.map(({ role, model }) => [role, model]), [
    ['planning', 'strong-gemini']
  ]);
  await board.withdraw(selected.id);
  const defaultMission = await board.submit({ id: randomUUID(), prompt });
  assert.equal(defaultMission.jobs[0].provider, 'codex');
});

test('attention notices show the actionable blocker and omit dependent jobs that never started', () => {
  const planning = { role: 'planning', name: 'Planejamento', status: 'blocked', summary: 'Repositório ausente.' };
  const dependent = { role: 'development', name: 'Desenvolvimento', status: 'blocked' };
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
