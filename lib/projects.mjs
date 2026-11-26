import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';

export const projectCategories = {
  active: { id: 'active', name: 'Portfólio Ativo', badge: 'Em Operação', description: 'Produtos consolidados, sistemas em produção e contratos ativos da ValeMind.' },
  lab: { id: 'lab', name: 'Laboratório', badge: 'Descoberta & P&D', description: 'Prévias comerciais, propostas em validação, protótipos e novas oportunidades.' }
};

export const deliverableVaults = {
  design_marketing: { id: 'design_marketing', name: 'Prévias de Design & Marketing', badge: 'Design & Growth' },
  legal_contracts: { id: 'legal_contracts', name: 'Contratos & Jurídico', badge: 'Jurídico & LGPD' },
  tech_docs: { id: 'tech_docs', name: 'Documentação Técnica & Contábil', badge: 'Engenharia & Gestão' }
};

const cleanSlug = value => String(value ?? '')
  .normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'geral';

async function existingDir(candidate) {
  if (!candidate) return '';
  try {
    const info = await stat(candidate);
    return info.isDirectory() ? candidate : '';
  } catch {
    return '';
  }
}

export function classifyVault(role = '', savedFiles = [], summary = '', title = '') {
  const joined = [role, ...savedFiles, summary, title].join(' ').toLowerCase();
  if (role === 'legal' || /\b(contrato|minuta|nda|confidencialidade|lgpd|juridic|clausula|aditivo|termo-de-uso)\b/.test(joined)) {
    return 'legal_contracts';
  }
  if (
    role === 'marketing' ||
    savedFiles.some(f => /\.(html|png|jpe?g|webp|svg)$/i.test(f) || /previa|preview|vitrine|campanha|design|instagram|post/i.test(f)) ||
    /\b(previa|preview|vitrine|instagram|campanha|identidade visual|layout)\b/.test(joined)
  ) {
    return 'design_marketing';
  }
  return 'tech_docs';
}

async function buildSeedProjects() {
  const home = homedir();
  const desktop = path.join(home, 'Desktop');
  const docs = path.join(home, 'Documents');

  const candidates = [
    {
      id: 'valemind-institucional',
      name: 'ValeMind Institucional',
      category: 'active',
      summary: 'Site oficial valemind.tech, posicionamento comercial e captação de projetos sob medida.',
      repoCandidate: path.join(desktop, 'valeMind'),
      externalUrl: 'https://valemind.tech/',
      tags: ['Web', 'Institucional', 'SEO']
    },
    {
      id: 'kellynha-erp',
      name: 'Kellynha · ERP & Produção',
      category: 'active',
      summary: 'Gestão interna de estoque, facções de costura, ordens de corte e operação têxtil.',
      repoCandidate: path.join(docs, 'kellynha-APP'),
      externalUrl: 'https://www.kellynha.com.br/',
      tags: ['ERP', 'Indústria', 'Full-Stack']
    },
    {
      id: 'real-mercado',
      name: 'Real Mercado',
      category: 'active',
      summary: 'Experiência digital de varejo com foco em vitrine responsiva, performance mobile e conversão.',
      repoCandidate: path.join(desktop, 'realMercado'),
      externalUrl: '',
      tags: ['Varejo', 'Frontend', 'Mobile']
    },
    {
      id: 'gestor-de-obra',
      name: 'Gestor de Obra',
      category: 'active',
      summary: 'Plataforma sob medida para acompanhamento físico-financeiro, etapas e suprimentos de obras.',
      repoCandidate: path.join(desktop, 'gestor-de-Obra'),
      externalUrl: '',
      tags: ['SaaS', 'Gestão', 'Node.js']
    },
    {
      id: 'valebot-ai',
      name: 'ValeBot AI',
      category: 'active',
      summary: 'Assistente inteligente integrado ao WhatsApp para triagem automática e atendimento 24/7.',
      repoCandidate: '',
      externalUrl: 'https://valemind.tech/projetos/',
      tags: ['IA', 'WhatsApp API', 'Python']
    },
    {
      id: 'gestorweb-autosync',
      name: 'GestorWeb & AutoSync',
      category: 'active',
      summary: 'Painel administrativo centralizado e motor de integração de formulários, banco e alertas.',
      repoCandidate: '',
      externalUrl: 'https://valemind.tech/projetos/',
      tags: ['Next.js', 'Prisma', 'PostgreSQL']
    },
    {
      id: 'kellynha-vitrine',
      name: 'Kellynha · Vitrine & Instagram',
      category: 'lab',
      summary: 'Diagnóstico de marca, prévias de refatoração do site institucional e linha editorial @kellynhaconf.',
      repoCandidate: path.join(docs, 'FrontEndKell'),
      externalUrl: 'https://www.instagram.com/kellynhaconf/',
      tags: ['Prévias', 'Marketing', 'Redesign']
    },
    {
      id: 'game-vitoria',
      name: 'Game Vitória',
      category: 'lab',
      summary: 'Hub de jogos educativos interativos na web (Bio Runner, Eco Tactics, Frações e História).',
      repoCandidate: path.join(desktop, 'gameVitoria'),
      externalUrl: '',
      tags: ['EdTech', 'Games', 'HTML5']
    },
    {
      id: 'prototipo-pi-front',
      name: 'Protótipo PI Front',
      category: 'lab',
      summary: 'Ambiente de experimentação de interfaces, fluxos visuais e validação com stakeholders.',
      repoCandidate: path.join(desktop, 'prototipo-PI-Front'),
      externalUrl: '',
      tags: ['UI/UX', 'Protótipo', 'Frontend']
    }
  ];

  const now = Date.now();
  return Promise.all(candidates.map(async (item, index) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    summary: item.summary,
    repoPath: await existingDir(item.repoCandidate),
    externalUrl: item.externalUrl,
    tags: item.tags,
    createdAt: now - (candidates.length - index) * 1000,
    updatedAt: now
  })));
}

