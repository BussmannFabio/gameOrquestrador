import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCodex, parseAntigravity, summarize, workspaceKey } from '../lib/usage.mjs';

const at = '2026-11-25T12:00:00.000Z';
const start = Date.parse(at);
const total = (input, cache, output, reasoning = 0) => ({
  input_tokens: input, cached_input_tokens: cache, output_tokens: output,
  reasoning_output_tokens: reasoning, total_tokens: input + output
});
const codex = (seconds, tally, last) => ({
  type: 'event_msg', timestamp: new Date(start + seconds * 1000).toISOString(),
  payload: { type: 'token_count', info: { total_token_usage: tally, last_token_usage: last, last_usage_includes_reasoning: true } }
});

test('Codex subtracts successive cumulative counts and ignores a duplicate', async () => {
  const log = await parseCodex([
    { type: 'session_meta', payload: { id: 'example', cwd: '/game' } },
    codex(0, total(100, 50, 20, 8), total(100, 50, 20, 8)),
    codex(1, total(100, 50, 20, 8)),
    codex(2, total(260, 160, 50, 26), total(160, 110, 30, 18)),
    codex(3, total(45, 0, 7, 4), total(45, 0, 7, 4))
  ]);
  assert.equal(log.id, 'example');
  assert.deepEqual(log.events.map(({ input, cache, output }) => [input, cache, output]), [
    [50, 50, 20], [50, 110, 30], [45, 0, 7]
  ]);
});

test('Codex fork counts the first recorded incremental usage', async () => {
  const log = await parseCodex([
    { type: 'session_meta', payload: { id: 'child', parent_thread_id: 'parent' } },
    codex(0, total(1000, 500, 150), total(40, 20, 16)),
    codex(1, total(1020, 510, 160), total(20, 10, 10))
  ]);
  assert.equal(log.parent, 'parent');
  assert.deepEqual(log.events.map(({ input, cache, output }) => [input, cache, output]), [[20, 20, 16], [10, 10, 10]]);
});

test('Antigravity counts uncached input as recorded and deduplicates steps', async () => {
  const first = { type: 'PLANNER_RESPONSE', step_index: 1, created_at: at, input_tokens: 10, cache_read_tokens: 90, output_tokens: 6 };
  const events = await parseAntigravity([first, first, { ...first, type: 'SYSTEM_MESSAGE', step_index: 2 }]);
  assert.deepEqual(events, [{ at: start, input: 10, cache: 90, output: 6, events: 1 }]);
});

test('mission time and sessions scopes include selected descendants exactly once', () => {
  const path = workspaceKey('C:\\Dev\\Loja\\');
  assert.equal(path, workspaceKey('c:/dev/loja'));
  const event = (offset) => ({ at: start + offset, input: 10, cache: 20, output: 4, events: 1 });
  const sessions = [
    { id: 'a', workspace: path, provider: 'codex', events: [event(-1), event(3)] },
    { id: 'b', workspace: '', provider: 'antigravity', events: [event(4), event(1000)] },
    { id: 'c', workspace: '', parent: 'b', provider: 'antigravity', events: [event(5)] },
    { id: 'd', workspace: '/other', provider: 'codex', events: [event(6)] }
  ];
  const result = summarize(sessions, start, start + 10, { workspace: path, sessions: ['a', 'b'] });
  assert.deepEqual(result.totals, { input: 30, cache: 60, output: 12, events: 3 });
  assert.equal(result.byProvider.antigravity.events, 2);
});
