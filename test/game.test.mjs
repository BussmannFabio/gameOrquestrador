import test from 'node:test';
import assert from 'node:assert/strict';
import { trainingResult } from '../lib/game.mjs';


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
