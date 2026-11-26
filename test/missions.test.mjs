import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { activeMission, buildOrder, chooseRepo, missionBoard, planMission } from '../lib/missions.mjs';
import { workspaceKey } from '../lib/usage.mjs';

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
