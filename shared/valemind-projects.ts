export const initialProjects = [
  { id: 'erp-kellynha', name: 'ERP Kellynha', category: 'active' },
  { id: 'real-mercado', name: 'Real Mercado', category: 'active' },
  { id: 'vale-mind', name: 'Vale Mind', category: 'active' },
] as const;

export function projectForPath(path: string) {
  const segments = path.toLowerCase().split(/[/\\]+/);
  return initialProjects.find(project => segments.some(segment =>
    segment.replace(/[^a-z0-9]/g, '').startsWith(project.id.replaceAll('-', '')) ||
    (project.id === 'erp-kellynha' && segment.includes('kellynha'))
  ));
}

export function teamRole(projectId: string, title?: string): string | undefined {
  const match = title?.match(/^\[VM:([^:\]]+):([^\]]+)\]/);
  return match?.[1] === projectId ? match[2]?.trim() : undefined;
}
