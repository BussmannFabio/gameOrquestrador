import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBrief, finishMission, trainingResult } from '../lib/game.mjs';

const mission = {
  title: 'Ajustar layout', acceptance: 'Logo cabe na prévia em 360 px',
  budget: 60, baseline: 55, revision: 'abc', validatedRevision: 'abc',
  evidence: ['Reproduzido em 360 px', 'Ajuste em CSS', 'Check aprovado']
};
const usage = { input: 30, cache: 99, output: 20, events: 3 };

test('mission awards efficiency when a verified delivery uses less than the reference', () => {
  assert.deepEqual(finishMission(mission, usage, true), { medal: 'Eficiência', spent: 50, delta: 5 });
  assert.equal(finishMission({ ...mission, baseline: 40 }, usage, true).medal, 'No orçamento');
  assert.equal(finishMission({ ...mission, budget: 40 }, usage, true).medal, 'Acima do orçamento');
});

test('mission rejects missing evidence, stale revision and missing telemetry', () => {
  assert.match(finishMission({ ...mission, evidence: ['', 'Ajuste', 'Check'] }, usage, true).error, /evidência/);
  assert.match(finishMission({ ...mission, revision: 'novo' }, usage, true).error, /revisão/);
  assert.match(finishMission(mission, null, true).error, /atribuída/);
  assert.match(finishMission(mission, usage, false).error, /atribuída/);
});

test('targeted orders include earlier findings and the limit', () => {
  const brief = buildBrief(mission, 1, 'compact');
  assert.match(brief, /Ajustar layout/);
  assert.match(brief, /Reproduzido em 360 px/);
  assert.match(brief, /60 tokens/);
  assert.doesNotMatch(brief, /Check aprovado/);
});

test('the training can be won or lost by the strategy chosen', () => {
  assert.equal(trainingResult([0, 0]).done, false);
  const lean = trainingResult([0, 0, 0]);
  const broad = trainingResult([1, 1, 1]);
  assert.equal(lean.spent, 23400);
  assert.equal(lean.usage.cache, 18000);
  assert.equal(lean.done, true);
  assert.equal(lean.withinBudget, true);
  assert.equal(broad.withinBudget, false);
});
