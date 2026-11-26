import { attentionNotices } from './dispatch.mjs';

const readKey = 'valemind:atividade:lidas';
const statusTag = { alert: 'Ação necessária', answer: 'Resposta', update: 'Andamento', info: 'Escritório' };

function stableId(value) {
  let hash = 0;
  for (const char of value) hash = (Math.imul(31, hash) + char.codePointAt(0)) | 0;
  return hash.toString(36);
}

export function missionActivity(missions) {
  return missions.slice(0, 9).flatMap((mission, index) => {
    const section = mission.title;
    const item = (id, kind, title, body, extra = {}) => ({
      id: mission.id + ':' + id, kind, title, body, section, ...extra
    });
    const alerts = mission.question && index === 0 ? [
      item('question:' + mission.question.id, 'alert', 'O Orquestrador perguntou', mission.question.text, {
        detail: mission.question.reason, reply: { missionId: mission.id, questionId: mission.question.id }
      })
    ] : attentionNotices(mission).map(notice => item('attention:' + stableId(notice.title + notice.action + (notice.reason ?? '')),
      'alert', notice.title, notice.action, { detail: [notice.reason, notice.context].filter(Boolean).join('\n\n') }));
    if (mission.connection && mission.active) alerts.push(item('connection:' + stableId(mission.connection), 'alert', 'Conexão do Orca', mission.connection));
    const jobs = mission.jobs.filter(job => !job.superseded);
    const replies = jobs.filter(job => job.status === 'done' && job.summary).reverse().map(job =>
      item('response:' + (job.id ?? job.role) + ':' + stableId(job.summary), 'answer', job.name, job.summary, { docId: job.docId }));
    const status = mission.canceled ? 'Operação encerrada' : mission.active ? 'Equipe em operação' :
      mission.completed === (mission.total ?? jobs.length) ? 'Operação concluída' : 'Operação finalizada';
    return [...alerts, ...replies, item('progress:' + status + ':' + mission.completed, 'update', status,
      mission.completed + ' de ' + (mission.total ?? jobs.length) + ' etapas concluídas')];
  });
}

