// The Learn page (learn.js): one message drawn (messageNode; the side panel and the Notebook draw
// theirs with it too), its header, its folds, its earlier versions and what it answers or grades.
// Its state: what the learner opened or folded (openMeta, openFolds, ctxOpen), and the earlier
// version on screen (shownVersion).
import { h, $, skillById, levelOf, lvClass, fmtDate, fmtTime, shortId, navLink } from './util.js';
import { renderInto } from './rich.js';
import { plain } from './md.js';
import { icon } from './icons.js';
import { app, go, hrefTo } from './app.js';
import { openDock, togglePin, isPinned, renderDock, showBlock } from './panels.js';
import { trackOf, questionText, splitToTutor, noteOnly } from './journal.js';
import { echoForm } from './answer.js';
import { filesNode } from './attach.js';
import { t, tn, ts } from './i18n.js';
import { pickQuestion, thread } from './learn.js';
import { merged, curTrack, offersAnswerThis, curPending, ordered, lessonEntry, visible } from './learn-threads.js';
import { wireChoices } from './learn-picks.js';
import { takeAnchor, reveal } from './learn-place.js';
import { setQuote } from './learn-drafts.js';

// which agent and model wrote an entry (app/agent.js author; a session divider: which one started),
// for a tooltip: "claude-opus-5-5", "codex · gpt-6.2-sol". Older entries have neither: ''.
export const authorOf = e => (e.model ? (e.agent && e.agent !== 'claude' ? `${e.agent} · ${e.model}` : e.model) : e.agent || '') + (e.effort ? ` · ${t('effort {level}', { level: e.effort })}` : '');

const KIND = { answer: [t('Answer|noun'), 'send'], ask: [t('Question'), 'ask'], action: [t('Button'), 'chev'], start: [t('New topic'), 'plus'] };
const VERDICT = { correct: t('✓ Correct'), partial: t('◐ Partly right'), wrong: t('✗ Not quite'), skipped: t('↷ Skipped') };
// App talk (e._meta: "About the app", --meta replies, entries the tutor tagged) is dimmed and folded
// to one line in the conversation. Open: the ones that arrived while the page was open, or opened by hand.
const openMeta = new Set();
export function keepOpen(id, on) { if (on) openMeta.add(id); else openMeta.delete(id); }
// A message the tutor corrected (`post --corrects`, journal.js applyCorrections) shows its current
// text where it always stood, says so (a "corrected" badge and a line with what changed), and keeps
// every earlier version one click away: nothing the learner read disappears without a trace.
// shownVersion: message id -> index into e.versions of the earlier version on screen.
const shownVersion = new Map();
export function showCurrent(id) { shownVersion.delete(id); }
// Lines the learner began with ">" are said to the tutor, not part of the answer (journal.js
// splitToTutor; the server stores them apart, in e.toTutor). They are shown as what they are: a
// small amber slip under the answer, or alone when the message was only that (noteOnly: no
// lesson entry, but not "about the app" either, so it is neither dimmed nor folded).
const TO_TUTOR_TIP = t('Said to the tutor, not part of your answer: lines you begin with > are kept out of the learning record (the wiki, the session pages, the stats)');
// the "?" lines of a learner's answer or ask, or null when it has none
const ownAsks = (e, src = e.text) => { if (e.role !== 'user' || !['answer', 'ask'].includes(e.kind) || !String(src || '').includes('?')) return null; const sp = splitToTutor(src, { quoted: !!e.quote }); return sp.asks.length ? sp : null; };
const toTutorSlip = (e, label) => h('div', { class: 'to-tutor', title: TO_TUTOR_TIP },
  label ? h('span', { class: 'tt-label' }, icon('prompt'), t('To the tutor')) : null,
  h('div', { class: 'tt-text', text: e.toTutor }));
