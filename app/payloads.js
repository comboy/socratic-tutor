// What the browser is sent for a topic, the topic list, the glossaries and the learner's files:
// one place, for the server's GET routes (app/server.js) and for the read-only copy, which writes
// the same answers to files (app/readonly.js). A field added here reaches both.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');
const READING = require('./readinglist');

// Everything the server sends a browser goes through this: a question's rubric (`expect`) and a
// choice question's key (`answerKey`) never leave for one, and a "rubric: …" span is hidden (store.js hideRubrics: a correction copied from
// `show` carried one to the learner's screen, 2026-12-04) in text the tutor or a job wrote (a
// message, a correction, an earlier version, the hand-over notes and log, a report, a job's log).
// The learner's own words are never rewritten: their instructions, above all, the page saves back
// whole. The tutor reads rubrics from the journal and its commands, never from here.
const TUTOR_TEXT = new Set(['text', 'newText', 'progress', 'log', 'line']);
const forBrowser = body => JSON.stringify(body, function (k, v) {
  if (k === 'expect' || k === 'answerKey' || k === 'formKey' || k === 'formRead') return undefined;   // (answerKey: a choice question's key, post --key; web/js/choice.js. formKey, formRead: an answer form's key, and what an answer comes to by it; web/js/forms.js)
  return typeof v === 'string' && TUTOR_TEXT.has(k) && this.role !== 'user' ? S.hideRubrics(v) : v;
});

function safe(fn) { try { return fn(); } catch (e) { return { error: e.message }; } }

// GET /api/topics. slugs: the topics to list (all of them by default)
const topics = (slugs = S.listTopics()) => slugs.map(slug => {
  const m = S.loadTopicMeta(slug);
  const files = S.journalFiles(slug);
  return { slug, title: m.title, last: files.length ? files[files.length - 1].slice(0, 10) : null, created: m.created || null };
});

// GET /api/topic/<slug>. among: the topics whose term pages count as "explained elsewhere"
function topic(slug, { among } = {}) {
  const d = S.topicDir(slug);
  const tags = S.readJSON(path.join(d, 'tags.json'), {}) || {};
  return {
    slug,
    meta: S.loadTopicMeta(slug),
    glossary: S.parseGlossary(S.readText(path.join(d, 'glossary.md'), '')),
    starred: (() => { try { return S.readStarred(slug).terms; } catch { return {}; } })(),   // { term: ISO time }: the learner's stars on terms (#259; web/js/panels.js)
    nativeLanguage: S.nativeLanguage(slug),
    cheatsheet: S.readText(path.join(d, 'cheatsheet.md'), ''),
    cheatsheetAt: (() => { try { return fs.statSync(path.join(d, 'cheatsheet.md')).mtime.toISOString(); } catch { return null; } })(),
    cheatsheetArchive: S.readText(path.join(d, 'cheatsheet-archive.md'), ''),   // what the sheet dropped, kept (#247)
    progress: S.readText(path.join(d, 'progress.md'), ''),
    map: safe(() => S.readJSON(path.join(d, 'map.json'), null)),
    ...require('./components').topicFiles(d),   // the components' files of the topic (app/components.js: the body's anatomy.json, when it has one)
    pages: S.readPages(slug),
    termPages: S.readTermPages(slug),
    explainedElsewhere: (() => { try { return [...S.explainedElsewhere(slug, among)]; } catch { return []; } })(),   // words another course has a page for (web/js/terms.js termStatus)
    media: S.readMedia(slug),
    notes: safe(() => S.readNotes(slug)),
    log: S.readText(path.join(d, 'log.md'), ''),
    tags,
    journal: S.readJournal(slug),
  };
}

// GET /api/glossaries: every course's glossary, for the glossary's "Other courses" switch
// (web/js/panels.js): the words, the level of each term's skill in its own course, and whether it
// has a page there; a page's date and its first paragraph, for the wiki's list of term pages
// (web/js/wiki.js)
const glossaries = (slugs = S.listTopics()) => slugs.map(slug => {
  const meta = S.loadTopicMeta(slug), pages = S.readTermPages(slug);
  const lead = text => (String(text).split(/\n\s*\n/).map(s => s.trim()).find(s => s && !/^(```|:::|#|\$\$)/.test(s)) || '').slice(0, 600);
  return { slug, title: meta.title, terms: S.readGlossary(slug).map(g => {
    const p = S.pageForTerm(g, pages);
    return { term: g.term, aliases: g.aliases, full: g.full || '', native: g.native || '', roots: g.roots || '', hook: g.hook || '', local: g.local || '', short: g.short || '', body: g.body || '',
      level: g.skill ? S.findSkill(meta, g.skill)?.level ?? 0 : 0, role: g.role, page: !!p, ...(p ? { pageAt: p.mtime, pageLead: lead(p.text) } : {}) };
  }) };
});

// GET /api/learner
function learner() {
  // (a book that left the list without reaching its archive is moved there before the list is shown: app/readinglist.js, #275)
  READING.sweep();
  return {
    profile: S.readText(path.join(S.LEARNER, 'profile.md'), ''),
    instructions: S.readInstructions(),
    knowledge: S.readText(path.join(S.LEARNER, 'knowledge.md'), ''),
    // books for the learner, kept by the maintenance run (the Notebook's Reading tab; docs/formats.md)
    reading: S.readText(path.join(S.LEARNER, 'reading.md'), ''),
    readingAt: (() => { try { return fs.statSync(path.join(S.LEARNER, 'reading.md')).mtime.toISOString(); } catch { return null; } })(),
    readingArchive: S.readText(READING.ARCHIVE(), ''),
    feedback: S.readText(S.FEEDBACK, ''),
    topics: S.listTopics().map(slug => { const m = S.loadTopicMeta(slug); return { slug, title: m.title, goal: m.goal || null, foundations: m.foundations || [] }; }),
  };
}

// GET /api/changelog: the app's CHANGELOG.md (at the code repo's root), for System → What's new.
// About the app, never the learner, so the same for everyone. md, not text: a changelog line is not
// tutor text whose rubric spans are hidden (forBrowser's TUTOR_TEXT).
const CHANGELOG = path.join(__dirname, '..', 'CHANGELOG.md');
const changelog = () => ({ md: S.readText(CHANGELOG, '') });

// GET /js/settings.js: the UI's language and audience (and whether the shortcut sends an answer), as web/js/settings.js exports them (that file
// is the default: English, an adult, nothing to choose). Answered per request, so a changed
// config.json needs only a reload of the page. choose: offer the setup (the server, while there is
// no topic yet: store.js setupOpen); a read-only copy offers none.
function settingsJs({ choose = false } = {}) {
  const lang = S.uiLanguage();
  return `${lang ? `import d from '../i18n/${lang}.js';\n` : ''}export const LANG = ${JSON.stringify(lang || 'en')};
export const dict = ${lang ? 'd' : '{}'};
export const LANGUAGES = ${JSON.stringify(choose ? S.LANGUAGES : null)};
export const AUDIENCE = ${JSON.stringify(S.audience())};
export const SEND_KEY = ${JSON.stringify(S.sendKey())};
export const SETUP = ${JSON.stringify(choose ? { audience: S.config().audience === 'child' ? 'child' : 'adult', age: S.birthYear() ? new Date().getFullYear() - S.birthYear() : null } : null)};
`;
}

module.exports = { forBrowser, topics, topic, glossaries, learner, changelog, settingsJs };
