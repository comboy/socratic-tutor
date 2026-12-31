// What stayed, for the agents: web/js/kept.js (answers to questions asked half a day or more after the
// lesson) read over a topic's journal the way the page reads it. Used by the snapshot a maintenance run
// starts from (jobs.js) and by the line a returning learner brings the tutor (cli/common.js).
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

// The last days alone. The total hides a stop: one topic read "65 of 93 fully right" while in its last
// week 4 of 46 graded answers were such checks and 2 of them right, against 56 of 69 in its first weeks
// (open run, 2026-12-31). -> { graded, later, right }
const DAYS = 7;
function lately({ checks, grades }, now = Date.now()) {
  const since = now - DAYS * 864e5, recent = g => Date.parse(g.ts) >= since, later = checks.filter(c => recent(c.grade));
  return { graded: grades.filter(recent).length, later: later.length, right: later.filter(c => c.grade.verdict === 'correct').length };
}

module.exports = { laterOf, lately, DAYS };
