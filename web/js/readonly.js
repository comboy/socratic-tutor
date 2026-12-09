// A read-only copy of the app (bin/learn readonly, app/readonly.js): plain files on any static web
// server, no server code and no tutor behind them, to show someone the learning. The exported
// index.html sets window.LEARN_READONLY = { made, topics, learner } before the modules load; here
// that becomes RO, which the views read to leave out every way to write.
//
// The UI asks for its data as it does from the server (/api/…); in a copy those requests are
// answered here: the GETs the export wrote go to their files (api/topic/<slug>.json, relative, so
// the copy works at any sub-path of a site), the ones it has nothing for get an empty answer, and
// anything that would write gets a refusal made here, without a request leaving the page.
// Pictures, visuals and attached files are fetched relative to the page too (asset()).
// Outside a copy it does nothing (RO is null) and touches no browser API itself; its texts come from
// i18n.js, which translates the page's shell when it loads, so this is for the browser only.

import { applyCorrections } from './journal.js';
import { t, LOCALE } from './i18n.js';

export const RO = globalThis.LEARN_READONLY || null;
export const RO_REFUSED = t('This is a read-only copy: nothing can be changed here.');

// '/media/demo/x.png' -> 'media/demo/x.png' in a copy (relative to the page), unchanged otherwise
export const asset = p => (RO && String(p).startsWith('/') ? String(p).slice(1) : p);

// what a copy answers for what it has no file for: nothing waits, no job runs, no tutor, no update
const EMPTY = {
  '/api/status': { phase: 'offline', queued: 0, inbox: [], stalled: [], context: null, health: null, launcher: false, kind: null, listening: false, thinking: false },
  '/api/waiting': { asks: { open: [], answered: [] }, needs: { open: [], closed: [] } },
  '/api/needs': { open: [], closed: [] },
  '/api/update': { available: false, behind: 0, ahead: 0, incoming: [] },
  '/api/jobs': { running: false },
};

if (RO) {
  const real = globalThis.fetch.bind(globalThis);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const file = async (rel, init) => {
    const r = await real(rel, { ...init, method: 'GET' });
    return r.ok ? r : json({ error: t('not in this read-only copy') }, 404);
  };
  const topics = new Map();
  const topicJSON = slug => {
    if (!topics.has(slug)) topics.set(slug, file(`api/topic/${encodeURIComponent(slug)}.json`).then(r => (r.ok ? r.json() : null)).catch(() => null));
    return topics.get(slug);
  };
  globalThis.fetch = async (input, init = {}) => {
    // only the app's own absolute paths ('/api/…', '/media/…'): anything else (a vendor file, a
    // relative path) is fetched as it is
    const u = typeof input === 'string' ? input : input instanceof URL ? null : input?.url;
    if (typeof u !== 'string' || !u.startsWith('/') || u.startsWith('//')) return real(input, init);
    const method = String(init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return json({ error: RO_REFUSED }, 403);
    const p = u.split(/[?#]/)[0];
    if (p.startsWith('/api/')) {
      if (EMPTY[p]) return json(EMPTY[p]);
      // one message of another topic (a msg:<topic>/<id> link's card): from that topic's file
      const mg = p.match(/^\/api\/msg\/([a-z0-9][a-z0-9-]*)\/([^/]+)$/);
      if (mg) {
        const tp = await topicJSON(mg[1]), id = decodeURIComponent(mg[2]);
        // (as the server's: the message as corrected)
        const e = tp && applyCorrections(structuredClone(tp.journal)).find(x => x.id === id);
        if (!tp) return json({ error: t('That message is in a topic this read-only copy doesn’t have.') }, 404);
        return e ? json({ topic: tp.slug, title: tp.meta.title, media: tp.media || {}, entry: e }) : json({ error: t('That message ({id}) isn’t in this read-only copy.', { id }) }, 404);
      }
      return file(p.slice(1) + '.json', init);
    }
    if (/^\/(media|visuals|uploads)\//.test(p)) return file(u.slice(1), init);
    return real(u.slice(1), init);
  };
}

// The mark that this is a copy, in the toolbar next to the app's name (the tutor's status light,
// away and settings are not in a copy): always in view, on every page, with the day the copy was
// made (it doesn't change after).
export function markReadOnly() {
  if (!RO) return;
  document.documentElement.classList.add('readonly');
  const made = RO.made ? new Date(RO.made) : null;
  const day = made && !isNaN(made) ? made.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const b = document.createElement('span');
  b.className = 'ro-badge';
  b.id = 'roBadge';
  b.title = (day ? t('A read-only copy of this learning, made {day}.', { day }) : t('A read-only copy of this learning.')) + ' ' + t('You can read and look around everywhere; nothing here can be changed, and nothing reaches the tutor.');
  // (a phone shows "Read-only" alone: the topic's name needs the room, phone.css)
  const part = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = text; return e; };
  b.append(t('Read-only'), part('span', 'ro-more', t(' copy|readonly')));
  if (day) b.append(part('small', 'ro-more', ` · ${day}`));
  document.querySelector('.toolbar .app-mark')?.after(b);
}
