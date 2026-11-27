import { describe, expect, it } from 'vitest';
import type { ValeMindProject } from './valemind-projects';
import {
  buildOrchestratorPrompt,
  buildOwnerDirectPrompt,
  planOrchestratedTask,
} from './valemind-orchestrator';

const sampleProjects: ValeMindProject[] = [
  {
    id: 'real-mercado',
    name: 'Real Mercado',
    category: 'active',
    defaultDesktopFolder: 'RealMercadoWebAPP',
    builtin: true,
    context: 'Webapp Next.js com Supabase e Prisma.',
    agents: [
      {
        name: 'Orquestração de segurança',
        description: 'Prioriza riscos e segurança.',
        mediaFocus: 'PDFs e logs',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'high' },
      },
      {
        name: 'Checkout e dados',
        description: 'Pagamentos e integridade de pedidos.',
        mediaFocus: 'Prints de checkout',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-carbon-high', effort: 'high' },
      },
      {
        name: 'Executor mecânico (Alto volume)',
        tier: 'economy',
        description: 'Tarefas repetitivas.',
        mediaFocus: 'Logs',
        defaultEngine: { provider: 'antigravity', model: 'gemini-3.8-flash-low', effort: 'low' },
      },
    ],
  },
  {
    id: 'vale-mind',
    name: 'Vale Mind',
    category: 'active',
    defaultDesktopFolder: 'valemind',
    builtin: true,
    context: 'Coordenação entre projetos e escritório virtual.',
    agents: [
      {
        name: 'Orquestrador geral',
        description: 'Recebe demandas e coordena.',
        mediaFocus: 'Prints e docs',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'medium' },
      },
      {
        name: 'Jurídico',
        description: 'Contratos e LGPD.',
        mediaFocus: 'Contratos PDF/MD',
        defaultEngine: { provider: 'antigravity', model: 'gemini-4-neon-medium', effort: 'high' },
      },
      {
        name: 'Desenvolvimento',
        description: 'Site e ferramentas internas.',
        mediaFocus: 'Prints e código',
        defaultEngine: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      },
      {
        name: 'Executor econômico (Alto volume)',
        tier: 'economy',
        description: 'Tarefas econômicas.',
        mediaFocus: 'Lotes',
        defaultEngine: { provider: 'antigravity', model: 'gemini-3.8-flash-low', effort: 'low' },
      },
    ],
  },
];

describe('valemind-orchestrator', () => {
  it('detecta projeto Real Mercado, criticidade crítica e responsável Checkout e dados', () => {
    const plan = planOrchestratedTask(
      { task: 'Erro urgente no checkout do Mercado Pago no Real Mercado em produção', scope: 'auto', criticality: 'auto' },
      sampleProjects,
    );
    expect(plan.scope).toBe('real-mercado');
    expect(plan.criticality).toBe('critical');
    expect(plan.area).toBe('Checkout & Pagamentos');
    expect(plan.owner.projectId).toBe('real-mercado');
    expect(plan.owner.roleName).toBe('Checkout e dados');
    expect(plan.requiresHumanApproval).toBe(true);
    expect(plan.steps.length).toBeGreaterThanOrEqual(4);
  });

  it('detecta tarefa local no PC de baixa criticidade e aloca perfil econômico', () => {
    const plan = planOrchestratedTask(
      { task: 'Organizar arquivos locais e listar PDFs na pasta Downloads no PC', scope: 'auto', criticality: 'auto' },
      sampleProjects,
    );
    expect(plan.scope).toBe('pc');
    expect(plan.criticality).toBe('low');
    expect(plan.owner.tier).toBe('economy');
    expect(plan.requiresHumanApproval).toBe(false);
  });

  it('escala demanda jurídica de outro projeto para o Jurídico da Vale Mind', () => {
    const plan = planOrchestratedTask(
      { task: 'Revisar cláusula de contrato e LGPD', scope: 'real-mercado', criticality: 'auto' },
      sampleProjects,
    );
    expect(plan.scope).toBe('real-mercado');
    expect(plan.area).toBe('Jurídico & Contratos');
    expect(plan.owner.projectId).toBe('vale-mind');
    expect(plan.owner.roleName).toBe('Jurídico');
    expect(plan.requiresHumanApproval).toBe(true);
  });

  it('gera prompts estruturados para o Bot Orquestrador Geral e para delegação direta', () => {
    const req = { task: 'Auditar segurança no Real Mercado', scope: 'real-mercado', criticality: 'high' as const };
    const plan = planOrchestratedTask(req, sampleProjects);
    const orchPrompt = buildOrchestratorPrompt(req, plan, sampleProjects);
    expect(orchPrompt).toMatch(/^\[VM:vale-mind:Orquestrador geral\]/);
    expect(orchPrompt).toContain('[PRÉ-TRIAGEM DO ESCRITÓRIO]');
    expect(orchPrompt).toContain('Orquestração de segurança');
    expect(orchPrompt).toContain('[EQUIPES E RESPONSÁVEIS DISPONÍVEIS]');

    const directPrompt = buildOwnerDirectPrompt(req, plan, sampleProjects);
    expect(directPrompt).toMatch(/^\[VM:real-mercado:Orquestração de segurança\]/);
    expect(directPrompt).toContain('[PLANO ORQUESTRADO]');
  });
});
