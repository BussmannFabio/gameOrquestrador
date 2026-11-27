import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { promisify } from 'node:util';
import type { Activity, AccountUsage, AgentStats, Provider, SourceInfo } from '../../../shared/types';
import type { DispatchEffort, DispatchProvider, ProviderQuotaInfo } from '../../../shared/valemind-dispatch';
import { THREAD_ID, findCodexBin, type CodexQueueResult } from '../../messages/codex';
import { orca } from './orca';
import { teamRole } from '../../../shared/valemind-projects';
import type { AccountsService } from '../../accounts/service';
import { log } from '../../log';
import type { Office } from '../../model/office';
import type { AgentSource } from '../source';

const exec = promisify(execFile);
const QUOTA_POLL_MS = 15_000;
const ORCA_SESSION_IDLE_MS = 60_000;
/** Janela máxima para manter sessões locais do Antigravity visíveis no escritório (12 horas). */
const LOCAL_BRAIN_ACTIVE_WINDOW_MS = 12 * 3600 * 1000;
/** Se o transcript teve evento de execução nos últimos 2,5 min sem resposta final, o agente está 'working'. */
const LOCAL_BRAIN_WORKING_MS = 150_000;

interface TrackedSession {
  id: string;
  sessionId: string;
  provider: DispatchProvider;
  account: string;
  cwd: string;
  role: string;
  title: string;
  model?: string;
  transcriptPath: string;
  startedAt: number;
  process?: ChildProcess;
  terminalHandle?: string;
  initialPrompt?: string;
  directInput?: DirectLaunchInput;
  providerSessionId?: string;
  mode: 'direct' | 'orca' | 'local-brain';
  seq: number;
  lastChunkAt: number;
  finished?: boolean;
  agyConversationId?: string;
  agyBrainPath?: string;
  agyLastStepIndex?: number;
  stats: AgentStats;
}

export interface DirectLaunchInput {
  project: string;
  provider: DispatchProvider;
  model: string;
  effort?: DispatchEffort;
  cwd: string;
  prompt: string;
}

export interface ValeMindSourceOptions {
  accounts: AccountsService;
  office: Office;
  home?: string;
}

interface DaemonHubInfo {
  pid: number;
  httpPort: number;
  csrfToken: string;
}

interface QuotaBucket {
  bucketId?: string;
  window?: string;
  remainingFraction?: number;
  resetTime?: string;
  description?: string;
}

interface QuotaGroup {
  displayName?: string;
  buckets?: QuotaBucket[];
}

interface DaemonQuotaSnapshot {
  fetchedAt: number;
  name?: string;
  email?: string;
  plan?: string;
  gemini5h?: { remainingPct: number; resetsAt?: number };
  geminiWeekly?: { remainingPct: number; resetsAt?: number };
  claude5h?: { remainingPct: number; resetsAt?: number };
  claudeWeekly?: { remainingPct: number; resetsAt?: number };
}

interface BrainStepEntry {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  model?: string;
  content?: string;
  thinking?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  tool_calls?: Array<{ name?: string; args?: Record<string, string> }>;
}

export class ValeMindSource implements AgentSource {
  readonly provider: Provider = 'antigravity';
  private readonly baseHome: string;
  private readonly sessionsDir: string;
  private readonly quotaCacheFile: string;
  private readonly sessions = new Map<string, TrackedSession>();
  /** Conversas locais do Antigravity (IDE e CLI) já mapeadas: convId -> agentId. */
  private readonly convToAgentId = new Map<string, string>();
  /** Subagentes detectados dentro de transcripts locais (para não duplicar como agente principal). */
  private readonly knownSubagentConvs = new Set<string>();
  /** Mapeamento subagente convId -> conversa pai convId. */
  private readonly subConvToParentConv = new Map<string, string>();
  /** Subagentes já concluídos/removidos no mtime em que pararam, para evitar flood de antigos. */
  private readonly completedSubConvs = new Map<string, number>();
  private geminiAccountId = '.antigravity';
  private claudeAccountId = '.antigravity-3p';
  private quotaTimer: ReturnType<typeof setInterval> | null = null;
  private orcaTimer: ReturnType<typeof setInterval> | null = null;
  private brainTimer: ReturnType<typeof setInterval> | null = null;
  private lastQuotas: Partial<Record<DispatchProvider, ProviderQuotaInfo>> = {};

  constructor(private readonly opts: ValeMindSourceOptions) {
    this.baseHome = opts.home ?? homedir();
    this.sessionsDir = join(this.baseHome, '.habblaud', 'valemind-sessions');
    this.quotaCacheFile = join(this.baseHome, '.habblaud', 'antigravity-quota-cache.json');
  }

  start(): void {
    mkdirSync(this.sessionsDir, { recursive: true });
    this.registerAntigravityAccounts();

    const cached = this.readCachedDaemonQuota();
    if (cached) this.applyDaemonQuota(cached);
    this.discoverLocalAntigravityBrains();
    void this.pollQuotas();

    this.quotaTimer = setInterval(() => void this.pollQuotas(), QUOTA_POLL_MS);
    this.orcaTimer = setInterval(() => this.checkOrcaSessions(), 10_000);
    this.brainTimer = setInterval(() => {
      this.discoverLocalAntigravityBrains();
      this.pollActiveAgyBrains();
    }, 2_000);
  }

  stop(): void {
    if (this.quotaTimer) clearInterval(this.quotaTimer);
    if (this.orcaTimer) clearInterval(this.orcaTimer);
    if (this.brainTimer) clearInterval(this.brainTimer);
    this.quotaTimer = null;
    this.orcaTimer = null;
    this.brainTimer = null;
  }

  private registerAntigravityAccounts(email?: string, plan = 'Google AI Pro'): void {
    const entries = this.opts.accounts.setProviderAccounts('antigravity', [
      {
        dir: join(this.sessionsDir, 'antigravity-gemini'),
        detected: {
          id: '.antigravity',
          provider: 'antigravity',
          short: 'AG',
          name: 'Antigravity',
          email,
          plan,
          color: '#7c8cff',
          configDir: 'Antigravity (Gemini 4, Claude 5.5, Orchestrator, GPT-OSS)',
        },
      },
    ]);
    if (entries[0]) {
      this.geminiAccountId = entries[0].id;
      this.claudeAccountId = entries[0].id;
    }
  }

  sources(): SourceInfo[] {
    const agCount = [...this.sessions.values()].filter((s) => s.provider === 'antigravity' && !s.finished).length;
    const gmCount = [...this.sessions.values()].filter((s) => s.provider === 'gemini' && !s.finished).length;
    return [
      { label: '.antigravity', provider: 'antigravity', path: this.sessionsDir, sessions: agCount, ok: true },
      { label: '.gemini', provider: 'gemini', path: this.sessionsDir, sessions: gmCount, ok: true },
    ];
  }

