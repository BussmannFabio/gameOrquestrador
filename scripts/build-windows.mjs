import { build } from 'esbuild';
import { inject } from 'postject';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { assetFiles } from '../lib/server.mjs';

const major = Number(process.versions.node.split('.')[0]);
if (process.platform !== 'win32' || major < 22) {
  throw new Error('Gere ValeMind.exe no Windows com Node.js 22 ou superior.');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const scratch = path.join(dist, '.sea');
const main = path.join(scratch, 'windows.cjs');
const blob = path.join(scratch, 'valemind.blob');
const config = path.join(scratch, 'sea.json');
const temporary = path.join(scratch, 'ValeMind.exe');
const target = path.join(dist, 'ValeMind.exe');
const iconFile = path.join(root, 'scripts', 'valemind.ico');
const exec = promisify(execFile);

async function applyExeIcon(exePath, icoPath) {
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;

public static class IconInjector {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern IntPtr BeginUpdateResource(string pFileName, bool bDeleteExistingResources);

  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool UpdateResource(IntPtr hUpdate, IntPtr lpType, IntPtr lpName, ushort wLanguage, byte[] lpData, uint cbData);

  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool EndUpdateResource(IntPtr hUpdate, bool fDiscard);

  public static void Inject(string exePath, string icoPath) {
    byte[] ico = File.ReadAllBytes(icoPath);
    int count = BitConverter.ToUInt16(ico, 4);
    IntPtr hUpdate = BeginUpdateResource(exePath, false);
    if (hUpdate == IntPtr.Zero) throw new Exception("BeginUpdateResource failed");

    using (MemoryStream grp = new MemoryStream())
    using (BinaryWriter bw = new BinaryWriter(grp)) {
      bw.Write((ushort)0);
      bw.Write((ushort)1);
      bw.Write((ushort)count);
      for (int i = 0; i < count; i++) {
        int entryOffset = 6 + i * 16;
        uint size = BitConverter.ToUInt32(ico, entryOffset + 8);
        uint dataOffset = BitConverter.ToUInt32(ico, entryOffset + 12);
        byte[] img = new byte[size];
        Buffer.BlockCopy(ico, (int)dataOffset, img, 0, (int)size);
        ushort iconId = (ushort)(i + 1);
        UpdateResource(hUpdate, (IntPtr)3, (IntPtr)iconId, 1033, img, size);
        UpdateResource(hUpdate, (IntPtr)3, (IntPtr)iconId, 0, img, size);

        bw.Write(ico, entryOffset, 12);
        bw.Write(iconId);
      }
      byte[] grpBytes = grp.ToArray();
      // Node.exe main icon group is typically ID 1 ("1" / MAKEINTRESOURCE(1))
      UpdateResource(hUpdate, (IntPtr)14, (IntPtr)1, 1033, grpBytes, (uint)grpBytes.Length);
      UpdateResource(hUpdate, (IntPtr)14, (IntPtr)1, 0, grpBytes, (uint)grpBytes.Length);
    }
    if (!EndUpdateResource(hUpdate, false)) throw new Exception("EndUpdateResource failed");
  }
}
"@
[IconInjector]::Inject(${JSON.stringify(exePath)}, ${JSON.stringify(icoPath)})
`;
  const psFile = path.join(scratch, 'inject-icon.ps1');
  await writeFile(psFile, psScript, 'utf8');
  await exec('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile], { windowsHide: true });
}

await mkdir(scratch, { recursive: true });
await build({
  entryPoints: [path.join(root, 'scripts', 'windows.mjs')],
  outfile: main,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node' + major
});
await writeFile(config, JSON.stringify({
  main,
  output: blob,
  disableExperimentalSEAWarning: true,
  execArgvExtension: 'none',
  assets: Object.fromEntries(assetFiles.map(file => [file, path.join(root, file)]))
}, null, 2));
await exec(process.execPath, ['--experimental-sea-config', config]);
await copyFile(process.execPath, temporary);
await applyExeIcon(temporary, iconFile);
await inject(temporary, 'NODE_SEA_BLOB', await readFile(blob), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'
});
await rename(temporary, target);
console.log(target);
