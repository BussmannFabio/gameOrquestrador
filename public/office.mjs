const width = 488;
const height = 300;
const ground = 280;
const upper = 134;

export const roles = {
  manager: { name: 'Gerente', color: '#ffd675', room: [20, 20, 204, upper], wall: '#543e56', trim: '#a97e90' },
  executor: { name: 'Executor', color: '#bba5ff', room: [264, 20, 204, upper], wall: '#344353', trim: '#71879d' },
  marketing: { name: 'Marketing', color: '#74e6c5', room: [20, 164, 204, ground], wall: '#3a554f', trim: '#68958a' },
  legal: { name: 'Jurídico', color: '#ffacad', room: [264, 164, 204, ground], wall: '#594555', trim: '#9c7c9d' },
  accounting: { name: 'Contabilidade', color: '#f9bd83' }
};

const stateNames = {
  working: 'Trabalhando', done: 'Concluído', idle: 'Ocioso', waiting: 'Aguardando',
  'needs-you': 'Precisa de você', blocked: 'Bloqueado', error: 'Erro', interrupted: 'Interrompido'
};
export const agentState = agent => agent.interrupted ? 'Interrompido' : stateNames[agent.state] ?? agent.state ?? 'Sem estado';
const statusColor = agent => agent.interrupted || ['error', 'blocked'].includes(agent.state) ? '#ff969d'
  : ['waiting', 'needs-you'].includes(agent.state) ? '#ffd67d'
  : agent.state === 'working' ? '#aefd8a' : agent.state === 'done' ? '#8ac7ad' : '#9d98b2';

function classify(text) {
  const normalized = text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  if (/\b(gerente|gerencia|orquestrador|coordenador)\b/.test(normalized)) return 'manager';
  if (/\b(juridico|contrato|lgpd|compliance|legal)\b/.test(normalized)) return 'legal';
  if (/\b(marketing|seo|campanha|branding|logo|landing|comunicacao|redes sociais)\b/.test(normalized)) return 'marketing';
  return 'executor';
}

