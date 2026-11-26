import { readFile } from 'node:fs/promises';
import { loadConfiguration, startTurnoZero } from './lib/server.mjs';

try {
  loadConfiguration('.env.local');
  const demo = process.argv.includes('--demo');
  const { address } = await startTurnoZero({
    demo,
    port: Number(process.env.PORT ?? 4321),
    readAsset: file => readFile(new URL('./' + file, import.meta.url))
  });
  console.log('Turno Zero disponível em ' + address.origin + (demo ? ' (treino)' : ''));
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? 'Porta em uso. Defina outra PORT em .env.local.' : error.message);
  process.exitCode = 1;
}
