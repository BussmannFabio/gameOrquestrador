import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export type OrcaResult = { ok: boolean; data?: unknown; error?: { message?: string } };

export async function orca(args: string[]): Promise<OrcaResult> {
  const command = process.env.ORCA_BIN || process.env.ORCA_CLI_COMMAND ||
    (process.platform === 'linux' ? 'orca-ide' : 'orca');
  const options = { timeout: 45000, maxBuffer: 2 * 1024 * 1024, windowsHide: true };
  let stdout: string;
  try {
    ({ stdout } = await exec(command, [...args, '--environment', 'local', '--json'], options));
  } catch (error) {
    const output = (error as { stdout?: string }).stdout;
    if (!output) throw new Error('O Orca não respondeu. Confira se ele está aberto e disponível no PATH.');
    stdout = output;
  }
  const output = JSON.parse(stdout.replace(/^\uFEFF/, '')) as OrcaResult & { result?: unknown };
  return { ...output, data: output.data ?? output.result };
}
