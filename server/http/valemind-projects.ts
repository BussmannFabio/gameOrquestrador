import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { inferLookFromName } from '../../shared/names';
import type { DispatchEngineConfig } from '../../shared/valemind-dispatch';
import {
  initialProjects,
  projectForPath,
  slugifyProjectId,
  VALEMIND_RESIDENTS,
  type ValeMindAgentSpec,
  type ValeMindProject,
  type ValeMindProjectCategory,
  type ValeMindProjectDoc,
  type ValeMindResident,
} from '../../shared/valemind-projects';
import { HttpError, readJson, sendJson } from './app';
import { isLoopbackHost } from './guard';

let workspaceFileOverride: string | undefined;

export function setWorkspaceFileForTest(path: string | undefined): void {
  workspaceFileOverride = path;
}

/** Arquivo versionado no repositório Git: guarda apenas projetos, contextos dos agentes e contratos/documentação. */
export function workspaceFilePath(): string {
  if (workspaceFileOverride) return workspaceFileOverride;
  const local = join(process.cwd(), 'valemind-workspace.json');
  if (existsSync(local)) return local;
  return join(homedir(), '.habblaud', 'valemind-workspace.json');
}

function isLocalRequest(req: IncomingMessage): boolean {
  const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  return isLoopbackHost(req.headers.host) && isLoopbackHost(remote === '::1' ? '[::1]' : remote);
}

function defaultFolderFor(project: ValeMindProject, allProjects: readonly ValeMindProject[] = []): string {
  if (project.folder && isAbsolute(project.folder)) return project.folder;
  if (project.defaultDesktopFolder) {
    // Se apontar para outro projeto cadastrado como base, usa a pasta dele
    const linked = allProjects.find((p) => p.id === project.defaultDesktopFolder && p.id !== project.id);
    if (linked && linked.defaultDesktopFolder) {
      return join(homedir(), 'Desktop', linked.defaultDesktopFolder);
    }
    return join(homedir(), 'Desktop', project.defaultDesktopFolder);
  }
  const valemindDesktop = join(homedir(), 'Desktop', 'valemind');
  if (existsSync(valemindDesktop)) {
    return join(valemindDesktop, 'prospeccoes', project.id);
  }
  return join(homedir(), '.habblaud', 'workspaces', project.id);
}

function defaultCustomAgents(): ValeMindAgentSpec[] {
  return [
    {
      name: 'Orquestrador do projeto',
      description: 'Coordena entregas, prioridades, prospecção e revisões do projeto.',
      mediaFocus: 'Aceita prints, PDFs de briefing, contratos e documentos de escopo.',
      defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'medium' },
    },
    {
      name: 'Desenvolvimento',
      description: 'Implementa funcionalidades, protótipos, corrige bugs e valida builds.',
      mediaFocus: 'Aceita prints de tela, mockups, logs e especificações técnicas.',
      defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
    },
    {
      name: 'Executor econômico (Alto volume)',
      tier: 'economy',
      description: 'Executa tarefas repetitivas, varreduras extensas, documentação e testes/build com baixo consumo de tokens.',
      mediaFocus: 'Aceita lotes de prints, PDFs longos, planilhas e logs extensos.',
      defaultEngine: { provider: 'antigravity', model: 'gemini-3.8-flash-low', effort: 'low' },
    },
  ];
}

interface WorkspaceFilePayload {
  version?: number;
  projects?: unknown;
  residents?: unknown;
}

function readWorkspaceFile(): WorkspaceFilePayload {
  const file = workspaceFilePath();
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as WorkspaceFilePayload | unknown[];
    if (Array.isArray(parsed)) return { version: 1, projects: parsed };
    if (parsed && typeof parsed === 'object') return parsed;
    return {};
  } catch {
    return {};
  }
}

