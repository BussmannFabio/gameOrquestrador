const width = 540;
const height = 520;

export const roles = {
  manager: {
    name: 'Orquestrador',
    department: 'Diretoria & Orquestração',
    color: '#00afcf',
    seat: { x: 136, y: 98, facing: 1, deskY: 112 }
  },
  executor: {
    name: 'Engenharia',
    department: 'Desenvolvimento & Arquitetura',
    color: '#3b82f6',
    seat: { x: 325, y: 100, facing: 1, deskY: 82 }
  },
  legal: {
    name: 'Jurídico',
    department: 'Jurídico & Compliance',
    color: '#a855f7',
    seat: { x: 96, y: 280, facing: 1, deskY: 274 }
  },
  marketing: {
    name: 'Marketing',
    department: 'Marketing & Criativo',
    color: '#10b981',
    seat: { x: 95, y: 432, facing: 1, deskY: 424 }
  },
  accounting: {
    name: 'Contábil',
    department: 'Contábil & Estratégia',
    color: '#f59e0b',
    seat: { x: 422, y: 382, facing: 1, deskY: 402 }
  },
  intern: {
    name: 'Estagiário',
    department: 'Bancada Temporária',
    color: '#38bdf8'
  }
};

const internDesks = [
  { x: 420, y: 176, facing: 1 },
  { x: 478, y: 176, facing: -1 },
  { x: 420, y: 248, facing: 1 },
  { x: 478, y: 248, facing: -1 },
  { x: 376, y: 100, facing: -1 },
  { x: 374, y: 420, facing: 1 },
  { x: 470, y: 420, facing: -1 },
  { x: 422, y: 468, facing: 1 }
];

const fixedOrder = ['manager', 'executor', 'marketing', 'legal', 'accounting'];

const stateNames = {
  working: 'Em atividade',
  done: 'Disponível',
  idle: 'Disponível',
  waiting: 'Aguardando aprovação',
  'needs-you': 'Aguardando você',
  blocked: 'Requer atenção',
  error: 'Erro',
  interrupted: 'Interrompido'
};

export const agentState = agent => agent.interrupted
  ? 'Interrompido'
  : stateNames[agent.state] ?? agent.state ?? 'Disponível';

export const officeActivities = {
  working: { label: 'Atuando', color: '#22c55e' },
  idle: { label: 'Na bancada', color: '#94a3b8' },
  attention: { label: 'Atenção', color: '#f59e0b' },
  queued: { label: 'Alocando', color: '#38bdf8' }
};

export function officeActivity(agent) {
  if (agent.interrupted || ['waiting', 'needs-you', 'blocked', 'error', 'failed', 'interrupted'].includes(agent.state)) return 'attention';
  if (agent.state === 'working') return 'working';
  if (['queued', 'preparing', 'ready', 'launching', 'dispatched'].includes(agent.state)) return 'queued';
  if (['done', 'idle', 'canceled'].includes(agent.state)) return 'idle';
  return null;
}

const activeInternStates = new Set(['queued', 'preparing', 'ready', 'launching', 'dispatched', 'working', 'waiting', 'needs-you']);

function classifyDepartment(text = '') {
  const norm = String(text).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  if (/\b(gerente|gerencia|orquestrador|planning|planejamento)\b/.test(norm)) return 'manager';
  if (/\b(juridico|contrato|lgpd|compliance|legal)\b/.test(norm)) return 'legal';
  if (/\b(contabil|contabilidade|fiscal|tributari|financeiro)\b/.test(norm)) return 'accounting';
  if (/\b(marketing|seo|campanha|branding|instagram|vitrine|post|comunicacao)\b/.test(norm)) return 'marketing';
  return 'executor';
}

