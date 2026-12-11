// What stayed: how answers went when the question came on a later day than the lesson that taught
// its skill. Shared by the UI (stats.js, the Progress tab) and the CLI (app/jobs.js snapshot). No DOM.
//
// Why: a learner asked, pressing around the Notebook, whether they were learning anything and how
// efficiently, and worried about keeping it. The overall "% fully correct" can't answer that: most
// checks come minutes after the explanation, with it still on screen. An answer to a question
// posted half a day or more after the skill was last taught is the honest measure of what was
// kept; tutors wrote "cold" in grade notes by hand for it, which nothing counted. On real journals
// (2026-12-11) a topic had about 60 such checks, 5 in 6 fully right, and 16 of its 40 taught skills
// had never had one: what the second number names is where a review should go (a same-day pass is
// weak evidence, docs/method.md).

// Did this message teach anything? A review question (prepared ahead with `post --queue`, or a
// message that is a :::question block and a line of greeting) is tagged with its skill like any
// lesson, and tells nothing new: one such question once flagged the fog of six term pages
// (app/wikireview.js). What stands outside the question block is counted; under TEACHES words it
// is a hello or a "right, next one" (the shortest fixture message that teaches something has about 40).
export const TEACHES = 25;
const words = t => (String(t).replace(/```[\s\S]*?```/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const noCode = t => String(t).replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g, m => m.replace(/[^\n]/g, ' '));
export function outsideQuestion(text) {
  const out = []; let inQ = false, depth = 0;
  for (const ln of noCode(text).split('\n')) {
    const open = /^\s*:::\s*([a-z]+)/.exec(ln), close = /^\s*:::\s*$/.test(ln);
    if (!inQ && open && open[1] === 'question') { inQ = true; depth = 0; continue; }
    if (inQ && open) depth++;
    else if (inQ && close) { if (depth) depth--; else inQ = false; continue; }
    if (!inQ) out.push(ln);
  }
  return out.join('\n');
}
export const teaches = e => !e.queue && words(outsideQuestion(e.text || '').replace(/\]\([^)\s]*\)/g, ']')) >= TEACHES;

// Half a day: a question in the next sitting counts, one later in the same evening doesn't.
export const LATER_HOURS = 12;

// J: the journal (app talk left out by the caller, or by `skip`); grades: the final grade per
// answer (journal.js finalGrades). Returns
//   checks: [{ grade, skill, question, hours }] for each graded answer whose question came
//           LATER_HOURS or more after the last lesson message teaching the grade's skill. The
//           question's own message counts as one when it teaches (25 words outside the box), so
//           the count is cautious: a cold question under a welcome-back recap, or under the
//           feedback on another skill's answer, is left out with the same-sitting ones (on real
//           journals 2026-12-11, 3-28 per topic; the rate kept is about the same either way);
//   bySkill: Map skill id -> those checks' verdicts, oldest first;
//   taught: Set of skill ids some lesson message taught.
export function laterChecks(J, grades, { skillsOf = e => e.skills || [], skip = () => false } = {}) {
  const byId = new Map(J.map(e => [e.id, e])), lessons = new Map();   // skill -> teaching timestamps, in order
  for (const e of J) {
    if (e.role !== 'tutor' || e.kind !== 'message' || skip(e) || !teaches(e)) continue;
    for (const s of skillsOf(e)) { const k = String(s); if (!lessons.has(k)) lessons.set(k, []); lessons.get(k).push(Date.parse(e.ts)); }
  }
  const checks = [], bySkill = new Map();
  for (const g of grades) {
    const q = g.questionId && byId.get(g.questionId), k = String(g.skill ?? '');
    if (!q || !k || skip(g)) continue;
    // a review prepared ahead (`post --queue`) is shown later, often in the next sitting: timed by
    // its answer, so a lesson between its writing and its showing counts and the hours do too
    const a = q.queue && g.target && byId.get(g.target);
    const at = Date.parse((a || q).ts), ts = lessons.get(k) || [];
    let last = null; for (const x of ts) { if (x > at) break; last = x; }
    if (last == null) continue;   // never taught before it: a placement question, not a check of what was kept
    const hours = (at - last) / 3600e3;
    if (!(hours >= LATER_HOURS)) continue;   // (a missing time is no check either)
    checks.push({ grade: g, skill: k, question: q, hours });
    if (!bySkill.has(k)) bySkill.set(k, []);
    bySkill.get(k).push(g.verdict);
  }
  return { checks, bySkill, taught: new Set(lessons.keys()) };
}