export function loadValeMindProjects(): ValeMindProject[] {
  const workspace = readWorkspaceFile();
  const rawList = Array.isArray(workspace.projects) ? workspace.projects : [];
  const saved = rawList.filter((item): item is ValeMindProject =>
    Boolean(item && typeof (item as ValeMindProject).id === 'string' && typeof (item as ValeMindProject).name === 'string'),
  );

  const byId = new Map<string, ValeMindProject>();
  for (const init of initialProjects) {
    byId.set(init.id, { ...init, docs: [], agents: [] });
  }
  for (const item of saved) {
    const existing = byId.get(item.id);
    if (existing) {
      byId.set(item.id, {
        ...existing,
        ...item,
        category: item.category === 'lab' ? 'lab' : 'active',
        builtin: existing.builtin,
        defaultDesktopFolder: item.defaultDesktopFolder ?? existing.defaultDesktopFolder,
        docs: Array.isArray(item.docs) ? item.docs : existing.docs,
        agents: Array.isArray(item.agents) ? item.agents : existing.agents,
      });
    } else {
      byId.set(item.id, {
        id: item.id,
        name: item.name.trim(),
        category: item.category === 'lab' ? 'lab' : 'active',
        folder: typeof item.folder === 'string' && isAbsolute(item.folder.trim()) ? item.folder.trim() : undefined,
        defaultDesktopFolder: typeof item.defaultDesktopFolder === 'string' && item.defaultDesktopFolder.trim() ? item.defaultDesktopFolder.trim() : undefined,
        builtin: false,
        context: typeof item.context === 'string' ? item.context : '',
        docs: Array.isArray(item.docs) ? item.docs : [],
        agents: Array.isArray(item.agents) && item.agents.length ? item.agents : defaultCustomAgents(),
      });
    }
  }
  return [...byId.values()];
}

export function saveValeMindProjects(list: readonly ValeMindProject[]): void {
  const file = workspaceFilePath();
  mkdirSync(dirname(file), { recursive: true });
  const existing = readWorkspaceFile();
  const clean = list.map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    ...(p.defaultDesktopFolder ? { defaultDesktopFolder: p.defaultDesktopFolder } : {}),
    ...(p.folder && isAbsolute(p.folder) ? { folder: p.folder } : {}),
    ...(p.builtin ? { builtin: true } : {}),
    ...(p.context ? { context: p.context } : {}),
    docs: p.docs ?? [],
    agents: p.agents ?? [],
  }));
  const payload: WorkspaceFilePayload = {
    version: 1,
    projects: clean,
    ...(Array.isArray(existing.residents) ? { residents: existing.residents } : {}),
  };
  writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
}

export function loadValeMindResidents(): ValeMindResident[] {
  const workspace = readWorkspaceFile();
  const rawList = Array.isArray(workspace.residents) ? workspace.residents : [];
  const byId = new Map<string, ValeMindResident>();
  for (const def of VALEMIND_RESIDENTS) {
    byId.set(def.id, { ...def });
  }
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<ValeMindResident>;
    if (typeof item.id !== 'string' || !item.id.trim()) continue;
    const id = item.id.trim();
    const base = byId.get(id);
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : base?.name;
    const role = typeof item.role === 'string' && item.role.trim() ? item.role.trim() : base?.role;
    const roomId = typeof item.roomId === 'string' && item.roomId.trim() ? item.roomId.trim() : base?.roomId;
    if (!name || !role || !roomId) continue;
    const fallbackLook = base?.look ?? 'm';
    const look: 'f' | 'm' = item.look === 'f' || item.look === 'm' ? item.look : inferLookFromName(name, fallbackLook);
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : base?.title;
    const icon = typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : base?.icon;
    const seed = typeof item.seed === 'number' && Number.isFinite(item.seed) ? item.seed : base?.seed;
    byId.set(id, {
      id,
      name,
      look,
      role,
      roomId,
      ...(title ? { title } : {}),
      ...(icon ? { icon } : {}),
      ...(seed !== undefined ? { seed } : {}),
    });
  }
  return [...byId.values()];
}

