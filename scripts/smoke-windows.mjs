import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const executable = process.argv[2]
  ? path.resolve(process.argv[2])
  : fileURLToPath(new URL('../dist/Turno%20Zero.exe', import.meta.url));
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
  assert.match(await home.text(), /Base de operações/);
  for (const route of ['/app.mjs', '/office.mjs', '/game.mjs', '/styles.css']) {
    assert.equal((await fetch(address + route)).status, 200);
  }
  const health = await (await fetch(address + '/api/health')).json();
  assert.deepEqual(health, { app: 'turno-zero', demo: true });
  const state = await (await fetch(address + '/api/state')).json();
  assert.equal(state.demo, true);
  assert.equal(state.overview.totals.events, 0);
  const duplicate = await promisify(execFile)(executable, args, { ...options, timeout: 8000 });
  assert.match(duplicate.stdout, /já aberto/);
  console.log('Executável validado fora do repositório, sem Node no PATH, com treino e reabertura.');
} finally {
  child.kill();
}