async function seedLegalContracts(docsDir) {
  const targetDir = path.join(docsDir, 'valemind-institucional');
  await mkdir(targetDir, { recursive: true });
  const now = Date.now();
  const templates = [
    {
      id: 'contrato-base-software-valemind',
      role: 'legal',
      roleName: 'Jurídico · Minuta Padrão',
      vault: 'legal_contracts',
      missionTitle: 'Acervo Jurídico Permanente · ValeMind',
      projectId: 'valemind-institucional',
      projectName: 'ValeMind Institucional',
      summary: 'Minuta-base de Contrato de Prestação de Serviços de Desenvolvimento de Software Sob Medida, com cláusulas de escopo por entregas, propriedade intelectual, SLA e foro.',
      markdown: [
        '# Minuta · Contrato de Desenvolvimento de Software Sob Medida',
        '',
        '> **Aviso informativo:** Modelo institucional de referência da ValeMind para adaptação ao escopo específico de cada cliente e revisão jurídica final.',
        '',
        '## 1. Partes Contratantes',
        '- **CONTRATADA:** **VALEMIND SOLUÇÕES EM SOFTWARE**, especializada em engenharia de software, automações e inteligência artificial.',
        '- **CONTRATANTE:** `[Razão Social / Nome do Cliente]`, inscrita no CNPJ/CPF sob nº `[00.000.000/0001-00]`, com sede em `[Endereço Completo]`.',
        '',
        '## 2. Objeto do Contrato',
        'O presente instrumento tem por objeto o planejamento, arquitetura, desenvolvimento e homologação de solução digital sob medida conforme **Anexo I — Especificação de Escopo e Critérios de Aceite**.',
        '',
        '## 3. Metodologia de Entregas e Aprovação de Prévias',
        '1. **Etapa de Descoberta & Prévias Visuais:** Apresentação de protótipo navegável e arquitetura para validação formal da CONTRATANTE.',
        '2. **Ciclos de Desenvolvimento:** Execução incremental mediante aprovação das prévias.',
        '3. **Homologação (Aceite Técnico):** Prazo de 5 (cinco) dias úteis após cada entrega para validação ou apontamento objetivo de ajustes dentro do escopo contratado.',
        '',
        '## 4. Valores e Condições Comerciais',
        '- **Investimento Total:** `R$ [Valor]` divididos conforme marcos de entrega (`[Ex.: 30% assinatura · 40% homologação · 30% entrada em produção]`).',
        '- Alterações fora do escopo aprovado no Anexo I serão orçadas mediante Termo Aditivo.',
        '',
        '## 5. Propriedade Intelectual e Código-Fonte',
        'Após a quitação integral dos valores contratados, a titularidade patrimonial sobre as customizações específicas desenvolvidas sob encomenda é transferida à CONTRATANTE, preservando-se bibliotecas e componentes reutilizáveis pré-existentes da CONTRATADA.',
        '',
        '## 6. Confidencialidade e Proteção de Dados (Lei nº 13.709/2018 — LGPD)',
        'As partes comprometem-se a manter sigilo sobre credenciais, regras de negócio e bases de dados, tratando dados pessoais estritamente para execução do objeto contratual e adotando controles técnicos de segurança.',
        '',
        '## 7. Vigência, Rescisão e Foro',
        'Vigência pelo prazo do cronograma do Anexo I, elegendo-se o foro da comarca de domicílio da CONTRATADA para dirimir eventuais controvérsias.'
      ].join('\n')
    },
    {
      id: 'contrato-base-nda-lgpd-valemind',
      role: 'legal',
      roleName: 'Jurídico · NDA & LGPD',
      vault: 'legal_contracts',
      missionTitle: 'Acervo Jurídico Permanente · ValeMind',
      projectId: 'valemind-institucional',
      projectName: 'ValeMind Institucional',
      summary: 'Acordo de Confidencialidade (NDA) bilateral para fase de Laboratório / diagnóstico comercial e Termo de Tratamento de Dados (LGPD).',
      markdown: [
        '# Acordo de Confidencialidade (NDA) & Conformidade LGPD',
        '',
        '> **Uso recomendado:** Fase de **Laboratório** (diagnósticos técnicos, acesso a repositórios GitHub, APIs e métricas antes do fechamento do projeto).',
        '',
        '## 1. Finalidade',
        'Proteger informações técnicas, comerciais, códigos-fonte, chaves de API e métricas compartilhadas entre **ValeMind** e **`[Empresa Parceira]`** durante a avaliação técnica e elaboração de proposta/prévias.',
        '',
        '## 2. Informações Confidenciais Abrangidas',
        '- Repositórios privados, arquiteturas de banco de dados, fluxos de automação e prompts internos.',
        '- Listas de clientes, políticas comerciais, custos operacionais e estratégias de marketing.',
        '',
        '## 3. Obrigações de Segurança e Descarte',
        '1. Acesso restrito exclusivamente aos profissionais alocados na análise.',
        '2. Proibição de publicação ou compartilhamento externo sem autorização expressa.',
        '3. Revogação imediata de tokens/credenciais temporárias após conclusão da etapa de diagnóstico.',
        '',
        '## 4. Prazo de Sigilo',
        'As obrigações de confidencialidade permanecem válidas durante toda a negociação e pelo período adicional de **36 (trinta e seis) meses** após o encerramento das tratativas.'
      ].join('\n')
    }
  ];

  const entries = [];
  for (const [i, tpl] of templates.entries()) {
    const docPath = path.join(targetDir, `${tpl.id}.md`);
    await writeFile(docPath, tpl.markdown, 'utf8');
    entries.push({
      id: tpl.id,
      missionId: 'seed-legal',
      missionTitle: tpl.missionTitle,
      jobId: tpl.id,
      role: tpl.role,
      roleName: tpl.roleName,
      vault: tpl.vault,
      intern: false,
      model: 'Acervo ValeMind',
      status: 'done',
      projectId: tpl.projectId,
      projectName: tpl.projectName,
      summary: tpl.summary,
      evidence: ['Modelo institucional base pronto para uso ou customização pelo setor Jurídico.'],
      savedFiles: [],
      deliverablesDir: null,
      docPath,
      createdAt: now - (templates.length - i) * 500
    });
  }
  return entries;
}

