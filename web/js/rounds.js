// Rounds: a topic taught in passes across the whole tree, shared by the UI and the CLI (via require). No DOM.
//
// A topic has one target level (topic.json "target", 4 by default). Taught straight at it, one branch
// gets deep while the rest of the tree is still unknown; tutors of broad topics did passes by hand
// instead (every branch to 2 first, then deeper), and the learner asked for the passes to be a thing
// the app knows (2026-12-05: "tiers", once the basics are in place "upgrade" to a deeper round). So a
// topic may carry the current round, topic.json "round": { "n": 1, "level": 2, "since": "date" }:
// round n brings every skill to `level`; the last round's level is the target. No "round": the topic
// has its target alone, and everything reads as before.

// the skills that carry a level: the leaves (a parent shows the average of its children)
function leaves(skills, out = []) {
  for (const s of skills || []) { if (s.children?.length) leaves(s.children, out); else out.push(s); }
  return out;
}

// -> null (no rounds) or { n, level, since, target, final, total, there, below: [skills under the level], done }
export function roundState(meta) {
  const r = meta?.round;
  const level = Number(r?.level);
  if (!r || !Number.isInteger(level) || level < 1) return null;
  const target = Number(meta.target) || 4, all = leaves(meta.skills);
  const below = all.filter(s => (Number(s.level) || 0) < level);
  return { n: Math.max(1, Math.round(Number(r.n)) || 1), level, since: r.since || null, target, final: level >= target,
    total: all.length, there: all.length - below.length, below, done: all.length > 0 && !below.length };
}

// one line: "round 1 (every skill to 2): 14 of 20 there"
export function roundLine(st) {
  if (!st) return '';
  return `round ${st.n} (${st.final ? `the last: every skill to the target, ${st.level}` : `every skill to ${st.level}`}): ${st.there} of ${st.total} there${st.done ? ', done' : ''}`;
}