export function saveValeMindResidents(list: readonly ValeMindResident[]): void {
  const file = workspaceFilePath();
  mkdirSync(dirname(file), { recursive: true });
  const existing = readWorkspaceFile();
  const clean = list.map((r) => ({
    id: r.id,
    name: r.name,
    look: r.look,
    role: r.role,
    roomId: r.roomId,
    ...(r.title ? { title: r.title } : {}),
    ...(r.icon ? { icon: r.icon } : {}),
    ...(typeof r.seed === 'number' && Number.isFinite(r.seed) ? { seed: r.seed } : {}),
  }));
  const payload: WorkspaceFilePayload = {
    version: 1,
    ...(Array.isArray(existing.projects) ? { projects: existing.projects } : {}),
    residents: clean,
  };
  writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
}

export function updateValeMindResident(
  id: string,
  patch: Partial<Omit<ValeMindResident, 'id'>>,
): ValeMindResident | null {
  const targetId = id.trim();
  if (!targetId) return null;
  const list = loadValeMindResidents();
  const idx = list.findIndex((r) => r.id === targetId);
  if (idx < 0) return null;

  const current = list[idx];
  const nextName = typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim() : current.name;
  const nextRole = typeof patch.role === 'string' && patch.role.trim() ? patch.role.trim() : current.role;
  const nextRoomId = typeof patch.roomId === 'string' && patch.roomId.trim() ? patch.roomId.trim() : current.roomId;

  let nextLook: 'f' | 'm' = current.look;
  if (patch.look === 'f' || patch.look === 'm') {
    nextLook = patch.look;
  } else if (nextName !== current.name) {
    nextLook = inferLookFromName(nextName, current.look);
  }

  let nextTitle = current.title;
  if (typeof patch.title === 'string') {
    nextTitle = patch.title.trim() || undefined;
  } else if (nextRole !== current.role) {
    const sepIdx = current.title?.indexOf(' · ') ?? -1;
    const suffix = sepIdx >= 0 && current.title ? current.title.slice(sepIdx) : ' · Vale Mind';
    nextTitle = `${nextRole}${suffix}`;
  }

  const nextIcon = typeof patch.icon === 'string' ? (patch.icon.trim() || undefined) : current.icon;
  const nextSeed = typeof patch.seed === 'number' && Number.isFinite(patch.seed) ? patch.seed : current.seed;

  const updated: ValeMindResident = {
    id: current.id,
    name: nextName,
    look: nextLook,
    role: nextRole,
    roomId: nextRoomId,
    ...(nextTitle ? { title: nextTitle } : {}),
    ...(nextIcon ? { icon: nextIcon } : {}),
    ...(nextSeed !== undefined ? { seed: nextSeed } : {}),
  };
  list[idx] = updated;
  saveValeMindResidents(list);
  return updated;
}

export function ensureProspectProject(prospectName: string, baseProjectId?: string): ValeMindProject {
  const list = loadValeMindProjects();
  const trimmed = prospectName.trim();
  const existing = list.find((p) => p.name.toLowerCase() === trimmed.toLowerCase() || p.id === slugifyProjectId(trimmed));
  if (existing) return existing;

  const baseId = slugifyProjectId(trimmed);
  let id = baseId;
  for (let n = 2; list.some((p) => p.id === id); n++) id = `${baseId}-${n}`;
  const baseProject = baseProjectId ? list.find((p) => p.id === baseProjectId) : undefined;

  const created: ValeMindProject = {
    id,
    name: trimmed,
    category: 'lab',
    defaultDesktopFolder: baseProject?.defaultDesktopFolder,
    builtin: false,
    context: `Prospecção / projeto "${trimmed}"${baseProject ? ` (originado por ${baseProject.name})` : ''}. Consultar briefing, documentos e contratos vinculados.`,
    docs: [],
    agents: defaultCustomAgents(),
  };
  list.push(created);
  saveValeMindProjects(list);
  return created;
}

