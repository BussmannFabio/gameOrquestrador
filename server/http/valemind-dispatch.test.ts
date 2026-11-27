import http from 'node:http';
import { mkdir, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { tempDir } from '../test/fixtures';
import { dispatchValeMind, getValeMindQuotas } from './valemind-dispatch';
import { handleValeMindProjects, setWorkspaceFileForTest } from './valemind-projects';

it('envia Low, Mid, High e XHigh ao Orca e valida variantes do Antigravity (Gemini 4, Claude 5.5, Orchestrator, GPT-OSS)', async () => {
  const tmp = tempDir();
  const folder = join(tmp.dir, 'valemind');
  await mkdir(folder);
  const calls: string[][] = [];
  const server = http.createServer((req, res) => void dispatchValeMind(req, res, async (args) => {
    calls.push(args);
    return { ok: true };
  }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const post = (provider: string, model: string, effort?: string) => fetch('http://' + '127.0.0.1:' + port + '/api/valemind/dispatch/effort', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: 'vale-mind', provider, model, effort, folder, prompt: '[VM:vale-mind:Desenvolvimento] Teste' }),
    });
    for (const effort of ['low', 'medium', 'high']) {
      expect((await post('codex', 'gpt-6.2-sol', effort)).status).toBe(202);
      expect(calls.at(-1)?.slice(-4)).toEqual(['--model', 'gpt-6.2-sol', '--effort', effort]);
    }
    expect((await post('antigravity', 'gemini-4-carbon-high', 'medium')).status).toBe(202);
    expect(calls.at(-1)?.slice(-4)).toEqual(['--model', 'gemini-4-carbon-medium', '--effort', 'medium']);
    expect((await post('antigravity', 'gemini-3.8-flash-low', 'high')).status).toBe(202);
    expect(calls.at(-1)?.slice(-4)).toEqual(['--model', 'gemini-3.8-flash-high', '--effort', 'high']);
    expect((await post('antigravity', 'gemini-4-neon-medium', 'xhigh')).status).toBe(202);
    expect(calls.at(-1)?.slice(-4)).toEqual(['--model', 'gemini-4-neon-xhigh', '--effort', 'xhigh']);
    expect((await post('antigravity', 'gemini-4-hydrogen-medium', 'xhigh')).status).toBe(202);
    expect(calls.at(-1)?.slice(-4)).toEqual(['--model', 'gemini-4-hydrogen-xhigh', '--effort', 'xhigh']);
    expect((await post('antigravity', 'claude-opus-5-5-medium', 'high')).status).toBe(202);
    expect(calls.at(-1)?.slice(-4)).toEqual(['--model', 'claude-opus-5-5-high', '--effort', 'high']);
    expect((await post('antigravity', 'claude-sonnet-5-5-medium', 'low')).status).toBe(202);
    expect(calls.at(-1)?.slice(-4)).toEqual(['--model', 'claude-sonnet-5-5-low', '--effort', 'low']);
    expect((await post('antigravity', 'gemini-pro-orchestrator-neon')).status).toBe(202);
    expect(calls.at(-1)?.slice(-2)).toEqual(['--model', 'gemini-pro-orchestrator-neon']);
    expect((await post('antigravity', 'gpt-oss-120b-medium')).status).toBe(202);
    expect(calls.at(-1)?.slice(-2)).toEqual(['--model', 'gpt-oss-120b-medium']);
    expect((await post('codex', 'gpt-6.2-sol')).status).toBe(202);
    expect(calls.at(-1)?.slice(-2)).toEqual(['--model', 'gpt-6.2-sol']);

    const before = calls.length;
    expect((await post('gemini', 'gemini-3-pro-preview', 'high')).status).toBe(400);
    expect((await post('antigravity', 'gemini-pro-orchestrator', 'high')).status).toBe(400);
    expect((await post('antigravity', 'gemini-4-carbon-high', 'xhigh')).status).toBe(400);
    expect((await post('codex', '', 'low')).status).toBe(400);
    expect((await post('codex', 'gpt-6.2-sol', 'unsupported')).status).toBe(400);
    expect(calls).toHaveLength(before);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tmp.cleanup();
  }
});

it('salva anexos de imagem/documento e injeta os caminhos no prompt enviado ao Orca', async () => {
  const tmp = tempDir();
  const folder = join(tmp.dir, 'valemind');
  await mkdir(folder);
  let capturedPrompt = '';
  const server = http.createServer((req, res) => void dispatchValeMind(req, res, async (args) => {
    const idx = args.indexOf('--prompt');
    if (idx >= 0) capturedPrompt = args[idx + 1] ?? '';
    return { ok: true };
  }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  let savedDirToClean: string | undefined;
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch('http://' + '127.0.0.1:' + port + '/api/valemind/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: 'vale-mind',
        provider: 'antigravity',
        model: 'gemini-4-neon-medium',
        folder,
        prompt: '[VM:vale-mind:Jurídico] Revise este contrato.',
        attachments: [
          {
            name: '../contrato teste.pdf',
            type: 'application/pdf',
            dataBase64: Buffer.from('%PDF-1.4 demo').toString('base64'),
          },
          {
            name: 'print.png',
            type: 'image/png',
            dataBase64: Buffer.from('PNGDATA').toString('base64'),
          },
        ],
      }),
    });
    expect(res.status).toBe(202);
    const body = await res.json() as { accepted: boolean; attachments: number };
    expect(body).toEqual({ accepted: true, via: 'orca', attachments: 2 });
    expect(capturedPrompt).toContain('[MÍDIAS E DOCUMENTOS ANEXADOS]');
    expect(capturedPrompt).toContain('[PDF] contrato_teste.pdf');
    expect(capturedPrompt).toContain('[IMAGEM] print.png');

    const match = capturedPrompt.match(/\[PDF\] contrato_teste\.pdf \([^)]+\): (.+)/);
    expect(match?.[1]).toBeTruthy();
    const savedPath = match![1].trim();
    savedDirToClean = dirname(savedPath);
    expect(await readFile(savedPath, 'utf8')).toBe('%PDF-1.4 demo');
  } finally {
    if (savedDirToClean) await rm(savedDirToClean, { recursive: true, force: true });
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tmp.cleanup();
  }
});