async function copyDeliverables(sourceDir, destDir, depth = 0, selective = false) {
  if (depth > 3) return [];
  const copied = [];
  let items = [];
  try {
    items = await readdir(sourceDir, { withFileTypes: true });
  } catch {
    return copied;
  }
  const skipDirs = new Set(['.git', 'node_modules', 'dist', '.sea', 'anexos', '.next', 'coverage', 'build']);
  const allowedExt = new Set(['.md', '.txt', '.html', '.css', '.js', '.mjs', '.json', '.csv', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.pdf']);
  const relevantName = /^(preview|previa|marketing|contrato|minuta|juridic|lgpd|diagnostico|relatorio|proposta|campanha|vitrine)/i;

  for (const entry of items) {
    if (entry.name === '.turno-zero-result.json' || entry.name.startsWith('.git')) continue;
    const srcPath = path.join(sourceDir, entry.name);
    const dstPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      if (selective && depth === 0 && !relevantName.test(entry.name) && entry.name !== 'docs') continue;
      const nested = await copyDeliverables(srcPath, dstPath, depth + 1, false);
      copied.push(...nested.map(rel => path.posix.join(entry.name, rel.replaceAll('\\', '/'))));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!allowedExt.has(ext)) continue;
      if (selective && depth === 0 && !relevantName.test(entry.name)) continue;
      try {
        const info = await stat(srcPath);
        if (info.size > 10 * 1024 * 1024) continue;
        await mkdir(path.dirname(dstPath), { recursive: true });
        await copyFile(srcPath, dstPath);
        copied.push(entry.name);
      } catch { /* ignore unreadable temp file */ }
    }
  }
  return copied;
}

