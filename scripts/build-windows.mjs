import { build } from 'esbuild';
import { inject } from 'postject';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { assetFiles } from '../lib/server.mjs';

if (process.platform !== 'win32' || Number(process.versions.node.split('.')[0]) !== 24) {
  throw new Error('Gere Turno Zero.exe no Windows com Node.js 24.');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const scratch = path.join(dist, '.sea');
const main = path.join(scratch, 'windows.cjs');
const blob = path.join(scratch, 'turno-zero.blob');
const config = path.join(scratch, 'sea.json');
const temporary = path.join(scratch, 'Turno Zero.exe');
const target = path.join(dist, 'Turno Zero.exe');
const node = promisify(execFile);

await mkdir(scratch, { recursive: true });
await build({
  entryPoints: [path.join(root, 'scripts', 'windows.mjs')],
  outfile: main, bundle: true, platform: 'node', format: 'cjs', target: 'node24'
});
await writeFile(config, JSON.stringify({
  main, output: blob, disableExperimentalSEAWarning: true, execArgvExtension: 'none',
  assets: Object.fromEntries(assetFiles.map(file => [file, path.join(root, file)]))
}, null, 2));
await node(process.execPath, ['--experimental-sea-config', config]);
await copyFile(process.execPath, temporary);
await inject(temporary, 'NODE_SEA_BLOB', await readFile(blob), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'
});
await rename(temporary, target);
console.log(target);