export interface ResolveProjectOptions {
  /** Sobrescrita explícita de pasta absoluta (usada apenas em testes automatizados). */
  folder?: string;
  /** ID de outro projeto ao qual esta tarefa está atrelada (ex.: agente da Vale Mind atuando para Real Mercado). */
  linkedProject?: string;
  /** Nome de uma nova prospecção/cliente criada na hora pelo modal de tarefa. */
  prospectName?: string;
  /** Escopo de execução: 'project' (padrão) ou 'pc' para tarefas locais no computador. */
  scope?: 'project' | 'pc';
  /** Pasta absoluta opcional no PC quando scope === 'pc'. */
  pcFolder?: string;
}

export async function resolveProjectCwd(
  projectId: string,
  options: ResolveProjectOptions | string = {},
): Promise<{ cwd: string; project: ValeMindProject; linkSection: string } | { error: string }> {
  const opts: ResolveProjectOptions = typeof options === 'string' ? { folder: options } : options;
  let all = loadValeMindProjects();
  const project = all.find((p) => p.id === projectId);
  if (!project) return { error: 'Projeto não encontrado. Selecione um projeto válido.' };

  // Escopo PC local: executa no diretório informado pelo usuário ou na pasta do perfil (homedir).
  if (opts.scope === 'pc') {
    const requestedDir = typeof opts.pcFolder === 'string' ? opts.pcFolder.trim() : '';
    let pcCwd = homedir();
    if (requestedDir) {
      if (!isAbsolute(requestedDir)) {
        return { error: 'Informe uma pasta local absoluta existente no PC.' };
      }
      const pcInfo = await stat(requestedDir).catch(() => null);
      if (!pcInfo?.isDirectory()) {
        return { error: 'A pasta informada no PC não foi encontrada ou não é um diretório.' };
      }
      pcCwd = requestedDir;
    }
    const pcSection = [
      '',
      '[ESCOPO: PC LOCAL]',
      `Execução local no computador (fora de um projeto específico).`,
      `Diretório de trabalho: ${pcCwd}`,
    ].join('\n');
    return { cwd: pcCwd, project, linkSection: pcSection };
  }

  // Se o usuário escolheu "+ Nova prospecção" no modal, cria e vincula automaticamente.
  let targetProject: ValeMindProject = project;
  let linkSection = '';

  if (opts.prospectName && opts.prospectName.trim()) {
    const prospect = ensureProspectProject(opts.prospectName, project.id);
    all = loadValeMindProjects();
    targetProject = prospect;
    const prospectDir = defaultFolderFor(prospect, all);
    await mkdir(prospectDir, { recursive: true }).catch(() => {});
    linkSection = [
      '',
      `[VÍNCULO DE PROJETO / NOVA PROSPECÇÃO]`,
      `Esta tarefa do agente (${project.name}) está atrelada à prospecção/projeto: "${prospect.name}" (ID: ${prospect.id}).`,
      `Pasta de trabalho da prospecção: ${prospectDir}`,
    ].join('\n');
  } else if (opts.linkedProject && opts.linkedProject.trim() && opts.linkedProject !== project.id) {
    const linked = all.find((p) => p.id === opts.linkedProject!.trim());
    if (linked) {
      targetProject = linked;
      const linkedDir = defaultFolderFor(linked, all);
      const homeDir = defaultFolderFor(project, all);
      const linkedDocs = linked.docs?.length
        ? `\nDocumentos vinculados de ${linked.name}: ${linked.docs.map((d) => `${d.label} (${d.path})`).join('; ')}`
        : '';
      linkSection = [
        '',
        `[VÍNCULO ENTRE PROJETOS]`,
        `Agente de origem: ${project.name} (${homeDir})`,
        `Projeto-alvo atrelado: ${linked.name} (${linkedDir})`,
        linked.context ? `Contexto de ${linked.name}: ${linked.context}` : '',
        linkedDocs,
      ].filter(Boolean).join('\n');
    }
  }

  // Se um caminho explícito foi enviado (ex.: nos testes unitários), valida; valores não-absolutos (como 'vale-mind' vindo da sala virtual) são ignorados.
  const rawFolder = typeof opts.folder === 'string' ? opts.folder.trim() : '';
  const hasExplicitFolder = rawFolder.length > 0 && rawFolder !== project.id && rawFolder !== targetProject.id;

  if (hasExplicitFolder) {
    if (!isAbsolute(rawFolder)) {
      return { error: 'Informe uma pasta absoluta que exista e corresponda ao projeto.' };
    }
    const info = await stat(rawFolder).catch(() => null);
    if (!info?.isDirectory()) {
      return { error: 'Informe uma pasta absoluta que exista e corresponda ao projeto.' };
    }
    if (project.builtin) {
      const matched = projectForPath(rawFolder, all);
      if (!matched || matched.id !== project.id) {
        return { error: 'Informe uma pasta absoluta que exista e corresponda ao projeto.' };
      }
    }
    return { cwd: rawFolder, project: targetProject, linkSection };
  }

  // Resolução automática pelo projeto (cria diretório de workspace se for projeto novo/prospecção).
  let cwd = defaultFolderFor(targetProject, all);
  const info = await stat(cwd).catch(() => null);
  if (!info?.isDirectory()) {
    const homeCwd = defaultFolderFor(project, all);
    const homeInfo = await stat(homeCwd).catch(() => null);
    if (homeInfo?.isDirectory()) {
      cwd = homeCwd;
    } else {
      await mkdir(cwd, { recursive: true });
    }
  }
  return { cwd, project: targetProject, linkSection };
}

