// Choice questions: a :::question whose answer is picked, not written (feedback #185: "choose the
// answer … easily clickable including mobile"). Shared by the renderer (md.js), the conversation
// (learn-picks.js), `post` and the server (app/store.js choiceGrade). No DOM, no imports.
//
// In the message source the options are a GitHub task list inside the :::question block, so the
// text reads as a list of options anywhere it is shown plain (`wait`, `resume`, a terminal):
//
//     :::question
//     Which carries most of the oxygen in blood? (pick all that apply)
//     - [ ] haemoglobin
//     - [ ] plasma, dissolved
//     :::
//
// The first run of two or more consecutive "- [ ] …" lines in the block is the choice; the options
// are lettered a, b, c… in order. One answer by default; "all that apply" anywhere in the question
// makes it pick-several. The key (which are right) never stands in the text: a browser gets the text,
// so it is given to `post --key b` and stored on the message as `answerKey`, which the server
// never sends to a browser (server.js forBrowser), like the rubric.

export const TASK = /^ {0,3}[-*+] \[([ xX])\][ \t]+(\S.*?)\s*$/;
// (in the learner's language too: a Polish question says "zaznacz wszystkie poprawne"; with the
// English words alone it stayed pick-one, and a second right option could not be picked, #225)
export const MULTI = /\ball that apply\b|\bpick (?:all|every|each) (?:that|which|right|correct|true)\b|\bwszystkie,? (?:które|poprawne|prawidłowe|pasujące|właściwe|prawdziwe)/i;
// An option that says the learner doesn't know (a tutor wrote one as the last option of 83 of 94
// questions in an evening, 2026-12-09): a pick of it is no wrong answer but a skip (#224: graded
// "wrong" from the key, regraded "skipped" by hand six times that evening). The app offers its own
// "I don't know" under every choice question (learn-picks.js), so the option is not needed; one written
// anyway is read the same way.
export const IDK = /^(?:i\s+(?:don'?t|don’t|do\s+not)\s+know|no\s+idea|nie\s+wiem|nie\s+mam\s+pojęcia)[\s.!…]*$/i;
export const MAX_OPTIONS = 8;
const LETTERS = 'abcdefgh';

// the lines of a message's :::question block (null: none), as written
function questionLines(md) {
  const m = String(md || '').match(/^:::question[^\n]*\n([\s\S]*?)^:::\s*$/m);
  return m ? m[1].split('\n') : null;
}

// The runs of task-list lines in some lines, code fences left out: [[{ mark, text }], …]
export function taskRuns(lines) {
  const runs = [];
  let cur = null, fence = null;
  for (const l of lines) {
    const f = l.match(/^\s*(```+|~~~+)/);
    if (f) { if (!fence) fence = f[1]; else if (l.trim().startsWith(fence)) fence = null; cur = null; continue; }
    const t = !fence && TASK.exec(l);
    if (t) { if (!cur) runs.push(cur = []); cur.push({ mark: t[1], text: t[2] }); } else cur = null;
  }
  return runs;
}

// A message's choice: { options: [{ letter, text }], multi, marked: [letters written "[x]"],
// runs: how many task lists the block has } or null when its question has no run of two or more.
export function choiceOf(md) {
  const lines = questionLines(md);
  if (!lines) return null;
  const runs = taskRuns(lines), run = runs.find(r => r.length >= 2);
  if (!run) return null;
  const options = run.slice(0, MAX_OPTIONS).map((o, i) => ({ letter: LETTERS[i], text: o.text }));
  // "all that apply" in the question's own words (not in an option)
  const words = lines.filter(l => !TASK.test(l)).join('\n');
  return { options, multi: MULTI.test(words), marked: run.slice(0, MAX_OPTIONS).map((o, i) => (o.mark !== ' ' ? LETTERS[i] : null)).filter(Boolean),
    count: run.length, runs: runs.length, idk: options.find(o => IDK.test(o.text))?.letter || null };
}

// "b", "a,c", "a c", "A, C", "ac", and the way the options read ("b)", "a), c)", "(b)") ->
// ['a', 'c'] (sorted, once each); anything else -> null
export function parseKey(s) {
  const t = String(s ?? '').toLowerCase().replace(/[()]/g, ' ').trim();
  if (!t) return null;
  const parts = /[\s,;]/.test(t) ? t.split(/[\s,;]+/).filter(Boolean) : t.split('');
  if (!parts.every(p => /^[a-h]$/.test(p))) return null;
  return [...new Set(parts)].sort();
}

// What is wrong with a choice question and its key, for `post` (empty: nothing). key: letters or null.
export function choiceProblems(md, key = null) {
  const lines = questionLines(md) || [];
  const runs = taskRuns(lines), c = choiceOf(md), out = [];
  if (!c) {
    if (runs.length) out.push('its :::question has a one-line option list ("- [ ] …"): a choice needs at least two options, one per line, with nothing between them');
    else if (key) out.push('--key names the right options of a choice question, and this :::question has none (options are "- [ ] …" lines, one per option, inside the block)');
    return out;
  }
  if (c.count > MAX_OPTIONS) out.push(`it has ${c.count} options; at most ${MAX_OPTIONS} (a–h) can be picked from, and a list that long is no quick question`);
  if (c.runs > 1) out.push('its :::question has more than one option list: only the first is clickable (put all the options in one list)');
  if (c.marked.length) out.push(`an option is written "[x]" (${c.marked.join(', ')}): the learner's browser gets the text, so that would give the answer away. Write every option "- [ ] …" and give the right ones with --key ${c.marked.join(',')}`);
  const seen = new Set();
  for (const o of c.options) { const k = o.text.toLowerCase().replace(/\s+/g, ' '); if (seen.has(k)) out.push(`two options read the same ("${o.text}")`); seen.add(k); }
  if (key) {
    const bad = key.filter(l => !c.options.some(o => o.letter === l));
    if (bad.length) out.push(`--key names ${bad.join(', ')}, and the options are ${c.options.map(o => o.letter).join(', ')}`);
    if (!c.multi && key.length > 1) out.push(`--key names ${key.length} options, and the question asks for one: if several are right, say "(pick all that apply)" in the question, so the learner knows to pick more than one`);
    if (c.idk && key.includes(c.idk)) out.push(`--key names ${c.idk}, which reads "${c.options.find(o => o.letter === c.idk).text}": a pick of it is recorded as a skip, never as right`);
  }
  return out;
}

// What the options give away of the key by their form, for `post` to warn about (empty: nothing).
// A learner on the phone saw it within a dozen picks: the right option was nearly always the
// longest and usually b (physics 2026-12-09, #221; human-body 12-08, #213: 12 of 14 right in a row).
// Written fast, the right option comes out the most careful and qualified one. keys: the keys of
// the topic's earlier pick-one questions, oldest first. An "I don't know" option is left out of
// both: it is short and last by design.
export const LONGEST = 1.3, RUN = 4, WINDOW = 8, SAME = 6;
export function choiceTells(md, key, keys = []) {
  const c = choiceOf(md), out = [];
  if (!c || !key || key.length !== 1) return out;
  const opts = c.options.filter(o => o.letter !== c.idk), k = opts.find(o => o.letter === key[0]);
  if (!k || opts.length < 2) return out;
  const len = o => o.text.replace(/\s+/g, ' ').trim().length, others = opts.filter(o => o !== k);
  const mean = others.reduce((a, o) => a + len(o), 0) / others.length;
  if (others.every(o => len(o) < len(k)) && len(k) > LONGEST * mean)
    out.push(`the keyed option ${k.letter} is the longest (${len(k)} characters; the others ${others.map(len).join(', ')}): a learner who notices picks by length, and the pick then measures nothing. Give the options the same length and care`);
  const seq = [...keys, key[0]], run = seq.slice(-RUN), win = seq.slice(-WINDOW), n = win.filter(l => l === key[0]).length;
  if (run.length === RUN && run.every(l => l === key[0])) out.push(`${key[0]} is the key of this question and of the ${RUN - 1} before it in this topic: vary the right option's place`);
  else if (win.length === WINDOW && n >= SAME) out.push(`${key[0]} is the key of ${n} of the last ${WINDOW} choice questions in this topic: vary the right option's place`);
  return out;
}

// The text an answer of picks is sent as: one line per pick, "b) the option's words", so the
// tutor, the journal and every reader of `text` read what was chosen
export function choiceText(c, letters) {
  return letters.map(l => c.options.find(o => o.letter === l)).filter(Boolean).map(o => `${o.letter}) ${o.text}`).join('\n\n');
}

// The verdict of picks against a key: all of the right ones and nothing else is correct; some
// right ones (and maybe a wrong one too) is partial; none of them is wrong. A pick of the
// question's own "I don't know" option (idk: its letter) is a skip.
export function choiceVerdict(picks, key, idk = null) {
  if (idk && picks.includes(idk)) return 'skipped';
  const p = new Set(picks), k = new Set(key);
  const hit = [...p].filter(x => k.has(x)).length;
  if (hit === k.size && p.size === k.size) return 'correct';
  return hit ? 'partial' : 'wrong';
}