  transcriptPathOf(agentId: string): string | undefined {
    return this.sessions.get(agentId)?.transcriptPath;
  }

  cachedQuotas(): Partial<Record<DispatchProvider, ProviderQuotaInfo>> {
    return this.lastQuotas;
  }

  /** Remove/aposenta imediatamente o agente anterior do escritório quando o usuário troca o motor dele. */
  retireAgent(agentId: string): void {
    if (!agentId) return;
    const tracked = this.sessions.get(agentId);
    if (tracked?.process && !tracked.finished) {
      this.killProcessTree(tracked.process);
      tracked.finished = true;
    }
    this.opts.office.closeMain(agentId);
  }

  /**
   * Descobre automaticamente TODAS as sessões locais do Antigravity (IDE e CLI) em
   * ~/.gemini/antigravity/brain e ~/.gemini/antigravity-cli/brain para que qualquer agente rodando na máquina
   * apareça no mapa do escritório (na sala do projeto ou em Geral).
   */
  private discoverLocalAntigravityBrains(): void {
    const now = Date.now();
    const cutoff = now - LOCAL_BRAIN_ACTIVE_WINDOW_MS;
    const roots = [
      join(this.baseHome, '.gemini', 'antigravity', 'brain'),
      join(this.baseHome, '.gemini', 'antigravity-cli', 'brain'),
    ];

    const lastConvsMap = new Map<string, string>();
    const lastConvsFile = join(this.baseHome, '.gemini', 'antigravity-cli', 'cache', 'last_conversations.json');
    if (existsSync(lastConvsFile)) {
      try {
        const parsed = JSON.parse(readFileSync(lastConvsFile, 'utf8')) as Record<string, string>;
        for (const [cwdPath, convId] of Object.entries(parsed)) {
          if (typeof convId === 'string' && typeof cwdPath === 'string') {
            lastConvsMap.set(convId, cwdPath);
          }
        }
      } catch {
        // ignore
      }
    }

    const candidates: Array<{ convId: string; tPath: string; mtimeMs: number; birthtimeMs: number }> = [];
    for (const root of roots) {
      if (!existsSync(root)) continue;
      let dirs: string[] = [];
      try {
        dirs = readdirSync(root);
      } catch {
        continue;
      }
      for (const convId of dirs) {
        if (!/^[0-9a-f-]{20,}$/i.test(convId)) continue;
        const tPath = join(root, convId, '.system_generated', 'logs', 'transcript.jsonl');
        let st;
        try {
          st = statSync(tPath);
        } catch {
          continue;
        }
        if (st.mtimeMs < cutoff || st.size < 20) continue;
        candidates.push({
          convId,
          tPath,
          mtimeMs: st.mtimeMs,
          birthtimeMs: st.birthtimeMs && st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs,
        });
      }
    }

    // Primeira passada: identifica conversas que são subagentes disparados por outra conversa (`invoke_subagent`).
    for (const c of candidates) {
      try {
        const raw = readFileSync(c.tPath, 'utf8');
        const subMatches = raw.matchAll(/"conversationId"\s*:\s*(?:\\"|")([0-9a-f-]{32,})(?:\\"|")/gi);
        for (const m of subMatches) {
          if (m[1] && m[1] !== c.convId) {
            this.knownSubagentConvs.add(m[1]);
            this.subConvToParentConv.set(m[1], c.convId);
          }
        }
      } catch {
        // ignore
      }
    }

    // Segunda passada: registra ou atualiza cada conversa principal ativa.
    for (const c of candidates) {
      if (this.knownSubagentConvs.has(c.convId)) continue;

      const existingAgentId = this.convToAgentId.get(c.convId);
      if (existingAgentId && this.sessions.has(existingAgentId)) {
        const existing = this.sessions.get(existingAgentId)!;
        existing.agyBrainPath = c.tPath;
        this.pollSingleAgyBrain(existing, c.mtimeMs);
        continue;
      }

      // Verifica se uma sessão direct já pegou este convId
      const byDirect = [...this.sessions.values()].find((s) => s.agyConversationId === c.convId);
      if (byDirect) {
        this.convToAgentId.set(c.convId, byDirect.id);
        byDirect.agyBrainPath = c.tPath;
        this.pollSingleAgyBrain(byDirect, c.mtimeMs);
        continue;
      }

      const meta = this.inspectBrainHeader(c.tPath, lastConvsMap.get(c.convId));
      if (!meta) continue;
      const startedAt = meta.startedAt ?? c.birthtimeMs;
      const matchingLaunches = [...this.sessions.values()].filter((session) =>
        session.mode === 'orca' && session.provider === 'antigravity' && !session.agyConversationId &&
        !!session.initialPrompt && session.initialPrompt === meta.firstUserText &&
        Math.abs(startedAt - session.startedAt) < 60_000,
      );
      if (matchingLaunches.length === 1) {
        const launch = matchingLaunches[0];
        launch.agyConversationId = c.convId;
        launch.agyBrainPath = c.tPath;
        this.convToAgentId.set(c.convId, launch.id);
        this.pollSingleAgyBrain(launch, c.mtimeMs);
        continue;
      }

      const isClaudeOrGpt = /^(claude-|gpt-oss)/i.test(meta.model || '');
      const account = isClaudeOrGpt ? this.claudeAccountId : this.geminiAccountId;
      const sessionId = c.convId;
      const id = `${account}:${sessionId}`;
      const transcriptPath = join(this.sessionsDir, `agy-${sessionId}.jsonl`);

      const session: TrackedSession = {
        id,
        sessionId,
        provider: 'antigravity',
        account,
        cwd: meta.cwd,
        role: meta.role,
        title: meta.title,
        model: meta.model,
        transcriptPath,
        startedAt: meta.startedAt || c.birthtimeMs,
        mode: 'local-brain',
        seq: 0,
        lastChunkAt: c.mtimeMs,
        agyConversationId: c.convId,
        agyBrainPath: c.tPath,
        agyLastStepIndex: -1,
        directInput: c.tPath.startsWith(join(this.baseHome, '.gemini', 'antigravity-cli', 'brain') + sep) && existsSync(meta.cwd)
          ? { project: '', provider: 'antigravity', model: meta.model, cwd: meta.cwd, prompt: '' }
          : undefined,
        stats: { toolCalls: 0, tokensIn: 0, tokensOut: 0, subagents: 0 },
      };

      this.sessions.set(id, session);
      this.convToAgentId.set(c.convId, id);

      const isWorking = now - c.mtimeMs < LOCAL_BRAIN_WORKING_MS && meta.currentlyWorking;
      this.opts.office.addMain({
        id,
        provider: 'antigravity',
        account,
        sessionId,
        cwd: meta.cwd,
        role: meta.role,
        startedAt: session.startedAt,
        status: isWorking ? 'working' : 'idle',
      });

      this.pollSingleAgyBrain(session, c.mtimeMs);
    }

    // Terceira passada: registra subagentes locais ativos e conclui os que pararam.
    for (const c of candidates) {
      if (!this.knownSubagentConvs.has(c.convId)) continue;
      const parentConvId = this.subConvToParentConv.get(c.convId);
      const parentAgentId = parentConvId ? this.convToAgentId.get(parentConvId) : undefined;
      if (!parentAgentId) continue;

      const parentOffice = this.opts.office.get(parentAgentId);
      if (!parentOffice || parentOffice.status === 'offline') continue;

      const account = this.sessions.get(parentAgentId)?.account ?? parentOffice.account;
      const subId = `${account}:sub:${c.convId}`;
      const isActive = now - c.mtimeMs < LOCAL_BRAIN_WORKING_MS;

      if (this.opts.office.has(subId)) {
        if (!isActive) {
          if (!this.opts.office.isSubDone(subId)) {
            this.opts.office.completeSub(subId);
          }
          this.completedSubConvs.set(c.convId, c.mtimeMs);
        } else if (this.opts.office.isSubDone(subId) && this.completedSubConvs.get(c.convId) !== c.mtimeMs) {
          this.opts.office.reactivateSub(subId);
          this.completedSubConvs.delete(c.convId);
        }
        continue;
      }

      if (!isActive || this.completedSubConvs.get(c.convId) === c.mtimeMs) continue;

      const meta = this.inspectBrainHeader(c.tPath);
      const role = meta?.role && meta.role !== 'Agente principal' ? meta.role : 'Estagiário';
      const added = this.opts.office.addSub({
        id: subId,
        parentId: parentAgentId,
        sessionId: c.convId,
        role,
        title: meta?.title,
        background: true,
        startedAt: meta?.startedAt ?? c.birthtimeMs,
      });
      if (added) {
        this.completedSubConvs.delete(c.convId);
      }
    }
  }