export async function handleValeMindProjects(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (!isLocalRequest(req)) {
    return sendJson(res, 403, { error: 'Acesso restrito ao escritório local.' });
  }

  if (req.method === 'GET') {
    const all = loadValeMindProjects();
    const projects = all.map((p) => ({
      ...p,
      resolvedFolder: defaultFolderFor(p, all),
    }));
    return sendJson(res, 200, { projects, workspaceFile: workspaceFilePath() });
  }

  if (req.method === 'POST') {
    const body = await readJson(req) as Record<string, unknown> | null;
    if (!body) return sendJson(res, 400, { error: 'JSON inválido.' });

    const list = loadValeMindProjects();
    const rawId = typeof body.id === 'string' ? body.id.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const category: ValeMindProjectCategory = body.category === 'lab' ? 'lab' : 'active';
    const folder = typeof body.folder === 'string' && isAbsolute(body.folder.trim()) ? body.folder.trim() : '';
    const linkedTo = typeof body.linkedTo === 'string' ? body.linkedTo.trim() : '';
    const context = typeof body.context === 'string' ? body.context.trim() : undefined;
    const doc = body.doc as Partial<ValeMindProjectDoc> | undefined;
    const engineUpdate = body.agentEngine as { roleName?: string; engine?: DispatchEngineConfig } | undefined;

    if (rawId) {
      const idx = list.findIndex((p) => p.id === rawId);
      if (idx >= 0) {
        const current = list[idx];
        const nextDocs = [...(current.docs ?? [])];
        if (doc && typeof doc.label === 'string' && doc.label.trim() && typeof doc.path === 'string' && doc.path.trim()) {
          nextDocs.push({ label: doc.label.trim(), path: doc.path.trim() });
        }
        let nextAgents = [...(current.agents ?? [])];
        if (engineUpdate?.roleName && engineUpdate.engine) {
          nextAgents = nextAgents.map((a) =>
            a.name.toLowerCase() === engineUpdate.roleName!.trim().toLowerCase()
              ? { ...a, defaultEngine: engineUpdate.engine }
              : a,
          );
        }
        list[idx] = {
          ...current,
          name: name || current.name,
          category: body.category ? category : current.category,
          folder: folder || current.folder,
          defaultDesktopFolder: linkedTo || current.defaultDesktopFolder,
          context: context !== undefined ? context : current.context,
          docs: nextDocs,
          agents: nextAgents,
        };
        saveValeMindProjects(list);
        return sendJson(res, 200, { project: list[idx], projects: list });
      }
    }

    if (!name) return sendJson(res, 400, { error: 'Digite o nome do projeto ou prospecção.' });
    const baseId = slugifyProjectId(name);
    let id = baseId;
    for (let n = 2; list.some((p) => p.id === id); n++) id = `${baseId}-${n}`;

    const baseLinked = linkedTo ? list.find((p) => p.id === linkedTo) : undefined;
    const created: ValeMindProject = {
      id,
      name,
      category,
      folder: folder || undefined,
      defaultDesktopFolder: baseLinked?.defaultDesktopFolder,
      builtin: false,
      context: context || `Projeto / prospecção "${name}"${baseLinked ? ` (atrelado a ${baseLinked.name})` : ''}. Consultar documentação e contratos vinculados antes de executar.`,
      docs: doc && typeof doc.label === 'string' && doc.label.trim() && typeof doc.path === 'string' && doc.path.trim()
        ? [{ label: doc.label.trim(), path: doc.path.trim() }]
        : [],
      agents: defaultCustomAgents(),
    };
    list.push(created);
    saveValeMindProjects(list);
    return sendJson(res, 201, { project: created, projects: list });
  }

  if (req.method === 'DELETE') {
    const id = decodeURIComponent(url.pathname.slice('/api/valemind/projects/'.length)).trim();
    if (!id) return sendJson(res, 400, { error: 'Informe o id do projeto.' });
    const list = loadValeMindProjects();
    const target = list.find((p) => p.id === id);
    if (!target) return sendJson(res, 404, { error: 'Projeto não encontrado.' });
    if (target.builtin) return sendJson(res, 400, { error: 'Projetos iniciais não podem ser removidos.' });
    const next = list.filter((p) => p.id !== id);
    saveValeMindProjects(next);
    return sendJson(res, 200, { projects: next });
  }

  return sendJson(res, 405, { error: 'Método não permitido.' });
}

