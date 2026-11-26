import test from 'node:test';
import assert from 'node:assert/strict';
import { createValeMindOs, osOrigin, sessionCookie, sessionId } from '../lib/valemind-os.mjs';
import { missionActivity } from '../public/activity.mjs';

test('the ValeMind OS connector isolates cookies and exposes only task fields', async () => {
  let clock = 1000;
  const requests = [];
  const integration = createValeMindOs({
    now: () => clock,
    request: async (url, options) => {
      requests.push([url, options]);
      if (url.endsWith('/login')) return new Response('{}', { headers: { 'Set-Cookie': 'session=fixture; HttpOnly; Secure' } });
      return Response.json({ tasks: [
        { id: 'task-1', title: 'Revisar próximo ciclo', description: 'Conferir pendências', status: 'TODO',
          priority: 'HIGH', project: { name: 'Loja' }, unrelated: 'omit' }
      ] });
    }
  });
  const connected = await integration.connect({ email: 'fake@example.test', password: 'fixture-only' });
  assert.equal(requests[0][0], osOrigin + '/api/auth/login');
  assert.equal(requests[1][0], osOrigin + '/api/tasks');
  assert.equal(requests[1][1].headers.Cookie, 'session=fixture');
  assert.equal(requests[1][1].redirect, 'manual');
  assert.equal(connected.tasks[0].projectName, 'Loja');
  assert.equal(connected.tasks[0].unrelated, undefined);
  assert.equal(new URL(connected.tasks[0].url).searchParams.get('q'), 'Revisar próximo ciclo');
  assert.match(sessionCookie(connected.id), /HttpOnly; SameSite=Strict/);
  assert.equal(sessionId(sessionCookie(connected.id)), connected.id);
  assert.equal(integration.connected(connected.id), true);
  assert.equal(integration.connected('other-session'), false);
  clock += 9 * 60 * 60 * 1000;
  await assert.rejects(() => integration.tasks(connected.id), { status: 401 });
  assert.equal(requests.length, 2);
});

test('a failed upstream login or expired session is not exposed as connected', async () => {
  const integration = createValeMindOs({ request: async () => new Response(null, { status: 401 }) });
  await assert.rejects(() => integration.connect({ email: 'fake@example.test', password: 'fixture-only' }), { status: 401 });
});

test('the activity channel identifies actionable questions and preserves deliverable references', () => {
  const mission = {
    id: 'mission-1', title: 'Preparar projeto', active: true, completed: 1,
    question: { id: 'question-1', text: 'Qual é o prazo?', reason: 'Definir escopo.' },
    jobs: [
      { id: 'job-2', name: 'Design', status: 'done', summary: 'Protótipo disponível.', docId: 'design-1' },
      { id: 'old-job', name: 'Antigo', superseded: true, status: 'done', summary: 'Obsoleto.' }
    ]
  };
  const entries = missionActivity([mission]);
  assert.deepEqual(entries[0].reply, { missionId: 'mission-1', questionId: 'question-1' });
  assert.equal(entries[0].body, 'Qual é o prazo?');
  assert.equal(entries[1].kind, 'answer');
  assert.equal(entries[1].docId, 'design-1');
  assert.equal(entries.length, 3);
  assert.deepEqual(missionActivity([mission]), entries);
});
