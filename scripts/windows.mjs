import { getAsset } from 'node:sea';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { appAddress, loadConfiguration, startValeMind } from '../lib/server.mjs';

const args = process.argv.slice(2);
const demo = args.includes('--demo');
const autoOpen = !args.includes('--no-open');

function openBrowser(address) {
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
  const browser = spawn(executable, ['url.dll,FileProtocolHandler', address.href], {
    stdio: 'ignore', windowsHide: true, detached: true
  });
  browser.once('error', () => console.log('Abra ' + address.href + ' no navegador.'));
  browser.unref();
}

async function existingInstance(address) {
  try {
    const health = await fetch(new URL('/api/health', address), {
      redirect: 'error', signal: AbortSignal.timeout(1500)
    });
    if (!health.ok) return false;
    const data = await health.json();
    return (data.app === 'turno-zero' || data.brand === 'valemind') && data.demo === demo && data.protocol === 2;
  } catch {
    return false;
  }
}

async function main() {
  process.title = 'ValeMind';
  const execDir = path.dirname(process.execPath);
  loadConfiguration(path.join(execDir, 'Turno Zero.env'));
  loadConfiguration(path.join(execDir, 'ValeMind.env'));
  const port = Number(process.env.PORT ?? 4321);
  const address = appAddress(port);
  try {
    await startValeMind({ readAsset: file => Buffer.from(getAsset(file)), port, demo });
    console.log('ValeMind disponível em ' + address.origin + '. Feche esta janela para encerrar.');
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    if (!(await existingInstance(address))) {
      throw new Error('Porta ' + port + ' em uso. Feche a outra aplicação ou defina PORT no arquivo ValeMind.env.');
    }
    console.log('ValeMind já aberto em ' + address.origin + '.');
  }
  if (autoOpen) openBrowser(address);
}

main().catch(async error => {
  console.error(error.message);
  process.exitCode = 1;
  if (autoOpen && process.stdin.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try { await prompt.question('Pressione Enter para fechar.'); }
    finally { prompt.close(); }
  }
});