  private inspectBrainHeader(
    tPath: string,
    mappedCwd?: string,
  ): { cwd: string; role: string; title: string; model: string; firstUserText: string; startedAt?: number; currentlyWorking: boolean } | null {
    try {
      const content = readFileSync(tPath, 'utf8');
      const lines = content.split(/\r?\n/).filter(Boolean);
      if (!lines.length) return null;

      let firstUserText = '';
      let latestUserText = '';
      let model = 'gemini-4-neon-medium';
      let startedAt: number | undefined;
      let inferredCwd = mappedCwd || '';

      for (const line of lines) {
        const entry = JSON.parse(line) as BrainStepEntry;
        if (!startedAt && entry.created_at) {
          const ts = Date.parse(entry.created_at);
          if (Number.isFinite(ts)) startedAt = ts;
        }
        if (entry.type === 'USER_INPUT' && typeof entry.content === 'string') {
          const cleaned = this.extractUserRequestText(entry.content);
          if (cleaned) {
            if (!firstUserText) firstUserText = cleaned;
            latestUserText = cleaned;
          }
        }
        if (entry.model) model = entry.model;
      }

      // Infere a sala/projeto pelos caminhos nos últimos comandos/edições ou pelo texto do prompt
      const tailSlice = lines.slice(-25).join('\n');
      if (tailSlice.includes('valemind-habblaud') || tailSlice.includes('Desktop\\\\valemind') || tailSlice.includes('Desktop/valemind')) {
        inferredCwd = join(this.baseHome, 'Desktop', 'valemind');
      } else if (tailSlice.includes('kellynha-PI')) {
        inferredCwd = join(this.baseHome, 'Desktop', 'kellynha-PI');
      } else if (tailSlice.includes('RealMercadoWebAPP') && !inferredCwd) {
        inferredCwd = join(this.baseHome, 'Desktop', 'RealMercadoWebAPP');
      }
      if (!inferredCwd) {
        inferredCwd = 'geral';
      }

      const lastEntry = JSON.parse(lines[lines.length - 1]) as BrainStepEntry;
      const currentlyWorking =
        lastEntry.status === 'RUNNING' ||
        lastEntry.type === 'USER_INPUT' ||
        lastEntry.type === 'GENERIC' ||
        lastEntry.type === 'SYSTEM_MESSAGE' ||
        Boolean(lastEntry.tool_calls && lastEntry.tool_calls.length > 0);

      const vmMatch = firstUserText.match(/^\[VM:([^:\]]+):([^\]]+)\]/);
      const role = vmMatch?.[2]?.trim() || 'Agente principal';
      const title = vmMatch ? firstUserText.split(/\r?\n/)[0] : (latestUserText || firstUserText || 'Sessão Antigravity');