function enrichDocEntry(entry) {
  const savedFiles = (entry.savedFiles ?? []).map(f => f.replaceAll('\\', '/'));
  const vault = entry.vault || classifyVault(entry.role, savedFiles, entry.summary, entry.roleName);
  const previewFile = savedFiles.find(f => /\.html$/i.test(f)) ||
    savedFiles.find(f => /\.(png|jpe?g|webp|svg)$/i.test(f)) ||
    savedFiles.find(f => /\.md$/i.test(f)) || null;
  const files = savedFiles.map(rel => ({
    path: rel,
    name: rel.split('/').at(-1),
    isHtml: /\.html$/i.test(rel),
    isImage: /\.(png|jpe?g|webp|svg|gif)$/i.test(rel),
    isMarkdown: /\.md$/i.test(rel),
    isPdf: /\.pdf$/i.test(rel),
    url: `/api/deliverables/${encodeURIComponent(entry.id)}/${rel.split('/').map(encodeURIComponent).join('/')}`
  }));
  return {
    ...entry,
    vault,
    vaultName: deliverableVaults[vault]?.name ?? 'Documentação',
    savedFiles,
    files,
    previewUrl: previewFile
      ? `/api/deliverables/${encodeURIComponent(entry.id)}/${previewFile.split('/').map(encodeURIComponent).join('/')}`
      : null,
    hasHtmlPreview: files.some(f => f.isHtml)
  };
}

