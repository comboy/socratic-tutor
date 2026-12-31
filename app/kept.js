// What stayed, for the agents: web/js/kept.js (answers to questions asked half a day or more after the
// lesson) read over a topic's journal the way the page reads it. Used by the snapshot a maintenance run
// starts from (jobs.js) and by the line a returning learner brings the tutor (cli/wait.js).
'use strict';
const path = require('path');
const S = require('./store');

// -> { checks, bySkill, taught, grades } (kept.js laterChecks, and the final grades it read)
function laterOf(slug, J = S.readJournal(slug)) {
  const K = require('../web/js/kept.js'), mi = S.metaIds(J);
  // (skills as the page reads them: a message's own, and those tags.json adds; web/js/util.js)
  const tags = S.readJSON(path.join(S.topicDir(slug), 'tags.json'), {}) || {};
  const skillsOf = e => [...new Set([...(e.skills || []), ...(tags[e.id] || [])].map(String))];
  // (what the learner hasn't been shown yet, a held reply or grade, left out as the page does: web/js/util.js derive)
  const hidden = S.queueState(J, mi).hidden, Jv = J.filter(e => !mi.has(e.id) && !hidden.has(e.id));
  const grades = S.finalGrades(Jv);
  return { ...K.laterChecks(Jv, grades, { skillsOf }), grades };
}

// The last days alone, since a total over weeks can't show a change. A floor, not the rate of what was
// kept: kept.js leaves out a question under a reply that teaches or gives feedback, so in one course's
// week 3 of 43 graded answers count, while 17 were asked half a day or more after the lesson if the
// question's own message is not held against it (12 of those right; 61 of 76 in its first weeks). Read a
// low number as "few plain cold reviews", never as "they forgot" (open run, 2026-12-31).
// -> { graded, later, right }
const DAYS = 7;
function lately({ checks, grades }, now = Date.now()) {
  const since = now - DAYS * 864e5, recent = g => Date.parse(g.ts) >= since, later = checks.filter(c => recent(c.grade));
  return { graded: grades.filter(recent).length, later: later.length, right: later.filter(c => c.grade.verdict === 'correct').length };
}

module.exports = { laterOf, lately, DAYS };