      return {
        cwd: inferredCwd,
        role,
        title: title.slice(0, 140),
        firstUserText,
        model,
        startedAt,
        currentlyWorking,
      };
    } catch {
      return null;
    }
  }

  private extractUserRequestText(raw: string): string {
    const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw);
    const base = (reqMatch ? reqMatch[1] : raw).trim();
    return base.replace(/\r\n/g, '\n');
  }

  /** Registra na planta do escritório uma sessão lançada via Orca em Antigravity ou Gemini CLI. */
  trackOrcaSession(input: DirectLaunchInput, terminalHandle?: string): string {
    const session = this.registerAgent(input, 'orca');
    session.terminalHandle = terminalHandle;
    session.initialPrompt = input.prompt.trim().replace(/\r\n/g, '\n');
    this.writeJsonl(session.transcriptPath, {
      type: 'user',
      timestamp: new Date(session.startedAt).toISOString(),
      message: { role: 'user', content: input.prompt },
    });
    this.writeJsonl(session.transcriptPath, {
      type: 'assistant',
      timestamp: new Date().toISOString(),
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: `Sessão aberta no Orca (${input.provider}${input.model ? ` · ${input.model}` : ''}).` }],
      },
    });
    return session.id;
  }

  /** Executa a CLI diretamente (agy / codex / gemini) sem depender do Orca aberto e transmite ao vivo no mapa e terminal. */
  launchDirectCli(input: DirectLaunchInput): { id: string; pid?: number } {
    const session = this.registerAgent(input, 'direct');
    session.directInput = input;
    const child = this.startDirectTurn(session, input);
    return { id: session.id, pid: child.pid };
  }

  /** undefined = outra fonte; false = há sessão ValeMind, mas ela está apenas em observação. */
  messageRoute(agentId: string): 'orca' | 'direct' | false | undefined {
    const session = this.sessions.get(agentId);
    if (!session) return undefined;
    if (session.terminalHandle) return 'orca';
    if (session.directInput && (session.process || session.agyConversationId || session.providerSessionId)) return 'direct';
    return false;
  }

  directTurnReady(agentId: string): boolean {
    const session = this.sessions.get(agentId);
    return !session?.process && (session?.mode !== 'local-brain' || this.opts.office.get(agentId)?.status === 'idle');
  }

  async deliverMessage(agentId: string, text: string): Promise<CodexQueueResult> {
    const session = this.sessions.get(agentId);
    if (!session) return { ok: false, error: 'Sessão ValeMind indisponível.' };
    if (session.terminalHandle) {
      // O mesmo painel precisa continuar conectado e ocupado pelo provedor que o ValeMind iniciou.
      const [terminals, agents] = await Promise.all([
        orca(['terminal', 'list', '--worktree', 'path:' + session.cwd]),
        orca(['agent', 'list']),
      ]);
      const terminal = (terminals.data as { terminals?: Array<{ handle: string; connected: boolean; writable: boolean; tabId: string; leafId: string }> })?.terminals
        ?.find((item) => item.handle === session.terminalHandle && item.connected && item.writable);
      const paneKey = terminal && terminal.tabId + ':' + terminal.leafId;
      const agent = (agents.data as { agents?: Array<{ agent: string; paneKey: string; kind: string }> })?.agents
        ?.find((item) => item.paneKey === paneKey && item.kind === 'terminal' && item.agent === session.provider);
      if (!terminal || !agent || this.sessions.get(agentId) !== session) {
        return { ok: false, error: 'O painel original do agente está indisponível no Orca.' };
      }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
        return { ok: false, error: 'A mensagem contém caracteres de controle incompatíveis com o terminal.' };
      }
      const reply = await orca(['terminal', 'send', '--terminal', terminal.handle, '--text=' + text, '--enter']);
      if (!reply.ok) return { ok: false, error: reply.error?.message ?? 'O Orca recusou a mensagem.' };
      if (session.provider === 'gemini') {
        this.writeJsonl(session.transcriptPath, {
          type: 'user',
          timestamp: new Date().toISOString(),
          message: { role: 'user', content: text },
        });
      }
      return { ok: true };
    }
    const resume = session.agyConversationId ?? session.providerSessionId;
    if (!session.directInput || !resume || session.process) return { ok: false, error: 'A sessão não está disponível para continuar.' };
    const child = this.startDirectTurn(session, { ...session.directInput, prompt: text }, resume);
    return new Promise((resolve) => {
      child.once('spawn', () => resolve({ ok: true }));
      child.once('error', () => resolve({ ok: false, error: 'O motor local não iniciou o próximo turno.' }));
    });
  }

  private startDirectTurn(session: TrackedSession, input: DirectLaunchInput, resume?: string): ChildProcess {
    const { command, args, stdin } = this.buildCliCommand(input, resume, session.mode === 'local-brain');
    session.finished = false;
    const turnStartedAt = Date.now();
    session.lastChunkAt = turnStartedAt;
    this.opts.office.setStatus(session.id, 'working');
    this.writeJsonl(session.transcriptPath, {
      type: 'user',
      timestamp: new Date(turnStartedAt).toISOString(),
      message: { role: 'user', content: input.prompt },
    });

    const child = spawn(command, args, {
      cwd: input.cwd,
      windowsHide: true,
      stdio: [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    session.process = child;
    if (stdin) {
      child.stdin?.on('error', () => {});
      child.stdin?.end(input.prompt);
    }

    if (input.provider === 'antigravity') {
      this.attachAgyStreamParser(session, child, turnStartedAt);
    } else {
      this.attachPlainStreamParser(session, child, turnStartedAt);
    }

    child.once('close', () => {
      if (session.process === child) session.process = undefined;
      this.opts.office.markDirty();
    });
    this.opts.office.markDirty();
    return child;
  }

  private attachAgyStreamParser(session: TrackedSession, child: ChildProcess, turnStartedAt: number): void {
    let lineBuf = '';
    let streamedAnswer = '';

    const handleJsonLine = (rawLine: string) => {
      const trimmed = rawLine.trim();
      if (!trimmed || !trimmed.startsWith('{')) return;
      try {
        const msg = JSON.parse(trimmed) as {
          event?: string;
          step_update?: {
            conversation_id?: string;
            step_index?: number;
            state?: string;
            step_type?: string;
            text_delta?: string;
          };
          result?: {
            conversation_id?: string;
            status?: string;
            response?: string;
            duration_seconds?: number;
            error?: string;
          };
        };

        const convId = msg.step_update?.conversation_id ?? msg.result?.conversation_id;
        if (convId && !session.agyConversationId) {
          session.agyConversationId = convId;
          session.agyLastStepIndex = -1;
          this.convToAgentId.set(convId, session.id);
        }

        if (msg.event === 'step_update' && msg.step_update) {
          session.lastChunkAt = Date.now();
          if (typeof msg.step_update.text_delta === 'string' && msg.step_update.text_delta) {
            streamedAnswer += msg.step_update.text_delta;
            const preview = streamedAnswer.trim().split(/\r?\n/).pop()?.trim().slice(0, 46);
            if (preview) {
              this.pushActivity(session, {
                id: `${session.id}#resp:${++session.seq}`,
                kind: 'respond',
                icon: '💬',
                text: preview,
                detail: streamedAnswer.trim().slice(-280),
                at: Date.now(),
              });
            }
          }
        }

        if (msg.event === 'result' && msg.result && !session.finished) {
          session.finished = true;
          this.pollSingleAgyBrain(session);
          const finalResponse = (msg.result.response ?? streamedAnswer).trim();
          const ok = msg.result.status === 'SUCCESS' || !msg.result.error;
          if (finalResponse) {
            this.writeJsonl(session.transcriptPath, {
              type: 'assistant',
              timestamp: new Date().toISOString(),
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: finalResponse }],
              },
            });
          }
          const elapsed = Date.now() - turnStartedAt;
          this.pushActivity(session, {
            id: `${session.id}#done:${++session.seq}`,
            kind: ok ? 'done' : 'error',
            icon: ok ? '✅' : '❌',
            text: ok ? `Concluiu em ${Math.max(1, Math.round(elapsed / 1000))}s` : (msg.result.error?.slice(0, 44) || 'Erro na execução'),
            detail: finalResponse.slice(0, 280) || undefined,
            at: Date.now(),
            durationMs: elapsed,
            error: !ok || undefined,
          });
          this.opts.office.setStatus(session.id, 'idle');
          void this.pollQuotas();
          setTimeout(() => this.killProcessTree(child), 300);
        }
      } catch {
        // ignore
      }
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      lineBuf += chunk;
      let nl = lineBuf.indexOf('\n');
      while (nl >= 0) {
        const line = lineBuf.slice(0, nl);
        lineBuf = lineBuf.slice(nl + 1);
        handleJsonLine(line);
        nl = lineBuf.indexOf('\n');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (!text) return;
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^warning:/i.test(l));
      if (!lines.length) return;
      const errText = lines.join('\n');
      this.writeJsonl(session.transcriptPath, {
        type: 'assistant',
        timestamp: new Date().toISOString(),
        message: { role: 'assistant', content: [{ type: 'text', text: `[log]\n${errText}` }] },
      });
    });

    child.on('error', (err) => {
      if (session.finished) return;
      session.finished = true;
      const msg = `Falha ao iniciar Antigravity CLI: ${err.message}`;
      this.pushActivity(session, {
        id: `${session.id}#err:${++session.seq}`,
        kind: 'error',
        icon: '❌',
        text: msg.slice(0, 46),
        detail: msg,
        at: Date.now(),
        error: true,
      });
      this.opts.office.setStatus(session.id, 'idle');
    });

    child.on('close', (code) => {
      if (lineBuf.trim()) handleJsonLine(lineBuf);
      if (session.finished) return;
      session.finished = true;
      this.pollSingleAgyBrain(session);
      const elapsed = Date.now() - turnStartedAt;
      const ok = code === 0 || streamedAnswer.trim().length > 0;
      this.pushActivity(session, {
        id: `${session.id}#done:${++session.seq}`,
        kind: ok ? 'done' : 'error',
        icon: ok ? '✅' : '❌',
        text: ok ? `Concluiu em ${Math.max(1, Math.round(elapsed / 1000))}s` : `Encerrou com código ${code ?? '?'}`,
        at: Date.now(),
        durationMs: elapsed,
        error: !ok || undefined,
      });
      this.opts.office.setStatus(session.id, 'idle');
      void this.pollQuotas();
    });
  }

  private pollActiveAgyBrains(): void {
    for (const session of this.sessions.values()) {
      if (session.provider === 'antigravity' && session.agyConversationId && !session.finished) {
        this.pollSingleAgyBrain(session);
      }
    }
  }

  private resolveBrainTranscriptPath(session: TrackedSession): string | undefined {
    if (session.agyBrainPath && existsSync(session.agyBrainPath)) return session.agyBrainPath;
    if (!session.agyConversationId) return undefined;
    const candidates = [
      join(this.baseHome, '.gemini', 'antigravity-cli', 'brain', session.agyConversationId, '.system_generated', 'logs', 'transcript.jsonl'),
      join(this.baseHome, '.gemini', 'antigravity', 'brain', session.agyConversationId, '.system_generated', 'logs', 'transcript.jsonl'),
    ];
    for (const p of candidates) {
      if (existsSync(p)) {
        session.agyBrainPath = p;
        return p;
      }
    }
    return undefined;
  }

  private pollSingleAgyBrain(session: TrackedSession, knownMtimeMs?: number): void {
    const brainPath = this.resolveBrainTranscriptPath(session);
    if (!brainPath) return;
    try {
      const mtimeMs = knownMtimeMs ?? statSync(brainPath).mtimeMs;
      const lines = readFileSync(brainPath, 'utf8').split(/\r?\n/).filter(Boolean);
      let hasNewSteps = false;
      let lastEntry: BrainStepEntry | undefined;

      for (const line of lines) {
        const entry = JSON.parse(line) as BrainStepEntry;
        lastEntry = entry;
        const idx = typeof entry.step_index === 'number' ? entry.step_index : -1;
        if (idx <= (session.agyLastStepIndex ?? -1)) continue;
        session.agyLastStepIndex = idx;
        hasNewSteps = true;
        const at = entry.created_at ? (Date.parse(entry.created_at) || Date.now()) : Date.now();

        if (entry.model) session.model = entry.model;
        if (typeof entry.input_tokens === 'number') session.stats.tokensIn += entry.input_tokens + (entry.cache_read_tokens ?? 0);
        if (typeof entry.output_tokens === 'number') session.stats.tokensOut += entry.output_tokens;

        if (entry.type === 'USER_INPUT' && typeof entry.content === 'string') {
          const text = this.extractUserRequestText(entry.content);
          if (text) {
            if (!session.title.startsWith('[VM:')) session.title = text.slice(0, 140);
            this.writeJsonl(session.transcriptPath, {
              type: 'user',
              timestamp: new Date(at).toISOString(),
              message: { role: 'user', content: text },
            });
            this.pushActivity(session, {
              id: `${session.id}#prompt:${idx}`,
              kind: 'prompt',
              icon: '💬',
              text: text.slice(0, 44),
              detail: text.slice(0, 260),
              at,
            });
          }
        }

        if (entry.type === 'PLANNER_RESPONSE') {
          if (entry.thinking && entry.thinking.trim()) {
            const thought = entry.thinking.trim().split(/\r?\n/)[0]?.slice(0, 44) || 'Pensando…';
            this.pushActivity(session, {
              id: `${session.id}#think:${idx}`,
              kind: 'think',
              icon: '🧠',
              text: thought,
              detail: entry.thinking.trim().slice(0, 260),
              at,
            });
          }
          for (const tc of entry.tool_calls ?? []) {
            session.stats.toolCalls++;
            const act = this.describeAgyToolCall(session, idx, tc.name ?? 'tool', tc.args ?? {}, at);
            this.pushActivity(session, act);
            this.writeJsonl(session.transcriptPath, {
              type: 'assistant',
              timestamp: new Date(at).toISOString(),
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: `${act.icon} ${act.text}${act.detail ? `\n${act.detail}` : ''}` }],
              },
            });
          }
          if (entry.content && entry.content.trim()) {
            this.writeJsonl(session.transcriptPath, {
              type: 'assistant',
              timestamp: new Date(at).toISOString(),
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: entry.content.trim() }],
              },
            });
            if (!entry.tool_calls?.length) {
              this.pushActivity(session, {
                id: `${session.id}#ans:${idx}`,
                kind: 'respond',
                icon: '✅',
                text: entry.content.trim().split(/\r?\n/)[0]?.slice(0, 44) || 'Resposta enviada',
                detail: entry.content.trim().slice(0, 260),
                at,
              });
            }
          }
        }
      }

      if ((session.mode === 'local-brain' || session.mode === 'orca') && !session.process && lastEntry) {
        const now = Date.now();
        const isWorking =
          now - mtimeMs < LOCAL_BRAIN_WORKING_MS &&
          (lastEntry.status === 'RUNNING' ||
            lastEntry.type === 'USER_INPUT' ||
            lastEntry.type === 'GENERIC' ||
            lastEntry.type === 'SYSTEM_MESSAGE' ||
            Boolean(lastEntry.tool_calls && lastEntry.tool_calls.length > 0));
        this.opts.office.setStatus(session.id, isWorking ? 'working' : 'idle');
      }

      if (hasNewSteps) {
        this.opts.office.applyTranscript(session.id, {
          title: session.title,
          model: session.model || session.provider,
          tasks: [],
          stats: { ...session.stats },
          firstAt: session.startedAt,
          lastAt: mtimeMs,
        });
      }
    } catch {
      // ignora leitura parcial
    }
  }

  private describeAgyToolCall(
    session: TrackedSession,
    stepIdx: number,
    toolName: string,
    args: Record<string, string>,
    at = Date.now(),
  ): Activity {
    const clean = (v = '') => v.replace(/^"|"$/g, '').replace(/\\\\/g, '\\');
    const id = `${session.id}#tool:${stepIdx}:${++session.seq}`;
    if (toolName === 'read_file' || toolName === 'view_file') {
      const file = basename(clean(args.Path || args.AbsolutePath || 'arquivo'));
      return { id, kind: 'read', icon: '📖', text: `Lendo ${file}`, detail: clean(args.Path), tool: toolName, at };
    }
    if (toolName === 'edit_file' || toolName === 'replace_file_content' || toolName === 'multi_replace_file_content') {
      const file = basename(clean(args.Path || args.TargetFile || 'arquivo'));
      return { id, kind: 'edit', icon: '✏️', text: `Editando ${file}`, detail: clean(args.Path), tool: toolName, at };
    }
    if (toolName === 'write_file' || toolName === 'write_to_file') {
      const file = basename(clean(args.Path || args.TargetFile || 'arquivo'));
      return { id, kind: 'write', icon: '📝', text: `Criando ${file}`, detail: clean(args.Path), tool: toolName, at };
    }
    if (toolName === 'run_command') {
      const summary = clean(args.toolSummary) || clean(args.CommandLine).slice(0, 38) || 'Executando comando';
      return { id, kind: 'run', icon: '💻', text: summary.slice(0, 44), detail: clean(args.CommandLine).slice(0, 260), tool: toolName, at };
    }
    if (toolName === 'grep_search' || toolName === 'find_by_name' || toolName === 'list_dir') {
      return { id, kind: 'search', icon: '🔍', text: `Buscando no projeto`, detail: clean(args.Query || args.SearchPath || args.DirectoryPath), tool: toolName, at };
    }
    if (toolName === 'update_steps' || toolName === 'update_focus') {
      return { id, kind: 'plan', icon: '📋', text: 'Atualizando plano', tool: toolName, at };
    }
    return { id, kind: 'other', icon: '⚡', text: `Usando ${toolName}`, tool: toolName, at };
  }

  private attachPlainStreamParser(session: TrackedSession, child: ChildProcess, turnStartedAt: number): void {
    let stdoutBuf = '';
    let stderrBuf = '';

    const flushOutput = (text: string, isError: boolean) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (isError && /^warning:/i.test(trimmed)) return;
      session.lastChunkAt = Date.now();
      this.writeJsonl(session.transcriptPath, {
        type: 'assistant',
        timestamp: new Date().toISOString(),
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: isError ? `[stderr]\n${trimmed}` : trimmed }],
        },
      });
      const preview = trimmed.split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 46) ?? 'Processando resposta…';
      this.pushActivity(session, {
        id: `${session.id}#out:${++session.seq}`,
        kind: isError ? 'error' : 'respond',
        icon: isError ? '⚠️' : '💬',
        text: preview,
        detail: trimmed.slice(0, 280),
        at: Date.now(),
        error: isError || undefined,
      });
    };

    const consumeEvent = (line: string) => {
      try {
        const event = JSON.parse(line);
        const id = event.thread_id ?? event.session_id;
        if ((event.type === 'thread.started' || event.type === 'init') && typeof id === 'string' && THREAD_ID.test(id)) {
          session.providerSessionId = id;
        } else if (event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
          flushOutput(event.item.text, false);
        } else if (event.type === 'message' && event.role === 'assistant' && typeof event.content === 'string') {
          flushOutput(event.content, false);
        } else if (event.type === 'error' && typeof event.message === 'string') {
          flushOutput(event.message, true);
        }
      } catch {
        flushOutput(line, false);
      }
    };
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      const lines = (stdoutBuf + chunk).split('\n');
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) consumeEvent(line);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.includes('\n') || stderrBuf.length > 600) {
        const err = stderrBuf;
        stderrBuf = '';
        flushOutput(err, true);
      }
    });

    child.on('error', (err) => {
      const msg = `Falha ao iniciar CLI: ${err.message}`;
      flushOutput(msg, true);
      session.finished = true;
      this.opts.office.setStatus(session.id, 'idle');
      log.warn(msg);
    });

    child.on('close', (code) => {
      if (stdoutBuf.trim()) consumeEvent(stdoutBuf);
      if (stderrBuf.trim()) flushOutput(stderrBuf, true);
      session.finished = true;
      const elapsed = Date.now() - turnStartedAt;
      const ok = code === 0;
      this.pushActivity(session, {
        id: `${session.id}#done:${++session.seq}`,
        kind: ok ? 'done' : 'error',
        icon: ok ? '✅' : '❌',
        text: ok ? `Concluiu em ${Math.max(1, Math.round(elapsed / 1000))}s` : `Encerrou com código ${code ?? '?'}`,
        at: Date.now(),
        durationMs: elapsed,
        error: !ok || undefined,
      });
      this.opts.office.setStatus(session.id, 'idle');
    });
  }

  private killProcessTree(child: ChildProcess): void {
    try {
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      // Processo já finalizado
    }
  }

  private buildCliCommand(input: DirectLaunchInput, resume?: string, observed = false): { command: string; args: string[]; stdin?: boolean } {
    if (input.provider === 'antigravity') {
      const attachmentsDir = join(this.baseHome, '.habblaud', 'valemind-attachments');
      mkdirSync(attachmentsDir, { recursive: true });
      const args = [
        '--prompt=' + input.prompt,
        '--output-format', 'stream-json',
        '--add-dir', input.cwd,
        '--add-dir', attachmentsDir,
      ];
      if (input.model) args.push('--model', input.model);
      if (input.effort) args.push('--effort', input.effort);
      if (!observed) args.push('--dangerously-skip-permissions');
      if (resume) args.push('--conversation', resume);
      const agy = join(process.env.LOCALAPPDATA || join(this.baseHome, 'AppData', 'Local'), 'agy', 'bin', 'agy.exe');
      return { command: process.platform === 'win32' && existsSync(agy) ? agy : 'agy', args };
    }
    if (input.provider === 'gemini') {
      const args = ['--prompt=' + input.prompt, '--output-format', 'stream-json'];
      if (input.model) args.push('-m', input.model);
      if (resume) args.push('--resume', resume);
      const gemini = process.env.APPDATA && join(process.env.APPDATA, 'npm', 'node_modules', '@google', 'gemini-cli', 'dist', 'index.js');
      return process.platform === 'win32' && gemini && existsSync(gemini)
        ? { command: process.execPath, args: [gemini, ...args] }
        : { command: 'gemini', args };
    }
    const args = ['exec'];
    if (resume) args.push('resume');
    args.push('--json');
    if (!resume) args.push('--cd', input.cwd);
    if (input.model) args.push('-m', input.model);
    if (input.effort) args.push('-c', 'model_reasoning_effort=' + input.effort);
    if (resume) args.push(resume);
    args.push('-');
    return { command: findCodexBin(process.env) ?? 'codex', args, stdin: true };
  }

  private registerAgent(input: DirectLaunchInput, mode: 'direct' | 'orca'): TrackedSession {
    mkdirSync(this.sessionsDir, { recursive: true });
    const sessionId = `vm-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const isClaudeOrGpt = /^(claude-|gpt-oss)/i.test(input.model || '');
    const account = isClaudeOrGpt ? this.claudeAccountId : this.geminiAccountId;
    const id = `${account}:${sessionId}`;
    const role = teamRole(input.project, input.prompt) ?? 'Agente';
    const firstLine = input.prompt.split(/\r?\n/)[0]?.trim() || `[VM:${input.project}:${role}]`;
    const startedAt = Date.now();
    const transcriptPath = join(this.sessionsDir, `${sessionId}.jsonl`);

    const session: TrackedSession = {
      id,
      sessionId,
      provider: input.provider,
      account,
      cwd: input.cwd,
      role,
      title: firstLine,
      model: input.model || undefined,
      transcriptPath,
      startedAt,
      mode,
      seq: 0,
      lastChunkAt: startedAt,
      stats: { toolCalls: 0, tokensIn: 0, tokensOut: 0, subagents: 0 },
    };
    this.sessions.set(id, session);

    this.opts.office.addMain({
      id,
      provider: input.provider,
      account,
      sessionId,
      cwd: input.cwd,
      role,
      startedAt,
      status: 'working',
    });
    this.opts.office.applyTranscript(id, {
      title: firstLine,
      model: input.model || input.provider,
      tasks: [],
      stats: { ...session.stats },
      firstAt: startedAt,
      lastAt: startedAt,
    });
    this.pushActivity(session, {
      id: `${id}#start:${++session.seq}`,
      kind: 'think',
      icon: mode === 'direct' ? '⚡' : '🚀',
      text: mode === 'direct' ? `Iniciando ${input.model || input.provider}…` : `Sessão aberta no Orca…`,
      detail: firstLine,
      at: startedAt,
    });
    return session;
  }

  private pushActivity(session: TrackedSession, activity: Activity): void {
    this.opts.office.addActivity(session.id, activity, true);
  }

  private writeJsonl(path: string, entry: Record<string, unknown>): void {
    try {
      appendFileSync(path, JSON.stringify(entry) + '\n', 'utf8');
    } catch {
      // ignore
    }
  }

  private checkOrcaSessions(): void {
    const now = Date.now();
    for (const s of this.sessions.values()) {
      if (s.mode === 'orca' && !s.agyConversationId && now - s.lastChunkAt > ORCA_SESSION_IDLE_MS) {
        const info = this.opts.office.get(s.id);
        if (info?.status === 'working') {
          this.opts.office.setStatus(s.id, 'idle');
        }
      }
    }
  }

  private async fetchAntigravityDaemonQuota(): Promise<DaemonQuotaSnapshot | null> {
    const daemonDirs = [
      join(this.baseHome, '.gemini', 'antigravity', 'daemon'),
      join(this.baseHome, '.gemini', 'antigravity-cli', 'daemon'),
    ];
    const hubs: Array<{ file: string; mtimeMs: number; info: DaemonHubInfo }> = [];
    for (const dir of daemonDirs) {
      if (!existsSync(dir)) continue;
      let files: string[] = [];
      try {
        files = readdirSync(dir).filter((f) => f.startsWith('hub_') && f.endsWith('.json'));
      } catch {
        continue;
      }
      for (const f of files) {
        const full = join(dir, f);
        try {
          const st = statSync(full);
          const info = JSON.parse(readFileSync(full, 'utf8')) as DaemonHubInfo;
          if (info && typeof info.httpPort === 'number' && typeof info.csrfToken === 'string') {
            hubs.push({ file: full, mtimeMs: st.mtimeMs, info });
          }
        } catch {
          // ignore
        }
      }
    }
    hubs.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const hub of hubs) {
      const headers = {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-codeium-csrf-token': hub.info.csrfToken,
      };
      try {
        const quotaRes = await fetch(
          `http://127.0.0.1:${hub.info.httpPort}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`,
          { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(2_500) },
        );
        if (!quotaRes.ok) continue;
        const quotaData = await quotaRes.json() as { response?: { groups?: QuotaGroup[] } };
        const groups = quotaData.response?.groups;
        if (!Array.isArray(groups) || !groups.length) continue;

        let name: string | undefined;
        let email: string | undefined;
        let plan = 'Google AI Pro';
        try {
          const userRes = await fetch(
            `http://127.0.0.1:${hub.info.httpPort}/exa.language_server_pb.LanguageServerService/GetUserStatus`,
            { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(2_000) },
          );
          if (userRes.ok) {
            const userData = await userRes.json() as {
              userStatus?: {
                name?: string;
                email?: string;
                userTier?: { name?: string };
                planStatus?: { planInfo?: { planName?: string } };
              };
            };
            name = userData.userStatus?.name;
            email = userData.userStatus?.email;
            plan = userData.userStatus?.userTier?.name || userData.userStatus?.planStatus?.planInfo?.planName || plan;
          }
        } catch {
          // segue mesmo se GetUserStatus falhar
        }

        const parseBucket = (b?: QuotaBucket): { remainingPct: number; resetsAt?: number } | undefined => {
          if (!b || typeof b.remainingFraction !== 'number') return undefined;
          const remainingPct = Math.max(0, Math.min(100, Math.round(b.remainingFraction * 100)));
          const parsedReset = b.resetTime ? Date.parse(b.resetTime) : undefined;
          return {
            remainingPct,
            resetsAt: parsedReset && Number.isFinite(parsedReset) ? parsedReset : undefined,
          };
        };

        const geminiGroup = groups.find((g) => /gemini/i.test(g.displayName ?? '')) ?? groups[0];
        const claudeGroup = groups.find((g) => /claude|gpt/i.test(g.displayName ?? ''));

        const g5h = parseBucket(geminiGroup?.buckets?.find((b) => b.window === '5h' || /5h/i.test(b.bucketId ?? '')));
        const gWeek = parseBucket(geminiGroup?.buckets?.find((b) => b.window === 'weekly' || /weekly/i.test(b.bucketId ?? '')));
        const c5h = parseBucket(claudeGroup?.buckets?.find((b) => b.window === '5h' || /5h/i.test(b.bucketId ?? '')));
        const cWeek = parseBucket(claudeGroup?.buckets?.find((b) => b.window === 'weekly' || /weekly/i.test(b.bucketId ?? '')));

        const snap: DaemonQuotaSnapshot = {
          fetchedAt: Date.now(),
          name,
          email,
          plan,
          gemini5h: g5h,
          geminiWeekly: gWeek,
          claude5h: c5h,
          claudeWeekly: cWeek,
        };
        try {
          writeFileSync(this.quotaCacheFile, JSON.stringify(snap, null, 2), 'utf8');
        } catch {
          // ignore
        }
        return snap;
      } catch {
        continue;
      }
    }
    return null;
  }

  private readCachedDaemonQuota(): DaemonQuotaSnapshot | null {
    if (!existsSync(this.quotaCacheFile)) return null;
    try {
      return JSON.parse(readFileSync(this.quotaCacheFile, 'utf8')) as DaemonQuotaSnapshot;
    } catch {
      return null;
    }
  }

  private applyDaemonQuota(snap: DaemonQuotaSnapshot): void {
    this.registerAntigravityAccounts(snap.email, snap.plan || 'Google AI Pro');

    if (snap.gemini5h || snap.geminiWeekly) {
      const geminiUsage: AccountUsage = {
        source: 'orca',
        fetchedAt: snap.fetchedAt,
        noQuota: snap.gemini5h?.remainingPct === 0 || snap.geminiWeekly?.remainingPct === 0 ? true : undefined,
        fiveHour: snap.gemini5h
          ? { utilization: 100 - snap.gemini5h.remainingPct, resetsAt: snap.gemini5h.resetsAt }
          : undefined,
        sevenDay: snap.geminiWeekly
          ? { utilization: 100 - snap.geminiWeekly.remainingPct, resetsAt: snap.geminiWeekly.resetsAt }
          : undefined,
        sevenDayOpus: snap.claudeWeekly
          ? { utilization: 100 - snap.claudeWeekly.remainingPct, resetsAt: snap.claudeWeekly.resetsAt }
          : undefined,
      };
      this.opts.accounts.setUsage(this.geminiAccountId, geminiUsage);
    }

    const rem5h = snap.gemini5h?.remainingPct;
    const remWeek = snap.geminiWeekly?.remainingPct;
    this.lastQuotas.antigravity = {
      provider: 'antigravity',
      account: snap.email,
      plan: snap.plan || 'Google AI Pro',
      remaining5h: rem5h,
      remainingWeekly: remWeek,
      resetsAt5h: snap.gemini5h?.resetsAt ? new Date(snap.gemini5h.resetsAt).toISOString() : undefined,
      exhausted: rem5h === 0 || remWeek === 0,
    };
  }

  private async pollQuotas(): Promise<void> {
    const live = await this.fetchAntigravityDaemonQuota();
    if (live) {
      this.applyDaemonQuota(live);
    } else {
      const cached = this.readCachedDaemonQuota();
      if (cached) this.applyDaemonQuota(cached);
    }

    const command = process.env.ORCA_BIN || process.env.ORCA_CLI_COMMAND ||
      (process.platform === 'linux' ? 'orca-ide' : 'orca');
    try {
      const { stdout } = await exec(command, ['account', 'list', '--environment', 'local', '--json'], {
        timeout: 6_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      const parsed = JSON.parse(stdout.replace(/^\uFEFF/, '')) as { ok?: boolean; data?: unknown };
      if (parsed.ok) {
        const orcaQuotas = parseOrcaAccountQuotas(parsed.data);
        if (orcaQuotas.codex) this.lastQuotas.codex = orcaQuotas.codex;
        if (!live && orcaQuotas.antigravity) this.lastQuotas.antigravity = orcaQuotas.antigravity;
      }
    } catch {
      // Orca fechado
    }
  }
}

export function parseOrcaAccountQuotas(data: unknown): Partial<Record<DispatchProvider, ProviderQuotaInfo>> {
  const result: Partial<Record<DispatchProvider, ProviderQuotaInfo>> = {};
  const list = Array.isArray(data)
    ? data
    : Array.isArray((data as { accounts?: unknown[] } | null)?.accounts)
      ? (data as { accounts: unknown[] }).accounts
      : [];

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const rawProvider = String(item.provider ?? item.agent ?? item.kind ?? '').toLowerCase();
    const provider: DispatchProvider | null = rawProvider.includes('codex')
      ? 'codex'
      : rawProvider.includes('antigravity') || rawProvider.includes('google')
        ? 'antigravity'
        : rawProvider.includes('gemini')
          ? 'gemini'
          : null;
    if (!provider) continue;

    const quota = (item.quota ?? item.usage ?? item.limits ?? {}) as Record<string, unknown>;
    const num = (v: unknown): number | undefined =>
      (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : undefined);
    const remaining5h = num(quota.remaining5h ?? quota.fiveHourRemaining ?? quota.primaryRemaining ??
      (typeof quota.used5h === 'number' ? 100 - quota.used5h : undefined) ??
      (typeof quota.fiveHourUsed === 'number' ? 100 - quota.fiveHourUsed : undefined));
    const remainingWeekly = num(quota.remainingWeekly ?? quota.weeklyRemaining ?? quota.secondaryRemaining ??
      (typeof quota.usedWeekly === 'number' ? 100 - quota.usedWeekly : undefined) ??
      (typeof quota.weeklyUsed === 'number' ? 100 - quota.weeklyUsed : undefined));

    const exhausted = Boolean(quota.exhausted || item.exhausted || remaining5h === 0 || remainingWeekly === 0);
    const existing = result[provider];
    if (!existing || (existing.exhausted && !exhausted)) {
      result[provider] = {
        provider,
        account: typeof item.email === 'string' ? item.email : typeof item.label === 'string' ? item.label : typeof item.name === 'string' ? item.name : undefined,
        plan: typeof item.plan === 'string' ? item.plan : undefined,
        remaining5h,
        remainingWeekly,
        resetsAt5h: typeof quota.resetsAt5h === 'string' ? quota.resetsAt5h : undefined,
        exhausted,
      };
    }
  }
  return result;
}
