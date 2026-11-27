import type { DispatchEngineConfig } from './valemind-dispatch';

export type ValeMindProjectCategory = 'active' | 'lab';

export interface ValeMindProjectDoc {
  label: string;
  path: string;
}

export interface ValeMindAgentSpec {
  name: string;
  description: string;
  mediaFocus: string;
  tier?: 'standard' | 'economy';
  defaultEngine?: DispatchEngineConfig;
}

export interface ValeMindProject {
  id: string;
  name: string;
  category: ValeMindProjectCategory;
  /** Caminho absoluto opcional da pasta local do projeto (sobrescreve defaultDesktopFolder). */
  folder?: string;
  /** Nome padrão da pasta na Área de Trabalho (portátil entre máquinas via GitHub). */
  defaultDesktopFolder?: string;
  builtin?: boolean;
  /** Contexto geral compartilhado com os agentes do projeto (salvo no Git). */
  context?: string;
  /** Contratos e documentação vinculados ao projeto (salvos no Git). */
  docs?: ValeMindProjectDoc[];
  /** Agentes (papéis, contexto e motor padrão) do projeto (salvos no Git). */
  agents?: ValeMindAgentSpec[];
}

export const initialProjects: readonly ValeMindProject[] = [
  { id: 'erp-kellynha', name: 'ERP Kellynha', category: 'active', defaultDesktopFolder: 'kellynha-PI', builtin: true },
  { id: 'real-mercado', name: 'Real Mercado', category: 'active', defaultDesktopFolder: 'RealMercadoWebAPP', builtin: true },
  { id: 'vale-mind', name: 'Vale Mind', category: 'active', defaultDesktopFolder: 'valemind', builtin: true },
];

export interface ValeMindResident {
  id: string;
  name: string;
  look: 'f' | 'm';
  role: string;
  roomId: string;
  title?: string;
  icon?: string;
  seed?: number;
}

export const VALEMIND_INTERN_ROOM = { id: 'estagiarios', name: 'Sala de Estagiários' } as const;

export const VALEMIND_RESIDENTS: readonly ValeMindResident[] = [
  {
    id: 'resident:brian',
    name: 'Brian Behaga',
    look: 'm',
    role: 'Gerente de Estratégia',
    roomId: 'vale-mind',
    title: 'Gerente de Estratégia · Vale Mind',
    icon: '🧭',
  },
  {
    id: 'resident:fabio',
    name: 'Fábio TheBIG',
    look: 'm',
    role: 'Gerente de Desenvolvimento',
    roomId: 'vale-mind',
    title: 'Gerente de Desenvolvimento · Vale Mind',
    icon: '💻',
  },
];

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function slugifyProjectId(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'projeto';
}

export function projectForPath(path: string, customProjects: readonly ValeMindProject[] = []): ValeMindProject | undefined {
  const target = normPath(path);
  for (const project of customProjects) {
    if (project.folder) {
      const pf = normPath(project.folder);
      if (target === pf || target.startsWith(pf + '/')) return project;
    }
  }
  const segments = target.split('/').filter(Boolean);
  const all = [...customProjects, ...initialProjects.filter((p) => !customProjects.some((c) => c.id === p.id))];
  return all.find((project) =>
    segments.some((segment) =>
      segment.replace(/[^a-z0-9]/g, '').startsWith(project.id.replaceAll('-', '')) ||
      (project.id === 'erp-kellynha' && segment.includes('kellynha')),
    ),
  );
}

export function teamRole(projectId: string, title?: string): string | undefined {
  const match = title?.match(/^\[VM:([^:\]]+):([^\]]+)\]/);
  return match?.[1] === projectId ? match[2]?.trim() : undefined;
}