export function messageNode(e, opts = {}) {
  const { compact = false, pinnable = false } = opts;
  const tutor = e.role === 'tutor';
  const note = noteOnly(e), appTalk = e._meta && !note;
  // (the versions the learner saw: corrections made while it was held are not theirs to see, #214)
  const vers = (e.versions || []).slice(e._unseen || 0), nV = vers.length, corr = nV ? e.corrected : null;
  const vi = nV && shownVersion.has(e.id) ? Math.min(shownVersion.get(e.id), nV - 1) : -1;   // -1: the current text
  const showVersion = i => { if (i < 0 || i >= nV) shownVersion.delete(e.id); else shownVersion.set(e.id, i); art.replaceWith(messageNode(e, opts)); if (!compact) takeAnchor(); };
  const folded = appTalk && !compact && !openMeta.has(e.id);
  const art = h('article', { class: `msg ${tutor ? 'msg-tutor' : 'msg-user'} kind-${note ? 'note' : e.kind} hl-scope` + (e.imported ? ' imported' : '') + (appTalk ? ' msg-meta' : '') + (folded ? ' folded' : ''),
    id: compact ? null : 'm-' + e.id, 'data-id': e.id });
  const fold = () => toggleMeta(e, art);
  const head = h('header', { class: 'msg-head' });
  head.append(h('span', { class: 'who' }, tutor ? icon('bulb') : null, tutor ? t('Tutor') : t('You')));
  if (note) head.append(h('span', { class: 'kind-tag', title: TO_TUTOR_TIP }, icon('prompt'), t('To the tutor')));
  else if (e._meta) head.append(h('span', { class: 'kind-tag meta-tag', title: t('About the app, not the lesson: kept out of the wiki, the session pages and the stats') }, icon('feedback'), t('About the app')));
  else if (!tutor && KIND[e.kind]) {
    const nq = e.kind === 'answer' ? ownAsks(e)?.asks.length || 0 : 0;
    head.append(h('span', { class: 'kind-tag', title: nq ? t('Your answer, with questions of your own in it (the lines you began with ?)') : null }, icon(KIND[e.kind][1]), KIND[e.kind][0] + (nq ? tn(nq, ' + {n} question', ' + {n} questions') : '')));
  }
  if (e.kind === 'action') head.append(h('span', { class: 'action-text', text: ts(e.text), title: ts(e.text) }));
  else if (folded) head.append(h('button', { class: 'meta-preview', title: t('Show the whole message'), text: plain(e.text || '', 240), onclick: fold }));
  if (e.imported) head.append(h('span', { class: 'imported-tag', title: t('Imported from a terminal session'), text: t('terminal') }));
  // one conversation: every lesson message says its thread, a letter by who wrote it
  if (!compact && merged() && (e.role === 'user' || e.kind === 'message') && !e._meta && e.ts >= (app.d.tracks.since || '')) {
    const T = trackOf(e), title = app.d.tracks.titles?.[T];
    head.querySelector('.who').after(h('span', { class: `thread-mark t-${T}`, title: t('Thread {t}', { t: T.toUpperCase() }) + (title ? ': ' + title : ''), text: T.toUpperCase() }));
  } else if (e.track === 'b' && (compact || !curTrack())) head.append(h('span', { class: 'track-chip', title: t('From the second thread'), text: t('thread B') }));
  const g = app.d.grades.get(e.id);
  if (g) head.append(h('span', { class: `badge verdict-${g.verdict}`, title: (g.regraded ? t('Changed from {verdict}', { verdict: VERDICT[g.regraded.from] || ts(g.regraded.from) }) + (g.note ? ': ' : '') : '') + (g.note || ''), text: VERDICT[g.verdict] || ts(g.verdict) }));
  if (e.queue) {
    const open = !compact && app.d.queue.some(q => q.id === e.id);
    head.append(h('span', { class: 'kind-tag queue-tag' + (open ? ' open' : ''), title: t('A review question the tutor prepared ahead, so the next one is here as soon as you have answered: one at a time, each graded on its own') }, icon('quiz'), open ? t('Review question') : t('Review')));
    if (open) head.append(h('button', { class: 'btn btn-tiny answer-this writes', 'data-q': e.id, hidden: !offersAnswerThis(e.id), title: t('Put this question in the answer box'), onclick: () => pickQuestion(e.id) }, t('Answer this')));
  } else if (tutor && e.question && !compact && !e._meta) {
    // the thread's own question, open next to a review question: it can be picked from its message too
    // (it had no button, and the box offers the question shown last, so an older one was only in the strip)
    // The button is there from the start and shown while it applies (markPending): this message is
    // not drawn again when another question becomes open next to it.
    if (merged() || (curTrack() && trackOf(e) === curTrack())) head.append(h('button', { class: 'btn btn-tiny answer-this writes', 'data-q': e.id, hidden: !offersAnswerThis(e.id), title: t('Put this question in the answer box'), onclick: () => pickQuestion(e.id) }, t('Answer this')));
  }
  const wd = tutor && e.question && app.d.withdrawn?.get(e.id);
  if (wd) art.classList.add('q-withdrawn');
  if (wd) head.append(h('span', { class: 'badge badge-withdrawn', title: t('The tutor withdrew this question at {time}: it no longer waits for an answer', { time: fmtTime(wd.ts) }) + (wd.note ? '. ' + wd.note : ''), text: t('withdrawn') }));
  if (corr) head.append(h('span', { class: 'badge badge-corrected', title: t('The tutor corrected this message at {time}', { time: fmtTime(corr.ts) }) + (corr.note ? ': ' + corr.note : ''), text: t('corrected') }));
  for (const sid of e._meta ? [] : e._skills || []) {   // app talk belongs to no skill
    const s = skillById(app.topic.meta, sid);
    // about a foundation (knowledge from outside the topic): it lives in the tree, not in a skill panel
    const fd = s ? null : (app.topic.meta.foundations || []).find(x => x.id === sid);
    if (fd) { head.append(navLink(hrefTo('tree', sid), { class: 'chip chip-skill chip-found ' + lvClass(fd.level ?? 0), text: fd.name || sid, title: t('Foundation (outside this topic): {name}', { name: fd.name || sid }), onclick: () => go('tree', sid) })); continue; }
    head.append(navLink(hrefTo('wiki', 'skill', sid), { class: 'chip chip-skill ' + lvClass(s ? levelOf(s.node) : 0), text: sid, title: s ? t('{name} (open skill)', { name: s.name }) : '', onclick: () => openDock('skill', sid) }));
  }
  const ctx = tutor && e.kind === 'message' && !e._meta && !folded ? gradeContext(e, compact, art, head) : null;
  if (ctx) head.append(ctx.handle);
  else if (tutor && e.kind === 'message' && !e._meta && !folded) { const rh = replyHandle(e, compact); if (rh) head.append(rh); }
  if (!folded || e.kind === 'action') head.append(h('span', { class: 'spacer' }));
  head.append(h('time', { title: e.ts + (authorOf(e) ? '\n' + t('Written by {who}', { who: authorOf(e) }) : ''), text: compact ? shortId(e.id) : fmtTime(e.ts) }));
  if (!compact) head.append(navLink(hrefTo('learn', 'm', e.id), { class: 'msg-id', title: t('Open this message in the side panel'), text: '#' + e.id.split('.')[1], onclick: () => openDock('msg', e.id) }));
  if (appTalk && !compact) head.append(h('button', { class: 'icon-btn meta-fold' + (folded ? '' : ' open'), title: folded ? t('Show the whole message') : t('Fold it away'), onclick: fold }, icon('chev')));
  if (tutor && !folded && (!compact || pinnable)) {
    const pinned = isPinned(e.id);
    head.append(h('span', { class: 'head-actions' },
      h('button', { class: 'icon-btn' + (pinned ? ' on' : ''), title: pinned ? t('Unpin from the side panel') : t('Pin to the side panel (keep it visible while answering)'),
        onclick: ev => { togglePin(e.id); ev.currentTarget.classList.toggle('on'); renderDock(); } }, icon('pin')),
      h('button', { class: 'icon-btn writes', title: t('Ask about this message'), onclick: () => setQuote(e.id, plain(e.text, 300)) }, icon('ask'))));
  }
  art.append(head);
  if (folded) return art;
  if (ctx?.open) art.append(ctx.block());
  if (e.quote && !tutor) {
    const q = app.d.byId.get(e.quote);
    // (in the side panel at the words they quoted, marked: their quote is a passage of it, panels.js findBlock)
    const said = (String(e.text || '').match(/^\s*>\s?(.+)$/m) || [])[1];
    if (q) art.append(navLink(hrefTo('learn', 'm', q.id), { class: 'quote-ref', onclick: () => { openDock('msg', q.id); if (said) requestAnimationFrame(() => showBlock(document.querySelector('#dock'), `"${said}"`)); } }, icon('link'), t('About '), h('b', { text: shortId(q.id) })));
  }
  if (corr) {
    const when = ts => `${ts.slice(0, 10) === e.ts.slice(0, 10) ? '' : fmtDate(ts.slice(0, 10)) + ', '}${fmtTime(ts)}`;
    art.classList.toggle('showing-prev', vi >= 0);
    art.append(vi < 0
      ? h('div', { class: 'corrected-line' }, h('b', { text: t('Corrected {when}', { when: when(corr.ts) }) }), corr.note ? h('span', { class: 'corrected-note', text: corr.note }) : null,
        h('button', { class: 'btn btn-tiny prev-version', title: t('Show what this message said before the correction'), onclick: () => showVersion(nV - 1) }, nV > 1 ? t('Earlier versions ({n})', { n: nV }) : t('Earlier version')))
      : h('div', { class: 'corrected-line prev' }, h('b', { text: nV > 1 ? t('Earlier version {i} of {n}', { i: vi + 1, n: nV }) : t('Earlier version') }),
        h('span', { class: 'corrected-note', text: t('as posted {when}; the tutor corrected it since', { when: when(vers[vi].ts) }) + (corr.note ? ': ' + corr.note : '') }),
        vi > 0 ? h('button', { class: 'btn btn-tiny', onclick: () => showVersion(vi - 1) }, t('Older')) : null,
        vi < nV - 1 ? h('button', { class: 'btn btn-tiny', onclick: () => showVersion(vi + 1) }, t('Newer')) : null,
        h('button', { class: 'btn btn-tiny btn-primary cur-version', onclick: () => showVersion(-1) }, t('Back to the corrected one'))));
  }
  if (e.kind !== 'action' && !note) {
    const body = h('div', { class: 'md msg-body' });
    art.append(body);
    const src = (vi >= 0 ? vers[vi].text : e.text) || '';
    // a line the learner began with "?" is a question of theirs: a paragraph of its own, marked
    // violet where it stands in the message (journal.js splitToTutor)
    const own = ownAsks(e, src);
    // (its skills, for the glossary words that mean one thing in one chapter and another in the next: terms.js)
    renderInto(body, own ? src.split('\n').map((l, i) => (own.askLines[i] ? `\n${l}\n` : l)).join('\n') : src, { scope: false, skills: e._meta ? null : e._skills });
    if (own) for (const p of body.querySelectorAll(':scope > p')) if (/^\?(?![?!])/.test(p.textContent)) p.classList.add('own-q');
    keepFolds(body, e.id);
    if (!tutor && e.form) echoForm(body, e, app.d.byId.get(e.replyTo));
  }
  if (e.files?.length) art.append(filesNode(e, app.topic.slug));
  if (e.toTutor && !tutor) art.append(toTutorSlip(e, !note));
  if (tutor && e.question && !compact && curPending()?.id === e.id) art.classList.add('pending-q');
  if (tutor && e.question) wireChoices(art);
  return art;
}
// A :::nitty or :::details fold the learner opened stays open when its message is drawn again (a
// correction, a grade arriving, a reload into new code, the other copy in the dock): drawn anew it
// would close and throw them out of the depth they were reading (#160). Per message and fold (its
// title, then its place among folds of that title), for as long as the tab lives.
const FOLDS = 'learn:openFolds';
const openFolds = (() => { try { return new Map(JSON.parse(sessionStorage.getItem(FOLDS)) || []); } catch { return new Map(); } })();
function keepFolds(body, id) {
  const seen = new Map();
  for (const d of body.querySelectorAll('details.callout')) {
    const t = d.querySelector(':scope > summary')?.textContent || '', n = (seen.get(t) || 0) + 1;
    seen.set(t, n);
    const k = `${n}:${t}`;
    if (openFolds.get(id)?.includes(k)) d.open = true;
    d.addEventListener('toggle', () => {
      const s = new Set(openFolds.get(id) || []);
      if (d.open) s.add(k); else s.delete(k);
      openFolds.delete(id);
      if (s.size) openFolds.set(id, [...s]);
      while (openFolds.size > 300) openFolds.delete(openFolds.keys().next().value);
      try { sessionStorage.setItem(FOLDS, JSON.stringify([...openFolds])); } catch {}
    });
  }
}
// A reply that grades an answer carries its context: the question it grades and what the learner
// said, from the grade itself (`post --grade` stores the answer and its question), so no tutor has
// to type it (#143). Typed as a header it read heavy in an active session (#148: the learner,
// 2026-12-04, would rather it were hidden while it is right there, and shown when they come back
// to it). So: a "re: …" handle in the header, opened by a click; shown open when the answer and
// its question are not right above the reply in the conversation as shown (other messages came
// between: the other thread, a side question) or the question is more than half an hour older.
const ctxOpen = new Map();   // message id -> opened (true) or folded (false) by hand
const CONTEXT_AWAY = 30 * 60e3;
// the grade a tutor message was posted with: `post --grade` appends it right before, same moment
function gradeFor(e) {
  const d = app.d;
  if (!d._gradeFor) {
    d._gradeFor = new Map();
    const J = app.topic.journal;
    for (let i = 1; i < J.length; i++) { const g = J[i - 1], m = J[i]; if (m.role === 'tutor' && m.kind === 'message' && g.kind === 'grade' && g.ts === m.ts) d._gradeFor.set(m.id, g); }
  }
  return d._gradeFor.get(e.id) || null;
}
// each lesson message's place among those shown (one conversation, or the thread on screen)
function shownLessonIdx() {
  const d = app.d, key = merged() ? 'm' : curTrack() || '-';
  if (d._lessonIdx?.key !== key) { const m = new Map(), list = []; for (const x of ordered()) if (lessonEntry(x) && visible(x)) { m.set(x.id, list.length); list.push(x); } d._lessonIdx = { key, m, list }; }
  return d._lessonIdx.m;
}
// A reply that grades nothing still answers a message of theirs (post's replyTo: their last message
// in the thread when it was posted). Read right under it, nothing needs saying. Come back to it
// past the other thread, a side question or half an hour, and "what was this about?" sent the
// learner scrolling (#273: "let it have some reference that I can click and be scrolled back to
// it"). So then a "re: …" handle in its header, with their own words, that leads to their message.
// Only for the replies of the tutor's turn right after it: replyTo also names it on a message
// posted a day later in a quiet thread (a new review question), which answers nothing of theirs.
const REPLY_TURN = 20 * 60e3;
function replyHandle(e, compact) {
  const d = app.d, a = !compact && e.replyTo ? d.byId.get(e.replyTo) : null;
  if (!a || !lessonEntry(a) || a.role !== 'user' || a.kind === 'start') return null;
  if (!d._firstReply) { d._firstReply = new Map(); for (const x of app.topic.journal) if (x.role === 'tutor' && x.kind === 'message' && x.replyTo && !d._firstReply.has(x.replyTo)) d._firstReply.set(x.replyTo, x.ts); }
  if (Date.parse(e.ts) - Date.parse(d._firstReply.get(a.id) || e.ts) > REPLY_TURN) return null;
  // right under it: nothing between but other replies to it, and not long ago
  const idx = shownLessonIdx(), ie = idx.get(e.id), ia = idx.get(a.id), list = d._lessonIdx.list;
  const near = Date.parse(e.ts) - Date.parse(a.ts) <= CONTEXT_AWAY && ie != null && ia != null && ia < ie
    && list.slice(ia + 1, ie).every(x => x.role === 'tutor' && x.replyTo === a.id);
  if (near) return null;
  // their own words: not the lines of the tutor's they quoted (> …), nor the ? that marks a question
  const own = String(a.kind === 'action' ? ts(a.text || '') : a.text || a.toTutor || '').split('\n').filter(l => !/^\s*>/.test(l)).join('\n').replace(/^\s*\?\s*/gm, '');
  const words = plain(own, 90) || shortId(a.id);
  return navLink(hrefTo('learn', 'm', a.id), { class: 're-handle re-reply', title: t('It answers your message of {time}: “{text}”. Click to go to it', { time: fmtTime(a.ts), text: plain(own, 240) }),
    onclick: () => reveal(a.id) }, icon('link'), h('span', { class: 're-t', text: t('re: ') + '“' + words + '”' }));
}
function contextFar(e, a, q) {
  if (q && Date.parse(e.ts) - Date.parse(q.ts) > CONTEXT_AWAY) return true;
  const idx = shownLessonIdx(), ie = idx.get(e.id), ia = idx.get(a.id), iq = q ? idx.get(q.id) : ia - 1;
  return ie == null || ia == null || iq == null || ie - ia > 1 || ia - iq > 1;
}
function gradeContext(e, compact, art, head) {
  const g = gradeFor(e), a = g && app.d.byId.get(g.target);
  if (!a) return null;
  const q = app.d.byId.get(g.questionId || a.replyTo) || null;
  const qt = q ? plain(questionText(q.text) || q.text, 240) : '';
  const open = ctxOpen.has(e.id) ? ctxOpen.get(e.id) : !compact && contextFar(e, a, q);
  const row = (label, text, id, extra) => h('div', { class: 'gc-row' }, h('span', { class: 'gc-l', text: label }), extra || null,
    h('button', { class: 'gc-text', title: t('Show it in the conversation'), onclick: () => reveal(id) }, text));
  const block = () => h('div', { class: 'grade-ctx' },
    q ? row(t('Question'), qt, q.id) : null,
    row(t('You said'), plain(a.text, 240) || '…', a.id, (v => h('span', { class: `badge verdict-${v}`, text: VERDICT[v] || ts(v) }))(app.d.grades?.get(g.target)?.verdict || g.verdict)));
  const handle = h('button', { class: 're-handle' + (open ? ' open' : ''), title: t('What this grades: the question and your answer. Click to show or hide them'),
    onclick: () => {
      const cur = art.querySelector(':scope > .grade-ctx'), now = !cur;
      ctxOpen.set(e.id, now);
      if (now) head.after(block()); else cur.remove();
      handle.classList.toggle('open', now);
    } }, icon('link'), h('span', { class: 're-t', text: t('re: ') + (q ? plain(questionText(q.text) || q.text, 90) : t('your answer')) }));
  return { open, handle, block };
}
function toggleMeta(e, art) {
  if (openMeta.has(e.id)) openMeta.delete(e.id); else openMeta.add(e.id);
  const n = messageNode(e, art.id ? {} : { compact: true });
  art.replaceWith(n);
  // folding a long message whose top is above the window: keep its (now one-line) header in sight
  const sc = $('#threadScroll');
  if (!sc || !thread?.contains(n)) return;
  const above = n.getBoundingClientRect().top - sc.getBoundingClientRect().top;
  if (above < 0) sc.scrollTop += above - 8;
  takeAnchor();
}