export function createActivity({ escape, reply, openDoc }) {
  const rail = document.querySelector('#activity-rail');
  const list = document.querySelector('#activity-list');
  const toggle = document.querySelector('#activity-toggle');
  const mobile = matchMedia('(max-width: 1080px)');
  let missions = [];
  let local = [];
  let read = new Set();
  let filter = 'all';
  let signature = '';
  let sending;
  let failure = '';
  const drafts = new Map();
  try {
    const previouslyRead = JSON.parse(localStorage.getItem(readKey) || '[]');
    if (Array.isArray(previouslyRead)) read = new Set(previouslyRead);
  } catch { /* preserve activity during this visit */ }

  const events = () => {
    const queue = missionActivity(missions);
    return [...queue.filter(entry => entry.kind === 'alert'), ...queue.filter(entry => entry.kind === 'answer'),
      ...local, ...queue.filter(entry => entry.kind === 'update')].slice(0, 80);
  };

  function mark(ids) {
    for (const id of ids) read.add(id);
    try { localStorage.setItem(readKey, JSON.stringify([...read].slice(-240))); } catch { /* optional unread memory */ }
  }

  function show(open) {
    if (!mobile.matches) {
      rail.focus({ preventScroll: false });
      return;
    }
    rail.toggleAttribute('data-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    document.querySelector('#activity-backdrop').hidden = !open;
    if (open) rail.focus();
    else toggle.focus();
  }

  function render(force = false) {
    const items = events();
    const unread = items.filter(entry => !read.has(entry.id)).length;
    const urgent = items.filter(entry => entry.kind === 'alert').length;
    document.querySelector('#activity-unread').textContent = unread || '';
    document.querySelector('#activity-count').textContent = unread ? unread + (unread === 1 ? ' nova' : ' novas') : '';
    document.querySelector('#activity-alert-filter').textContent = urgent ? 'Pendências (' + urgent + ')' : 'Pendências';
    document.querySelector('#activity-read').disabled = !unread;
    const itemsToShow = filter === 'alerts' ? items.filter(entry => entry.kind === 'alert') : items;
    const updated = JSON.stringify([itemsToShow, unread, failure, sending]);
    if (!force && (updated === signature || list.contains(document.activeElement) && document.activeElement.matches('textarea'))) return;
    signature = updated;
    const expanded = new Set([...list.querySelectorAll('details[open]')].map(node => node.dataset.activityId));
    list.innerHTML = itemsToShow.length ? itemsToShow.map(entry => `<article class="activity-event activity-${entry.kind}${read.has(entry.id) ? '' : ' unread'}">
      <div class="activity-meta"><span>${statusTag[entry.kind]}</span>${entry.section ? `<small>${escape(entry.section)}</small>` : ''}</div>
      <h3>${escape(entry.title)}</h3>
      <p>${escape(entry.body.length > 290 && !entry.reply ? entry.body.slice(0, 290) + '…' : entry.body)}</p>
      ${entry.detail || entry.body.length > 290 && !entry.reply ? `<details data-activity-id="${escape(entry.id)}"${expanded.has(entry.id) ? ' open' : ''}>
        <summary>Ver mensagem completa</summary><p>${escape([entry.body.length > 290 && !entry.reply ? entry.body : '', entry.detail].filter(Boolean).join('\n\n'))}</p></details>` : ''}
      ${entry.reply ? `<form class="form rail-reply" data-reply-id="${escape(entry.id)}">
        <label>Responder ao Orquestrador<textarea name="activityAnswer" maxlength="4000" rows="3" required>${escape(drafts.get(entry.id) ?? '')}</textarea></label>
        ${failure ? `<p class="small error" role="alert">${escape(failure)}</p>` : ''}
        <button class="button primary btn-sm" type="submit"${sending ? ' disabled' : ''}>${sending ? 'Enviando…' : 'Enviar resposta'}</button></form>` : ''}
      ${entry.docId ? `<button type="button" class="text-link-inline activity-doc" data-activity-doc="${escape(entry.docId)}">Abrir entrega</button>` :
        entry.kind !== 'info' && !entry.reply ? '<a class="text-link-inline" href="#missoes">Ver operação</a>' : ''}
    </article>`).join('') : `<div class="activity-empty"><span class="activity-empty-icon" aria-hidden="true"></span>
      <p>${filter === 'alerts' ? 'Nenhuma pendência agora.' : 'Aguardando atividade'}</p>
      ${filter === 'all' ? '<small>Respostas e alertas das equipes aparecem aqui.</small>' : ''}</div>`;
  }

  document.querySelector('#activity-read').addEventListener('click', () => { mark(events().map(event => event.id)); render(true); });
  toggle.addEventListener('click', () => show(!rail.hasAttribute('data-open')));
  document.querySelector('#activity-close').addEventListener('click', () => show(false));
  document.querySelector('#activity-backdrop').addEventListener('click', () => show(false));
  document.querySelector('#activity-filters').addEventListener('click', event => {
    const button = event.target.closest('[data-activity-filter]');
    if (!button) return;
    filter = button.dataset.activityFilter;
    for (const control of document.querySelectorAll('[data-activity-filter]')) control.setAttribute('aria-pressed', String(control === button));
    render(true);
  });
  rail.addEventListener('input', event => {
    const id = event.target.form?.dataset.replyId;
    if (id) drafts.set(id, event.target.value);
  });
  rail.addEventListener('submit', async event => {
    const id = event.target.dataset.replyId;
    if (!id) return;
    event.preventDefault();
    const entry = events().find(item => item.id === id && item.reply);
    const answer = new FormData(event.target).get('activityAnswer')?.trim();
    if (!entry || !answer || sending) return;
    failure = '';
    sending = id;
    render(true);
    try {
      await reply(entry.reply, answer);
      drafts.delete(id);
      mark([id]);
      note('Resposta enviada ao Orquestrador.');
    } catch (error) {
      failure = error.message || 'Não foi possível enviar a resposta.';
    } finally {
      sending = null;
      render(true);
    }
  });
  rail.addEventListener('click', event => {
    if (event.target.closest('a[href="#missoes"]') && mobile.matches) show(false);
    const button = event.target.closest('[data-activity-doc]');
    if (button) {
      if (mobile.matches) show(false);
      void openDoc(button.dataset.activityDoc);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && mobile.matches && rail.hasAttribute('data-open')) show(false);
  });
  mobile.addEventListener('change', () => {
    rail.removeAttribute('data-open');
    document.querySelector('#activity-backdrop').hidden = true;
    toggle.setAttribute('aria-expanded', String(!mobile.matches));
  });

  function note(message) {
    local.unshift({ id: 'local:' + crypto.randomUUID(), kind: 'info', title: message, body: '' });
    local = local.slice(0, 10);
    render();
  }
  toggle.setAttribute('aria-expanded', String(!mobile.matches));
  render();
  return { note, update(next) { missions = next ?? []; render(); } };
}