export function buildFixedTeam(rawAgents = [], overrides = {}) {
  const activeInterns = [];
  const roleSignal = new Map();

  for (const item of rawAgents) {
    if (!item || item.discarded) continue;
    const dept = Object.hasOwn(roles, item.roleHint) && item.roleHint !== 'intern'
      ? item.roleHint
      : classifyDepartment([item.label, item.worktree, item.role].filter(Boolean).join(' '));

    if (dept === 'manager' || item.role === 'planning' || (!item.intern && item.roleHint === 'manager')) {
      const prev = roleSignal.get('manager');
      const priority = statePriority(item);
      if (!prev || priority >= prev.priority) {
        roleSignal.set('manager', { agent: item, priority });
      }
      continue;
    }

    const prevDept = roleSignal.get(dept);
    const priority = statePriority(item);
    if (!prevDept || priority >= prevDept.priority) {
      roleSignal.set(dept, { agent: item, priority });
    }

    if (activeInternStates.has(item.state) || item.interrupted) {
      activeInterns.push({ ...item, departmentRole: dept });
    }
  }

  const fixedMembers = fixedOrder.map(roleKey => {
    const id = 'staff:' + roleKey;
    const custom = overrides?.[id] ?? null;
    const customName = typeof custom?.name === 'string' ? custom.name.trim() : '';
    const linked = roleSignal.get(roleKey)?.agent;
    const active = linked && (activeInternStates.has(linked.state) || linked.interrupted);
    return {
      id,
      role: roleKey,
      fixed: true,
      intern: false,
      name: customName || roles[roleKey].name,
      department: roles[roleKey].department,
      provider: linked?.provider || (roleKey === 'manager' || roleKey === 'executor' ? 'codex' : 'antigravity'),
      model: linked?.model || '',
      state: active ? linked.state : 'idle',
      interrupted: Boolean(active && linked?.interrupted),
      worktree: active ? (linked?.worktree || 'Em operação') : 'Cadeira fixa · ValeMind',
      branch: active ? (linked?.branch || '') : '',
      label: active ? (linked?.label || '') : 'Equipe permanente do escritório'
    };
  });

  const uniqueInterns = new Map();
  for (const intern of activeInterns) {
    const key = String(intern.id);
    if (!uniqueInterns.has(key)) uniqueInterns.set(key, intern);
  }

  const interns = [...uniqueInterns.values()].slice(0, internDesks.length).map((item, idx) => {
    const deptName = roles[item.departmentRole]?.name ?? 'Operações';
    return {
      ...item,
      id: 'intern:' + item.id,
      rawId: String(item.id),
      role: 'intern',
      departmentRole: item.departmentRole,
      fixed: false,
      intern: true,
      internIndex: idx,
      name: `Estagiário · ${deptName}${uniqueInterns.size > 1 ? ' ' + (idx + 1) : ''}`,
      department: 'Estágio Temporário (será descartado após documentar)',
      worktree: item.worktree || 'Bancada temporária'
    };
  });

  return [...fixedMembers, ...interns];
}

function statePriority(agent) {
  if (agent.interrupted || ['needs-you', 'waiting', 'blocked', 'error'].includes(agent.state)) return 4;
  if (agent.state === 'working') return 3;
  if (['launching', 'dispatched', 'preparing', 'ready', 'queued'].includes(agent.state)) return 2;
  return 1;
}

// Keep legacy helper exported for unit test compatibility while supporting fixed seats
export function makeTeam(agents, overrides = {}) {
  const unique = new Map();
  for (const agent of agents) if (!unique.has(agent.id)) unique.set(agent.id, agent);
  const team = [...unique.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))).map(agent => {
    const custom = Object.hasOwn(overrides, agent.id) ? overrides[agent.id] : null;
    const override = custom && Object.hasOwn(roles, custom.role) ? custom.role : null;
    const suggested = Object.hasOwn(roles, agent.roleHint) ? agent.roleHint : null;
    const chosen = Boolean(override || suggested);
    const role = override || suggested || classifyDepartment([agent.label, agent.worktree].filter(Boolean).join(' '));
    return { ...agent, role, chosen, customName: typeof custom?.name === 'string' ? custom.name.trim() : '' };
  });
  if (!team.some(agent => agent.role === 'manager')) {
    const available = team.filter(agent => !agent.chosen);
    const lead = available.find(agent => agent.role === 'executor' && agent.primary)
      ?? available.find(agent => agent.role === 'executor')
      ?? available[0];
    if (lead) lead.role = 'manager';
  }
  for (const [role, minimum] of [['executor', 2], ['marketing', 3], ['legal', 4]]) {
    if (team.length < minimum || team.some(agent => agent.role === role)) continue;
    const donors = ['executor', 'marketing', 'legal'];
    const available = donors.flatMap(source => {
      const group = team.filter(agent => agent.role === source);
      return group.length > 1 ? group.filter(agent => !agent.chosen).reverse() : [];
    })[0];
    if (available) available.role = role;
  }
  const counts = {};
  const totals = Object.fromEntries(Object.keys(roles).map(role => [role, team.filter(agent => agent.role === role).length]));
  return team.map(({ chosen, customName, ...agent }) => {
    counts[agent.role] = (counts[agent.role] ?? 0) + 1;
    const base = roles[agent.role].name;
    const number = totals[agent.role] > 1 ? ' ' + counts[agent.role] : '';
    return { ...agent, name: customName || base + number };
  });
}

