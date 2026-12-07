// Choice questions: a :::question whose answer is picked, not written (feedback #185: "choose the
// answer … easily clickable including mobile"). Shared by the renderer (md.js), the conversation
// (learn.js), `post` and the server (app/store.js choiceGrade). No DOM, no imports.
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
export const MULTI = /\ball that apply\b/i;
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
    count: run.length, runs: runs.length };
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
  }
  return out;
}

// The text an answer of picks is sent as: one line per pick, "b) the option's words", so the
// tutor, the journal and every reader of `text` read what was chosen
export function choiceText(c, letters) {
  return letters.map(l => c.options.find(o => o.letter === l)).filter(Boolean).map(o => `${o.letter}) ${o.text}`).join('\n\n');
}

// The verdict of picks against a key: all of the right ones and nothing else is correct; some
// right ones (and maybe a wrong one too) is partial; none of them is wrong
export function choiceVerdict(picks, key) {
  const p = new Set(picks), k = new Set(key);
  const hit = [...p].filter(x => k.has(x)).length;
  if (hit === k.size && p.size === k.size) return 'correct';
  return hit ? 'partial' : 'wrong';
}