export async function createProjectStore({ directory, seedDefaults = true }) {
  const projectsFile = path.join(directory, 'projects.json');
  const docsDir = path.join(directory, 'documentacao');
  const docsIndexFile = path.join(docsDir, 'index.json');

  let projects = [];
  let docsIndex = [];

  try {
    const raw = JSON.parse(await readFile(projectsFile, 'utf8'));
    if (Array.isArray(raw)) projects = raw;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (seedDefaults) {
      projects = await buildSeedProjects();
      await mkdir(directory, { recursive: true });
      await writeFile(projectsFile, JSON.stringify(projects, null, 2), 'utf8');
    }
  }

  try {
    const rawDocs = JSON.parse(await readFile(docsIndexFile, 'utf8'));
    if (Array.isArray(rawDocs)) docsIndex = rawDocs;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (seedDefaults) {
      docsIndex = await seedLegalContracts(docsDir);
      await mkdir(docsDir, { recursive: true });
      await writeFile(docsIndexFile, JSON.stringify(docsIndex, null, 2), 'utf8');
    }
  }

  let writeLock = Promise.resolve();
  function persist(targetFile, data) {
    const payload = JSON.stringify(data, null, 2);
    writeLock = writeLock.catch(() => {}).then(async () => {
      await mkdir(path.dirname(targetFile), { recursive: true });
      await writeFile(targetFile + '.next', payload, 'utf8');
      await rename(targetFile + '.next', targetFile);
    });
    return writeLock;
  }

  function matchProject(prompt = '', projectId = '', workspaceHint = '') {
    if (projectId) {
      const exact = projects.find(item => item.id === projectId);
      if (exact) return exact;
    }
    if (workspaceHint) {
      const normHint = workspaceHint.replaceAll('\\', '/').toLowerCase();
      const byPath = projects.find(item => item.repoPath && item.repoPath.replaceAll('\\', '/').toLowerCase() === normHint);
      if (byPath) return byPath;
    }
    const text = cleanSlug(prompt).replaceAll('-', '');
    if (text.includes('kellynha') && (text.includes('vitrine') || text.includes('instagram') || text.includes('previa') || text.includes('marketing'))) {
      const vitrine = projects.find(p => p.id === 'kellynha-vitrine');
      if (vitrine) return vitrine;
    }
    let best = null;
    let bestScore = 0;
    for (const project of projects) {
      const candidates = [
        project.name,
        project.id,
        project.repoPath ? path.basename(project.repoPath) : ''
      ].filter(Boolean);
      for (const label of candidates) {
        const token = cleanSlug(label).replaceAll('-', '');
        if (token.length >= 4 && text.includes(token) && token.length > bestScore) {
          best = project;
          bestScore = token.length;
        }
      }
    }
    return best;
  }

  function list() {
    const enrichedDocs = docsIndex.map(enrichDocEntry);
    return projects.map(project => {
      const projectDocs = enrichedDocs.filter(doc => doc.projectId === project.id);
      return {
        ...project,
        docCount: projectDocs.length,
        designCount: projectDocs.filter(d => d.vault === 'design_marketing').length,
        legalCount: projectDocs.filter(d => d.vault === 'legal_contracts').length,
        recentDocs: projectDocs.slice(0, 8)
      };
    });
  }

  async function upsert(input = {}) {
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 90) : '';
    if (!name) throw Object.assign(new Error('Informe o nome do projeto.'), { status: 400 });
    const category = Object.hasOwn(projectCategories, input.category) ? input.category : 'lab';
    const summary = typeof input.summary === 'string' ? input.summary.trim().slice(0, 500) : '';
    const repoPath = typeof input.repoPath === 'string' ? input.repoPath.trim().slice(0, 500) : '';
    const externalUrl = typeof input.externalUrl === 'string' ? input.externalUrl.trim().slice(0, 500) : '';
    const rawTags = Array.isArray(input.tags)
      ? input.tags
      : typeof input.tags === 'string' ? input.tags.split(',') : [];
    const tags = rawTags.map(tag => String(tag).trim().slice(0, 32)).filter(Boolean).slice(0, 6);

    const now = Date.now();
    const existingIndex = input.id ? projects.findIndex(item => item.id === input.id) : -1;
    if (existingIndex >= 0) {
      projects[existingIndex] = {
        ...projects[existingIndex],
        name, category, summary, repoPath, externalUrl, tags, updatedAt: now
      };
      await persist(projectsFile, projects);
      return projects[existingIndex];
    }
    const baseId = cleanSlug(name).slice(0, 42);
    const id = projects.some(item => item.id === baseId) ? `${baseId}-${randomUUID().slice(0, 6)}` : baseId;
    const created = { id, name, category, summary, repoPath, externalUrl, tags, createdAt: now, updatedAt: now };
    projects.unshift(created);
    await persist(projectsFile, projects);
    return created;
  }

  async function setCategory(id, category) {
    if (!Object.hasOwn(projectCategories, category)) {
      throw Object.assign(new Error('Categoria inválida.'), { status: 400 });
    }
    const project = projects.find(item => item.id === id);
    if (!project) throw Object.assign(new Error('Projeto não encontrado.'), { status: 404 });
    project.category = category;
    project.updatedAt = Date.now();
    await persist(projectsFile, projects);
    return project;
  }

  async function remove(id) {
    const index = projects.findIndex(item => item.id === id);
    if (index < 0) throw Object.assign(new Error('Projeto não encontrado.'), { status: 404 });
    projects.splice(index, 1);
    await persist(projectsFile, projects);
  }

  async function archiveInternDoc({ mission, job, preserveFiles = false }) {
    const existing = docsIndex.find(item => item.jobId === job.nameInOrca && item.missionId === mission.id);
    if (existing) return enrichDocEntry(existing);

    const project = matchProject(mission.prompt, mission.projectId, mission.workspaceHint);
    const projectSlug = project ? project.id : 'geral';
    const docId = `${new Date().toISOString().slice(0, 10)}-${cleanSlug(job.name).slice(0, 24)}-${randomUUID().slice(0, 6)}`;
    const projectDocDir = path.join(docsDir, projectSlug);
    await mkdir(projectDocDir, { recursive: true });

    let savedFiles = [];
    let deliverablesDir = '';
    if (job.path) {
      deliverablesDir = path.join(projectDocDir, 'entregas', docId);
      savedFiles = await copyDeliverables(job.path, deliverablesDir, 0, !preserveFiles);
    }

    const isIntern = job.role !== 'planning';
    const workerLabel = isIntern ? `Estagiário Temporário (${job.name})` : `Orquestrador Fixo (${job.name})`;
    const summaryText = job.result?.summary || job.detail || 'Entrega registrada com arquivos preservados no acervo.';
    const evidenceList = Array.isArray(job.result?.evidence) ? job.result.evidence : [];
    const vault = classifyVault(job.role, savedFiles, summaryText, job.name);

    let extraMarkdown = '';
    const primaryMd = savedFiles.find(f => /\.md$/i.test(f) && !/^readme\.md$/i.test(path.basename(f)));
    if (primaryMd && deliverablesDir) {
      try {
        const mdBody = await readFile(path.join(deliverablesDir, primaryMd), 'utf8');
        if (mdBody.trim()) {
          extraMarkdown = `\n## Conteúdo Integral (${primaryMd})\n\n${mdBody.trim()}`;
        }
      } catch { /* ignore */ }
    }

    const markdown = [
      `# ${job.name} · ${project ? project.name : mission.title}`,
      '',
      `- **Data:** ${new Date(job.finishedAt || Date.now()).toLocaleString('pt-BR')}`,
      `- **Setor / Acervo:** ${deliverableVaults[vault]?.name ?? vault}`,
      `- **Projeto:** ${project ? `${project.name} (${projectCategories[project.category]?.name ?? project.category})` : 'Operação Geral ValeMind'}`,
      `- **Demanda:** ${mission.title}`,
      `- **Responsável:** ${workerLabel}`,
      `- **Modelo / Provedor:** ${job.model || job.provider}`,
      isIntern ? `- **Ciclo do Agente:** Estagiário dispensado após arquivamento no acervo.` : '',
      '',
      '## Resumo Executivo',
      '',
      summaryText,
      '',
      evidenceList.length ? '## Evidências e Fontes\n\n' + evidenceList.map(item => `- ${item}`).join('\n') : '',
      savedFiles.length ? '## Arquivos e Prévias Disponíveis no Jogo\n\n' + savedFiles.map(file => `- \`${file}\``).join('\n') : '',
      extraMarkdown
    ].filter(Boolean).join('\n');

    const docPath = path.join(projectDocDir, `${docId}.md`);
    await writeFile(docPath, markdown, 'utf8');

    const entry = {
      id: docId,
      missionId: mission.id,
      missionTitle: mission.title,
      jobId: job.nameInOrca,
      role: job.role,
      roleName: job.name,
      vault,
      intern: isIntern,
      model: job.model || job.provider,
      status: job.status,
      projectId: project?.id ?? null,
      projectName: project?.name ?? 'Operação Geral',
      summary: summaryText.slice(0, 600),
      evidence: evidenceList,
      savedFiles,
      deliverablesDir: savedFiles.length ? deliverablesDir : null,
      docPath,
      createdAt: job.finishedAt || Date.now()
    };
    docsIndex.unshift(entry);
    if (docsIndex.length > 300) docsIndex = docsIndex.slice(0, 300);
    await persist(docsIndexFile, docsIndex);
    return enrichDocEntry(entry);
  }

  async function importHistoricalMissions(missions = []) {
    let changed = false;
    for (const mission of missions) {
      for (const job of mission.jobs ?? []) {
        if (!['done', 'blocked'].includes(job.status)) continue;
        const already = docsIndex.some(d => d.jobId === job.nameInOrca && d.missionId === mission.id);
        if (already) continue;
        let hasFiles = false;
        if (job.path) {
          try {
            const listDir = await readdir(job.path);
            hasFiles = listDir.some(name => name !== '.turno-zero-result.json' && !name.startsWith('.'));
          } catch { hasFiles = false; }
        }
        if (job.status === 'done' || hasFiles) {
          const created = await archiveInternDoc({ mission, job, preserveFiles: true });
          job.docId = created.id;
          changed = true;
        }
      }
    }
    return changed;
  }

  async function readDoc(docId) {
    const raw = docsIndex.find(item => item.id === docId);
    if (!raw) throw Object.assign(new Error('Documento não encontrado no acervo.'), { status: 404 });
    const entry = enrichDocEntry(raw);
    let markdown = '';
    try {
      markdown = await readFile(entry.docPath, 'utf8');
    } catch {
      markdown = `# ${entry.roleName}\n\n${entry.summary}`;
    }
    return { ...entry, markdown };
  }

  function resolveDeliverableFile(docId, relPath) {
    const raw = docsIndex.find(item => item.id === docId);
    if (!raw?.deliverablesDir) return null;
    const normalizedRel = relPath.replaceAll('\\', '/').replace(/^\/+/, '');
    if (!normalizedRel || normalizedRel.includes('..')) return null;
    const baseResolved = path.resolve(raw.deliverablesDir);
    const fullResolved = path.resolve(raw.deliverablesDir, normalizedRel);
    if (!fullResolved.toLowerCase().startsWith(baseResolved.toLowerCase() + path.sep)) return null;
    return fullResolved;
  }

  function listDocs({ projectId = '', vault = '' } = {}) {
    return docsIndex
      .map(enrichDocEntry)
      .filter(item => (!projectId || item.projectId === projectId) && (!vault || item.vault === vault))
      .slice(0, 100);
  }

  async function discardTempFolder(folderPath) {
    if (!folderPath) return;
    const norm = folderPath.replaceAll('\\', '/').toLowerCase();
    const baseNorm = path.join(directory, 'escritorio').replaceAll('\\', '/').toLowerCase();
    if (!norm.startsWith(baseNorm + '/')) return;
    try {
      await rm(folderPath, { recursive: true, force: true });
    } catch { /* ignore locked file on Windows */ }
  }

  return {
    categories: projectCategories,
    vaults: deliverableVaults,
    list,
    matchProject,
    upsert,
    setCategory,
    remove,
    archiveInternDoc,
    importHistoricalMissions,
    readDoc,
    resolveDeliverableFile,
    listDocs,
    discardTempFolder
  };
}