export function makeTeam(agents, overrides = {}) {
  const unique = new Map();
  for (const agent of agents) if (!unique.has(agent.id)) unique.set(agent.id, agent);
  const team = [...unique.values()].sort((a, b) => a.id.localeCompare(b.id)).map(agent => {
    const custom = Object.hasOwn(overrides, agent.id) ? overrides[agent.id] : null;
    const override = custom && Object.hasOwn(roles, custom.role) ? custom.role : null;
    const suggested = Object.hasOwn(roles, agent.roleHint) ? agent.roleHint : null;
    const chosen = Boolean(override || suggested);
    const role = override || suggested || classify([agent.label, agent.worktree].filter(Boolean).join(' '));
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
  return Object.entries(roles).filter(([, role]) => role.room).flatMap(([role, { room: [left, , roomWidth, floor] }]) => {
    const members = team.filter(agent => agent.role === role || role === 'legal' && agent.role === 'accounting');
    const rowLength = 9;
    const rows = Math.ceil(members.length / rowLength);
    const rowGap = Math.min(19, 73 / Math.max(1, rows - 1));
    return members.map((agent, index) => {
      const row = Math.floor(index / rowLength);
      const itemsInRow = Math.min(rowLength, members.length - row * rowLength);
      const gap = Math.min(20, roomWidth / (itemsInRow + 1));
      return {
        ...agent, x: left + roomWidth / 2 + (index % rowLength - (itemsInRow - 1) / 2) * gap,
        y: floor - row * rowGap
      };
    }).reverse();
  });
}

export const platforms = [
  { left: 17, right: 224, y: upper },
  { left: 264, right: 471, y: upper },
  { left: 17, right: 471, y: ground },
  { left: 222, right: 251, y: 257 },
  { left: 237, right: 266, y: 230 },
  { left: 222, right: 251, y: 203 },
  { left: 237, right: 266, y: 176 },
  { left: 222, right: 251, y: 149 }
];

export function newPlayer() {
  return { x: 244, y: ground, velocity: 0, facing: 1, floor: ground };
}

export function advancePlayer(player, controls, elapsed) {
  const direction = Number(controls.right) - Number(controls.left);
  if (direction) player.facing = direction;
  player.x = Math.max(23, Math.min(465, player.x + direction * 121 * elapsed));
  if (controls.up && player.floor !== null) {
    player.velocity = -266;
    player.floor = null;
  } else if (controls.down && player.floor !== null && player.floor < ground) {
    player.y += 2;
    player.velocity = 37;
    player.floor = null;
  }
  const holding = platforms.some(platform => platform.y === player.floor && player.x >= platform.left && player.x <= platform.right);
  if (holding) return;
  player.floor = null;
  const previous = player.y;
  player.velocity += 679 * elapsed;
  player.y += player.velocity * elapsed;
  if (player.velocity < 0) return;
  const landing = platforms.filter(({ left, right, y }) =>
    player.x >= left && player.x <= right && previous <= y && player.y >= y)
    .sort((a, b) => a.y - b.y)[0];
  if (landing) {
    player.y = landing.y;
    player.velocity = 0;
    player.floor = landing.y;
  }
}

function rect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

function paintOffice(ctx) {
  const box = (x, y, w, h, color) => rect(ctx, x, y, w, h, color);
  box(0, 0, width, height, '#111019');
  box(8, 8, 472, 284, '#615574');
  box(11, 11, 466, 278, '#252437');
  for (let y = 18; y < 285; y += 14) {
    box(228, y, 32, 1, '#37334b');
    box(241 + y % 4, y + 4, 1, 9, '#37334b');
  }
  const plant = (x, y) => {
    box(x + 1, y + 3, 10, 13, '#4a3444');
    box(x, y, 12, 3, '#ae806b');
    box(x + 5, y - 15, 2, 16, '#376750');
    box(x - 3, y - 9, 8, 4, '#5eaa76');
    box(x + 7, y - 10, 8, 4, '#4c906c');
    box(x + 4, y - 17, 5, 7, '#77bd79');
  };
  const desk = (x, y, w = 43, tint = '#bd8c81') => {
    box(x + 2, y + 3, w, 23, '#291f30');
    box(x, y, w, 8, tint);
    box(x + 1, y, w - 2, 2, '#d1a09b');
    box(x + 2, y + 8, 4, 16, '#634554');
    box(x + w - 7, y + 8, 4, 16, '#634554');
  };
  const monitor = (x, y, accent) => {
    box(x, y, 24, 15, '#202132');
    box(x + 2, y + 2, 20, 10, '#40586c');
    box(x + 4, y + 4, 13, 1, accent);
    box(x + 4, y + 8, 8, 1, '#aec2c7');
    box(x + 10, y + 14, 4, 4, '#24263b');
    box(x + 7, y + 17, 10, 2, '#262438');
  };
  const bookcase = (x, y, light) => {
    box(x, y, 24, 37, '#302738');
    box(x + 2, y + 2, 20, 34, '#a17676');
    for (let shelf = 0; shelf < 3; shelf++) {
      box(x + 3, y + 5 + 10 * shelf, 18, 7, '#483d51');
      box(x + 5, y + 6 + 10 * shelf, 2, 5, light);
      box(x + 10, y + 6 + 10 * shelf, 3, 5, '#8daba9');
      box(x + 16, y + 7 + 10 * shelf, 3, 4, '#cb9a80');
    }
  };
  const window = (x, y, w, light) => {
    box(x, y, w, 30, '#292638');
    box(x + 3, y + 4, w - 6, 22, '#56667e');
    box(x + 4, y + 6, w - 8, 4, light);
    for (let dx = 12; dx <= w - 12; dx += 14) box(x + dx, y + 4, 2, 22, '#393b54');
    box(x - 2, y + 28, w + 4, 3, '#98859f');
  };
  for (const [role, { room: [left, top, size, floor], wall, trim, color }] of Object.entries(roles).filter(([, role]) => role.room)) {
    box(left - 3, top - 3, size + 6, floor - top + 13, '#282233');
    box(left, top, size, floor - top, wall);
    box(left, top, size, 3, trim);
    box(left + 1, top + 4, size - 2, 7, '#252333');
    box(left, floor - 16, size, 16, '#574559');
    for (let i = 0; i < size; i += 18) {
      box(left + i, floor - 9, Math.min(16, size - i), 1, trim);
      box(left + i, floor - 4, Math.min(14, size - i), 1, '#382f43');
    }
    window(left + 61, top + 25, 81, trim);
    plant(left + 18, floor - 33);
    bookcase(left + size - 34, floor - 71, color);
    if (role === 'executor' || role === 'marketing') {
      desk(left + 44, floor - 37);
      monitor(left + 51, floor - 55, color);
      desk(left + 103, floor - 37);
      monitor(left + 110, floor - 55, color);
    } else {
      desk(left + 63, floor - 38, 70);
      monitor(left + 76, floor - 56, color);
      box(left + 110, floor - 42, 13, 4, '#d8d0bd');
    }
    box(left + 2, top + 14, 3, floor - top - 19, '#272537');
    box(left + size - 3, top + 14, 3, floor - top - 19, '#272537');
  }
  for (const { left, right, y } of platforms) {
    const span = right - left;
    box(left, y, span, 10, '#3c3148');
    box(left, y, span, 2, '#a991a3');
    for (let x = left + 5; x < right - 3; x += 12) box(x, y + 5, 5, 1, '#79637d');
  }
  box(233, ground + 2, 22, 3, '#a89a9e');
  box(238, ground + 6, 12, 1, '#a4ca84');
}

function paintCharacter(ctx, x, foot, suit, { player, facing = 1, walking = false, marker, step = 0, selected = false } = {}) {
  const y = foot - 22;
  const box = (dx, dy, w, h, color) => rect(ctx, x + dx, y + dy, w, h, color);
  box(-8, 21, 16, 2, '#241e31');
  if (selected) box(-9, 23, 18, 2, '#eaf69a');
  box(-6, 2, 12, 11, '#282332');
  box(-5, 4, 10, 8, '#e9b69f');
  box(-6, 0, 11, 5, player ? '#8c643e' : '#504153');
  box(-6, 4, 2, 4, player ? '#8c643e' : '#504153');
  box(facing === 1 ? -1 : -4, 7, 2, 2, '#392830');
  box(facing === 1 ? 3 : 0, 7, 2, 2, '#392830');
  box(-6, 12, 12, 6, suit);
  box(-3, 12, 6, 2, '#f4d6d1');
  box(-5, 18, 3, walking && step ? 3 : 4, '#2b2538');
  box(2, 18, 3, walking && !step ? 3 : 4, '#2b2538');
  if (marker) {
    box(6, -4, 6, 6, '#282237');
    box(7, -3, 4, 4, marker);
  }
  if (player) {
    box(-3, -6, 7, 2, '#f1faad');
    box(-1, -4, 3, 2, '#f1faad');
  }
}

export function mountOffice({ canvas, screen, controls, onSelect, onHint }) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = width;
  backdrop.height = height;
  paintOffice(backdrop.getContext('2d'));
  const player = newPlayer();
  const actions = { left: false, right: false, up: false, down: false };
  const keyActions = {
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    ArrowUp: 'up', KeyW: 'up', Space: 'up', ArrowDown: 'down', KeyS: 'down', KeyE: 'use', Enter: 'use'
  };
  let avatars = [];
  let selected = null;
  let frame = 0;
  let time = 0;
  let visible = false;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  function paint(now) {
    ctx.drawImage(backdrop, 0, 0);
    for (const avatar of avatars) {
      const active = avatar.state === 'working' && !avatar.interrupted && !reduced.matches;
      const bob = active && Math.floor(now / 350) % 2 === 1 ? 1 : 0;
      paintCharacter(ctx, avatar.x, avatar.y - bob, roles[avatar.role].color, {
        marker: statusColor(avatar), selected: selected === avatar.id
      });
    }
    paintCharacter(ctx, player.x, player.y, '#dae88b', {
      player: true, facing: player.facing, walking: actions.left || actions.right, step: Math.floor(now / 110) % 2
    });
  }

  function tick(now) {
    const dt = time ? Math.min((now - time) / 1000, 0.035) : 0.016;
    time = now;
    advancePlayer(player, actions, dt);
    actions.up = false;
    actions.down = false;
    paint(now);
    frame = requestAnimationFrame(tick);
  }

  function interaction() {
    const nearby = avatars.filter(agent => Math.abs(player.y - agent.y) <= 28 && Math.abs(player.x - agent.x) <= 37)
      .sort((a, b) => Math.abs(player.x - a.x) - Math.abs(player.x - b.x))[0];
    if (nearby) onSelect(nearby.id);
    else onHint('Aproxime-se de um boneco para ver sua ficha.');
  }

  function move(action, pressed) {
    if (action === 'use') {
      if (pressed) interaction();
    } else {
      actions[action] = pressed;
    }
  }

  screen.addEventListener('keydown', event => {
    const action = keyActions[event.code];
    if (!action || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (!event.repeat || action === 'left' || action === 'right') move(action, true);
  });
  screen.addEventListener('keyup', event => {
    const action = keyActions[event.code];
    if (action === 'left' || action === 'right') move(action, false);
  });
  screen.addEventListener('blur', () => { actions.left = false; actions.right = false; });
  screen.addEventListener('click', event => {
    screen.focus({ preventScroll: true });
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * width / bounds.width;
    const y = (event.clientY - bounds.top) * height / bounds.height;
    const hit = avatars.findLast(agent => Math.abs(x - agent.x) < 9 && y >= agent.y - 25 && y <= agent.y + 3);
    if (hit) onSelect(hit.id);
  });
  for (const button of controls.querySelectorAll('[data-office-control]')) {
    const action = button.dataset.officeControl;
    const continuous = action === 'left' || action === 'right';
    if (!continuous) {
      button.addEventListener('click', () => move(action, true));
      continue;
    }
    button.addEventListener('pointerdown', event => {
      button.setPointerCapture(event.pointerId);
      move(action, true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, () => move(action, false));
    }
    button.addEventListener('click', event => {
      if (event.detail !== 0) return;
      move(action, true);
      advancePlayer(player, actions, 0.12);
      move(action, false);
    });
  }
  window.addEventListener('blur', () => { actions.left = false; actions.right = false; });

  return {
    render(team, current) {
      avatars = placeTeam(team);
      selected = current;
      if (!visible) paint(0);
    },
    show(next) {
      if (next === visible) return;
      visible = next;
      if (next) frame = requestAnimationFrame(tick);
      else {
        cancelAnimationFrame(frame);
        time = 0;
        actions.left = false;
        actions.right = false;
      }
    }
  };
}