export function placeTeam(team) {
  const usedCoords = new Set();
  let internCursor = 0;

  return team.map((agent, index) => {
    const phase = [...String(agent.id)].reduce((sum, ch) => (sum * 31 + ch.codePointAt(0)) % 997, 0);
    const activity = officeActivity(agent);

    if (agent.role === 'intern' || !roles[agent.role]?.seat) {
      const slot = internDesks[internCursor % internDesks.length];
      const lap = Math.floor(internCursor / internDesks.length);
      internCursor++;
      return {
        ...agent,
        phase,
        drift: 0,
        activity,
        x: slot.x + lap * 14,
        y: slot.y + lap * 12,
        facing: slot.facing
      };
    }

    const baseSeat = roles[agent.role].seat;
    let x = baseSeat.x;
    let y = activity === 'working' ? baseSeat.y : baseSeat.y + 4;
    let attempt = 0;
    while (usedCoords.has(`${x}:${y}`)) {
      attempt++;
      x = baseSeat.x + ((attempt % 5) - 2) * 20;
      y = baseSeat.y + Math.floor(attempt / 5) * 18 + (index % 2);
    }
    usedCoords.add(`${x}:${y}`);
    return {
      ...agent,
      phase,
      drift: 0,
      activity,
      x,
      y,
      facing: baseSeat.facing
    };
  });
}

export function animateAgent(agent, now, reducedMotion = false) {
  const clock = now + (agent.phase ?? 0) * 43;
  const step = reducedMotion ? 0 : Math.floor(clock / 240) % 2;
  return {
    x: agent.x,
    y: agent.y,
    walking: false,
    facing: agent.facing ?? 1,
    step
  };
}

