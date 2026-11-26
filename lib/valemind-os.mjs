import { randomUUID } from 'node:crypto';

export const osOrigin = 'https://valemind-os.vercel.app';
const ttl = 8 * 60 * 60 * 1000;
const cookieName = 'valemind_os_local';

const error = (message, status) => Object.assign(new Error(message), { status });
const field = (value, size) => typeof value === 'string' ? value.trim().slice(0, size) : '';

export function sessionCookie(id = '') {
  return cookieName + '=' + id + '; Path=/api/valemind-os; HttpOnly; SameSite=Strict; Max-Age=' + (id ? ttl / 1000 : 0);
}

export function sessionId(header = '') {
  const value = header.split(';').map(item => item.trim()).find(item => item.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  return /^[a-f0-9-]{36}$/i.test(value ?? '') ? value : '';
}

function applyCookies(cookies, headers) {
  for (const line of headers.getSetCookie()) {
    const pair = line.split(';', 1)[0];
    const delimiter = pair.indexOf('=');
    if (delimiter < 1) continue;
    const name = pair.slice(0, delimiter);
    const value = pair.slice(delimiter + 1);
    if (!value || /;\s*max-age=0(?:;|$)/i.test(line)) cookies.delete(name);
    else cookies.set(name, value);
  }
}

function taskList(payload) {
  if (!Array.isArray(payload?.tasks)) throw error('O ValeMind OS retornou um formato de tarefas diferente.', 502);
  return payload.tasks.flatMap(task => {
    const id = field(task?.id, 140);
    const title = field(task?.title, 220);
    if (!id || !title) return [];
    return [{
      id, title,
      description: field(task.description, 2400),
      status: field(task.status, 40),
      priority: field(task.priority, 40),
      dueDate: field(task.dueDate, 40),
      projectName: field(task.project?.name ?? task.projectName, 140),
      url: osOrigin + '/tarefas?q=' + encodeURIComponent(title)
    }];
  }).slice(0, 150);
}

export function createValeMindOs({ request = fetch, now = Date.now } = {}) {
  const sessions = new Map();

  function get(id) {
    const session = sessions.get(id);
    if (!session || session.expiresAt <= now()) {
      sessions.delete(id);
      return null;
    }
    return session;
  }

  async function fetchOs(route, options) {
    try {
      return await request(osOrigin + route, {
        ...options, redirect: 'manual', signal: AbortSignal.timeout(12_000)
      });
    } catch {
      throw error('Não foi possível conectar ao ValeMind OS. Tente atualizar em instantes.', 502);
    }
  }

  async function loadTasks(session) {
    const cookie = [...session.cookies].map(([name, value]) => name + '=' + value).join('; ');
    const response = await fetchOs('/api/tasks', { headers: { Accept: 'application/json', Cookie: cookie } });
    if ([401, 403].includes(response.status) || response.status >= 300 && response.status < 400) {
      throw error('A sessão do ValeMind OS expirou. Conecte novamente.', 401);
    }
    if (!response.ok) throw error('O ValeMind OS não conseguiu retornar as tarefas agora.', 502);
    applyCookies(session.cookies, response.headers);
    const payload = await response.json().catch(() => null);
    return taskList(payload);
  }

  async function connect({ email, password }) {
    email = field(email, 254);
    if (!email.includes('@') || typeof password !== 'string' || !password || password.length > 256) {
      throw error('Preencha o e-mail e a senha do ValeMind OS.', 400);
    }
    const response = await fetchOs('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, password })
    });
    if ([400, 401, 403].includes(response.status)) throw error('O ValeMind OS recusou o acesso. Verifique suas credenciais.', 401);
    if (!response.ok) throw error('O ValeMind OS não aceitou a conexão agora.', 502);
    const session = { cookies: new Map(), expiresAt: now() + ttl };
    applyCookies(session.cookies, response.headers);
    if (!session.cookies.size) throw error('O ValeMind OS não retornou uma sessão.', 502);
    const tasks = await loadTasks(session);
    for (const id of sessions.keys()) get(id);
    if (sessions.size >= 12) sessions.delete(sessions.keys().next().value);
    const id = randomUUID();
    sessions.set(id, session);
    return { id, tasks };
  }

  async function tasks(id) {
    const session = get(id);
    if (!session) throw error('Conecte sua conta do ValeMind OS para ver as tarefas.', 401);
    try {
      return await loadTasks(session);
    } catch (failure) {
      if (failure.status === 401) sessions.delete(id);
      throw failure;
    }
  }

  return { connect, tasks, connected: id => Boolean(get(id)), disconnect: id => sessions.delete(id) };
}