export async function handleValeMindResidents(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  onChanged?: () => void,
) {
  if (!isLocalRequest(req)) {
    return sendJson(res, 403, { error: 'Acesso restrito ao escritório local.' });
  }

  if (req.method === 'GET') {
    return sendJson(res, 200, { residents: loadValeMindResidents() });
  }

  if (req.method === 'POST' || req.method === 'PATCH') {
    let body: Record<string, unknown> | null = null;
    try {
      body = (await readJson(req)) as Record<string, unknown> | null;
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      return sendJson(res, 400, { error: 'JSON inválido.' });
    }
    if (!body || typeof body !== 'object') {
      return sendJson(res, 400, { error: 'JSON inválido.' });
    }

    const pathId = url.pathname.startsWith('/api/valemind/residents/')
      ? decodeURIComponent(url.pathname.slice('/api/valemind/residents/'.length)).trim()
      : '';
    const bodyId = typeof body.id === 'string' ? body.id.trim() : '';
    const id = bodyId || pathId;
    if (!id) return sendJson(res, 400, { error: 'Informe o id do residente.' });

    const patch: Partial<Omit<ValeMindResident, 'id'>> = {};
    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
    if (typeof body.role === 'string' && body.role.trim()) patch.role = body.role.trim();
    if (typeof body.title === 'string') patch.title = body.title.trim();
    if (body.look === 'f' || body.look === 'm') patch.look = body.look;
    if (typeof body.roomId === 'string' && body.roomId.trim()) patch.roomId = body.roomId.trim();
    if (typeof body.icon === 'string') patch.icon = body.icon.trim();
    if (typeof body.seed === 'number' && Number.isFinite(body.seed)) patch.seed = body.seed;

    const resident = updateValeMindResident(id, patch);
    if (!resident) return sendJson(res, 404, { error: 'Residente não encontrado.' });

    onChanged?.();
    return sendJson(res, 200, { resident, residents: loadValeMindResidents() });
  }

  return sendJson(res, 405, { error: 'Método não permitido.' });
}