function rect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function poly(ctx, points, fill, stroke = null, lineWidth = 2) {
  ctx.beginPath();
  points.forEach(([x, y], idx) => {
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function circle(ctx, cx, cy, r, fill, stroke = null, lw = 2) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function drawPlant(ctx, x, y, scale = 1) {
  const r = Math.round(9 * scale);
  circle(ctx, x, y + 3, r, '#6e4e37', '#3b281c', 1.5);
  circle(ctx, x, y + 2, r - 2, '#4a3525');
  const leaves = [
    [-7, -4, '#2d6a4f'], [7, -4, '#2d6a4f'], [0, -9, '#40916c'],
    [-5, 2, '#40916c'], [5, 2, '#52b788'], [0, -3, '#74c69d']
  ];
  for (const [dx, dy, col] of leaves) {
    circle(ctx, x + dx * scale, y + dy * scale, Math.max(3, 4.5 * scale), col);
  }
}

function drawChair(ctx, x, y, color = '#323a48', dir = 'down') {
  circle(ctx, x, y + 4, 8, '#1e2430');
  rect(ctx, x - 8, y - 6, 16, 13, color);
  rect(ctx, x - 6, y - 4, 12, 9, '#465266');
  if (dir === 'down') rect(ctx, x - 8, y - 9, 16, 4, '#232a36');
  else rect(ctx, x - 8, y + 5, 16, 4, '#232a36');
}

function drawMonitor(ctx, x, y, w = 22, h = 11, glow = '#38bdf8') {
  rect(ctx, x, y, w, h, '#1b2432');
  rect(ctx, x + 2, y + 2, w - 4, h - 4, '#0f172a');
  rect(ctx, x + 3, y + 3, Math.max(4, w - 9), 2, glow);
  rect(ctx, x + 3, y + 6, Math.max(3, w - 12), 1, '#94a3b8');
  rect(ctx, x + Math.floor(w / 2) - 2, y + h, 4, 3, '#334155');
}

function paintWoodPlanks(ctx, x, y, w, h, base, lineCol, stepY = 14) {
  rect(ctx, x, y, w, h, base);
  ctx.fillStyle = lineCol;
  for (let py = y + stepY; py < y + h; py += stepY) {
    ctx.fillRect(x, py, w, 1);
    for (let px = x + ((py * 17) % 42); px < x + w; px += 52) {
      ctx.fillRect(px, py - stepY, 1, stepY);
    }
  }
}

function paintOffice(ctx) {
  // 1. Outer Architectural Shell
  rect(ctx, 0, 0, width, height, '#1e222b');
  rect(ctx, 6, 6, width - 12, height - 12, '#2d323e');
  rect(ctx, 14, 14, width - 28, height - 28, '#e6ebf0');

  // 2. Central Dark Marble Atrio / Hallway
  rect(ctx, 18, 18, width - 36, height - 36, '#3e424b');
  ctx.strokeStyle = '#343840';
  ctx.lineWidth = 1;
  for (let gx = 190; gx < 370; gx += 26) {
    ctx.beginPath(); ctx.moveTo(gx, 150); ctx.lineTo(gx, 502); ctx.stroke();
  }
  for (let gy = 160; gy < 502; gy += 26) {
    ctx.beginPath(); ctx.moveTo(180, gy); ctx.lineTo(370, gy); ctx.stroke();
  }
  // Subtle marble veins in hallway
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  for (const [x1, y1, x2, y2] of [
    [225, 220, 265, 250], [280, 275, 318, 315], [235, 345, 290, 385], [250, 425, 305, 468]
  ]) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }

  // 3. TOP-LEFT ROOM: Diretoria / Orquestrador (18..252, 18..204)
  paintWoodPlanks(ctx, 22, 22, 228, 180, '#4d4139', '#3d332c', 13);
  // Top wood-paneled wall
  rect(ctx, 22, 22, 228, 46, '#c69c6d');
  rect(ctx, 22, 66, 228, 4, '#8c633c');
  // Framed landscape painting & plaques
  rect(ctx, 108, 28, 56, 26, '#4a2c2a');
  rect(ctx, 111, 31, 50, 20, '#d97757');
  rect(ctx, 111, 42, 50, 9, '#3b3355');
  for (const [px, py] of [[42, 29], [42, 43], [72, 29], [72, 43], [178, 29], [178, 43]]) {
    rect(ctx, px, py, 14, 10, '#6b4423');
    rect(ctx, px + 2, py + 2, 10, 6, '#e9c46a');
  }
  // Glass-front cabinet top-right of executive room
  rect(ctx, 206, 26, 38, 42, '#8b5a2b');
  rect(ctx, 210, 30, 14, 24, '#9ec1cf');
  rect(ctx, 226, 30, 14, 24, '#9ec1cf');
  // Ornate Navy Persian Rug
  rect(ctx, 76, 84, 126, 98, '#25364a');
  ctx.strokeStyle = '#5c7694';
  ctx.lineWidth = 3;
  ctx.strokeRect(81, 89, 116, 88);
  ctx.strokeStyle = '#3c536e';
  ctx.lineWidth = 1;
  ctx.strokeRect(87, 95, 104, 76);
  // Executive chair + desk with green leather pad + lamp
  drawChair(ctx, 136, 84, '#2c313c', 'down');
  rect(ctx, 102, 96, 70, 32, '#9e6738');
  rect(ctx, 104, 98, 66, 22, '#b97d48');
  rect(ctx, 118, 100, 36, 17, '#346747'); // green blotter
  circle(ctx, 110, 104, 5, '#fde047', '#ca8a04', 1); // warm desk lamp
  // Coffee table + globe + club armchairs + left sofa
  rect(ctx, 117, 144, 42, 18, '#b07b48');
  circle(ctx, 138, 149, 6, '#38bdf8', '#1e3a8a', 1.2); // globe
  poly(ctx, [[82, 154], [98, 146], [106, 162], [90, 170]], '#3b424f', '#232730', 1.5);
  poly(ctx, [[194, 154], [178, 146], [170, 162], [186, 170]], '#3b424f', '#232730', 1.5);
  rect(ctx, 50, 106, 22, 52, '#3d434d');
  rect(ctx, 54, 110, 15, 44, '#525966');
  drawPlant(ctx, 36, 76, 0.95);
  drawPlant(ctx, 234, 158, 0.95);

  // 4. MIDDLE-LEFT ROOM: Jurídico & Biblioteca (22..172, 210..314)
  paintWoodPlanks(ctx, 22, 210, 152, 104, '#cc9d6a', '#b38350', 12);
  rect(ctx, 22, 210, 152, 34, '#d9b282');
  rect(ctx, 22, 242, 152, 3, '#9c7044');
  // Central mahogany bookcase
  rect(ctx, 82, 213, 42, 32, '#6f3d26');
  for (let row = 0; row < 3; row++) {
    rect(ctx, 85, 216 + row * 9, 36, 7, '#3d2114');
    rect(ctx, 87, 217 + row * 9, 6, 6, '#ef4444');
    rect(ctx, 95, 217 + row * 9, 8, 6, '#3b82f6');
    rect(ctx, 105, 217 + row * 9, 5, 6, '#eab308');
    rect(ctx, 112, 217 + row * 9, 7, 6, '#10b981');
  }
  // Wall sconces
  circle(ctx, 52, 225, 4, '#e9d5ff', '#9333ea', 1);
  circle(ctx, 146, 225, 4, '#e9d5ff', '#9333ea', 1);
  // Patterned study rug + 2 navy armchairs
  rect(ctx, 62, 256, 80, 44, '#cbd5e1');
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.strokeRect(65, 259, 74, 38);
  rect(ctx, 74, 266, 12, 8, '#3b5978');
  rect(ctx, 116, 280, 12, 8, '#3b5978');
  poly(ctx, [[76, 276], [92, 268], [100, 284], [84, 292]], '#1e3a8a', '#172554', 1.5);
  poly(ctx, [[128, 276], [112, 268], [104, 284], [120, 292]], '#1e3a8a', '#172554', 1.5);

  // 5. BOTTOM-LEFT ROOM: Estúdio de Marketing & Café (22..218, 320..500)
  paintWoodPlanks(ctx, 22, 320, 196, 180, '#d29556', '#b87c40', 13);
  rect(ctx, 22, 320, 166, 36, '#dec09a');
  // Window with curtains
  rect(ctx, 48, 322, 28, 28, '#93c5fd');
  rect(ctx, 46, 322, 7, 29, '#c7a27c');
  rect(ctx, 71, 322, 7, 29, '#c7a27c');
  // Coffee / Espresso Bar
  rect(ctx, 76, 356, 66, 22, '#9c6f44');
  rect(ctx, 78, 358, 62, 10, '#d6b694');
  rect(ctx, 82, 344, 18, 16, '#334155'); // espresso machine
  rect(ctx, 86, 348, 10, 6, '#94a3b8');
  circle(ctx, 126, 362, 5, '#fef3c7', '#92400e', 1);
  // Studio Blue Rug + 2 Creative Desks
  rect(ctx, 66, 398, 84, 58, '#47627d');
  ctx.strokeStyle = '#2c3e50';
  ctx.lineWidth = 2;
  ctx.strokeRect(69, 401, 78, 52);
  rect(ctx, 74, 410, 26, 34, '#d6bda2');
  rect(ctx, 116, 410, 26, 34, '#d6bda2');
  drawMonitor(ctx, 76, 414, 18, 10, '#10b981');
  drawMonitor(ctx, 120, 414, 18, 10, '#34d399');
  // Lounge Counter bottom-right + sofa bottom-left
  rect(ctx, 142, 468, 74, 28, '#d9bf9e');
  rect(ctx, 196, 430, 20, 42, '#d9bf9e');
  rect(ctx, 56, 474, 58, 22, '#b89778');
  drawPlant(ctx, 35, 366, 0.95);
  drawPlant(ctx, 152, 368, 0.9);
  drawPlant(ctx, 35, 480, 0.95);
  drawPlant(ctx, 126, 484, 0.8);

  // 6. TOP-RIGHT ROOM: Engenharia & Ilha de Estagiários (284..518, 22..294)
  rect(ctx, 284, 22, 234, 272, '#828c8e');
  ctx.strokeStyle = '#737d7f';
  ctx.lineWidth = 1;
  for (let tx = 284; tx < 518; tx += 18) {
    ctx.beginPath(); ctx.moveTo(tx, 58); ctx.lineTo(tx, 294); ctx.stroke();
  }
  for (let ty = 58; ty < 294; ty += 18) {
    ctx.beginPath(); ctx.moveTo(284, ty); ctx.lineTo(518, ty); ctx.stroke();
  }
  // Top Tech Wall + Telemetry Screens + Conduits
  rect(ctx, 284, 22, 234, 40, '#9aa5a7');
  rect(ctx, 292, 28, 48, 20, '#1c2b33');
  rect(ctx, 295, 31, 42, 14, '#134e4a');
  rect(ctx, 346, 30, 28, 18, '#fef9c3');
  rect(ctx, 380, 30, 30, 18, '#1e293b');
  rect(ctx, 420, 26, 44, 24, '#172554');
  rect(ctx, 423, 29, 38, 18, '#0f766e');
  // Silver conduit pipes routing to server stations & intern island
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(438, 50); ctx.lineTo(438, 72); ctx.lineTo(408, 72);
  ctx.moveTo(446, 50); ctx.lineTo(446, 84); ctx.lineTo(508, 84); ctx.lineTo(508, 186);
  ctx.stroke();
  // Mini server racks top-right
  rect(ctx, 468, 56, 20, 18, '#9a6b44');
  drawMonitor(ctx, 470, 48, 16, 10, '#22d3ee');
  rect(ctx, 492, 56, 20, 18, '#9a6b44');
  drawMonitor(ctx, 494, 48, 16, 10, '#22d3ee');

  // Main Engineering Dual Bench (Fixed Tech Lead seat!)
  rect(ctx, 290, 70, 118, 28, '#c89662');
  rect(ctx, 292, 72, 114, 20, '#dfb07c');
  drawMonitor(ctx, 304, 62, 24, 12, '#38bdf8');
  drawMonitor(ctx, 330, 64, 16, 10, '#60a5fa');
  drawMonitor(ctx, 366, 62, 24, 12, '#34d399');
  drawChair(ctx, 325, 104, '#2c3545', 'up');
  drawChair(ctx, 376, 104, '#2c3545', 'up');

  // 4-Desk Intern Island (2x2 Cluster in lower-right of Tech Room!)
  drawChair(ctx, 420, 166, '#2b4c7e', 'down');
  drawChair(ctx, 478, 166, '#2b4c7e', 'down');
  rect(ctx, 394, 178, 114, 58, '#bd8954');
  rect(ctx, 397, 181, 53, 25, '#deb07e');
  rect(ctx, 452, 181, 53, 25, '#deb07e');
  rect(ctx, 397, 208, 53, 25, '#deb07e');
  rect(ctx, 452, 208, 53, 25, '#deb07e');
  // Center divider + 4 dual-monitor setups on the island
  rect(ctx, 396, 205, 110, 4, '#334155');
  drawMonitor(ctx, 404, 194, 18, 10, '#38bdf8');
  drawMonitor(ctx, 425, 194, 18, 10, '#a7f3d0');
  drawMonitor(ctx, 458, 194, 18, 10, '#fef08a');
  drawMonitor(ctx, 479, 194, 18, 10, '#38bdf8');
  drawChair(ctx, 420, 250, '#2c3545', 'up');
  drawChair(ctx, 478, 250, '#2c3545', 'up');
  drawPlant(ctx, 300, 152, 0.95);
  drawPlant(ctx, 382, 200, 0.85);
  drawPlant(ctx, 384, 278, 0.9);
  drawPlant(ctx, 502, 278, 0.9);

  // 7. BOTTOM-RIGHT ROOM: Contábil & Sala de Estratégia (332..518, 300..500)
  paintWoodPlanks(ctx, 332, 300, 186, 200, '#cc9860', '#b37e47', 13);
  // Top wood-paneled wall + Strategy Whiteboard & Projector
  rect(ctx, 376, 300, 142, 48, '#c5925c');
  rect(ctx, 392, 308, 76, 34, '#334155');
  rect(ctx, 396, 312, 68, 26, '#f8fafc');
  // Flowchart lines on whiteboard
  rect(ctx, 404, 318, 14, 6, '#bae6fd');
  rect(ctx, 426, 316, 16, 6, '#bbf7d0');
  rect(ctx, 426, 326, 16, 6, '#fde68a');
  rect(ctx, 448, 320, 10, 10, '#ddd6fe');
  circle(ctx, 430, 306, 5, '#475569', '#1e293b', 1); // projector

  // Round Navy Conference Table + 8 Chairs
  const cx = 430;
  const cy = 424;
  for (let angle = 0; angle < 8; angle++) {
    const rad = (angle * Math.PI) / 4;
    const chX = cx + Math.cos(rad) * 52;
    const chY = cy + Math.sin(rad) * 50;
    circle(ctx, chX, chY, 9, '#374151', '#1f2937', 1.5);
  }
  circle(ctx, cx, cy, 42, '#1e3a5f', '#0f2540', 3);
  circle(ctx, cx, cy, 11, '#cbd5e1', '#64748b', 1);
  // Documents around conference table
  for (let angle = 0; angle < 6; angle++) {
    const rad = (angle * Math.PI) / 3;
    rect(ctx, cx + Math.cos(rad) * 27 - 5, cy + Math.sin(rad) * 26 - 4, 10, 7, '#f1f5f9');
  }
  // Water cooler on bottom-left of strategy room
  rect(ctx, 320, 418, 16, 24, '#cbd5e1');
  circle(ctx, 328, 412, 7, '#67e8f9', '#0284c7', 1.2);
  drawPlant(ctx, 502, 356, 0.95);
  drawPlant(ctx, 502, 484, 0.95);
  drawPlant(ctx, 330, 484, 0.9);

  // 8. Central Hallway Chamfered Partition Walls & Doors (matching reference floorplan!)
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 6;
  ctx.beginPath();
  // Left vertical + horizontal dividers
  ctx.moveTo(254, 18); ctx.lineTo(254, 162);
  ctx.moveTo(18, 206); ctx.lineTo(174, 206); ctx.lineTo(202, 228); ctx.lineTo(202, 286); ctx.lineTo(174, 308);
  ctx.moveTo(18, 316); ctx.lineTo(174, 316); ctx.lineTo(198, 336); ctx.lineTo(198, 378);
  ctx.moveTo(206, 396); ctx.lineTo(228, 414); ctx.lineTo(228, 502);
  // Upper-center chamfered alcove
  ctx.moveTo(226, 228); ctx.lineTo(226, 184); ctx.lineTo(268, 156); ctx.lineTo(316, 184); ctx.lineTo(316, 228);
  // Right vertical + horizontal dividers
  ctx.moveTo(282, 18); ctx.lineTo(282, 162);
  ctx.moveTo(342, 206); ctx.lineTo(366, 224); ctx.lineTo(366, 278);
  ctx.moveTo(362, 296); ctx.lineTo(520, 296);
  ctx.moveTo(362, 296); ctx.lineTo(382, 314); ctx.lineTo(360, 338); ctx.lineTo(360, 374);
  ctx.moveTo(334, 396); ctx.lineTo(312, 414); ctx.lineTo(312, 502);
  ctx.stroke();

  // Alcove display & hallway plants/lockers
  poly(ctx, [[234, 190], [264, 170], [264, 194], [234, 212]], '#d6b48c', '#78350f', 1.2);
  poly(ctx, [[274, 170], [306, 190], [306, 212], [274, 194]], '#67e8f9', '#0e7490', 1.2);
  drawPlant(ctx, 242, 226, 0.85);
  drawPlant(ctx, 186, 290, 0.85);
  drawPlant(ctx, 350, 290, 0.85);
  drawPlant(ctx, 216, 404, 0.85);
  drawPlant(ctx, 244, 490, 0.85);
  drawPlant(ctx, 298, 490, 0.85);
  // Hallway lockers near entrance
  rect(ctx, 232, 418, 14, 58, '#64748b');
  rect(ctx, 294, 418, 14, 58, '#64748b');
  // Entrance threshold mat at bottom center
  rect(ctx, 250, 502, 42, 14, '#8d9675');
}

function paintCharacter(ctx, avatar, { x, y, facing, step }, selected) {
  const working = avatar.activity === 'working';
  const suit = avatar.intern ? '#38bdf8' : (roles[avatar.role]?.color ?? '#00afcf');
  const badgeColor = officeActivities[avatar.activity]?.color ?? '#94a3b8';
  const bob = working && step ? -1 : 0;

  // Selection halo
  if (selected) {
    circle(ctx, x, y + 2, 16, 'rgba(0, 175, 207, 0.24)', '#00afcf', 2);
  }

  // Drop shadow
  circle(ctx, x, y + 9, 9, 'rgba(10, 15, 25, 0.48)');

  // Torso / Blazer
  rect(ctx, x - 8, y + bob, 16, 10, '#1e293b');
  rect(ctx, x - 7, y + 1 + bob, 14, 8, suit);
  rect(ctx, x - 2, y + 1 + bob, 4, 5, '#f8fafc'); // collar/shirt

  // Head & Hair (top-down 2.5D avatar)
  circle(ctx, x, y - 6 + bob, 7.5, '#f1c2a5', '#1e293b', 1.5);
  const hairColors = {
    manager: '#1e293b',
    executor: '#4a3222',
    marketing: '#7c2d12',
    legal: '#334155',
    accounting: '#57534e',
    intern: '#0f172a'
  };
  ctx.beginPath();
  ctx.arc(x, y - 8 + bob, 7.5, Math.PI * 0.95, Math.PI * 2.05);
  ctx.fillStyle = hairColors[avatar.role] ?? '#1e293b';
  ctx.fill();

  // Eyes
  const eyeOffset = facing >= 0 ? 1 : -1;
  rect(ctx, x - 3 + eyeOffset, y - 6 + bob, 2, 2, '#0f172a');
  rect(ctx, x + 2 + eyeOffset, y - 6 + bob, 2, 2, '#0f172a');

  // Intern badge tag ("E") so temporary interns are visually distinct from permanent ValeMind staff
  if (avatar.intern) {
    circle(ctx, x + 8, y + 6, 5, '#0b2240', '#38bdf8', 1);
    rect(ctx, x + 7, y + 4, 3, 4, '#38bdf8');
  }

  // Status bubble above head when active/attention/queued
  if (avatar.activity && avatar.activity !== 'idle') {
    rect(ctx, x - 7, y - 24 + bob, 14, 9, '#0f172a');
    ctx.strokeStyle = badgeColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 7, y - 24 + bob, 14, 9);
    if (working) {
      rect(ctx, x - 4, y - 20 + bob, 2, step ? 4 : 2, badgeColor);
      rect(ctx, x - 1, y - 21 + bob, 2, step ? 3 : 5, badgeColor);
      rect(ctx, x + 2, y - 20 + bob, 2, step ? 5 : 3, badgeColor);
    } else if (avatar.activity === 'attention') {
      rect(ctx, x - 1, y - 22 + bob, 2, 4, badgeColor);
      rect(ctx, x - 1, y - 17 + bob, 2, 1, badgeColor);
    } else {
      rect(ctx, x - 4, y - 20 + bob, 2, 2, badgeColor);
      rect(ctx, x - 1, y - 20 + bob, 2, 2, badgeColor);
      rect(ctx, x + 2, y - 20 + bob, 2, 2, badgeColor);
    }
  }
}

export function mountOffice({ canvas, onSelect }) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = width;
  backdrop.height = height;
  paintOffice(backdrop.getContext('2d'));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let avatars = [];
  let drawn = [];
  let selected = null;
  let frame = 0;
  let lastPaint = 0;
  let visible = false;

  function paint(now) {
    ctx.drawImage(backdrop, 0, 0);
    drawn = avatars.map(avatar => {
      const pose = animateAgent(avatar, now, reduced.matches);
      paintCharacter(ctx, avatar, pose, selected === avatar.id);
      return { ...pose, id: avatar.id };
    });
  }

  function tick(now) {
    if (now - lastPaint >= 90) {
      paint(now);
      lastPaint = now;
    }
    frame = requestAnimationFrame(tick);
  }

  function syncAnimation() {
    cancelAnimationFrame(frame);
    if (visible && !reduced.matches) frame = requestAnimationFrame(tick);
    paint(performance.now());
  }

  canvas.addEventListener('click', event => {
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * width / bounds.width;
    const y = (event.clientY - bounds.top) * height / bounds.height;
    const hit = drawn.findLast(agent => Math.hypot(x - agent.x, y - agent.y) <= 18);
    if (hit) onSelect(hit.id);
  });
  reduced.addEventListener('change', syncAnimation);

  return {
    render(team, current) {
      avatars = placeTeam(team);
      selected = current;
      paint(performance.now());
    },
    show(next) {
      if (next === visible) return;
      visible = next;
      syncAnimation();
    }
  };
}