it('consulta cotas do Orca com fallback seguro quando offline', async () => {
  const server = http.createServer((req, res) => void getValeMindQuotas(req, res, async () => ({
    ok: true,
    data: [
      { provider: 'codex', email: 'dev@valemind.io', quota: { remaining5h: 0, remainingWeekly: 12 } },
      { provider: 'antigravity', email: 'fabio12513@gmail.com', quota: { remaining5h: 100, remainingWeekly: 98 } },
    ],
  })));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch('http://' + '127.0.0.1:' + port + '/api/valemind/quotas');
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; providers: Record<string, { exhausted: boolean; remaining5h?: number }> };
    expect(body.ok).toBe(true);
    expect(body.providers.codex.exhausted).toBe(true);
    expect(body.providers.antigravity.exhausted).toBe(false);
    expect(body.providers.antigravity.remaining5h).toBe(100);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('salva projeto customizado com agentes e contratos em JSON versionável e libera no dispatch', async () => {
  const tmp = tempDir();
  const wsFile = join(tmp.dir, 'valemind-workspace.json');
  const customFolder = join(tmp.dir, 'meu-novo-app');
  await mkdir(customFolder);
  setWorkspaceFileForTest(wsFile);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/valemind/projects')) {
      void handleValeMindProjects(req, res, url);
      return;
    }
    void dispatchValeMind(req, res, async () => ({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const createRes = await fetch(`http://127.0.0.1:${port}/api/valemind/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Meu Novo App',
        category: 'active',
        folder: customFolder,
        doc: { label: 'Contrato V1', path: 'docs/contrato.md' },
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json() as { project: { id: string; agents: unknown[]; docs: unknown[] } };
    expect(created.project.id).toBe('meu-novo-app');
    expect(created.project.docs).toHaveLength(1);
    expect(created.project.agents.length).toBeGreaterThanOrEqual(3);

    const dispatchRes = await fetch(`http://127.0.0.1:${port}/api/valemind/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: 'meu-novo-app',
        provider: 'antigravity',
        model: 'gemini-3.8-flash-low',
        effort: 'low',
        prompt: '[VM:meu-novo-app:Executor econômico (Alto volume)] Varredura inicial',
      }),
    });
    expect(dispatchRes.status).toBe(202);

    // Vínculo a uma nova prospecção criada direto no modal de tarefa, sem precisar informar pasta local
    const prospectRes = await fetch(`http://127.0.0.1:${port}/api/valemind/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: 'meu-novo-app',
        prospectName: 'Prospecção Padaria Central',
        provider: 'antigravity',
        model: 'gemini-3.8-flash-low',
        effort: 'low',
        prompt: '[VM:meu-novo-app:Orquestrador do projeto] Levantar escopo inicial da prospecção',
      }),
    });
    expect(prospectRes.status).toBe(202);
  } finally {
    setWorkspaceFileForTest(undefined);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tmp.cleanup();
  }
});

it('aceita dispatch do Bot Orquestrador com escopo PC local e pasta customizada', async () => {
  const tmp = tempDir();
  const pcFolder = join(tmp.dir, 'pasta-no-pc');
  await mkdir(pcFolder);
  let capturedPrompt = '';
  let capturedWorktree = '';
  const server = http.createServer((req, res) => void dispatchValeMind(req, res, async (args) => {
    const pIdx = args.indexOf('--prompt');
    if (pIdx >= 0) capturedPrompt = args[pIdx + 1] ?? '';
    const wIdx = args.indexOf('--worktree');
    if (wIdx >= 0) capturedWorktree = args[wIdx + 1] ?? '';
    return { ok: true };
  }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/valemind/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: 'vale-mind',
        scope: 'pc',
        pcFolder,
        provider: 'antigravity',
        model: 'gemini-4-neon-medium',
        prompt: '[VM:vale-mind:Orquestrador geral] Organizar arquivos na pasta local',
      }),
    });
    expect(res.status).toBe(202);
    expect(capturedWorktree).toBe(`path:${pcFolder}`);
    expect(capturedPrompt).toContain('[ESCOPO: PC LOCAL]');
    expect(capturedPrompt).toContain(pcFolder);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tmp.cleanup();
  }
});
