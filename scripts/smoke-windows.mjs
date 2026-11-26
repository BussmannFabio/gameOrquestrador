import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const executable = process.argv[2]
  ? path.resolve(process.argv[2])
  : fileURLToPath(new URL('../dist/ValeMind.exe', import.meta.url));
const probe = createServer();
const port = await new Promise((resolve, reject) => {
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(error => error ? reject(error) : resolve(port));
  });
});
const options = {
  cwd: tmpdir(), windowsHide: true,
  env: { SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), TMP: tmpdir(), PORT: String(port) }
};
const args = ['--no-open', '--demo'];
const child = spawn(executable, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('O executável demorou para iniciar.')), 10_000);
    child.once('error', reject);
    child.once('exit', code => { clearTimeout(timeout); reject(new Error('O executável encerrou com código ' + code)); });
    child.stderr.once('data', buffer => { clearTimeout(timeout); reject(new Error(buffer.toString())); });
    child.stdout.once('data', () => { clearTimeout(timeout); resolve(); });
  });
  const address = 'http://127.0.0.1:' + port;
  const home = await fetch(address);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Base de operações/);
  assert.match(html, /Vale<span class="brand-mind">Mind<\/span>/);
  for (const route of ['/app.mjs', '/dispatch.mjs', '/activity.mjs', '/tasks.mjs', '/office.mjs', '/game.mjs', '/styles.css', '/logo.png', '/favicon.ico']) {
    assert.equal((await fetch(address + route)).status, 200);
  }
  const health = await (await fetch(address + '/api/health')).json();
  assert.equal(health.brand, 'valemind');
  assert.equal(health.demo, true);
  assert.equal(health.protocol, 3);
  assert.deepEqual(await (await fetch(address + '/api/valemind-os/session')).json(), { connected: false });
  assert.equal((await fetch(address + '/api/valemind-os/tasks')).status, 401);
  const state = await (await fetch(address + '/api/state')).json();
  assert.equal(state.demo, true);
  assert.equal(state.overview.totals.events, 0);
  const id = randomUUID();
  const endpoint = address + '/api/missions';
  const body = JSON.stringify({ id, prompt: 'Refatorar o código do projeto fictício.' });
  const requestOptions = { method: 'POST', body, headers: { 'Content-Type': 'application/json' } };
  assert.equal((await fetch(endpoint, requestOptions)).status, 403);
  assert.equal((await fetch(endpoint, { ...requestOptions, headers: { ...requestOptions.headers, Origin: address } })).status, 202);
  let mission;
  for (let attempt = 0; attempt < 20; attempt++) {
    [mission] = await (await fetch(endpoint)).json();
    if (mission && !mission.active) break;
    await wait(350);
  }
  assert.equal(mission?.id, id);
  assert.equal(mission?.completed, 1);
  assert.equal(mission?.jobs[0].status, 'done');
  assert.equal(mission?.jobs[0].discarded, true);
  const duplicate = await promisify(execFile)(executable, args, { ...options, timeout: 8000 });
  assert.match(duplicate.stdout, /já aberto/);
  console.log('ValeMind.exe validado com sucesso (ícone, ativos, missão simulada e reabertura).');
} finally {
  child.kill();
}
